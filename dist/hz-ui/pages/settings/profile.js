// =========================================================
// pages/settings/profile.js — Settings「Profile（本人资料）」面板
//
// 本地认证（localdev）下的真实服务端接口：
//   GET /api/profile → { profile: {displayName, region, timezone}, revision,
//                        updatedAt, hasRecord }
//   PUT /api/profile → body { displayName, region, timezone, expectedRevision }
//                    → { displayName, region, timezone, revision, updatedAt }
// 服务端（server/services/profiles.mjs + server/features/profiles.mjs）：
//   revision 乐观锁（409 冲突 → 本面板重读权威再让用户改）、白名单校验
//   （400）、用户隔离（只读写自己的记录）、旧会话兼容（无记录 → 登录身份
//   默认值 + revision 0，不报错）。
//
// 交互（设计稿 SettingsProfile.dc.html 结构）：
//   - 字段：显示名 input、清账 ID 只读 + 复制、邮箱只读、地区/时区 select；
//   - dirty（与服务器权威快照不一致）→ 显示「保存更改/取消」动作条；取消
//     还原未保存修改；保存前实时预览（预览卡随输入即时更新，不重挂表单）；
//   - 保存成功 → 跨页面名称一致：经 localDevAuth.updateUserName（真实全局
//     用户态，持久化会话）更新 #sideUserName/#sideUserAvatar 等壳节点，并
//     经 hook().render() 重渲染当前视图（顶栏/侧栏/预览问候同口径）；保存
//     状态真实持久：成功提示按用户落 localStorage（含服务端 updatedAt），
//     刷新/重进面板后仍如实显示「已保存」，再编辑才消失；
//   - 保存失败（400/500/断网）→ 草稿保留可重试，revision 不推进；
//   - 409 冲突 → 重读权威 + 双语冲突提示（不自动重试写入）；
//   - 一切异步路径 await 后先查 context.isStale()（settings 页下发的 epoch
//     令牌）+ 用户守卫（创建时捕获的 userId 与当前登录用户不一致即丢弃），
//     旧实例/旧用户回调绝不写进新 DOM 或覆写新用户的全局用户态。
//
// 非本地认证（cloud/local）：/api/profile 是 404 门路由（未接入），面板如实
// 报「资料加载失败：HTTP 404」，绝不伪造资料功能。
//
// §7 零相对依赖：不 import 兄弟模块；依赖经 context 与 window.QingZhang*。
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

// 地区/时区候选：与 server/services/profiles.mjs 的 REGIONS/TIMEZONES 白名单
// 完全同一集合（tests/settings-profile.test.mjs 钉死两侧一致）。
export const PROFILE_REGIONS = Object.freeze(['', 'cn', 'id', 'jp', 'sg', 'other']);
export const PROFILE_TIMEZONES = Object.freeze(['', 'Asia/Shanghai', 'Asia/Tokyo', 'Asia/Jakarta', 'Asia/Singapore', 'UTC']);
const REGION_LABEL_KEYS = Object.freeze({ cn: 'settings.profile.region.cn', id: 'settings.profile.region.id', jp: 'settings.profile.region.jp', sg: 'settings.profile.region.sg', other: 'settings.profile.region.other' });
const TIMEZONE_LABEL_KEYS = Object.freeze({ 'Asia/Shanghai': 'settings.profile.timezone.shanghai', 'Asia/Tokyo': 'settings.profile.timezone.tokyo', 'Asia/Jakarta': 'settings.profile.timezone.jakarta', 'Asia/Singapore': 'settings.profile.timezone.singapore', 'UTC': 'settings.profile.timezone.utc' });
const regionLabel = value => (REGION_LABEL_KEYS[value] ? t(REGION_LABEL_KEYS[value]) : t('settings.profile.unset'));
const timezoneLabel = value => (TIMEZONE_LABEL_KEYS[value] ? t(TIMEZONE_LABEL_KEYS[value]) : t('settings.profile.unset'));

// 头像首字母（设计稿口径：首词首字母 + 末词首字母，如 Lina Hartono → LH；
// 单词名取前两个字符，CJK 单词名取首字）。
function initialsOf(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'AL';
  const first = (parts[0].replace(/[^\p{L}\p{N}]/gu, '')[0] || '?');
  const last = parts.length > 1 ? (parts[parts.length - 1].replace(/[^\p{L}\p{N}]/gu, '')[0] || '') : (parts[0].replace(/[^\p{L}\p{N}]/gu, '')[1] || '');
  return (first + last).toUpperCase();
}
// 壳节点（#sideUserAvatar）口径与 configureLocalDevShell 完全一致：
// 去非字母数字后取前两个字符（'Alice Chen' → 'AL'）。
function shellAvatarOf(name) {
  const cleaned = String(name || '').replace(/[^\p{L}\p{N}]/gu, '');
  return (cleaned.slice(0, 2) || 'AL').toUpperCase();
}

// ---------- createPanel(context) -> { render(root), dispose? } ----------
export function createPanel(context) {
  // 用户守卫：创建时捕获当前登录用户 id；一切异步回调落地前核对——切换
  // 用户后 stale 回调绝不覆写新用户的视图/全局用户态/保存标记。
  const userIdOf = auth => { try { return auth?.currentUser?.()?.id || null; } catch { return null; } };
  const accountAuth = 'accountAuth' in context ? context.accountAuth : context.localDevAuth;
  const ownerUserId = userIdOf(accountAuth);
  const userChanged = () => userIdOf(accountAuth) !== ownerUserId;
  const stale = () => Boolean(context.isStale && context.isStale()) || userChanged();
  const local = {
    status: 'loading',      // loading | ready | error
    error: '',
    profile: null,          // 服务器权威快照 { displayName, region, timezone }
    draft: null,            // 未保存草稿（表单权威；renderBody 从这里画，保存失败输入不丢）
    revision: 0,
    updatedAt: null,
    saving: false,
    justSaved: false,
    savedAt: null,          // 保存成功的持久标记（localStorage，按用户隔离）
    conflict: false,
    loadedOnce: false,
  };
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const rootEl = (typeof document !== 'undefined' && document.createElement) ? document.createElement('div') : null;
  if (rootEl) rootEl.setAttribute('data-settings-panel-instance', 'profile');

  // ---------- 保存成功标记（真实持久：刷新/重进面板后仍可见，再编辑消失） ----------
  // 按用户 id 隔离存储；只存服务端确认的 updatedAt/revision，不存资料正文。
  const savedMarkKey = () => (ownerUserId ? `qzcoffer-profile-saved:${ownerUserId}` : null);
  function readSavedMark() {
    const key = savedMarkKey();
    if (!key) return null;
    try {
      const raw = host().localStorage?.getItem(key);
      if (!raw) return null;
      const mark = JSON.parse(raw);
      return mark && typeof mark === 'object' && mark.updatedAt ? mark : null;
    } catch { return null; }
  }
  function writeSavedMark(mark) {
    const key = savedMarkKey();
    if (!key) return;
    try {
      if (mark) host().localStorage?.setItem(key, JSON.stringify(mark));
      else host().localStorage?.removeItem(key);
    } catch { /* 存储不可用时仅保留内存态 */ }
  }

  const optionsOf = (values, labelOf, chosen) => values.map(value =>
    `<option value="${esc(value)}"${value === chosen ? ' selected' : ''}>${esc(labelOf(value))}</option>`).join('');

  // ---------- 表单体（dirty 状态由草稿与权威快照对比得出） ----------
  function formHtml() {
    const user = accountAuth?.currentUser?.() || {};
    const saved = local.draft || local.profile || { displayName: '', region: '', timezone: '' };
    const currency = (() => { try { return context.store.getSettings().currency || 'CNY'; } catch { return 'CNY'; } })();
    const regionText = saved.region ? regionLabel(saved.region) : t('settings.profile.preview.noregion');
    return `
      <section class="hz-card" style="display:flex;flex-direction:column;gap:20px;padding:28px" data-profile-card aria-labelledby="profileMeH">
        <h2 class="hz-visually-hidden" id="profileMeH" style="min-width:0;overflow-wrap:anywhere">${esc(t('settings.profile.title'))}</h2>
        <div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap"><span class="hz-avatar hz-avatar--xl" data-profile-avatar>${esc(initialsOf(saved.displayName))}</span><span style="display:flex;flex-direction:column;gap:6px;min-width:0"><span class="title-sm" data-profile-shown style="min-width:0;overflow-wrap:anywhere">${esc(saved.displayName)}</span></span></div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:16px">
          <label class="hz-field"><span class="hz-label">${esc(t('settings.profile.name'))}</span><input class="hz-input" id="profileName" data-profile-name value="${esc(saved.displayName)}" maxlength="60" autocomplete="name"><span class="hz-hint">${esc(t('settings.profile.name.hint'))}</span></label>
          <label class="hz-field"><span class="hz-label">${esc(t('settings.profile.cofferid'))}</span><span style="display:flex;flex-wrap:wrap;align-items:flex-start;gap:8px;min-width:0"><textarea class="hz-textarea" id="profileId" rows="3" readonly aria-readonly="true" style="flex:1 1 220px;min-width:0;min-height:0;resize:none;overflow-wrap:anywhere;word-break:break-all;field-sizing:content">${esc(user.id || '')}</textarea><button class="hz-btn hz-btn--ghost hz-btn--sm" type="button" data-profile-copy style="flex:none;align-self:center">${esc(t('settings.profile.cofferid.copy'))}</button></span><span class="hz-hint">${esc(t('settings.profile.cofferid.hint'))}</span></label>
          <label class="hz-field"><span class="hz-label">${esc(t('settings.profile.email'))}</span><input class="hz-input" id="profileEmail" type="email" value="${esc(user.email || '')}" readonly aria-readonly="true"><span class="hz-hint">${esc(t('settings.profile.email.hint'))}</span></label>
          <label class="hz-field"><span class="hz-label">${esc(t('settings.profile.region'))}</span><select class="hz-select" id="profileRegion" data-profile-region>${optionsOf(PROFILE_REGIONS, regionLabel, saved.region)}</select><span class="hz-hint">${esc(t('settings.profile.region.hint'))}</span></label>
          <label class="hz-field"><span class="hz-label">${esc(t('settings.profile.timezone'))}</span><select class="hz-select" id="profileTimezone" data-profile-timezone>${optionsOf(PROFILE_TIMEZONES, timezoneLabel, saved.timezone)}</select></label>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center" data-profile-actions hidden>
          <span class="small hz-muted">${esc(t('settings.profile.dirty'))}</span>
          <button class="hz-btn hz-btn--primary" type="button" id="profileSave">${esc(local.saving ? t('settings.profile.saving') : t('settings.profile.save'))}</button>
          <button class="hz-btn hz-btn--ghost" type="button" id="profileCancel" ${local.saving ? 'disabled' : ''}>${esc(t('common.cancel'))}</button>
        </div>
        <p class="qz-formerror" role="alert" data-profile-error style="margin:0" hidden></p>
        <div class="hz-notice hz-notice--ok" role="status" data-profile-saved${local.justSaved ? '' : ' hidden'}><span>${esc(t('settings.profile.saved'))}</span></div>
      </section>
      <section class="hz-card" style="display:flex;flex-direction:column;gap:12px" data-profile-preview-card aria-labelledby="profileSeenH">
        <h2 class="heading" id="profileSeenH" style="margin:0">${esc(t('settings.profile.preview'))}</h2>
        <div class="hz-person hz-card hz-card--sunken" style="padding:14px 16px"><span class="hz-avatar" data-profile-preview-avatar>${esc(initialsOf(saved.displayName))}</span><span style="display:flex;flex-direction:column;min-width:0"><span class="hz-person__name" data-profile-preview-name style="min-width:0;overflow-wrap:anywhere">${esc(saved.displayName)}</span><span class="hz-person__sub" data-profile-preview-sub>${esc(regionText)} · ${esc(t('settings.profile.preview.paysin', { currency }))}</span></span></div>
        <span class="small hz-muted">${esc(t('settings.profile.preview.note'))}</span>
      </section>`;
  }

  function stateHtml() {
    if (local.status === 'loading') {
      return `<section class="hz-card" data-profile-loading><span class="small hz-muted">${esc(t('common.loading'))}</span></section>`;
    }
    return `<section class="hz-card" style="display:flex;flex-direction:column;gap:12px" data-profile-error-card aria-labelledby="profileErrH">
      <h2 class="heading" id="profileErrH" style="margin:0;min-width:0;overflow-wrap:anywhere">${esc(t('settings.profile.title'))}</h2>
      <p class="qz-formerror" role="alert" style="margin:0">${esc(local.error)}</p>
      <div style="display:flex;gap:10px"><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="profileRetry">${esc(t('common.refresh'))}</button></div>
    </section>`;
  }

  function renderBody() {
    if (!rootEl) return;
    if (local.status !== 'ready') { rootEl.innerHTML = stateHtml(); return; }
    rootEl.innerHTML = formHtml();
    syncDirtyState();
  }

  // ---------- DOM 收值（表单是草稿权威；收值同时落 local.draft，
  // 保存失败等路径 renderBody 重建表单时输入不丢） ----------
  function readDraft() {
    if (!rootEl) return null;
    const name = rootEl.querySelector('[data-profile-name]');
    const region = rootEl.querySelector('[data-profile-region]');
    const timezone = rootEl.querySelector('[data-profile-timezone]');
    const draft = {
      displayName: name ? String(name.value ?? '') : (local.draft?.displayName ?? local.profile?.displayName ?? ''),
      region: region ? String(region.value ?? '') : (local.draft?.region ?? local.profile?.region ?? ''),
      timezone: timezone ? String(timezone.value ?? '') : (local.draft?.timezone ?? local.profile?.timezone ?? ''),
    };
    local.draft = draft;
    return draft;
  }
  function isDirty(draft) {
    const saved = local.profile || { displayName: '', region: '', timezone: '' };
    return draft.displayName !== saved.displayName || draft.region !== saved.region || draft.timezone !== saved.timezone;
  }

  // ---------- 实时预览与动作条（不重挂表单，输入焦点不丢） ----------
  function syncDirtyState() {
    if (!rootEl || local.status !== 'ready') return;
    const draft = readDraft();
    if (!draft) return;
    const dirty = isDirty(draft);
    const actions = rootEl.querySelector('[data-profile-actions]');
    if (actions) actions.hidden = !dirty;
    const save = rootEl.querySelector('#profileSave');
    if (save) { save.disabled = local.saving; save.textContent = local.saving ? t('settings.profile.saving') : t('settings.profile.save'); }
    const cancel = rootEl.querySelector('#profileCancel');
    if (cancel) cancel.disabled = local.saving;
    // 实时预览（保存前）：预览卡与头像随输入即时更新。
    const previewName = rootEl.querySelector('[data-profile-preview-name]');
    const previewAvatar = rootEl.querySelector('[data-profile-preview-avatar]');
    const previewSub = rootEl.querySelector('[data-profile-preview-sub]');
    const shownAvatar = rootEl.querySelector('[data-profile-avatar]');
    const shownName = rootEl.querySelector('[data-profile-shown]');
    const currency = (() => { try { return context.store.getSettings().currency || 'CNY'; } catch { return 'CNY'; } })();
    const regionText = draft.region ? regionLabel(draft.region) : t('settings.profile.preview.noregion');
    if (previewName) previewName.textContent = draft.displayName;
    if (previewAvatar) previewAvatar.textContent = initialsOf(draft.displayName);
    if (previewSub) previewSub.textContent = `${regionText} · ${t('settings.profile.preview.paysin', { currency })}`;
    if (shownName) shownName.textContent = draft.displayName;
    if (shownAvatar) shownAvatar.textContent = initialsOf(draft.displayName);
    // 错误/保存成功提示随编辑消失（与设计稿 justSaved 语义一致；持久保存
    // 标记一并清除——用户开始新编辑后不再宣称「已保存」）。
    if (dirty) {
      if (local.justSaved || local.savedAt) writeSavedMark(null);
      local.justSaved = false;
      local.savedAt = null;
      local.conflict = false;
      const savedNote = rootEl.querySelector('[data-profile-saved]');
      if (savedNote) savedNote.hidden = true;
    }
  }

  function showError(message) {
    if (!rootEl) return;
    const node = rootEl.querySelector('[data-profile-error]');
    if (node) { node.textContent = String(message || ''); node.hidden = !message; }
  }

  // ---------- 全局用户态同步（真实路径：会话 + 壳节点 + 当前视图重渲染） ----------
  function syncUserName(name) {
    if (stale()) return; // 用户守卫：切换用户后绝不覆写新用户的全局用户态/壳节点
    const safe = String(name || '').trim();
    const auth = accountAuth;
    if (auth && typeof auth.updateUserName === 'function') auth.updateUserName(safe);
    // 壳上 configureLocalDevShell 维护的同一组节点（侧栏 You 区块），口径同款。
    const user = auth?.currentUser?.() || {};
    const sideName = typeof document !== 'undefined' ? document.querySelector('#sideUserName') : null;
    if (sideName) sideName.textContent = safe || user.email || t('common.demo.user');
    const sideAvatar = typeof document !== 'undefined' ? document.querySelector('#sideUserAvatar') : null;
    if (sideAvatar) sideAvatar.textContent = shellAvatarOf(safe || user.email || '');
    // 顶栏头像沿用 email 优先的既有口径（configureLocalDevShell 同款），无需改写。
  }

  // ---------- 加载（GET /api/profile；旧会话无记录 → 服务端默认值） ----------
  const aborted = () => Boolean(controller && controller.signal && controller.signal.aborted);
  async function loadProfile({ keepDraft = false } = {}) {
    if (stale()) return;
    local.status = 'loading';
    renderBody();
    // 在途 GET 去重：同一实例的重复 render（父页面重绘/快速切换）不重复发
    // 请求；回调落地时仍过 epoch/用户/abort 三重守卫。
    if (loadingPromise) return loadingPromise;
    loadingPromise = (async () => {
      try {
        const response = await fetch('/api/profile', { cache: 'no-store', headers: await context.authHeaders(), signal: controller ? controller.signal : undefined });
        // epoch 令牌 + 用户守卫 + abort 三重防护：dispose/切 tab/切用户后的
        // 迟到回调绝不写 DOM。
        if (stale() || aborted()) return;
        const data = await response.json().catch(() => ({}));
        if (stale() || aborted()) return;
        if (!response.ok) {
          local.status = 'error';
          local.error = response.status === 401
            ? t('auth.expired')
            : t('settings.profile.loadfailed', { message: String(data.message || `HTTP ${response.status}`) });
          renderBody();
          return;
        }
        const profile = data.profile && typeof data.profile === 'object' ? data.profile : {};
        local.profile = {
          displayName: String(profile.displayName ?? ''),
          region: PROFILE_REGIONS.includes(profile.region) ? profile.region : '',
          timezone: PROFILE_TIMEZONES.includes(profile.timezone) ? profile.timezone : '',
        };
        local.draft = null; // 权威刷新（首次加载/409 冲突重读）：草稿回到服务器快照
        local.revision = Number(data.revision) || 0;
        local.updatedAt = data.updatedAt || null;
        local.loadedOnce = true;
        local.status = 'ready';
        if (!keepDraft) {
          // 持久保存标记：与服务端权威核对（updatedAt 一致才显示「已保存」——
          // 其他会话改过资料后不再宣称本机保存仍然生效）。
          const mark = readSavedMark();
          local.justSaved = Boolean(mark && local.updatedAt && mark.updatedAt === local.updatedAt);
          local.savedAt = local.justSaved ? mark.updatedAt : null;
          if (mark && !local.justSaved) writeSavedMark(null);
        }
        renderBody();
      } catch (error) {
        if (stale() || aborted()) return;
        local.status = 'error';
        local.error = t('settings.profile.loadfailed', { message: String((error && error.message) || error) });
        renderBody();
      } finally {
        loadingPromise = null;
      }
    })();
    return loadingPromise;
  }
  let loadingPromise = null;

  // ---------- 保存（PUT /api/profile；409 → 重读权威 + 冲突提示） ----------
  async function save() {
    if (local.saving || local.status !== 'ready' || stale()) return;
    const draft = readDraft();
    if (!draft) return;
    if (!draft.displayName.trim()) { showError(t('settings.profile.required')); return; }
    showError('');
    local.saving = true;
    syncDirtyState();
    try {
      const response = await fetch('/api/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...(await context.authHeaders()) },
        body: JSON.stringify({ displayName: draft.displayName, region: draft.region, timezone: draft.timezone, expectedRevision: local.revision }),
        signal: controller ? controller.signal : undefined,
      });
      if (stale() || aborted()) return;
      const data = await response.json().catch(() => ({}));
      if (stale() || aborted()) return;
      if (response.status === 409) {
        // 并发冲突：服务端权威已前进。重读最新资料 + revision，双语提示用户
        // 重新修改；绝不自动重试写入（乐观锁语义）。
        local.saving = false;
        local.conflict = true;
        local.justSaved = false;
        await loadProfile();
        if (stale()) return;
        showError(t('settings.profile.conflict'));
        return;
      }
      if (!response.ok) {
        // 保存失败：草稿保留（renderBody 从 local.draft 重建表单，输入不丢），
        // revision 不推进，可直接重试。
        local.saving = false;
        renderBody();
        showError(data.message ? t('settings.profile.savefailed', { message: String(data.message) }) : t('settings.profile.savefailed', { message: `HTTP ${response.status}` }));
        return;
      }
      local.profile = { displayName: String(data.displayName ?? draft.displayName), region: PROFILE_REGIONS.includes(data.region) ? data.region : draft.region, timezone: PROFILE_TIMEZONES.includes(data.timezone) ? data.timezone : draft.timezone };
      local.draft = null; // 保存成功：草稿即权威
      local.revision = Number(data.revision) || (local.revision + 1);
      local.updatedAt = data.updatedAt || null;
      local.saving = false;
      local.justSaved = true;
      local.conflict = false;
      // 保存状态真实持久：按用户落 updatedAt（刷新后 loadProfile 与服务器
      // 权威核对一致才继续显示；其他会话改过则失效）。
      local.savedAt = local.updatedAt;
      if (local.updatedAt) writeSavedMark({ updatedAt: local.updatedAt, revision: local.revision });
      syncUserName(local.profile.displayName);
      if (stale()) return;
      renderBody();
      const savedNote = rootEl?.querySelector('[data-profile-saved]');
      if (savedNote) savedNote.hidden = false;
      // 顶栏/其他页面显示的名称同步：重渲染当前视图（各页 render 时读
      // currentUser()，真实全局用户态已更新）。
      context.refreshPages();
    } catch (error) {
      if (stale() || aborted()) return;
      local.saving = false;
      renderBody();
      showError(t('settings.profile.savefailed', { message: String((error && error.message) || error) }));
    }
  }

  function cancel() {
    // 还原未保存修改：草稿丢弃，表单回到服务器权威快照（revision 不变）。
    local.draft = null;
    local.justSaved = false;
    local.savedAt = null;
    local.conflict = false;
    writeSavedMark(null);
    renderBody();
    showError('');
  }

  async function copyId() {
    if (!rootEl) return;
    const input = rootEl.querySelector('#profileId');
    const value = input ? input.value : '';
    const clipboard = host().navigator && host().navigator.clipboard;
    try {
      if (!clipboard || typeof clipboard.writeText !== 'function' || !value) throw new Error('clipboard unavailable');
      await clipboard.writeText(value);
      if (stale()) return;
      context.toast(t('settings.profile.cofferid.copied'));
    } catch {
      if (stale()) return;
      context.toast(t('settings.profile.cofferid.copyfailed'));
    }
  }

  // ---------- 事件委托（绑定在面板自有容器；renderBody 重建子树不丢监听） ----------
  if (rootEl) {
    rootEl.addEventListener('input', event => {
      if (stale()) return;
      const target = event.target;
      if (!target) return;
      if (target.hasAttribute && target.hasAttribute('data-profile-name')) syncDirtyState();
    });
    rootEl.addEventListener('change', event => {
      if (stale()) return;
      const target = event.target;
      if (!target) return;
      if (target.hasAttribute && (target.hasAttribute('data-profile-region') || target.hasAttribute('data-profile-timezone'))) syncDirtyState();
    });
    rootEl.addEventListener('click', event => {
      if (stale()) return;
      const button = event.target.closest ? event.target.closest('button') : null;
      if (!button || button.disabled) return;
      if (button.id === 'profileSave') { save(); return; }
      if (button.id === 'profileCancel') { cancel(); return; }
      if (button.id === 'profileRetry') { loadProfile(); return; }
      if (button.hasAttribute && button.hasAttribute('data-profile-copy')) { copyId(); return; }
    });
  }

  // ---------- 面板契约：render(root) + dispose ----------
  function render(root) {
    if (!root || !rootEl || stale()) return;
    root.replaceChildren(rootEl);
    if (!local.loadedOnce) loadProfile();
    else renderBody();
  }

  function dispose() {
    if (controller) { try { controller.abort(); } catch { /* 中断失败不阻断 */ } }
    if (rootEl) rootEl.innerHTML = '';
  }

  return { render, dispose, local: { get status() { return local.status; }, get revision() { return local.revision; }, get profile() { return local.profile ? { ...local.profile } : null; } } };
}
