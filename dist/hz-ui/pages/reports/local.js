// =========================================================
// pages/reports/local.js — 报表页局部状态（页面实例私有）。
//
// period：当前查看期间 {kind:'month'|'ytd'|'year', key}（createPage
//   初始化默认当前自然月；key '' 表示由统计层按真实今天推导）。
// currency：币种覆盖（'' = 主币种，即当期收支行中首个出现的币种，
//   与 home 页同口径；期间切换时重置）。
// shareOpen：分享面板展开态；withCategories：是否包含分类合计开关。
// creating：创建链接在途；revoking：在途撤销的 token（'' 无）。
// shareError：分享动作失败的行内提示（'' 无错误）。
// created：最近一次创建成功的链接 {token,url,expiresAt,revoked,
//   periodLabel}（null 无）；面板展示真实本地 URL 与到期时间。
// shares：GET /api/report-shares 的既有链接列表（null 未加载/不可用）。
// groups：共同开销取数状态 {status:'idle'|'loading'|'ready'|'error',
//   list:[{id,name,currency,cents,count,lastDate}], error:''}——只存
//   「本人份额」聚合结果（QingZhangReportStats.mySharedSpend 输出），
//   不缓存他人份额/单笔描述（页面不需要，也不展示）。
// exportOpen：导出入口展开态（汇总 CSV / 交易明细 CSV 两个真实导出）。
// =========================================================
export function createLocal() {
  return {
    period: { kind: 'month', key: '' },
    currency: '',
    shareOpen: false,
    withCategories: true,
    creating: false,
    revoking: '',
    shareError: '',
    created: null,
    shares: null,
    groups: { status: 'idle', list: [], error: '' },
    exportOpen: false,
  };
}