-- Apply after cloud-schema.sql. Installing this schema does not delete users.
-- Auth Admin's hard delete invokes cleanup in the same database transaction.
begin;

create schema if not exists qingzhang_private;
revoke all on schema qingzhang_private from public, anon, authenticated;

do $$ begin
  if not exists (select 1 from pg_constraint where conname='qingzhang_ledger_auth_user_fk' and conrelid='public.ledger_documents'::regclass) then
    alter table public.ledger_documents add constraint qingzhang_ledger_auth_user_fk foreign key (user_id) references auth.users(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname='qingzhang_sharing_auth_user_fk' and conrelid='public.account_sharings'::regclass) then
    alter table public.account_sharings add constraint qingzhang_sharing_auth_user_fk foreign key (owner_id) references auth.users(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname='qingzhang_org_auth_user_fk' and conrelid='public.organizations'::regclass) then
    alter table public.organizations add constraint qingzhang_org_auth_user_fk foreign key (created_by) references auth.users(id) on delete restrict;
  end if;
end $$;

-- Server-only preflight: no browser role may call it or select these tables.
create or replace function public.qingzhang_account_deletion_check(target_user uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object('ready', true, 'blocked', exists (
    select 1 from public.organizations o
    where (o.created_by=target_user or exists (
      select 1 from public.organization_members mine where mine.org_id=o.id and mine.user_id=target_user and mine.role='admin' and mine.status='active'
    )) and exists (
      select 1 from public.organization_members other where other.org_id=o.id and other.user_id<>target_user and other.status='active'
    ) and not exists (
      select 1 from public.organization_members successor where successor.org_id=o.id and successor.user_id<>target_user and successor.role='admin' and successor.status='active'
    )
  ));
$$;
revoke all on function public.qingzhang_account_deletion_check(uuid) from public, anon, authenticated;
grant execute on function public.qingzhang_account_deletion_check(uuid) to service_role;

create or replace function qingzhang_private.cleanup_deleted_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  owned_org record;
  successor uuid;
begin
  -- Serialize against concurrent changes to affected organization rows.
  perform 1 from public.organizations o where o.created_by=old.id or exists (
    select 1 from public.organization_members m where m.org_id=o.id and m.user_id=old.id
  ) order by o.id for update;
  if (public.qingzhang_account_deletion_check(old.id)->>'blocked')::boolean then
    raise exception 'QZ_LAST_ORGANIZATION_ADMIN' using errcode='23514';
  end if;
  for owned_org in select id from public.organizations where created_by=old.id loop
    successor := null;
    select user_id into successor from public.organization_members
      where org_id=owned_org.id and user_id<>old.id and role='admin' and status='active' order by user_id limit 1;
    if successor is not null then
      update public.organizations set created_by=successor where id=owned_org.id;
    else
      -- No other active members (guarded above); pending invites are removed.
      delete from public.organizations where id=owned_org.id;
    end if;
  end loop;
  delete from public.organization_members where user_id=old.id
    or (lower(email)=lower(old.email) and status in ('pending','declined'));
  -- Personal ledgers and owned sharing rows are deleted by the foreign keys.
  return old;
end;
$$;
revoke all on function qingzhang_private.cleanup_deleted_user() from public, anon, authenticated;
drop trigger if exists qingzhang_cleanup_deleted_user on auth.users;
create trigger qingzhang_cleanup_deleted_user before delete on auth.users
  for each row execute function qingzhang_private.cleanup_deleted_user();

notify pgrst, 'reload schema';
commit;
