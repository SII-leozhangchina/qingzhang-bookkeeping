import { generateInviteCode } from '../../server-organizations.mjs';
import settle from '../../dist/shared/group-settle.cjs';

const KINDS = ['trip', 'home', 'event', 'gift', 'other'];
// 与账本金额一致的宽松币种口径：3 字母大写即可（账本币种白名单随用户数据变化，
// 这里不引入固定清单，与 ledger 现有行为保持宽松一致）。
const CURRENCY_PATTERN = /^[A-Z]{3}$/;

// localdev 文件存储的群组业务接口。分摊校验与组详情投影也供 cloud 适配器使用。
export function createGroupsApi({ createRestClient }) {
  const rest = createRestClient
    ? (url, init) => createRestClient.request(url, init)
    : (url, init) => fetch(url, init);
  const headers = () => ({ 'apikey': '', 'Authorization': '', 'Content-Type': 'application/json' });
  const select = async (table, query) => {
    const response = await rest(`/rest/v1/${table}?${query}`, { headers: headers() });
    if (!response.ok) throw Error(`groups ${table} select failed: ${response.status}`);
    return response.json();
  };
  const insert = async (table, rows) => {
    const response = await rest(`/rest/v1/${table}`, { method: 'POST', headers: { ...headers(), Prefer: 'return=representation' }, body: JSON.stringify(rows) });
    if (!response.ok) throw Error(`groups ${table} insert failed: ${response.status}`);
    return response.json();
  };
  const update = async (table, query, patch) => {
    const response = await rest(`/rest/v1/${table}?${query}`, { method: 'PATCH', headers: { ...headers(), Prefer: 'return=representation' }, body: JSON.stringify(patch) });
    if (!response.ok) throw Error(`groups ${table} update failed: ${response.status}`);
    return response.json();
  };
  const remove = async (table, query) => {
    const response = await rest(`/rest/v1/${table}?${query}`, { method: 'DELETE', headers: { ...headers(), Prefer: 'return=minimal' } });
    if (!response.ok) throw Error(`groups ${table} delete failed: ${response.status}`);
  };

  const amountCentsOf = amount => settle.toCents(amount);
  const activeMembersOf = async groupId => select('group_members', `group_id=eq.${groupId}&status=eq.active&select=*`);
  const loadExpenses = async groupId => select('group_expenses', `group_id=eq.${groupId}&order=created_at&select=*`);
  const loadSettlements = async groupId => select('group_settlements', `group_id=eq.${groupId}&order=created_at&select=*`);
  // 存储行的金额字段是 amount_cents；netBalances 输入形状是 {paid_by, amount, shares}，
  // 这里做一次字段适配（金额已经是整数分，不再二次换算）。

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
      const net = groupNet(members, expenses, settlements);
      result.push({
        id: group.id, name: group.name, kind: group.kind, currency: group.currency,
        memberCount: members.length, myRole: m.role, myNet: net[user.userId] / 100,
      });
    }
    return {
      groups: result,
      invitations: pending.map(m => ({ groupId: m.group_id, name: (groups.find(g => g.id === m.group_id) || {}).name || '群组', role: m.role, email: m.email })),
    };
  }

  async function createGroup(user, { name, kind, currency } = {}) {
    const trimmed = String(name || '').trim();
    if (!trimmed || trimmed.length > 40) throw { status: 400, message: '组名需为 1 至 40 个字符。' };
    if (!KINDS.includes(kind)) throw { status: 400, message: '组类型需为 trip / home / event / gift / other。' };
    const code = String(currency || '').trim();
    if (!CURRENCY_PATTERN.test(code)) throw { status: 400, message: '币种需为 3 个字母（如 CNY / USD）。' };
    const [group] = await insert('groups', [{ name: trimmed, kind, currency: code.toUpperCase(), created_by: user.userId, invite_code: generateInviteCode() }]);
    await insert('group_members', [{ group_id: group.id, user_id: user.userId, email: (user.email || '').toLowerCase(), role: 'admin', status: 'active', joined_at: new Date().toISOString() }]);
    return { id: group.id, name: group.name, inviteCode: group.invite_code, kind: group.kind, currency: group.currency };
  }

  async function join(user, groupId, code) {
    const [group] = await select('groups', `id=eq.${groupId}&select=*`);
    if (!group) throw { status: 404, message: '群组不存在。' };
    const byId = await select('group_members', `group_id=eq.${groupId}&user_id=eq.${user.userId}&select=*`);
    const email = (user.email || '').toLowerCase();
    const byEmail = email ? await select('group_members', `group_id=eq.${groupId}&email=eq.${encodeURIComponent(email)}&status=eq.pending&select=*`) : [];
    const membership = byId[0] || byEmail[0];
    if (byId[0]?.status === 'active') throw { status: 400, message: '你已经是该组成员。' };
    if (membership) {
      if (membership.status !== 'pending') throw { status: 400, message: '无法重复加入。' };
      // 邮箱占位行（占位 userId）由真实用户认领，与组织 join 同款语义。
      if (membership.user_id !== user.userId) await remove('group_members', `group_id=eq.${groupId}&user_id=eq.${membership.user_id}`);
      await insertOrUpdateMembership(groupId, user, membership.role === 'admin' ? 'admin' : 'member');
      return { joined: group.name };
    }
    if (!code || code !== group.invite_code) throw { status: 403, message: '邀请码不正确。' };
    await insertOrUpdateMembership(groupId, user, 'member');
    return { joined: group.name };
  }
  async function insertOrUpdateMembership(groupId, user, role) {
    const existing = await select('group_members', `group_id=eq.${groupId}&user_id=eq.${user.userId}&select=*`);
    if (existing.length) await update('group_members', `group_id=eq.${groupId}&user_id=eq.${user.userId}`, { status: 'active', role, email: (user.email || '').toLowerCase(), joined_at: new Date().toISOString() });
    else await insert('group_members', [{ group_id: groupId, user_id: user.userId, email: (user.email || '').toLowerCase(), role, status: 'active', joined_at: new Date().toISOString() }]);
  }

  async function joinWithCode(user, code) {
    const codeValue = String(code || '').trim();
    if (!/^[0-9]{6}$/.test(codeValue)) throw { status: 400, message: '邀请码应为 6 位数字。' };
    const [group] = await select('groups', `invite_code=eq.${codeValue}&select=*`);
    if (!group) throw { status: 404, message: '邀请码对应的群组不存在。' };
    const result = await join(user, group.id, codeValue);
    return { groupId: group.id, name: group.name, ...result };
  }

  async function groupDetail(user, groupId) {
    await requireMembership(groupId, user.userId);
    const [group] = await select('groups', `id=eq.${groupId}&select=*`);
    if (!group) throw { status: 404, message: '群组不存在。' };
    const members = await select('group_members', `group_id=eq.${groupId}&order=joined_at&select=*`);
    const expenses = await loadExpenses(groupId);
    const settlements = await loadSettlements(groupId);
    return groupView(user, group, members, expenses, settlements);
  }

  async function addExpense(user, groupId, { paid_by, description, amount, date, split_mode, split } = {}) {
    await requireMembership(groupId, user.userId);
    const members = await activeMembersOf(groupId);
    const fields = expenseFields(user, groupId, members, {paid_by, description, amount, date, split_mode, split});
    const [expense] = await insert('group_expenses', [fields]);
    const cents = fields.amount_cents;
    return { id: expense.id, amount: cents / 100 };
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
    const net = groupNet(members, expenses, settlements);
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

  async function leave(user, groupId) {
    const members = await activeMembersOf(groupId);
    const me = members.find(m => m.user_id === user.userId);
    if (!me) throw { status: 403, message: '你不是该组的成员。' };
    // 新规则：欠款未清不能退出——净额非 0 时拒绝（组级 403）。
    const expenses = await loadExpenses(groupId);
    const settlements = await loadSettlements(groupId);
    const net = groupNet(members, expenses, settlements);
    if (Math.round(net[user.userId] || 0) !== 0) throw { status: 403, message: '还有人没结清，不能退出。' };
    if (me.role === 'admin' && members.length > 1) {
      const otherAdmins = members.filter(m => m.role === 'admin' && m.user_id !== user.userId);
      if (!otherAdmins.length) throw { status: 400, message: '组里还有其他成员，需先转让管理员或移除其他成员后才能退出。' };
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
    const net = groupNet(members, expenses, settlements);
    if (Math.round(net[targetUserId] || 0) !== 0) throw { status: 403, message: '该成员还有未结清的欠款，先结清再移除。' };
    await deleteUserRows(groupId, targetUserId);
    return { removed: true };
  }

  // 退出/移除时删除该成员名下数据行（成员行 + 录入的支出）。注意：settlement 行不删——
  // 它是全组结清历史的公共事实，删掉会让留守成员净额从 0 反弹为虚增应收（复审 #2）。
  async function deleteUserRows(groupId, userId) {
    await remove('group_expenses', `group_id=eq.${groupId}&created_by=eq.${userId}`);
    await remove('group_members', `group_id=eq.${groupId}&user_id=eq.${userId}`);
  }

  return { myGroups, createGroup, join, joinWithCode, groupDetail, addExpense, deleteExpense, settle: settleUp, invite, declineInvitation, leave, removeMember };
}

const expenseRowsOf = expenses => expenses.map(e => ({ paid_by: e.paid_by, amount: e.amount_cents, shares: e.shares }));
const settlementRowsOf = settlements => settlements.map(s => ({ from: s.from, to: s.to, amount: s.amount_cents }));
const groupNet = (members, expenses, settlements) => settle.netBalances(members.map(m => m.user_id), expenseRowsOf(expenses), settlementRowsOf(settlements));

export function groupView(user, group, members, expenses, settlements) {
  const activeMembers = members.filter(m => m.status === 'active');
  const net = groupNet(activeMembers, expenses, settlements);
  const splitSummary = expense => {
    const shares = expense.shares || {};
    const ids = Object.keys(shares);
    if (expense.split_mode === 'even') return `均摊 · ${ids.length} 人`;
    if (expense.split_mode === 'shares') return `按份额 · ${ids.length} 人`;
    return `按金额 · ${ids.length} 人`;
  };
  return {
    id: group.id, name: group.name, kind: group.kind, currency: group.currency,
    inviteCode: members.some(m => m.user_id === user.userId && m.role === 'admin') ? group.invite_code : null,
    myRole: (members.find(m => m.user_id === user.userId) || {}).role || 'member',
    members: members.filter(m => m.status !== 'declined').map(m => ({ userId: m.user_id, email: m.email, role: m.role, status: m.status, joinedAt: m.joined_at })),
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

export function expenseFields(user, groupId, members, {paid_by, description, amount, date, split_mode, split}) {
  const payer = String(paid_by || user.userId);
  if (!members.some(m => m.user_id === payer)) throw { status: 400, message: '代付人必须是该组的在册成员。' };
  const cents = settle.toCents(amount);
  if (!Number.isSafeInteger(cents) || cents <= 0) throw { status: 400, message: '金额需为大于零且最多两位小数。' };
  const text = String(description || '').trim();
  if (!text || text.length > 80) throw { status: 400, message: '描述需为 1 至 80 个字符。' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) throw { status: 400, message: '日期需为 YYYY-MM-DD。' };
  const mode = split_mode;
  const error = settle.validateSplit({ mode, split }, cents, members.map(m => m.user_id));
  if (error) throw { status: 400, message: error };
  const shares = settle.sharesOf({ mode, split }, cents, members.map(m => m.user_id));
  return {
    group_id: groupId, paid_by: payer, created_by: user.userId,
    description: text, amount_cents: cents, date, split_mode: mode, shares,
  };
}
