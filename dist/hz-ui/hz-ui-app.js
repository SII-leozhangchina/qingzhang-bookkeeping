// =========================================================
// dist/hz-ui/hz-ui-app.js — 薄启动兼容入口（迁移手册 §5 批次 5 收尾）
//
// 历史：本文件曾是 5060 行 IIFE 闭包（页面渲染 + 状态 + 事件 + init 全量
// 实现）。模块化迁移（app/ + components/ + pages/）完成后，历史实现已
// 逐字搬至 dist/hz-ui/app/compat-legacy.js（纯历史文件，仅测试沙箱与
// 冒烟脚本继续加载它）；本文件不再承载任何页面实现。
//
// 浏览器现在的启动链（两份壳 dist/app.html 与 dist/hz-ui/app.html）：
//   经典脚本（ledger-core/classifier*/import-*/hz-ui/coffer-local-core/
//   hz-ui/i18n/hz-ui/group-settle，顺序不变）
//   → app/registry.js（页面注册表桥，经典脚本）
//   → app/runtime.js（运行时桥，经典脚本）
//   → app/pages.js（type=module，页面工厂覆盖注册）
//   → app/bootstrap.js（type=module，init 序列 + router/controller +
//     window.QingZhangHzUI 门面，接口面与旧 :5047 一致）
//
// 本文件的兼容职责（经典 <script> 加载，无 import/export）：
//   1. 非浏览器环境（vm 沙箱/Node 冒烟）没有 ES module loader——检测
//      document/window 缺席或无 module 支持时，同步加载 compat-legacy.js
//      （旧闭包全量行为，测试/冒烟路径与迁移前完全一致）。
//      浏览器里检测到 module 入口可用（window.QingZhangHzAppModules 由
//      registry.js 挂上、document 为真实 DOM）时跳过——bootstrap 接管。
//   2. i18n.js 必须先于本文件加载（tests/i18n.test.mjs:64 钉死脚本顺序）；
//      本文件自身不再有 i18n 消费（历史消费实现全部在 compat-legacy.js）。
//
// 保留原因：tests/release-package.test.mjs:35 断言发布包含
// dist/hz-ui/hz-ui-app.js；tests/i18n.test.mjs:64 与 tests/coffer-local.
// test.mjs:225-226 断言它在两份 HTML 的经典脚本序列中的位置。
// =========================================================
(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : globalThis;
  // 浏览器壳检测（评审 F7 修复）：两份壳的经典脚本序列里本文件先于
  // app/registry.js 执行（registry 桥此时尚未挂上，旧检测恒 false）。改用
  // DOM 里的 module 入口标记判定：浏览器壳存在任何 <script type="module">
  // （app/pages.js / app/bootstrap.js），由它们接管 init/渲染/门面；
  // vm 沙箱/Node 冒烟 shim 由宿主直接加载 compat-legacy.js 且 DOM shim 无
  // script 标签，检测恒为「非浏览器」。
  var isBrowserModuleShell = false;
  try {
    // 真 DOM 判定（经典脚本执行时后续 module 标签尚未解析，不能靠找
    // script[type=module]；vm/冒烟 shim 的 querySelectorAll 恒为 []）。
    if (typeof document !== 'undefined' && document && typeof document.querySelectorAll === 'function') {
      isBrowserModuleShell = document.querySelectorAll('*').length > 10;
    }
  } catch (e) { /* 检测失败按非浏览器处理 */ }
  if (isBrowserModuleShell) {
    // 浏览器：module 入口（app/pages.js + app/bootstrap.js）在本文件之后的
    // 装载序列里执行并接管 init/渲染/门面。这里不再加载历史闭包——旧
    // renderXxx 不运行，避免与新页面/新控制器双重绑定（render 不得重复绑定）。
    return;
  }
  // 非浏览器（vm 沙箱 / Node 冒烟 shim）：没有 module loader，加载历史
  // 闭包全量实现（compat-legacy.js 与旧 hz-ui-app.js 逐字一致）。
  // 该环境由宿主（测试/冒烟脚本）用 new Function/eval 提供源码执行，
  // 这里只标记跳过标记位，实际加载由宿主完成——本入口保持零副作用。
  root.QingZhangHzAppLegacyEntrypoint = true;
})();
