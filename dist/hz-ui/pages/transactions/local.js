// =========================================================
// pages/transactions/local.js — 交易页局部状态（hz-ui-app.js :89/:107 迁入）
//
// 手册 §1.3 transactions 行：activityFilters/activitySelected（:89）、
// filters/page/ledgerMode/selected/clauses（:107）、advancedFiltersBuilt
// 守卫（:112）是页面局部状态，存页面实例。
// =========================================================
export function createLocal() {
  return {
    // Coffer Activity 筛选与选中（hz-ui-app.js:89 迁入）。
    activityFilters: { search:'', flow:'all', period:'all' },
    activitySelected: new Set(),
    // Activity 分页页码（40/页，与 legacy 同口径）：翻页/resize 保留，
    // 筛选变化回第 1 页；勾选跨页保留（activitySelected 不随翻页清空）。
    activityPage: 1,
    // 打开详情前记住的来源行 id：返回渲染后恢复焦点（consume-once）。
    detailFocusId: '',
    // legacy 全部交易视图的筛选/分页/模式/选中/自定义子句（hz-ui-app.js:107 迁入）。
    filters: {},
    page: 1,
    ledgerMode: 'list',
    selected: new Set(),
    clauses: [],
    advanced: false,
    manageOpen: false,
    queryId: '',
    sort: 'date-desc',
    // localdev 导入历史（renderCofferActivity）的批次多选状态：独立于
    // 交易勾选（activitySelected / selected）；初始为空。切换用户时由
    // clearImportUndoSelection 清空（见 actions-legacy bridgeKeys）。
    importUndoSelected: new Set(),
    importUndoOpen: false,
    // 账户范围（路由 #/transactions?accountId=… 的镜像）：render(params) 每次
    // 从路由参数重算——路由是唯一权威，清除/刷新/前进后退不留粘滞状态。
    // accountScope 存参数 id；accountMissing 表示 id 在当前账本无对应账户
    //（渲染「账户不存在/已删除」提示并回落全量）。
    accountScope: '',
    accountMissing: false,
  };
}
