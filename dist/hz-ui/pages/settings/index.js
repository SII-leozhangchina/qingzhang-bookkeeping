// =========================================================
// pages/settings/ — 设置页（七 tab + Categories and rules 入口）
//
// Tab 结构（设计稿 Settings.dc.html / SettingsProfile.dc.html 的 nav.hz-tabs
// 七项，与既有 i18n 键 settings.tab.* 一一对应）：
//   profile / display(外观与语言) / notifications / security / family /
//   billing / data —— 全部为真实 <button role="tab">，带 data-settings-tab=<id>、
//   aria-selected、roving tabindex；键盘：Tab 聚焦 + Enter/Space 激活（原生
//   button 行为）+ 左右方向键/Home/End 移动并激活（keydown 委托）。
//   外观与语言 tab 内的「分类与规则」入口保留（data-view="categories"，真实
//   路由按钮，不属于 settings tab 语义，不带 role=tab）。
//
// 面板约定：profile/notifications/security/family/billing/data 每个面板是
// settings/ 下同名独立模块，统一导出 createPanel(context) ->
// { render(root), dispose? }。context 由本页提供真实对象（store、认证头、
// 全局用户态、toast），绝不自造假对象；context.isStale() 是本页下发的
// epoch/generation 令牌——面板的一切异步路径（fetch/import/定时器回调）在
// await 之后必须先查令牌再写 DOM，旧实例回调绝不写进新 DOM。
//
// 显式按需加载：面板模块一律 dynamic import('./<id>.js')，切换到该 tab 才
// 加载；文件缺失/加载失败/渲染抛错 → 该 tab 显示可重试的降级提示（真实模块
// 缺席不阻断整个设置页，其余 tab 照常）。失败不做永久标记：重进该 tab 或点
// 「重试」都会重新 import + 重建实例（dynamic import 缓存失败结果时重试同样
// 走一遍加载路径，恢复后正常呈现）。降级只展示当前状态，绝不伪造认证、
// 支付或云端功能。
//
// 快速切换与父页面重绘：切换 tab 或 render()（controller.renderCurrent 会因
// 主题/字号/语言等全局动作触发本页重绘）时一律销毁旧面板实例（调用 dispose、
// 清空面板容器），panelEpoch 自增使在途异步回调全部失效，然后重建新实例
// render 进新容器——绝不复用旧实例（旧实例可能已 dispose/abort）。
//
// 外观与语言 tab（保留既有控件 + 本批次实装）：
//   - 既有：主题四档（data-settings-theme，控制器全局委托 actions-legacy
//     handleShellAction 继续处理，页面不重复实现避免一次点击两次保存）、
//     字号三档（data-settings-text-size，同上）、语言/日期/周起始 select
//     （同旧实现语义：语言切换刷新静态壳 + 全部视图）、预览卡。
//   - 新实装：减动效/隐藏金额开关（本页 change 委托落 store——原页面只有
//     渲染无绑定）；展示密度 standard/simple（data-settings-view，真实生效：
//     store.applySettings 维护 html.qz-view-simple，CSS 见 dist/coffer-app.css，
//     不只存偏好）；默认币种 select（首项「自动/跟随首账户」= 存储无
//     currency 键，显式币种走 settings.currency 白名单入库（含 SGD）；
//     新增流水默认币种对接：运行时记一笔草稿未选账户时跟随该设置，已选
//     账户保持账户币种——账户币种优先级遵循现有 ledger/openCofferEntry 代码）。
//   - 预览卡余额按币种分组合计（wallet 页同款约定）：组内 L.sum，组间绝不
//     加总、绝不折算（不引入任何直接按 CNY 相加的新逻辑）。
//
// 共享设置状态：store 是权威（settings 双轨的第二份闭包在批次 5 删闭包时
// 合并）；页面读写经 store.saveSettings/store.getSettings。
//
// §7 零相对依赖：本文件顶层不 import 兄弟模块；面板模块只在 activateTab 内
// dynamic import（显式按需）。依赖来自 window.QingZhang* 与注入的 context。
// =========================================================

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
const T = () => host().QingZhangI18n;
const t = (key, params) => T().t(key, params);
const $ = (selector, scope) => (scope || (typeof document === 'undefined' ? null : document)).querySelector(selector);
const $$ = (selector, scope) => Array.from((scope || (typeof document === 'undefined' ? null : document)).querySelectorAll(selector));
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
function hook() { return host().QingZhangHzUI || null; }

// ---------- tab 清单（设计稿顺序；display 是内建外观 tab，其余为懒加载面板） ----------
export const TAB_ORDER = Object.freeze(['profile', 'display', 'notifications', 'security', 'family', 'billing', 'data']);
export const LAZY_TABS = Object.freeze(['profile', 'notifications', 'security', 'family', 'billing', 'data']);
const TAB_I18N_IDS = Object.freeze({ profile: 'profile', display: 'display', notifications: 'notifications', security: 'security', family: 'family', billing: 'plan', data: 'yourdata' });
const TAB_SUBTITLE_KEYS = Object.freeze({
  profile: 'settings.sub.profile',
  display: 'settings.subtitle',
  notifications: 'settings.sub.notifications',
  security: 'settings.sub.security',
  family: 'settings.sub.family',
  billing: 'settings.sub.billing',
  data: 'settings.sub.data',
});
// 默认币种候选：与记一笔入口 cofferCurrencies() 的核心集合一致（store.js
// loadSettings 白名单同款，含设计稿 Settings.dc.html 的 SGD）；不随账本账户
// 币种动态扩充——账户币种优先级由记一笔入口既有逻辑承担。
export const CURRENCY_CHOICES = Object.freeze(['CNY', 'USD', 'EUR', 'HKD', 'JPY', 'IDR', 'GBP', 'SGD']);
// 「自动/跟随首账户」档（存储层无 currency 键；settings.currency 为 null）。
const CURRENCY_AUTO = 'auto';
const THEME_CHOICES = [['light','Light'],['dark','Dark'],['contrast','High contrast'],['auto','Like my device']];
const THEME_LABELS_ZH = { light:'浅色', dark:'深色', contrast:'高对比', auto:'跟随设备' };
const VIEW_CHOICES = [['standard', 'layout-grid', 'settings.show.standard', 'settings.show.standard.note'], ['simple', 'a-large-small', 'settings.show.simple', 'settings.show.simple.note']];
const tabLabel = id => t(`settings.tab.${TAB_I18N_IDS[id] || id}`);

// ---------- 闭包账本状态（预览卡片余额用）：store 权威优先，钩子兜底 ----------
function contextState(store) {
  if (store && typeof store.getState === 'function') return store.getState();
  const h = hook();
  return (h && typeof h.getState === 'function' ? h.getState() : { accounts: [], transactions: [] }) || { accounts: [], transactions: [] };
}

// ---------- tab 按钮（role=tab + aria-selected + roving tabindex） ----------
function tabButtonHtml(id, activeTab) {
  const active = activeTab === id;
  return `<button class="hz-tab${active ? ' is-active' : ''}" type="button" role="tab" id="settingsTab-${esc(id)}" data-settings-tab="${esc(id)}" aria-selected="${active}" aria-controls="settingsPanelRoot" tabindex="${active ? 0 : -1}">${esc(tabLabel(id))}</button>`;
}

function initialsOf(name) {
  const cleaned = String(name || '').replace(/[^\p{L}\p{N}]/gu, '');
  return (cleaned.slice(0, 2) || 'AL').toUpperCase();
}

// ---------- 外观与语言 pane（既有控件逐字保留 + 密度/币种实装） ----------
function settingsAuth(store) {
  const flags = store?.getSyncFlags?.() || {};
  return !flags.localDevMode && flags.syncMode === 'cloud' ? host().QingZhangAuth : host().QingZhangLocalDevAuth;
}

function appearancePaneHtml(settings, money, store) {
  const dateOptions = [['d','1 Nov 2026'],['i','2026-11-01'],['m','Nov 1, 2026']];
  const weekOptions = [['1', t('settings.weekstart.mon')],['0', t('settings.weekstart.sun')],['6', t('settings.weekstart.sat')]];
  const themeCard = ([value, label]) => `<button class="hz-choice hz-choice--compact${settings.theme===value?' is-selected':''}" type="button" role="radio" aria-checked="${settings.theme===value}" data-settings-theme="${value}" style="flex-direction:column;align-items:flex-start;gap:10px;padding:12px"><span style="display:flex;gap:4px;width:100%;height:40px;padding:6px;border-radius:10px;background:var(--ground);border:1px solid var(--line)"><span style="flex:1;border-radius:6px;background:var(--surface)"></span><span style="width:30%;border-radius:6px;background:var(--brand)"></span></span><span class="label">${label}</span></button>`;
  const textSizeChoices = [[['normal', t('settings.textsize.normal')], '14px'], [['large', t('settings.textsize.large')], '16px'], [['xl', t('settings.textsize.xl')], '18px']];
  const viewCard = ([value, icon, labelKey, noteKey]) => `<button class="hz-choice hz-choice--compact${settings.view===value?' is-selected':''}" type="button" role="radio" aria-checked="${settings.view===value}" data-settings-view="${value}"><span class="hz-choice__icon"><span class="hz-i hz-i--${icon}" aria-hidden="true"></span></span><span class="hz-choice__body"><span class="hz-choice__title">${t(labelKey)}</span><span class="hz-choice__text">${t(noteKey)}</span></span><span class="hz-choice__mark"></span></button>`;
  // 币种 select：首项「自动（跟随首个账户）」对应自动态（settings.currency
  // 为 null，存储无 currency 键）；其余为显式白名单币种。自动态正确回显。
  const currencyChosen = CURRENCY_CHOICES.includes(settings.currency) ? settings.currency : CURRENCY_AUTO;
  const currencyOptions = [[CURRENCY_AUTO, t('settings.currency.auto')], ...CURRENCY_CHOICES.map(value => [value, value === 'CNY' ? (T().lang() === 'en' ? 'Chinese yuan, ¥ (CNY)' : '人民币，¥ (CNY)') : value === 'SGD' ? (T().lang() === 'en' ? 'Singapore dollar, SGD' : '新加坡元，SGD') : value])]
    .map(([value, label]) => `<option value="${value}"${currencyChosen===value?' selected':''}>${label}</option>`).join('');
  const user = settingsAuth(store)?.currentUser?.();
  const userName = user?.name || user?.email || t('common.demo.user');
  const eyeOn = (typeof document !== 'undefined' && document.body) ? document.body.classList.contains('qz-amounts-hidden') : false;
  const L = host().QingZhangLedger;
  const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
  // 预览卡余额：按币种分组（组内 L.sum；组间不加总不折算——wallet 页同款
  // 约定，绝不把多币种余额直接相加成一个 CNY 数）。
  let myMoneyHtml = '';
  if (L && typeof L.balances === 'function' && typeof L.sum === 'function') {
    const state = contextState(store);
    const accounts = L.balances(state.accounts || [], state.transactions || [], today);
    const byCurrency = new Map();
    for (const account of accounts) {
      const currency = account.currency || 'CNY';
      if (!byCurrency.has(currency)) byCurrency.set(currency, []);
      byCurrency.get(currency).push(account.balance);
    }
    const rows = [...byCurrency.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([currency, values]) => `<span class="figure-lg qz-amount" data-settings-preview-currency="${esc(currency)}" style="display:block;font:700 22px/30px var(--font-sans);font-variant-numeric:tabular-nums">${esc(money(L.sum(values), currency))}</span>`);
    myMoneyHtml = rows.length ? rows.join('') : `<span class="small hz-muted">—</span>`;
  } else {
    myMoneyHtml = `<span class="small hz-muted">—</span>`;
  }
  return `
    <div class="hz-pair">
      <div style="display:flex;flex-direction:column;gap:16px;min-width:0">
        <section class="hz-card" style="display:flex;flex-direction:column;gap:22px" aria-labelledby="settingsLookH">
          <h2 class="heading" id="settingsLookH">${t('settings.look')}</h2>
          <div class="hz-field" style="gap:10px"><span class="hz-label">${t('settings.show')}</span>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:10px" role="radiogroup" aria-label="${esc(t('settings.show'))}">
              ${VIEW_CHOICES.map(viewCard).join('')}
            </div>
            <span class="hz-hint">${t('settings.show.note')}</span>
          </div>
          <div class="hz-field" style="gap:10px"><span class="hz-label">${t('settings.textsize')}</span>
            <div class="hz-seg hz-seg--block" role="radiogroup" aria-label="${t('settings.textsize')}">
              ${textSizeChoices.map(([[value, label], size]) => `<button class="hz-seg__item${settings.textSize===value?' is-active':''}" type="button" role="radio" aria-checked="${settings.textSize===value}" style="font-size:${size}" data-settings-text-size="${value}">${label}</button>`).join('')}
            </div>
          </div>
          <div class="hz-field" style="gap:10px"><span class="hz-label">${t('settings.colours')}</span>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px" role="radiogroup" aria-label="${t('settings.colours')}">
              ${THEME_CHOICES.map(([value, label]) => themeCard([value, T().lang() === 'en' ? label : THEME_LABELS_ZH[value]])).join('')}
            </div>
          </div>
          <label class="hz-switchrow" style="border-top:1px solid var(--line)"><span class="hz-switchrow__text"><span class="label">${t('settings.motion')}</span><span class="small hz-muted">${t('settings.motion.note')}</span></span><input class="hz-switch" type="checkbox" data-settings-motion aria-checked="${settings.reduceMotion}"></label>
          <label class="hz-switchrow" style="border-top:1px solid var(--line)"><span class="hz-switchrow__text"><span class="label">${t('settings.amounts')}</span><span class="small hz-muted">${t('settings.amounts.note')}</span></span><input class="hz-switch" type="checkbox" data-settings-amounts aria-checked="${settings.hideAmounts}"></label>
        </section>
        <section class="hz-card" style="display:flex;flex-direction:column;gap:18px" aria-labelledby="settingsLangH">
          <h2 class="heading" id="settingsLangH">${t('settings.langmoney')}</h2>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:16px">
            <label class="hz-field"><span class="hz-label">${t('settings.language')}</span><select class="hz-select" id="settingsLanguageSelect" aria-label="${t('settings.language')}">${[['zh', t('settings.language.zh')],['en', t('settings.language.en')]].map(([v,n]) => `<option value="${v}"${settings.language===v?' selected':''}>${n}</option>`).join('')}</select><span class="hz-hint">${t('settings.language.hint')}</span></label>
            <label class="hz-field"><span class="hz-label">${t('settings.homecurrency')}</span><select class="hz-select" id="settingsCurrencySelect" aria-label="${t('settings.homecurrency')}">${currencyOptions}</select><span class="hz-hint">${t('settings.currency.note')}</span></label>
            <label class="hz-field"><span class="hz-label">${t('settings.dates')}</span><select class="hz-select" id="settingsDateSelect" aria-label="${t('settings.dates')}">${dateOptions.map(([v,n]) => `<option value="${v}"${settings.dateFormat===v?' selected':''}>${n}</option>`).join('')}</select></label>
            <label class="hz-field"><span class="hz-label">${t('settings.weekstart')}</span><select class="hz-select" id="settingsWeekStartSelect" aria-label="${t('settings.weekstart')}">${weekOptions.map(([v,n]) => `<option value="${v}"${String(settings.weekStart)===v?' selected':''}>${n}</option>`).join('')}</select><span class="hz-hint">${t('settings.weekstart.hint')}</span></label>
          </div>
          <label class="hz-switchrow" style="border-top:1px solid var(--line)"><span class="hz-switchrow__text"><span class="label">${t('settings.foreigncur')}</span><span class="small hz-muted">${t('settings.foreigncur.note')}</span></span><input class="hz-switch" type="checkbox" disabled title="${t('common.notconnected')}"></label>
        </section>
      </div>
      <div style="position:sticky;top:24px;display:flex;flex-direction:column;gap:10px;align-self:start">
        <span class="small hz-muted">${t('settings.preview')}</span>
        <div class="hz-root" style="border-radius:var(--radius-xl);border:1px solid var(--line);background:var(--ground);padding:20px;box-shadow:var(--shadow-float);overflow:hidden">
          <div style="display:flex;flex-direction:column;gap:14px">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;min-width:0"><span class="title-sm" style="min-width:0;overflow-wrap:anywhere;word-break:break-word">${esc(t('settings.preview.greeting', {name: userName}))}</span><span class="hz-avatar">${esc(initialsOf(userName))}</span></div>
            <div class="hz-card" style="display:flex;flex-direction:column;gap:6px"><span class="small hz-muted">${t('home.kpi.mymoney')}</span>${myMoneyHtml}</div>
            <div class="hz-card hz-card--flush" style="padding:2px 16px"><div class="hz-txns">
              <span class="hz-txn" style="min-height:58px;padding:10px 0"><span class="hz-cat hz-cat--sm"><span class="hz-i hz-i--utensils"></span></span><span class="hz-txn__main"><span class="hz-txn__title">${t('settings.preview.txn1')}</span><span class="hz-txn__meta">1 Nov 2026</span></span><span class="hz-txn__end"><span class="hz-amount">−JPY 1,200</span></span></span>
              <span class="hz-txn" style="min-height:58px;padding:10px 0"><span class="hz-cat hz-cat--sm hz-cat--agent"><span class="hz-i hz-i--zap"></span></span><span class="hz-txn__main"><span class="hz-txn__title">${t('settings.preview.txn2')}</span><span class="hz-txn__meta">1 Nov 2026</span></span><span class="hz-txn__end"><span class="hz-amount">−¥186.40</span></span></span>
            </div></div>
          </div>
        </div>
        <span class="small hz-muted">${t('settings.preview.note', {hidden: eyeOn ? t('settings.preview.note.hidden') : ''})}</span>
      </div>
    </div>`;
}

// ---------- 降级占位（诚实：只展示当前状态 + 重试入口，绝不放假开关假表单） ----------
// 加载/渲染失败不做永久标记：重进该 tab 或点「重试」都会重新走 import +
// createPanel + render（失败可恢复，其余 tab 不受影响）。
function degradedHtml(tabId) {
  return `<section class="hz-card" style="display:flex;flex-direction:column;gap:12px" data-settings-panel="${esc(tabId)}" aria-labelledby="settingsDegradedH">
    <h2 class="heading" id="settingsDegradedH">${esc(tabLabel(tabId))}</h2>
    <p class="qz-formerror" role="alert" style="margin:0">${esc(t('settings.panel.loadfailed'))}</p>
    <div style="display:flex;gap:10px"><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-settings-retry="${esc(tabId)}">${esc(t('common.refresh'))}</button></div>
  </section>`;
}

// ---------- createPage（手册 §1.3 工厂签名） ----------
export function createPage(context) {
  const store = context.store;
  const local = { activeTab: 'display' }; // 页面局部状态（手册 §1.3 表）
  let disposed = false;
  let renderVersion = 0;
  // 面板 epoch：每次切换 tab / unmount 自增；面板 context.isStale() 下发给
  // 面板，面板所有异步路径 await 后先查令牌再写 DOM（旧实例回调绝不写进新 DOM）。
  let panelEpoch = 0;
  let panelHolder = null; // { id, instance, epoch }
  const cleanups = [];

  function money(n, c) { return host().QingZhangCofferLocal.money(n, c); }
  function stale(epoch) { return disposed || epoch !== panelEpoch; }

  function saveSettingsPatch(patch) {
    // store 权威（saveSettings 落盘 localStorage qzcoffer-settings + applySettings）。
    store.saveSettings(patch);
  }

  // ---------- 面板 context（真实对象；isStale 是 epoch 令牌下发面） ----------
  function panelContext(id) {
    const epoch = panelEpoch;
    return {
      // controllerContext（app/controller.js controllerContext）的真实字段
      // 原样转发：面板模块按同源契约取 store/orgFetch/groupFetch/navigate/
      // currentParams 等（family/billing/data 等面板与本页同源装配）。
      ...(context || {}),
      id,
      store, // 真实 store（页面工厂 context 注入）
      isStale: () => stale(epoch),
      toast: message => { const bridge = host().QingZhangHzAppPages; if (bridge && typeof bridge.toast === 'function') bridge.toast(message); },
      authHeaders: async () => {
        const make = host().QingZhangHzAppLegacyAuthHeaders;
        return make ? await make() : {};
      },
      accountAuth: settingsAuth(store),
      localDevAuth: host().QingZhangLocalDevAuth || null,
      refreshPages: () => { const h = hook(); if (h && typeof h.render === 'function') h.render(); },
    };
  }

  function disposePanel() {
    const holder = panelHolder;
    panelHolder = null;
    if (holder && holder.instance && typeof holder.instance.dispose === 'function') {
      try { holder.instance.dispose(); } catch { /* 清理失败不阻断 */ }
    }
    const root = $('#settingsPanelRoot');
    if (root) root.innerHTML = '';
  }

  // ---------- 激活 tab（唯一入口；epoch 保护全部异步路径） ----------
  // 每次激活都销毁旧实例 + epoch 递增 + 重建新实例；加载失败可重试（重进
  // 该 tab / 点降级卡的「重试」都会重新 import + createPanel + render）。
  async function activateTab(id, { force = false } = {}) {
    if (!TAB_ORDER.includes(id)) return;
    if (!force && local.activeTab === id && (id === 'display' || panelHolder)) { syncTabButtons(); return; }
    const epoch = ++panelEpoch;
    disposePanel();
    local.activeTab = id;
    syncTabButtons();
    syncSubtitle();
    const root = $('#settingsPanelRoot');
    if (!root) return;
    if (id === 'display') { renderAppearanceInto(root); return; }
    root.innerHTML = `<section class="hz-card" data-settings-loading="${esc(id)}"><span class="small hz-muted">${esc(t('common.loading'))}</span></section>`;
    let mod = null;
    try { mod = await import(`./${id}.js`); }
    catch { if (stale(epoch)) return; const fresh = $('#settingsPanelRoot'); if (fresh) fresh.innerHTML = degradedHtml(id); return; }
    if (stale(epoch)) return;
    const fresh = $('#settingsPanelRoot');
    if (!fresh) return;
    let instance = null;
    try { instance = mod.createPanel(panelContext(id)); }
    catch { fresh.innerHTML = degradedHtml(id); return; }
    panelHolder = { id, instance, epoch };
    try {
      instance.render(fresh);
      // 加载占位清理：面板 render 按契约接管容器（replaceChildren/innerHTML
      // 清空）；这里再兜底摘除任何残留的 loading 节点，绝不与新面板共存。
      $$('[data-settings-loading]', fresh).forEach(node => { if (node.parentNode) node.parentNode.removeChild(node); });
    }
    catch {
      if (stale(epoch)) return;
      try { instance.dispose?.(); } catch { /* 清理失败不阻断 */ }
      panelHolder = null;
      fresh.innerHTML = degradedHtml(id);
    }
  }

  function renderAppearanceInto(root) {
    if (!root) return;
    const settings = store.getSettings();
    root.innerHTML = appearancePaneHtml(settings, money, store);
    const motionSwitch = root.querySelector('[data-settings-motion]');
    if (motionSwitch) motionSwitch.checked = settings.reduceMotion;
    const amountsSwitch = root.querySelector('[data-settings-amounts]');
    if (amountsSwitch) amountsSwitch.checked = settings.hideAmounts;
  }

  // ---------- tab 状态同步（不重建面板 DOM） ----------
  function syncTabButtons() {
    $$('#settingsBody [data-settings-tab]').forEach(button => {
      const active = button.dataset.settingsTab === local.activeTab;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
    });
    // tabpanel 的 aria-labelledby 跟随激活 tab（role=tabpanel 语义完整）。
    const root = $('#settingsPanelRoot');
    if (root) root.setAttribute('aria-labelledby', `settingsTab-${local.activeTab}`);
  }
  function syncSubtitle() {
    const node = $('[data-settings-tab-subtitle]');
    if (node) node.textContent = t(TAB_SUBTITLE_KEYS[local.activeTab] || 'settings.subtitle');
  }

  // ---------- 默认币种 → 新增流水草稿（账户币种优先） ----------
  function applyCurrencyChoice(value) {
    // 「自动」→ currency:null（store 持久化时删除 currency 键，恢复旧用户
    // 「跟随首个未归档账户」形态）；显式币种走白名单。
    if (value !== CURRENCY_AUTO && !CURRENCY_CHOICES.includes(value)) return;
    const currency = value === CURRENCY_AUTO ? null : value;
    saveSettingsPatch({ currency });
    // 与现有新增流水入口的币种逻辑对接：运行时记一笔草稿**未选账户**时，
    // 默认币种跟随此设置；已选账户保持账户币种（账户币种优先级 = 既有
    // ledger/openCofferEntry 约定，这里绝不覆盖账户币种）。选回自动时清空
    // 草稿币种，下次 openCofferEntry 按首个未归档账户重新解析。
    try {
      const draft = store.getRuntime().cofferDraft;
      if (draft && !draft.accountId && draft.currency !== currency) {
        store.setRuntime({ cofferDraft: { ...draft, currency } });
      }
    } catch { /* runtime 草稿缺席时跳过 */ }
    render();
  }

  function selectTab(id) {
    if (id !== local.activeTab) context.navigate({ view: 'settings', params: { tab: id } });
  }

  // ---------- 事件委托（mount 一次绑定在页面根 #settingsView/#settingsBody） ----------
  function mount(root) {
    const pageRoot = root || (typeof document !== 'undefined' ? document.querySelector('#settingsBody') : null);
    if (!pageRoot) return [];
    const onChange = event => {
      if (disposed) return;
      const target = event.target;
      if (!target) return;
      if (target.id === 'settingsDateSelect') { saveSettingsPatch({ dateFormat: target.value }); render(); return; }
      if (target.id === 'settingsWeekStartSelect') { saveSettingsPatch({ weekStart: Number(target.value) }); render(); return; }
      if (target.id === 'settingsCurrencySelect') { applyCurrencyChoice(target.value); return; }
      if (target.id === 'settingsLanguageSelect') {
        saveSettingsPatch({ language: target.value });
        // 切语言：静态壳（data-i18n）+ 全部视图 + 顶栏标题一次性刷新
        // （旧实现同语义；全量重渲染经闭包钩子 hook().render()）。
        host().QingZhangI18n?.applyStaticText?.();
        const h = hook();
        if (h && typeof h.render === 'function') h.render();
        render();
        return;
      }
      if (target.matches && target.matches('[data-settings-motion]')) { saveSettingsPatch({ reduceMotion: target.checked }); render(); return; }
      if (target.matches && target.matches('[data-settings-amounts]')) { saveSettingsPatch({ hideAmounts: target.checked }); render(); return; }
    };
    const onClick = event => {
      if (disposed) return;
      const retryButton = event.target.closest ? event.target.closest('[data-settings-retry]') : null;
      if (retryButton) { activateTab(retryButton.dataset.settingsRetry, { force: true }); return; }
      const tabButton = event.target.closest ? event.target.closest('[data-settings-tab]') : null;
      if (tabButton) { selectTab(tabButton.dataset.settingsTab); return; }
      const viewButton = event.target.closest ? event.target.closest('[data-settings-view]') : null;
      if (viewButton && !viewButton.disabled) { saveSettingsPatch({ view: viewButton.dataset.settingsView }); render(); return; }
    };
    // 键盘（role=tablist 惯例）：左右方向键/Home/End 在 tab 间移动并激活；
    // Enter/Space 激活由原生 <button> 行为承担（无需额外绑定）。
    const onKeyDown = event => {
      if (disposed) return;
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      const current = event.target.closest ? event.target.closest('[data-settings-tab]') : null;
      if (!current) return;
      const tabs = $$('#settingsBody [data-settings-tab]');
      const at = tabs.indexOf(current);
      if (at < 0) return;
      let next = at;
      if (event.key === 'ArrowLeft') next = at === 0 ? tabs.length - 1 : at - 1;
      else if (event.key === 'ArrowRight') next = at === tabs.length - 1 ? 0 : at + 1;
      else if (event.key === 'Home') next = 0;
      else next = tabs.length - 1;
      event.preventDefault();
      const target = tabs[next];
      if (!target) return;
      target.focus();
      selectTab(target.dataset.settingsTab);
    };
    pageRoot.addEventListener('change', onChange);
    pageRoot.addEventListener('click', onClick);
    pageRoot.addEventListener('keydown', onKeyDown);
    const cleanup = () => {
      pageRoot.removeEventListener('change', onChange);
      pageRoot.removeEventListener('click', onClick);
      pageRoot.removeEventListener('keydown', onKeyDown);
    };
    cleanups.push(cleanup);
    return [cleanup];
  }

  function render(params = context.currentParams?.() || {}) {
    const version = ++renderVersion;
    if (disposed || version !== renderVersion) return;
    const body = $('#settingsBody');
    if (!body) return;
    const requested = params.tab;
    const activeTab = TAB_ORDER.includes(requested) ? requested : 'display';
    // 页内切换沿用现有标签节点，方向键导航时焦点也随之保留。
    if (version > 1 && activeTab !== local.activeTab && $('#settingsPanelRoot')) {
      activateTab(activeTab);
      return;
    }
    local.activeTab = activeTab;
    // 父页面重绘 = 销毁旧面板实例 + epoch 递增 + 新实例重建：controller 因
    // 主题/字号/语言等全局动作触发本页 render 时，旧实例（可能持有已 abort
    // 的请求/旧语言文案）一律 dispose，绝不 render 进新容器复用。
    disposePanel();
    panelEpoch += 1;
    // 页壳：tabs nav + 副标题 + 面板容器（role=tabpanel，aria-labelledby 指向
    // 激活 tab 按钮；容器每次 render 重建，面板经 activateTab 重建实例）。
    const tabs = TAB_ORDER.map(id => tabButtonHtml(id, local.activeTab)).join('');
    body.innerHTML = `
      <nav class="hz-tabs" role="tablist" aria-label="${esc(t('settings.tabs'))}">${tabs}<button class="hz-tab" type="button" data-view="categories">${esc(t('settings.categoriesrules'))}</button></nav>
      <p class="small hz-muted" data-settings-tab-subtitle style="margin:0">${esc(t(TAB_SUBTITLE_KEYS[local.activeTab] || 'settings.subtitle'))}</p>
      <div id="settingsPanelRoot" role="tabpanel" aria-labelledby="settingsTab-${esc(local.activeTab)}" style="display:flex;flex-direction:column;gap:16px;min-width:0"></div>`;
    const root = $('#settingsPanelRoot');
    if (local.activeTab === 'display') {
      renderAppearanceInto(root);
      return;
    }
    // 面板 tab：activateTab 重建（import 缓存 + epoch 令牌防串；失败可重试）。
    activateTab(local.activeTab, { force: true });
  }

  function unmount() {
    disposed = true;
    panelEpoch += 1; // 在途面板异步回调全部失效
    disposePanel();
    while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 清理失败不阻断 */ } }
  }

  function hasDraft() { return false; }

  return { id: 'settings', mount, render, unmount, hasDraft, local, activateTab };
}
