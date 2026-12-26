// server/adapters/local-privacy.mjs — localdev 隐私授权文件存储（A 卡）。
//
// 与 cloud 存储（server/services/privacy.mjs 的 createCloudPrivacyStore）同一
// store 契约、同一 HTTP 语义；业务规则共用 createPrivacyApi。持久化纪律与
// localdev.mjs / report-shares 文件存储一致：
//   - privacy.json 单文件三表（requests/grants/events）+ preferences 行；
//     原子写（临时文件 0600 + rename），损坏即抛错拒绝覆盖。
//   - 全部读写走同一 Promise 串行队列；consume 是**单个串行任务**：
//     「校验（本人/active/未消费/未作废/时限/关系存续）+ 消费 + 写 open 日志」
//     一次完成——day 型并发两个 open 在队列里依次执行，只有一个成功。
//   - 「最后共同关系退出 → 永久作废」：cloud 由 SQL 触发器主动作废；
//     localdev 不改 groups/organizations 的 service 文件，由本 store 的
//     voidCounterparts 惰性作废（list/open 路径发现无关系即写 tombstone，
//     持久化；重入群组不复活）。related 判定复用 groups/organizations 的
//     现有文件存储（localDev.createGroupStore/createOrgStore）。
//   - localdev 无账户删除（accountDeletion:false）；注销级联清理由 cloud
//     触发器覆盖（scripts/privacy-schema.sql）。
//
// 能力注入：{ filePath, groupStore, orgStore, now? }。groupStore/orgStore 是
// localdev.mjs createRestFileStore 实例（select(url) PostgREST 查询子集）。

import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';

const fail = (status, message, code) => { throw { status, message, ...(code ? { code } : {}) }; };
const isoOf = milliseconds => new Date(milliseconds).toISOString();
const timestampOf = value => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value === 'string' && value) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  return NaN;
};

export function createLocalPrivacyStore({ filePath, groupStore, orgStore, now = () => Date.now() }) {
  const emptyData = () => ({ requests: [], grants: [], events: [], preferences: {} });
  const readData = async () => {
    let raw;
    try { raw = await readFile(filePath, 'utf8'); }
    catch (error) { if (error?.code === 'ENOENT') return emptyData(); throw error; }
    try { return { ...emptyData(), ...JSON.parse(raw) }; }
    catch (error) {
      throw new Error(`隐私存储文件损坏，拒绝继续（避免覆盖原文件）：${filePath}（${error.message}）。可删除该文件后重新初始化。`);
    }
  };
  const writeData = async data => {
    await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
    const temporary = `${filePath}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
    try {
      await writeFile(temporary, JSON.stringify(data, null, 2), { mode: 0o600 });
      await rename(temporary, filePath);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw error;
    }
  };
  let queue = Promise.resolve();
  const serialize = task => { queue = queue.then(task, task); return queue; };
  // transact(fn)：fn 在队列内拿到最新数据快照（浅拷贝行），返回 true 落盘；
  // fn 抛错不写盘、错误原样传播。fn 内不得再调用本 store 方法（死锁）。
  const transact = fn => serialize(async () => {
    const data = await readData();
    const snapshot = {
      requests: data.requests.map(row => ({ ...row })),
      grants: data.grants.map(row => ({ ...row })),
      events: data.events.map(row => ({ ...row })),
      preferences: Object.fromEntries(Object.entries(data.preferences).map(([key, value]) => [key, { ...value }])),
    };
    const changed = await fn(snapshot);
    if (changed) await writeData(snapshot);
    return snapshot;
  });

  // ---------- 关系判定（复用 groups/organizations 现有存储） ----------
  const activeGroupIdsOf = async userId => {
    const rows = await groupStore.select(`/rest/v1/group_members?user_id=eq.${userId}&status=eq.active&select=*`);
    return new Set(rows.map(row => row.group_id));
  };
  const activeOrgIdsOf = async userId => {
    const rows = await orgStore.select(`/rest/v1/organization_members?user_id=eq.${userId}&status=eq.active&select=*`);
    return new Set(rows.map(row => row.org_id));
  };
  const related = async (a, b) => {
    if (!a || !b || a === b) return false;
    const [ga, gb] = [await activeGroupIdsOf(a), await activeGroupIdsOf(b)];
    for (const id of ga) if (gb.has(id)) return true;
    const [oa, ob] = [await activeOrgIdsOf(a), await activeOrgIdsOf(b)];
    for (const id of oa) if (ob.has(id)) return true;
    return false;
  };

  const pushEvent = (data, event) => {
    data.events.push({
      id: randomUUID(), ownerId: event.ownerId, actorId: event.actorId ?? null,
      kind: event.kind, refId: event.refId ?? null,
      detail: event.detail && typeof event.detail === 'object' ? event.detail : {},
      createdAt: isoOf(now()),
    });
  };

  // 惰性永久作废（在 transact 快照内调用；peers 已去重）。
  const voidPeersIn = async (data, actorId, peers) => {
    let changed = false;
    for (const peer of peers) {
      if (await related(actorId, peer)) continue;
      for (const row of data.requests) {
        if (row.status !== 'pending') continue;
        if (!((row.ownerId === actorId && row.applicantId === peer) || (row.ownerId === peer && row.applicantId === actorId))) continue;
        row.status = 'voided'; row.voidedAt = isoOf(now()); changed = true;
      }
      for (const row of data.grants) {
        if (row.status !== 'active' && row.status !== 'consumed') continue;
        if (!((row.ownerId === actorId && row.recipientId === peer) || (row.ownerId === peer && row.recipientId === actorId))) continue;
        row.status = 'voided'; row.voidedAt = isoOf(now()); changed = true;
        if (!data.events.some(event => event.refId === row.id && event.kind === 'void')) {
          pushEvent(data, { ownerId: row.ownerId, actorId: null, kind: 'void', refId: row.id, detail: { counterpart: peer } });
        }
      }
    }
    return changed;
  };

  const expireGrantsIn = data => {
    let changed = false;
    const at = now();
    for (const row of data.grants) {
      const expiry = timestampOf(row.expiresAt);
      if (row.status === 'active' && Number.isFinite(expiry) && at >= expiry) {
        row.status = 'expired'; changed = true;
      }
    }
    return changed;
  };

  const preferencesOfRow = row => ({
    photo: row?.payload?.photo !== false,
    currency: row?.payload?.currency !== false,
    settled: row?.payload?.settled !== false,
    revision: row?.version ?? 0,
  });

  return {
    related,
    async createRequest(actorId, ownerId, fields) {
      const snapshot = await transact(async data => {
        if (data.requests.some(row => row.ownerId === ownerId && row.applicantId === actorId && row.status === 'pending')) {
          fail(409, '已有一条待处理的申请，请等待对方处理。', 'PENDING_EXISTS');
        }
        const row = {
          id: randomUUID(), ownerId, applicantId: actorId, status: 'pending',
          reason: fields.reason, currency: fields.currency ?? null, months: fields.months,
          includeCategories: fields.includeCategories, createdAt: isoOf(now()),
        };
        data.requests.push(row);
        pushEvent(data, { ownerId, actorId, kind: 'request', refId: row.id });
        return true;
      });
      return snapshot.requests[snapshot.requests.length - 1];
    },
    listRequests(actorId) {
      return transact(data => {
        expireGrantsIn(data);
        return false;
      }).then(snapshot => snapshot.requests.filter(row => row.ownerId === actorId || row.applicantId === actorId).map(row => ({ ...row })));
    },
    getRequest(actorId, id) {
      return transact(() => false).then(snapshot => {
        const row = snapshot.requests.find(item => item.id === id && (item.ownerId === actorId || item.applicantId === actorId));
        return row ? { ...row } : null;
      });
    },
    async decide(actorId, id, payload) {
      const snapshot = await transact(async data => {
        const row = data.requests.find(item => item.id === id);
        if (!row) fail(404, '申请不存在。');
        if (row.ownerId !== actorId) fail(403, '只有所有者可以处理申请。');
        if (row.status !== 'pending') fail(409, '该申请已处理。', 'REQUEST_CLOSED');
        if (!(await related(actorId, row.applicantId))) fail(403, '你们没有共同的群组或组织，无法授权。', 'NO_RELATION');
        if (payload.decision === 'reject') {
          row.status = 'rejected'; row.decidedAt = isoOf(now());
          pushEvent(data, { ownerId: actorId, actorId, kind: 'decision', refId: row.id, detail: { decision: 'reject' } });
          return true;
        }
        const grant = {
          id: randomUUID(), requestId: row.id, ownerId: actorId, recipientId: row.applicantId,
          months: payload.months, currency: payload.currency, includeCategories: payload.includeCategories,
          duration: payload.duration, status: 'active', createdAt: isoOf(now()),
          expiresAt: payload.expiresAt === null || payload.expiresAt === undefined ? null : isoOf(payload.expiresAt),
          consumedAt: null, revokedAt: null, voidedAt: null, lastOpenedAt: null,
        };
        data.grants.push(grant);
        row.status = 'approved'; row.decidedAt = isoOf(now());
        pushEvent(data, { ownerId: actorId, actorId, kind: 'decision', refId: grant.id, detail: { decision: 'approve', duration: grant.duration } });
        return true;
      });
      if (payload.decision === 'reject') return { status: 'rejected' };
      return { status: 'approved', grant: { ...snapshot.grants[snapshot.grants.length - 1] } };
    },
    withdraw(actorId, id) {
      return transact(data => {
        const row = data.requests.find(item => item.id === id);
        if (!row) fail(404, '申请不存在。');
        if (row.applicantId !== actorId) fail(403, '只有申请人可以撤回。');
        if (row.status === 'pending') {
          row.status = 'withdrawn'; row.decidedAt = isoOf(now());
        } else if (row.status === 'approved') {
          for (const grant of data.grants) {
            if (grant.requestId === row.id && (grant.status === 'active' || grant.status === 'consumed')) {
              grant.status = 'revoked'; grant.revokedAt = isoOf(now());
            }
          }
          row.status = 'withdrawn'; row.decidedAt = isoOf(now());
        } else {
          fail(409, '该申请已结束，无法撤回。', 'REQUEST_CLOSED');
        }
        pushEvent(data, { ownerId: row.ownerId, actorId, kind: 'withdraw', refId: row.id });
        return true;
      }).then(() => ({ ok: true }));
    },
    listGrants(actorId) {
      return transact(data => expireGrantsIn(data))
        .then(snapshot => snapshot.grants.filter(row => row.ownerId === actorId || row.recipientId === actorId).map(row => ({ ...row })));
    },
    getGrant(actorId, id) {
      return transact(data => expireGrantsIn(data)).then(snapshot => {
        const row = snapshot.grants.find(item => item.id === id && (item.ownerId === actorId || item.recipientId === actorId));
        return row ? { ...row } : null;
      });
    },
    // 消费 + 审计单个串行任务（day 并发一次成功的 localdev 等价实现）：
    // 「校验 + 消费 + 写 open 日志 + 落盘」在同一队列任务内完成；失败分支
    // 返回 {code}（需要落盘的失效迁移在任务内先写盘再返回）。
    // 关系存续校验在**状态判定之前**：最后共同关系消失时即使 day 已消费
    // 也先永久作废（tombstone），open 返回 410 而不是 409（与 cloud 触发器
    // 主动作废后的终态一致）。
    consume(actorId, id) {
      return serialize(async () => {
        const data = await readData();
        const row = data.grants.find(item => item.id === id);
        if (!row) return { code: 'NOT_FOUND' };
        if (row.recipientId !== actorId) return { code: 'NOT_RECIPIENT' };
        if (row.status === 'active' || row.status === 'consumed') {
          if (!(await related(row.ownerId, actorId))) {
            await voidPeersIn(data, actorId, [row.ownerId]);
            await writeData(data);
            return { code: 'GRANT_INACTIVE' };
          }
        }
        const at = now();
        const expiry = timestampOf(row.expiresAt);
        const expired = Number.isFinite(expiry) && at >= expiry;
        if (row.status === 'consumed') return { code: 'ALREADY_CONSUMED' };
        if (row.status !== 'active' || row.voidedAt || row.revokedAt || expired) {
          if (expired && row.status === 'active') { row.status = 'expired'; await writeData(data); }
          return { code: 'GRANT_INACTIVE' };
        }
        row.lastOpenedAt = isoOf(at);
        if (row.duration === 'day') { row.consumedAt = isoOf(at); row.status = 'consumed'; }
        pushEvent(data, { ownerId: row.ownerId, actorId, kind: 'open', refId: row.id, detail: { duration: row.duration, months: row.months, currency: row.currency } });
        await writeData(data);
        return { grant: { ...row } };
      });
    },
    revoke(actorId, id) {
      return transact(data => {
        const row = data.grants.find(item => item.id === id);
        if (!row) fail(404, '授权不存在。');
        if (row.ownerId !== actorId && row.recipientId !== actorId) fail(403, '只有授权双方可以撤销。');
        if (row.status === 'active' || row.status === 'consumed') {
          row.status = 'revoked'; row.revokedAt = isoOf(now());
          pushEvent(data, { ownerId: row.ownerId, actorId, kind: 'revoke', refId: row.id });
          return true;
        }
        return false;
      }).then(snapshot => ({ ...snapshot.grants.find(item => item.id === id) }));
    },
    voidCounterparts(actorId, peers) {
      return transact(data => voidPeersIn(data, actorId, peers)).then(() => {});
    },
    getPreferences(userId) {
      return transact(() => false).then(snapshot => preferencesOfRow(snapshot.preferences[userId]));
    },
    putPreferences(userId, patch, expectedRevision) {
      return transact(data => {
        const row = data.preferences[userId];
        const current = row?.version ?? 0;
        if (current !== expectedRevision) fail(409, '偏好已被其他会话更新，请刷新后重试。', 'REVISION_CONFLICT');
        const payload = {
          userId,
          photo: row?.payload?.photo !== false,
          currency: row?.payload?.currency !== false,
          settled: row?.payload?.settled !== false,
          ...patch,
        };
        data.preferences[userId] = { payload, version: current + 1 };
        return true;
      }).then(snapshot => preferencesOfRow(snapshot.preferences[userId]));
    },
    logStore: {
      insert(event) {
        return transact(data => { pushEvent(data, event); return true; }).then(() => {});
      },
      listForOwner(ownerId, sinceIso) {
        return transact(() => false).then(snapshot => snapshot.events
          .filter(row => row.ownerId === ownerId && (!sinceIso || timestampOf(row.createdAt) >= timestampOf(sinceIso)))
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
          .slice(0, 200)
          .map(row => ({ ...row })));
      },
    },
  };
}