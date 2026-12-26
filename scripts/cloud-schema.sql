-- 清账云端账本表。执行后所有部署统一从这张表读写完整账本 JSONB 文档。
-- user_id 对应 Supabase Auth 用户；revision 由服务器维护，写入时乐观锁校验。
create table if not exists ledger_documents (
  user_id uuid primary key,
  payload jsonb not null,
  revision integer not null default 1 check (revision >= 1),
  updated_at timestamptz not null default now()
);

alter table ledger_documents enable row level security;
-- 有意不添加任何 policy：浏览器身份无法读取；只有服务器 service key（绕过 RLS）访问，
-- 且服务器逐请求验证 JWT 后才按 user_id 读写。

-- 组织、成员与账户共享设置
create table if not exists organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  created_by uuid not null,
  invite_code text not null unique check (invite_code ~ '^[0-9]{6}$'),
  created_at timestamptz not null default now()
);

create table if not exists organization_members (
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null,
  email text not null,
  role text not null default 'member' check (role in ('admin','member')),
  status text not null default 'pending' check (status in ('pending','active','declined')),
  joined_at timestamptz,
  primary key (org_id, user_id)
);

create table if not exists account_sharings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  owner_id uuid not null,
  account_id text not null,
  account_name text not null,
  currency text not null,
  detail_visibility text not null check (detail_visibility in ('none','all','filtered')),
  balance_visibility text not null check (balance_visibility in ('none','visible')),
  filter_json jsonb,
  filter_mode text not null default 'rolling' check (filter_mode in ('existing','rolling')),
  shared_at timestamptz not null default now(),
  unique (org_id, owner_id, account_id)
);

create index if not exists organization_members_user_idx on organization_members(user_id);
create index if not exists account_sharings_org_idx on account_sharings(org_id);

alter table organizations enable row level security;
alter table organization_members enable row level security;
alter table account_sharings enable row level security;

-- Do not rely on project-wide default grants. Only the backend may access these tables.
revoke all on public.ledger_documents, public.organizations, public.organization_members, public.account_sharings from public, anon, authenticated;
grant select, insert, update, delete on public.ledger_documents, public.organizations, public.organization_members, public.account_sharings to service_role;
notify pgrst, 'reload schema';
