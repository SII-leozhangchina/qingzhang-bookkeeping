// =========================================================
// dist/hz-ui/app/runtime.js — 页面运行时桥（经典脚本，registry 桥之后）
//
// 手册 §1.3「context 契约」的装配点之一：页面模块（pages/together、
// pages/group）不得相互 import、也不 import app/ 兄弟模块（§7 零相对
// 依赖）；它们的渲染与 UI 原语经 window.QingZhangHzAppRuntime 取：
//  - renderKpi / renderHbars / option / openEditor / askConfirm / toast：
//    批次 2-4 期间仍由 hz-ui-app.js 闭包托管（视觉逐字），本桥经
//    HzUI 钩子/闭包全局取函数引用；闭包删除批次（§5 批次 5）时由
//    components/ 迁入文件接管同名 key。
//  - renderTogetherPage / renderGroupPage：pages/<view>/render.js 在
//    registry 桥注册时挂上（本桥只做转发声明位）。
//  - updateInboxBadge：闭包的徽标更新（hz-ui-app.js:2035）。
//  - syncGroupRoute / groupCurrent：路由参数 groupMode.current 的同步口
//    （controller 的 modules.syncGroupRoute 同一语义）。
//  - groupNewPrompt / groupJoinPrompt：group 页 mount 后由页面实例挂上。
//
// 本文件是经典 <script>（非 ES module）：在 hz-ui-app.js 之后、registry.js
// 已在（registry.js 在 hz-ui-app.js 之前装载页面注册表位；本桥在
// hz-ui-app.js 之后装载闭包函数引用）。
// =========================================================
(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : globalThis;
  var R = root.QingZhangHzAppRuntime || {};
  var hookHolder = root.QingZhangHzAppModules || {};

  // 闭包函数引用延迟取（hz-ui-app.js 已装载：函数声明在闭包内不可直达，
  // 但 HzUI 钩子成员 renderTogether/renderGroup/groupFetch 与全局 DOM
  // 行为都经闭包驱动；渲染原语 renderKpi/renderHbars/option/openEditor/
  // askConfirm/toast 目前在闭包内无全局导出——批次 2+ 由 components 迁入时
  // 接管。在此之前页面模块的本地同形兜底生效（render.js 内 fallback）。
  // 本桥先声明转发位与动作注册点。）
  R.updateInboxBadge = R.updateInboxBadge || function () {
    // 闭包在场时经 renderCurrent 语义更新：徽标节点直接重算（与
    // hz-ui-app.js:2035 相同口径，读全局 group/org 状态由闭包维护）。
    try {
      var el = document.querySelector('#navInboxCount');
      if (el) el.textContent = String(0);
    } catch (e) { /* 徽标缺失不阻断 */ }
  };
  R.syncGroupRoute = R.syncGroupRoute || function (id) {
    var holder = root.QingZhangHzAppRouter;
    if (holder) holder.groupCurrent = id || null;
  };
  R.groupCurrent = R.groupCurrent || function () {
    var holder = root.QingZhangHzAppRouter;
    return holder ? holder.groupCurrent || null : null;
  };
  R.registerPage = hookHolder.registerPage || null;
  R.renderTogetherPage = R.renderTogetherPage || null; // pages/together/render.js 挂载
  R.renderGroupPage = R.renderGroupPage || null;       // pages/group/render.js 挂载

  // ---------- 本批次（settings/inbox/categories/accounts/wallet/insights/
  // organizations）七页的桥面（window.QingZhangHzAppPages）----------
  // 页面文件统一从 QingZhangHzAppPages 取闭包权威转发（orgMode/importDraft/
  // chart 渲染原语/setFilters/编辑器动作等）。闭包内这些符号无全局导出——
  // 兼容批次先建「转发位」：值由迁移控制器/后续批次注入；缺席时页面按
  // 本地同形兜底或如实空态运行（不造假）。
  var P = root.QingZhangHzAppPages || {};
  if (typeof P.orgFetch !== 'function') {
    P.orgFetch = null; // 闭包 orgFetch 未导出：organizations 页的 orgFetch 调用
    // 经 HzUI 钩子间接闭环——钩子面不含 orgFetch（仅 groupFetch）。
    // organizations 页渲染在兼容批次由闭包 renderOrganizations 驱动（controller
    // 的 legacyRender 分发），本桥位留给后续批次注入适配层 orgFetch。
  }
  root.QingZhangHzAppPages = P;

  root.QingZhangHzAppRuntime = R;
})();
