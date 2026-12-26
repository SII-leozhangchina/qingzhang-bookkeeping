-- Apply after cloud-schema.sql and account-deletion-schema.sql.
begin;
create schema if not exists qingzhang_private;
revoke all on schema qingzhang_private from public, anon, authenticated;
-- A stale in-flight sharing write cannot recreate access after membership removal.
do $$ begin
  if not exists(select 1 from pg_constraint where conrelid='public.account_sharings'::regclass and conname='qz_sharing_member') then
    alter table public.account_sharings add constraint qz_sharing_member foreign key(org_id,owner_id)
      references public.organization_members(org_id,user_id) on delete cascade not valid;
  end if;
end $$;

create table if not exists qingzhang_private.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check(length(name) between 1 and 40),
  kind text not null check(kind in ('home','trip','gift','other','event')),
  currency text not null check(currency ~ '^[A-Z]{3}$'),
  invite_code text not null unique check(invite_code ~ '^[0-9]{6}$')
);
create table if not exists qingzhang_private.group_members (
  group_id uuid references qingzhang_private.groups on delete cascade,
  user_id uuid not null, email text not null, joined_at timestamptz,
  role text not null check(role in ('admin','member')),
  status text not null check(status in ('pending','active','declined')),
  primary key(group_id,user_id), unique(group_id,email)
);
create index if not exists qz_member_actor on qingzhang_private.group_members(user_id);
create index if not exists qz_member_invite on qingzhang_private.group_members(email) where status='pending';
create table if not exists qingzhang_private.group_expenses (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references qingzhang_private.groups on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid, paid_by uuid not null, shares jsonb not null,
  amount_cents bigint not null check(amount_cents between 1 and 9007199254740991),
  description text not null, date text not null, split_mode text not null
);
create index if not exists qz_expense_group on qingzhang_private.group_expenses(group_id);
create table if not exists qingzhang_private.group_settlements (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references qingzhang_private.groups on delete cascade,
  "from" uuid not null, "to" uuid not null, amount_cents bigint not null check(amount_cents between 1 and 9007199254740991),
  method text not null default 'offline', settled_at timestamptz not null default clock_timestamp()
);
create index if not exists qz_settle_group on qingzhang_private.group_settlements(group_id);
create table if not exists qingzhang_private.report_shares (
  token text primary key check(token ~ '^[0-9a-f]{64}$'),
  owner_id uuid not null references auth.users(id) on delete cascade,
  data jsonb not null, created_at timestamptz not null, expires_at timestamptz not null,
  revoked boolean not null default false
);
create index if not exists qz_report_owner on qingzhang_private.report_shares(owner_id,expires_at);

create or replace function qingzhang_private.group_balance(gid uuid, uid uuid)
returns numeric language sql stable set search_path=qingzhang_private,pg_temp as $$
  select coalesce((select sum((case when paid_by=uid then amount_cents else 0 end)
    - coalesce((shares->>uid::text)::bigint,0)) from group_expenses where group_id=gid),0)
    + coalesce((select sum(case when "from"=uid then amount_cents when "to"=uid then -amount_cents else 0 end)
      from group_settlements where group_id=gid),0)
$$;

create or replace function public.qz_group_list(actor uuid)
returns jsonb language sql stable security definer set search_path=qingzhang_private,pg_temp as $$
  select jsonb_build_object('groups', coalesce(jsonb_agg(jsonb_build_object(
    'id',g.id,'name',g.name,'kind',g.kind,'currency',g.currency,'myRole',m.role,
    'memberCount',(select count(*) from group_members a where a.group_id=g.id and a.status='active'),
    'myNet',group_balance(g.id,actor)/100
  ) order by m.joined_at,g.id) filter(where m.status='active'),'[]'),
  'invitations',coalesce(jsonb_agg(jsonb_build_object('name',g.name,'groupId',g.id,'email',m.email,'role',m.role))
    filter(where m.status='pending'),'[]'))
  from group_members m join groups g on g.id=m.group_id
  where (m.user_id=actor and m.status='active') or
      (m.status='pending' and m.email=(select lower(email) from auth.users where id=actor))
$$;

create or replace function public.qz_group_detail(actor uuid,gid uuid)
returns jsonb language plpgsql stable security definer set search_path=qingzhang_private,pg_temp as $$
begin
  if not exists(select 1 from group_members where group_id=gid and user_id=actor and status='active') then
    raise sqlstate 'PT403' using message='你不是该组的成员。';
  end if;
  return jsonb_build_object('group',(select to_jsonb(g) from groups g where id=gid),
    'members',(select jsonb_agg(m order by joined_at nulls last,user_id) from group_members m where group_id=gid),
    'expenses',coalesce((select jsonb_agg(e order by created_at,id) from group_expenses e where group_id=gid),'[]'),
    'settlements',coalesce((select jsonb_agg(s order by settled_at,id) from group_settlements s where group_id=gid),'[]'));
end $$;

-- Replace a departing member's identifiers with a fresh, group-specific historical
-- identity. Preserve settled expenses/transfers that still balance the remaining members.
create or replace function qingzhang_private.depart(gid uuid,target uuid)
returns void language plpgsql set search_path=qingzhang_private,pg_temp as $$
declare retired uuid := gen_random_uuid();
begin
  if group_balance(gid,target)<>0 then raise sqlstate 'PT403' using message='还有未结清的欠款。'; end if;
  if exists(select 1 from group_members where group_id=gid and user_id=target and role='admin' and status='active')
     and exists(select 1 from group_members where group_id=gid and user_id<>target and status='active')
     and not exists(select 1 from group_members where group_id=gid and user_id<>target and role='admin' and status='active') then
    raise sqlstate 'PT400' using message='组里还有其他成员，需先移除其他成员后才能退出。';
  end if;
  delete from group_members where group_id=gid and user_id=target;
  if not exists(select 1 from group_members where group_id=gid and status='active') then
    delete from groups where id=gid;
    return;
  end if;
  update group_expenses set created_by=case when created_by=target then null else created_by end,
    paid_by=case when paid_by=target then retired else paid_by end,
    shares=case when shares ? target::text then (shares-target::text)||jsonb_build_object(retired::text,shares->target::text) else shares end
    where group_id=gid and (created_by=target or paid_by=target or shares ? target::text);
  update group_settlements set "from"=case when "from"=target then retired else "from" end,
    "to"=case when "to"=target then retired else "to" end where group_id=gid and target in ("from","to");
end $$;

create or replace function public.qz_group_change(actor uuid,gid uuid,op text,data jsonb)
returns jsonb language plpgsql security definer set search_path=qingzhang_private,pg_temp as $$
declare
  g groups; me group_members; invitee group_members; exp_row group_expenses;
  actor_email text; target uuid; payer uuid; receiver uuid; cents bigint; rid uuid;
  active_ids jsonb; totals jsonb; code text; previous_code text;
begin
  -- Key-share prevents a deleted identity from being reinserted by an in-flight request.
  select lower(email) into actor_email from auth.users where id=actor for key share;
  if not found then raise sqlstate 'PT401' using message='请重新登录。'; end if;
  if op='create' then
    code := data->>'code';
    for attempt in 1..32 loop
      insert into groups(name,kind,currency,invite_code) values(data->>'name',data->>'kind',data->>'currency',code)
        on conflict(invite_code) do nothing returning * into g;
      exit when found;
      code := lpad((('x'||substr(gen_random_uuid()::text,1,7))::bit(28)::int % 1000000)::text,6,'0');
    end loop;
    if g.id is null then raise sqlstate 'PT409' using message='邀请码暂不可用，请重试。'; end if;
    insert into group_members values(g.id,actor,actor_email,now(),'admin','active');
    return jsonb_build_object('id',g.id,'name',g.name,'kind',g.kind,'currency',g.currency,'inviteCode',g.invite_code);
  end if;
  if op='join-code' then
    select * into g from groups where invite_code=data->>'code' for update;
    gid := g.id;
  else
    select * into g from groups where id=gid for update;
  end if;
  if g.id is null then raise sqlstate 'PT404' using message='群组不存在。'; end if;
  select * into me from group_members where group_id=gid and user_id=actor and status='active';
  if op in ('join','join-code') then
    if me.user_id is not null then raise sqlstate 'PT400' using message='你已经是该组成员。'; end if;
    select * into invitee from group_members where group_id=gid and email=actor_email and status='pending';
    if invitee.user_id is null and g.invite_code is distinct from data->>'code' then
      raise sqlstate 'PT403' using message='邀请码不正确。';
    end if;
    delete from group_members where group_id=gid and email=actor_email and status<>'active';
    insert into group_members values(gid,actor,actor_email,now(),'member','active');
    if op='join-code' then return jsonb_build_object('groupId',gid,'name',g.name,'joined',g.name); end if;
    return jsonb_build_object('joined',g.name);
  elsif op='decline' then
    update group_members set status='declined' where group_id=gid and email=actor_email and status='pending';
    return jsonb_build_object('declined',true);
  end if;
  if me.user_id is null then raise sqlstate 'PT403' using message='你不是该组的成员。'; end if;
  if op in ('invite','remove') and me.role<>'admin' then raise sqlstate 'PT403' using message='需要管理员权限。'; end if;
  if op='invite' then
    insert into group_members values(gid,gen_random_uuid(),data->>'email',null,'member','pending')
      on conflict(group_id,email) do update set status='pending' where group_members.status<>'active';
    if not found then raise sqlstate 'PT400' using message='该邮箱已是组成员。'; end if;
    return jsonb_build_object('invited',data->>'email');
  elsif op in ('leave','remove') then
    target := case when op='leave' then actor else (data->>'target')::uuid end;
    if op='remove' and target=actor then raise sqlstate 'PT400' using message='不能移除自己。'; end if;
    perform depart(gid,target);
    if op='remove' then
      -- A removed member cannot use a previously observed code to recover access.
      previous_code := g.invite_code;
      for attempt in 1..32 loop
        code := lpad((('x'||substr(gen_random_uuid()::text,1,7))::bit(28)::int % 1000000)::text,6,'0');
        continue when code=previous_code;
        begin
          update groups set invite_code=code where id=gid;
          return jsonb_build_object('removed',true);
        exception when unique_violation then null;
        end;
      end loop;
      raise sqlstate 'PT409' using message='邀请码暂不可用，请重试。';
    end if;
    return jsonb_build_object('left',true);
  elsif op='expense' then
    select jsonb_agg(user_id order by joined_at,user_id) into active_ids from group_members where group_id=gid and status='active';
    if active_ids<>data->'memberIds' then raise sqlstate 'PT409' using message='群组成员已变动，请刷新后重试。'; end if;
    cents := (data->>'amount_cents')::bigint;
    insert into group_expenses(group_id,paid_by,created_by,shares,amount_cents,description,date,split_mode)
      values(gid,(data->>'paid_by')::uuid,actor,data->'shares',cents,data->>'description',data->>'date',data->>'split_mode') returning id into rid;
    if exists(select 1 from group_members where group_id=gid and status='active' and abs(group_balance(gid,user_id))>9007199254740991)
      then raise sqlstate 'PT400' using message='净额超出范围。'; end if;
    return jsonb_build_object('id',rid,'amount',cents/100.0);
  elsif op='delete-expense' then
    select * into exp_row from group_expenses where group_id=gid and id=(data->>'expenseId')::uuid;
    if not found then raise sqlstate 'PT404' using message='没有这笔支出。'; end if;
    if me.role<>'admin' and exp_row.created_by is distinct from actor then raise sqlstate 'PT403' using message='只有录入者或管理员可以删除这笔支出。'; end if;
    if exists(select 1 from (select jsonb_object_keys(exp_row.shares)::uuid id union select exp_row.paid_by) people
      where not exists(select 1 from group_members m where m.group_id=gid and m.status='active' and m.user_id=people.id))
      then raise sqlstate 'PT409' using message='该支出涉及已退出成员。'; end if;
    delete from group_expenses where id=exp_row.id;
    return jsonb_build_object('deleted',true);
  elsif op='settle' then
    payer := (data->>'from')::uuid; receiver := (data->>'to')::uuid; cents := (data->>'cents')::bigint;
    if (select count(*) from group_members where group_id=gid and status='active' and user_id in (payer,receiver))<>2
      or cents>least(-group_balance(gid,payer),group_balance(gid,receiver)) then
      raise sqlstate 'PT400' using message='结款金额超出当前未结余额。';
    end if;
    insert into group_settlements(group_id,"from","to",amount_cents) values(gid,payer,receiver,cents) returning id into rid;
    select jsonb_object_agg(user_id,group_balance(gid,user_id)/100) into totals from group_members where group_id=gid and status='active';
    return jsonb_build_object('id',rid,'amount',cents/100.0,'net',totals);
  end if;
  raise sqlstate 'PT400' using message='未知的群组操作。';
end $$;

create or replace function public.qz_report_share(op text,actor uuid,link text,data jsonb)
returns jsonb language plpgsql security definer set search_path=qingzhang_private,pg_temp as $$
declare r report_shares; at_time timestamptz;
begin
  if op='view' then
    select * into r from report_shares where token=link;
    if not found then return null; end if;
    if r.revoked then return jsonb_build_object('reason','revoked'); end if;
    if clock_timestamp()>=r.expires_at then return jsonb_build_object('reason','expired'); end if;
    return r.data || jsonb_build_object('expiresAt',r.expires_at);
  elsif op='list' then
    return jsonb_build_object('shares',coalesce((select jsonb_agg((s.data-'summary')||jsonb_build_object(
      'token',s.token,'createdAt',s.created_at,'expiresAt',s.expires_at,'revoked',s.revoked) order by s.created_at,s.token)
      from report_shares s where owner_id=actor),'[]'));
  end if;
  -- All app instances serialize quota checks and revocations for this owner.
  perform 1 from auth.users where id=actor for update;
  if not found then raise sqlstate 'PT401' using message='请重新登录。'; end if;
  if op='create' then
    at_time := clock_timestamp();
    if (select count(*) from report_shares where owner_id=actor and not revoked and expires_at>at_time)>=20 then
      raise sqlstate 'PT400' using message='每用户最多 20 个活跃分享链接，请先撤销不再使用的链接。';
    end if;
    insert into report_shares values(link,actor,data,at_time,at_time+interval '168 hours',false) returning * into r;
    return jsonb_build_object('token',link,'url','/r/'||link,'expiresAt',r.expires_at,'revoked',false);
  elsif op='revoke' then
    update report_shares set revoked=true where owner_id=actor and token=link;
    if not found then raise sqlstate 'PT404' using message='分享链接不存在。'; end if;
    return jsonb_build_object('revoked',true);
  end if;
  raise sqlstate 'PT400' using message='未知的分享操作。';
end $$;

create or replace function qingzhang_private.cleanup_group_member()
returns trigger language plpgsql security definer set search_path=qingzhang_private,pg_temp as $$
declare gid uuid;
begin
  for gid in select g.id from groups g join group_members m on m.group_id=g.id
      where m.user_id=old.id or (m.email=lower(old.email) and m.status<>'active') order by g.id for update of g loop
    if exists(select 1 from group_members where group_id=gid and user_id=old.id and status='active') then
      perform depart(gid,old.id);
    end if;
    delete from group_members where group_id=gid and email=lower(old.email) and status<>'active';
  end loop;
  return old;
end $$;
drop trigger if exists qz_cleanup_groups on auth.users;
create trigger qz_cleanup_groups before delete on auth.users for each row execute function qingzhang_private.cleanup_group_member();

-- Preserve the organizations eligibility predicate installed by account-deletion-schema.sql.
do $$ begin
  if to_regprocedure('qingzhang_private.organization_deletion_check(uuid)') is null then
    alter function public.qingzhang_account_deletion_check(uuid) set schema qingzhang_private;
    alter function qingzhang_private.qingzhang_account_deletion_check(uuid) rename to organization_deletion_check;
  end if;
end $$;
create or replace function public.qingzhang_account_deletion_check(target_user uuid)
returns jsonb language sql stable security definer set search_path=qingzhang_private,pg_temp as $$
  with reasons as (select (organization_deletion_check(target_user)->>'blocked')::boolean org_blocked,
    exists(select 1 from group_members m where m.user_id=target_user and m.status='active' and (
      group_balance(m.group_id,target_user)<>0 or (m.role='admin' and exists(select 1 from group_members a
        where a.group_id=m.group_id and a.user_id<>target_user and a.status='active')
        and not exists(select 1 from group_members a where a.group_id=m.group_id and a.user_id<>target_user
          and a.status='active' and a.role='admin')))) group_blocked)
  select jsonb_build_object('ready',true,'blocked',org_blocked or group_blocked,'groupBlocked',group_blocked) from reasons
$$;

revoke all on qingzhang_private.groups,qingzhang_private.group_members,qingzhang_private.group_expenses,
  qingzhang_private.group_settlements,qingzhang_private.report_shares from public,anon,authenticated,service_role;
revoke all on function qingzhang_private.group_balance(uuid,uuid),qingzhang_private.depart(uuid,uuid),
  qingzhang_private.cleanup_group_member(),qingzhang_private.organization_deletion_check(uuid) from public,anon,authenticated,service_role;
revoke all on function public.qz_group_change(uuid,uuid,text,jsonb),public.qz_group_detail(uuid,uuid),
  public.qz_group_list(uuid),public.qz_report_share(text,uuid,text,jsonb),public.qingzhang_account_deletion_check(uuid) from public,anon,authenticated;
grant execute on function public.qz_group_change(uuid,uuid,text,jsonb),public.qz_group_detail(uuid,uuid),
  public.qz_group_list(uuid),public.qz_report_share(text,uuid,text,jsonb),public.qingzhang_account_deletion_check(uuid) to service_role;
notify pgrst,'reload schema';
commit;
