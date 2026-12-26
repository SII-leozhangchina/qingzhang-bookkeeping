-- 清账 Privacy 首版：定向月度汇总授权（A 卡）。
-- Apply after cloud-schema.sql, account-deletion-schema.sql,
-- cloud-settings-schema.sql and cloud-collaboration-schema.sql.
-- 幂等：可在已建库上重复执行（create if not exists / create or replace /
-- drop constraint if exists + add constraint / drop trigger if exists）。
begin;

-- settings_documents 增加 'privacy' kind（兼容已建库；与 cloud-settings-schema.sql
-- 的建表定义保持一致，既有 profile/invoice/kids 三种不变）。
alter table public.settings_documents drop constraint if exists settings_documents_kind_check;
alter table public.settings_documents add constraint settings_documents_kind_check
  check (kind in ('profile','invoice','kids','privacy'));

-- 私有表：RLS 全 deny（无任何 policy），仅 service_role 经 SECURITY DEFINER RPC
-- 访问；service_role 自身也不授任何表权限（与 qz_group_* 同一收紧口径）。
create table if not exists qingzhang_private.privacy_share_requests (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  applicant_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (length(reason) between 1 and 200),
  currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
  months integer not null default 6 check (months in (3, 6)),
  include_categories boolean not null default false,
  status text not null default 'pending' check (status in ('pending','approved','rejected','withdrawn','voided')),
  created_at timestamptz not null default clock_timestamp(),
  decided_at timestamptz,
  voided_at timestamptz,
  check (owner_id <> applicant_id)
);
-- 同一申请人对同一所有者同时最多一个 pending（并发申请由部分唯一索引裁决）。
create unique index if not exists qz_privacy_one_pending
  on qingzhang_private.privacy_share_requests(owner_id, applicant_id) where status = 'pending';
create index if not exists qz_privacy_request_owner on qingzhang_private.privacy_share_requests(owner_id, created_at);
create index if not exists qz_privacy_request_applicant on qingzhang_private.privacy_share_requests(applicant_id, created_at);

create table if not exists qingzhang_private.privacy_grants (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references qingzhang_private.privacy_share_requests(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  months jsonb not null check (jsonb_typeof(months) = 'array'),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  include_categories boolean not null default false,
  duration text not null check (duration in ('day','30d','until-stopped')),
  status text not null default 'active' check (status in ('active','consumed','expired','revoked','voided')),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz,
  consumed_at timestamptz,
  revoked_at timestamptz,
  voided_at timestamptz,
  last_opened_at timestamptz,
  check (owner_id <> recipient_id)
);
create index if not exists qz_privacy_grant_owner on qingzhang_private.privacy_grants(owner_id, created_at);
create index if not exists qz_privacy_grant_recipient on qingzhang_private.privacy_grants(recipient_id, created_at);

-- 访问审计日志（A 建表，B 共用）：kind 自由文本（request/decision/withdraw/open/
-- revoke/void/view/…），actor 可空（系统作废）。
create table if not exists qingzhang_private.privacy_access_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  actor_id uuid,
  kind text not null check (length(kind) between 1 and 40),
  ref_id uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists qz_privacy_event_owner on qingzhang_private.privacy_access_events(owner_id, created_at);
create index if not exists qz_privacy_event_ref on qingzhang_private.privacy_access_events(ref_id, created_at);

alter table qingzhang_private.privacy_share_requests enable row level security;
alter table qingzhang_private.privacy_grants enable row level security;
alter table qingzhang_private.privacy_access_events enable row level security;

-- ---------- 关系判定（复用 groups/organizations 现有存储） ----------
-- 「活跃共同成员」：同在一个未退出的群组（qingzhang_private.group_members）或
-- 组织（public.organization_members），双方成员行均 status='active'。
create or replace function qingzhang_private.privacy_related(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = qingzhang_private, pg_temp as $$
  select a <> b and (
    exists(select 1 from qingzhang_private.group_members m1
      join qingzhang_private.group_members m2 on m2.group_id = m1.group_id
      where m1.user_id = a and m1.status = 'active' and m2.user_id = b and m2.status = 'active')
    or exists(select 1 from public.organization_members o1
      join public.organization_members o2 on o2.org_id = o1.org_id
      where o1.user_id = a and o1.status = 'active' and o2.user_id = b and o2.status = 'active')
  )
$$;

-- ---------- 永久作废（tombstone；重入群组不复活） ----------
-- a、b 之间不再存在任何共同关系时，双方之间全部 pending 申请与未终结授权
-- 立即置 voided（voided_at 落时刻）。已 revoked/expired/voided 的终态保持
-- 原状；consumed（day 已看过）也归 voided——关系永久消失后双方之间一切
-- 授权语义终结（open 一律 410，绝不 409）。幂等：重复调用不重复写日志。
create or replace function qingzhang_private.privacy_void_pair(a uuid, b uuid)
returns void language plpgsql security definer set search_path = qingzhang_private, pg_temp as $$
declare lo uuid := least(a, b); hi uuid := greatest(a, b);
begin
  if a = b then return; end if;
  -- 同一对用户的作废串行化：按固定顺序（least/greatest）锁两行用户，
  -- 并发 depart（两个触发器同时复判）不会都看到对方关系还在而漏作废，
  -- 也不会重复写 void 日志。用 pg_advisory_xact_lock 而非 auth.users 行锁：
  -- 注销级联中用户行可能已删（行锁 FOR UPDATE 在 READ COMMITTED 下对
  -- 并发删除会抛 serialization failure），advisory 锁与行存亡无关。
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(lo::text || '|' || hi::text, 1));
  if qingzhang_private.privacy_related(a, b) then return; end if;
  update qingzhang_private.privacy_share_requests
    set status = 'voided', voided_at = clock_timestamp()
    where status = 'pending'
      and ((owner_id = a and applicant_id = b) or (owner_id = b and applicant_id = a));
  update qingzhang_private.privacy_grants
    set status = 'voided', voided_at = clock_timestamp()
    where status in ('active','consumed')
      and ((owner_id = a and recipient_id = b) or (owner_id = b and recipient_id = a));
  insert into qingzhang_private.privacy_access_events(owner_id, actor_id, kind, ref_id, detail)
    select g.owner_id, null, 'void', g.id, jsonb_build_object('counterpart', case when g.owner_id = a then b else a end)
    from qingzhang_private.privacy_grants g
    where g.status = 'voided' and g.voided_at is not null
      and ((g.owner_id = a and g.recipient_id = b) or (g.owner_id = b and g.recipient_id = a))
      and not exists(select 1 from qingzhang_private.privacy_access_events e where e.ref_id = g.id and e.kind = 'void');
end $$;

-- 成员行删除（退出/被移出/删除群组或组织）后：对每个受影响的对端复判关系。
-- DELETE 触发器里 OLD 行已删，privacy_related 看到的即删除后的世界。
create or replace function qingzhang_private.privacy_on_group_member_delete()
returns trigger language plpgsql security definer set search_path = qingzhang_private, pg_temp as $$
declare peer uuid;
begin
  if old.status <> 'active' or old.user_id is null then return old; end if;
  for peer in
    select distinct m.user_id from qingzhang_private.group_members m
    where m.group_id = old.group_id and m.status = 'active' and m.user_id <> old.user_id
  loop
    perform qingzhang_private.privacy_void_pair(old.user_id, peer);
  end loop;
  -- 对端也可能只剩这一条关系：按现存授权/申请里出现过的对端兜底复判。
  for peer in
    select distinct case when r.owner_id = old.user_id then r.applicant_id else r.owner_id end
    from qingzhang_private.privacy_share_requests r
    where old.user_id in (r.owner_id, r.applicant_id)
    union
    select distinct case when g.owner_id = old.user_id then g.recipient_id else g.owner_id end
    from qingzhang_private.privacy_grants g
    where old.user_id in (g.owner_id, g.recipient_id)
  loop
    perform qingzhang_private.privacy_void_pair(old.user_id, peer);
  end loop;
  return old;
end $$;
drop trigger if exists qz_privacy_group_member_void on qingzhang_private.group_members;
create trigger qz_privacy_group_member_void after delete on qingzhang_private.group_members
  for each row execute function qingzhang_private.privacy_on_group_member_delete();

-- 成员行不经 DELETE 而离开 active（status UPDATE，如 pending/declined 治理）
-- 同样复判：DELETE 触发器覆盖 depart() 全路径，UPDATE 触发器兜住状态迁移。
-- （OLD 在 UPDATE 触发器里是 group_members 行，直接传给同一函数。）
drop trigger if exists qz_privacy_group_member_status_void on qingzhang_private.group_members;
create trigger qz_privacy_group_member_status_void after update of status on qingzhang_private.group_members
  for each row when (old.status = 'active' and new.status <> 'active')
  execute function qingzhang_private.privacy_on_group_member_delete();

create or replace function qingzhang_private.privacy_on_org_member_delete()
returns trigger language plpgsql security definer set search_path = qingzhang_private, pg_temp as $$
declare peer uuid;
begin
  if old.status <> 'active' or old.user_id is null then return old; end if;
  for peer in
    select distinct m.user_id from public.organization_members m
    where m.org_id = old.org_id and m.status = 'active' and m.user_id <> old.user_id
  loop
    perform qingzhang_private.privacy_void_pair(old.user_id, peer);
  end loop;
  for peer in
    select distinct case when r.owner_id = old.user_id then r.applicant_id else r.owner_id end
    from qingzhang_private.privacy_share_requests r
    where old.user_id in (r.owner_id, r.applicant_id)
    union
    select distinct case when g.owner_id = old.user_id then g.recipient_id else g.owner_id end
    from qingzhang_private.privacy_grants g
    where old.user_id in (g.owner_id, g.recipient_id)
  loop
    perform qingzhang_private.privacy_void_pair(old.user_id, peer);
  end loop;
  return old;
end $$;
drop trigger if exists qz_privacy_org_member_void on public.organization_members;
create trigger qz_privacy_org_member_void after delete on public.organization_members
  for each row execute function qingzhang_private.privacy_on_org_member_delete();
drop trigger if exists qz_privacy_org_member_status_void on public.organization_members;
create trigger qz_privacy_org_member_status_void after update of status on public.organization_members
  for each row when (old.status = 'active' and new.status <> 'active')
  execute function qingzhang_private.privacy_on_org_member_delete();

-- 注销账户：auth.users 行删除前清空双方之间全部授权/申请（tombstone），
-- 行本身随外键 on delete cascade 硬删；审计日志保留 owner 侧至级联删除。
create or replace function qingzhang_private.privacy_cleanup_deleted_user()
returns trigger language plpgsql security definer set search_path = qingzhang_private, pg_temp as $$
begin
  update qingzhang_private.privacy_share_requests
    set status = 'voided', voided_at = clock_timestamp()
    where status = 'pending' and old.id in (owner_id, applicant_id);
  update qingzhang_private.privacy_grants
    set status = 'voided', voided_at = clock_timestamp()
    where status in ('active','consumed') and old.id in (owner_id, recipient_id);
  delete from qingzhang_private.privacy_share_requests where old.id in (owner_id, applicant_id);
  delete from qingzhang_private.privacy_grants where old.id in (owner_id, recipient_id);
  delete from qingzhang_private.privacy_access_events where owner_id = old.id or actor_id = old.id;
  return old;
end $$;
drop trigger if exists qz_privacy_cleanup_deleted_user on auth.users;
create trigger qz_privacy_cleanup_deleted_user before delete on auth.users
  for each row execute function qingzhang_private.privacy_cleanup_deleted_user();

-- ---------- RPC（service_role 专用；权限只在服务端判定） ----------
create or replace function public.privacy_record_access(owner uuid, actor uuid, kind text, ref uuid, detail jsonb)
returns uuid language sql security definer set search_path = qingzhang_private, pg_temp as $$
  insert into privacy_access_events(owner_id, actor_id, kind, ref_id, detail)
  values (owner, actor, kind, ref, coalesce(detail, '{}'::jsonb))
  returning id
$$;

-- 消费 + 审计同一事务：单条 SQL 事务内条件 UPDATE（本人收件人 + active +
-- 未消费 + 未作废 + 时限内 + 关系仍存续）成功后写 open 日志，返回 grant 行；
-- 条件不满足返回 null（调用方按行状态翻译 409/410）。'day' 并发两个 open
-- 在行锁上串行：只有一个 UPDATE 命中，另一个看到 consumed 返回 null。
-- data.months / data.currency / data.includeCategories 为批准时锚定的快照：
-- 非空时原子覆盖（预览与 open 输出用同一锚定值，不随时间滑动）。
create or replace function public.qz_privacy_consume(grant_id uuid, recipient uuid, data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = qingzhang_private, pg_temp as $$
declare g privacy_grants; at_time timestamptz := clock_timestamp();
begin
  update privacy_grants set
      last_opened_at = at_time,
      months = coalesce(data->'months', months),
      currency = coalesce(nullif(data->>'currency',''), currency),
      include_categories = coalesce((data->>'includeCategories')::boolean, include_categories),
      consumed_at = case when duration = 'day' then at_time else consumed_at end,
      status = case when duration = 'day' then 'consumed' else status end
    where id = grant_id and recipient_id = recipient and status = 'active'
      and (duration <> 'day' or consumed_at is null)
      and voided_at is null and revoked_at is null
      and (expires_at is null or expires_at > at_time)
      and qingzhang_private.privacy_related(owner_id, recipient_id)
    returning * into g;
  if not found then return null; end if;
  insert into privacy_access_events(owner_id, actor_id, kind, ref_id, detail)
    values (g.owner_id, recipient, 'open', g.id,
      jsonb_build_object('duration', g.duration, 'months', g.months, 'currency', g.currency));
  return to_jsonb(g);
end $$;

-- 申请/审批/撤销/撤回/列表/单行读取/关系判定/日志读取：全部经窄 RPC
--（qz_ 前缀对齐 qz_group_* 惯例，cloud-collaboration.mjs 的 rpc 封装自动加
-- 前缀可复用），客户端传入的任何 owner/actor id 只作为目标选择，权限一律
-- 以 actor（组合根已验签的当前用户）判定。三张私有表对 service_role 也
-- revoke all，读写只经本 RPC 与 qz_privacy_consume / privacy_record_access。
create or replace function public.qz_privacy_op(op text, actor uuid, target uuid, data jsonb)
returns jsonb language plpgsql security definer set search_path = qingzhang_private, pg_temp as $$
declare r privacy_share_requests; g privacy_grants; at_time timestamptz; out jsonb;
begin
  -- 只读分支：不锁用户行（列表/预览高频），权限按 actor 过滤。
  if op = 'list-requests' then
    return coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at, x.id)
      from privacy_share_requests x where actor in (x.owner_id, x.applicant_id)), '[]'::jsonb);
  elsif op = 'get-request' then
    select to_jsonb(x) into out from privacy_share_requests x
      where x.id = target and actor in (x.owner_id, x.applicant_id);
    return out;
  elsif op = 'list-grants' then
    -- 展示层过期落盘：active 且 expires_at 已过 → expired（当刻即失效）。
    update privacy_grants set status = 'expired'
      where status = 'active' and expires_at is not null and expires_at <= clock_timestamp()
        and actor in (owner_id, recipient_id);
    return coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at, x.id)
      from privacy_grants x where actor in (x.owner_id, x.recipient_id)), '[]'::jsonb);
  elsif op = 'get-grant' then
    update privacy_grants set status = 'expired'
      where id = target and status = 'active' and expires_at is not null and expires_at <= clock_timestamp()
        and actor in (owner_id, recipient_id);
    select to_jsonb(x) into out from privacy_grants x
      where x.id = target and actor in (x.owner_id, x.recipient_id);
    return out;
  elsif op = 'related' then
    return to_jsonb(qingzhang_private.privacy_related(actor, target));
  elsif op = 'list-events' then
    return coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id)
      from (select * from privacy_access_events where owner_id = actor
        and (data->>'since' is null or created_at >= (data->>'since')::timestamptz)
        order by created_at desc, id limit 200) x), '[]'::jsonb);
  end if;

  -- 变异分支：同一 actor 的申请/审批串行化（与 qz_report_share 同款行锁纪律）。
  perform 1 from auth.users where id = actor for update;
  if not found then raise sqlstate 'PT401' using message = '请重新登录。'; end if;

  if op = 'create' then
    if not qingzhang_private.privacy_related(actor, target) then
      raise sqlstate 'PT403' using message = '你们没有共同的群组或组织，无法申请。';
    end if;
    begin
      insert into privacy_share_requests(owner_id, applicant_id, reason, currency, months, include_categories)
        values (target, actor, data->>'reason', nullif(data->>'currency',''),
          coalesce((data->>'months')::integer, 6), coalesce((data->>'includeCategories')::boolean, false))
        returning * into r;
    exception when unique_violation then
      raise sqlstate 'PT409' using message = '已有一条待处理的申请，请等待对方处理。';
    end;
    insert into privacy_access_events(owner_id, actor_id, kind, ref_id, detail)
      values (target, actor, 'request', r.id, '{}'::jsonb);
    return to_jsonb(r);

  elsif op = 'withdraw' then
    select * into r from privacy_share_requests where id = target for update;
    if not found then raise sqlstate 'PT404' using message = '申请不存在。'; end if;
    if r.applicant_id <> actor then raise sqlstate 'PT403' using message = '只有申请人可以撤回。'; end if;
    if r.status = 'pending' then
      update privacy_share_requests set status = 'withdrawn', decided_at = clock_timestamp()
        where id = r.id returning * into r;
    elsif r.status = 'approved' then
      -- 放弃已批准授权：终结双方之间由本申请产生的全部未终结授权。
      update privacy_grants set status = 'revoked', revoked_at = clock_timestamp()
        where request_id = r.id and status in ('active','consumed');
      update privacy_share_requests set status = 'withdrawn', decided_at = clock_timestamp()
        where id = r.id returning * into r;
    else
      raise sqlstate 'PT409' using message = '该申请已结束，无法撤回。';
    end if;
    insert into privacy_access_events(owner_id, actor_id, kind, ref_id, detail)
      values (r.owner_id, actor, 'withdraw', r.id, '{}'::jsonb);
    return jsonb_build_object('ok', true);

  elsif op = 'reject' then
    select * into r from privacy_share_requests where id = target for update;
    if not found then raise sqlstate 'PT404' using message = '申请不存在。'; end if;
    if r.owner_id <> actor then raise sqlstate 'PT403' using message = '只有所有者可以处理申请。'; end if;
    if r.status <> 'pending' then raise sqlstate 'PT409' using message = '该申请已处理。'; end if;
    update privacy_share_requests set status = 'rejected', decided_at = clock_timestamp()
      where id = r.id returning * into r;
    insert into privacy_access_events(owner_id, actor_id, kind, ref_id, detail)
      values (actor, actor, 'decision', r.id, jsonb_build_object('decision','reject'));
    return jsonb_build_object('status', 'rejected');

  elsif op = 'approve' then
    select * into r from privacy_share_requests where id = target for update;
    if not found then raise sqlstate 'PT404' using message = '申请不存在。'; end if;
    if r.owner_id <> actor then raise sqlstate 'PT403' using message = '只有所有者可以处理申请。'; end if;
    if r.status <> 'pending' then raise sqlstate 'PT409' using message = '该申请已处理。'; end if;
    if not qingzhang_private.privacy_related(actor, r.applicant_id) then
      raise sqlstate 'PT403' using message = '你们没有共同的群组或组织，无法授权。';
    end if;
    at_time := clock_timestamp();
    -- months/includeCategories 批准时锚定：分类合计默认关闭属于所有者，
    -- 省略 includeCategories 一律 false（绝不沿用申请方预选 r.include_categories）；
    -- 月份列表由 service 层按所有者时区在批准时刻锚定后传入（不随时间滑动）。
    insert into privacy_grants(request_id, owner_id, recipient_id, months, currency, include_categories, duration, created_at, expires_at)
      values (r.id, actor, r.applicant_id, data->'months', data->>'currency',
        coalesce((data->>'includeCategories')::boolean, false), data->>'duration', at_time,
        -- 服务端时钟权威：service 层按所有者时区在批准时刻锚定 expiresAt
        --（DST 安全）传入；缺省（独立 SQL 调用）才用下面的 SQL 端计算。
        case when data ? 'expiresAt' then (data->>'expiresAt')::timestamptz else
        case data->>'duration'
          -- DST 安全：先算当地次日零点（timestamp 加一天），再转回瞬时。
          when 'day' then (date_trunc('day', at_time at time zone coalesce(data->>'timezone','Asia/Shanghai')) + interval '1 day')
            at time zone coalesce(data->>'timezone','Asia/Shanghai')
          when '30d' then at_time + interval '30 days'
          else null end end)
      returning * into g;
    update privacy_share_requests set status = 'approved', decided_at = at_time where id = r.id;
    insert into privacy_access_events(owner_id, actor_id, kind, ref_id, detail)
      values (actor, actor, 'decision', g.id, jsonb_build_object('decision','approve','duration',g.duration));
    return jsonb_build_object('grant', to_jsonb(g), 'status', 'approved');

  elsif op = 'revoke' then
    select * into g from privacy_grants where id = target for update;
    if not found then raise sqlstate 'PT404' using message = '授权不存在。'; end if;
    if actor not in (g.owner_id, g.recipient_id) then raise sqlstate 'PT403' using message = '只有授权双方可以撤销。'; end if;
    if g.status in ('active','consumed') then
      update privacy_grants set status = 'revoked', revoked_at = clock_timestamp()
        where id = g.id returning * into g;
      insert into privacy_access_events(owner_id, actor_id, kind, ref_id, detail)
        values (g.owner_id, actor, 'revoke', g.id, '{}'::jsonb);
    end if;
    return to_jsonb(g);

  elsif op = 'void-peer' then
    -- 惰性永久作废兜底（consume 失败翻译路径调用；触发器通常已主动作废）。
    perform qingzhang_private.privacy_void_pair(actor, target);
    return jsonb_build_object('ok', true);
  end if;
  raise sqlstate 'PT400' using message = '未知的隐私授权操作。';
end $$;

-- B 卡日志缺口修复（协调者规格，A 代追加保持单文件所有权）：覆盖
-- qz_report_share，仅 view 成功分支补 'ownerId'（cloud 公开报表 open 日志
-- 需要 owner 归属；B 的 shareOwner 读 record.ownerId）。函数体与
-- cloud-collaboration-schema.sql 现有实现逐字一致，幂等 create or replace。
create or replace function public.qz_report_share(op text,actor uuid,link text,data jsonb)
returns jsonb language plpgsql security definer set search_path=qingzhang_private,pg_temp as $$
declare r report_shares; at_time timestamptz;
begin
  if op='view' then
    select * into r from report_shares where token=link;
    if not found then return null; end if;
    if r.revoked then return jsonb_build_object('reason','revoked'); end if;
    if clock_timestamp()>=r.expires_at then return jsonb_build_object('reason','expired'); end if;
    return r.data || jsonb_build_object('expiresAt',r.expires_at,'ownerId',r.owner_id);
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
revoke all on function public.qz_report_share(text,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.qz_report_share(text,uuid,text,jsonb) to service_role;

-- 收紧权限：表对 anon/authenticated/service_role 全部拒绝；RPC 仅 service_role。
revoke all on qingzhang_private.privacy_share_requests, qingzhang_private.privacy_grants,
  qingzhang_private.privacy_access_events from public, anon, authenticated, service_role;
revoke all on function qingzhang_private.privacy_related(uuid,uuid), qingzhang_private.privacy_void_pair(uuid,uuid),
  qingzhang_private.privacy_on_group_member_delete(), qingzhang_private.privacy_on_org_member_delete(),
  qingzhang_private.privacy_cleanup_deleted_user() from public, anon, authenticated, service_role;
revoke all on function public.privacy_record_access(uuid,uuid,text,uuid,jsonb),
  public.qz_privacy_consume(uuid,uuid,jsonb), public.qz_privacy_op(text,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.privacy_record_access(uuid,uuid,text,uuid,jsonb),
  public.qz_privacy_consume(uuid,uuid,jsonb), public.qz_privacy_op(text,uuid,uuid,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;