-- Apply with the project's database administrator. Only the Node service may
-- access these records. Account deletion also removes all three documents.
begin;
create table if not exists public.settings_documents (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('profile','invoice','kids','privacy')),
  version integer not null check (version > 0),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and (payload->>'userId') is not distinct from user_id::text),
  primary key (user_id, kind)
);
-- Idempotent migration for databases created before the 'privacy' kind existed.
alter table public.settings_documents drop constraint if exists settings_documents_kind_check;
alter table public.settings_documents add constraint settings_documents_kind_check
  check (kind in ('profile','invoice','kids','privacy'));
alter table public.settings_documents enable row level security;
revoke all on public.settings_documents from public, anon, authenticated;
grant select, insert, update, delete on public.settings_documents to service_role;

-- Narrow service-role RPCs keep the Auth schema and its credentials private.
create or replace function public.settings_session_active(owner_id uuid, session_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select from auth.sessions s where s.user_id = owner_id and s.id = session_id
    and (s.not_after is null or s.not_after > now()));
$$;

create or replace function public.settings_sessions(owner_id uuid, current_sid uuid, operation text, target_sid uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  removed integer := 0;
  items jsonb;
begin
  -- Serialize competing account-level device management operations.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text, 1));
  if not public.settings_session_active(owner_id, current_sid) then return null; end if;
  if operation = 'revoke' then
    delete from auth.sessions where user_id = owner_id and id = target_sid;
    get diagnostics removed = row_count;
    return jsonb_build_object('revoked', removed = 1, 'self', current_sid = target_sid);
  elsif operation = 'others' then
    delete from auth.sessions where user_id = owner_id and id <> current_sid;
    get diagnostics removed = row_count;
  elsif operation is distinct from 'list' then
    raise exception 'Invalid session operation';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'current', s.id = current_sid,
    'label', case
      when s.user_agent ilike '%Edg/%' then 'Edge'
      when s.user_agent ilike '%Firefox/%' then 'Firefox'
      when s.user_agent ilike '%Chrome/%' then 'Chrome'
      when s.user_agent ilike '%Safari/%' then 'Safari'
      else 'Browser' end,
    'createdAt', s.created_at, 'lastSeenAt', coalesce(s.updated_at, s.created_at)
  ) order by s.updated_at desc nulls last, s.id), '[]'::jsonb) into items
  from auth.sessions s where s.user_id = owner_id and (s.not_after is null or s.not_after > now());
  return jsonb_build_object('sessions', items, 'revoked', removed);
end
$$;
revoke all on function public.settings_session_active(uuid,uuid), public.settings_sessions(uuid,uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.settings_session_active(uuid,uuid), public.settings_sessions(uuid,uuid,text,uuid) to service_role;
notify pgrst, 'reload schema';
commit;
