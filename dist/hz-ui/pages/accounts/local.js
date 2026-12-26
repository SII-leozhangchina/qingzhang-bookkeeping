// =========================================================
// pages/accounts/local.js — 账户页局部状态（Accounts.dc.html 重建版）
//
// 手册 §1.3 accounts 行：balanceDate 读 DOM（保持旧语义）；隐藏账户
// 展开态、每卡明细折叠集合与共享预算卡的月份/明细展开是页面局部状态，
// 存页面实例——render 重建 innerHTML 后仍在（页面会话内跨渲染保持）。
// （Scout 手写信封草稿已随信封 UI 一并移除；历史 ledger.scout 数据
// 不动，本页只读展示预算管理的月度分类预算。）
// =========================================================
export function createLocal() {
  return {
    // 隐藏账户区展开态：默认收起；toggle 后跨 rerender 保持。
    hiddenOpen: false,
    // 每卡「期初/收支明细」折叠区展开的账户 id 集合。
    detailOpen: new Set(),
    // 共享预算卡所选月份（YYYY-MM，默认当前月；纯展示态，无草稿）。
    budgetMonth: null,
    // 预算行「命中交易」折叠区展开的 预算键（month|categoryId|currency）集合。
    budgetDetailOpen: new Set(),
  };
}
