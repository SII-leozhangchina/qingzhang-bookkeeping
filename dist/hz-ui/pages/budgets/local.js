// =========================================================
// pages/budgets/local.js — 预算页局部状态（页面实例私有）。
//
// month：当前查看月份（YYYY-MM，默认当前月，createPage 初始化）。
// draft：行内编辑草稿 {month, categoryId, currency, raw, error, saving}
//   ——null 表示无编辑；同一时刻最多一份草稿（与 categories 页同模式）。
// clearing：正在清除的预算键（'month|categoryId|currency'），清除确认
//   在途时禁用相关按钮，防重复提交（commit 层 inFlight 是最后防线）。
// alertToggling：提醒开关在途（true 时开关按钮禁用，防双击双提交）。
// alertError：开关/已读动作失败时的行内提示文案（'' 无错误）。
// markingRead：在途「标为已读」的 alert id 集合（Set；行内按钮禁用防重）。
// scoutBusy：在途接受/忽略的建议 id 集合（Set；同上，行内防重）。
// =========================================================
export function createLocal() {
  return {
    month: '',
    draft: null,
    clearing: null,
    alertToggling: false,
    alertError: '',
    markingRead: new Set(),
    scoutBusy: new Set(),
  };
}