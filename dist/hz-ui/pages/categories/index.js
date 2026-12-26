import { libraryHtml, libraryAction } from '../transactions/library.js';
// =========================================================
// pages/categories/ — 分类与规则页（hz-ui-app.js :2377-2759 迁入）
//
// 迁移范围（本文件）：
//  - renderCofferCategories（:2377-2458 localdev 版渲染）+ renderCategories
//    （:2667-2747 legacy 版渲染，含中文弯引号 U+201C/U+201D 定界的 HTML——
//    手册 §9 要求逐字复制，不得替换直引号）。
//  - 页面局部状态（:107-111）：manageTab/categorySaving/categoryDraft/
//    cofferRuleDraft/categoryMappingDrafts/categoryConfidence/categoryDeletePending
//    全部迁页面实例 local。
//  - 保存闭环 commitCategory（:2497-2524）经 HzUI 钩子成员转发（闭包实现
//    保留，saveWithRevision + revision 回滚语义钉死 tests :234-236）。
//  - 编辑/隐藏/规则动作（beginCategoryEdit/saveCofferCategory/
//    toggleCofferCategory/beginCofferRuleEdit/saveCofferRule/
//    saveCofferCategoryMapping/deleteCofferRule/chooseManageNew）经闭包
//    HzUI 钩子转发（钩子面含 beginCategoryEdit/saveCofferCategory/
//    toggleCofferCategory；其余经 window.QingZhangHzAppPages 分发，迁移
//    控制器注入）。
//  - 页面事件（原 bindUi #categoriesBody 的 submit/input/change 委托
//    :4862-4888 与 handleAction 的 data-category-*/data-rule-*/data-manage/
//    data-mapping-* 分支 :4525-4581）迁到页面根委托。
//
// 兼容批次说明：本页渲染函数迁移后，闭包 renderCategories（renderCurrent
// map 指向）在闭包侧仍被 HzUI.switchView 分发——双轨期间闭包渲染优先
// （controller 的 legacyRender 分发点）；本页 createPage 实例已建立并
// 注册进 pageFactories，供后续批次接管。页面 local 状态与闭包变量双份，
// 动作经钩子走闭包权威（categorySaving 等以闭包为准，isCategorySaving
// 钩子读闭包值）。
//
// 模板和标签共用 Activity 的管理界面及写入动作。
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
function contextState() {
  const h = hook();
  return (h && typeof h.getState === 'function' ? h.getState() : { transactions: [], accounts: [], categories: [], rules: {}, exactRules: {}, fallbackByFlow: {}, templates: [], tags: [] }) || {};
}
function bridge() { return host().QingZhangHzAppPages || {}; }
// 页面局部草稿 → 控制器 pageLocal('categories')（HzUI 门面 getCategoryDraft/
// isCategorySaving 经 pageLocal 读；不同步会让门面读到空草稿）。
function syncPageLocal(local) {
  const router = host().QingZhangHzAppRouter;
  const pageLocal = router && router.controller && typeof router.controller.pageLocal === 'function' ? router.controller.pageLocal('categories') : null;
  if (!pageLocal || pageLocal === local) return;
  pageLocal.categoryDraft = local.categoryDraft;
  pageLocal.cofferRuleDraft = local.cofferRuleDraft;
  pageLocal.categorySaving = local.categorySaving;
  pageLocal.categoryMappingDrafts = local.categoryMappingDrafts;
  pageLocal.categoryConfidence = local.categoryConfidence;
  pageLocal.iconBusy = local.iconBusy;
}
function money(n, c) { return host().QingZhangCofferLocal.money(n, c); }
function supportsServerFeatures() {
  const holder = host().QingZhangHzAppRouter;
  const flags = holder && holder.store ? holder.store.getSyncFlags() : {};
  return Boolean(flags.localDevMode || flags.syncMode === 'cloud');
}

// ---------- 分类视觉/选项（hz-ui-app.js :40-79 / option 组件同款纯函数） ----------
function categoryIcon(name, flow) {
  return host().QingZhangCofferLocal.categoryIcon(name, flow);
}
// —— 分类图标（可选 category.icon：lucide:<slug> / custom:<单字素> / PNG 缩略图）——
// 协议与归一化唯一权威在 coffer-local-core.js（normalizeCategoryIcon /
// categoryIconMarkup），本页只负责编辑/预览/上传；持久化由 ledger-actions
// saveCategory 三态落库（页面只递交 draft.icon）。
const categoryIconNames = () => {
  const C = host().QingZhangCofferLocal;
  return C && Array.isArray(C.categoryIconNames) ? C.categoryIconNames : [];
};
function normalizeCategoryIcon(raw) {
  const C = host().QingZhangCofferLocal;
  return C && typeof C.normalizeCategoryIcon === 'function' ? C.normalizeCategoryIcon(raw) : '';
}
// 既有分类/规则行：按 flow+label 查账本里保存的 icon；未设置（非字符串/
// 空串/非法）保持 categoryIcon 的原默认，不改变旧观感。
function storedCategoryIcon(state, config, label, flow) {
  let icon = '';
  for (const category of [...(config?.categories || []), ...(state?.categories || [])]) {
    if (category && category.flow === flow && category.label === label && typeof category.icon === 'string') icon = category.icon;
  }
  return icon;
}
// 渲染槽位：有自选图标用核心 markup（lucide span / custom SVG / PNG img），
// 否则退回既有 <span class="hz-i hz-i--slug">（自动图标）。
function categoryIconHtml(label, flow, icon) {
  const C = host().QingZhangCofferLocal;
  if (C && typeof C.categoryIconMarkup === 'function') return C.categoryIconMarkup({ label, flow, icon });
  return `<span class="hz-i hz-i--${categoryIcon(label, flow)}" aria-hidden="true"></span>`;
}
function iconModeOf(icon) {
  if (typeof icon !== 'string') return 'auto';
  if (icon.startsWith('lucide:')) return 'library';
  if (icon.startsWith('custom:')) return 'custom';
  if (icon.startsWith('data:image/')) return 'upload';
  return 'auto';
}
const iconSlugOf = icon => (typeof icon === 'string' && icon.startsWith('lucide:') ? icon.slice('lucide:'.length) : '');
const isPngIcon = icon => typeof icon === 'string' && icon.startsWith('data:image/png;base64,');
// 当前模式是否有可保存的图标：auto 恒可保存（落库时不带 icon 字段，运行时
// 按 label+flow 派生）；其余模式必须已有该模式下的合法值，否则禁用保存并
// 给出可见提示（绝不把空/非法值当作用户选择提交）。
function iconDraftReady(draft) {
  if (!draft) return true;
  const mode = draft.iconMode || 'auto';
  const icon = normalizeCategoryIcon(draft.icon);
  if (mode === 'library') return Boolean(iconSlugOf(icon));
  if (mode === 'custom') return icon.startsWith('custom:');
  if (mode === 'upload') return isPngIcon(icon);
  return true;
}
function iconPreviewMarkup(draft) {
  const icon = normalizeCategoryIcon(draft && draft.icon);
  const flow = draft?.flow || 'expense';
  // 预览要显示用户刚选的图标，即使分类名尚未填写（核心 markup 在缺 label 时
  // 一律回退自动图标，所以预览给一个占位 label；icon 为空时按当前 label 派生）。
  if (icon) return categoryIconHtml('__preview__', flow, icon);
  return categoryIconHtml(draft?.label || '', flow, '');
}
function iconAreaHint(draft) {
  const mode = draft?.iconMode || 'auto';
  if (mode === 'library') {
    const slug = iconSlugOf(normalizeCategoryIcon(draft.icon));
    return slug ? `${t('cat.icon.library.hint')} · ${slug}` : t('cat.icon.library.hint');
  }
  if (mode === 'custom') {
    const text = typeof draft.iconText === 'string' ? draft.iconText : '';
    if (text && !normalizeCategoryIcon(`custom:${text}`)) return t('cat.icon.custom.invalid');
    return t('cat.icon.custom.hint');
  }
  if (mode === 'upload') return t('cat.icon.upload.hint');
  return t('cat.icon.auto.hint');
}
function iconUploadErrorText(code) {
  const key = {
    type: 'cat.icon.upload.invalidtype', empty: 'cat.icon.upload.empty', size: 'cat.icon.upload.toobig',
    decode: 'cat.icon.upload.decode', canvas: 'cat.icon.upload.canvas', large: 'cat.icon.upload.toolarge',
  }[code];
  return key ? t(key) : t('cat.icon.upload.failed');
}
// 图标编辑器（新建/编辑分类表单内）。模式按钮 data-category-icon-mode=
// auto/library/custom/upload；图标库按钮 data-category-icon-name=<slug>；
// 自定义输入 #cofferCategoryIconText；上传 #cofferCategoryIconFile；
// 预览 #cofferCategoryIconPreview / 说明 #cofferCategoryIconHint /
// 错误槽 #cofferCategoryIconError。仅当前模式的面板进入 DOM（221 个按钮
// 只在图标库模式渲染），避免每次输入都重建大列表。
function iconFieldMarkup(draft, saving) {
  const mode = draft.iconMode || 'auto';
  const icon = normalizeCategoryIcon(draft.icon);
  const modes = [['auto', 'cat.icon.auto'], ['library', 'cat.icon.library'], ['custom', 'cat.icon.custom'], ['upload', 'cat.icon.upload']];
  const activeSlug = iconSlugOf(icon);
  const customText = typeof draft.iconText === 'string' ? draft.iconText : (icon.startsWith('custom:') ? icon.slice('custom:'.length) : '');
  const disabled = saving ? ' disabled' : '';
  const libraryPanel = mode === 'library' ? `<div class="qz-icongrid" id="cofferCategoryIconLibrary" role="group" aria-label="${esc(t('cat.icon.library'))}">
      ${categoryIconNames().map((slug, index) => `<button type="button" class="qz-icongrid__item${slug===activeSlug?' is-active':''}" data-category-icon-name="${esc(slug)}" aria-pressed="${slug===activeSlug}" aria-label="${esc(slug)}" tabindex="${slug===activeSlug || (!activeSlug && index===0) ? 0 : -1}"${disabled}><span class="hz-i hz-i--${esc(slug)}" aria-hidden="true"></span></button>`).join('')}
    </div>` : '';
  const customPanel = mode === 'custom' ? `<input class="hz-input qz-icontext" id="cofferCategoryIconText" maxlength="64" value="${esc(customText)}" placeholder="🐈‍⬛" autocomplete="off" spellcheck="false" aria-label="${esc(t('cat.icon.custom'))}" aria-describedby="cofferCategoryIconHint"${disabled}>` : '';
  const uploadPanel = mode === 'upload' ? `<div class="qz-iconupload">
      <input class="qz-iconupload__file" type="file" id="cofferCategoryIconFile" accept="image/png,image/jpeg,image/webp" aria-label="${esc(t('cat.icon.upload.choose'))}" aria-describedby="cofferCategoryIconHint"${disabled}>
      <span class="qz-iconupload__ready small hz-muted" id="cofferCategoryIconReady" ${isPngIcon(icon)?'':'hidden'}>${esc(t('cat.icon.upload.ready'))}</span>
    </div>` : '';
  return `<fieldset class="qz-iconfield">
    <legend class="hz-label">${esc(t('cat.icon.label'))}</legend>
    <div class="qz-iconfield__row">
      <span class="hz-cat qz-iconpreview" id="cofferCategoryIconPreview" aria-hidden="true">${iconPreviewMarkup(draft)}</span>
      <div class="hz-seg qz-iconmodes" role="group" aria-label="${esc(t('cat.icon.label'))}">
        ${modes.map(([value, key]) => `<button type="button" class="hz-seg__item${mode===value?' is-active':''}" data-category-icon-mode="${value}" aria-pressed="${mode===value}"${disabled}>${esc(t(key))}</button>`).join('')}
      </div>
    </div>
    ${libraryPanel}${customPanel}${uploadPanel}
    <span class="hz-hint${draft.iconMode==='custom' && customText && !normalizeCategoryIcon('custom:' + customText) ? ' qz-hint--error' : ''}" id="cofferCategoryIconHint">${esc(iconAreaHint(draft))}</span>
    <p class="qz-formerror" id="cofferCategoryIconError" role="alert" ${draft.iconError?'':'hidden'}>${esc(draft.iconError||'')}</p>
  </fieldset>`;
}
function all(selector, scope) {
  const root = scope || (typeof document === 'undefined' ? null : document);
  return root && typeof root.querySelectorAll === 'function' ? Array.from(root.querySelectorAll(selector)) : [];
}
// 原地刷新（不重绘整页）：预览、模式高亮、图标库选中态、提示/错误、
// 保存按钮可用性。输入/选图标/上传完成都走这里，避免焦点与滚动位置丢失。
function refreshIconControls(local) {
  const draft = local && local.categoryDraft;
  if (!draft) return;
  const mode = draft.iconMode || 'auto';
  const preview = $('#cofferCategoryIconPreview');
  if (preview) preview.innerHTML = iconPreviewMarkup(draft);
  const hint = $('#cofferCategoryIconHint');
  if (hint) {
    hint.textContent = iconAreaHint(draft);
    const bad = Boolean(draft.iconError) || (mode === 'custom' && String(draft.iconText || '') && !normalizeCategoryIcon(`custom:${draft.iconText}`));
    if (typeof hint.classList?.toggle === 'function') hint.classList.toggle('qz-hint--error', Boolean(bad));
  }
  const error = $('#cofferCategoryIconError');
  if (error) { error.textContent = draft.iconError || ''; error.hidden = !draft.iconError; }
  for (const button of all('[data-category-icon-mode]')) {
    const active = button.dataset.categoryIconMode === mode;
    button.classList?.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
    button.disabled = Boolean(local.categorySaving);
  }
  const slug = iconSlugOf(normalizeCategoryIcon(draft.icon));
  // 图标库：roving tabindex（选中项可 Tab 进入，其余 -1），浏览器默认把
  // 方向键用于滚动，这里配合 onKeyDown 的 ←→↑↓ 单项移动。
  const libraryButtons = all('[data-category-icon-name]');
  const anchorSlug = slug && libraryButtons.some(button => button.dataset.categoryIconName === slug) ? slug : libraryButtons[0]?.dataset.categoryIconName;
  for (const button of libraryButtons) {
    const active = button.dataset.categoryIconName === slug;
    button.classList?.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
    button.setAttribute('tabindex', button.dataset.categoryIconName === anchorSlug ? '0' : '-1');
  }
  const ready = $('#cofferCategoryIconReady');
  if (ready) ready.hidden = !isPngIcon(normalizeCategoryIcon(draft.icon));
  const save = $('#cofferCategoryForm [type="submit"]');
  if (save) save.disabled = Boolean(local.categorySaving || local.iconBusy || !String(draft.label || '').trim() || !iconDraftReady(draft));
}

// —— 上传图片：浏览器实际解码 → canvas 等比缩至最长边 ≤64（小图不放大）→
// PNG → 核心 normalizeCategoryIcon 复验。几何/流水线导出供回归测试直接调用
// （浏览器路径注入真实 decode/canvas，测试注入合成替身，判定口径一致）。
const ICON_UPLOAD_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp']);
const ICON_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
const ICON_UPLOAD_MAX_SIDE = 64;
const ICON_UPLOAD_MAX_LENGTH = 32768;
export function categoryIconUploadGeometry(width, height) {
  const w = Math.floor(Number(width)), h = Math.floor(Number(height));
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  const longest = Math.max(w, h);
  const scale = longest > ICON_UPLOAD_MAX_SIDE ? ICON_UPLOAD_MAX_SIDE / longest : 1;
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)), scale };
}
function closeDecodedImage(image) {
  try { if (image && typeof image.close === 'function') image.close(); } catch { /* 释放失败不阻断 */ }
}
async function decodeIconFileInBrowser(file) {
  // 优先 createImageBitmap（浏览器真实解码，含 EXIF 方向）；老浏览器退回
  // <img> + objectURL，URL 在 finally 里撤销。
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file); } catch { /* 退回 Image 路径 */ }
  }
  if (typeof Image !== 'function' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') throw Error('decode');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = 'async';
    const loaded = new Promise((resolve, reject) => {
      image.onload = () => resolve(image);
      image.onerror = () => reject(Error('decode'));
    });
    image.src = url;
    return await loaded;
  } finally { try { URL.revokeObjectURL(url); } catch { /* 撤销失败不阻断 */ } }
}
export async function prepareCategoryIconUpload(file, dependencies = {}) {
  if (!file || typeof file !== 'object') return { ok: false, code: 'type' };
  const type = typeof file.type === 'string' ? file.type.toLowerCase() : '';
  if (!ICON_UPLOAD_TYPES.includes(type)) return { ok: false, code: 'type' };
  const size = Number(file.size);
  if (!Number.isFinite(size) || size <= 0) return { ok: false, code: 'empty' };
  if (size > ICON_UPLOAD_MAX_BYTES) return { ok: false, code: 'size' };
  const decode = dependencies.decode || decodeIconFileInBrowser;
  let image;
  try { image = await decode(file); } catch { return { ok: false, code: 'decode' }; }
  if (!image || typeof image !== 'object') return { ok: false, code: 'decode' };
  const geometry = categoryIconUploadGeometry(image.width ?? image.naturalWidth, image.height ?? image.naturalHeight);
  if (!geometry) { closeDecodedImage(image); return { ok: false, code: 'decode' }; }
  const canvasFactory = dependencies.createCanvas || (typeof document !== 'undefined' ? () => document.createElement('canvas') : null);
  if (!canvasFactory) { closeDecodedImage(image); return { ok: false, code: 'canvas' }; }
  let icon = '';
  try {
    const canvas = canvasFactory();
    if (!canvas || typeof canvas.getContext !== 'function' || typeof canvas.toDataURL !== 'function') return { ok: false, code: 'canvas' };
    canvas.width = geometry.width;
    canvas.height = geometry.height;
    const context = canvas.getContext('2d');
    if (!context || typeof context.drawImage !== 'function') return { ok: false, code: 'canvas' };
    try { if ('imageSmoothingEnabled' in context) context.imageSmoothingEnabled = true; } catch { /* 只影响观感 */ }
    try { if ('imageSmoothingQuality' in context) context.imageSmoothingQuality = 'high'; } catch { /* 只影响观感 */ }
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    icon = canvas.toDataURL('image/png');
  } catch {
    return { ok: false, code: 'canvas' };
  } finally {
    closeDecodedImage(image);
  }
  if (typeof icon !== 'string' || !icon.startsWith('data:image/png;base64,')) return { ok: false, code: 'canvas' };
  if (icon.length > ICON_UPLOAD_MAX_LENGTH) return { ok: false, code: 'large' };
  const normalized = normalizeCategoryIcon(icon);
  if (!normalized) return { ok: false, code: 'invalid' };
  return { ok: true, icon: normalized, width: geometry.width, height: geometry.height };
}
function option(value, label, selected) {
  return `<option value="${esc(value)}"${value===selected?' selected':''}>${esc(label)}</option>`;
}
function categoryOptions(flow, selected) {
  // 闭包 categoriesFor 不可直达：经桥转发（迁移控制器注入；缺席时仅空选项）。
  const b = bridge();
  const categories = (b && typeof b.categoriesFor === 'function') ? b.categoriesFor(flow, true) : [];
  const list = categories.filter(c => flow ? c.flow === flow : ['expense','income'].includes(c.flow));
  const options = list.map(c => option(c.label, c.label, selected));
  if (selected && !list.some(c => c.label === selected)) options.push(option(selected, selected, selected));
  return options.join('');
}

const flowNames = { get expense() { return t('flow.expense'); }, get income() { return t('flow.income'); }, get transfer() { return t('flow.transfer'); }, get balance() { return t('flow.balance'); } };

// ---------- renderCofferCategories（:2377-2458 模板逐字迁入） ----------
function mappingGroups(state, config) {
  const preview = host().QingZhangMappingPreview;
  const audit = host().QingZhangCategoryMigration.audit(state, config);
  const groups = new Map();
  for (const row of audit.categories) {
    if (!row.transactionCount || !['income','expense'].includes(row.sourceFlow)) continue;
    const pending = ['deferred', 'unmapped'].includes(row.status);
    if (pending || (!preview && row.status === 'mapped')) {
      groups.set(row.sourceKey, {...row, bulk:pending && !preview, entries:[]});
    }
  }
  for (const tx of state.transactions) {
    const label = preview?.original(tx.id) ?? tx.category;
    const key = tx.flow + '|' + label;
    if (preview && label !== tx.category && !groups.has(key)) {
      groups.set(key, {sourceKey:key, sourceFlow:tx.flow, sourceCategory:label, effectiveCategory:tx.category, entries:[]});
    }
    const group = groups.get(key);
    if (!group) continue;
    group.entries.push(tx);
    if (preview?.decision(tx.id) != null) group.reviewed = (group.reviewed || 0) + 1;
    else if (preview && (tx.needsReview || label===tx.category || host().QingZhangCategoryMigration.needsBusinessReview(tx))) group.remaining=(group.remaining||0)+1;
  }
  return [...groups.values()].filter(row => row.entries.length)
    .sort((a,b) => Number(Boolean(b.bulk)) - Number(Boolean(a.bulk)) || a.sourceCategory.localeCompare(b.sourceCategory,'zh-CN'));
}

function referenceActionLabel(confirmed, automatic) {
  const en = T().lang() === 'en';
  if (confirmed) return en ? 'Confirmed' : '已确认';
  if (automatic) return en ? 'Save change' : '保存修改';
  return en ? 'Confirm entry' : '确认此笔';
}

const referencesPerPage = 20;
function mappingEntries(row, local, targets, accounts) {
  const en = T().lang() === 'en';
  const preview = host().QingZhangMappingPreview;
  const entries = row.entries.slice().sort((a,b) => String(b.date).localeCompare(String(a.date)) || String(b.time || '').localeCompare(String(a.time || '')) || String(a.id).localeCompare(String(b.id)));
  const pages = Math.ceil(entries.length / referencesPerPage);
  const page = Math.min(local.referencePage, pages - 1);
  const confirmed = row.reviewed || 0;
  const targetsList = targets.map(c => c.label);
  const suggested = row.effectiveCategory !== row.sourceCategory && targetsList.includes(row.effectiveCategory) ? row.effectiveCategory : '';
  const instructions = suggested
    ? (en ? 'This category is already mapped. You can change individual entries.' : '此分类已有映射，可按需修改单笔交易。')
    : (en ? 'Choose a category for each entry that needs review.' : '请为待核对的交易逐笔选择分类。');
  return `<section class="qz-mapping-entries" aria-label="${en?'Referenced transactions':'引用交易明细'}">
    <p class="small hz-muted">${instructions} ${preview ? (en ? `Reviewed ${confirmed} of ${entries.length} in this tab. Choices survive refresh while the ledger version is unchanged.` : `本页已确认 ${confirmed} / ${entries.length} 笔。选择仅保留在此标签页，账本版本相同时刷新可继续。`) : ''}</p>
    ${entries.slice(page*referencesPerPage,(page+1)*referencesPerPage).map(tx => {
      const id = String(tx.id);
      const decision = preview?.decision(id);
      const saved = decision === '' ? row.sourceCategory : decision;
      const selected = local.referenceDrafts.get(id) ?? saved ?? (suggested || local.categoryMappingDrafts[row.sourceKey]?.target || '');
      const autoTarget = suggested && !tx.needsReview && !host().QingZhangCategoryMigration.needsBusinessReview(tx) ? suggested : '';
      const unchanged = selected === (saved ?? autoTarget);
      const name = tx.merchant || tx.description || (en?'Unnamed transaction':'未记录商户');
      const account = accounts.get(tx.accountId) || tx.account;
      const subtitle = [tx.date, (tx.time || '').match(/(?:[T ]|^)(\d{2}:\d{2})/)?.[1], account, tx.source].filter(Boolean).join(' · ');
      return `<article class="qz-mapping-entry" data-reference-entry="${esc(id)}">
        <div><strong>${esc(name)}</strong><div class="small hz-muted">${esc(subtitle)}</div>
        ${[...new Set([tx.description,tx.item,tx.note].filter(v => v && v !== name))].map(v => `<div class="small">${esc(v)}</div>`).join('')}
        <span class="small hz-muted">${en?'Original category':'旧分类'} · ${esc(row.sourceCategory)}</span></div>
        <strong class="qz-mapping-amount">${esc(money(tx.amount,tx.currency))}</strong>
        <div class="qz-mapping-choice"><select class="hz-select" aria-label="${en?'New category':'新分类'} · ${esc(name)}" data-reference-target="${esc(id)}">
        ${option('',en?'Choose a category':'选择新分类',selected)}
        ${targetsList.map(label=>option(label,label,selected)).join('')}</select>
        <button type="button" class="hz-btn hz-btn--secondary hz-btn--sm" data-reference-confirm="${esc(id)}" data-auto-target="${esc(autoTarget)}" ${!selected || unchanged || local.categorySaving?'disabled':''}>${referenceActionLabel(selected===saved && saved!=null, autoTarget)}</button></div></article>`;
    }).join('')}
    ${pages>1 ? `<nav class="qz-mapping-pager" aria-label="${en?'Transaction pages':'交易明细分页'}"><button class="hz-textbtn" type="button" data-reference-page="${page-1}" ${page===0?'disabled':''}>${en?'Previous':'上一页'}</button><span>${page+1} / ${pages}</span><button class="hz-textbtn" type="button" data-reference-page="${page+1}" ${page+1>=pages?'disabled':''}>${en?'Next':'下一页'}</button></nav>` : ''}
    <p class="qz-formerror" role="alert" ${local.referenceError?'':'hidden'}>${esc(local.referenceError)}</p>
  </section>`;
}

function renderCofferCategoriesBody(local) {
  const body = $('#categoriesBody');
  if (!body) return;
  const L = host().QingZhangLedger;
  const state = contextState();
  const config = (bridge().config) || {};
  const categoryView = (label, flow) => {
    const CM = host().QingZhangCategoryMigration;
    return CM ? CM.resolve({label, flow}, config, state.categories) : { effectiveCategory: label, status: '' };
  };
  const newRuleButton = $('#newCategory');
  if (newRuleButton) newRuleButton.disabled = local.categorySaving;
  const b = bridge();
  const categoriesFor = (flow, includeHidden) => (b && typeof b.categoriesFor === 'function') ? b.categoriesFor(flow, includeHidden) : [];
  const categories = categoriesFor(null, true).filter(c => ['expense','income'].includes(c.flow));
  const exact = Object.entries(state.exactRules || {}).map(([match, category]) => {
    const flow = [...state.categories, ...(config.categories||[])].find(c => c.label === category)?.flow || 'expense';
    return { match, category, flow, view:categoryView(category, flow), kind:'Exact shop', ruleKind:'merchant' };
  });
  const learned = Object.entries(state.rules || {}).map(([match, category]) => {
    const flow = [...state.categories, ...(config.categories||[])].find(c => c.label === category)?.flow || 'expense';
    return { match, category, flow, view:categoryView(category, flow), kind:'Keyword', ruleKind:'keyword' };
  });
  const rules = [...exact, ...learned].map(rule => ({ ...rule, disabled: Boolean(state.disabledRules?.[rule.ruleKind]?.[rule.match] === true) }));
  const C = host().QingZhangCofferLocal;
  const owner = host().QingZhangHzAppRouter?.store?.getSyncFlags?.()?.currentUserId ?? host().QingZhangAuth?.currentUser?.()?.id;
  const scope = host().QingZhangMappingPreview ? hook()?.getRevision?.() : null;
  if (owner !== local.referenceOwner || scope !== local.referenceScope) {
    local.referenceKey = '';
    local.referenceDrafts.clear();
    local.referenceError = '';
    local.referenceOwner = owner;
    local.referenceScope = scope;
  }
  const mappingRows = host().QingZhangMappingPreview ? mappingGroups(state,config) : [];
  const accounts = new Map((state.accounts || []).map(account => [account.id,account.name]));
  const rd = local.cofferRuleDraft;
  const d = local.categoryDraft;
  const categorySaving = local.categorySaving;
  body.innerHTML = `
    ${rd ? `<section class="hz-card hz-pop-in" id="cofferRuleForm" style="display:flex;flex-direction:column;gap:14px;border-color:var(--brand)" aria-label="${rd.originalKey?esc(t('cat.editrule')):esc(t('cat.newrule2'))}">
      <span class="heading">${rd.originalKey?t('cat.editrule'):t('cat.newrule2')}</span>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr));gap:12px;align-items:end">
        <label class="hz-field"><span class="hz-label">${T().lang()==='en'?'Match type':'匹配方式'}</span><select class="hz-select" id="cofferRuleKind" ${categorySaving?'disabled':''}>${option('merchant',T().lang()==='en'?'Exact shop name':'完整商户名称',rd.kind)}${option('keyword',T().lang()==='en'?'Keyword in entry details':'记录内容包含关键词',rd.kind)}</select></label>
        <label class="hz-field"><span class="hz-label">${T().lang()==='en'?'When the shop name has':'完整商户名称或记录关键词'}</span><input class="hz-input" id="cofferRuleMatch" maxlength="100" value="${esc(rd.match)}" placeholder="${T().lang()==='en'?'For example: MEITUAN':'例如：美团'}" ${categorySaving?'disabled':''}></label>
        <label class="hz-field"><span class="hz-label">${T().lang()==='en'?'Sort it as':'分类为'}</span><select class="hz-select" id="cofferRuleCategory" ${categorySaving?'disabled':''}>${categoryOptions(null, rd.category)}</select></label>
        <label class="hz-field"><span class="hz-label">${T().lang()==='en'?'And':'以及'}</span><select class="hz-select" id="cofferRuleScope" disabled><option>${T().lang()==='en'?'Keep it private':'仅自己可见'}</option></select></label>
      </div>
      <span class="small hz-muted">${T().lang()==='en'?'Exact shop names match the whole merchant. Keywords match text anywhere in the entry. Saving never reclassifies existing entries.':'完整商户名称要求整条匹配；关键词匹配记录中任意位置的文本。保存不会改动已有交易的分类。'}</span>
      <p class="qz-formerror" id="cofferRuleError" role="alert" ${rd.error?'':'hidden'}>${esc(rd.error||'')}</p>
      <div style="display:flex;gap:10px"><button class="hz-btn hz-btn--primary" id="cofferRuleSave" type="button" ${categorySaving||!rd.match.trim()?'disabled':''}>${categorySaving?t('mm.form.saving'):(T().lang()==='en'?'Save rule':'保存规则')}</button><button class="hz-btn hz-btn--ghost" id="cofferRuleCancel" type="button" ${categorySaving?'disabled':''}>${t('common.cancel')}</button></div>
    </section>` : ''}
    ${mappingRows.length ? `<section class="hz-card" id="categoryMappingChoices" style="padding:18px 20px" aria-labelledby="categoryMappingHeading">
      <h2 class="heading" id="categoryMappingHeading">${T().lang()==='en'?'Category mapping':'旧分类映射'}</h2>
      <p class="small hz-muted" style="margin:0">${T().lang()==='en'?'Open the transaction count to review individual entries.':'点击交易引用数，可查看明细并逐笔确认分类。'}</p>
      <div style="display:flex;flex-direction:column">${mappingRows.map(row => {
        // 单层目标列表：核心 categoryMappingTargets 目前仍把「退款」排除在
        // 映射目标外（模型侧待移除）；退款恢复为可见的普通 income 单层分类，
        // 这里在读取端补回（可见、未隐藏时才补），使旧「退款」记录可原样
        // 映射到退款而不被改成普通其他收入。
        const baseTargets = C.categoryMappingTargets(config,row.sourceFlow,state.categories);
        const refund = row.sourceFlow === 'income' ? categoriesFor('income', true).find(c => c.label === '退款') : null;
        const targets = refund && !refund.hidden && !baseTargets.some(c => c.label === '退款') ? [...baseTargets, refund] : baseTargets;
        return `<div data-mapping-row="${esc(row.sourceKey)}" class="qz-mapping-grid">
          <div><strong>${esc(row.sourceCategory)}</strong> <small class="hz-muted">${esc(flowNames[row.sourceFlow])}</small>${row.remaining || row.needsChoice ? `<div class="qz-mapping-required">${row.remaining ? (T().lang()==='en'?`${row.remaining} entries need individual review`:`${row.remaining} 笔需逐笔确认`) : (T().lang()==='en'?'Choose a category for linked items':'其他引用需指定新分类')}</div>` : ''}<button type="button" ${row.entries.length?'':'hidden'} class="hz-textbtn qz-reference-toggle" data-reference-toggle="${esc(row.sourceKey)}" aria-expanded="${local.referenceKey===row.sourceKey}">${esc(T().lang()==='en'?`${row.entries.length} entries use it`:`${row.entries.length} 笔交易引用`)} ${local.referenceKey===row.sourceKey?'▴':'▾'}</button>${row.reviewed ? `<small class="hz-muted">${T().lang()==='en'?'Confirmed':'已确认'} ${row.reviewed} / ${row.entries.length}</small>` : ''}</div>
          <span class="small hz-muted">${row.effectiveCategory!==row.sourceCategory?'→ '+esc(row.effectiveCategory):(T().lang()==='en'?'Choose per transaction':'逐笔选择分类')}</span>
          ${local.referenceKey===row.sourceKey ? mappingEntries(row,local,targets,accounts) : ''}
        </div>`;
      }).join('')}</div>

    </section>` : ''}
    <div class="hz-pair">
      <section class="hz-card hz-card--flush" aria-labelledby="cofferRulesHeading">
        <div style="display:flex;justify-content:space-between;align-items:center;padding:18px 22px 8px;gap:12px;flex-wrap:wrap"><h2 class="heading" id="cofferRulesHeading">${T().lang()==='en'?'Your sorting rules':'我的分类规则'}</h2><span class="small hz-muted">${T().lang()==='en'?"Rules run before Coffer's own sorting":'我的规则优先于内置分类'}</span></div>
        <div class="hz-rows" role="table" aria-label="${T().lang()==='en'?'Sorting rules':'分类规则'}" style="--cols:minmax(0,1.2fr) minmax(0,1.4fr) 52px auto;--cols-phone:minmax(0,1fr) minmax(0,1fr) auto;border:0;border-radius:0">
          <div class="hz-rows__head" role="row"><span role="columnheader">${T().lang()==='en'?'When the shop name has':'完整商户名称或记录关键词'}</span><span role="columnheader">${T().lang()==='en'?'Sort it as':'分类为'}</span><span role="columnheader">${T().lang()==='en'?'On':'启用'}</span><span role="columnheader">${T().lang()==='en'?'Actions':'操作'}</span></div>
          ${rules.length ? rules.map(rule => `<div class="hz-rows__row" role="row" data-rule-row="${esc(rule.ruleKind)}|${esc(rule.match)}"><span role="cell" class="hz-rows__cell"><code style="font:600 14px/20px var(--font-sans);padding:3px 8px;border-radius:6px;background:var(--surface-sunken)">${esc(rule.match)}</code><span class="small hz-muted" style="display:block">${rule.kind}</span></span><span role="cell" class="hz-rows__cell"><span class="qz-ruleicon">${categoryIconHtml(rule.category, rule.flow, storedCategoryIcon(state, config, rule.category, rule.flow))}</span>${esc(rule.category)}${rule.view.effectiveCategory !== rule.category ? `<span class="small hz-muted"> → ${esc(rule.view.effectiveCategory)}</span>` : ''}</span><span role="cell"><input class="hz-switch" type="checkbox" data-rule-toggle="${esc(rule.match)}" data-rule-kind="${rule.ruleKind}" ${rule.disabled?'':'checked'} ${categorySaving?'disabled':''} aria-label="${esc(rule.disabled?(T().lang()==='en'?`Rule for ${rule.match} is off`:`${rule.match} 的规则已停用`):(T().lang()==='en'?`Rule for ${rule.match} is on`:`${rule.match} 的规则已启用`))}"></span><span role="cell" style="display:flex;gap:4px;white-space:nowrap"><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-rule-edit="${esc(rule.match)}" data-rule-kind="${rule.ruleKind}" ${categorySaving?'disabled':''}>${t('common.edit')}</button><button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-rule-delete="${esc(rule.match)}" data-rule-kind="${rule.ruleKind}" ${categorySaving?'disabled':''}>${t('common.delete')}</button></span></div>`).join('') : `<div class="hz-empty" style="border:0">${T().lang()==='en'?'No personal sorting rules yet.':'还没有自己的分类规则。'}</div>`}
        </div>
      </section>
      <div style="display:flex;flex-direction:column;gap:16px">
        <section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="cofferModelHeading">
          <h2 class="heading" id="cofferModelHeading">${T().lang()==='en'?'How Coffer sorts the rest':'其余交易如何分类'}</h2>
          <p class="small" style="color:var(--ink)">${T().lang()==='en'?"Coffer's own sorting model reads the shop name, amount and time, and learns from every correction you make. Your corrections tune your own sorting only; they are never used to train it for anyone else.":'内置分类模型读取商户名称、金额与时间，并从你的每次纠正中学习。你的纠正只调整你自己的分类，不会被用来训练给其他任何人。'}</p>
          <label class="hz-field" style="gap:8px"><span style="display:flex;justify-content:space-between"><span class="label">${T().lang()==='en'?"Ask me when it's less sure than":'把握低于此值时询问我'}</span><strong id="cofferConfidenceValue">${local.categoryConfidence}%</strong></span><input class="hz-range" id="cofferConfidence" type="range" min="50" max="95" step="1" value="${local.categoryConfidence}" style="--fill:${Math.round((local.categoryConfidence-50)/45*100)}%" aria-label="${T().lang()==='en'?'Confidence threshold':'把握阈值'}"><span class="hz-hint" id="cofferConfidenceHint">${T().lang()==='en'?`Saved. New imports at ${Math.round((b.classifier?.threshold||0.82)*100)}% confidence or above are auto-confirmed; refunds and fund/mortgage entries always need review.`:`已保存。新导入的记录把握达到 ${Math.round((b.classifier?.threshold||0.82)*100)}% 及以上会自动确认；退款与基金/房贷记录始终需要人工核对。`}</span><p class="qz-formerror" id="cofferConfidenceError" role="alert" hidden></p></label>
        </section>
        <section class="hz-card" style="display:flex;flex-direction:column;gap:10px" aria-labelledby="cofferCategoriesHeading">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h2 class="heading" id="cofferCategoriesHeading">${t('cat.manage')}</h2><button class="hz-textbtn" id="cofferAddCategory" type="button" ${categorySaving?'disabled':''}>${T().lang()==='en'?'Add a category':'新建分类'}</button></div>
          ${d ? `<form class="hz-pop-in" id="cofferCategoryForm" style="display:flex;flex-direction:column;gap:12px;padding:12px 0;border-top:1px solid var(--line)" novalidate>
            <span class="heading">${d.key?t('cat.editcat'):t('cat.new')}</span>
            <label class="hz-field"><span class="hz-label">${t('cat.flowtype')}</span><select class="hz-select" name="flow" ${d.key?'disabled':''}>${option('expense',t('flow.expense'),d.flow)}${option('income',t('flow.income'),d.flow)}</select></label>
            <label class="hz-field"><span class="hz-label">${T().lang()==='en'?'Category name':'分类名称'}</span><input class="hz-input" name="label" maxlength="40" required value="${esc(d.label)}" placeholder="${T().lang()==='en'?'For example: Cycling':'例如：骑行'}"></label>
            <label class="hz-field"><span class="hz-label">${T().lang()==='en'?'Sorting keywords (comma separated, optional)':'自动分类关键词（逗号分隔，选填）'}</span><input class="hz-input" name="keywords" value="${esc(d.keywords)}"></label>
            <input type="hidden" name="color" value="${esc(d.color)}"><input type="hidden" name="description" value="${esc(d.description)}">
            ${iconFieldMarkup(d, categorySaving)}
            <p class="small hz-muted" style="margin:0">${T().lang()==='en'?'Renaming updates matching entries, personal rules and templates. Hidden categories leave the entry picker and automatic suggestions, but your personal rules can still use them.':'重命名会同步更新匹配的交易、个人规则与模板。隐藏的分类不再出现在选择器与自动建议里，但个人规则仍可使用。'}</p>
            <p class="qz-formerror" id="cofferCategoryError" role="alert" ${d.error?'':'hidden'}>${esc(d.error||'')}</p>
            <div style="display:flex;gap:10px"><button class="hz-btn hz-btn--primary" type="submit" ${categorySaving||local.iconBusy||!d.label.trim()||!iconDraftReady(d)?'disabled':''}>${categorySaving?t('mm.form.saving'):(T().lang()==='en'?'Save category':'保存分类')}</button><button class="hz-btn hz-btn--ghost" id="cofferCategoryCancel" type="button" ${categorySaving?'disabled':''}>${t('common.cancel')}</button></div>
          </form>` : ''}
          <div style="display:flex;flex-wrap:wrap;gap:8px" id="cofferCategoryChips">
            ${categories.map(c => `<span class="hz-chip${c.hidden?' hz-muted':''}" style="cursor:default${c.hidden?';opacity:.65':''}" data-category-key="${esc(L.keyOf(c))}">${categoryIconHtml(c.label,c.flow,storedCategoryIcon(state,config,c.label,c.flow))}${esc(c.label)}${c.hidden?` · ${t('status.hidden')}`:''}<button class="hz-textbtn" type="button" data-category-edit="${esc(L.keyOf(c))}" aria-label="${esc(t('filter.selectmerchant.edit', {merchant: c.label}))}" ${categorySaving?'disabled':''}><span class="hz-i hz-i--pencil hz-i--sm" aria-hidden="true"></span></button><button class="hz-textbtn" type="button" data-category-hide="${esc(L.keyOf(c))}" aria-label="${c.hidden?t('common.show'):t('common.hide')} ${esc(c.label)}" ${categorySaving?'disabled':''}><span class="hz-i hz-i--${c.hidden?'eye':'eye-off'} hz-i--sm" aria-hidden="true"></span></button></span>`).join('')}
          </div>
          <span class="small hz-muted">${T().lang()==='en'?'Communities keep their own categories, so your choices here never change a shared ledger.':'社区（组织）使用各自独立的分类，这里的改动不会影响共享账本。'}</span>
          <p class="qz-formerror" id="cofferCategorySaveError" role="alert" hidden></p>
        </section>
      </div>
    </div>
    <details class="hz-card"><summary>${esc(t('cat.templates'))} · ${esc(t('cat.tags'))}</summary>
      ${libraryHtml(state)}
    </details>`;
}

// ---------- renderCategories（:2667-2747 legacy 版） ----------
function renderCategoriesBody(local) {
  if (supportsServerFeatures()) { renderCofferCategoriesBody(local); return; }
  const body = $('#categoriesBody');
  if (!body) return;
  const L = host().QingZhangLedger;
  const state = contextState();
  const b = bridge();
  const categoriesFor = (flow, includeHidden) => (b && typeof b.categoriesFor === 'function') ? b.categoriesFor(flow, includeHidden) : [];
  const tabs = [['categories', t('cat.singlelevel')],['tags', t('cat.tags')],['templates', t('cat.templates')],['rules', t('cat.rules')]];
  body.innerHTML = `
    <div class="hz-seg" role="radiogroup" aria-label="${t('cat.manage')}">
      ${tabs.map(([v,n]) => `<button class="hz-seg__item${local.manageTab===v?' is-active':''}" type="button" role="radio" aria-checked="${local.manageTab===v}" data-manage="${v}">${n}</button>`).join('')}
    </div>
    ${local.manageTab==='categories' ? `<label class="qz-field" style="max-width:260px"><span class="qz-label">${t('cat.flowtype')}</span><select class="hz-select" id="categoryFlow"><option value="expense">${t('cat.flowtype.expense')}</option><option value="income">${t('cat.flowtype.income')}</option><option value="transfer">${t('cat.flowtype.transfer')}</option></select></label>` : ''}
    <div class="qz-viewbody" id="manageContent"></div>`;
  const flow = $('#categoryFlow')?.value || 'expense';
  const content = $('#manageContent');
  if (!content) return;
  if (local.manageTab === 'categories') {
    // 单层分类：一个扁平列表，按资金方向（上方 categoryFlow 选择）展示；
    // 旧数据即使带 parent 也一律忽略——每个具体分类独立成行，绝不按旧
    // 父级归并卡片。
    const list = categoriesFor(flow, true);
    content.innerHTML = list.length ? `<section class="hz-card" style="padding:18px 20px 8px" aria-label="${esc(flowNames[flow]||flow)}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding-bottom:10px">
          <h2 class="heading">${esc(flowNames[flow]||flow)} · ${esc(t('cat.singlelevel'))}</h2>
        </div>
        ${list.map(c => `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 0;border-top:1px solid var(--line)">
          <div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:2px">
            <strong style="font:600 15px/20px var(--font-sans);display:flex;align-items:center;gap:8px"><i style="width:12px;height:12px;border-radius:4px;background:${categoryColor(c)}"></i>${esc(c.label)}${c.hidden?` <span class="hz-status hz-status--neutral">${t('status.hidden')}</span>`:''}</strong>
            <span class="small hz-muted">${state.transactions.filter(txn=>txn.category===c.label&&txn.flow===c.flow).length} ${T().lang()==='en'?'entries':'笔'}${c.hidden?` · ${t('status.hidden')}`:''}${(c.keywords||[]).length?` · ${esc(t('cat.keywords', {words: c.keywords.join('、')}))}`:''}</span>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-category-edit="${esc(L.keyOf(c))}">${t('common.edit')}</button>
            <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-category-hide="${esc(L.keyOf(c))}">${c.hidden?t('common.show'):t('common.hide')}</button>
            <button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-category-delete="${esc(L.keyOf(c))}">${t('common.delete')}</button>
          </div>
        </div>`).join('')}
      </section>` : `<div class="qz-empty">${t('cat.empty')}</div>`;
  } else if (local.manageTab === 'tags') {
    const tags = [...new Set([...state.tags, ...state.transactions.flatMap(txn => txn.tags)])];
    content.innerHTML = `<p class="small hz-muted" style="margin:0">${t('cat.tags.note')}</p>
      ${tags.length ? `<section class="hz-card hz-card--flush" style="padding:2px 20px">${tags.map(tag => `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 0;border-top:1px solid var(--line)">
        <div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:2px">
          <strong style="font:600 15px/20px var(--font-sans)">${esc(tag)}</strong>
          <span class="small hz-muted">${esc(t('common.transactions', {n: state.transactions.filter(txn=>txn.tags.includes(tag)).length}))}</span>
        </div>
        <div style="display:flex;gap:6px">
          <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-tag-edit="${esc(tag)}">${t('common.rename')}</button>
          <button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-tag-delete="${esc(tag)}">${t('cat.removedtag')}</button>
        </div>
      </div>`).join('')}</section>` : `<div class="qz-empty">${t('cat.tags.empty')}</div>`}`;
  } else if (local.manageTab === 'templates') {
    content.innerHTML = `<p class="small hz-muted" style="margin:0">${t('cat.templates.note')}</p>
      ${state.templates.length ? `<section class="hz-card hz-card--flush" style="padding:2px 20px">${state.templates.map(tpl => `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 0;border-top:1px solid var(--line)">
        <div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:2px">
          <strong style="font:600 15px/20px var(--font-sans)">${esc(tpl.name)}</strong>
          <span class="small hz-muted">${esc(flowNames[tpl.entry.flow]||'')} · ${esc(tpl.entry.category)} · ${money(Math.abs(tpl.entry.amount), tpl.entry.currency)}</span>
        </div>
        <div style="display:flex;gap:6px">
          <button class="hz-btn hz-btn--primary hz-btn--sm" type="button" data-template-use="${esc(tpl.id)}">${t('side.new')}</button>
          <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-template-edit="${esc(tpl.id)}">${T().lang()==='en'?'Edit template':'编辑模板'}</button>
          <button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-template-delete="${esc(tpl.id)}">${t('common.delete')}</button>
        </div>
      </div>`).join('')}</section>` : `<div class="qz-empty">${t('cat.templates.empty')}</div>`}`;
  } else {
    const exact = Object.entries(state.exactRules||{}).map(([name, category]) => ({kind:'merchant', name, category}));
    const keywords = Object.entries(state.rules||{}).map(([name, category]) => ({kind:'keyword', name, category}));
    content.innerHTML = `<p class="small hz-muted" style="margin:0">${t('cat.rules.note')}</p>
      ${(exact.length+keywords.length) ? `<section class="hz-card hz-card--flush" style="padding:2px 20px">${[...exact, ...keywords].map(rule => `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 0;border-top:1px solid var(--line)">
        <div style="flex:1;min-width:200px;display:flex;flex-direction:column;gap:2px">
          <strong style="font:600 15px/20px var(--font-sans);font-family:var(--font-sans)">${esc(rule.name)}</strong>
          <span class="small hz-muted">${rule.kind==='merchant'?t('cat.matchtype.merchant'):t('cat.matchtype.keyword')} → ${esc(rule.category)}</span>
        </div>
        <div style="display:flex;gap:6px">
          <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-rule-edit="${esc(rule.name)}" data-rule-kind="${rule.kind}">${t('common.edit')}</button>
          <button class="hz-btn hz-btn--ghost hz-btn--danger hz-btn--sm" type="button" data-rule-delete="${esc(rule.name)}" data-rule-kind="${rule.kind}">${t('common.delete')}</button>
        </div>
      </div>`).join('')}</section>` : `<div class="qz-empty">${t('cat.rules.empty')}</div>`}`;
  }
}
function categoryColor(c) {
  const palette = ['var(--chart-1)','var(--chart-2)','var(--chart-3)','var(--chart-4)','var(--chart-5)'];
  if (c?.color && /^#[0-9a-f]{6}$/i.test(c.color)) return c.color;
  // 单层：颜色只按具体分类名派生，不再借用旧父级。
  const name = c?.label || '';
  return palette[[...name].reduce((n,ch)=>n+ch.charCodeAt(0),0)%palette.length];
}

// ---------- createPage（手册 §1.3 工厂签名） ----------
export function createPage(context) {
  // 页面局部状态（hz-ui-app.js:107-111 迁入；categoryConfidence :110）。
  // 兼容批次：HzUI 钩子 getCategoryDraft/isCategorySaving 读闭包值——本页
  // 实例字段与闭包双份，动作经钩子走闭包权威。
  const local = {
    manageTab: 'categories',
    referenceKey: '', referencePage: 0, referenceDrafts: new Map(), referenceError: '',
    categorySaving: false,
    categoryDraft: null,
    cofferRuleDraft: null,
    categoryMappingDrafts: {},
    categoryDeletePending: false,
    categoryConfidence: Math.round(.82 * 100),
    // 上传图片在途（解码/缩放）；在途时禁用保存与模式切换（防旧结果覆盖）。
    iconBusy: false,
  };
  let disposed = false;
  let renderVersion = 0;
  const cleanups = [];
  // 内联错误跨重绘存活（评审修复）：commitConfidence/toggleRuleEnabled 失败
  // 时 finally 会整段重绘 #categoriesBody，直接写 DOM 的错误节点会被抹掉。
  // 错误暂存在页面实例，重绘末尾（同一同步任务内，无闪烁）重新落回错误槽；
  // 下一次对应动作发起时清除。页面 dispose 后不再写任何 DOM（disposed 守卫）。
  const inlineErrors = { confidence: '', ruleToggle: '' };

  // ---------- 页面动作（store 权威 + 统一 committer 写通道） ----------
  // 分类新增/改名不再经闭包 saveCofferCategory（闭包 state 与 store 双份
  // 不同步会造成假成功/覆盖）：草稿在 local，提交经 b.saveCategory →
  // ledger-actions.saveCategory → commitLedgerAction（expectedRevision →
  // 服务端真实 revision → 共同提交门；失败保持 before，草稿保留）。
  function savedThresholdPercent() {
    const value = contextState().classifierSettings?.threshold;
    return typeof value === 'number' && Number.isFinite(value) && value >= .5 && value <= .95 ? Math.round(value * 100) : 82;
  }
  function errorAt(selector, message) {
    const el = $(selector);
    if (!el) return;
    el.textContent = message || '';
    el.hidden = !message;
  }
  // 失败文案双语：409（REVISION_CONFLICT）的服务端 message 是中文原文，
  // 分类页内联展示按当前语言走 cat.stale；其余错误保留原文（校验文案等）。
  function failureText(error) {
    if (error && error.code === 'REVISION_CONFLICT') return t('cat.stale');
    return (error && error.message) || t('cat.save.failed');
  }
  // 重绘后恢复暂存的内联错误（renderCofferCategoriesBody 会重建整段 DOM）。
  function applyInlineErrors() {
    if (disposed) return;
    if (inlineErrors.confidence) errorAt('#cofferConfidenceError', inlineErrors.confidence);
    if (inlineErrors.ruleToggle) errorAt('#cofferCategorySaveError', inlineErrors.ruleToggle);
  }
  function beginCategoryEdit(key = '') {
    if (local.categorySaving) return;
    cancelPendingIconUpload();
    const L = host().QingZhangLedger;
    const state = contextState();
    const config = bridge().config || {};
    let c = null;
    if (key) {
      c = [...state.categories,...(config.categories || [])].find(item => L.keyOf(item) === key && ['expense','income'].includes(item.flow));
      if (!c) return;
    }
    // 既有 icon 反推模式并回填（编辑不丢/不误清自选图标）。账本里的值若
    // 未通过核心规范化（旧数据/坏值），按"自动"处理，避免打开表单就卡在
    // 不可保存的空模式上。
    const storedIcon = normalizeCategoryIcon(c?.icon);
    local.categoryDraft = c
      ? {
        key: L.keyOf(c), flow: c.flow, label: c.label, keywords: (c.keywords || []).join(', '), color: c.color || '#719778', description: c.description || '', error: '',
        icon: storedIcon, iconMode: storedIcon ? iconModeOf(storedIcon) : 'auto',
        iconText: storedIcon.startsWith('custom:') ? storedIcon.slice('custom:'.length) : '',
        iconError: '',
      }
      : {
        key: '', flow: 'expense', label: '', keywords: '', color: '#719778', description: '', error: '',
        icon: '', iconMode: 'auto', iconText: '', iconError: '',
      };
    syncPageLocal(local);
    renderCofferCategoriesBody(local);
    $('#cofferCategoryForm [name="label"]')?.focus();
  }
  // 切模式/关闭/切对象/撤销都会让在途上传的结果作废：seq 只增不减，异步
  // 回调捕获发起时的 seq，完成后 seq 不等则丢弃（不覆盖新草稿/新对象）。
  let iconUploadSeq = 0;
  function cancelPendingIconUpload() {
    iconUploadSeq += 1;
    local.iconBusy = false;
  }
  function closeCategoryDraft() {
    cancelPendingIconUpload();
    local.categoryDraft = null;
    syncPageLocal(local);
    renderCofferCategoriesBody(local);
  }
  // 草稿 → 落库 icon 值。auto 显式提交空串（ledger-actions 会删除字段恢复
  // 自动图标）；其余模式提交对应规范化值；不合法时返回 null（拒绝提交）。
  function draftIconValue(draft) {
    const mode = draft?.iconMode || 'auto';
    if (mode === 'auto') return '';
    const icon = normalizeCategoryIcon(draft.icon);
    if (mode === 'library' && iconSlugOf(icon)) return icon;
    if (mode === 'custom' && icon.startsWith('custom:')) return icon;
    if (mode === 'upload' && isPngIcon(icon)) return icon;
    return null;
  }
  // 切换图标模式：清掉不属于新模式的值（避免把上一模式的图标悄悄带过去），
  // 模式面板由重绘切换（图标库只在该模式渲染 221 个按钮）。
  function setIconMode(mode) {
    const draft = local.categoryDraft;
    if (!draft || local.categorySaving) return;
    if (!['auto','library','custom','upload'].includes(mode) || draft.iconMode === mode) return;
    // 切模式即作废在途上传（seq 递增），迟到的旧结果不会覆盖新选择。
    cancelPendingIconUpload();
    draft.iconMode = mode;
    draft.iconError = '';
    if (mode === 'auto') draft.icon = '';
    else if (mode === 'custom') {
      // 自定义输入框内容跨模式保留（用户可能来回比较），但不清空既有值：
      // 只有原值本来就是 custom 时才沿用。
      const previous = normalizeCategoryIcon(draft.icon);
      draft.iconText = previous.startsWith('custom:') ? previous.slice('custom:'.length) : (draft.iconText || '');
      draft.icon = normalizeCategoryIcon(`custom:${draft.iconText}`);
    } else if (mode === 'library') {
      const previous = normalizeCategoryIcon(draft.icon);
      draft.icon = iconSlugOf(previous) ? previous : '';
    } else {
      const previous = normalizeCategoryIcon(draft.icon);
      draft.icon = isPngIcon(previous) ? previous : '';
    }
    syncPageLocal(local);
    renderCofferCategoriesBody(local);
    // 键盘可达：切到图标库后聚焦当前选中项（否则第一个），自定义聚焦输入框。
    const focusTarget = mode === 'library'
      ? ($('[data-category-icon-name].is-active') || $('[data-category-icon-name]'))
      : mode === 'custom' ? $('#cofferCategoryIconText') : null;
    focusTarget?.focus?.({ preventScroll: true });
  }
  function chooseIconSlug(slug) {
    const draft = local.categoryDraft;
    if (!draft || local.categorySaving) return;
    const icon = normalizeCategoryIcon(`lucide:${slug}`);
    if (!icon) return;
    // 选图标同样作废在途上传：旧图片不得在选完之后覆盖用户的新选择。
    cancelPendingIconUpload();
    draft.iconMode = 'library';
    draft.icon = icon;
    draft.iconError = '';
    syncPageLocal(local);
    refreshIconControls(local);
  }
  function setIconText(value) {
    const draft = local.categoryDraft;
    if (!draft || local.categorySaving) return;
    // 输入自定义字符同样作废在途上传（旧图片不得覆盖用户刚输入的字符）。
    cancelPendingIconUpload();
    const text = String(value ?? '').slice(0, 64);
    draft.iconMode = 'custom';
    draft.iconText = text;
    draft.icon = normalizeCategoryIcon(`custom:${text}`);
    draft.iconError = '';
    syncPageLocal(local);
    refreshIconControls(local);
  }
  async function uploadIconFile(input) {
    const draft = local.categoryDraft;
    const file = input && input.files && input.files[0];
    if (!draft || local.categorySaving) return;
    const inputEl = input;
    const resetInput = () => { try { if (inputEl) inputEl.value = ''; } catch { /* 只影响重复选同一文件 */ } };
    if (!file) return;
    // 重新选择即作废上一次在途结果（seq 递增），后发请求胜出。
    cancelPendingIconUpload();
    const seq = iconUploadSeq;
    const previousMode = draft.iconMode;
    const previousIcon = draft.icon;
    local.iconBusy = true;
    draft.iconError = '';
    draft.iconMode = 'upload';
    syncPageLocal(local);
    refreshIconControls(local);
    const bridgeDeps = bridge().categoryIconUploadDependencies;
    let result;
    try {
      result = await prepareCategoryIconUpload(file, bridgeDeps && typeof bridgeDeps === 'object' ? bridgeDeps : {});
    } catch {
      result = { ok: false, code: 'decode' };
    }
    // 期间切换了编辑对象/关闭表单/切模式/撤销：丢弃迟到的旧结果。
    if (disposed || seq !== iconUploadSeq || local.categoryDraft !== draft) { resetInput(); return; }
    local.iconBusy = false;
    if (result && result.ok) {
      draft.icon = result.icon;
      draft.iconError = '';
    } else {
      // 失败保留原草稿与原数据：恢复上传前的模式/图标，给可见说明。
      draft.iconMode = previousMode;
      draft.icon = previousIcon;
      draft.iconError = `${iconUploadErrorText(result && result.code)} ${T().lang() === 'en' ? 'Your draft is unchanged.' : '草稿保持原样。'}`;
    }
    syncPageLocal(local);
    refreshIconControls(local);
    errorAt('#cofferCategoryIconError', draft.iconError);
    resetInput();
  }
  async function saveCofferCategory(event) {
    event.preventDefault();
    if (!local.categoryDraft || local.categorySaving) return;
    const b = bridge();
    if (b.readCategoryDraft) b.readCategoryDraft(local);
    const draft = local.categoryDraft;
    // 上传在途/当前模式没有合法图标：不提交（草稿与账本数据都保持原样）。
    if (local.iconBusy) {
      draft.iconError = t('cat.icon.upload.pending');
      refreshIconControls(local);
      return;
    }
    const icon = draftIconValue(draft);
    if (icon === null) {
      draft.iconError = t('cat.icon.invalid');
      refreshIconControls(local);
      errorAt('#cofferCategoryIconError', draft.iconError);
      return;
    }
    // 进行中的上传结果在提交后不得再回写草稿（保存成功会清空草稿）。
    cancelPendingIconUpload();
    const d = { ...draft, icon };
    const form = event.currentTarget || $('#cofferCategoryForm');
    const save = form?.querySelector('[type="submit"]');
    if (save) { save.disabled = true; save.textContent = t('mm.form.saving'); }
    local.categorySaving = true;
    syncPageLocal(local);
    try {
      if (typeof b.saveCategory !== 'function') throw Error(t('cat.save.failed'));
      await b.saveCategory(d);
      local.categoryDraft = null;
    } catch (error) {
      // 保存失败：草稿（含已选/已上传图标）原样保留，可见错误说明。
      local.categoryDraft = { ...d, error: `${failureText(error)} ${T().lang() === 'en' ? 'Your input is still here.' : '本次输入仍保留。'}` };
    } finally {
      local.categorySaving = false;
      syncPageLocal(local);
      renderCofferCategoriesBody(local);
      if (local.categoryDraft) {
        errorAt('#cofferCategoryError', local.categoryDraft.error);
        $('#cofferCategoryForm [name="label"]')?.focus();
      }
    }
  }
  // 规则启停开关：真实写账本（disabledRules），成功才翻转权威；失败还原
  // 开关视觉并提示（committer 已 toast/存储警告），绝不假成功。
  async function toggleRuleEnabled(kind, match, enabled) {
    const b = bridge();
    if (local.categorySaving || typeof b.setRuleDisabled !== 'function') return;
    inlineErrors.ruleToggle = '';
    errorAt('#cofferCategorySaveError', '');
    local.categorySaving = true;
    syncPageLocal(local);
    const input = $(`[data-rule-toggle="${CSS.escape(match)}"][data-rule-kind="${kind}"]`);
    if (input) input.disabled = true;
    try {
      await b.setRuleDisabled(kind, match, !enabled);
    } catch (error) {
      if (input) { input.checked = enabled; input.disabled = false; }
      inlineErrors.ruleToggle = `${failureText(error)} ${T().lang() === 'en' ? 'No change was saved.' : '本次操作未保存。'}`;
      errorAt('#cofferCategorySaveError', inlineErrors.ruleToggle);
    } finally {
      local.categorySaving = false;
      syncPageLocal(local);
      renderCofferCategoriesBody(local);
      // 重绘会重建 DOM：把失败提示重新落回（dispose 后不写）。
      applyInlineErrors();
    }
  }
  // 置信度阈值：input 只更新预览数字；change（拖动结束/键盘释放）才经
  // b.setClassifierThreshold 一次异步提交（expectedRevision）。失败回滚
  // 滑杆到已保存值并内联报错，权威不被覆盖。
  async function commitConfidence(percent) {
    const b = bridge();
    const input = $('#cofferConfidence');
    const saved = savedThresholdPercent();
    if (percent === saved) { inlineErrors.confidence = ''; errorAt('#cofferConfidenceError', ''); return; }
    if (local.categorySaving || typeof b.setClassifierThreshold !== 'function') {
      if (input) input.value = String(saved);
      local.categoryConfidence = saved;
      return;
    }
    inlineErrors.confidence = '';
    errorAt('#cofferConfidenceError', '');
    local.categorySaving = true;
    syncPageLocal(local);
    if (input) input.disabled = true;
    try {
      await b.setClassifierThreshold(percent);
      local.categoryConfidence = percent;
      inlineErrors.confidence = '';
      errorAt('#cofferConfidenceError', '');
    } catch (error) {
      local.categoryConfidence = saved;
      if (input) { input.value = String(saved); input.style.setProperty('--fill', `${Math.round((saved - 50) / 45 * 100)}%`); }
      const value = $('#cofferConfidenceValue'); if (value) value.textContent = `${saved}%`;
      inlineErrors.confidence = `${failureText(error)} ${T().lang() === 'en' ? 'The saved threshold is unchanged.' : '已保存的阈值未改变。'}`;
      errorAt('#cofferConfidenceError', inlineErrors.confidence);
    } finally {
      local.categorySaving = false;
      if (input) input.disabled = false;
      syncPageLocal(local);
      renderCofferCategoriesBody(local);
      // 重绘会重建 DOM：失败提示暂存于 inlineErrors，此处重新落回
      // （dispose 后 applyInlineErrors 直接返回，不写已卸载 DOM）。
      applyInlineErrors();
    }
  }

  function mount(root) {
    const pageRoot = root || (typeof document !== 'undefined' ? document.querySelector('#categoriesBody') : null);
    if (!pageRoot) return [];
    // 页面根委托（原 bindUi #categoriesBody submit/input/change :4862-4888 +
    // handleAction data-manage/data-category-*/data-rule-*/data-mapping-* 分支
    // :4525-4581 迁入）。动作本体经闭包 HzUI 钩子/桥转发（闭包权威）。
    const h = hook();
    const b = bridge();
    const onSubmit = event => {
      if (disposed) return;
      if (event.target.id === 'cofferCategoryForm') {
        // 页面实例本体（store 权威 + committer 通道；bootstrap 会把本实现
        // 挂到桥/HzUI 钩子，闭包旧路径不再参与 localdev 分类保存）。
        saveCofferCategory(event);
      }
    };
    const onInput = event => {
      if (disposed) return;
      const target = event.target;
      if (!target) return;
      if (local.cofferRuleDraft && ['cofferRuleMatch','cofferRuleCategory','cofferRuleKind'].includes(target.id) && !local.categorySaving) {
        // readCofferRuleDraft（:2597-2602）经桥转发（闭包实现保留）。
        if (b.readCofferRuleDraft) b.readCofferRuleDraft(local);
        const save = $('#cofferRuleSave'); if (save) save.disabled = !local.cofferRuleDraft.match.trim();
      }
      if (target.closest && target.closest('#cofferCategoryForm') && !local.categorySaving) {
        if (b.readCategoryDraft) b.readCategoryDraft(local);
        if (target.id === 'cofferCategoryIconText') {
          // 自定义单字素输入：规范化后实时更新预览/保存可用性（不整页重绘）。
          setIconText(target.value);
          return;
        }
        refreshIconControls(local);
      }
      if (target.id === 'cofferConfidence') {
        // input 只更新预览（不发 POST）；提交在 change 事件（拖动结束）。
        local.categoryConfidence = Number(target.value);
        target.style.setProperty('--fill', `${Math.round((local.categoryConfidence-50)/45*100)}%`);
        const value = $('#cofferConfidenceValue'); if (value) value.textContent = `${local.categoryConfidence}%`;
      }
    };
    function renderReferences(focusSelector) {
      renderCofferCategoriesBody(local);
      if (focusSelector) $(focusSelector)?.focus({preventScroll:true});
    }
    async function confirmReference(button) {
      if (local.categorySaving) return;
      const row = button.closest('[data-mapping-row]');
      const id = button.dataset.referenceConfirm;
      const key = row.dataset.mappingRow;
      const target = button.closest('[data-reference-entry]').querySelector('[data-reference-target]').value;
      if (!target || key !== local.referenceKey) return;
      const preview = host().QingZhangMappingPreview;
      local.referenceError = '';
      local.categorySaving = true;
      button.disabled = true;
      try {
        if (!preview) return;
        preview.confirm(id,target);
        local.referenceDrafts.delete(id);
      } catch (error) {
        local.referenceError = failureText(error);
      } finally {
        local.categorySaving = false;
        if (!disposed) renderReferences(`[data-reference-target="${CSS.escape(id)}"]`);
      }
    }
    const onChange = event => {
      if (disposed) return;
      const target = event.target;
      if (!target) return;
      if (target.dataset?.referenceTarget) {
        const id = target.dataset.referenceTarget;
        local.referenceDrafts.set(id,target.value);
        const button = target.closest('[data-reference-entry]').querySelector('[data-reference-confirm]');
        const preview = host().QingZhangMappingPreview;
        const decision = preview?.decision(id);
        const saved = decision === '' ? preview.original(id) : decision;
        const confirmed = target.value === saved;
        const autoTarget = button.dataset.autoTarget;
        button.disabled = !target.value || target.value === (saved ?? autoTarget) || local.categorySaving;
        button.textContent = referenceActionLabel(confirmed, autoTarget);
        return;
      }
      if (target.id === 'categoryFlow') { render({}); return; }
      if (target.id === 'cofferCategoryIconFile') { uploadIconFile(target); return; }
      if (target.id === 'cofferConfidence') { commitConfidence(Number(target.value)); return; }
      if (target.dataset?.ruleToggle) { toggleRuleEnabled(target.dataset.ruleKind, target.dataset.ruleToggle, target.checked); return; }
      if (local.cofferRuleDraft && ['cofferRuleCategory','cofferRuleKind'].includes(target.id) && !local.categorySaving) {
        if (b.readCofferRuleDraft) b.readCofferRuleDraft(local);
      }
    };
    const onClick = event => {
      if (disposed) return;
      const button = event.target.closest ? event.target.closest('button') : null;
      if (!button) return;
      if (button.dataset.referenceToggle) {
        const key = button.dataset.referenceToggle;
        local.referenceKey = local.referenceKey === key ? '' : key;
        local.referencePage = 0;
        local.referenceError = '';
        renderReferences(`[data-reference-toggle="${CSS.escape(key)}"]`);
        return;
      }
      if (button.dataset.referencePage !== undefined) {
        local.referencePage = Number(button.dataset.referencePage);
        renderReferences('[data-reference-target]');
        return;
      }
      if (button.dataset.referenceConfirm) { confirmReference(button); return; }
      if (button.dataset.categoryIconMode) { setIconMode(button.dataset.categoryIconMode); return; }
      if (button.dataset.categoryIconName) { chooseIconSlug(button.dataset.categoryIconName); return; }
      if (libraryAction(button, contextState(), b, categoryOptions)) return;
      if (button.dataset.manage) { local.manageTab = button.dataset.manage; render({}); return; }
      if (button.id === 'cofferAddCategory') { beginCategoryEdit(); return; }
      if (button.id === 'cofferRuleCancel') { if (!local.categorySaving) { local.cofferRuleDraft = null; syncPageLocal(local); renderCofferCategoriesBody(local); } return; }
      if (button.id === 'cofferRuleSave') { if (b.saveCofferRule) b.saveCofferRule(local); return; }
      if (button.id === 'cofferCategoryCancel') { if (!local.categorySaving) closeCategoryDraft(); return; }
      if (button.dataset.categoryEdit) {
        if (supportsServerFeatures()) { beginCategoryEdit(button.dataset.categoryEdit); }
        else if (b.editCategory) b.editCategory(button.dataset.categoryEdit);
        return;
      }
      if (button.dataset.categoryHide) {
        // localdev 与非 localdev 统一走 b.toggleCategoryHidden（页面桥的异步
        // commit 闭环：expectedRevision → 成功才提交权威；失败不假成功）。
        // 此前 localdev 走 HzUI 门面 toggleCofferCategory——module 壳下门面
        // 回落 Promise.resolve(false) 静默 no-op（本轮修复）。
        if (b.toggleCategoryHidden) b.toggleCategoryHidden(button.dataset.categoryHide);
        return;
      }
      if (button.dataset.ruleEdit) {
        if (supportsServerFeatures()) { if (b.beginCofferRuleEdit) b.beginCofferRuleEdit(button.dataset.ruleKind, button.dataset.ruleEdit, local); }
        else if (b.editRule) b.editRule(button.dataset.ruleKind, button.dataset.ruleEdit);
        return;
      }
      if (button.dataset.ruleDelete) { if (b.deleteRuleFlow) b.deleteRuleFlow(button.dataset.ruleKind, button.dataset.ruleDelete, local); return; }
    };
    // 图标库键盘操作：←/→ 前后一个、↑/↓ 按行移动（按当前网格列数估算），
    // Home/End 首尾；只移动焦点（Enter/Space 由按钮原生激活选中）。
    const onKeyDown = event => {
      if (disposed) return;
      const target = event.target;
      if (!target || !target.dataset || !target.dataset.categoryIconName) return;
      const key = event.key;
      if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(key)) return;
      const buttons = all('[data-category-icon-name]');
      const index = buttons.indexOf(target);
      if (index < 0) return;
      const grid = target.closest ? target.closest('.qz-icongrid') : null;
      let columns = 1;
      if (grid && typeof getComputedStyle === 'function') {
        try { columns = Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length); } catch { /* 估算失败按 1 列 */ }
      }
      const last = buttons.length - 1;
      let next = index;
      if (key === 'ArrowLeft') next = Math.max(0, index - 1);
      else if (key === 'ArrowRight') next = Math.min(last, index + 1);
      else if (key === 'ArrowUp') next = Math.max(0, index - columns);
      else if (key === 'ArrowDown') next = Math.min(last, index + columns);
      else if (key === 'Home') next = 0;
      else if (key === 'End') next = last;
      if (next === index) return;
      event.preventDefault();
      const nextButton = buttons[next];
      for (const button of buttons) button.setAttribute('tabindex', button === nextButton ? '0' : '-1');
      nextButton.focus?.({ preventScroll: true });
      try { nextButton.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); } catch { /* 滚动失败不阻断 */ }
    };
    pageRoot.addEventListener('submit', onSubmit);
    pageRoot.addEventListener('input', onInput);
    pageRoot.addEventListener('change', onChange);
    pageRoot.addEventListener('click', onClick);
    pageRoot.addEventListener('keydown', onKeyDown);
    const cleanup = () => {
      pageRoot.removeEventListener('submit', onSubmit);
      pageRoot.removeEventListener('input', onInput);
      pageRoot.removeEventListener('change', onChange);
      pageRoot.removeEventListener('click', onClick);
      pageRoot.removeEventListener('keydown', onKeyDown);
    };
    cleanups.push(cleanup);
    return [cleanup];
  }

  function render(params) {
    const version = ++renderVersion;
    if (disposed || version !== renderVersion) return;
    // 滑杆显示值以账本权威为准（刷新/换设备/其他通道写入后不残留旧预览）；
    // 提交在途/失败回滚由 commitConfidence 自己维护 local.categoryConfidence。
    if (!local.categorySaving) local.categoryConfidence = savedThresholdPercent();
    syncPageLocal(local);
    renderCategoriesBody(local);
    applyInlineErrors();
  }

  function unmount() {
    disposed = true;
    local.disposed = true;
    cancelPendingIconUpload();
    while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 清理失败不阻断 */ } }
  }

  function hasDraft() { return Boolean(local.categoryDraft || local.cofferRuleDraft || Object.keys(local.categoryMappingDrafts).length); }

  return { id: 'categories', mount, render, unmount, hasDraft, local, beginCategoryEdit, saveCofferCategory, renderCategories: () => renderCategoriesBody(local), renderCofferCategories: () => renderCofferCategoriesBody(local) };
}
