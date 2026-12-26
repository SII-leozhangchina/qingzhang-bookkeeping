// server/services/communities.mjs — community treasury business rules.
//
// A community IS an organization: membership and the admin role come from
// organization_members (owned by server/services/organizations.mjs; this file
// only READS organizations / organization_members and never writes them).
// The treasury tables are owned here:
//   community_settings  one row per org: currency, rules, dues, roles, rates, public page
//   community_entries   the community ledger (only approved money is in it)
//   community_requests  spending requests waiting for approval
//   community_votes     one row per (request, voter)
//   community_dues      one row per (org, member, month) once paid
//
// Transport is injectable exactly like organizations/groups: localdev passes
// {createRestClient} (file store, server/adapters/local-communities.mjs). Cloud has
// no schema yet (scripts/communities-schema.sql is a proposal, never applied), so the
// composition root registers the 404 block there instead of this service.
//
// Identity rules: the caller is always `user` from the authenticated session. Any
// user id in a request body (dues payer, role map keys) is only a TARGET and is
// checked against the active member list; it never grants anything.
//
// Errors are thrown as { status, message (Chinese), code } and translated once in
// server/features/communities.mjs.


const ROLES = ['treasurer', 'member', 'viewer'];
const RATES = ['standard', 'student', 'exempt'];
const FLOWS = ['income', 'expense'];
const VOTES = ['approve', 'decline'];
const ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MAX_CENTS = 100_000_000_000; // 1,000,000,000.00
export const DUES_CATEGORY = '会费';

const fail = (status, code, message) => { throw { status, code, message }; };

/** "12.5" | 12.5 → 1250; null when not a non-negative amount with at most 2 decimals. */
export function toCents(value) {
  const text = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : String(value ?? '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    // numbers like 1e-7 or 0.1+0.2 artefacts: accept only when they round cleanly to cents
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
    const cents = Math.round(value * 100);
    if (Math.abs(cents - value * 100) > 1e-6 || cents > MAX_CENTS) return null;
    return cents;
  }
  const [whole, fraction = ''] = text.split('.');
  const cents = Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
  return Number.isSafeInteger(cents) && cents <= MAX_CENTS ? cents : null;
}
const units = cents => Math.round(Number(cents) || 0) / 100;

function validDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(text || ''))) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

const cleanText = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max + 1);

const DEFAULT_SETTINGS = Object.freeze({
  currency: 'CNY',
  description: '',
  rules: { any_one_up_to_cents: 100000, two_treasurers_up_to_cents: 1000000 },
  dues: { amount_cents: 0, student_amount_cents: 0, due_day: 1 },
  roles: {},
  rates: {},
  public: { enabled: false },
  opening_balance_cents: 0,
});

export function createCommunitiesApi({ createRestClient, readLedger = null, now = () => new Date() }) {
  const rest = (url, init) => createRestClient.request(url, init);
  const restUrl = '';
  const headers = () => ({ 'Content-Type': 'application/json' });
  const select = async (table, query) => {
    const response = await rest(`${restUrl}/rest/v1/${table}?${query}`, { headers: headers() });
    if (!response.ok) throw Error(`communities ${table} select failed: ${response.status}`);
    return response.json();
  };
  const insert = async (table, rows) => {
    const response = await rest(`${restUrl}/rest/v1/${table}`, { method: 'POST', headers: { ...headers(), Prefer: 'return=representation' }, body: JSON.stringify(rows) });
    if (!response.ok) throw Error(`communities ${table} insert failed: ${response.status}`);
    return response.json();
  };
  const update = async (table, query, patch) => {
    const response = await rest(`${restUrl}/rest/v1/${table}?${query}`, { method: 'PATCH', headers: { ...headers(), Prefer: 'return=representation' }, body: JSON.stringify(patch) });
    if (!response.ok) throw Error(`communities ${table} update failed: ${response.status}`);
    return response.json();
  };
  const remove = async (table, query) => {
    const response = await rest(`${restUrl}/rest/v1/${table}?${query}`, { method: 'DELETE', headers: { ...headers(), Prefer: 'return=minimal' } });
    if (!response.ok) throw Error(`communities ${table} delete failed: ${response.status}`);
  };
  const q = value => encodeURIComponent(String(value));

  // Per-community serialisation of read-check-write sequences (votes, dues, entries,
  // settings) inside this process. The cloud schema backs the same invariants with
  // unique constraints (see scripts/communities-schema.sql).
  const locks = new Map();
  function withLock(key, task) {
    const previous = locks.get(key) || Promise.resolve();
    const run = previous.then(task, task);
    const tail = run.catch(() => {});
    locks.set(key, tail);
    tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
    return run;
  }

  // ------------------------------------------------------------ time
  const pad = value => String(value).padStart(2, '0');
  const todayText = () => { const d = now(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const currentMonth = () => todayText().slice(0, 7);
  const currentYear = () => Number(todayText().slice(0, 4));
  const nowIso = () => now().toISOString();

  // ------------------------------------------------------------ context
  const checkId = (value, message = '社区不存在。') => {
    const text = String(value || '');
    if (!ID_PATTERN.test(text)) fail(404, 'not_found', message);
    return text;
  };

  async function loadSettingsRow(orgId) {
    const [row] = await select('community_settings', `org_id=eq.${q(orgId)}&select=*`);
    return row || null;
  }
  function settingsOf(row) {
    const base = row || {};
    const rawNicks = base.public?.nicknames;
    const nicknames = rawNicks && typeof rawNicks === 'object' && !Array.isArray(rawNicks) ? { ...rawNicks } : {};
    return {
      currency: CURRENCY_PATTERN.test(base.currency || '') ? base.currency : DEFAULT_SETTINGS.currency,
      description: typeof base.description === 'string' ? base.description : '',
      rules: { ...DEFAULT_SETTINGS.rules, ...(base.rules || {}) },
      dues: { ...DEFAULT_SETTINGS.dues, ...(base.dues || {}) },
      roles: { ...(base.roles || {}) },
      rates: { ...(base.rates || {}) },
      public: { enabled: Boolean(base.public?.enabled), nicknames },
      opening_balance_cents: Number(base.opening_balance_cents) || 0,
      updated_at: base.updated_at || null,
    };
  }
  /** Admins of the organization are always treasurers; otherwise the community role map (default member). */
  const roleOf = (member, settings) => (member.role === 'admin' ? 'treasurer' : ROLES.includes(settings.roles[member.user_id]) ? settings.roles[member.user_id] : 'member');
  const rateOf = (member, settings) => (RATES.includes(settings.rates[member.user_id]) ? settings.rates[member.user_id] : 'standard');
  const duesCentsFor = (member, settings) => {
    if (roleOf(member, settings) === 'viewer') return 0;
    const rate = rateOf(member, settings);
    if (rate === 'exempt') return 0;
    return Math.max(0, Number(rate === 'student' ? settings.dues.student_amount_cents : settings.dues.amount_cents) || 0);
  };

  async function profileNamesFor(members, settings, caller = null) {
    const map = new Map();
    if (caller?.userId && caller?.name) map.set(caller.userId, String(caller.name).trim());
    const nicks = settings?.public?.nicknames || {};
    if (typeof readLedger === 'function') {
      const ids = [...new Set(members.filter(m => !nicks[m.user_id]).map(m => m.user_id))];
      await Promise.all(ids.map(async id => {
        try {
          const ledger = await readLedger(id);
          const profile = ledger?.qz?.profile || {};
          const name = cleanText(profile.preferredName || profile.displayName || '', 40);
          if (name && name.length <= 40) map.set(id, name);
        } catch { /* ignore unreadable ledger */ }
      }));
    }
    for (const [id, nick] of Object.entries(nicks)) {
      const clean = cleanText(nick, 30);
      if (clean && clean.length <= 30) map.set(id, clean);
    }
    return map;
  }

  /** Everything a request needs: the org, the caller's active membership and role, settings and members. */
  async function contextFor(user, rawOrgId) {
    const orgId = checkId(rawOrgId);
    const [me] = await select('organization_members', `org_id=eq.${q(orgId)}&user_id=eq.${q(user.userId)}&select=*`);
    if (!me || me.status !== 'active') fail(403, 'not_member', '你不是该社区的成员。');
    const [org] = await select('organizations', `id=eq.${q(orgId)}&select=*`);
    if (!org) fail(404, 'not_found', '社区不存在。');
    const settingsRow = await loadSettingsRow(orgId);
    const settings = settingsOf(settingsRow);
    const members = (await select('organization_members', `org_id=eq.${q(orgId)}&status=eq.active&select=*`))
      .sort((a, b) => String(a.joined_at || '').localeCompare(String(b.joined_at || '')));
    const profileNames = await profileNamesFor(members, settings, user);
    return { orgId, org, me, role: roleOf(me, settings), settings, settingsRow, members, profileNames };
  }
  const requireRole = (ctx, roles, code, message) => { if (!roles.includes(ctx.role)) fail(403, code, message); };

  // ------------------------------------------------------------ reads
  const loadEntries = orgId => select('community_entries', `org_id=eq.${q(orgId)}&select=*`);
  const loadRequests = orgId => select('community_requests', `org_id=eq.${q(orgId)}&select=*`);
  const loadVotes = orgId => select('community_votes', `org_id=eq.${q(orgId)}&select=*`);
  const loadDues = (orgId, month) => select('community_dues', `org_id=eq.${q(orgId)}&month=eq.${q(month)}&select=*`);

  const voidTargetOf = entry => {
    const match = /^void:(.+)$/.exec(String(entry?.source_key || ''));
    return match ? match[1] : null;
  };
  const reversedIdsOf = entries => new Set(entries.map(voidTargetOf).filter(Boolean));
  const effectiveFlowContribution = (entry, targetFlow) => {
    const amount = Number(entry.amount_cents) || 0;
    if (voidTargetOf(entry)) {
      const originalFlow = entry.flow === 'income' ? 'expense' : 'income';
      return originalFlow === targetFlow ? -amount : 0;
    }
    return entry.flow === targetFlow ? amount : 0;
  };
  const nettedInOut = rows => {
    const rawIn = rows.reduce((sum, e) => sum + effectiveFlowContribution(e, 'income'), 0);
    const rawOut = rows.reduce((sum, e) => sum + effectiveFlowContribution(e, 'expense'), 0);
    return {
      inCents: Math.max(0, rawIn) + Math.max(0, -rawOut),
      outCents: Math.max(0, rawOut) + Math.max(0, -rawIn),
    };
  };

  const entrySigned = entry => (entry.flow === 'income' ? 1 : -1) * (Number(entry.amount_cents) || 0);
  const treasuryCents = (settings, entries) => settings.opening_balance_cents + entries.reduce((sum, entry) => sum + entrySigned(entry), 0);
  const emailOf = (members, userId) => (members.find(m => m.user_id === userId) || {}).email || '';

  // ------------------------------------------------------------ approval rules
  /** Who may vote on a request, given the current members and roles (the requester never). */
  function eligibleVoters(request, ctx) {
    const others = ctx.members.filter(m => m.user_id !== request.requester_id);
    if (request.tier === 'members') return others.filter(m => roleOf(m, ctx.settings) !== 'viewer').map(m => m.user_id);
    return others.filter(m => roleOf(m, ctx.settings) === 'treasurer').map(m => m.user_id);
  }
  const neededFor = (tier, eligibleCount) => (tier === 'one' ? 1 : tier === 'two' ? 2 : Math.floor(eligibleCount / 2) + 1);

  /** Tier from the amount; a treasurer tier with too few treasurers (excluding the requester) goes to a members' vote. */
  function tierFor(amountCents, requesterId, ctx) {
    const { any_one_up_to_cents: one, two_treasurers_up_to_cents: two } = ctx.settings.rules;
    let tier = amountCents <= one ? 'one' : amountCents <= two ? 'two' : 'members';
    let escalated = false;
    if (tier !== 'members') {
      const treasurers = ctx.members.filter(m => m.user_id !== requesterId && roleOf(m, ctx.settings) === 'treasurer').length;
      if (treasurers < neededFor(tier, 0)) { tier = 'members'; escalated = true; }
    }
    return { tier, escalated };
  }

  function outcomeOf(request, votes, ctx) {
    const mine = votes.filter(v => v.request_id === request.id);
    const approvals = mine.filter(v => v.vote === 'approve').length;
    const declines = mine.filter(v => v.vote === 'decline').length;
    const eligible = eligibleVoters(request, ctx);
    const needed = neededFor(request.tier, eligible.length);
    let status = 'waiting';
    if (request.tier === 'members') {
      if (approvals >= needed) status = 'approved';
      else if (declines > eligible.length - needed) status = 'declined';
    } else if (declines > 0) status = 'declined';
    else if (approvals >= needed) status = 'approved';
    return { approvals, declines, needed, eligible, status };
  }

  function requestView(request, votes, ctx, userId) {
    const live = request.status === 'waiting' ? outcomeOf(request, votes, ctx) : null;
    const mine = votes.filter(v => v.request_id === request.id).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    const myVote = mine.find(v => v.voter_id === userId);
    const eligible = live ? live.eligible : [];
    const canVote = Boolean(live) && !myVote && request.requester_id !== userId && eligible.includes(userId);
    return {
      id: request.id,
      title: request.title,
      amount: units(request.amount_cents),
      currency: ctx.settings.currency,
      category: request.category,
      note: request.note || '',
      receipts: Number(request.receipts) || 0,
      requesterId: request.requester_id,
      requesterEmail: emailOf(ctx.members, request.requester_id) || request.requester_email || '',
      tier: request.tier,
      escalated: Boolean(request.escalated),
      status: request.status,
      needed: live ? live.needed : Number(request.needed) || 0,
      approvals: mine.filter(v => v.vote === 'approve').length,
      declines: mine.filter(v => v.vote === 'decline').length,
      eligible: eligible.map(id => ({ userId: id, email: emailOf(ctx.members, id), voted: mine.find(v => v.voter_id === id)?.vote || null })),
      votes: mine.map(v => ({ userId: v.voter_id, email: emailOf(ctx.members, v.voter_id) || v.voter_email || '', vote: v.vote, note: v.note || '', at: v.created_at })),
      myVote: myVote?.vote || null,
      canVote,
      createdAt: request.created_at,
      decidedAt: request.decided_at || null,
      entryId: request.entry_id || null,
    };
  }

  // ------------------------------------------------------------ writes shared
  /** Insert a ledger entry once per source key (request id or member:month). Idempotent. */
  async function entryOnce(orgId, sourceKey, row) {
    const [existing] = await select('community_entries', `org_id=eq.${q(orgId)}&source_key=eq.${q(sourceKey)}&select=*`);
    if (existing) return { entry: existing, created: false };
    const [entry] = await insert('community_entries', [{ ...row, org_id: orgId, source_key: sourceKey }]);
    return { entry, created: true };
  }

  function entryView(entry, ctx, reversedIds = new Set()) {
    const reversalOf = voidTargetOf(entry);
    return {
      id: entry.id,
      date: entry.date,
      amount: units(entry.amount_cents),
      flow: entry.flow,
      category: entry.category,
      note: entry.note || '',
      receipts: Number(entry.receipts) || 0,
      source: entry.source || 'manual',
      requestId: entry.request_id || null,
      approvals: entry.approvals ?? null,
      needed: entry.needed ?? null,
      reversed: reversedIds.has(entry.id),
      reversalOf,
      createdBy: entry.created_by,
      createdByEmail: emailOf(ctx.members, entry.created_by) || entry.created_by_email || '',
      createdAt: entry.created_at,
    };
  }
  const sortEntries = entries => [...entries].sort((a, b) => (String(b.date).localeCompare(String(a.date))) || String(b.created_at).localeCompare(String(a.created_at)));

  // ------------------------------------------------------------ settings view
  function settingsView(ctx) {
    const s = ctx.settings;
    const roles = {};
    const rates = {};
    for (const member of ctx.members) { roles[member.user_id] = roleOf(member, s); rates[member.user_id] = rateOf(member, s); }
    return {
      currency: s.currency,
      description: s.description,
      rules: { anyOneUpTo: units(s.rules.any_one_up_to_cents), twoTreasurersUpTo: units(s.rules.two_treasurers_up_to_cents) },
      dues: { amount: units(s.dues.amount_cents), studentAmount: units(s.dues.student_amount_cents), dueDay: Number(s.dues.due_day) || 1 },
      roles,
      rates,
      public: { enabled: s.public.enabled, showMembers: false },
      openingBalance: units(s.opening_balance_cents),
      configured: Boolean(ctx.settingsRow),
    };
  }

  // ================================================================= API

  async function detail(user, orgId) {
    const ctx = await contextFor(user, orgId);
    const entries = await loadEntries(ctx.orgId);
    const requests = await loadRequests(ctx.orgId);
    const month = currentMonth();
    const year = String(currentYear());
    const dues = await loadDues(ctx.orgId, month);
    const owing = ctx.members.filter(m => duesCentsFor(m, ctx.settings) > 0);
    const paid = owing.filter(m => dues.some(d => d.user_id === m.user_id));
    const thisYear = entries.filter(entry => String(entry.date).startsWith(year));
    const { inCents: yearInCents, outCents: yearOutCents } = nettedInOut(thisYear);
    const myDueCents = duesCentsFor(ctx.me, ctx.settings);
    return {
      id: ctx.orgId,
      name: ctx.org.name,
      myRole: ctx.role,
      isAdmin: ctx.me.role === 'admin',
      settings: settingsView(ctx),
      summary: {
        treasury: units(treasuryCents(ctx.settings, entries)),
        currency: ctx.settings.currency,
        inThisYear: units(yearInCents),
        outThisYear: units(yearOutCents),
        pendingCount: requests.filter(r => r.status === 'waiting').length,
        duesPaid: paid.length,
        duesTotal: owing.length,
        duesCollected: units(dues.reduce((sum, d) => sum + (Number(d.amount_cents) || 0), 0)),
        duesExpected: units(owing.reduce((sum, m) => sum + duesCentsFor(m, ctx.settings), 0)),
        month,
        entryCount: entries.length,
        myDues: { month, amount: units(myDueCents), paid: dues.some(d => d.user_id === ctx.me.user_id), owes: myDueCents > 0 },
      },
      members: ctx.members.map(m => ({
        userId: m.user_id,
        email: m.email,
        displayName: ctx.profileNames.get(m.user_id) || '',
        role: roleOf(m, ctx.settings),
        rate: rateOf(m, ctx.settings),
        isAdmin: m.role === 'admin',
        joinedAt: m.joined_at || null,
      })),
    };
  }

  async function saveSettings(user, orgId, body = {}) {
    const checked = checkId(orgId);
    return withLock(checked, async () => {
      const ctx = await contextFor(user, checked);
      requireRole(ctx, ['treasurer'], 'treasurer_only', '只有财务可以修改社区设置。');
      const next = settingsOf(ctx.settingsRow);
      const memberIds = new Set(ctx.members.map(m => m.user_id));
      if (body.currency !== undefined) {
        const code = String(body.currency || '').trim().toUpperCase();
        if (!CURRENCY_PATTERN.test(code)) fail(400, 'invalid_currency', '币种需为 3 个字母（如 CNY / USD）。');
        if (code !== next.currency && (await loadEntries(ctx.orgId)).length) fail(400, 'currency_locked', '已有账目，不能再更改币种。');
        next.currency = code;
      }
      if (body.description !== undefined) {
        const text = cleanText(body.description, 280);
        if (text.length > 280) fail(400, 'invalid_description', '简介最多 280 个字符。');
        next.description = text;
      }
      if (body.rules !== undefined) {
        const one = toCents(body.rules?.anyOneUpTo);
        const two = toCents(body.rules?.twoTreasurersUpTo);
        if (one === null || two === null) fail(400, 'invalid_rules', '审批额度需为不小于零、最多两位小数的金额。');
        if (one > two) fail(400, 'invalid_rules', '单人审批额度不能高于两人审批额度。');
        next.rules = { any_one_up_to_cents: one, two_treasurers_up_to_cents: two };
      }
      if (body.dues !== undefined) {
        const amount = toCents(body.dues?.amount ?? 0);
        const student = toCents(body.dues?.studentAmount ?? 0);
        const day = Number(body.dues?.dueDay ?? 1);
        if (amount === null || student === null) fail(400, 'invalid_dues', '会费需为不小于零、最多两位小数的金额。');
        if (!Number.isInteger(day) || day < 1 || day > 28) fail(400, 'invalid_due_day', '缴费日需为每月 1 至 28 日。');
        next.dues = { amount_cents: amount, student_amount_cents: student, due_day: day };
      }
      if (body.roles !== undefined) {
        if (!body.roles || typeof body.roles !== 'object' || Array.isArray(body.roles)) fail(400, 'invalid_roles', '角色设置格式无效。');
        for (const [target, role] of Object.entries(body.roles)) {
          if (!memberIds.has(target)) fail(400, 'not_a_member', '角色只能分配给在册成员。');
          if (!ROLES.includes(role)) fail(400, 'invalid_roles', '角色只能是财务、成员或只读。');
          next.roles[target] = role;
        }
      }
      if (body.rates !== undefined) {
        if (!body.rates || typeof body.rates !== 'object' || Array.isArray(body.rates)) fail(400, 'invalid_rates', '会费档位格式无效。');
        for (const [target, rate] of Object.entries(body.rates)) {
          if (!memberIds.has(target)) fail(400, 'not_a_member', '会费档位只能设置给在册成员。');
          if (!RATES.includes(rate)) fail(400, 'invalid_rates', '会费档位只能是标准、学生或免缴。');
          next.rates[target] = rate;
        }
      }
      if (body.public !== undefined) next.public = { enabled: Boolean(body.public?.enabled), nicknames: { ...(next.public?.nicknames || {}) } };
      if (body.openingBalance !== undefined) {
        const cents = toCents(body.openingBalance);
        if (cents === null) fail(400, 'invalid_opening', '期初余额需为不小于零、最多两位小数的金额。');
        next.opening_balance_cents = cents;
      }
      // Members who left keep nothing in the maps.
      for (const map of [next.roles, next.rates, next.public.nicknames]) for (const key of Object.keys(map || {})) if (!memberIds.has(key)) delete map[key];
      const row = { org_id: ctx.orgId, currency: next.currency, description: next.description, rules: next.rules, dues: next.dues, roles: next.roles, rates: next.rates, public: next.public, opening_balance_cents: next.opening_balance_cents, updated_by: user.userId, updated_at: nowIso() };
      if (ctx.settingsRow) await update('community_settings', `org_id=eq.${q(ctx.orgId)}`, row);
      else await insert('community_settings', [row]);
      return detail(user, ctx.orgId);
    });
  }

  async function updateMemberName(user, orgId, body = {}) {
    const checked = checkId(orgId);
    return withLock(checked, async () => {
      const ctx = await contextFor(user, checked);
      const targetId = body.userId === undefined || body.userId === null || body.userId === '' ? user.userId : String(body.userId);
      if (targetId !== user.userId && ctx.role !== 'treasurer') fail(403, 'treasurer_only', '只有本人或财务可以修改成员昵称。');
      if (!ctx.members.some(m => m.user_id === targetId)) fail(400, 'not_a_member', '只能修改在册成员的昵称。');
      const clean = cleanText(body.name, 30);
      if (clean.length > 30) fail(400, 'invalid_name', '昵称最多 30 个字符。');
      const next = settingsOf(ctx.settingsRow);
      const nicknames = { ...(next.public.nicknames || {}) };
      if (clean) nicknames[targetId] = clean;
      else delete nicknames[targetId];
      next.public = { enabled: next.public.enabled, nicknames };
      const row = { org_id: ctx.orgId, currency: next.currency, description: next.description, rules: next.rules, dues: next.dues, roles: next.roles, rates: next.rates, public: next.public, opening_balance_cents: next.opening_balance_cents, updated_by: user.userId, updated_at: nowIso() };
      if (ctx.settingsRow) await update('community_settings', `org_id=eq.${q(ctx.orgId)}`, row);
      else await insert('community_settings', [row]);
      return { userId: targetId, displayName: clean };
    });
  }

  async function listEntries(user, orgId) {
    const ctx = await contextFor(user, orgId);
    const entries = await loadEntries(ctx.orgId);
    const reversedIds = reversedIdsOf(entries);
    return {
      currency: ctx.settings.currency,
      treasury: units(treasuryCents(ctx.settings, entries)),
      openingBalance: units(ctx.settings.opening_balance_cents),
      entries: sortEntries(entries).map(entry => entryView(entry, ctx, reversedIds)),
    };
  }

  function validateEntryFields(body, { requireDate = true } = {}) {
    const cents = toCents(body.amount);
    if (cents === null || cents <= 0) fail(400, 'invalid_amount', '金额需为大于零且最多两位小数。');
    const category = cleanText(body.category, 40);
    if (!category || category.length > 40) fail(400, 'invalid_category', '类别需为 1 至 40 个字符。');
    const note = cleanText(body.note, 200);
    if (note.length > 200) fail(400, 'invalid_note', '说明最多 200 个字符。');
    const receipts = body.receipts === undefined || body.receipts === '' ? 0 : Number(body.receipts);
    if (!Number.isInteger(receipts) || receipts < 0 || receipts > 99) fail(400, 'invalid_receipts', '票据数量需为 0 至 99 的整数。');
    if (requireDate && !validDate(body.date)) fail(400, 'invalid_date', '日期需为 YYYY-MM-DD。');
    return { cents, category, note, receipts };
  }

  async function addEntry(user, orgId, body = {}) {
    const checked = checkId(orgId);
    return withLock(checked, async () => {
      const ctx = await contextFor(user, checked);
      requireRole(ctx, ['treasurer'], 'treasurer_only', '只有财务可以记账。');
      if (!FLOWS.includes(body.flow)) fail(400, 'invalid_flow', '收支方向需为 income 或 expense。');
      const fields = validateEntryFields(body);
      // Spending above the one-treasurer limit must go through a request and its votes.
      if (body.flow === 'expense' && fields.cents > ctx.settings.rules.any_one_up_to_cents) fail(400, 'needs_approval', '超过单人审批额度的支出需要先发起申请，再按规则审批。');
      const [entry] = await insert('community_entries', [{
        org_id: ctx.orgId, date: body.date, amount_cents: fields.cents, flow: body.flow, category: fields.category,
        note: fields.note, receipts: fields.receipts, source: 'manual', created_by: user.userId, created_by_email: (user.email || '').toLowerCase(),
      }]);
      return { entry: entryView(entry, ctx) };
    });
  }

  async function reverseEntry(user, orgId, entryId, body = {}) {
    const checked = checkId(orgId);
    const id = checkId(entryId, '没有这笔账目。');
    return withLock(checked, async () => {
      const ctx = await contextFor(user, checked);
      requireRole(ctx, ['treasurer'], 'treasurer_only', '只有财务可以红冲账目。');
      const [entry] = await select('community_entries', `id=eq.${q(id)}&org_id=eq.${q(ctx.orgId)}&select=*`);
      if (!entry) fail(404, 'entry_missing', '没有这笔账目。');
      if (voidTargetOf(entry)) fail(400, 'is_reversal', '红冲记录不能再次红冲。');
      if (entry.source === 'dues') fail(400, 'dues_use_unpay', '会费记录请前往“会费”页撤销登记。');
      const [existingVoid] = await select('community_entries', `org_id=eq.${q(ctx.orgId)}&source_key=eq.${q(`void:${entry.id}`)}&select=*`);
      if (existingVoid) fail(400, 'already_reversed', '这笔账目已经红冲过了。');
      const reason = cleanText(body.reason, 80);
      if (reason.length > 80) fail(400, 'invalid_note', '红冲原因最多 80 个字符。');
      const oppositeFlow = entry.flow === 'income' ? 'expense' : 'income';
      const label = entry.note || entry.category;
      const voidNote = cleanText(`【红冲】${label}${reason ? `（${reason}）` : ''}`, 200).slice(0, 200);
      const { entry: reversal } = await entryOnce(ctx.orgId, `void:${entry.id}`, {
        date: todayText(),
        amount_cents: entry.amount_cents,
        flow: oppositeFlow,
        category: entry.category,
        note: voidNote,
        receipts: 0,
        source: 'manual',
        request_id: entry.request_id || null,
        created_by: user.userId,
        created_by_email: (user.email || '').toLowerCase(),
      });
      return { entry: entryView(reversal, ctx) };
    });
  }

  async function listRequests(user, orgId) {
    const ctx = await contextFor(user, orgId);
    const requests = await loadRequests(ctx.orgId);
    const votes = await loadVotes(ctx.orgId);
    const order = { waiting: 0, approved: 1, declined: 1 };
    const sorted = [...requests].sort((a, b) => (order[a.status] - order[b.status]) || String(b.decided_at || b.created_at).localeCompare(String(a.decided_at || a.created_at)));
    return {
      currency: ctx.settings.currency,
      rules: settingsView(ctx).rules,
      myRole: ctx.role,
      requests: sorted.map(request => requestView(request, votes, ctx, user.userId)),
    };
  }

  async function createRequest(user, orgId, body = {}) {
    const checked = checkId(orgId);
    return withLock(checked, async () => {
      const ctx = await contextFor(user, checked);
      requireRole(ctx, ['treasurer', 'member'], 'viewer_readonly', '只读成员不能发起申请或投票。');
      const title = cleanText(body.title, 80);
      if (!title || title.length > 80) fail(400, 'invalid_title', '申请标题需为 1 至 80 个字符。');
      const fields = validateEntryFields(body, { requireDate: false });
      const { tier, escalated } = tierFor(fields.cents, user.userId, ctx);
      const probe = { requester_id: user.userId, tier };
      if (!eligibleVoters(probe, ctx).length) fail(400, 'no_voters', '社区里还没有其他人可以审批，暂时不能发起申请。');
      const [request] = await insert('community_requests', [{
        org_id: ctx.orgId, requester_id: user.userId, requester_email: (user.email || '').toLowerCase(), title,
        amount_cents: fields.cents, category: fields.category, note: fields.note, receipts: fields.receipts,
        tier, escalated, status: 'waiting',
      }]);
      return { request: requestView(request, [], ctx, user.userId) };
    });
  }

  async function vote(user, orgId, requestId, body = {}) {
    const checked = checkId(orgId);
    const id = checkId(requestId, '没有这笔申请。');
    return withLock(checked, async () => {
      const ctx = await contextFor(user, checked);
      const [request] = await select('community_requests', `id=eq.${q(id)}&org_id=eq.${q(ctx.orgId)}&select=*`);
      if (!request) fail(404, 'request_missing', '没有这笔申请。');
      if (!VOTES.includes(body.vote)) fail(400, 'invalid_vote', '投票只能是 approve 或 decline。');
      if (request.status !== 'waiting') fail(400, 'decided', '这笔申请已经有结果了。');
      if (request.requester_id === user.userId) fail(403, 'own_request', '不能审批自己发起的申请。');
      if (ctx.role === 'viewer') fail(403, 'viewer_readonly', '只读成员不能发起申请或投票。');
      if (request.tier !== 'members' && ctx.role !== 'treasurer') fail(403, 'treasurers_only', '这笔申请由财务审批，成员不能投票。');
      const votes = await loadVotes(ctx.orgId);
      if (votes.some(v => v.request_id === request.id && v.voter_id === user.userId)) fail(400, 'already_voted', '你已经投过票了。');
      const note = cleanText(body.note, 200).slice(0, 200);
      const [saved] = await insert('community_votes', [{ org_id: ctx.orgId, request_id: request.id, voter_id: user.userId, voter_email: (user.email || '').toLowerCase(), vote: body.vote, note, role: ctx.role }]);
      const allVotes = [...votes, saved];
      const outcome = outcomeOf(request, allVotes, ctx);
      let decided = request;
      if (outcome.status === 'approved') {
        const { entry } = await entryOnce(ctx.orgId, `request:${request.id}`, {
          date: todayText(), amount_cents: request.amount_cents, flow: 'expense', category: request.category,
          note: request.title, receipts: Number(request.receipts) || 0, source: 'request', request_id: request.id,
          approvals: outcome.approvals, needed: outcome.needed,
          created_by: request.requester_id, created_by_email: request.requester_email || '',
        });
        [decided] = await update('community_requests', `id=eq.${q(request.id)}&org_id=eq.${q(ctx.orgId)}`, { status: 'approved', decided_at: nowIso(), entry_id: entry.id, needed: outcome.needed });
      } else if (outcome.status === 'declined') {
        [decided] = await update('community_requests', `id=eq.${q(request.id)}&org_id=eq.${q(ctx.orgId)}`, { status: 'declined', decided_at: nowIso(), needed: outcome.needed });
      }
      return { outcome: outcome.status, request: requestView(decided || request, allVotes, ctx, user.userId) };
    });
  }

  function checkMonth(value, { optional = true } = {}) {
    if ((value === undefined || value === null || value === '') && optional) return currentMonth();
    const text = String(value || '');
    const match = text.match(MONTH_PATTERN);
    if (!match || Number(match[1]) < 2000 || Number(match[1]) > 2100) fail(400, 'invalid_month', '月份需为 YYYY-MM。');
    return text;
  }

  async function duesFor(user, orgId, month) {
    const ctx = await contextFor(user, orgId);
    const target = checkMonth(month);
    const paidRows = await loadDues(ctx.orgId, target);
    const rows = ctx.members.map(member => {
      const cents = duesCentsFor(member, ctx.settings);
      const paidRow = paidRows.find(d => d.user_id === member.user_id);
      return {
        userId: member.user_id, email: member.email, displayName: ctx.profileNames.get(member.user_id) || '',
        role: roleOf(member, ctx.settings), rate: rateOf(member, ctx.settings),
        owes: cents > 0, amount: units(paidRow ? paidRow.amount_cents : cents), paid: Boolean(paidRow),
        paidAt: paidRow?.paid_at || null, recordedBy: paidRow?.recorded_by || null, recordedByEmail: paidRow ? emailOf(ctx.members, paidRow.recorded_by) : '',
      };
    });
    const owing = rows.filter(row => row.owes || row.paid);
    const isTreasurer = ctx.role === 'treasurer';
    return {
      month: target,
      currency: ctx.settings.currency,
      dues: settingsView(ctx).dues,
      paidCount: owing.filter(row => row.paid).length,
      totalCount: owing.filter(row => row.owes).length,
      collected: units(paidRows.reduce((sum, d) => sum + (Number(d.amount_cents) || 0), 0)),
      expected: units(ctx.members.reduce((sum, m) => sum + duesCentsFor(m, ctx.settings), 0)),
      // Data isolation: only treasurers see who else has (not) paid; members see their own row.
      members: isTreasurer ? rows : rows.filter(row => row.userId === user.userId),
      me: rows.find(row => row.userId === user.userId) || null,
      canRecordOthers: isTreasurer,
    };
  }

  async function payDues(user, orgId, body = {}) {
    const checked = checkId(orgId);
    return withLock(checked, async () => {
      const ctx = await contextFor(user, checked);
      const month = checkMonth(body.month, { optional: true });
      const [year, monthNumber] = month.split('-').map(Number);
      const nowMonth = currentMonth().split('-').map(Number);
      if ((year - nowMonth[0]) * 12 + (monthNumber - nowMonth[1]) > 12) fail(400, 'invalid_month', '最多只能提前一年登记会费。');
      const targetId = body.userId === undefined || body.userId === null || body.userId === '' ? user.userId : String(body.userId);
      if (targetId !== user.userId && ctx.role !== 'treasurer') fail(403, 'treasurer_only', '只有财务可以替其他成员登记会费。');
      const member = ctx.members.find(m => m.user_id === targetId);
      if (!member) fail(400, 'not_a_member', '只能为在册成员登记会费。');
      const [existing] = await select('community_dues', `org_id=eq.${q(ctx.orgId)}&user_id=eq.${q(targetId)}&month=eq.${q(month)}&select=*`);
      if (existing) return { userId: targetId, month, amount: units(existing.amount_cents), paid: true, already: true, entryId: existing.entry_id || null };
      const cents = duesCentsFor(member, ctx.settings);
      if (cents <= 0) fail(400, 'no_dues', '该成员这个月不需要交会费。');
      const { entry } = await entryOnce(ctx.orgId, `dues:${targetId}:${month}`, {
        date: todayText(), amount_cents: cents, flow: 'income', category: DUES_CATEGORY,
        note: `${month} · ${member.email || ''}`.trim(), receipts: 0, source: 'dues',
        created_by: user.userId, created_by_email: (user.email || '').toLowerCase(),
      });
      await insert('community_dues', [{ org_id: ctx.orgId, user_id: targetId, month, amount_cents: cents, paid_at: nowIso(), recorded_by: user.userId, entry_id: entry.id }]);
      return { userId: targetId, month, amount: units(cents), paid: true, already: false, entryId: entry.id };
    });
  }

  async function unpayDues(user, orgId, body = {}) {
    const checked = checkId(orgId);
    return withLock(checked, async () => {
      const ctx = await contextFor(user, checked);
      requireRole(ctx, ['treasurer'], 'treasurer_only', '只有财务可以撤销会费登记。');
      const month = checkMonth(body.month, { optional: true });
      const targetId = body.userId === undefined || body.userId === null || body.userId === '' ? user.userId : String(body.userId);
      if (!ID_PATTERN.test(targetId)) fail(400, 'not_a_member', '未找到该成员。');
      const [existing] = await select('community_dues', `org_id=eq.${q(ctx.orgId)}&user_id=eq.${q(targetId)}&month=eq.${q(month)}&select=*`);
      if (!existing) fail(404, 'dues_not_paid', '该成员本月尚未登记缴费。');
      // Delete community_dues BEFORE community_entries because community_dues.entry_id references community_entries(id).
      await remove('community_dues', `org_id=eq.${q(ctx.orgId)}&user_id=eq.${q(targetId)}&month=eq.${q(month)}`);
      await remove('community_entries', `org_id=eq.${q(ctx.orgId)}&source_key=eq.${q(`dues:${targetId}:${month}`)}`);
      return { userId: targetId, month, paid: false, unpaid: true };
    });
  }

  function yearTotals(settings, entries, year, requests) {
    const prefix = String(year);
    const before = entries.filter(e => String(e.date) < `${prefix}-01-01`);
    const inside = entries.filter(e => String(e.date).startsWith(prefix));
    const months = Array.from({ length: 12 }, (_, index) => {
      const key = `${prefix}-${pad(index + 1)}`;
      const rows = inside.filter(e => String(e.date).startsWith(key));
      const { inCents: mIn, outCents: mOut } = nettedInOut(rows);
      return { month: key, in: units(mIn), out: units(mOut) };
    });
    const byCategory = flow => {
      const map = new Map();
      for (const e of inside) {
        const contrib = effectiveFlowContribution(e, flow);
        if (!contrib) continue;
        const slot = map.get(e.category) || { category: e.category, amount: 0, count: 0 };
        slot.amount += contrib;
        slot.count += contrib > 0 ? 1 : -1;
        map.set(e.category, slot);
      }
      return [...map.values()]
        .filter(item => item.amount > 0)
        .sort((a, b) => b.amount - a.amount)
        .map(item => ({ ...item, count: Math.max(1, item.count), amount: units(item.amount) }));
    };
    const { inCents, outCents } = nettedInOut(inside);
    const startCents = settings.opening_balance_cents + before.reduce((s, e) => s + entrySigned(e), 0);
    const yearRequests = requests.filter(r => String(r.decided_at || r.created_at || '').startsWith(prefix));
    return {
      totals: { in: units(inCents), out: units(outCents), net: units(inCents - outCents), start: units(startCents), end: units(startCents + inCents - outCents) },
      months,
      byCategory: { in: byCategory('income'), out: byCategory('expense') },
      approvals: { approved: yearRequests.filter(r => r.status === 'approved').length, declined: yearRequests.filter(r => r.status === 'declined').length, waiting: requests.filter(r => r.status === 'waiting').length },
      receipts: inside.reduce((s, e) => s + (Number(e.receipts) || 0), 0),
      entryCount: inside.length,
    };
  }

  function checkYear(value) {
    if (value === undefined || value === null || value === '') return currentYear();
    const year = Number(value);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) fail(400, 'invalid_year', '年份需为 2000 至 2100 之间的四位数。');
    return year;
  }

  async function report(user, orgId, year) {
    const ctx = await contextFor(user, orgId);
    const target = checkYear(year);
    const entries = await loadEntries(ctx.orgId);
    const requests = await loadRequests(ctx.orgId);
    const years = [...new Set([currentYear(), ...entries.map(e => Number(String(e.date).slice(0, 4))).filter(Number.isInteger)])].sort((a, b) => b - a);
    return { id: ctx.orgId, name: ctx.org.name, year: target, years, currency: ctx.settings.currency, members: ctx.members.length, publicEnabled: ctx.settings.public.enabled, ...yearTotals(ctx.settings, entries, target, requests) };
  }

  /** Unauthenticated. Only when the treasurers turned the public page on; totals only. */
  async function publicPage(orgId, year) {
    const id = checkId(orgId, '这个社区没有公开页面。');
    const row = await loadSettingsRow(id);
    const settings = settingsOf(row);
    if (!row || !settings.public.enabled) fail(404, 'not_public', '这个社区没有公开页面。');
    const [org] = await select('organizations', `id=eq.${q(id)}&select=*`);
    if (!org) fail(404, 'not_public', '这个社区没有公开页面。');
    const target = checkYear(year);
    const entries = await loadEntries(id);
    const requests = await loadRequests(id);
    const totals = yearTotals(settings, entries, target, requests);
    const strip = list => list.map(({ category, amount }) => ({ category, amount }));
    return {
      id, name: org.name, description: settings.description, currency: settings.currency, year: target,
      treasury: units(treasuryCents(settings, entries)),
      totals: { in: totals.totals.in, out: totals.totals.out },
      months: totals.months,
      byCategory: { in: strip(totals.byCategory.in), out: strip(totals.byCategory.out) },
      approvals: { approved: totals.approvals.approved },
      updatedAt: settings.updated_at,
    };
  }

  /** Things waiting for the caller across their active communities (consumed by inbox-items.js). */
  async function inbox(user) {
    const memberships = (await select('organization_members', `user_id=eq.${q(user.userId)}&status=eq.active&select=*`))
      .filter(m => ID_PATTERN.test(String(m.org_id || '')));
    if (!memberships.length) return { items: [] };
    const ids = memberships.map(m => m.org_id).join(',');
    const orgs = await select('organizations', `id=in.(${ids})&select=*`);
    const settingsRows = await select('community_settings', `org_id=in.(${ids})&select=*`);
    const waiting = await select('community_requests', `org_id=in.(${ids})&status=eq.waiting&select=*`);
    const myVotes = await select('community_votes', `org_id=in.(${ids})&voter_id=eq.${q(user.userId)}&select=*`);
    const month = currentMonth();
    const myDues = await select('community_dues', `org_id=in.(${ids})&user_id=eq.${q(user.userId)}&month=eq.${q(month)}&select=*`);
    const items = [];
    for (const membership of memberships) {
      const org = orgs.find(o => o.id === membership.org_id);
      if (!org) continue;
      const settings = settingsOf(settingsRows.find(row => row.org_id === org.id));
      const role = roleOf(membership, settings);
      if (role === 'viewer') continue;
      for (const request of waiting.filter(r => r.org_id === org.id)) {
        if (request.requester_id === user.userId) continue;
        if (request.tier !== 'members' && role !== 'treasurer') continue;
        if (myVotes.some(v => v.request_id === request.id)) continue;
        items.push({ communityId: org.id, communityName: org.name, kind: 'vote', requestId: request.id, title: request.title, amount: units(request.amount_cents), currency: settings.currency, at: request.created_at || '' });
      }
      const dueCents = duesCentsFor(membership, settings);
      if (dueCents > 0 && !myDues.some(d => d.org_id === org.id)) {
        items.push({ communityId: org.id, communityName: org.name, kind: 'dues', title: org.name, amount: units(dueCents), currency: settings.currency, at: `${month}-${pad(Math.min(28, Math.max(1, Number(settings.dues.due_day) || 1)))}` });
      }
    }
    return { items };
  }

  return { detail, saveSettings, updateMemberName, listEntries, addEntry, reverseEntry, listRequests, createRequest, vote, duesFor, payDues, unpayDues, report, publicPage, inbox };
}
