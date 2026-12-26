import { generateInviteCode } from '../../server-organizations.mjs';
import settle from '../../dist/shared/group-settle.cjs';

const KINDS = ['trip', 'home', 'event', 'gift', 'other'];
// 与账本金额一致的宽松币种口径：3 字母大写即可（账本币种白名单随用户数据变化，
// 这里不引入固定清单，与 ledger 现有行为保持宽松一致）。
const CURRENCY_PATTERN = /^[A-Z]{3}$/;

const VIRTUAL_EMAIL_RE = /^virtual:(.+)@qingzhang\.virtual$/i;
const isVirtualEmail = email => VIRTUAL_EMAIL_RE.test(String(email || ''));
function virtualNameOf(email) {
  const match = VIRTUAL_EMAIL_RE.exec(String(email || ''));
  if (!match) return '';
  try { return decodeURIComponent(match[1]).trim(); } catch { return match[1].trim(); }
}
const encodeVirtualEmail = name => `virtual:${encodeURIComponent(name)}@qingzhang.virtual`;
const cleanNick = (value, max = 30) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max + 1);

// Together 分账（Group）业务规则。传输层与 organizations / communities 一致：
// localdev 注入 {createRestClient}（文件存储客户端），cloud 传入 {supabaseUrl, serviceKey}。
export function createGroupsApi({ createRestClient, readLedger = null } = {}) {
  const rest = (url, init) => createRestClient.request(url, init);
  const restUrl = '';
  const headers = () => ({ 'Content-Type': 'application/json' });
  const select = async (table, query) => {
    const response = await rest(`${restUrl}/rest/v1/${table}?${query}`, { headers: headers() });
    if (!response.ok) throw Error(`groups ${table} select failed: ${response.status}`);
    return response.json();
  };
  const insert = async (table, rows) => {
    const response = await rest(`${restUrl}/rest/v1/${table}`, { method: 'POST', headers: { ...headers(), Prefer: 'return=representation' }, body: JSON.stringify(rows) });
    if (!response.ok) throw Error(`groups ${table} insert failed: ${response.status}`);
    return response.json();
  };
  const update = async (table, query, patch) => {
    const response = await rest(`${restUrl}/rest/v1/${table}?${query}`, { method: 'PATCH', headers: { ...headers(), Prefer: 'return=representation' }, body: JSON.stringify(patch) });
    if (!response.ok) throw Error(`groups ${table} update failed: ${response.status}`);
    return response.json();
  };
  // Schema-tolerant PATCH for optional additive columns (archived, display_name) so
  // cloud deployments running an older groups-schema.sql never crash before ALTER TABLE.
  const updateOptional = async (table, query, patch) => {
    const response = await rest(`${restUrl}/rest/v1/${table}?${query}`, { method: 'PATCH', headers: { ...headers(), Prefer: 'return=representation' }, body: JSON.stringify(patch) });
    return response.ok;
  };
  const remove = async (table, query) => {
    const response = await rest(`${restUrl}/rest/v1/${table}?${query}`, { method: 'DELETE', headers: { ...headers(), Prefer: 'return=minimal' } });
    if (!response.ok) throw Error(`groups ${table} delete failed: ${response.status}`);
  };

  const fallbackArchived = new Map();
  const fallbackDisplayNames = new Map();

  const amountCentsOf = amount => settle.toCents(amount);
  const activeMembersOf = async groupId => select('group_members', `group_id=eq.${groupId}&status=eq.active&select=*`);
  const memberIdsOf = members => members.map(m => m.user_id);
  const loadExpenses = async groupId => select('group_expenses', `group_id=eq.${groupId}&order=created_at&select=*`);
  const loadSettlements = async groupId => select('group_settlements', `group_id=eq.${groupId}&order=created_at&select=*`);
  // 存储行的金额字段是 amount_cents；netBalances 输入形状是 {paid_by, amount, shares}，
  // 这里做一次字段适配（金额已经是整数分，不再二次换算）。
  const expenseRowsOf = expenses => expenses.map(e => ({ paid_by: e.paid_by, amount: e.amount_cents, shares: e.shares }));
  const settlementRowsOf = settlements => settlements.map(s => ({ from: s.from, to: s.to, amount: s.amount_cents }));
  const netOf = (members, expenses, settlements) => settle.netBalances(memberIdsOf(members), expenseRowsOf(expenses), settlementRowsOf(settlements));

  async function setMemberDisplayName(groupId, userId, name) {
    const ok = await updateOptional('group_members', `group_id=eq.${groupId}&user_id=eq.${userId}`, { display_name: name });
    if (!ok) {
      if (name) fallbackDisplayNames.set(`${groupId}:${userId}`, name);
      else fallbackDisplayNames.delete(`${groupId}:${userId}`);
    } else {
      fallbackDisplayNames.delete(`${groupId}:${userId}`);
    }
  }

  async function profileNamesFor(members, caller = null) {
    const map = new Map();
    if (caller?.userId && caller?.name) map.set(caller.userId, String(caller.name).trim());
    if (typeof readLedger !== 'function') return map;
    const ids = [...new Set(members.filter(m => m.status === 'active' && !isVirtualEmail(m.email) && !m.display_name).map(m => m.user_id))];
    await Promise.all(ids.map(async id => {
      try {
        const ledger = await readLedger(id);
        const profile = ledger?.qz?.profile || {};
        const name = cleanNick(profile.preferredName || profile.displayName || '', 40);
        if (name && name.length <= 40) map.set(id, name);
      } catch { /* ignore unreadable ledger */ }
    }));
    return map;
  }

  function memberView(m, profileNames) {
    const isVirtual = isVirtualEmail(m.email);
    const displayName = isVirtual
      ? virtualNameOf(m.email)
      : String(m.display_name || fallbackDisplayNames.get(`${m.group_id}:${m.user_id}`) || profileNames.get(m.user_id) || '').trim();
    return {
      userId: m.user_id,
      email: isVirtual ? '' : m.email,
      displayName,
      isVirtual,
      role: m.role,
      status: m.status,
      joinedAt: m.joined_at,
    };
  }

  const groupArchivedOf = group => Boolean(group.archived ?? fallbackArchived.get(group.id) ?? false);

  async function requireMembership(groupId, userId) {
    const [member] = await select('group_members', `group_id=eq.${groupId}&user_id=eq.${userId}&select=*`);
    if (!member || member.status !== 'active') throw { status: 403, message: '你不是该组的成员。' };
    return member;
  }

  async function myGroups(user) {
    // 与 organizations-api myOrganizations 同款邮箱匹配语义：pending 邀请按邮箱投递。
    const email = (user.email || '').toLowerCase();
    const memberships = await select('group_members', `or=(user_id.eq.${user.userId},email.eq.${encodeURIComponent(email)})&select=*`);
    const pending = memberships.filter(m => m.status === 'pending' && m.email === email);
    const active = memberships.filter(m => m.status === 'active' && m.user_id === user.userId);
    const groupIds = [...new Set(memberships.map(m => m.group_id))];
    const groups = groupIds.length ? await select('groups', `id=in.(${groupIds.join(',')})&select=*`) : [];
    const result = [];
    for (const m of active) {
      const group = groups.find(g => g.id === m.group_id);
      if (!group) continue;
      const members = await activeMembersOf(group.id);
      const expenses = await loadExpenses(group.id);
      const settlements = await loadSettlements(group.id);
      const net = netOf(members, expenses, settlements);
      result.push({
        id: group.id, name: group.name, kind: group.kind, currency: group.currency,
        archived: groupArchivedOf(group),
        memberCount: members.length, myRole: m.role, myNet: net[user.userId] / 100,
      });
    }
    return {
      groups: result,
      invitations: pending.map(m => ({ groupId: m.group_id, name: (groups.find(g => g.id === m.group_id) || {}).name || '群组', role: m.role, email: m.email })),
    };
  }

  async function createGroup(user, { name, kind, currency, virtualMembers } = {}) {
    const trimmed = String(name || '').trim();
    if (!trimmed || trimmed.length > 40) throw { status: 400, message: '组名需为 1 至 40 个字符。' };
    if (!KINDS.includes(kind)) throw { status: 400, message: '组类型需为 trip / home / event / gift / other。' };
    const code = String(currency || '').trim();
    if (!CURRENCY_PATTERN.test(code)) throw { status: 400, message: '币种需为 3 个字母（如 CNY / USD）。' };
    const [group] = await insert('groups', [{ name: trimmed, kind, currency: code.toUpperCase(), created_by: user.userId, invite_code: generateInviteCode() }]);
    await insert('group_members', [{ group_id: group.id, user_id: user.userId, email: (user.email || '').toLowerCase(), role: 'admin', status: 'active', joined_at: new Date().toISOString() }]);
    if (user.name) await setMemberDisplayName(group.id, user.userId, cleanNick(user.name, 30).slice(0, 30));
    if (Array.isArray(virtualMembers) && virtualMembers.length) {
      const seen = new Set();
      for (const rawName of virtualMembers.slice(0, 30)) {
        const nick = cleanNick(rawName, 30);
        if (!nick || nick.length > 30 || seen.has(nick.toLowerCase())) continue;
        seen.add(nick.toLowerCase());
        await insert('group_members', [{ group_id: group.id, user_id: crypto.randomUUID(), email: encodeVirtualEmail(nick), role: 'member', status: 'active', joined_at: new Date().toISOString() }]);
      }
    }
    return { id: group.id, name: group.name, inviteCode: group.invite_code, kind: group.kind, currency: group.currency };
  }

  async function migrateVirtualToReal(groupId, virtualMember, realUserId) {
    const virtualId = virtualMember.user_id;
    const expenses = await loadExpenses(groupId);
    for (const e of expenses) {
      const paidChanged = e.paid_by === virtualId;
      const shares = { ...(e.shares || {}) };
      const shareChanged = Object.prototype.hasOwnProperty.call(shares, virtualId);
      if (!paidChanged && !shareChanged) continue;
      let nextMode = e.split_mode;
      if (shareChanged) {
        const vCents = Math.round(Number(shares[virtualId]) || 0);
        delete shares[virtualId];
        if (Object.prototype.hasOwnProperty.call(shares, realUserId)) {
          shares[realUserId] = Math.round(Number(shares[realUserId]) || 0) + vCents;
          if (nextMode === 'even') nextMode = 'exact';
        } else {
          shares[realUserId] = vCents;
        }
      }
      await update('group_expenses', `id=eq.${e.id}&group_id=eq.${groupId}`, {
        paid_by: paidChanged ? realUserId : e.paid_by,
        split_mode: nextMode,
        shares,
      });
    }
    const settlements = await loadSettlements(groupId);
    for (const s of settlements) {
      if (s.from !== virtualId && s.to !== virtualId) continue;
      const nextFrom = s.from === virtualId ? realUserId : s.from;
      const nextTo = s.to === virtualId ? realUserId : s.to;
      if (nextFrom === nextTo) await remove('group_settlements', `id=eq.${s.id}&group_id=eq.${groupId}`);
      else await update('group_settlements', `id=eq.${s.id}&group_id=eq.${groupId}`, { from: nextFrom, to: nextTo });
    }
    await remove('group_members', `group_id=eq.${groupId}&user_id=eq.${virtualId}`);
  }

  async function join(user, groupId, code, claimUserId = '') {
    const [group] = await select('groups', `id=eq.${groupId}&select=*`);
    if (!group) throw { status: 404, message: '群组不存在。' };
    const byId = await select('group_members', `group_id=eq.${groupId}&user_id=eq.${user.userId}&select=*`);
    const email = (user.email || '').toLowerCase();
    const byEmail = email ? await select('group_members', `group_id=eq.${groupId}&email=eq.${encodeURIComponent(email)}&status=eq.pending&select=*`) : [];
    const membership = byId[0] || byEmail[0];
    if (byId[0]?.status === 'active') throw { status: 400, message: '你已经是该组成员。' };
    let claimTarget = null;
    if (claimUserId) {
      const [candidate] = await select('group_members', `group_id=eq.${groupId}&user_id=eq.${encodeURIComponent(String(claimUserId))}&select=*`);
      if (!candidate || candidate.status !== 'active' || !isVirtualEmail(candidate.email)) {
        throw { status: 400, message: '该占位成员不存在或已被认领。' };
      }
      claimTarget = candidate;
    }
    if (membership) {
      if (membership.status !== 'pending') throw { status: 400, message: '无法重复加入。' };
      // 邮箱占位行（占位 userId）由真实用户认领，与组织 join 同款语义。
      if (membership.user_id !== user.userId) await remove('group_members', `group_id=eq.${groupId}&user_id=eq.${membership.user_id}`);
      await insertOrUpdateMembership(groupId, user, membership.role === 'admin' ? 'admin' : 'member');
    } else {
      if (!code || code !== group.invite_code) throw { status: 403, message: '邀请码不正确。' };
      await insertOrUpdateMembership(groupId, user, 'member');
    }
    if (claimTarget) {
      const claimedName = virtualNameOf(claimTarget.email);
      await migrateVirtualToReal(groupId, claimTarget, user.userId);
      if (claimedName) await setMemberDisplayName(groupId, user.userId, claimedName);
      return { joined: group.name, claimed: claimedName };
    }
    return { joined: group.name };
  }
  async function insertOrUpdateMembership(groupId, user, role) {
    const existing = await select('group_members', `group_id=eq.${groupId}&user_id=eq.${user.userId}&select=*`);
    if (existing.length) await update('group_members', `group_id=eq.${groupId}&user_id=eq.${user.userId}`, { status: 'active', role, email: (user.email || '').toLowerCase(), joined_at: new Date().toISOString() });
    else await insert('group_members', [{ group_id: groupId, user_id: user.userId, email: (user.email || '').toLowerCase(), role, status: 'active', joined_at: new Date().toISOString() }]);
    if (user.name && !existing[0]?.display_name) await setMemberDisplayName(groupId, user.userId, cleanNick(user.name, 30).slice(0, 30));
  }

  async function joinWithCode(user, code, claimUserId = '') {
    const codeValue = String(code || '').trim();
    if (!/^[0-9]{6}$/.test(codeValue)) throw { status: 400, message: '邀请码应为 6 位数字。' };
    const [group] = await select('groups', `invite_code=eq.${codeValue}&select=*`);
    if (!group) throw { status: 404, message: '邀请码对应的群组不存在。' };
    const result = await join(user, group.id, codeValue, claimUserId);
    return { groupId: group.id, name: group.name, ...result };
  }

  async function previewWithCode(user, code) {
    const codeValue = String(code || '').trim();
    if (!/^[0-9]{6}$/.test(codeValue)) throw { status: 400, message: '邀请码应为 6 位数字。' };
    const [group] = await select('groups', `invite_code=eq.${codeValue}&select=*`);
    if (!group) throw { status: 404, message: '邀请码对应的群组不存在。' };
    const active = await activeMembersOf(group.id);
    const alreadyMember = active.some(m => m.user_id === user.userId);
    const virtualMembers = active.filter(m => isVirtualEmail(m.email)).map(m => ({ userId: m.user_id, displayName: virtualNameOf(m.email) }));
    return {
      groupId: group.id,
      name: group.name,
      kind: group.kind,
      currency: group.currency,
      memberCount: active.length,
      alreadyMember,
      virtualMembers,
    };
  }

  async function addVirtualMember(user, groupId, name) {
    await requireMembership(groupId, user.userId);
    const clean = cleanNick(name, 30);
    if (!clean || clean.length > 30) throw { status: 400, message: '成员昵称需为 1 至 30 个字符。' };
    const active = await activeMembersOf(groupId);
    if (active.length >= 60) throw { status: 400, message: '群组成员数量已达上限。' };
    const profileNames = await profileNamesFor(active, user);
    const duplicate = active.some(m => {
      const existing = memberView(m, profileNames).displayName || String(m.email || '').split('@')[0];
      return existing && existing.toLowerCase() === clean.toLowerCase();
    });
    if (duplicate) throw { status: 400, message: '该成员昵称已在组里，请换个名字区分。' };
    const userId = crypto.randomUUID();
    await insert('group_members', [{
      group_id: groupId,
      user_id: userId,
      email: encodeVirtualEmail(clean),
      role: 'member',
      status: 'active',
      joined_at: new Date().toISOString(),
    }]);
    return { userId, displayName: clean, isVirtual: true };
  }

  async function claimVirtualMember(user, groupId, virtualUserId) {
    const me = await requireMembership(groupId, user.userId);
    if (isVirtualEmail(me.email)) throw { status: 400, message: '该占位成员不存在或已被认领。' };
    const targetId = String(virtualUserId || '').trim();
    if (!targetId || targetId === user.userId) throw { status: 400, message: '该占位成员不存在或已被认领。' };
    const [target] = await select('group_members', `group_id=eq.${groupId}&user_id=eq.${encodeURIComponent(targetId)}&select=*`);
    if (!target || target.status !== 'active' || !isVirtualEmail(target.email)) {
      throw { status: 404, message: '该占位成员不存在或已被认领。' };
    }
    const claimedName = virtualNameOf(target.email);
    await migrateVirtualToReal(groupId, target, user.userId);
    if (claimedName && !me.display_name && !fallbackDisplayNames.get(`${groupId}:${user.userId}`)) {
      await setMemberDisplayName(groupId, user.userId, claimedName);
    }
    return { claimed: claimedName, userId: user.userId };
  }

  async function updateMemberName(user, groupId, targetUserId, name) {
    const me = await requireMembership(groupId, user.userId);
    const targetId = String(targetUserId || user.userId).trim();
    const [target] = await select('group_members', `group_id=eq.${groupId}&user_id=eq.${encodeURIComponent(targetId)}&select=*`);
    if (!target || target.status === 'declined') throw { status: 404, message: '未找到该成员。' };
    const isVirtual = isVirtualEmail(target.email);
    if (!isVirtual && targetId !== user.userId && me.role !== 'admin') {
      throw { status: 403, message: '只有本人或管理员可以修改群昵称。' };
    }
    const clean = cleanNick(name, 30);
    if ((isVirtual && !clean) || clean.length > 30) throw { status: 400, message: '成员昵称需为 1 至 30 个字符。' };
    if (isVirtual) {
      await update('group_members', `group_id=eq.${groupId}&user_id=eq.${encodeURIComponent(targetId)}`, { email: encodeVirtualEmail(clean) });
    } else {
      await setMemberDisplayName(groupId, targetId, clean);
    }
    return { userId: targetId, displayName: clean };
  }

  async function groupDetail(user, groupId) {
    await requireMembership(groupId, user.userId);
    const [group] = await select('groups', `id=eq.${groupId}&select=*`);
    if (!group) throw { status: 404, message: '群组不存在。' };
    const members = await select('group_members', `group_id=eq.${groupId}&order=joined_at&select=*`);
    const activeMembers = members.filter(m => m.status === 'active');
    const profileNames = await profileNamesFor(activeMembers, user);
    const expenses = await loadExpenses(groupId);
    const settlements = await loadSettlements(groupId);
    const net = netOf(activeMembers, expenses, settlements);
    const splitSummary = expense => {
      const shares = expense.shares || {};
      const ids = Object.keys(shares);
      if (expense.split_mode === 'even') return `均摊 · ${ids.length} 人`;
      if (expense.split_mode === 'shares') return `按份额 · ${ids.length} 人`;
      return `按金额 · ${ids.length} 人`;
    };
    return {
      id: groupId, name: group.name, kind: group.kind, currency: group.currency,
      archived: groupArchivedOf(group),
      inviteCode: members.some(m => m.user_id === user.userId && m.role === 'admin') ? group.invite_code : null,
      myRole: (members.find(m => m.user_id === user.userId) || {}).role || 'member',
      members: members.filter(m => m.status !== 'declined').map(m => memberView(m, profileNames)),
      expenses: expenses.map(e => ({
        id: e.id, paid_by: e.paid_by, created_by: e.created_by, description: e.description,
        amount: e.amount_cents / 100, date: e.date, split_mode: e.split_mode,
        split: e.split_mode === 'exact' ? { amounts: Object.fromEntries(Object.entries(e.shares || {}).map(([id, cents]) => [id, cents / 100])) } : { [e.split_mode === 'shares' ? 'shares' : 'members']: e.split_mode === 'shares' ? { ...(e.shares || {}) } : Object.keys(e.shares || {}) },
        splitSummary: splitSummary(e),
      })),
      net: Object.fromEntries(Object.entries(net).map(([id, cents]) => [id, cents / 100])),
      settlePath: settle.settlementPath(net).map(t => ({ from: t.from, to: t.to, amount: t.amount / 100 })),
      settlements: settlements.map(s => ({ id: s.id, from: s.from, to: s.to, amount: s.amount_cents / 100, method: s.method, settledAt: s.settled_at })),
    };
  }

  function validateExpensePayload(members, user, { paid_by, description, amount, date, split_mode, split } = {}) {
    const payer = String(paid_by || user.userId);
    if (!members.some(m => m.user_id === payer)) throw { status: 400, message: '代付人必须是该组的在册成员。' };
    const cents = amountCentsOf(amount);
    if (cents === null || cents <= 0) throw { status: 400, message: '金额需为大于零且最多两位小数。' };
    const text = String(description || '').trim();
    if (!text || text.length > 80) throw { status: 400, message: '描述需为 1 至 80 个字符。' };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) throw { status: 400, message: '日期需为 YYYY-MM-DD。' };
    const mode = split_mode;
    const error = settle.validateSplit({ mode, split }, cents, memberIdsOf(members));
    if (error) throw { status: 400, message: error };
    const shares = settle.sharesOf({ mode, split }, cents, memberIdsOf(members));
    return { payer, cents, text, date, mode, shares };
  }

  async function addExpense(user, groupId, body = {}) {
    await requireMembership(groupId, user.userId);
    const members = await activeMembersOf(groupId);
    const { payer, cents, text, date, mode, shares } = validateExpensePayload(members, user, body);
    const [expense] = await insert('group_expenses', [{
      group_id: groupId, paid_by: payer, created_by: user.userId,
      description: text, amount_cents: cents, date, split_mode: mode, shares,
    }]);
    return { id: expense.id, amount: cents / 100 };
  }

  async function updateExpense(user, groupId, expenseId, body = {}) {
    const me = await requireMembership(groupId, user.userId);
    const [existing] = await select('group_expenses', `id=eq.${encodeURIComponent(String(expenseId || ''))}&group_id=eq.${groupId}&select=*`);
    if (!existing) throw { status: 404, message: '没有这笔支出。' };
    if (existing.created_by !== user.userId && me.role !== 'admin') {
      throw { status: 403, message: '只有录入者或管理员可以修改这笔支出。' };
    }
    const members = await activeMembersOf(groupId);
    const { payer, cents, text, date, mode, shares } = validateExpensePayload(members, user, body);
    await update('group_expenses', `id=eq.${existing.id}&group_id=eq.${groupId}`, {
      paid_by: payer, description: text, amount_cents: cents, date, split_mode: mode, shares,
    });
    return { id: existing.id, amount: cents / 100 };
  }

  async function deleteExpense(user, groupId, expenseId) {
    const me = await requireMembership(groupId, user.userId);
    const [expense] = await select('group_expenses', `id=eq.${expenseId}&group_id=eq.${groupId}&select=*`);
    if (!expense) throw { status: 404, message: '没有这笔支出。' };
    // 删除仅录入者（created_by，区别于代付人 paid_by）或 admin。
    if (expense.created_by !== user.userId && me.role !== 'admin') throw { status: 403, message: '只有录入者或管理员可以删除这笔支出。' };
    await remove('group_expenses', `id=eq.${expenseId}&group_id=eq.${groupId}`);
    return { deleted: true };
  }

  async function settleUp(user, groupId, { from, to, amount } = {}) {
    await requireMembership(groupId, user.userId);
    const members = await activeMembersOf(groupId);
    const payer = String(from || ''), receiver = String(to || '');
    if (!members.some(m => m.user_id === payer) || !members.some(m => m.user_id === receiver)) throw { status: 400, message: '结款双方都必须是该组的在册成员。' };
    if (payer === receiver) throw { status: 400, message: '结款双方不能是同一个人。' };
    const cents = amountCentsOf(amount);
    if (cents === null || cents <= 0) throw { status: 400, message: '结款金额需为大于零且最多两位小数。' };
    // 线下结清（method 固定 'offline'）：记录后净额自动按 netBalances 变化。
    const [row] = await insert('group_settlements', [{ group_id: groupId, from: payer, to: receiver, amount_cents: cents, method: 'offline', settled_at: new Date().toISOString() }]);
    const expenses = await loadExpenses(groupId);
    const settlements = await loadSettlements(groupId);
    const net = netOf(members, expenses, settlements);
    return { id: row.id, amount: cents / 100, net: Object.fromEntries(Object.entries(net).map(([id, c]) => [id, c / 100])) };
  }

  async function invite(user, groupId, email) {
    const [me] = await select('group_members', `group_id=eq.${groupId}&user_id=eq.${user.userId}&select=*`);
    if (!me || me.role !== 'admin') throw { status: 403, message: '只有管理员可以邀请成员。' };
    const target = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)) throw { status: 400, message: '请输入有效的邮箱地址。' };
    const existing = await select('group_members', `group_id=eq.${groupId}&email=eq.${target}&select=*`);
    if (existing.some(m => m.status === 'active')) throw { status: 400, message: '该邮箱已是组成员。' };
    if (existing.length) await update('group_members', `group_id=eq.${groupId}&email=eq.${target}`, { status: 'pending' });
    else await insert('group_members', [{ group_id: groupId, user_id: crypto.randomUUID(), email: target, role: 'member', status: 'pending' }]);
    return { invited: target };
  }

  async function declineInvitation(user, groupId) {
    // 邮箱邀请行的 user_id 是占位 randomUUID：按真实 userId 匹配会更新 0 行、邀请不消失
    // （复审 #5）。先按 user_id 落，再按当前用户邮箱落 pending 行。
    await update('group_members', `group_id=eq.${groupId}&user_id=eq.${user.userId}`, { status: 'declined' });
    const email = (user.email || '').toLowerCase();
    if (email) await update('group_members', `group_id=eq.${groupId}&email=eq.${encodeURIComponent(email)}&status=eq.pending`, { status: 'declined' });
    return { declined: true };
  }

  async function transferAdmin(user, groupId, targetUserId) {
    const me = await requireMembership(groupId, user.userId);
    if (me.role !== 'admin') throw { status: 403, message: '只有管理员可以转让管理员权限。' };
    const targetId = String(targetUserId || '').trim();
    if (!targetId || targetId === user.userId) throw { status: 400, message: '请选择另一位已加入的成员。' };
    const [target] = await select('group_members', `group_id=eq.${groupId}&user_id=eq.${encodeURIComponent(targetId)}&select=*`);
    if (!target || target.status !== 'active' || isVirtualEmail(target.email)) {
      throw { status: 400, message: '只能把管理员转让给已注册并加入的成员。' };
    }
    await update('group_members', `group_id=eq.${groupId}&user_id=eq.${encodeURIComponent(targetId)}`, { role: 'admin' });
    await update('group_members', `group_id=eq.${groupId}&user_id=eq.${user.userId}`, { role: 'member' });
    return { adminUserId: targetId };
  }

  async function updateGroup(user, groupId, { name, kind, archived } = {}) {
    const me = await requireMembership(groupId, user.userId);
    if (me.role !== 'admin') throw { status: 403, message: '只有管理员可以修改群组设置。' };
    const [group] = await select('groups', `id=eq.${groupId}&select=*`);
    if (!group) throw { status: 404, message: '群组不存在。' };
    const patch = {};
    if (name !== undefined) {
      const trimmed = String(name || '').trim();
      if (!trimmed || trimmed.length > 40) throw { status: 400, message: '组名需为 1 至 40 个字符。' };
      patch.name = trimmed;
    }
    if (kind !== undefined) {
      if (!KINDS.includes(kind)) throw { status: 400, message: '组类型需为 trip / home / event / gift / other。' };
      patch.kind = kind;
    }
    if (Object.keys(patch).length) await update('groups', `id=eq.${groupId}`, patch);
    let nextArchived = groupArchivedOf(group);
    if (archived !== undefined) {
      nextArchived = Boolean(archived);
      const ok = await updateOptional('groups', `id=eq.${groupId}`, { archived: nextArchived });
      if (!ok) {
        if (nextArchived) fallbackArchived.set(groupId, true);
        else fallbackArchived.delete(groupId);
      } else {
        fallbackArchived.delete(groupId);
      }
    }
    return {
      id: groupId,
      name: patch.name ?? group.name,
      kind: patch.kind ?? group.kind,
      currency: group.currency,
      archived: nextArchived,
    };
  }

  async function leave(user, groupId) {
    const members = await activeMembersOf(groupId);
    const me = members.find(m => m.user_id === user.userId);
    if (!me) throw { status: 403, message: '你不是该组的成员。' };
    // 新规则：欠款未清不能退出——净额非 0 时拒绝（组级 403）。
    const expenses = await loadExpenses(groupId);
    const settlements = await loadSettlements(groupId);
    const net = netOf(members, expenses, settlements);
    if (Math.round(net[user.userId] || 0) !== 0) throw { status: 403, message: '还有人没结清，不能退出。' };
    if (me.role === 'admin' && members.length > 1) {
      const otherAdmins = members.filter(m => m.role === 'admin' && m.user_id !== user.userId);
      const otherHumans = members.filter(m => m.user_id !== user.userId && !isVirtualEmail(m.email));
      if (!otherAdmins.length && otherHumans.length) {
        throw { status: 400, message: '组里还有其他成员，需先转让管理员或移除其他成员后才能退出。' };
      }
      if (!otherAdmins.length && !otherHumans.length && members.some(m => Math.round(net[m.user_id] || 0) !== 0)) {
        throw { status: 403, message: '还有人没结清，不能退出。' };
      }
    }
    await deleteUserRows(groupId, user.userId);
    return { left: true };
  }

  async function removeMember(user, groupId, targetUserId) {
    const [me] = await select('group_members', `group_id=eq.${groupId}&user_id=eq.${user.userId}&select=*`);
    if (!me || me.role !== 'admin') throw { status: 403, message: '只有管理员可以移除成员。' };
    if (targetUserId === user.userId) throw { status: 400, message: '不能移除自己，请使用退出群组。' };
    // 与 leave 同款净额检查：移除未结清的成员会让其份额行滞留、留守成员净额被永久扭曲
    // 且无对手方可再结清（复审 #1），一律 403 拒绝，先结清再移除。
    const members = await activeMembersOf(groupId);
    const expenses = await loadExpenses(groupId);
    const settlements = await loadSettlements(groupId);
    const net = netOf(members, expenses, settlements);
    if (Math.round(net[targetUserId] || 0) !== 0) throw { status: 403, message: '该成员还有未结清的欠款，先结清再移除。' };
    await deleteUserRows(groupId, targetUserId);
    return { removed: true };
  }

  // 退出/移除时删除该成员名下数据行（成员行）。注意：expense 与 settlement 行不删——
  // 它们是全组结清历史的公共事实，删掉会让留守成员净额反弹为虚增应收（复审 #2）。
  async function deleteUserRows(groupId, userId) {
    await remove('group_members', `group_id=eq.${groupId}&user_id=eq.${userId}`);
  }

  return {
    myGroups, createGroup, join, joinWithCode, previewWithCode,
    addVirtualMember, claimVirtualMember, updateMemberName,
    groupDetail, addExpense, updateExpense, deleteExpense,
    settle: settleUp, invite, declineInvitation,
    transferAdmin, updateGroup, leave, removeMember,
  };
}
