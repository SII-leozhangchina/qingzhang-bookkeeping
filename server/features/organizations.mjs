// server/features/organizations.mjs — /api/organizations/* 路由。
//
// 接收能力：{ organizationsApi, authenticate, enabled }。organizationsApi 是
// createOrganizationsApi 的实例（cloud 或 localdev Adapter 由组合根构造）。
//
// 旧行为（8e71d83:server.mjs:382-452）逐字保留：
//   - startsWith 前缀块（无段边界，'/api/organizationsfoo' 也进块）——本模块用
//     'prefix:' 路由承接（http-app.mjs 集中封装的兼容规则）。
//   - 门序对块内所有方法生效：enabled 404 → originAllowed 403 → resolveUser
//     401。未匹配的方法/路径（含 PUT/DELETE/PATCH/HEAD/OPTIONS）在门后落到
//     404 {message:'未知的组织接口。'}——orgs 块从不返回 405。
//   - 集合级路径（'/api/organizations'）精确相等；:id/tail 用旧 split('/') 切片
//     语义（空段 || '' 兜底：尾斜杠/连续斜杠被吞，多余段截断后按 tail 命中）。
//   - :id 变异 POST：cloud Origin===trustedOrigin / localdev 带 Origin → 403。
//   - 循环生成的操作里 decline/leave 不需要 body（旧行为不读 body）；
//     其余（invite/join/remove-member/sharings/unshare）按旧行为 parseBody。
//   - body 解析失败（含超限）一律 400 {message:'请求格式无效。'}——旧版
//     readBody 抛的 {status:400,message:'请求体过大。'} 被 parseBody 的 catch
//     无条件吞掉后重抛「请求格式无效。」，超限的真实旧文案就是它（已实测
//     8e71d83:server.mjs:406-419 对照确认）。
//   - run 包装：错误 → error.status || 500 + { message }（这里唯一保留异常型错误
//     的地方：createOrganizationsApi 抛 {status, message}，集中在本 seam 翻译）。

import { JSON_HEADERS } from '../http-app.mjs';

export function createOrganizationRoutes({ organizationsApi, authenticate, enabled, mutationOriginGate, logAccess }) {
  const run = async action => {
    try {
      const payload = await action();
      return { status: 200, headers: JSON_HEADERS, body: payload };
    } catch (error) {
      return { status: error.status || 500, headers: JSON_HEADERS, body: { message: error.message || '服务器内部错误' } };
    }
  };

  // 旧实现：pathname.split('/') 切片 + 逐条 if；未匹配 → 404 {message:'未知的组织接口。'}
  const gate = async ({ originAllowed, headers }) => {
    if (!enabled) return { status: 404 };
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

  // 旧 8e71d83:server.mjs:424-425：orgId = split[3] || ''、tail = split[4] || ''。
  // 空段兜底语义（尾斜杠/连续斜杠被吞）由 splitSlices 的固定下标表达。
  // 注意（不等价点）：segments（过滤空段）与固定下标在连续斜杠场景不等价
  // （'/api/organizations//<id>'：split[3]='' → orgId falsy 不进 :id 分支 →
  // 404；此时 segments=['<id>'] 却非空）。下方 segments.length >= 1 的守卫
  // 依赖「orgId 非空」先行（旧版 orgId() 非空才进 :id 分支的复刻），其本身
  // 并不是旧版行为——旧版没有这一守卫，属新增的防御性条件；在 orgId 非空的
  // 前提下它恒为真，不改变分发结果。
  const splitSlices = pathname => {
    const parts = pathname.split('/');
    return { orgId: parts[3] || '', tail: parts[4] || '', segments: parts.slice(3).filter(p => p !== '') };
  };

  // 循环生成的操作表（旧行为）：needsBody=false 的 decline/leave 不读 body。
  const idPostActions = [
    ['invite', (api, user, id, body) => api.invite(user, id, body.email), true],
    ['join', (api, user, id, body) => api.join(user, id, body.code), true],
    ['decline', (api, user, id) => api.declineInvitation(user, id), false],
    ['leave', (api, user, id) => api.leave(user, id), false],
    ['remove-member', (api, user, id, body) => api.removeMember(user, id, body.userId), true],
    ['sharings', (api, user, id, body) => api.saveSharing(user, id, body), true],
    ['unshare', (api, user, id, body) => api.unshare(user, id, body.accountId), true],
  ];

  // 来源策略能力直用（组合根注入 exactOriginGate / anyOriginGate / noOriginGate）。

  // 唯一「路径块」handler：复刻旧 orgs 块（startsWith → 三道门 → 块内分发/404）。
  // 集合级路径精确相等；:id 路径用旧切片语义（splitSlices）；其余一律门后 404。
  const organizationBlock = async ctx => {
    const g = await gate(ctx);
    if (g.status) return g;
    const user = g.user;
    const { method, pathname, origin, query, readBody } = ctx;
    const { orgId, tail, segments } = splitSlices(pathname);

    if (pathname === '/api/organizations') {
      if (method === 'GET') return run(() => organizationsApi.myOrganizations(user));
      if (method === 'POST') return run(async () => {
        const body = await parseBody(readBody);
        return organizationsApi.createOrganization(user, body.name);
      });
    } else if (pathname === '/api/organizations/join-with-code' && method === 'POST') {
      return run(async () => {
        const body = await parseBody(readBody);
        return organizationsApi.joinWithCode(user, body.code);
      });
    } else if (orgId && segments.length >= 1) {
      // 旧 orgId() 非空即进入 :id 分支——join-with-code 的 GET 也不例外
      // （GET /api/organizations/join-with-code → orgId='join-with-code' →
      // organizationDetail → requireMembership 403，契约现状锁定）。
      if (method === 'GET') {
        if (tail === 'visible') {
          return run(async () => {
            const visible = await organizationsApi.visibleData(user, orgId);
            // Privacy 访问日志（B 卡）：成功返回共享内容的 /visible 都记，
            // 但区分两类事件——「用户显式打开」（?intent=view）记
            // organization-view；后台加载（无 intent 的成功读取，如 SWR
            // 刷新/保存后重渲染）记 organization-load（活动页显示「后台
            // 加载了共享内容」，不描述为「某人打开」）。preview 端点不记；
            // 空内容（无涉及他人的共享账户）不记；失败（run 翻译错误）不记。
            // 返回内容涉及哪些 owner（accounts 的 ownerId 集合，排除
            // viewer 自己），每个 owner 各记一条。logAccess 由组合根注入
            //（缺省不记）；best-effort，日志失败绝不影响响应。
            if (typeof logAccess === 'function') {
              try {
                const owners = [...new Set((visible.accounts || [])
                  .map(item => item.ownerId)
                  .filter(ownerId => ownerId && ownerId !== user.userId))];
                if (owners.length) {
                  const kind = query?.get('intent') === 'view' ? 'organization-view' : 'organization-load';
                  await logAccess(owners.map(ownerId => ({
                    ownerId, actorId: user.userId, kind, refId: orgId,
                    detail: { orgId, context: { kind: 'organization', id: orgId } },
                  })));
                }
              } catch (error) {
                console.error('[organizations] 访问日志写入失败（不影响响应）：', error?.message || error);
              }
            }
            return visible;
          });
        }
        if (tail === 'preview') return run(() => organizationsApi.previewSharing(user, orgId, user.userId, query.get('account') || ''));
        if (!tail) return run(() => organizationsApi.organizationDetail(user, orgId));
      }
      if (method === 'POST') {
        // 来源策略门（旧行为 old:439-440：cloud → Origin===trustedOrigin（缺失
        // 也拒）；localdev → 带 Origin；local → 无门。组合根按模式注入）。
        if (!mutationOriginGate(origin)) return { status: 403 };
        for (const [actionTail, action, needsBody] of idPostActions) {
          if (tail === actionTail) {
            return run(async () => {
              // 旧行为：decline/leave 不读 body；其余操作 parseBody。
              const body = needsBody ? await parseBody(readBody) : undefined;
              return action(organizationsApi, user, orgId, body);
            });
          }
        }
      }
    }
    // 门后兜底（旧行为）：任何未匹配的方法/路径 → 404 固定文案，orgs 块从不 405。
    return { status: 404, headers: JSON_HEADERS, body: { message: '未知的组织接口。' } };
  };

  return [
    { method: '*', pattern: 'prefix:/api/organizations', maxBodyBytes: 256 * 1024, handler: organizationBlock },
  ];
}
