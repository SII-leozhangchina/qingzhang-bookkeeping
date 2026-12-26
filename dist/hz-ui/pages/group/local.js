// =========================================================
// pages/group/local.js — Group 页局部状态（迁移手册 §1.3）
//
// 手册该页的「页面局部状态」栏：groupDetailCache（hz-ui-app.js:3413）→
// 页面实例字段。groupMode.current 是路由参数（权威来源在 store/路由，
// §2 规则 3），不放 local。
// =========================================================

export function createLocalState() {
  return {
    groupDetailCache: null, // hz-ui-app.js:3413 闭包变量迁入（页面实例缓存）
  };
}
