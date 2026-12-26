import { supabaseServiceHeaders } from '../../server-auth.mjs';
import { expenseFields, groupView } from '../services/groups.mjs';
import settlement from '../../dist/shared/group-settle.cjs';
import { randomInt } from 'node:crypto';
import {
  validateSharePayload, newShareToken, TOKEN_PATTERN, renderShareHtml, renderGoneHtml,
} from '../services/report-shares.mjs';

const fail = (status, message) => { throw { status, message }; };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function createCloudCollaboration({ supabaseUrl, serviceKey }) {
  const rpc = async (name, args) => {
    const response = await fetch(supabaseUrl.replace(/\/$/, '') + '/rest/v1/rpc/qz_' + name, {
      method: 'POST', headers: { ...supabaseServiceHeaders(serviceKey), 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      if (/^PT(400|401|403|404|409)$/.test(error?.code)) fail(Number(error.code.slice(2)), error.message);
      fail(503, '云端存储暂时不可用。');
    }
    return response.json();
  };
  const snapshot = async (user, id) => {
    if (!uuid.test(id)) fail(403, '你不是该组的成员。');
    return rpc('group_detail', { actor: user.userId, gid: id });
  };
  const change = (op, user, id, data = {}) => {
    if (id && !uuid.test(id)) fail(404, '群组不存在。');
    return rpc('group_change', { actor: user.userId, gid: id, op, data });
  };
  const groupsApi = {
    async myGroups(user) {
      return rpc('group_list', { actor: user.userId });
    },
    async groupDetail(user, id) {
      const { group, members, expenses, settlements } = await snapshot(user, id);
      return groupView(user, group, members, expenses, settlements);
    },
    createGroup(user, body) {
      const name = String(body?.name || '').trim(), kind = body?.kind, currency = String(body?.currency || '').trim();
      if (!name || name.length > 40) fail(400, '组名需为 1 至 40 个字符。');
      if (!['trip','home','event','gift','other'].includes(kind)) fail(400, '组类型无效。');
      if (!/^[A-Z]{3}$/.test(currency)) fail(400, '币种需为 3 个字母（如 CNY / USD）。');
      return change('create', user, null, {name, kind, currency, code: String(randomInt(100000, 1000000))});
    },
    join: (user, id, code) => change('join', user, id, {code}),
    joinWithCode(user, value) {
      const code = String(value || '').trim();
      if (!/^\d{6}$/.test(code)) fail(400, '邀请码应为 6 位数字。');
      return change('join-code', user, null, {code});
    },
    invite(user, id, value) {
      const email = String(value || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, '请输入有效的邮箱地址。');
      return change('invite', user, id, {email});
    },
    declineInvitation: (user, id) => change('decline', user, id),
    leave: (user, id) => change('leave', user, id),
    removeMember(user, id, target) {
      if (!uuid.test(target)) fail(400, '成员编号无效。');
      return change('remove', user, id, {target});
    },
    async addExpense(user, id, body) {
      const { members } = await snapshot(user, id);
      const active = members.filter(m => m.status === 'active');
      const fields = expenseFields(user, id, active, body || {});
      const shares = Object.values(fields.shares);
      if (shares.some(n => !Number.isSafeInteger(n) || n < 0) || shares.reduce((a,b) => a+b, 0) !== fields.amount_cents)
        fail(400, '分摊金额超出范围。');
      return change('expense', user, id, { ...fields, memberIds: active.map(m => m.user_id) });
    },
    deleteExpense(user, id, expenseId) {
      if (!uuid.test(expenseId)) fail(404, '没有这笔支出。');
      return change('delete-expense', user, id, {expenseId});
    },
    settle(user, id, body) {
      const cents = settlement.toCents(body?.amount);
      if (!Number.isSafeInteger(cents) || cents <= 0 || !uuid.test(body?.from) || !uuid.test(body?.to) || body.from === body.to)
        fail(400, '结款双方或金额无效。');
      return change('settle', user, id, {from: body.from, to: body.to, cents});
    },
  };

  const share = (op, actor, token, data = {}) => rpc('report_share', {op, actor, link: token, data});
  const reportSharesApi = {
    createShare: (user, body) => share('create', user.userId, newShareToken(), validateSharePayload(body)),
    listShares: user => share('list', user.userId, null),
    revokeShare(user, token) {
      if (!TOKEN_PATTERN.test(token)) fail(404, '分享链接不存在。');
      return share('revoke', user.userId, token);
    },
    async publicView(token) {
      const record = TOKEN_PATTERN.test(token) ? await share('view', null, token) : null;
      if (!record) return renderGoneHtml({ status: 404, reason: 'missing', local: false });
      if (record.reason) return renderGoneHtml({ status: 410, reason: record.reason, local: false });
      return renderShareHtml(record, {local: false});
    },
    // Privacy 访问日志辅助（B 卡）：复用 qz_report_share 'view' RPC（与
    // publicView 同一查询，不改 RPC 语义）。成功返回的 record 若携带
    // owner_id（cloud RPC to_jsonb 行）则据此记 report-open；当前 RPC 只回
    // data+expiresAt（无 owner_id）时返回 null → 不记日志（cloud 侧日志由
    // 组合根/A 的 RPC 扩展补齐，见交接说明）。绝不泄 summary/他人数据。
    async shareOwner(token) {
      if (!TOKEN_PATTERN.test(token)) return null;
      const record = await share('view', null, token);
      return record && !record.reason ? (record.owner_id ?? record.ownerId ?? null) : null;
    },
  };
  return { groupsApi, reportSharesApi };
}
