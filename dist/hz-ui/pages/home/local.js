// =========================================================
// pages/home/local.js — Home 页局部状态（hz-ui-app.js:906-909 迁入）
//
// 手册 §1.3 home 行：homeFlowPeriod/homeFlowUnit/homeCustomFrom/
// homeCustomTo/homeFlowView 是页面局部筛选/视图档位，存页面实例
// （createLocal 返回的 local 对象），不进 store。
//
// 源码形状钉死说明：tests/coffer-local.test.mjs:806 断言
// `let homeFlowView = 'money-in';` —— 本文件以 let 声明逐字保留
// 该形状（页面模块内同样的模块级 let）。
// =========================================================
export function createLocal() {
  let homeFlowPeriod = 'month';
  let homeFlowUnit = 'auto'; // 'auto' 跟随范围自动；'day'/'week'/'month' 为锁定档。
  let homeCustomFrom = '', homeCustomTo = '';
  let homeFlowView = 'money-in'; // 视图切换三档（用户指定去掉双轴默认档）：'money-in'（默认）/'money-out'/'balance'。
  return {
    get homeFlowPeriod() { return homeFlowPeriod; },
    set homeFlowPeriod(value) { homeFlowPeriod = value; },
    get homeFlowUnit() { return homeFlowUnit; },
    set homeFlowUnit(value) { homeFlowUnit = value; },
    get homeCustomFrom() { return homeCustomFrom; },
    set homeCustomFrom(value) { homeCustomFrom = value; },
    get homeCustomTo() { return homeCustomTo; },
    set homeCustomTo(value) { homeCustomTo = value; },
    get homeFlowView() { return homeFlowView; },
    set homeFlowView(value) { homeFlowView = value; },
  };
}
