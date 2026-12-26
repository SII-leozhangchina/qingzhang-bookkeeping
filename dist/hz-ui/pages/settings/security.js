// =========================================================
// pages/settings/security.js — Settings「Security（安全）」面板
//
// 本地开发使用 /api/localdev/sessions，云端使用 /api/settings/sessions。
// 服务端返回当前账号的会话 id、显示标签、时间及 current 标记。
// 撤销操作发送完整会话 id，面板只展示其掩码。
//
// 契约：export createPanel(context) -> { render(root), dispose() }；render 可
// 重复调用（父页面重绘不重挂监听、不丢数据）；一切异步路径 await 后先查
// context.isStale()（settings 页 epoch 令牌）再写 DOM；dispose 中止在途请求、
// 解绑监听。双语文案：文件内自带 zh/en map（不改 dist/hz-ui/i18n.js），语言
// 跟随 QingZhangI18n.lang()；窄屏（390px）单列可用（hz-pair 自动堆叠）。
//
// §7 零相对依赖：不 import 兄弟模块；依赖只来自注入 context 与 window 全局
// （QingZhangLocalDevAuth / QingZhangI18n / QingZhangHzAppPages 桥），可选链 +
// try/catch 容错。
// =========================================================

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}

// ---------- 双语文案 map（自带；语言跟随 QingZhangI18n.lang()） ----------
const STRINGS = Object.freeze({
  zh: {
    sessionsTitle: '登录会话',
    sessionsNote: '这里列出此账号的登录会话。撤销不再使用的会话后，对应设备需要重新登录。',
    refresh: '刷新',
    retry: '重试',
    loading: '正在加载登录会话…',
    loadFailed: '登录会话加载失败',
    networkFailed: '暂时无法连接服务，请稍后重试。',
    empty: '当前没有已登记的登录会话。',
    currentDevice: '当前设备',
    revoke: '退出该设备',
    revokeOthers: '退出其它设备',
    revokeOthersNone: '没有其它登录中的设备',
    revokeOthersConfirmTitle: '退出其它设备',
    revokeOthersConfirm: '将撤销此设备以外的全部登录会话，被撤销的设备需要重新登录。继续？',
    revokeOthersDone: n => `已退出 ${n} 台其它设备的登录。`,
    revokeConfirmTitle: '退出该设备',
    revokeConfirm: sid => `将撤销会话 ${sid}，对应设备需要重新登录。继续？`,
    revokeSelfDone: '已撤销当前设备的会话（等同退出登录）；下次操作需要重新登录。',
    revokeDone: '已撤销该会话，对应设备需要重新登录。',
    signOutTitle: '退出登录',
    signOutNote: '走应用既有退出流程：清除本机会话并回到登录页。',
    signOutButton: '退出登录',
    passkeysTitle: '通行密钥',
    passkeysNote: '功能未开通：当前版本暂无通行密钥服务。',
    passkeysAction: '添加通行密钥',
    recoveryTitle: '恢复联系人',
    recoveryNote: '功能未开通：当前版本暂无恢复联系人服务。',
    recoveryAction: '设置恢复联系人',
    walletTitle: '支付安全',
    walletNote: '功能未开通：当前版本暂无支付安全设置。',
    walletAction: '管理支付安全',
    notConnected: '功能未实现',
    createdAt: '登录于',
    lastSeen: '最近活跃',
    unknownTime: '时间未知',
    sessionTag: '会话',
  },
  en: {
    sessionsTitle: 'Signed-in sessions',
    sessionsNote: 'Devices signed in to this account. Revoke one and that device must sign in again.',
    refresh: 'Refresh',
    retry: 'Retry',
    loading: 'Loading signed-in sessions…',
    loadFailed: 'Failed to load signed-in sessions',
    networkFailed: 'Cannot reach the service. Try again later.',
    empty: 'No signed-in sessions registered yet.',
    currentDevice: 'This device',
    revoke: 'Sign out that device',
    revokeOthers: 'Sign out the others',
    revokeOthersNone: 'No other signed-in devices',
    revokeOthersConfirmTitle: 'Sign out the others',
    revokeOthersConfirm: 'All signed-in sessions except this one will be revoked; those devices must sign in again. Continue?',
    revokeOthersDone: n => `Signed out ${n} other ${n === 1 ? 'device' : 'devices'}.`,
    revokeConfirmTitle: 'Sign out that device',
    revokeConfirm: sid => `Session ${sid} will be revoked and that device must sign in again. Continue?`,
    revokeSelfDone: 'This device’s session was revoked (same as signing out); you’ll need to sign in again.',
    revokeDone: 'Session revoked; that device must sign in again.',
    signOutTitle: 'Sign out',
    signOutNote: 'Uses the app’s existing sign-out flow: clears the local session and returns to the sign-in gate.',
    signOutButton: 'Sign out',
    passkeysTitle: 'Passkeys',
    passkeysNote: 'Not available yet: this version has no passkey service.',
    passkeysAction: 'Add a passkey',
    recoveryTitle: 'Recovery contacts',
    recoveryNote: 'Not available yet: this version has no recovery-contact service.',
    recoveryAction: 'Set recovery contacts',
    walletTitle: 'Wallet safety',
    walletNote: 'Not available yet: this version has no wallet-safety settings.',
    walletAction: 'Manage wallet safety',
    notConnected: 'Not implemented',
    createdAt: 'Signed in',
    lastSeen: 'Last active',
    unknownTime: 'unknown time',
    sessionTag: 'session',
  },
});
// 登录会话中性标签的已知映射（服务端记录的是 zh 原文；en 展示走这张表，
// 未知标签原样展示——绝不翻译/伪造用户数据之外的内容）。
const LABEL_EN = Object.freeze({ '本地浏览器会话': 'Local browser session', '旧签名会话': 'Legacy signed-in session' });
// 测试导出（tests/security-panel.test.mjs 钉死 zh/en 键集一致）；运行时不参与渲染。
export const SECURITY_STRINGS = STRINGS;

// 掩码规则镜像（与服务端 server/services/localdev-sessions.mjs maskSid 完全
// 同一条契约，注释钉死）：前 6 位 + '…' + 后 4 位；过短/非法输入整体掩成
// '…'（不回显原文片段）。面板只把本地保存的 sessionId 掩码后用于「当前
// 设备」复核，绝不显示完整 sid。
function maskSid(sid) {
  const value = String(sid || '');
  if (value.length < 11) return '…';
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}

// ---------- createPanel(context) -> { render(root), dispose() } ----------
export function createPanel(context) {
  const ctx = context || {};
  const flags = ctx.store?.getSyncFlags?.() || {};
  const cloud = !flags.localDevMode && flags.syncMode === 'cloud';
  const sessionsPath = cloud ? '/api/settings/sessions' : '/api/localdev/sessions';
  const accountAuth = cloud ? host().QingZhangAuth : (ctx.localDevAuth || host().QingZhangLocalDevAuth);
  const local = {
    status: 'loading',   // loading | ready | error
    error: '',
    sessions: [],
    loadedOnce: false,
    fetching: false,
  };
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const rootEl = (typeof document !== 'undefined' && document.createElement) ? document.createElement('div') : null;
  if (rootEl) rootEl.setAttribute('data-settings-panel-instance', 'security');

  // ---------- 文案/时间/桥（可选链 + try/catch 容错） ----------
  const lang = () => {
    try { return T().lang() === 'en' ? 'en' : 'zh'; } catch { return 'zh'; }
  };
  function T() { return host().QingZhangI18n; }
  const t = (key, ...args) => {
    const dict = STRINGS[lang()] || STRINGS.zh;
    const value = dict[key] ?? STRINGS.zh[key];
    return typeof value === 'function' ? value(...args) : String(value ?? '');
  };
  const localeOf = () => {
    try { const value = T()?.localeOf?.(); return typeof value === 'string' && value ? value : 'zh-CN'; } catch { return 'zh-CN'; }
  };
  const formatTime = iso => {
    const at = typeof iso === 'string' || typeof iso === 'number' ? Date.parse(iso) : NaN;
    if (!Number.isFinite(at)) return t('unknownTime');
    try { return new Date(at).toLocaleString(localeOf()); } catch { return t('unknownTime'); }
  };
  const displayLabel = label => {
    const value = String(label || '');
    if (!value) return lang() === 'en' ? 'Local browser session' : '本地浏览器会话';
    return lang() === 'en' ? (LABEL_EN[value] || value) : value;
  };
  const toast = message => {
    try { if (typeof ctx.toast === 'function') { ctx.toast(message); return; } } catch { /* 桥失败静默 */ }
    try { const bridge = host().QingZhangHzAppPages; if (bridge && typeof bridge.toast === 'function') bridge.toast(message); } catch { /* 桥失败静默 */ }
  };
  const askConfirm = (title, message, action) => {
    try {
      const bridge = host().QingZhangHzAppPages;
      if (bridge && typeof bridge.askConfirm === 'function') { bridge.askConfirm(title, message, action); return; }
    } catch { /* 桥失败走兜底 */ }
    try {
      if (typeof host().confirm === 'function') { if (host().confirm(`${title}\n\n${message || ''}`)) action(); return; }
    } catch { /* 确认能力缺席：直接执行 */ }
    action();
  };
  const authHeaders = async () => {
    try { if (typeof ctx.authHeaders === 'function') return (await ctx.authHeaders()) || {}; } catch { /* 缺席走兜底 */ }
    try {
      const make = host().QingZhangHzAppLegacyAuthHeaders;
      if (typeof make === 'function') return (await make()) || {};
    } catch { /* 缺席走兜底 */ }
    try {
      const token = await accountAuth?.accessToken?.();
      return token ? { Authorization: `Bearer ${token}` } : {};
    } catch { return {}; }
  };
  const isStale = () => {
    try { if (typeof ctx.isStale === 'function' && ctx.isStale()) return true; } catch { return true; }
    return disposed;
  };

  // ---------- 当前会话 id（客户端复核「当前设备」） ----------
  const clientSessionId = () => {
    try {
      if (cloud) return null;
      const auth = accountAuth;
      if (auth && typeof auth.currentSessionId === 'function') return auth.currentSessionId() || null;
      // 旧版桥没有 currentSessionId()：getSession() 是既有暴露面，从中读
      // sessionId（该字段本就存于 localStorage，无新增暴露）。
      const session = auth && typeof auth.getSession === 'function' ? auth.getSession() : null;
      return (session && session.sessionId) || null;
    } catch { return null; }
  };
  // 第二阶段唯一撤销 ID 契约：列表项 id 是完整唯一撤销 ID（新格式=sid、
  // 旧签名会话=确定性派生 id），撤销请求只发这个完整 id；掩码仅用于展示与
  // 当前设备复核（掩码样式绝不作为撤销/匹配的唯一键）。
  const isCurrentRow = item => item.current === true
    || (clientSessionId() ? maskSid(clientSessionId()) === maskSid(item.id) : false);

  // ---------- 数据加载（真实 GET；过时回写丢弃） ----------
  async function loadSessions() {
    if (local.fetching || !rootEl) return;
    local.fetching = true;
    local.status = local.loadedOnce ? local.status : 'loading';
    renderBody();
    try {
      const response = await fetch(sessionsPath, {
        cache: 'no-store',
        headers: await authHeaders(),
        signal: controller ? controller.signal : undefined,
      });
      if (isStale()) return;
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        local.status = 'error';
        // 错误信息只透出服务端 message/状态码；绝不包含头或令牌等敏感数据。
        local.error = response.status === 401
          ? t('loadFailed') + '（401）'
          : `${t('loadFailed')}：${String(data.message || `HTTP ${response.status}`)}`;
        renderBody();
        return;
      }
      local.sessions = Array.isArray(data.sessions) ? data.sessions : [];
      local.loadedOnce = true;
      local.status = 'ready';
      local.error = '';
      renderBody();
    } catch (error) {
      if (isStale() || (controller && controller.signal.aborted)) return;
      local.status = 'error';
      local.error = `${t('networkFailed')}`;
      renderBody();
    } finally {
      local.fetching = false;
    }
  }

  // ---------- 撤销（单个 / 其它设备；确认走既有桥） ----------
  async function revokeSession(id) {
    if (!id || local.fetching) return;
    // 确认文案只展示掩码样式（人读）；请求发完整唯一撤销 ID。
    askConfirm(t('revokeConfirmTitle'), t('revokeConfirm', maskSid(id)), async () => {
      try {
        const response = await fetch(`${sessionsPath}/${encodeURIComponent(id)}/revoke`, {
          method: 'POST',
          cache: 'no-store',
          headers: { ...(await authHeaders()), 'Content-Type': 'application/json' },
          body: '{}',
          signal: controller ? controller.signal : undefined,
        });
        if (isStale()) return;
        const data = await response.json().catch(() => ({}));
        if (!response.ok) { toast(String(data.message || `HTTP ${response.status}`)); return; }
        // 撤销当前会话自身（服务端 self:true 权威标注）：如实说明等同登出
        // 语义（下次操作需要重新登录）。
        toast(data.self === true ? t('revokeSelfDone') : t('revokeDone'));
        await loadSessions();
      } catch (error) {
        if (isStale() || (controller && controller.signal.aborted)) return;
        toast(t('networkFailed'));
      }
    });
  }

  async function revokeOthers() {
    if (local.fetching) return;
    askConfirm(t('revokeOthersConfirmTitle'), t('revokeOthersConfirm'), async () => {
      try {
        const response = await fetch(sessionsPath + '/revoke-others', {
          method: 'POST',
          cache: 'no-store',
          headers: { ...(await authHeaders()), 'Content-Type': 'application/json' },
          body: '{}',
          signal: controller ? controller.signal : undefined,
        });
        if (isStale()) return;
        const data = await response.json().catch(() => ({}));
        if (!response.ok) { toast(String(data.message || `HTTP ${response.status}`)); return; }
        toast(t('revokeOthersDone', Number(data.revoked) || 0));
        await loadSessions();
      } catch (error) {
        if (isStale() || (controller && controller.signal.aborted)) return;
        toast(t('networkFailed'));
      }
    });
  }

  // ---------- 退出登录（既有流程，绝不自造登出语义） ----------
  function signOutWithExistingFlow() {
    if (cloud) {
      askConfirm(t('signOutTitle'), t('signOutNote'), async () => {
        try { await accountAuth.signOut(); host().location?.reload?.(); }
        catch { toast(t('networkFailed')); }
      });
      return;
    }
    // 1) 既有链路：页面桥 switchUserFlow（localdev 下的既有退出流程：确认 →
    //    QingZhangLocalDevAuth.signOut → 视图复位 → 整页 reload）。
    try {
      const bridge = host().QingZhangHzAppPages;
      if (bridge && typeof bridge.switchUserFlow === 'function') { bridge.switchUserFlow(); return; }
    } catch { /* 桥失败走兜底 */ }
    // 2) 同一链路的事件入口：accounts 页壳上的既有按钮。
    try {
      const button = typeof document !== 'undefined' ? document.querySelector('#accountSwitchUser') : null;
      if (button) { button.click(); return; }
    } catch { /* 兜底 */ }
    // 3) 最后兜底：直接既有 signOut + reload（与既有链路最终动作一致）。
    (async () => {
      try { await accountAuth?.signOut?.(); } catch { /* 本地服务未运行也要清除本地会话 */ }
      try { host().location?.reload?.(); } catch { /* 无 location 时仅清会话 */ }
    })();
  }

  // ---------- 渲染 ----------
  function sessionRowHtml(item) {
    const current = isCurrentRow(item);
    const right = current
      ? `<span class="hz-status hz-status--info" data-security-current>${esc(t('currentDevice'))}</span>`
      : `<button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-security-revoke="${esc(item.id)}">${esc(t('revoke'))}</button>`;
    return `<div class="hz-li" data-security-session="${esc(item.id)}">
      <span class="hz-cat hz-cat--sm"><span class="hz-i hz-i--key-round" aria-hidden="true"></span></span>
      <span class="hz-li__main">
        <span class="hz-li__title">${esc(displayLabel(item.label))}</span>
        <span class="hz-li__sub">${esc(t('createdAt'))} ${esc(formatTime(item.createdAt))} · ${esc(t('lastSeen'))} ${esc(formatTime(item.lastSeenAt))}</span>
        <span class="hz-li__sub hz-muted"><span class="small">${esc(t('sessionTag'))} #${esc(maskSid(item.id))}</span></span>
      </span>
      ${right}
    </div>`;
  }

  function sessionsCardHtml() {
    const othersCount = local.sessions.filter(item => !isCurrentRow(item)).length;
    let body;
    if (local.status === 'loading') {
      body = `<div class="hz-li" data-security-loading><span class="small hz-muted">${esc(t('loading'))}</span></div>`;
    } else if (local.status === 'error') {
      body = `<div class="hz-li" data-security-error>
        <p class="qz-formerror" role="alert" style="margin:0">${esc(local.error || t('loadFailed'))}</p>
        <div style="display:flex;gap:10px"><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-security-retry>${esc(t('retry'))}</button></div>
      </div>`;
    } else if (!local.sessions.length) {
      body = `<div class="hz-li" data-security-empty><span class="small hz-muted">${esc(t('empty'))}</span></div>`;
    } else {
      body = local.sessions.map(sessionRowHtml).join('');
    }
    const othersButton = local.status === 'ready' && local.sessions.length && othersCount > 0
      ? `<button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-security-revoke-others><span class="hz-i hz-i--log-out" aria-hidden="true"></span>${esc(t('revokeOthers'))}</button>`
      : `<span class="small hz-muted">${esc(local.status === 'ready' ? t('revokeOthersNone') : '')}</span>`;
    return `<section class="hz-card hz-card--flush" style="overflow:hidden" aria-labelledby="settingsSecSessionsH" data-security-sessions-card>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:18px 20px 10px;flex-wrap:wrap">
        <h2 class="heading" id="settingsSecSessionsH" style="margin:0">${esc(t('sessionsTitle'))}</h2>
        <span style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-security-refresh><span class="hz-i hz-i--refresh-cw" aria-hidden="true"></span>${esc(t('refresh'))}</button>
          ${othersButton}
        </span>
      </div>
      ${body}
      <p class="small hz-muted" style="padding:12px 20px 18px;border-top:1px solid var(--line);margin:0">${esc(t('sessionsNote'))}</p>
    </section>`;
  }

  function signOutCardHtml() {
    return `<section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="settingsSecSignOutH" data-security-signout-card>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <span style="display:flex;flex-direction:column;gap:4px;min-width:0">
          <h2 class="heading" id="settingsSecSignOutH" style="margin:0">${esc(t('signOutTitle'))}</h2>
          <span class="small hz-muted">${esc(t('signOutNote'))}</span>
        </span>
        <button class="hz-btn hz-btn--secondary" type="button" data-security-signout><span class="hz-i hz-i--log-out" aria-hidden="true"></span>${esc(t('signOutButton'))}</button>
      </div>
    </section>`;
  }

  // 无服务区块（通行密钥/恢复联系人/支付安全）：置灰卡片 + disabled 按钮 +
  // title 说明——绝不模拟任何交互效果（settings 页 disabled + title 先例）。
  function unavailableCardHtml(id, icon, titleKey, noteKey, actionKey) {
    return `<section class="hz-card" style="display:flex;flex-direction:column;gap:10px;opacity:.55" aria-labelledby="settingsSec${esc(id)}H" data-security-unavailable="${esc(id)}">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <h2 class="heading" id="settingsSec${esc(id)}H" style="margin:0"><span class="hz-i hz-i--${icon}" aria-hidden="true" style="margin-right:8px"></span>${esc(t(titleKey))}</h2>
        <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" disabled title="${esc(t('notConnected'))}">${esc(t(actionKey))}</button>
      </div>
      <span class="small hz-muted">${esc(t(noteKey))}</span>
    </section>`;
  }

  function renderBody() {
    if (!rootEl) return;
    rootEl.innerHTML = `<div class="hz-pair" data-settings-panel="security" aria-labelledby="settingsSecSessionsH">
      <div style="display:flex;flex-direction:column;gap:16px;min-width:0">
        ${sessionsCardHtml()}
        ${signOutCardHtml()}
      </div>
      <div style="display:flex;flex-direction:column;gap:16px;align-self:start">
        ${unavailableCardHtml('Passkeys', 'fingerprint', 'passkeysTitle', 'passkeysNote', 'passkeysAction')}
        ${unavailableCardHtml('Recovery', 'life-buoy', 'recoveryTitle', 'recoveryNote', 'recoveryAction')}
        ${unavailableCardHtml('Wallet', 'wallet-cards', 'walletTitle', 'walletNote', 'walletAction')}
      </div>
    </div>`;
  }

  // ---------- 事件委托（绑在内层 rootEl 上：父页面重绘重建容器不丢监听） ----------
  const onClick = event => {
    if (disposed) return;
    const target = event.target;
    const button = target && target.closest ? target.closest('button') : null;
    if (!button || button.disabled) return;
    if (button.dataset.securityRetry !== undefined) { loadSessions(); return; }
    if (button.dataset.securityRefresh !== undefined) { loadSessions(); return; }
    if (button.dataset.securityRevokeOthers !== undefined) { revokeOthers(); return; }
    if (button.dataset.securitySignout !== undefined) { signOutWithExistingFlow(); return; }
    const revokeId = button.dataset.securityRevoke;
    if (revokeId) revokeSession(revokeId);
  };
  if (rootEl) rootEl.addEventListener('click', onClick);

  let disposed = false;
  return {
    // render(root)：渲染进父页面提供的容器（settings 页 #settingsPanelRoot 或
    // 独立挂载者给的任意容器），可重复调用；首次进入时拉取会话列表。
    render(root) {
      if (!root || !rootEl || disposed) return;
      root.replaceChildren(rootEl);
      renderBody();
      if (local.status === 'loading' && !local.fetching) loadSessions();
    },
    // dispose()：中止在途请求、解绑监听、清空内容；renderVersion 语义由
    // disposed + context.isStale()（父页面 epoch）共同承担——过时异步回写
    // 一律丢弃。
    dispose() {
      disposed = true;
      try { if (controller) controller.abort(); } catch { /* 中止失败不阻断 */ }
      try { if (rootEl) rootEl.removeEventListener('click', onClick); } catch { /* 解绑失败不阻断 */ }
      if (rootEl) rootEl.innerHTML = '';
    },
  };
}
