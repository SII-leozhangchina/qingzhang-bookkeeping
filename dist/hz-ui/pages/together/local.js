// =========================================================
// pages/together/local.js — Together 页局部状态（迁移手册 §1.3）
//
// 手册该页的「页面局部状态」栏：groupMode 在 store（共享）；
// 本地仅渲染期变量 → local 不保存跨渲染状态，保持空对象形状
// （createPageFactory 的 createLocal 契约）。
// =========================================================

export function createLocalState() {
  return {};
}
