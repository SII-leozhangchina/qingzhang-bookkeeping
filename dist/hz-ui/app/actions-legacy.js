import { createLedgerCommitter } from './ledger-commit.js';
import { createLedgerActions } from './ledger-actions.js';
// =========================================================
// app/actions-legacy.js — 兼容动作适配层（评审第 1/2/3 条修复）
//
// 背景：历史闭包（app/compat-legacy.js，原 hz-ui-app.js 逐字载体）在浏览器
// 壳不再加载（hz-ui-app.js 薄入口只认 module 壳）。浏览器链路的：
//  - 全局导航点击（侧栏/顶栏/hz-tabs 的 data-view）；
//  - 登录门（#authForm / #localDevUserList）提交；
//  - settings 页 data-settings-theme / data-settings-text-size；
//  - 记一笔按钮（#addBtn/#sideAddBtn/#homeAddBtn/#fabAdd）与
//    Coffer 弹窗（#cofferSave/#cofferClose/#cofferSeeIt/#cofferKeypad/…）；
//  - 导入弹窗（[data-import]、#fileInput、#confirmImport 等）；
//  - 编辑器弹窗（#editorForm 提交、Escape/Tab 焦点圈、scrim 点击关闭）；
//  - 页面桥动作（window.QingZhangHzAppPages.* 的保存闭环/批量操作/导出/
//    组织/账户/分类规则等——pages/*/index.js 全部经桥调用）；
// 这些此前只存在于 compat-legacy 的 bindUi/handleAction，浏览器里 no-op。
//
// 本文件 = bindUi/handleAction/authForm 的「适配层」搬移：不重写业务算法
// （§4），只把同一批动作以同样的调用序列装配到新壳链路上。依赖注入：
//  - store（app/store.js 实例，state/flags 权威）；
//  - controller（switchView/renderCurrent/pageFor）；
//  - legacy 函数表（compat-legacy.js 暴露的动作函数，见 exposeLegacyActions）。
//
// §7 零相对依赖：本文件不 import 兄弟模块；依赖经 installActions 参数注入。
// =========================================================

function dom() { return typeof document === 'undefined' ? null : document; }
const clone = value => JSON.parse(JSON.stringify(value));
const $ = (selector, scope) => (scope || dom()).querySelector(selector);
const $$ = (selector, scope) => Array.from((scope || dom()).querySelectorAll(selector));
function setHidden(el, hidden) {
  if (!el) return;
  el.hidden = Boolean(hidden);
  el.classList.toggle('qz-hidden', Boolean(hidden));
}
function host() { return typeof window !== 'undefined' ? window : globalThis; }

// installActions({ store, controller, authHeaders, orgFetch, groupFetch,
//   toast, askConfirm, refreshClassifier, revealLedger, showAuthGate, reload })
//  - legacy：compat-legacy.js 的 exposeLegacyActions() 返回值（动作函数表）。
//  - 其余为 bootstrap 装配好的依赖（与闭包同名同语义）。
export function installActions(options) {
  const { store, controller, legacy, toast, askConfirm, showAuthGate } = options;
  const document = dom();
  if (!document) return () => {};
  // 幂等守卫：bootstrap 在未登录早退路径与已登录路径都可能调用（同一页面
  // 只装一次监听；二次调用仅刷新 legacy 函数表/页面桥，不重复绑定）。
  if (host().__QingZhangHzActionsInstalled) {
    const L2 = legacy || {};
    const bridge2 = host().QingZhangHzAppPages || {};
    for (const key of Object.keys(L2)) if (typeof L2[key] === 'function') bridge2[key] = L2[key];
    return () => {};
  }
  host().__QingZhangHzActionsInstalled = true;
  const L = legacy;

  // ---------- 登录门（compat-legacy bindUi :4939-4983 的等价搬移） ----------
  function bindAuthGate() {
    const authForm = $('#authForm');
    const authModal = $('#authModal');
    if (authForm && authModal) {
      const submit = $('#authSubmit');
      const modeControls = authModal.querySelectorAll('input[name="authMode"]');
      let submitting = false;
      const T = () => host().QingZhangI18n;
      const t = (key, params) => T().t(key, params);
      const mode = () => authModal.querySelector('input[name="authMode"]:checked')?.value || 'login';
      const syncAuthMode = () => {
        const register = mode() === 'register';
        setHidden($('#confirmField'), !register);
        const forgot = $('#authForgotPassword');
        if (forgot) setHidden(forgot, register);
        $('#authTitle').textContent = register ? t('auth.register') : t('auth.login');
        if (submit) submit.textContent = register ? t('auth.register') : t('auth.login');
        authForm.password.autocomplete = register ? 'new-password' : 'current-password';
        errorAt('#authError', '');
      };
      authModal.querySelectorAll('input[name="authMode"]').forEach(radio => radio.addEventListener('change', syncAuthMode));
      authForm.addEventListener('submit', async event => {
        event.preventDefault();
        if (!window.QingZhangAuth || submitting) return;
        const register = mode() === 'register';
        const fd = new FormData(authForm), email = String(fd.get('email') || ''), password = String(fd.get('password') || ''), confirm = String(fd.get('confirm') || '');
        submitting = true;
        if (submit) { submit.disabled = true; submit.textContent = register ? t('auth.registering') : t('auth.loggingin'); }
        modeControls.forEach(radio => { radio.disabled = true; });
        errorAt('#authError', '');
        try {
          if (register) {
            if (confirm !== password) throw Error(t('auth.password.mismatch'));
            const result = await window.QingZhangAuth.signUp(email, password);
            if (result.needsConfirmation) { errorAt('#authError', t('auth.register.sent')); return; }
            await afterAuthChange();
          } else {
            await window.QingZhangAuth.signIn(email, password);
            await afterAuthChange();
          }
        } catch (error) {
          errorAt('#authError', error.message || (register ? t('auth.register.failed') : t('auth.login.failed')));
        } finally {
          submitting = false;
          if (submit) { submit.disabled = false; submit.textContent = register ? t('auth.register') : t('auth.login'); }
          modeControls.forEach(radio => { radio.disabled = false; });
        }
      });
    }
    $('#loginBtn')?.addEventListener('click', () => showAuthGate(''));
    $('#authRetry')?.addEventListener('click', () => location.reload());
  }

  // localdev 用户选择门：#localDevUserList 动态构建（showLocalDevGate :326-371
  // 的等价物，由 showLocalDevGate 调用）。
  async function showLocalDevGate(notice) {
    const list = $('#localDevUserList');
    if (list) {
      let users = [];
      try {
        const response = await fetch('/api/auth/config', { cache: 'no-store' });
        users = response.ok ? (await response.json()).users || [] : [];
      } catch { /* 保留空列表 */ }
      list.innerHTML = '';
      if (!users.length) {
        const empty = document.createElement('p');
        empty.className = 'small hz-muted';
        empty.textContent = host().QingZhangI18n.t('auth.localdev.empty');
        list.appendChild(empty);
      }
      for (const user of users) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'hz-btn hz-btn--primary';
        button.setAttribute('role', 'listitem');
        const strong = document.createElement('strong');
        strong.textContent = user.name;
        const small = document.createElement('small');
        small.textContent = user.email;
        button.append(strong, small);
        button.addEventListener('click', async () => {
          button.disabled = true;
          errorAt('#localDevError', '');
          try {
            await window.QingZhangLocalDevAuth.signIn(user.id);
            location.reload();
          } catch (error) {
            errorAt('#localDevError', error.message || host().QingZhangI18n.t('msg.localloginfailed'));
            button.disabled = false;
          }
        });
        list.appendChild(button);
      }
    }
    errorAt('#localDevError', notice || '');
  }

  // afterAuthChange（:4985-4989）：登录成功后验证会话并整页重载——
  // router.start() 在未登录时早退不绑 hashchange，重载即「登录后重新走
  // bootstrap」的等价物（评审第 2 条：不再死锁）。
  async function afterAuthChange() {
    const active = await options.ensureAuthSession();
    if (active) { location.reload(); return; }
    showAuthGate('');
  }

  // ---------- 全局点击分发（handleAction 的壳级子集 + settings 主题字号） ----------
  // 页面根委托已迁 pages/*/index.js（transactions/review/home/…各自接管
  // data-* 分支）；本委托只处理壳级动作：data-view 导航（侧栏/顶栏/hz-tabs
  // 均在页面容器外）、settings 主题/字号、模态关闭、authRetry。页面容器内
  // 的按钮 closest 会先命中页面根监听并 return——为避免双触发，本委托在
  // 目标位于已接管的页面 body 容器内时直接放行（页面委托已处理）。
  const PAGE_ROOT_IDS = ['homeBody','overviewBody','transactionsBody','reviewBody','insightsBody','categoriesBody','accountsBody','organizationsBody','togetherBody','groupBody','walletBody','inboxBody','detailBody','settingsBody','privacyBody'];
  function inPageRoot(target) {
    for (const id of PAGE_ROOT_IDS) {
      const root = document.getElementById(id);
      if (root && root.contains(target)) return true;
    }
    return false;
  }
  async function handleShellAction(event) {
    const button = event.target.closest ? event.target.closest('button, [data-view], a[data-view]') : null;
    if (!button) return;
    // 页面业务动作（flow chips、calendar day、coffer 键盘等 data-*）由页面
    // 根委托处理——本委托只认 data-view / settings 主题字号 / 模态关闭。
    // 普通 data-view 链接交给壳统一导航，页面只处理自己的带参动作。
    const d = button.dataset;
    try {
      // Settings 配色四档/字号三档（原 handleAction :4521-4522 分支；本页
      // settings/index.js 的注释声称走「控制器全局委托」——本文件就是该委托）。
      if (d.settingsTheme) { store.saveSettings({ theme: d.settingsTheme }); controller.renderCurrent(); return; }
      if (d.settingsTextSize) { store.saveSettings({ textSize: d.settingsTextSize }); controller.renderCurrent(); return; }
      if (d.view) { controller.switchView(d.view, d.openSettingsTab); return; }
      // Home/总览 Recent activity 行（data-edit）：页面根委托未接管该分支，
      // 壳级补位——服务端模式改道只读详情层（经页面桥 openCofferDetail，
      // 来处视图/路由参数在那里记录），legacy 本地模式保持 openEntry。
      if (d.edit) {
        const flags = store.getSyncFlags();
        if (flags.localDevMode || flags.syncMode === 'cloud') {
          const openDetail = host().QingZhangHzAppPages && host().QingZhangHzAppPages.openCofferDetail;
          if (typeof openDetail === 'function') openDetail(d.edit);
        } else if (L.openEntry) L.openEntry(d.edit);
        return;
      }
      if ('dataClose' in (button.dataset) || button.hasAttribute('data-close')) {
        if (button.closest('#addModal') && L.isStagedImportEntryOpen?.()) L.closeImportEntry();
        else L.closeModals?.();
        return;
      }
    } catch (error) { toast(error.message || host().QingZhangI18n.t('msg.operationfailed')); }
  }

  // ---------- 弹窗基础（openModal/closeModals/openEditor 已在 legacy 函数表） ----------
  function bindModals() {
    // scrim 点击关闭（:4810）+ Escape/Tab 焦点圈（:4811-4821）。
    $$('.qz-scrim').forEach(node => node.addEventListener('click', e => { if (e.target === node) { if (L.closeModals) L.closeModals(); } }));
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') { if ($('#editorModal')?.dataset?.entryDelete) L.closeModals(); else if (L.isCofferFlowOpen && L.isCofferFlowOpen()) { if (L.closeCofferEntry) L.closeCofferEntry(); } else if (L.isStagedImportEntryOpen && L.isStagedImportEntryOpen()) { if (L.closeImportEntry) L.closeImportEntry(); } else if (L.closeModals) L.closeModals(); }
      if (e.key === 'Tab') {
        const modal = $('#editorModal')?.dataset?.entryDelete ? $('#editorModal') : $$('.qz-scrim:not(.qz-hidden)')[0];
        if (!modal) return;
        const focusable = [...modal.querySelectorAll('button,input,select,textarea,a[href]')].filter(el => !el.disabled && el.getClientRects().length);
        const first = focusable[0], last = focusable.at(-1);
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    });
    // 编辑器弹窗提交（:4855-4867）。
    const editorForm = $('#editorForm');
    if (editorForm && L.submitEditorForm) editorForm.addEventListener('submit', L.submitEditorForm);
    // 记一笔弹窗（legacy 域）提交。
    const addForm = $('#addForm');
    $('#entryTemplate')?.addEventListener('change', event => L.useEntryTemplate(event.target.value));
    addForm?.addEventListener('submit', e => L.saveEntry(e));
    addForm?.querySelectorAll('[name=entryType]').forEach(el => el.addEventListener('change', () => L.renderCategoryOptions && L.renderCategoryOptions()));
    $('#entryAccount')?.addEventListener('change', () => {
      const state = store.getState();
      const a = state.accounts.find(a => a.id === $('#entryAccount').value);
      if (a) $('#addForm').elements.currency.value = a.currency;
    });
    // 导入弹窗（:4869-4877）。
    // 导入预览读闭包 classifier（rowToTransaction/canAutoConfirm）：选文件/
    // 拖放前先 syncLegacyFlags 从 store 权威同步 state/revision 并幂等重建
    // classifier——分类页经 committer 写通道改规则/阈值只推进 store，闭包
    // 镜像停在旧 revision，不同步则停用规则仍命中、旧阈值仍自动确认。
    // 只刷新 flags/镜像/classifier，不动 importSession/importDraft 在途数据。
    $('#fileInput')?.addEventListener('change', e => { if (e.target.files?.length) { syncLegacyFlags(); L.handleFiles(e.target.files); } });
    const dropzone = $('#importDropzone');
    dropzone?.addEventListener('click', () => $('#fileInput')?.click());
    dropzone?.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#fileInput')?.click(); } });
    const importArea = $('#importFormArea');
    importArea?.addEventListener('dragover', e => { e.preventDefault(); dropzone?.classList.add('qz-dropzone--over'); });
    importArea?.addEventListener('dragleave', () => dropzone?.classList.remove('qz-dropzone--over'));
    importArea?.addEventListener('drop', e => { e.preventDefault(); dropzone?.classList.remove('qz-dropzone--over'); syncLegacyFlags(); L.handleFiles(e.dataTransfer?.files); });
    $$('[data-import]').forEach(n => n.addEventListener('click', () => { if (L.resetImport) L.resetImport(); if (L.openModal) L.openModal('#importModal'); }));
    // #confirmImport/#chooseAgain 在 #importBody 内随 renderImportPreview 重建
    //（闭包 handleAction :4890-4891 的等价搬移）：委托挂常驻 #importModal，
    // 一次绑定跨重渲染；L.confirmImport 内部 SyncBeforeCommit + expectedRevision。
    $('#importModal')?.addEventListener('click', event => {
      if (event.target.closest('[data-import-edit], [data-import-reset], [data-import-restore-row], [data-duplicate-choice], [data-repayment-include]')) return L.handleImportClick?.(event);
      const button = event.target.closest('#confirmImport, #chooseAgain');
      if (!button) return;
      if (button.id === 'chooseAgain') { if (L.resetImport) L.resetImport(); return; }
      const confirm = L.confirmImport || host().QingZhangHzAppLegacyActions?.confirmImport;
      if (typeof confirm === 'function') confirm();
    });
    $('#importModal')?.addEventListener('change', e => L.handleImportChange?.(e));
    $('[data-import-remove]')?.addEventListener('click', event => L.handleImportClick?.(event));
    $('#importEntryBack')?.addEventListener('click', () => L.closeImportEntry?.());
    // Coffer 记一笔弹窗（bindUi :4763-4796 的等价搬移，目标函数全在 legacy 表）。
    $('#entryDeleteSaved')?.addEventListener('click', () => L.deleteEditedEntry());
    $('#cofferClose')?.addEventListener('click', () => L.closeCofferEntry());
    $('#cofferSave')?.addEventListener('click', () => L.saveCofferEntry());
    $('#cofferSeeIt')?.addEventListener('click', () => L.seeCofferEntry());
    $('#cofferFlowFields')?.addEventListener('click', event => {
      const button = event.target.closest('button'); if (!button) return;
      if (L.readCofferFields) L.readCofferFields();
      if (button.id === 'cofferDeleteEntry') { L.deleteEditedEntry(true); return; }
      if (button.id === 'fullEntry') { L.expandCofferEntry(); return; }
      if (button.dataset.cofferKind || button.dataset.cofferCategory) {
        if (L.onCofferFlowFieldClick) L.onCofferFlowFieldClick(button);
        else if (L.renderCofferEntry) L.renderCofferEntry();
      }
    });
    $('#cofferKeypad')?.addEventListener('click', event => {
      const button = event.target.closest('[data-coffer-key]'); if (!button) return;
      if (L.onCofferKeypadClick) L.onCofferKeypadClick(button);
    });
    document.addEventListener('input', event => { if (event.target.id === 'cofferAmountInput') { if (L.onCofferAmountInput) L.onCofferAmountInput(event.target); } });
    $('#cofferFlowFields')?.addEventListener('change', event => { if (L.onCofferFlowFieldChange) L.onCofferFlowFieldChange(event.target); });
    $('#cofferFlowFields')?.addEventListener('input', event => { if (event.target.id !== 'cofferAmountInput') L.onCofferFlowFieldInput?.(); });
    // 记一笔按钮（:4759-4762）：localdev 走 Coffer 流程，否则 legacy openEntry。
    const flags = store.getSyncFlags();
    const openAdd = () => { syncLegacyFlags(); if (flags.localDevMode || flags.syncMode === 'cloud') { if (L.openCofferEntry) L.openCofferEntry(); } else if (L.openEntry) L.openEntry(); };
    $('#addBtn')?.addEventListener('click', openAdd);
    $('#homeAddBtn')?.addEventListener('click', openAdd);
    $('#sideAddBtn')?.addEventListener('click', openAdd);
    $('#fabAdd')?.addEventListener('click', event => { event.preventDefault(); openAdd(); });
    // 分类页头「新建规则/新建分类」按钮（#newCategory 在 #categoriesView 页头，
    // 页面根委托只覆盖 #categoriesBody，壳级绑定在此补齐——闭包 bindUi :4993
    // 的等价搬移）：localdev 打开规则草稿（chooseManageNew 同语义），否则按
    // 当前 manage tab 走闭包编辑动作。页面实例的 beginCofferRuleEdit 桥读
    // store 权威，草稿落在页面 local。
    $('#newCategory')?.addEventListener('click', () => {
      syncLegacyFlags();
      const currentFlags = store.getSyncFlags();
      if (currentFlags.localDevMode || currentFlags.syncMode === 'cloud') {
        const instance = controller.pageFor && controller.pageFor('categories');
        const pageLocal = instance && instance.local;
        if (pageLocal && !pageLocal.categorySaving && typeof L.beginCofferRuleEditLocal === 'function') {
          pageLocal.categoryMappingDrafts = {};
          L.beginCofferRuleEditLocal('merchant', '', pageLocal);
        }
        return;
      }
      if (L.chooseManageNew) L.chooseManageNew();
    });
    // 顶栏眼睛按钮 / ⌘K 搜索 / 用户按钮（:4914-4926）。
    $('#amountsEye')?.addEventListener('click', () => L.toggleAmountsHidden && L.toggleAmountsHidden());
    const focusTopSearch = () => {
      controller.switchView('transactions');
      requestAnimationFrame(() => { const input = $('#cofferSearch') || $('#searchFilter'); input?.focus(); });
    };
    $$('[data-top-search]').forEach(button => button.addEventListener('click', focusTopSearch));
    document.addEventListener('keydown', event => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !$('#ledgerApp')?.hidden) {
        event.preventDefault(); focusTopSearch();
      }
    });
    $('#authUser')?.addEventListener('click', () => {
      controller.switchView('accounts');
      $('#secH')?.scrollIntoView({ block: 'center' });
    });
  }

  document.addEventListener('click', handleShellAction);
  bindAuthGate();
  bindModals();

  // ---------- 闭包模式位同步（module 壳下闭包 init 不跑，其
  // localDevMode/orgMode/authMode/serverRevision/KEY 全部停在初值；
  // 动作表内的守卫（!localDevMode → return）会把 Coffer 流程静默吞掉）。
  // 装配时从 store 权威 flags 同步一次，并在每次动作调用前刷新。
  function syncLegacyFlags() {
    if (!L._internal) return;
    const flags = store.getSyncFlags();
    if (typeof L.setLegacyLocalDevMode === 'function') L.setLegacyLocalDevMode(flags.localDevMode);
    L.setLegacySyncMode?.(flags.syncMode);
    if (typeof L.setLegacyOrgMode === 'function') L.setLegacyOrgMode({ enabled: flags.orgEnabled });
    if (typeof L.setLegacyAuthMode === 'function') L.setLegacyAuthMode({ required: flags.authRequired, active: flags.authActive });
    // 闭包动作读闭包 state/config/viewCategories/KEY/serverRevision：从
    // store 权威同步（闭包 init 不跑，这些是初值——state undefined 会让
    // openCofferEntry 抛错、viewCategories 空会让分类 chips 不渲染）。
    // 第六轮（状态所有权）：闭包→store 回写不再用 savedAt/交易数启发式
    // 直接 setState（会绕过共同提交门）。改经 QingZhangHzLedgerBoundary：
    //   - 闭包为空（未初始化）→ 引导同步（首次装配，不经过门——此时 store
    //     即权威，方向是 store→闭包）；
    //   - 闭包有更新（闭包保存闭环换过 state）→ 用闭包的 serverRevision 经
    //     共同门提交（迟到/同 revision 冲突由门判定；闭包闭环保存成功路径
    //     本就带真实服务端 revision）。闭包 revision 不高于 store（无新写入）
    //     时零动作（store 是权威）。
    try {
      const storeState = store.getState();
      const closureState = L._internal.state;
      const closureRevision = (typeof L._internal.serverRevision === 'function') ? Number(L._internal.serverRevision()) || 0 : 0;
      const storeRevision = Number(store.getRevision()) || 0;
      if (!closureState || !closureState.accounts) {
        L._internal.state = clone(storeState);
        L.setLegacyServerRevision?.(storeRevision);
      } else if (closureRevision > storeRevision) {
        // 闭包→store：经共同提交门（revision 单调；同 revision 冲突拒绝）。
        const boundary = host().QingZhangHzLedgerBoundary;
        if (boundary && typeof boundary.commitLedgerSnapshot === 'function') {
          boundary.commitLedgerSnapshot({ snapshot: closureState, revision: closureRevision });
        } else {
          // vm/冒烟宿主无共同门装配：退回直接同步（该环境无并发通道）。
          store.setState(closureState);
          if (store.actions && typeof store.actions.setServerRevision === 'function') store.actions.setServerRevision(closureRevision);
          store.notify?.();
        }
      }
      // 闭包 revision 落后 store（bootstrap 载入/其他通道写入）→ 闭包换到
      // store 权威快照（深拷贝隔离：闭包后续原地改不污染 store）。
      if (storeRevision > closureRevision && closureState && closureState.accounts) {
        L._internal.state = clone(storeState);
        if (typeof L.setLegacyServerRevision === 'function') L.setLegacyServerRevision(storeRevision);
      }
    } catch (e) { /* _internal 读取失败忽略 */ }
    if (typeof L.setLegacyConfig === 'function' && store.getRuntime) {
      const runtime = store.getRuntime();
      if (runtime.config) L.setLegacyConfig(runtime.config);
      if (runtime.viewCategories && runtime.viewCategories.length) L.setLegacyViewCategories(runtime.viewCategories);
    }
    // classifier 重建（module 壳下闭包 init 不跑，classifier 停在 undefined：
    // 导入预览 rowToTransaction 的 classifier.classify 会抛
    // "Cannot read properties of undefined"）。config/state 同步完成后
    // 触发一次闭包 refreshClassifier（幂等：已建实例时重建为同口径）。
    if (typeof L.setLegacyClassifier === 'function') {
      try { L.setLegacyClassifier(); } catch (e) { /* 重建失败不阻断后续动作 */ }
    }
    // revision 双向同步已在上方 state 同步逻辑内一并处理（第六轮）。
    if (store.getStorageKey && store.getStorageKey() !== 'qingzhang-ledger-v1' && typeof L.setLegacyKEY === 'function') L.setLegacyKEY(store.getStorageKey());
  }
  syncLegacyFlags();
  // 闭包保存漏斗（commitCategory/confirmImport localdev 分支）POST 前的
  // 权威同步：store 领先闭包时把闭包镜像换到 store 快照 + revision（深拷贝
  // 隔离），避免带过期 expectedRevision 提交、或成功后覆盖其他通道的新权威。
  // 闭包领先（在途闭包保存）时不动——成功回写经共同提交门判定。
  host().QingZhangHzAppLegacyActionsSyncBeforeCommit = () => {
    const internal = legacyInternal();
    if (!internal) return;
    const storeRevision = Number(store.getRevision()) || 0;
    const closureRevision = typeof internal.serverRevision === 'function' ? Number(internal.serverRevision()) || 0 : 0;
    if (storeRevision > closureRevision) {
      internal.state = clone(store.getState());
      if (typeof internal.setServerRevision === 'function') internal.setServerRevision(storeRevision);
    }
    // 闭包分类器重建：阈值/停用规则/分类写入后闭包镜像已是新权威，但
    // classifier 实例可能仍是旧 config（rowToTransaction 读它做导入预测）。
    // 与 syncLegacyFlags 同款幂等重建。
    if (L && typeof L.setLegacyClassifier === 'function') {
      try { L.setLegacyClassifier(); } catch (e) { /* 重建失败不阻断（服务端校验兜底） */ }
    }
  };

  // ---------- 闭包→store 即时回写（评审第 2 轮 R1/R2/R3；第五轮统一边界） ----------
  // compat-legacy 的保存/删除成功路径调用这些全局回调（vm/冒烟宿主不注入
  // 则不存在、零影响）：
  //  - BridgeAfterSave/BridgeAfterDelete：闭包 state/revision → 共同提交门
  //    （ledger-store-boundary）→ store（页面立即可见新数据）+ 重渲染。
  //  共同提交门规则（与 ledger-commit 具名动作通道完全同一实现，生产装配
  //  由 bootstrap 的 QingZhangHzLedgerBoundaryFactory 提供——回归测试直接
  //  测该模块）：迟到 revision（< 当前）拒绝、同 revision 不同快照保守拒
  //  绝、同 revision 同快照幂等重放。不再无条件 setState。
  //  未装配（vm 宿主）时退回旧行为面（兼容冒烟脚本），浏览器壳恒装配。
  function writeBackToStore(nextState, revision) {
    const boundary = host().QingZhangHzLedgerBoundary;
    if (boundary && typeof boundary.commitLedgerSnapshot === 'function') {
      const result = boundary.commitLedgerSnapshot({ snapshot: nextState, revision });
      if (!result.accepted && result.reason === 'same-revision-conflict') {
        // 同 revision 双写（绕过协议）：保守拒绝并提示（不猜权威）。
        if (host().QingZhangI18n) toast('账本已在其他操作中更新，请刷新核对。');
      }
      return result;
    }
    // vm/冒烟宿主无装配：旧语义（同步直写——该环境无并发通道）。
    try { store.setState(nextState); } catch (e) { /* 回写失败不阻断 */ }
    if (revision !== undefined && store.actions && typeof store.actions.setServerRevision === 'function') store.actions.setServerRevision(Number(revision) || 0);
    store.notify?.();
    return { accepted: true };
  }
  function rerenderAfterWrite() {
    try {
      if (host().QingZhangHzAppRouter && host().QingZhangHzAppRouter.controller) host().QingZhangHzAppRouter.controller.renderCurrent();
    } catch (e) { /* 渲染失败不阻断（用户可手动刷新） */ }
  }
  host().QingZhangHzAppLegacyActionsBridgeAfterSave = (nextState, revision) => {
    const result = writeBackToStore(nextState, revision);
    if (result.accepted) rerenderAfterWrite();
    return result;
  };
  host().QingZhangHzAppLegacyActionsBridgeAfterDelete = (nextState, revision) => {
    const result = writeBackToStore(nextState, revision);
    if (!result.accepted) return result;
    // 删除：页面实例的 activitySelected 同步清空（R3——两份选中集合的
    // 闭包侧已 clear；页面侧经实例 local 清空）。
    try {
      const instance = controller.pageFor && controller.pageFor('transactions');
      if (instance && instance.local && instance.local.activitySelected) instance.local.activitySelected.clear();
    } catch (e) { /* 实例读取失败忽略 */ }
    rerenderAfterWrite();
    return result;
  };

  // ---------- 页面桥动作（评审第 3 条）：pages/*/index.js 经
  // window.QingZhangHzAppPages 调用的动作键全部从 legacy 表装配 ----------
  // 具名写动作的统一异步提交（ledger-commit.js 的 createLedgerCommitter 实例；
  // 依赖均来自本适配层既有装配：store 权威、legacy _internal 读写面、
  // bootstrap 注入的 authHeaders 桥与 saveWithRevision）。
  const T = host().QingZhangI18n;
  const t = (key, params) => T.t(key, params);
  const legacyInternal = () => L?._internal || host().QingZhangHzAppLegacyActions?._internal;
  let ledgerCommitter = null;
  function committer() {
    if (ledgerCommitter) return ledgerCommitter;
    const factory = host().QingZhangHzLedgerCommitterFactory;
    // Some embedded hosts inject the snapshot boundary and transport directly.
    ledgerCommitter = typeof factory === 'function' ? factory() : createLedgerCommitter({
      readState: () => store.getState(),
      readRevision: () => store.getRevision(),
      readUserId: () => store.getSyncFlags().currentUserId,
      serverMode: () => store.getSyncFlags().localDevMode || store.getSyncFlags().syncMode === 'cloud',
      authHeaders: () => host().QingZhangHzAppLegacyAuthHeaders(),
      saveWithRevision: options => host().QingZhangCofferLocal.saveWithRevision(options),
      commit: (snapshot, revision) => {
        if (!writeBackToStore(snapshot, revision).accepted) throw Error(t('mm.imports.stale'));
      },
      persistLocal: () => {},
      legacySync: () => false,
    });
    return ledgerCommitter;
  }
  // commitLedgerAction：页面动作的统一入口（mutate 在副本上执行；成功才提交
  // 权威 + toast 成功文案；失败保持权威 + toast 错误文案，绝不假成功）。
  // 第四轮（写通道统一边界）：
  //  - 删除了此前的「防御性回写」——失败后把 (before, beforeRevision) 无条件
  //    写回 store 会覆盖期间另一写通道（compat-legacy BridgeAfterSave，闭包
  //    保存成功的真实回写路径 :1770-1771）提交的新数据（用户受控集成实测：
  //    rev 退 3、transactions 变 []）。失败本来就没有写过权威（commitAction
  //    只在成功后 applyState），无需也不得回滚；
  //  - 迟到成功/用户切换的丢弃判断在 commitAction 内（revision 单调）。
  // 预算提醒写钩子（80% 提醒的同步边界）：任何经本通道的账本写入（交易
  // 保存/导入/预算 CRUD/分类等）在 mutate 之后、POST 之前，若提醒已开启且
  // budget-alerts.js 已加载，用 pending 上的最新交易/预算重算提醒快照并并入
  // pending——保证「每次写入后提醒与账本一致」，且：
  //   - 只有 result.changed 才动 payload（syncAlerts 幂等：无变化不写，
  //     no-op 提交保持 no-op，不因挂钩产生额外保存语义）；
  //   - reads 单调（syncAlerts 合并语义：同 id 保留 readAt，绝不重复提醒）；
  //   - 单一提交通道（不产生第二次 POST；权威仍只经 commitAction 提交）；
  //   - render 绝不经此路径（只有真实用户写入的 mutate 才跑钩子）；
  //   - try/catch 兜底：提醒同步失败绝不阻断用户的真实保存（按原 payload
  //     继续提交，提醒状态留待下一次写入自然补齐）。
  function syncBudgetAlertsOnWrite(pending) {
    try {
      const core = host().QingZhangBudgetAlerts;
      if (!core || typeof core.syncAlerts !== 'function' || typeof core.isEnabled !== 'function') return;
      if (!core.isEnabled(pending)) return;
      const result = core.syncAlerts(pending, pending.transactions, new Date());
      if (result && result.changed && result.state && result.state.budgetAlerts) {
        pending.budgetAlerts = result.state.budgetAlerts;
      }
    } catch (e) { /* 提醒同步失败不阻断保存 */ }
  }
  async function commitLedgerAction({ mutate, message, intent, inlineError }) {
    const committerInstance = committer();
    const result = await committerInstance.commitAction({
      intent,
      mutate: pending => {
        mutate(pending);
        syncBudgetAlertsOnWrite(pending);
      },
      onCommitted: () => {
        rerenderAfterWrite();
        if (message) toast(typeof message === 'function' ? message({ state: store.getState() }) : message);
      },
      onRejected: error => {
        // 既有错误文案语义：409 → 存储警告条（旧闭包 commitCategory 同款，
        // 兼容壳无 QingZhangHzUIBridgeShowStorageWarning 时直接操作 DOM）；
        // 其余错误 toast 原文案（不含假成功）。
        if (error && error.code === 'REVISION_CONFLICT') {
          const text = `${error.message || '账本已在其他页面更新，请刷新核对后再保存。'} 本次操作未保存。`;
          if (typeof host().QingZhangHzUIBridgeShowStorageWarning === 'function') host().QingZhangHzUIBridgeShowStorageWarning(text);
          else {
            const warning = $('#storageWarning');
            if (warning) { const node = $('#storageWarningText'); if (node) node.textContent = text; setHidden(warning, false); }
          }
        }
        if (!inlineError) toast(error && error.message ? error.message : '保存失败，请稍候重试。');
      },
    });
    return result;
  }
  // ---------- 账户编辑器提交的异步 commit 桥（R1 收口第三轮） ----------
  // compat-legacy editAccount 的提交回调经此走 ledger-committer：校验/变换
  // 与旧代码逐字同款（在深拷贝 pending 上执行）；成功才提交权威。
  // 返回 Promise（actions-legacy 的 editorForm submit 处理器等待其完成并
  // 禁用按钮防双击；错误经 catch 显示在 #editorError 内联，弹窗不关）。
  host().QingZhangHzAppLegacyActionsBridgeCommitAccount = async ({ id, fd, message }) => {
    const stateNow = store.getState();
    const a = id ? stateNow.accounts.find(item => item.id === id) : null;
    const Lc = host().QingZhangLedger;
    const name = String(fd.get('name')).trim(), currency = String(fd.get('currency')).toUpperCase(), kind = String(fd.get('kind')), opening = Number(fd.get('openingBalance'));
    // 业务校验（旧 editAccount 逐字保留；throw → editor 内联错误，弹窗不关）。
    if (!name || !/^[A-Z]{3}$/.test(currency) || !Number.isFinite(opening)) throw Error('请检查账户名称、币种和余额');
    if (stateNow.accounts.some(x => x !== a && x.name === name && x.currency === currency)) throw Error('已有同名同币种账户');
    const card = ['银行', '信用卡'].includes(kind) ? Lc.cardNumber(fd.get('cardNumber')) : '';
    let repaymentPolicy;
    if (kind === '信用卡') {
      const mode = String(fd.get('repaymentMode') || 'ignore'), accountId = String(fd.get('repaymentAccountId') || '');
      if (mode === 'record') {
        const bank = stateNow.accounts.find(bank => bank.id === accountId);
        if (!(bank && !bank.hidden && bank.kind === '银行' && bank.currency === currency)) throw Error('记录信用卡还款需要选择同币种、未归档的默认付款银行账户。');
      }
      repaymentPolicy = { mode, ...(accountId ? { accountId } : {}) };
    }
    if (card && stateNow.accounts.some(x => x !== a && x.kind === kind && x.currency === currency && x.cardNumber && Lc.cardNumber(x.cardNumber) === card)) throw Error('同币种的另一个同类型账户已使用该卡号');
    return commitLedgerAction({
      mutate: pending => {
        if (a) {
          const target = pending.accounts.find(item => item.id === id);
          if (!target) throw Error('未找到该账户，请刷新后重试。');
          pending.transactions.forEach(txn => { if (txn.accountId === target.id) txn.account = name; if (txn.targetAccountId === target.id) txn.targetAccount = name; });
          Object.assign(target, { name, kind, openingBalance: opening });
          if (['银行', '信用卡'].includes(kind)) target.cardNumber = card; else delete target.cardNumber;
          if (repaymentPolicy) target.repaymentPolicy = repaymentPolicy; else delete target.repaymentPolicy;
        } else {
          if (pending.demo) { pending.transactions = []; pending.accounts = []; pending.demo = false; }
          pending.accounts.push({ id: `acc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name, currency, kind, ...(kind === '银行' || kind === '信用卡' ? { cardNumber: card } : {}), ...(repaymentPolicy ? { repaymentPolicy } : {}), openingBalance: opening, hidden: false });
        }
      },
      message: () => message,
    }).then(result => {
      // editorForm submit 的异步约定：resolve → 关弹窗；失败必须 reject
      // （弹窗保持打开、错误显示在 #editorError，草稿不丢）。
      if (result.ok) return result;
      throw result.error || Error('保存失败，请稍候重试。');
    });
  };

  // ---------- 待核对「立即批量分类」预览（复用 editorModal 通道） ----------
  // 匹配口径 = 闭包 confirmReviewedCategory 的级联判定（compat-legacy :2383-2391）：
  // merchant 按 norm(merchant) 全名相等；keyword 按 classifier.recordText 包含
  // norm(keyword)（天然覆盖跨商户备注）。每个候选在「规则已写入」的 pending
  // 副本上跑 classifier.classify，prediction.userRule 为真才纳入（更高优先级
  // 冲突规则由 classify 自然保住：exactRules 优先于 keyword、更长关键词优先）。
  // 与旧级联的差异：prediction.category 与候选当前分类相同（已是同分类）也
  // 纳入批量确认名单；预测为其它分类的不纳入。范围 = 页面当前待确认列表：
  // 普通队列 !confirmed；inbox 列表 isInboxPending；账户范围 accountMatch 过滤；
  // 排除本笔、异 flow。纯函数：只读 pending 副本，不写任何权威。
  function reviewBatchMatches(pending, target, { mode, category, keyword, inbox = false, account = null }) {
    const Lc = host().QingZhangLedger;
    const internal = legacyInternal();
    const classifier = internal && typeof internal.classifier === 'function' ? internal.classifier() : null;
    if (!classifier) return [];
    const merchant = classifier.norm(target.merchant);
    const needle = classifier.norm(keyword);
    const matches = [];
    for (const other of pending.transactions) {
      if (other === target || other.id === target.id || other.confirmed || other.flow !== target.flow) continue;
      if (inbox && !Lc.isInboxPending(other)) continue;
      if (account && !Lc.accountMatch(other, account)) continue;
      const hit = mode === 'merchant' ? classifier.norm(other.merchant) === merchant : classifier.recordText(other).includes(needle);
      if (!hit) continue;
      const prediction = classifier.classify({ ...other, description: other.note, direction: other.flow, importedCategory: other.category }, pending.rules, pending.exactRules || {});
      if (!prediction.userRule || prediction.category !== category) continue;
      matches.push(other);
    }
    return matches;
  }
  // 预览会话（同一时刻至多一个）：授权名单 = 预览时的匹配 ID 集合；提交时
  // 在权威副本上重算同一匹配，只对「授权名单 ∩ 仍匹配且仍未确认」应用批量
  // 确认。取消/切范围/卸载 → discard（零写入）；在途提交不被取消打断。
  let reviewBatchSession = null;
  function discardReviewBatchSession() {
    const session = reviewBatchSession;
    if (!session) return;
    reviewBatchSession = null;
    try { if (typeof L.setEditorModalCloseHook === 'function') L.setEditorModalCloseHook(null); } catch (e) { /* 清理失败不阻断 */ }
    // 弹窗仍开着才关（成功提交路径 editorForm 已关；不碰其它弹窗）。
    const modal = $('#editorModal');
    if (modal && !modal.hidden && $('#reviewBatchPreview')) { if (L.closeModals) L.closeModals(); }
    try { session.settlePreview(false); } catch (e) { /* 页面回调失败不阻断 */ }
  }
  // 提交前守卫（「一起确认」与「只确认本笔」两条路径共用）：
  //  a) 会话仍有效——reviewBatchSession === session（取消/切范围/卸载已
  //     discard 的旧预览不得再提交）；
  //  b) 身份未变——store.getSyncFlags().currentUserId 与预览时一致
  //     （localdev/cloud 同一口径：store 权威 flags）；
  //  c) 主交易确认状态、分类与预览一致（详情允许主动为已确认交易设规则）；
  //  d) 匹配依据未变——主交易 flow 与 norm 后的匹配键（merchant 模式
  //     norm(merchant)、keyword 模式 recordText）与预览快照一致。
  // target = 权威 pending 副本上的主交易（mutate 内）或 store 权威快照
  //（点击处理器提交前）。任一不符 throw（i18n 文案）→ 权威保持 before、
  // 弹窗保持、草稿保留可重试/重新预览。
  function assertReviewBatchCommit(session, target) {
    if (reviewBatchSession !== session) throw Error(t('review.batchpreview.stale.session'));
    if ((store.getSyncFlags().currentUserId || '') !== session.userId) throw Error(t('review.batchpreview.stale.user'));
    if (target.confirmed && !session.wasConfirmed) throw Error(t('review.batchpreview.stale.confirmed'));
    if (!!target.confirmed !== session.wasConfirmed || target.category !== session.priorCategory) throw Error(t('review.batchpreview.stale.basis'));
    const internal = legacyInternal();
    const classifier = internal && typeof internal.classifier === 'function' ? internal.classifier() : null;
    if (!classifier) throw Error(t('review.batchpreview.stale.basis'));
    const basis = session.mode === 'merchant' ? classifier.norm(target.merchant) : classifier.recordText(target);
    if (target.flow !== session.flow || basis !== session.matchBasis) throw Error(t('review.batchpreview.stale.basis'));
  }
  function reviewBatchPreviewHtml(matches, category) {
    const Lc = host().QingZhangLedger;
    const escHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
    const moneyOf = (n, c) => host().QingZhangCofferLocal.money(n, c || 'CNY');
    const rows = matches.map(other => {
      const note = [other.note, other.description, other.remark].map(v => String(v ?? '').trim()).find(v => v !== '') || '';
      const sign = Lc.flowOf(other) === 'income' ? '+' : '\u2212';
      return `<div data-review-batch-row="${escHtml(other.id)}" style="display:flex;flex-direction:column;gap:2px;padding:8px 0;border-top:1px solid var(--line)">
        <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap"><strong>${escHtml(other.merchant)}</strong><span class="hz-amount">${sign}${escHtml(moneyOf(Math.abs(other.amount), other.currency))}</span></div>
        <span class="small hz-muted">${escHtml(other.date)} · ${escHtml(other.account)}</span>
        ${note ? `<span class="small">${escHtml(note)}</span>` : ''}
      </div>`;
    }).join('');
    // 「一起确认」是 editorForm 的 submit 按钮（id 契约：reviewBatchConfirmAll，
    // bindModals 的 submit 异步约定：resolve 关弹窗、reject 保持弹窗+内联错误）。
    // foot 原生保存/取消由作用域 CSS 隐藏（coffer-app.css 的
    // #editorForm:has(#reviewBatchPreview) …，预览 DOM 移除即自动恢复，
    // 不 JS 操纵共享按钮）。「只确认本笔」「取消」为 type=button：取消按钮
    // 直接持有 id=reviewBatchCancel（测试契约），复用 data-close（closeModals
    // → 关闭回调作废会话）；foot 原生取消同被作用域 CSS 隐藏，无双取消。
    return `<div id="reviewBatchPreview" style="display:flex;flex-direction:column;gap:10px">
      <p class="body" style="margin:0">${escHtml(t('review.batchpreview.note', { n: matches.length }))}</p>
      <p class="small" style="margin:0">${escHtml(t('review.batchpreview.category'))} <strong id="reviewBatchCategory">${escHtml(category)}</strong> · <span id="reviewBatchCount" class="hz-muted">${escHtml(t('review.batchpreview.count', { n: matches.length }))}</span></p>
      <div style="max-height:40vh;overflow:auto">${rows}</div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end">
        <button type="button" class="hz-btn hz-btn--ghost" id="reviewBatchCancel" data-close>${escHtml(t('common.cancel'))}</button>
        <button type="button" class="hz-btn hz-btn--secondary" id="reviewBatchConfirmOne">${escHtml(t('review.batchpreview.one'))}</button>
        <button type="submit" class="hz-btn hz-btn--primary" id="reviewBatchConfirmAll">${escHtml(t('review.batchpreview.all', { n: matches.length + 1 }))}</button>
      </div>
    </div>`;
  }
  // 「一起确认」原子提交：一次 commitLedgerAction / expectedRevision（一次
  // POST /api/ledger）。mutate 内先跑提交前守卫（session/身份/主交易/匹配
  // 依据，见 assertReviewBatchCommit），再对本笔调用原 confirmReviewedCategory
  //（全部清理标记 + 规则写入 + 旧级联建议更新语义不变），再在 pending 副本上
  // 重算匹配（提交时权威可能已变），只对授权名单内仍匹配且仍未确认的交易应用
  // batchConfirm 同款清理并落目标分类。校验失败 throw → 权威保持 before。
  async function commitReviewBatch(session) {
    const { id, category, mode, keyword, authorizedIds } = session;
    let message;
    return commitLedgerAction({
      mutate: pending => {
        const target = pending.transactions.find(item => item.id === id);
        if (!target) throw Error(t('mm.entry.notfound'));
        assertReviewBatchCommit(session, target);
        message = L.confirmReviewedCategory(target, category, mode, keyword, pending);
        const stillMatching = reviewBatchMatches(pending, target, { mode, category, keyword, inbox: session.inbox, account: session.account });
        let batched = 0;
        for (const other of stillMatching) {
          if (!authorizedIds.has(other.id) || other.confirmed) continue;
          other.category = category; delete other.parent;
          other.confirmed = true; other.confidence = 1; other.reason = t('review.youconfirmed');
          delete other.inboxPending; delete other.needsReview; delete other.reviewType;
          if (other.refundStatus === 'unmatched') other.refundStatus = 'acknowledged';
          batched++;
        }
        message = t('review.batchpreview.done', { n: batched + 1 });
      },
      message: () => message,
    });
  }
  function readReviewChoice(id, scope) {
    const root = scope || document.getElementById('reviewBody') || document;
    const key = CSS.escape(id);
    return {
      category: $(`[data-review-category="${key}"]`, root)?.value,
      mode: $(`[data-review-rule="${key}"]`, root)?.value || 'none',
      keyword: $(`[data-review-keyword="${key}"]`, root)?.value || '',
    };
  }
  // 预览入口（桥键 previewReviewBatch，页面 beginConfirm 前置调用）：
  // 返回 true = 已弹预览（页面保持锁定，等预览结果经 settlePreview(ok) 交还；
  // ok=false → 恢复按钮，卡片分类/规则/关键词草稿原样保留）；false = 无额外
  // 匹配 / rule=none / 非 server 模式（页面走原 confirmReviewed 单笔路径）。
  function previewReviewBatch({ id, settlePreview, detailForm }) {
    const flags = store.getSyncFlags();
    if (!flags.localDevMode && flags.syncMode !== 'cloud') return false;
    if (reviewBatchSession) return false; // 已有预览在途：不叠加
    if (typeof L.openEditor !== 'function') return false; // 无弹窗 DOM 的宿主：退回单笔
    syncLegacyFlags();
    const stateNow = store.getState();
    const txn = stateNow.transactions.find(item => item.id === id);
    if (!txn || (txn.confirmed && !detailForm)) return false;
    const choice = readReviewChoice(id, detailForm);
    const { category, mode, keyword } = choice;
    if (mode === 'none' || !['income', 'expense'].includes(txn.flow)) return false;
    const internal = legacyInternal();
    const classifier = internal && typeof internal.classifier === 'function' ? internal.classifier() : null;
    if (!classifier) return false;
    if (mode === 'merchant' && !classifier.norm(txn.merchant)) return false;
    // 与闭包 confirmReviewedCategory 同口径（compat-legacy :2386）：keyword
    // 非空但不含于本笔 recordText 同样不弹预览——退回原单笔校验
    //（throw t('review.rule.nokeyword')，toast 报错）。
    if (mode === 'keyword' && (!classifier.norm(keyword) || !classifier.recordText(txn).includes(classifier.norm(keyword)))) return false;
    const holder = host().QingZhangHzAppRouter;
    const current = holder && holder.router ? holder.router.current() : null;
    const params = (current && current.params) || {};
    const inbox = params.inbox === '1';
    const account = params.accountId ? (stateNow.accounts || []).find(a => a.id === params.accountId) || null : null;
    // 只读预览副本：先模拟规则写入（与 confirmReviewedCategory 同键），再匹配。
    const pending = clone(stateNow);
    const target = pending.transactions.find(item => item.id === id);
    if (mode === 'merchant') { pending.exactRules ||= {}; pending.exactRules[classifier.norm(target.merchant)] = category; }
    if (mode === 'keyword') { pending.rules ||= {}; pending.rules[classifier.norm(keyword)] = category; }
    const matches = reviewBatchMatches(pending, target, { mode, category, keyword, inbox, account });
    if (!matches.length) return false;
    const session = {
      id, category, mode, keyword, inbox, account,
      wasConfirmed: !!target.confirmed, priorCategory: target.category,
      userId: flags.currentUserId || '',
      // 匹配依据快照（提交前守卫比对）：主交易 flow + norm 后的匹配键
      //（merchant 模式 norm(merchant)；keyword 模式 recordText 全文）。
      flow: target.flow,
      matchBasis: mode === 'merchant' ? classifier.norm(target.merchant) : classifier.recordText(target),
      authorizedIds: new Set(matches.map(other => other.id)),
      settlePreview: typeof settlePreview === 'function' ? settlePreview : () => {},
      committing: false,
    };
    reviewBatchSession = session;
    // 提交成功后清理会话（弹窗由提交通道关闭；页面 settle 由回调交还）。
    const finish = () => {
      if (reviewBatchSession === session) {
        reviewBatchSession = null;
        try { if (typeof L.setEditorModalCloseHook === 'function') L.setEditorModalCloseHook(null); } catch (e) { /* 清理失败不阻断 */ }
      }
    };
    if (typeof L.setEditorModalCloseHook === 'function') L.setEditorModalCloseHook(() => discardReviewBatchSession());
    L.openEditor(t('review.batchpreview.title'), reviewBatchPreviewHtml(matches, category), async () => {
      // editorForm submit = 「一起确认」（reviewBatchConfirmAll）。
      if (session.committing) throw Error(t('review.batchpreview.failed'));
      session.committing = true;
      try {
        const result = await commitReviewBatch(session);
        if (!result.ok) throw result.error || Error(t('review.batchpreview.failed'));
        finish();
        session.settlePreview(true);
        return result;
      } finally {
        session.committing = false;
      }
    }, t('review.batchpreview.all', { n: matches.length + 1 }));
    // foot 原生保存/取消不做任何 JS hidden/class/id 操纵：预览态由
    // coffer-app.css 的 #editorForm:has(#reviewBatchPreview) 作用域隐藏，
    // 预览 DOM 移除后自动恢复——所有编辑器打开路径（闭包/桥）天然安全。
    // 「只确认本笔并保存规则」：完全走原单笔 confirmReviewed 通道（旧级联
    // 建议更新语义原样），一次提交；成功后关预览并交还页面 settle。失败
    // 保持弹窗 + #editorError 内联错误（409 走既有存储警告条，不自动重试）。
    $('#reviewBatchConfirmOne')?.addEventListener('click', async () => {
      if (session.committing) return;
      session.committing = true;
      const controls = $$('#reviewBatchPreview button');
      controls.forEach(button => { button.disabled = true; });
      errorAt('#editorError', '');
      try {
        // 提交前同款守卫（session/身份/主交易/匹配依据）：在 store 权威
        // 快照上先校验，再由 confirmReviewed 的 mutate 内 target 存在性
        // 校验 + 原 confirmReviewedCategory 业务校验兜底。
        const targetNow = store.getState().transactions.find(item => item.id === id);
        if (!targetNow) throw Error(t('mm.entry.notfound'));
        assertReviewBatchCommit(session, targetNow);
        const result = await pagesBridge.confirmReviewed(id, detailForm, choice);
        if (result && result.ok === false) throw result.error || Error(t('review.batchpreview.failed'));
        finish();
        if (L.closeModals) L.closeModals();
        session.settlePreview(true);
      } catch (error) {
        errorAt('#editorError', error && error.message ? error.message : t('review.batchpreview.failed'));
        controls.forEach(button => { button.disabled = false; });
      } finally {
        session.committing = false;
      }
    });
    return true;
  }

  const pagesBridge = host().QingZhangHzAppPages || {};
  // 导入历史撤销（localdev）：预览标记的模块级缓存。previewImportUndo()
  // 读取当前标记、previewImportUndo(value) 写入（null 清除——用户切换/
  // 成功提交后清空选择与预览）。
  let importUndoPreview = null;
  let lastUndoAttempt = null;
  const ledgerActions = createLedgerActions({
    store, commit: commitLedgerAction, askConfirm, toast, t,
    language: () => T.lang(), keyOf: category => host().QingZhangLedger.keyOf(category),
    getConfig: () => store.getRuntime().config || {},
    readUserId: () => store.getSyncFlags().currentUserId || null,
    previewImportUndo: value => { if (value === undefined) return importUndoPreview; importUndoPreview = value; },
  });
  const bridgeKeys = {
    openCofferEntry: 'openCofferEntry',
    // openCofferDetail：闭包实现是「直接切换 .qz-view 可见性」的老路径
    // （不写 hash、不触发 controller.onNavigate → detail 页实例不 mount →
    // #detailBody 的返回/编辑点击无人监听）。module 壳下必须走路由：
    // store.runtime 记 detailReturnView/detailEntryId（controller.onNavigate
    // 会读 hash 参数写回），controller.switchView('detail') 经 router.navigate
    // 触发 hash 路由 → 详情页实例 mount/render，返回按钮由页面根委托接住。
    openCofferDetail: id => {
      const txn = id ? store.getState().transactions.find(item => item.id === id) : null;
      if (!txn) return;
      const currentView = controller.view || 'transactions';
      if (currentView !== 'detail' && store.setRuntime) {
        // 记住来处视图与路由参数（账户范围等）：返回时原样恢复。与
        // transactions 页 openDetail 的先行补写同口径——router.current()
        // 已拷贝 params，这里再展开一份，绝不共享路由内部引用。
        const holder = host().QingZhangHzAppRouter;
        const current = holder && holder.router ? holder.router.current() : null;
        store.setRuntime({ detailReturnView: currentView, detailReturnParams: { ...((current && current.params) || {}) } });
      }
      if (store.setRuntime) store.setRuntime({ detailEntryId: txn.id });
      controller.switchView('detail');
    },
    saveCofferEntry: 'saveCofferEntry',
    deleteCofferSelection: () => {
      // R3（评审第 2 轮）：页面实例勾选集合 → 闭包集合（闭包实现读自己的
      // activitySelected，两份集合互不相通时删除静默 no-op）。
      const instance = controller.pageFor('transactions');
      const pageSelected = instance && instance.local && instance.local.activitySelected;
      if (pageSelected && pageSelected.size && typeof L.setLegacyActivitySelected === 'function') {
        L.setLegacyActivitySelected([...pageSelected]);
      }
      return L.deleteCofferSelection();
    },
    deleteTransactions: (ids, afterDelete) => {
      const selected = new Set(ids), owner = store.getSyncFlags().currentUserId;
      L.openEditor(t('msg.deletetxns'), `<p>${T.lang()==='en' ? `Delete ${selected.size} entries? Balances and stats update with them.` : `确认删除 ${selected.size} 笔交易？账户余额和统计会一起更新。`}</p>`, async () => {
        if (owner !== store.getSyncFlags().currentUserId) throw Error(t('mm.imports.stale'));
        await pagesBridge.saveLedgerChange(pending => {
          if (afterDelete && !pending.transactions.some(row=>selected.has(row.id))) throw Error(t('mm.imports.stale'));
          pending.transactions = pending.transactions.filter(row => !selected.has(row.id));
        }, t('msg.txnsdeleted'));
        afterDelete?.();
      }, t('common.confirm'));
    },
    openEntry: (...args) => { syncLegacyFlags(); L.openEntry(...args); },
    exportRows: (rows, name) => L.exportCSV(rows, name, true),
    downloadCSV: (...args) => L.downloadCSV(...args),
    saveLedgerChange: async (mutate, message, intent, { inlineError } = {}) => {
      const result = await commitLedgerAction({ mutate, message, intent, inlineError });
      if (!result.ok) throw result.error || Error('保存失败');
      return result;
    },
    batchConfirm: ledgerActions.batchConfirm,
    batchCategory: 'batchEditCategory',
    batchTags: 'batchEditTags',
    exportFilteredCsv: 'exportFilteredCsv',
    downloadBackup: 'downloadBackup',
    undoImport: id => {
      const preview = ledgerActions.previewImportUndo([id]);
      L.openEditor(t('msg.undoimport'), `<p>将撤回此批次的 ${preview.removedTransactions} 笔交易。</p>`,
        () => ledgerActions.undoImportBatches([id]), t('common.confirm'));
    },
    // 编辑器弹窗（editorModal）：页面模块经页面桥调 b.openEditor(title, html,
    // submit, okLabel)（transactions 页「撤销所选导入批次」的确认弹窗——
    // 预览后弹确认框，提交回调返回 Promise 时 actions-legacy 的
    // editorForm submit 处理器（bindModals :219-223）等待其 resolve 才关
    // 弹窗、reject 显示 #editorError。闭包在场走闭包 openEditor（视觉与
    // switchUserFlow 的确认弹窗同款）；缺席退化 window.confirm（无弹窗
    // DOM 的宿主仍可确认）——不再让页面桥 openEditor 停在 undefined
    // （点「撤销所选」静默不弹框）。
    openEditor: (title, html, submit, okLabel) => {
      // 批量预览对 foot 的隐藏是纯 CSS 作用域（#editorForm:has(#reviewBatchPreview)，
      // 见 coffer-app.css）：openEditor 重写 #editorFields 后预览 DOM 移除即
      // 自动恢复，这里不再 JS 操纵共享按钮。
      if (typeof L.openEditor === 'function') { L.openEditor(title, html, submit, okLabel ?? null); return; }
      if (typeof host().QingZhangHzAppRuntime?.openEditor === 'function') { host().QingZhangHzAppRuntime.openEditor(title, html, submit, okLabel); return; }
      // 最后兜底：无弹窗 DOM 的宿主（vm/冒烟）退化为 window.confirm。
      const text = String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
      if (typeof host().confirm === 'function') { if (host().confirm(`${title}\n\n${text}`)) Promise.resolve(submit ? submit() : undefined).catch(() => {}); }
      else if (submit) Promise.resolve(submit()).catch(() => {});
    },
    // localdev 导入历史多选撤销（新路径）：预览/确认/保存全在本装配内，
    // 不经旧闭包 undoImport → saveAndRender（localdev 下同步 persist 会
    // 失败/假成功）。undoImportBatches 单批多批同一条提交通道（一次
    // POST /api/ledger + expectedRevision，mutate 内整组 undoMany）。
    previewImportUndo: ledgerActions.previewImportUndo,
    undoImportBatches: async ids => {
      lastUndoAttempt = importUndoPreview && { ...importUndoPreview.token, removedTransactions: importUndoPreview.removedTransactions };
      const result = await ledgerActions.undoImportBatches(ids);
      lastUndoAttempt = null;
      return result;
    },
    // 用户切换（含签名退出）后清空上一用户的批次选择与预览标记。
    clearImportUndoSelection: () => {
      lastUndoAttempt = null;
      importUndoPreview = null;
      const instance = controller.pageFor && controller.pageFor('transactions');
      if (instance && instance.local && instance.local.importUndoSelected) instance.local.importUndoSelected.clear();
      if (instance && typeof instance.renderTransactions === 'function' && controller.view === 'transactions') instance.renderTransactions();
    },
    // 「保存结果待核对」：响应丢失/断网时（保存可能已生效也可能未生效）
    // 不自动重试（避免双写），改为重读账本核对：已生效 → 刷新为已撤销并
    // toast；未生效 → 提示可重新预览；重读失败 → 继续显示待核对。
    verifyImportUndoOutcome: async () => {
      try {
        const attempt = lastUndoAttempt;
        if (!attempt || attempt.userId !== store.getSyncFlags().currentUserId) return { verified: false };
        const { snapshot, revision } = await store.readServerLedger();
        if (attempt !== lastUndoAttempt || attempt.userId !== store.getSyncFlags().currentUserId) return { verified: false };
        if (revision > store.getRevision()) {
          const outcome = writeBackToStore(snapshot, revision);
          if (!outcome.accepted) return { verified: false };
        }
        const undone = attempt.batchIds.every(id => snapshot.importBatches?.some(batch => batch.id === id && batch.undoneAt));
        const instance = controller.pageFor?.('transactions');
        if (undone) instance?.local?.importUndoSelected?.clear();
        importUndoPreview = null;
        lastUndoAttempt = null;
        rerenderAfterWrite();
        toast(undone ? t('mm.imports.done', { n: attempt.batchIds.length, m: attempt.removedTransactions }) : t('mm.imports.stale'));
        return { verified: true, undone };
      } catch (e) {
        toast(t('mm.imports.pending.note'));
        return { verified: false };
      }
    },
    // 待核对「确认分类」：不再转发闭包 confirmReviewed → saveAndRender 同步
    // 路径（R1 同款缺陷：localdev 下 persist 抛「必须使用带 expectedRevision
    // 的异步闭环」，闭包已原地把 txn.confirmed 翻成 true → 假成功、刷新回跳）。
    // 改走与闭包 BridgeSaveCofferRule 同款的 expectedRevision 异步闭环：
    // DOM 读回（分类/规则/关键词）后在 pending 深拷贝上调用闭包
    // confirmReviewedCategory（业务算法不重写，§4；校验失败 throw → toast，
    // 权威保持 before），saveWithRevision 成功才经共同提交门回写 store。
    // 非 localdev 保持闭包原路径（legacy 同步 persist 语义不变）。
    confirmReviewed: async (id, detailForm, previewChoice) => {
      const flags = store.getSyncFlags();
      if (!flags.localDevMode && flags.syncMode !== 'cloud') return L.confirmReviewed(id);
      // 闭包动作读闭包 state/viewCategories/classifier：先从 store 权威同步
      // （与其余闭包桥动作同款守卫；不同步会让分类存在性校验误判）。
      syncLegacyFlags();
      const stateNow = store.getState();
      const txn = stateNow.transactions.find(item => item.id === id);
      if (!txn) return;
      const { category, mode, keyword } = previewChoice || readReviewChoice(id, detailForm);
      let message;
      const result = await commitLedgerAction({
        mutate: pending => {
          const target = pending.transactions.find(item => item.id === id);
          if (!target) throw Error(t('mm.entry.notfound'));
          message = L.confirmReviewedCategory(target, category, mode, keyword, pending);
        },
        message: () => message,
      });
      if (!result.ok && mode === 'keyword') $(`[data-review-keyword="${CSS.escape(id)}"]`, detailForm || document.getElementById('reviewBody'))?.focus();
      return result;
    },
    // 待核对「立即批量分类」预览（页面 beginConfirm 前置调用；见上方
    // previewReviewBatch 装配注释）。true = 已弹预览（页面锁定等回调）；
    // false = 走原单笔 confirmReviewed。
    previewReviewBatch: options => previewReviewBatch(options),
    // 关闭进行中的批量预览（页面切范围/卸载时调用；零写入）。
    closeReviewBatchPreview: () => discardReviewBatchSession(),
    // 账户编辑/新建：编辑器 UI 走闭包 openEditor（视觉不变）；其提交回调
    // 在 compat-legacy 内已改为 BridgeCommitAccount（mutator 式异步提交，
    // 校验失败内联弹窗错误、成功才提交权威——见 compat-legacy editAccount）。
    // 转发全部参数：闭包 editAccount(id, defaults?) 第二参是编辑器默认值
    // 对象（页面可预填 name/kind 等）；只转 id 会把 defaults 静默丢掉。
    editAccount: (...args) => L.editAccount(...args),
    // 账户归档/恢复、删除：不再转发闭包同步 saveAndRender 路径（R1：localdev
    // 下 persist 抛「必须使用带 expectedRevision 的异步闭环」且闭包已原地
    // 翻转 state → 假成功）。改走 ledger-committer 的具名异步提交：
    // expectedRevision → 成功才提交权威 → 失败/409/401/500/断网保持 before。
    toggleAccountHidden: ledgerActions.toggleAccountHidden,
    deleteAccount: ledgerActions.deleteAccount,
    editCategory: 'editCategory',
    editRule: 'editRule',
    // 分类隐藏/恢复（非 localdev 的旧同步路径）：与账户同款改走异步提交。
    // localdev 路径此前已走闭包 toggleCofferCategory（异步闭环），不动。
    toggleCategoryHidden: ledgerActions.toggleCategoryHidden,
    // 分类页新增写动作（Settings 分类规则专项）：规则启停/置信度阈值/分类
    // 保存/规则删除，全部与账户归档同一条 expectedRevision 异步提交
    //（ledger-actions → commitLedgerAction → committer → 共同提交门）。
    setRuleDisabled: ledgerActions.setRuleDisabled,
    setClassifierThreshold: ledgerActions.setClassifierThreshold,
    saveCategory: ledgerActions.saveCategory,
    deleteRule: ledgerActions.deleteRule,
    // 旧桥（BridgeSaveCofferRule/BridgeCommitCategory）的统一写通道入口：
    // 返回 committer 原始结果 {ok,revision|error}，由桥决定草稿/内联错误。
    commitCategoryChange: options => commitLedgerAction(options),
    // 预算额度（月份/分类/币种，整数分）：读取面同步（listBudgets/getBudget），
    // 写入走与账户归档同一条 expectedRevision 异步提交（set/update/clear，
    // 成功 resolve {ok,revision,record}，失败 reject——409 冲突带
    // error.code='REVISION_CONFLICT'）。纯逻辑核心见 dist/budgets.js。
    listBudgets: ledgerActions.listBudgets,
    // 预算对比 + 命中交易引用（budget-stats budgetComparisonWithRefs 的
    // 只读桥接）：从当前权威 state 的预算 + 页面传入 transactions 同步计算
    //（options.month 过滤到该月），不发请求、不写账本；行形状同
    // budgetComparison 另带 transactions（去重后命中交易对象，date/id
    // 升序）。Accounts Scout 并入 Budgets 后账户/预算页共用这一数据源，
    // 绝不经此读写 ledger.scout 信封（不透明数据，只保留在盘上）。
    listBudgetComparisonWithRefs: ledgerActions.listBudgetComparisonWithRefs,
    getBudget: ledgerActions.getBudget,
    setBudget: ledgerActions.setBudget,
    updateBudget: ledgerActions.updateBudget,
    clearBudget: ledgerActions.clearBudget,
    // 预算提醒（80% 阈值站内提醒）：开关/已读与读取面。markRead 是一次
    // 权威提交（expectedRevision，409 保持 before）；收件箱「仅查看」不
    // 触发任何写——只有用户点「标为已读」才走到这里。纯逻辑核心见
    // dist/budget-alerts.js。
    listAlerts: ledgerActions.listAlerts,
    alertsUnreadCount: ledgerActions.alertsUnreadCount,
    alertsEnabled: ledgerActions.alertsEnabled,
    setBudgetAlertsEnabled: ledgerActions.setBudgetAlertsEnabled,
    markBudgetAlertRead: ledgerActions.markBudgetAlertRead,
    markBudgetAlertsAllRead: ledgerActions.markBudgetAlertsAllRead,
    // navigateBudgets(month)：收件箱提醒行「查看」→ 预算页精确月份。机制与
    // openCofferDetail 同款（store.runtime 记 budgetsFocusMonth，页面 render
    // 时消费一次即清除）；month 无效时按当前月回退。预算页月份是页面局部
    // 状态（不是路由参数），跨页传递只能走 runtime 手递（consume-once 防
    // 陈旧跳月）。
    navigateBudgets: month => {
      const target = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || '')) ? String(month) : null;
      if (target && store.setRuntime) store.setRuntime({ budgetsFocusMonth: target });
      controller.switchView('budgets');
    },
    // 预算 Scout 建议（跨预算额度调整，dist/budget-scout.js）：读取面只读
    //（listBudgetScoutSuggestions 从当前权威 state + 页面传入 transactions
    // 计算，不发请求）；接受/忽略走与预算同一条 expectedRevision 异步提交
    //（接受 = 两条预算 + accepted 记录一次原子写；忽略只记录不改预算）。
    listBudgetScoutSuggestions: ledgerActions.listBudgetScoutSuggestions,
    isBudgetScoutDismissed: ledgerActions.isBudgetScoutDismissed,
    acceptBudgetScout: ledgerActions.acceptBudgetScout,
    dismissBudgetScout: ledgerActions.dismissBudgetScout,
    // Scout 信封（ledger.scout，不透明历史数据）：手动 Scout 写入桥（汇总
    // 读取 + 额度/用量/更正三个写动作）已随 Accounts Scout 并入 Budgets
    // 移除——UI 不再写 ledger.scout，段本身原样保留在盘上（纯核心
    // dist/scout.js 与读取侧宽容对待，见 ledger-actions.js 尾注）。
    beginCofferRuleEdit: 'beginCofferRuleEditLocal',
    readCofferRuleDraft: 'readCofferRuleDraftLocal',
    readCategoryDraft: 'readCategoryDraftLocal',
    saveCofferRule: 'saveCofferRuleLocal',
    deleteRuleFlow: 'deleteCofferRuleFlow',
    signOutFlow: 'signOutFlow',
    // switchUserFlow：闭包实现 reload 后 hash 原样保留（#/accounts），而
    // module 壳的 router.start 会解析既有 hash 落在原视图——与迁移前
    // 「init 后强制回默认页（localdev=home）」的行为不一致。module 壳下
    // 在 reload 前把 hash 重置为默认路由（replaceState，不加历史项），
    // 重登后 router.start 走空 hash → getDefaultRoute → home。
    switchUserFlow: () => {
      if (!store.getSyncFlags().localDevMode) return L.signOutFlow?.();
      const email = host().QingZhangLocalDevAuth?.currentUser?.()?.email || '';
      const confirmAction = async () => {
        // 用户切换：先清上一用户的批次选择与撤销预览（R5——多选状态与预览
        // 标记不得跨用户残留），再走原有 reload 流程。
        try { host().QingZhangHzAppPages?.clearImportUndoSelection?.(); } catch (e) { /* 清理失败不阻断 */ }
        // 切换账号：清除全部设备加密缓存（任何旧账号的缓存不得留给新账号）。
        try { await host().QingZhangHzLedgerCache?.clearAll?.(); } catch (e) { /* 清理失败不阻断切换 */ }
        // module 壳路由复位：闭包实现 reload 后 hash 原样保留（#/accounts），
        // router.start 会解析既有 hash 落在原视图——与迁移前「init 后强制回
        // 默认页（localdev=home）」不一致。reload 前把 hash 清成空（不加
        // 历史项），重登后 router.start 走空 hash → getDefaultRoute → home。
        if (host().history && typeof host().history.replaceState === 'function') host().history.replaceState(null, '', host().location.pathname + host().location.search);
        // 退出当前会话并整页重载（闭包 switchUserFlow 的等价动作序列——
        // 不直接调 L.switchUserFlow，它会再弹一次确认框）。
        const app = document.getElementById('ledgerApp');
        if (app) { app.hidden = true; app.inert = true; }
        const loading = document.getElementById('authLoading');
        if (loading) { loading.hidden = false; loading.classList.remove('qz-hidden'); }
        try { await host().QingZhangLocalDevAuth?.signOut?.(); } catch (e) { /* 本地服务未运行时也继续清除 */ }
        host().location.reload();
      };
      // 确认弹窗用闭包 askConfirm（editorModal：与迁移前同视觉）。
      const T = host().QingZhangI18n;
      if (typeof L.openEditor === 'function') {
        const escHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
        L.openEditor(T.t('top.switchuser'), `<p class="body hz-muted">${escHtml(T.t('acct.switchuser.note', {email}))}</p>`, confirmAction, T.t('common.confirm'));
      } else if (window.confirm) {
        if (window.confirm(`${T.t('top.switchuser')}\n\n${T.t('acct.switchuser.note', {email})}`)) confirmAction();
      } else confirmAction();
    },
    wipeDataFlow: 'wipeDataFlow',
    clearDemoFlow: 'clearDemoFlow',
    orgCreate: 'orgCreate',
    orgSaveSharing: 'orgSaveSharing',
    orgShareNewPrompt: 'orgShareNewPrompt',
    orgRemoveMember: 'orgRemoveMember',
    orgUnshare: 'orgUnshare',
    orgLeaveFlow: 'orgLeaveFlow',
    orgInviteFlow: 'orgInviteFlow',
    orgAnalyzeFlow: 'orgAnalyzeFlow',
    setAnalysisBase: f => { store.setRuntime({ analysisBase: f }); },
    setFilters: f => {
      // transactions 页 setFilters(local, f) 的桥版：设置筛选后重渲染当前页。
      const instance = controller.pageFor('transactions');
      if (instance && typeof instance.setFilters === 'function') { instance.setFilters(f); if (controller.view === 'transactions') controller.renderCurrent(); }
      else if (L.setFilters) { L.setFilters(f); }
    },
    refreshFilterOptions: () => {
      // transactions 页的 filter option 列表重建（原闭包 refreshFilterOptions
      // 语义：只重建 select options，不重渲染整个当前视图——后者会与
      // insights 的 buildInsightsControls 互相触发形成无限递归）。
      const instance = controller.pageFor('transactions');
      if (instance && typeof instance.renderTransactions === 'function' && controller.view === 'transactions') instance.renderTransactions();
    },
    importDraft: null, // 读取位（getter 形式见下）
  };
  for (const [bridgeKey, legacyKey] of Object.entries(bridgeKeys)) {
    if (legacyKey === null) continue;
    const fn = typeof legacyKey === 'function' ? legacyKey : L[legacyKey];
    if (typeof fn === 'function') pagesBridge[bridgeKey] = fn;
  }
  // importDraft 读取位（inbox 三源之③：creditPlan/repaymentLinks）。
  // 注意：store.getRuntime() 是深拷贝（对齐 :5047 clone 语义）；runtime
  // 里的 orgMode/groupMode holder 挂在两处桥上，深拷贝在特定引用形态下
  // 会爆栈。getter 包 try/catch，失败按缺席（null）处理——inbox 页对
  // importDraft 缺席本就渲染空态（不造假）。
  if (!('importDraft' in pagesBridge)) {
    Object.defineProperty(pagesBridge, 'importDraft', {
      configurable: true,
      get: () => {
        if (L.importDraft) { try { return L.importDraft(); } catch { return null; } }
        try { return store.getRuntime().importDraft || null; } catch { return null; }
      },
    });
  }
  host().QingZhangHzAppPages = pagesBridge;

  return {
    handleShellAction,
    showLocalDevGate,
    afterAuthChange,
  };
}

function errorAt(selector, message) {
  const el = $(selector);
  if (!el) return;
  el.textContent = message || '';
  setHidden(el, !message);
}
