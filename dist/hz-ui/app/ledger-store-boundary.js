// =========================================================
// app/ledger-store-boundary.js — 账本权威状态的共同提交门（第五轮建立，
// 第六轮修复状态所有权）。
//
// 背景：两个写通道（ledger-commit 具名动作 + compat-legacy 闭包保存/
// BridgeAfterSave/BridgeAfterDelete 回写）此前各自 setState +
// setServerRevision，无共同规则——迟到回写会覆盖较新状态。
//
// 第六轮修复（用户受控复现：writeAll 把同一可变对象写给 store 与闭包镜像，
// 闭包在保存网络请求前原地 push 交易 → store 权威被未保存数据污染、
// revision 不动）：
//   - 接受提交时对 snapshot 做**深拷贝**再 writeAll——写入后的权威不可被
//     调用者通过原对象引用继续修改（隔离权威与草稿）；store 与闭包镜像
//     共享**同一份冻结快照**（两面恒一致，但都不是调用者的对象）。
//   - notify 由 writeAll 装配方在 state/revision/镜像全部写完后统一发出
//     （bootstrap writeAll 末尾 store.notify()）。
//
// 规则（不猜权威——不用 savedAt/交易数量）：
//   1. revision > 当前权威 revision → 接受：原子提交（state/revision/闭包
//      镜像，单一 writeAll 调用点）。
//   2. revision === 当前权威 revision：
//      a. snapshot 与当前权威**值相等**（逐字节）→ 幂等重放接受；
//      b. 值不等 → 同 revision 冲突（协议被绕过）→ 保守拒绝。
//   3. revision < 当前权威 revision → 迟到回写：拒绝（较新状态保留）。
//
// 环境注入：{ readState, readRevision, writeAll }。writeAll({state,
// revision}) 收到的是已深拷贝的权威快照——装配方无需再拷贝，也不得保留
// 调用者原对象的引用。
// =========================================================

const clone = value => JSON.parse(JSON.stringify(value));

export function createLedgerStoreBoundary(env) {
  const { readState, readRevision, writeAll } = env;

  /**
   * 提交一份已持久化成功的账本快照到本地权威。
   * 调用契约：snapshot/revision 必须来自**服务端已确认成功**的保存（或
   * legacy local 模式持久层已写入成功的快照）。本门只负责本地权威的
   * 一致性、单调性与所有权隔离，不做网络。
   */
  function commitLedgerSnapshot({ snapshot, revision }) {
    const nextRevision = Number(revision) || 0;
    const currentRevision = Number(readRevision()) || 0;
    if (nextRevision > currentRevision) {
      // 深拷贝：写入后调用者再改原 snapshot 不影响权威（所有权隔离）。
      writeAll({ state: clone(snapshot), revision: nextRevision });
      return { accepted: true, revision: nextRevision };
    }
    if (nextRevision === currentRevision) {
      // 同 revision：值相等 → 幂等重放；值不等 → 协议绕过的双写，保守拒绝。
      const currentState = readState();
      if (JSON.stringify(currentState) === JSON.stringify(snapshot)) {
        return { accepted: true, revision: nextRevision, idempotent: true };
      }
      return { accepted: false, reason: 'same-revision-conflict' };
    }
    // nextRevision < currentRevision：迟到回写，拒绝（保护较新状态）。
    return { accepted: false, reason: 'stale-revision' };
  }

  return { commitLedgerSnapshot };
}
