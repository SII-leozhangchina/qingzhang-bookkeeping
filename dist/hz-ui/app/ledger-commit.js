// =========================================================
// app/ledger-commit.js — 账本具名写动作的统一异步提交 Interface。
//
// 背景（迁移报告 R1/R6）：账户归档/恢复、账户删除/编辑、分类隐藏/恢复等
// 页面动作此前走闭包 saveAndRender 的同步路径——localdev 下 persist()
// 直接抛「localdev 保存必须使用带 expectedRevision 的异步闭环。」且闭包
// 已原地翻转 state（假成功、刷新回跳）；409/401/500/断网失败同样不回滚。
//
// 本模块是这些动作的单一提交流程：
//   1. 快照当前权威 state（before）与 serverRevision（整个初始化都在 try
//      内——readState/clone 抛错也释放 inFlight，不锁死后续提交）；
//   2. 在 pending 副本上执行纯变换 mutate(pending)（业务规则在调用方）；
//   3. 服务端模式（localdev 或 cloud——同一 API 契约：POST /api/ledger +
//      expectedRevision）走 saveWithRevision 异步闭环；legacy local 走
//      注入的 legacySync（装配方保证失败时不污染 store）；
//   4. 服务器确认 revision+1 才经注入的 commit(snapshot, serverRevision)
//      提交权威——serverRevision 是**服务端真实返回值**（第六轮：不再由
//      装配层猜测；local 模式 commit 装配方自带版本语义）；失败（409/
//      401/500/网络）权威保持 before，绝不假成功；
//   5. 迟到成功防护：提交前核对当前权威 revision 仍等于 beforeRevision；
//   6. 提交前核对 userId 未变（等待期间切用户 → 丢弃结果）；
//   7. inFlight 序列化：同一时刻只有一个提交在途（防双击；初始化抛错也
//      在 finally 释放）。
//
// 环境注入（测试与浏览器壳共用）：{ readState, readRevision, commit,
// persistLocal, authHeaders, saveWithRevision, readUserId, serverMode,
// legacySync }。commit(snapshot, serverRevision) 由装配方提供（生产经
// 共同提交门——见 bootstrap 的 commitViaBoundary）。
// =========================================================

const clone = value => JSON.parse(JSON.stringify(value));

export function createLedgerCommitter(env) {
  const {
    readState, readRevision, commit,
    persistLocal, authHeaders, saveWithRevision, readUserId,
    serverMode, legacySync,
  } = env;

  let inFlight = false;

  /**
   * 提交一个具名写动作。
   * @param {object} options
   * @param {(pending: object) => void} options.mutate 在 pending 副本上的纯变换（可抛业务校验错误）。
   * @param {(revision: number) => void} [options.onCommitted] 提交成功后回调（渲染/toast 由调用方处理）。
   * @param {(error: Error) => void} [options.onRejected] 失败回调（错误已翻译；调用方按既有文案显示）。
   * @returns {Promise<{ok: boolean, revision?: number, error?: Error}>}
   */
  async function commitAction({ mutate, onCommitted, onRejected, intent }) {
    if (inFlight) {
      // 双击/并发：第二个提交直接拒绝（不排队——排队会让过期动作覆盖较新意图）。
      const error = Error('另一项保存尚未完成，请稍候。');
      if (onRejected) onRejected(error);
      return { ok: false, error };
    }
    inFlight = true;
    let pending;
    let beforeRevision = 0;
    let beforeUserId = null;
    try {
      // 初始化（快照）也在 try 内：readState/clone 抛错 → 失败返回并释放锁。
      const before = clone(readState());
      beforeRevision = Number(readRevision()) || 0;
      beforeUserId = readUserId();
      pending = clone(before);
      // pending.savedAt 与闭包 commitCategory 同款单调递增语义。
      pending.savedAt = Math.max(Date.now(), Number(pending.savedAt || 0) + 1);
      mutate(pending);
      if (!serverMode()) {
        // legacy local：legacySync 承接旧持久化语义（localStorage +
        // queueProjectSave）。装配方（bootstrap）保证：写盘失败返回 false
        // 时不污染 store 权威（先写盘、成功才 setState）。
        const persisted = legacySync(pending);
        if (persisted === true) {
          if (readUserId() === beforeUserId) commit(pending, beforeRevision);
          if (onCommitted) onCommitted(beforeRevision);
          return { ok: true };
        }
        const error = Error(persisted && persisted.message ? persisted.message : '保存失败，请稍候重试。');
        if (onRejected) onRejected(error);
        return { ok: false, error };
      }
      // 服务端模式（localdev / cloud，同一 API 契约）：expectedRevision 异步闭环。
      const revision = await saveWithRevision({ snapshot: pending, revision: beforeRevision, authHeaders, intent });
      // 迟到成功防护：响应到达时另一写通道已推进权威 revision → 丢弃。
      if (Number(readRevision()) !== beforeRevision) {
        const error = Error('账本已在其他操作中更新，本次结果已过期，请刷新核对。');
        if (onRejected) onRejected(error);
        return { ok: false, error, stale: true };
      }
      // 用户切换防护：完成前用户已切换 → 丢弃结果，不污染新用户状态。
      if (readUserId() !== beforeUserId) {
        const error = Error('登录身份已切换，本次操作未保存。');
        if (onRejected) onRejected(error);
        return { ok: false, error };
      }
      // 第六轮：以服务端真实返回的 revision 经 commit 接口提交权威
      // （commit 装配方 = 共同提交门：深拷贝隔离 + 三面原子 + revision 单调）。
      commit(pending, revision);
      persistLocal(pending);
      if (onCommitted) onCommitted(revision);
      return { ok: true, revision };
    } catch (error) {
      // 失败：权威状态从未被本动作改动（mutate 只动过 pending 副本）——
      // 不回滚、不覆盖其他通道的成功写入，草稿不丢，绝不假成功。
      if (onRejected) onRejected(error);
      return { ok: false, error };
    } finally {
      inFlight = false;
    }
  }

  return { commitAction, isInFlight: () => inFlight };
}

