// server/features/groups.mjs — /api/groups/* 路由。
//
// 接收能力：{ groupsApi, authenticate }。groupsApi 是 createGroupsApi 实例
// （localdev 文件或 cloud PostgreSQL 适配器由组合根注入）。
//
// 旧行为（8e71d83:server.mjs:455-520）逐字保留：
//   - startsWith 前缀块（无段边界，'/api/groupsx' 也进块）——'prefix:' 路由承接
//     （http-app.mjs 集中封装的兼容规则）。
//   - legacy local 注册无响应体的 404 门。cloud 变异须通过可信 Origin 校验。
//   - localdev 下门序对块内所有方法生效：originAllowed 403 → resolveUser 401。
//     未匹配的方法/路径（含 PUT/DELETE/PATCH/HEAD/OPTIONS）在门后落到
//     404 {message:'未知的群组接口。'}——groups 块从不返回 405。
//   - 循环生成的操作里 decline/leave 不需要 body（旧行为不读 body）；
//     其余（settle/invite/join/remove-member/expenses）按旧行为 parseBody。
//   - body 解析失败（含超限）一律 400 {message:'请求格式无效。'}——旧版
//     readBody 抛的 {status:400,message:'请求体过大。'} 被 parseBody 的 catch
//     无条件吞掉后重抛「请求格式无效。」，超限的真实旧文案就是它（与 orgs 块
//     同款写法，已实测 8e71d83:server.mjs 对照确认）。
//   - run 是唯一保留异常型错误的翻译点（groupsApi 抛 {status, message}）。

import { JSON_HEADERS } from '../http-app.mjs';
import { preferencesOf as normalizePreferences, displayNameFor, initialsOf } from '../services/privacy-views.mjs';

// 真实群组详情 GET 的隐私裁剪（发布阻断返修 #2，服务端真实输出路径）：
// groupView 是全组共享投影，按调用者身份裁剪——对每个非调用者成员 M：
//   - M 的 photo=false → members 中 M 的对外名换首名（绝不外泄 email）；
//   - M 的 settled=false → 只隐藏「M 已经结清」的**展示标记**（settlements
//     中涉及 M 的历史结清记录）。**绝不删除偿还操作必需的净额与路径**：
//     net 原样（欠款金额不删）、settlePath 原样（尚欠款的双方仍能看到
//     「Mark as settled」操作入口并入账）。隐藏「已结清」展示 ≠ 失去核账/
//     偿还入口；其他成员之间的结算仍可见。
// 调用者本人（viewer）的条目不裁剪（自己看自己始终完整）。
// preferencesOf 缺省（未注入）→ 回退 privacyStore.getPreferences（组合根注入
// privacyStore 即可启用，无需改 createGroupRoutes 既有调用）；两者都缺省 →
// 不裁剪，保持既有响应形状（现有测试全绿）。
// 偏好读取失败 → 保守按 photo/settled 隐藏裁剪（绝不因故障暴露已隐藏项），
// 但 settlePath/net 仍保留（操作入口不因故障消失）。
async function redactGroupDetail(detail, viewerId, preferencesOf, privacyStore) {
  const readPrefs = typeof preferencesOf === 'function'
    ? preferencesOf
    : (typeof privacyStore?.getPreferences === 'function' ? userId => privacyStore.getPreferences(userId) : null);
  if (!readPrefs || !detail?.members?.length) return detail;
  const prefsOf = async userId => {
    try { return normalizePreferences(await readPrefs(userId)); }
    catch { return normalizePreferences({ photo: false, currency: false, settled: false }); }
  };
  const hiddenSettled = new Set();
  const members = [];
  for (const member of detail.members) {
    if (member.userId === viewerId || !member.userId) { members.push(member); continue; }
    const prefs = await prefsOf(member.userId);
    if (!prefs.settled) hiddenSettled.add(member.userId);
    if (!prefs.photo) {
      const raw = prefs.displayName || String(member.userId);
      members.push({ ...member, name: displayNameFor(raw, prefs), initials: initialsOf(raw), email: undefined });
    } else {
      members.push({ ...member, name: prefs.displayName || member.name, initials: initialsOf(prefs.displayName || member.name || String(member.userId)) });
    }
  }
  const involvesHidden = row => hiddenSettled.has(row.from) || hiddenSettled.has(row.to);
  return {
    ...detail,
    members,
    // 只裁剪「已结清」历史展示标记；settlePath（偿还操作入口）与 net（真实
    // 欠款净额）原样保留——尚欠款的双方仍能标记已结清并入账、对账。
    settlements: (detail.settlements || []).filter(row => !involvesHidden(row)),
  };
}

export function createGroupRoutes({ groupsApi, authenticate, mutationOriginGate, logAccess, preferencesOf, privacyStore }) {
  const run = async action => {
    try {
      const payload = await action();
      return { status: 200, headers: JSON_HEADERS, body: payload };
    } catch (error) {
      return { status: error.status || 500, headers: JSON_HEADERS, body: { message: error.message || '服务器内部错误' } };
    }
  };

  const gate = async ({ originAllowed, headers }) => {
    if (!originAllowed()) return { status: 403 };
    const verdict = await authenticate({ headers });
    if (!verdict.ok) return { status: verdict.status || 401 };
    return { user: verdict.user };
  };

  const parseBody = async readBody => {
    try { return JSON.parse((await readBody(256 * 1024)).toString('utf8') || '{}'); }
    catch {
      // 旧行为：readBody 超限抛的错误同样落进这里（catch 不区分错误来源），
      // 统一重抛 400「请求格式无效。」。
      throw { status: 400, message: '请求格式无效。' };
    }
  };

  // 旧 8e71d83:server.mjs:492-494：groupId=split[3]、tail=split[4]、expenseId=split[5]。
  // 注意（不等价点）：segments（过滤空段）与旧版固定下标在连续斜杠场景并
  // 不等价（如 '/api/groups//<id>'：split[3]='' → groupId falsy 不进 :id
  // 分支 → 404），故本模块的路径分发完全按固定下标（groupId/tail/expenseId）
  // 走，不使用 segments。
  const splitSlices = pathname => {
    const parts = pathname.split('/');
    return { groupId: parts[3] || '', tail: parts[4] || '', expenseId: parts[5] || '', segments: parts.slice(3).filter(p => p !== '') };
  };

  // 循环生成的操作表（旧行为）：needsBody=false 的 decline/leave 不读 body。
  const idPostActions = [
    ['expenses', (api, user, id, body) => api.addExpense(user, id, body), true],
    ['settle', (api, user, id, body) => api.settle(user, id, body), true],
    ['invite', (api, user, id, body) => api.invite(user, id, body.email), true],
    ['join', (api, user, id, body) => api.join(user, id, body.code), true],
    ['decline', (api, user, id) => api.declineInvitation(user, id), false],
    ['leave', (api, user, id) => api.leave(user, id), false],
    ['remove-member', (api, user, id, body) => api.removeMember(user, id, body.userId), true],
  ];

  const groupBlock = async ctx => {
    const g = await gate(ctx);
    if (g.status) return g;
    if (mutationOriginGate && ['POST', 'DELETE'].includes(ctx.method) && !mutationOriginGate(ctx.origin)) return { status: 403 };
    const user = g.user;
    const { method, pathname, origin, query, readBody } = ctx;
    const { groupId, tail, expenseId } = splitSlices(pathname);

    if (pathname === '/api/groups') {
      if (method === 'GET') return run(() => groupsApi.myGroups(user));
      if (method === 'POST') return run(async () => {
        const body = await parseBody(readBody);
        return groupsApi.createGroup(user, body);
      });
    } else if (pathname === '/api/groups/join-with-code' && method === 'POST') {
      return run(async () => {
        const body = await parseBody(readBody);
        return groupsApi.joinWithCode(user, body.code);
      });
    } else if (groupId) {
      if (method === 'GET' && !tail) {
        return run(async () => {
          const raw = await groupsApi.groupDetail(user, groupId);
          // 真实输出路径裁剪（按调用者身份隐藏其他成员的结清标记/首名）。
          const detail = await redactGroupDetail(raw, user.userId, preferencesOf, privacyStore);
          // Privacy 访问日志（B 卡）：仅「用户显式打开」（?intent=view）记
          // group-view；后台 SWR 刷新（无 intent）不记。群组详情返回全组共享
          // 内容，按「谁看过我的内容」语义给组内每个其他活跃成员各记一条
          // （owner_id=成员, actor_id=viewer）。logAccess 由组合根注入（缺省
          // 不记）；best-effort，日志失败绝不影响响应。
          if (query?.get('intent') === 'view' && typeof logAccess === 'function') {
            try {
              const owners = (raw.members || [])
                .filter(m => m.status === 'active' && m.userId && m.userId !== user.userId)
                .map(m => m.userId);
              await logAccess(owners.map(ownerId => ({
                ownerId, actorId: user.userId, kind: 'group-view', refId: groupId,
                detail: { groupId, context: { kind: 'group', id: groupId, name: raw.name } },
              })));
            } catch (error) {
              console.error('[groups] 访问日志写入失败（不影响响应）：', error?.message || error);
            }
          }
          return detail;
        });
      }
      if (method === 'POST') {
        // 变异操作要求带 Origin 头（与 organizations 块同款 localdev 约束）。
        if (!origin) return { status: 403 };
        for (const [actionTail, action, needsBody] of idPostActions) {
          if (tail === actionTail) {
            return run(async () => {
              // 旧行为：decline/leave 不读 body；其余操作 parseBody。
              const body = needsBody ? await parseBody(readBody) : undefined;
              return action(groupsApi, user, groupId, body);
            });
          }
        }
      }
      if (method === 'DELETE' && tail === 'expenses' && expenseId) return run(() => groupsApi.deleteExpense(user, groupId, expenseId));
    }
    // 门后兜底（旧行为）：任何未匹配的方法/路径 → 404 固定文案，groups 块从不 405。
    return { status: 404, headers: JSON_HEADERS, body: { message: '未知的群组接口。' } };
  };

  return [
    { method: '*', pattern: 'prefix:/api/groups', maxBodyBytes: 256 * 1024, handler: groupBlock },
  ];
}

// Legacy local has no group storage.
export function createGroupNotFoundRoutes() {
  const notFound = async () => ({ status: 404 });
  return [
    { method: '*', pattern: 'prefix:/api/groups', handler: notFound },
  ];
}
