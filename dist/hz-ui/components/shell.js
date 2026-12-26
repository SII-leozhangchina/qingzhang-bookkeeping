// =========================================================
// components/ — 纯渲染片段外壳（迁移手册 §1.2）
//
// 公共组件（侧栏/顶栏/公共卡片/弹窗）全应用只维护一份：文件导出
// JS 模板函数（同步字符串工厂），由外壳在启动时同步插入 DOM
// （不 fetch HTML、不懒加载）。
//
// §7 零相对依赖规则：components 内部互不 static import；依赖经
// window.QingZhang*（经典脚本已装载）与调用方注入的 context。
// 批次 2+ 逐个搬入 format/category-visual/option/txn/chart/entries-modal/
// editor-modal/coffer-entry-flow/import-pipeline —— 本文件先落外壳与
// loginGate 模板（本批次唯一同步插入的模板）。
// =========================================================

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
const T = () => host().QingZhangI18n;
const t = (key, params) => T().t(key, params);
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
function text(key, fallback) { const value = t(key); return value === key ? fallback : value; }

// ---------- 登录门模板（dist/hz-ui/app.html:116-142 与 dist/app.html 的
// #authModal 结构；两壳已有静态节点时本模板不重复插入——插入仅发生在
// 节点缺失的壳（未来新壳））。
export function loginGateTemplate() {
  return `
  <div class="qz-authfull qz-hidden" id="authModal" role="dialog" aria-modal="true" aria-labelledby="authTitle">
    <div class="qz-authpanel">
      <div class="hz-dialog__head" style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px">
        <div style="display:flex;flex-direction:column;gap:6px">
          <h1 class="title-sm" id="authTitle">${esc(text('auth.login', '登录'))}</h1>
          <p class="small hz-muted">${esc(text('auth.login.note', '打开你的账本。'))}</p>
        </div>
      </div>
      <div class="hz-seg" role="group" aria-label="${esc(text('auth.mode.group', '登录或注册'))}">
        <label><input type="radio" name="authMode" value="login" checked><span class="hz-seg__item">${esc(text('auth.login', '登录'))}</span></label>
        <label><input type="radio" name="authMode" value="register"><span class="hz-seg__item">${esc(text('auth.register', '注册'))}</span></label>
      </div>
      <form id="authForm" class="qz-form" novalidate>
        <label class="qz-field"><span class="qz-label">${esc(text('auth.email', '邮箱'))}</span><input class="hz-input" name="email" type="email" maxlength="120" required placeholder="you@example.com" autocomplete="email"></label>
        <label class="qz-field"><span class="qz-label">${esc(text('auth.password', '密码'))}</span><input class="hz-input" name="password" type="password" minlength="6" maxlength="72" required placeholder="${esc(text('auth.password.hint', '至少 6 位'))}" autocomplete="current-password"></label>
        <label class="qz-field qz-hidden" id="confirmField"><span class="qz-label">${esc(text('auth.confirm', '确认密码'))}</span><input class="hz-input" name="confirm" type="password" minlength="6" maxlength="72" placeholder="${esc(text('auth.confirm.hint', '再输入一次'))}" autocomplete="new-password"></label>
        <a class="hz-textbtn" id="authForgotPassword" href="/reset-password.html">${esc(text('auth.forgot', '忘记密码？'))}</a>
        <p class="qz-formerror" id="authError" role="alert" hidden></p>
        <div class="hz-dialog__foot">
          <button type="button" class="hz-btn hz-btn--secondary" data-close>${esc(text('common.cancel', '取消'))}</button>
          <button type="submit" class="hz-btn hz-btn--primary" id="authSubmit">${esc(text('auth.login', '登录'))}</button>
        </div>
      </form>
      <p id="authDeletedNotice" class="hz-notice hz-notice--info qz-hidden" role="status"><span class="hz-i hz-i--info" aria-hidden="true"></span><span>${esc(text('auth.deleted.notice', '账号已注销，个人云端账本已删除。你可以使用邮箱重新注册。'))}</span></p>
      <a class="hz-textbtn qz-authhome" href="/">${esc(text('auth.backhome', '返回首页，了解清账'))}</a>
    </div>
  </div>`;
}

// ---------- 同步插入（启动时一次性；不 fetch、不懒加载） ----------
export function ensureShellTemplates() {
  if (typeof document === 'undefined' || !document.body) return [];
  const inserted = [];
  const gate = document.getElementById('authModal');
  if (!gate) {
    const holder = document.createElement('div');
    holder.innerHTML = loginGateTemplate();
    document.body.appendChild(holder.firstElementChild);
    inserted.push('#authModal');
  }
  return inserted;
}
