// server/features/groups.mjs — /api/groups/* 路由。
//
// 接收能力：{ groupsApi, authenticate }。groupsApi 是 createGroupsApi 实例
// （localdev 文件 Adapter 由组合根构造）。
//
// 旧行为（8e71d83:server.mjs:455-520）逐字保留：
//   - startsWith 前缀块（无段边界，'/api/groupsx' 也进块）——'prefix:' 路由承接
//     （http-app.mjs 集中封装的兼容规则）。
//   - 第一道门 if (!localDev) → 404 无 body：不做任何 Origin/鉴权检查，所有
//     方法一律 404（createGroupNotFoundRoutes 复刻，组合根在非 localdev 注册）。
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

export function createGroupRoutes({ groupsApi, authenticate, mutationOriginGate = origin => Boolean(origin) }) {
  const run = async action => {
    try {
      const payload = await action();
      return { status: 200, headers: JSON_HEADERS, body: payload };
    } catch (error) {
      return { status: error.status || 500, headers: JSON_HEADERS, body: { message: error.message || '服务器内部错误' } };
    }
  };

  const gate = async ({ method, pathname, origin, originAllowed, headers }) => {
    if (!originAllowed()) {
      console.warn(`[groups] blocked ${method} ${pathname}: origin ${JSON.stringify(origin || null)} not allowed`);
      return { status: 403 };
    }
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
    ['join', (api, user, id, body) => api.join(user, id, body.code, body.claimUserId), true],
    ['decline', (api, user, id) => api.declineInvitation(user, id), false],
    ['leave', (api, user, id) => api.leave(user, id), false],
    ['remove-member', (api, user, id, body) => api.removeMember(user, id, body.userId), true],
    ['virtual-members', (api, user, id, body) => api.addVirtualMember(user, id, body.name), true],
    ['claim-member', (api, user, id, body) => api.claimVirtualMember(user, id, body.virtualUserId), true],
    ['member-name', (api, user, id, body) => api.updateMemberName(user, id, body.userId, body.name), true],
    ['transfer-admin', (api, user, id, body) => api.transferAdmin(user, id, body.userId), true],
    ['settings', (api, user, id, body) => api.updateGroup(user, id, body), true],
  ];

  const groupBlock = async ctx => {
    const g = await gate(ctx);
    if (g.status) return g;
    const user = g.user;
    const { method, pathname, origin, readBody } = ctx;
    const { groupId, tail, expenseId, segments } = splitSlices(pathname);

    if (pathname === '/api/groups') {
      if (method === 'GET') return run(() => groupsApi.myGroups(user));
      if (method === 'POST') return run(async () => {
        const body = await parseBody(readBody);
        return groupsApi.createGroup(user, body);
      });
    } else if (pathname === '/api/groups/join-with-code' && method === 'POST') {
      return run(async () => {
        const body = await parseBody(readBody);
        return groupsApi.joinWithCode(user, body.code, body.claimUserId);
      });
    } else if (pathname === '/api/groups/preview-code' && method === 'POST') {
      return run(async () => {
        const body = await parseBody(readBody);
        return groupsApi.previewWithCode(user, body.code);
      });
    } else if (groupId) {
      if (method === 'GET' && !tail) return run(() => groupsApi.groupDetail(user, groupId));
      if (method === 'POST') {
        if (!mutationOriginGate(origin)) {
          console.warn(`[groups] blocked POST ${pathname}: origin ${JSON.stringify(origin || null)} failed mutation gate`);
          return { status: 403 };
        }
        if (tail === 'expenses' && expenseId && segments.length === 3) {
          return run(async () => {
            const body = await parseBody(readBody);
            return groupsApi.updateExpense(user, groupId, expenseId, body);
          });
        }
        if (!expenseId) {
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
      }
      if (method === 'DELETE' && tail === 'expenses' && expenseId) {
        if (!mutationOriginGate(origin)) {
          console.warn(`[groups] blocked DELETE ${pathname}: origin ${JSON.stringify(origin || null)} failed mutation gate`);
          return { status: 403 };
        }
        return run(() => groupsApi.deleteExpense(user, groupId, expenseId));
      }
    }
    // 门后兜底（旧行为）：任何未匹配的方法/路径 → 404 固定文案，groups 块从不 405。
    return { status: 404, headers: JSON_HEADERS, body: { message: '未知的群组接口。' } };
  };

  return [
    { method: '*', pattern: 'prefix:/api/groups', maxBodyBytes: 256 * 1024, handler: groupBlock },
  ];
}

/**
 * 非 localdev 模式的 groups 404 门：旧行为 if (!localDev) return 404（写死），
 * 不做任何 Origin/鉴权检查，所有方法一律 404（不是 405、无响应体）。
 * cloud/legacy 模式由组合根注册这组路由（startsWith 前缀块语义，无段边界）。
 */
export function createGroupNotFoundRoutes() {
  const notFound = async () => ({ status: 404 });
  return [
    { method: '*', pattern: 'prefix:/api/groups', handler: notFound },
  ];
}
