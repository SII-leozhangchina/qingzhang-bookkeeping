import { supabaseServiceHeaders, verifyToken } from '../../server-auth.mjs';
import { visibleForSharing, filterTransactions, generateInviteCode } from '../../server-organizations.mjs';

// Mirror of the organizations API handler in server.mjs, extracted so tests
// can drive it with a mock Supabase and per-user ledger files.
// The REST transport is injectable: production passes {supabaseUrl, serviceKey}
// (real fetch); the isolated local development environment passes
// {createRestClient} whose client persists to local JSON files with the same
// query shapes. Business rules run identically in both cases.
export function createOrganizationsApi({supabaseUrl, serviceKey, readLedger, createRestClient}) {
  const rest = createRestClient
    ? (url, init) => createRestClient.request(url, init)
    : (url, init) => fetch(url, init);
  const restUrl = supabaseUrl ? supabaseUrl.replace(/\/$/, '') : '';
  const headers = () => ({...supabaseServiceHeaders(serviceKey), 'Content-Type': 'application/json'});
  const select = async (table, query) => {
    const response = await rest(`${restUrl}/rest/v1/${table}?${query}`, {headers: headers()});
    if (!response.ok) throw Error(`supabase ${table} select failed: ${response.status}`);
    return response.json();
  };
  const insert = async (table, rows) => {
    const response = await rest(`${restUrl}/rest/v1/${table}`, {method: 'POST', headers: {...headers(), Prefer: 'return=representation'}, body: JSON.stringify(rows)});
    if (!response.ok) throw Error(`supabase ${table} insert failed: ${response.status}`);
    return response.json();
  };
  const update = async (table, query, patch) => {
    const response = await rest(`${restUrl}/rest/v1/${table}?${query}`, {method: 'PATCH', headers: {...headers(), Prefer: 'return=representation'}, body: JSON.stringify(patch)});
    if (!response.ok) throw Error(`supabase ${table} update failed: ${response.status}`);
    return response.json();
  };
  const remove = async (table, query) => {
    const response = await rest(`${restUrl}/rest/v1/${table}?${query}`, {method: 'DELETE', headers: {...headers(), Prefer: 'return=minimal'}});
    if (!response.ok) throw Error(`supabase ${table} delete failed: ${response.status}`);
  };

  // JWKS verification is only reachable when a real Supabase URL is provided
  // (integration tests and production). The localdev environment authenticates
  // upstream in server.mjs and never calls this helper.
  const verifyTokenOf = async token => verifyToken(token, {jwks: await fetchJwks(), supabaseUrl: supabaseUrl.replace(/\/$/, '')});
  let jwks = null;
  const fetchJwks = async () => {
    if (jwks) return jwks;
    if (!supabaseUrl) throw new Error('organizations-api：未配置 supabaseUrl，无法验证令牌。');
    const response = await fetch(`${supabaseUrl}/auth/v1/.well-known/jwks.json`);
    jwks = await response.json();
    return jwks;
  };

  async function myOrganizations(user) {
    // A pending invitation targets the email, not the (still unknown) user id.
    const email = (user.email || '').toLowerCase();
    const memberships = await select('organization_members', `or=(user_id.eq.${user.userId},email.eq.${encodeURIComponent(email)})&select=*`);
    const pending = memberships.filter(m => m.status === 'pending' && m.email === email);
    const active = memberships.filter(m => m.status === 'active' && m.user_id === user.userId);
    const orgIds = [...new Set(memberships.map(m => m.org_id))];
    const orgs = orgIds.length ? await select('organizations', `id=in.(${orgIds.join(',')})&select=*`) : [];
    return {
      invitations: pending.map(m => ({orgId: m.org_id, name: (orgs.find(o => o.id === m.org_id) || {}).name || '组织', role: m.role, email: m.email})),
      organizations: active.map(m => ({id: m.org_id, name: (orgs.find(o => o.id === m.org_id) || {}).name || '组织', role: m.role, memberCount: 1})),
    };
  }

  async function createOrganization(user, name) {
    const trimmed = String(name || '').trim();
    if (!trimmed || trimmed.length > 60) throw {status: 400, message: '组织名称需为 1 至 60 个字符。'};
    const [org] = await insert('organizations', [{name: trimmed, created_by: user.userId, invite_code: generateInviteCode()}]);
    await insert('organization_members', [{org_id: org.id, user_id: user.userId, email: user.email, role: 'admin', status: 'active', joined_at: new Date().toISOString()}]);
    return {id: org.id, name: org.name, inviteCode: org.invite_code};
  }

  async function requireMembership(orgId, userId) {
    const [member] = await select('organization_members', `org_id=eq.${encodeURIComponent(orgId)}&user_id=eq.${userId}&select=*`);
    if (!member || member.status !== 'active') throw {status: 403, message: '你不是该组织的成员。'};
    return member;
  }

  async function organizationDetail(user, orgId) {
    await requireMembership(orgId, user.userId);
    const [org] = await select('organizations', `id=eq.${encodeURIComponent(orgId)}&select=*`);
    const members = await select('organization_members', `org_id=eq.${encodeURIComponent(orgId)}&order=joined_at&select=*`);
    const sharings = await select('account_sharings', `org_id=eq.${encodeURIComponent(orgId)}&select=*`);
    return {
      id: orgId, name: org.name, inviteCode: memberIsAdmin(members, user.userId) ? org.invite_code : null,
      members: members.filter(m => m.status !== 'declined').map(m => ({userId: m.user_id, email: m.email, role: m.role, status: m.status, joinedAt: m.joined_at})),
      sharings: sharings.filter(s => members.some(m => m.user_id === s.owner_id && m.status === 'active')).map(s => ({
        id: s.id, ownerId: s.owner_id, ownerEmail: (members.find(m => m.user_id === s.owner_id) || {}).email || '',
        accountId: s.account_id, accountName: s.account_name, currency: s.currency,
        detailVisibility: s.detail_visibility, balanceVisibility: s.balance_visibility,
        filterMode: s.filter_mode,
        filter: s.owner_id === user.userId && s.filter_json ? {...s.filter_json, _snapshotDate: undefined} : null,
        sharedAt: s.shared_at, snapshotDate: s.snapshot_date || s.filter_json?._snapshotDate || null,
      })),
    };
  }
  const memberIsAdmin = (members, userId) => members.some(m => m.user_id === userId && m.role === 'admin');

  async function invite(user, orgId, email) {
    const [member] = await select('organization_members', `org_id=eq.${encodeURIComponent(orgId)}&user_id=eq.${user.userId}&select=*`);
    if (!member || member.status !== 'active' || member.role !== 'admin') throw {status: 403, message: '只有管理员可以邀请成员。'};
    const target = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)) throw {status: 400, message: '请输入有效的邮箱地址。'};
    const existing = await select('organization_members', `org_id=eq.${encodeURIComponent(orgId)}&email=eq.${encodeURIComponent(target)}&select=*`);
    if (existing.some(m => m.status === 'active')) throw {status: 400, message: '该邮箱已是组织成员。'};
    if (existing.length) await update('organization_members', `org_id=eq.${encodeURIComponent(orgId)}&email=eq.${encodeURIComponent(target)}`, {status: 'pending'});
    else await insert('organization_members', [{org_id: orgId, user_id: crypto.randomUUID(), email: target, role: 'member', status: 'pending'}]);
    return {invited: target};
  }

  async function join(user, orgId, code) {
    const [org] = await select('organizations', `id=eq.${encodeURIComponent(orgId)}&select=*`);
    if (!org) throw {status: 404, message: '组织不存在。'};
    // Match by own user_id first, then by an email invitation that has not been
    // claimed yet (invitation rows carry a placeholder user id).
    const byId = await select('organization_members', `org_id=eq.${encodeURIComponent(orgId)}&user_id=eq.${user.userId}&select=*`);
    const email = (user.email || '').toLowerCase();
    const byEmail = email ? await select('organization_members', `org_id=eq.${encodeURIComponent(orgId)}&email=eq.${encodeURIComponent(email)}&status=eq.pending&select=*`) : [];
    const membership = byId[0] || byEmail[0];
    if (byId[0]?.status === 'active') throw {status: 400, message: '你已经是该组织成员。'};
    if (membership) {
      if (membership.status !== 'pending') throw {status: 400, message: '无法重复加入。'};
      // Adopt the invitation row under the real user id when it was a placeholder.
      if (membership.user_id !== user.userId) await remove('organization_members', `org_id=eq.${encodeURIComponent(orgId)}&user_id=eq.${membership.user_id}`);
      await insertOrUpdateMembership(orgId, user, membership.role === 'admin' ? 'admin' : 'member');
      return {joined: org.name};
    }
    if (!code || code !== org.invite_code) throw {status: 403, message: '邀请码不正确。'};
    await insertOrUpdateMembership(orgId, user, 'member');
    return {joined: org.name};
  }
  async function insertOrUpdateMembership(orgId, user, role) {
    const existing = await select('organization_members', `org_id=eq.${encodeURIComponent(orgId)}&user_id=eq.${user.userId}&select=*`);
    if (existing.length) await update('organization_members', `org_id=eq.${encodeURIComponent(orgId)}&user_id=eq.${user.userId}`, {status: 'active', role, email: (user.email || '').toLowerCase(), joined_at: new Date().toISOString()});
    else await insert('organization_members', [{org_id: orgId, user_id: user.userId, email: (user.email || '').toLowerCase(), role, status: 'active', joined_at: new Date().toISOString()}]);
  }

  // Join by invite code alone: the caller does not know the org id up front.
  async function joinWithCode(user, code) {
    const codeValue = String(code || '').trim();
    if (!/^[0-9]{6}$/.test(codeValue)) throw {status: 400, message: '邀请码应为 6 位数字。'};
    const [org] = await select('organizations', `invite_code=eq.${codeValue}&select=*`);
    if (!org) throw {status: 404, message: '邀请码对应的组织不存在。'};
    const result = await join(user, org.id, codeValue);
    return {orgId: org.id, name: org.name, ...result};
  }

  async function declineInvitation(user, orgId) {
    await update('organization_members', `org_id=eq.${encodeURIComponent(orgId)}&email=eq.${encodeURIComponent((user.email || '').toLowerCase())}&status=eq.pending`, {status: 'declined'});
    return {declined: true};
  }

  async function leave(user, orgId) {
    const members = await select('organization_members', `org_id=eq.${encodeURIComponent(orgId)}&status=eq.active&select=*`);
    const me = members.find(m => m.user_id === user.userId);
    if (!me) throw {status: 403, message: '你不是该组织的成员。'};
    if (me.role === 'admin' && members.length > 1) {
      const otherAdmins = members.filter(m => m.role === 'admin' && m.user_id !== user.userId);
      if (!otherAdmins.length) throw {status: 400, message: '组织还有其他成员，需先转让管理员或移除其他成员后才能退出。'};
    }
    await remove('account_sharings', `org_id=eq.${encodeURIComponent(orgId)}&owner_id=eq.${user.userId}`);
    await remove('organization_members', `org_id=eq.${encodeURIComponent(orgId)}&user_id=eq.${user.userId}`);
    return {left: true};
  }

  async function removeMember(user, orgId, targetUserId) {
    const [me] = await select('organization_members', `org_id=eq.${encodeURIComponent(orgId)}&user_id=eq.${user.userId}&select=*`);
    if (!me || me.status !== 'active' || me.role !== 'admin') throw {status: 403, message: '只有管理员可以移除成员。'};
    if (targetUserId === user.userId) throw {status: 400, message: '不能移除自己，请使用退出组织。'};
    await remove('account_sharings', `org_id=eq.${encodeURIComponent(orgId)}&owner_id=eq.${encodeURIComponent(targetUserId)}`);
    await remove('organization_members', `org_id=eq.${encodeURIComponent(orgId)}&user_id=eq.${encodeURIComponent(targetUserId)}`);
    return {removed: true};
  }

  async function saveSharing(user, orgId, sharing) {
    await requireMembership(orgId, user.userId);
    if (sharing.owner_id && sharing.owner_id !== user.userId) throw {status: 403, message: '只有账户所有者可以修改共享设置。'};
    const detail = ['none', 'all', 'filtered'].includes(sharing.detail_visibility) ? sharing.detail_visibility : 'none';
    const balance = ['none', 'visible'].includes(sharing.balance_visibility) ? sharing.balance_visibility : 'none';
    if (detail === 'filtered' && !sharing.filter_json) throw {status: 400, message: '请先设置筛选条件。'};
    const mode = ['existing', 'rolling'].includes(sharing.filter_mode) ? sharing.filter_mode : 'rolling';
    const ledger = await readLedger(user.userId);
    const account = (ledger?.accounts || []).find(a => a.id === sharing.account_id);
    if (!account) throw {status: 400, message: '未在当前账本中找到该账户。'};
    // The deployed account_sharings table predates the snapshot_date column;
    // keep the existing-mode cutoff inside filter_json instead of a dedicated column.
    const snapshotDate = mode === 'existing' ? (ledger?.transactions || []).map(t => t.date).sort().pop() || null : null;
    const filterPayload = detail === 'filtered' ? sharing.filter_json : null;
    const filterJson = snapshotDate ? {...(filterPayload || {}), _snapshotDate: snapshotDate} : filterPayload;
    const row = {
      org_id: orgId, owner_id: user.userId, account_id: account.id, account_name: account.name, currency: account.currency,
      detail_visibility: detail, balance_visibility: balance,
      filter_json: filterJson,
      filter_mode: mode,
      shared_at: new Date().toISOString(),
    };
    const existing = await select('account_sharings', `org_id=eq.${encodeURIComponent(orgId)}&owner_id=eq.${user.userId}&account_id=eq.${encodeURIComponent(account.id)}&select=*`);
    if (existing.length) await update('account_sharings', `id=eq.${existing[0].id}`, row);
    else await insert('account_sharings', [row]);
    return {saved: account.name};
  }

  async function unshare(user, orgId, accountId) {
    await requireMembership(orgId, user.userId);
    await remove('account_sharings', `org_id=eq.${encodeURIComponent(orgId)}&owner_id=eq.${user.userId}&account_id=eq.${encodeURIComponent(accountId)}`);
    return {removed: true};
  }

  // Core: everything the current member may see in this organization.
  async function visibleData(user, orgId) {
    await requireMembership(orgId, user.userId);
    const sharings = await select('account_sharings', `org_id=eq.${encodeURIComponent(orgId)}&select=*`);
    const members = await select('organization_members', `org_id=eq.${encodeURIComponent(orgId)}&status=eq.active&select=*`);
    const result = [];
    for (const sharing of sharings) {
      if (!members.some(m => m.user_id === sharing.owner_id)) continue;
      const ledger = await readLedger(sharing.owner_id);
      if (!ledger) continue;
      const view = visibleForSharing(sharing, ledger);
      result.push({
        ownerId: sharing.owner_id,
        ownerEmail: (members.find(m => m.user_id === sharing.owner_id) || {}).email || '',
        account: view.account ? {...view.account, name: sharing.account_name} : {id: sharing.account_id, name: sharing.account_name, currency: sharing.currency},
        rows: view.rows,
        balance: view.balance,
        detailVisibility: sharing.detail_visibility,
        balanceVisibility: sharing.balance_visibility,
      });
    }
    const rows = result.flatMap(item => item.rows.map(t => ({...t, sharedBy: item.ownerEmail, accountLabel: t.account || sharing_accountName(item)})));
    const balances = result.filter(item => item.balance !== null);
    return {accounts: result, rows, visibleBalanceCount: balances.length};
    function sharing_accountName(item) {return item.account.name;}
  }

  // Dry-run of what a member would see for one sharing (used by the preview UI).
  async function previewSharing(user, orgId, ownerId, accountId) {
    await requireMembership(orgId, user.userId);
    if (ownerId !== user.userId) throw {status: 403, message: '只能预览自己的共享设置。'};
    const [sharing] = await select('account_sharings', `org_id=eq.${encodeURIComponent(orgId)}&owner_id=eq.${encodeURIComponent(ownerId)}&account_id=eq.${encodeURIComponent(accountId)}&select=*`);
    if (!sharing) throw {status: 404, message: '尚未共享该账户。'};
    const ledger = await readLedger(ownerId);
    const view = visibleForSharing(sharing, ledger);
    return {count: view.rows.length, balance: view.balance};
  }

  return {myOrganizations, createOrganization, organizationDetail, invite, join, joinWithCode, declineInvitation, leave, removeMember, saveSharing, unshare, visibleData, previewSharing, filterTransactions};
}
