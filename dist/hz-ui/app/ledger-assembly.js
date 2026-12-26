// =========================================================
// app/ledger-assembly.js — 账本写入边界的生产装配（第六轮提取）。
//
// bootstrap.js 此前内联 writeAll/boundary/committer 装配（含 DOM/store
// 闭包依赖），测试无法导入「真正的生产装配」只能手抄（第六轮用户批评
// 属实）。本模块把装配提取为纯函数：store 形状经参数注入（生产传
// app/store.js 实例 + compat-legacy _internal；测试传同形状的受控 store），
// 装配逻辑只有这一份——生产与测试共用，不再有手抄替身。
//
// createLedgerAssembly({ store, legacyInternal }) 返回：
//   { boundary, committer, commitViaBoundary, writeAll }
// 规则（第六轮）：
//   - writeAll：store state/revision + 闭包镜像三面写完后统一 notify；
//   - boundary：snapshot 深拷贝后写入（调用者改原对象不影响权威）；
//   - committer 的 commit 装配直接携带服务端返回的真实 revision。
// =========================================================

import { createLedgerStoreBoundary } from './ledger-store-boundary.js';
import { createLedgerCommitter } from './ledger-commit.js';

export function createLedgerAssembly({ store, legacyInternal, authHeaders, saveWithRevision, persistLocal, readUserId, serverMode, legacySync, ledgerCache }) {
  const internal = () => (typeof legacyInternal === 'function' ? legacyInternal() : legacyInternal) || null;

  // 唯一的三面提交点。第六轮（所有权隔离）：
  //   - boundary 已深拷贝调用者的 snapshot（调用者改原对象不影响权威）；
  //   - writeAll 内 store 与闭包镜像**各拿一份独立深拷贝**——闭包后续原地
  //     改（草稿行为）不会污染 store 权威（两面对同一份提交值各持独立副本，
  //     值恒一致、引用不共享）；
  //   - 三面写完后统一 notify。
  // 字段透传契约：装配层不重建/不投影 categories（也不筛选任何字段），
  // 服务端确认的分类行原样进入权威——可选 category.icon（自动图标 = 无
  // 字段）随行透传，历史无 icon 的账本保存后仍无该字段。读取侧的
  // validateBackup（dist/shared/ledger-rules.cjs）与分类投影
  // （classifier-runtime.currentLedger）同为本位透传。
  const writeAll = ({ state, revision }) => {
    const storeCopy = JSON.parse(JSON.stringify(state));
    store.setState(storeCopy);
    if (store.actions && typeof store.actions.setServerRevision === 'function') store.actions.setServerRevision(Number(revision) || 0);
    const mirror = internal();
    if (mirror) mirror.state = JSON.parse(JSON.stringify(state));
    if (mirror && typeof mirror.setServerRevision === 'function') mirror.setServerRevision(Number(revision) || 0);
    store.notify?.();
  };

  const boundary = createLedgerStoreBoundary({
    readState: () => store.getState(),
    readRevision: () => store.getRevision(),
    writeAll,
  });

  // commit 装配：接收 (snapshot, serverRevision)——serverRevision 是服务端
  // 真实返回值（或 local 模式装配方语义），不经装配层猜测。
  const commitViaBoundary = (snapshot, serverRevision) =>
    boundary.commitLedgerSnapshot({ snapshot, revision: serverRevision });

  const committer = createLedgerCommitter({
    readState: () => store.getState(),
    readRevision: () => store.getRevision(),
    commit: (snapshot, serverRevision) => {
      const result = commitViaBoundary(snapshot, serverRevision);
      if (!result.accepted) throw Error('账本已在其他操作中更新，本次结果已过期，请刷新核对。');
      // 服务端确认 revision 后把该确认版本写入设备加密缓存（幂等重放不重复
      // 写）。写入是异步的且自带迟到防护：完成时会话/账号/开关已变则丢弃；
      // 失败静默，绝不影响已成功的权威提交。
      if (ledgerCache && !result.idempotent && serverMode && serverMode()) {
        try { ledgerCache.writeConfirmed({ snapshot, revision: serverRevision }); } catch { /* 缓存失败不阻断保存 */ }
      }
    },
    persistLocal: persistLocal || (() => {}),
    authHeaders,
    saveWithRevision,
    readUserId,
    serverMode,
    legacySync,
  });

  return { boundary, committer, commitViaBoundary, writeAll };
}
