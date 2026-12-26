// dist/qz/app/ui.js — rendering helpers shared by every app page.
//
// html`…` escapes every interpolated value unless it is itself html`…` or raw().
// Arrays are joined. null/undefined/false render nothing. Translations are text:
// always interpolate t() results, never wrap them in raw().

import { t, formatMoney, formatToken } from '../shared/i18n.js';

class SafeHtml {
  constructor(value) { this.value = value; }
  toString() { return this.value; }
}

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ESCAPES[char]);

function renderValue(value) {
  if (value === null || value === undefined || value === false) return '';
  if (value instanceof SafeHtml) return value.value;
  if (Array.isArray(value)) return value.map(renderValue).join('');
  return escapeHtml(value);
}

export function html(strings, ...values) {
  let out = strings[0];
  for (let index = 0; index < values.length; index += 1) out += renderValue(values[index]) + strings[index + 1];
  return new SafeHtml(out);
}

/** Trusted markup only (static SVG, already-escaped output). Never user data or translations. */
export const raw = value => new SafeHtml(String(value ?? ''));
export const isHtml = value => value instanceof SafeHtml;

// ------------------------------------------------------------------ atoms

export const icon = (name, { size = '', label = '' } = {}) => {
  const sizeClass = size ? ` hz-i--${size}` : '';
  return label
    ? html`<span class="hz-i hz-i--${name}${sizeClass}" role="img" aria-label="${label}"></span>`
    : html`<span class="hz-i hz-i--${name}${sizeClass}" aria-hidden="true"></span>`;
};

/** The horizon mark (logo). */
export const mark = ({ size = 28, className = 'hz-mark' } = {}) => raw(`<svg class="${className}" viewBox="0 0 32 32" fill="currentColor" aria-hidden="true" style="width:${size}px;height:${size}px"><path d="M5.5 14a10.5 10.5 0 0 1 21 0z"></path><rect x="2" y="16.25" width="28" height="3" rx="1.5"></rect><rect x="9" y="21.75" width="14" height="3" rx="1.5"></rect><rect x="13" y="27.25" width="6" height="3" rx="1.5"></rect></svg>`);

/** Initials from a name or email: "Lina Hartono" → "LH", "测试用户甲" → "测试". */
export function initials(name) {
  const text = String(name || '').replace(/[（(\[][^）)\]]*[）)\]]/g, ' ').trim().replace(/@.*$/, '');
  if (!text) return '?';
  if (/[㐀-鿿]/.test(text)) return [...text.replace(/[^㐀-鿿]/g, '')].slice(0, 2).join('') || '?';
  const parts = text.split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || text.slice(0, 2).toUpperCase();
}

/** Deterministic avatar colour 2–5 from an id, so a person keeps their colour. */
export function avatarVariant(id) {
  const text = String(id || '');
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return 2 + (hash % 4);
}

export const avatar = (name, { id = name, size = '', self = false } = {}) => {
  const variant = self ? '' : ` hz-avatar--${avatarVariant(id)}`;
  const sizeClass = size ? ` hz-avatar--${size}` : '';
  return html`<span class="hz-avatar${variant}${sizeClass}">${initials(name)}</span>`;
};

/**
 * Row amount: money in gets "+" and hz-amount--in; money out is ink with a true minus.
 * opts.flow: 'income' | 'expense' | 'transfer'. Hidden amounts render "••••".
 */
export function amount(value, currency = 'CNY', { flow = value > 0 ? 'income' : 'expense', size = '', token = false, sign = true, className = '' } = {}) {
  const isIn = flow === 'income' && value > 0;
  const classes = ['hz-amount', isIn ? 'hz-amount--in' : '', size ? `hz-amount--${size}` : '', className].filter(Boolean).join(' ');
  const text = token ? formatToken(value, currency, { sign: sign && isIn }) : formatMoney(value, currency, { sign: sign && isIn });
  return html`<span class="${classes} qz-amount" data-amount>${text}</span>`;
}

const STATUS_ICON = { ok: 'circle-check', pending: 'clock', danger: 'triangle-alert', info: 'info', neutral: 'circle', agent: 'compass' };
/** Status chip: always icon + word. kind: ok | pending | danger | info | neutral | agent. */
export const status = (kind, text, iconName = STATUS_ICON[kind] || 'circle') => html`<span class="hz-status hz-status--${kind}">${icon(iconName)}${text}</span>`;

const SCOPE_ICON = { private: 'lock', shared: 'users', community: 'heart-handshake', agent: 'compass' };
/** Who can see it. kind: private | shared | community | agent. */
export const scope = (kind, text) => html`<span class="hz-scope hz-scope--${kind}">${icon(SCOPE_ICON[kind] || 'lock')}${text}</span>`;

/** Inline notice: kind '' (private) | info | warn | danger | ok | agent | community. */
export const notice = (kind, lead, detail = '', iconName = '') => {
  const icons = { '': 'lock', info: 'info', warn: 'triangle-alert', danger: 'triangle-alert', ok: 'circle-check', agent: 'compass', community: 'heart-handshake' };
  return html`<div class="hz-notice${kind ? ` hz-notice--${kind}` : ''}" ${kind === 'danger' ? raw('role="alert"') : ''}>${icon(iconName || icons[kind] || 'info')}<span>${lead ? html`<strong>${lead}</strong> ` : ''}${detail}</span></div>`;
};

export const sandboxNotice = () => notice('warn', t('sandbox.badge'), t('sandbox.notice'), 'shield-alert');

/** Empty state with one action ({href} or {action}). */
export function emptyState({ title, text = '', actionLabel = '', href = '', action = '', iconName = '' } = {}) {
  const button = actionLabel
    ? (href ? html`<a class="hz-btn hz-btn--primary" href="${href}" data-link>${actionLabel}</a>` : html`<button class="hz-btn hz-btn--primary" type="button" data-action="${action}">${actionLabel}</button>`)
    : '';
  return html`<div class="hz-empty">
    <div class="hz-empty__art" aria-hidden="true">${iconName ? icon(iconName) : mark({ size: 40, className: 'qz-empty-mark' })}</div>
    <p class="hz-empty__title">${title}</p>
    ${text ? html`<p class="hz-empty__text">${text}</p>` : ''}
    ${button}
  </div>`;
}

export function errorState(error, { retry = 'retry' } = {}) {
  const message = error?.userMessage || t('state.errorBody');
  return html`<div class="hz-empty" role="alert">
    <div class="hz-empty__art" aria-hidden="true">${icon('wifi-off')}</div>
    <p class="hz-empty__title">${t('state.errorTitle')}</p>
    <p class="hz-empty__text">${message}</p>
    ${retry ? html`<button class="hz-btn hz-btn--secondary" type="button" data-action="${retry}">${icon('refresh-cw')}${t('action.retry')}</button>` : ''}
  </div>`;
}

/** Skeleton rows while a slow surface loads (pair with the real heading). */
export const skeleton = (rows = 3) => html`<div class="qz-skeleton" aria-busy="true" aria-label="${t('state.loading')}">${Array.from({ length: rows }, () => html`<span class="hz-skel" style="height:44px;width:100%"></span>`)}</div>`;

/** Page head as in the design: optional eyebrow, headline, subtitle, actions. */
export function pageHead({ eyebrow = '', title, subtitle = '', actions = '', titleClass = 'headline', id = 'qz-page-title' }) {
  return html`<div class="hz-pagehead">
    <div class="hz-pagehead__text">${eyebrow ? html`<span class="small hz-muted">${eyebrow}</span>` : ''}<h1 class="${titleClass}" id="${id}" tabindex="-1">${title}</h1>${subtitle ? html`<span class="hz-muted">${subtitle}</span>` : ''}</div>
    ${actions ? html`<div class="hz-pagehead__actions">${actions}</div>` : ''}
  </div>`;
}

/** Tabs bar of links: items [{href, label, active}]. */
export const tabs = (label, items) => html`<nav class="hz-tabs" aria-label="${label}">${items.map(item => html`<a class="hz-tab${item.active ? ' is-active' : ''}" href="${item.href}" data-link ${item.active ? raw('aria-current="page"') : ''}>${item.label}${item.count ? html`<span class="hz-count hz-count--quiet">${item.count}</span>` : ''}</a>`)}</nav>`;

/** Segmented radio control. name, value, options [{value,label}]. */
export const segmented = (name, value, options, { label = '', small = false, block = false } = {}) => html`<div class="hz-seg${block ? ' hz-seg--block' : ''}" role="radiogroup" aria-label="${label}" ${small ? raw('style="padding:3px"') : ''}>${options.map(option => html`<label><input type="radio" name="${name}" value="${option.value}" ${option.value === value ? raw('checked') : ''}><span class="hz-seg__item"${small ? raw(' style="min-height:32px;font-size:13px"') : ''}>${option.label}</span></label>`)}</div>`;

/** On/off switch row as designed (hz-switchrow + hz-switch). */
export const toggle = (name, checked, labelText, help = '', { first = false } = {}) => html`<label class="hz-switchrow" style="${first ? '' : 'border-top:1px solid var(--line);'}cursor:pointer">
  <span class="hz-switchrow__text"><span class="label">${labelText}</span>${help ? html`<span class="small hz-muted">${help}</span>` : ''}</span>
  <input class="hz-switch" type="checkbox" role="switch" name="${name}" ${checked ? raw('checked') : ''}>
</label>`;

// ------------------------------------------------------------------ events

/** Delegate events: on(root, 'click', '[data-action="x"]', (event, element) => …). Returns off(). */
export function on(root, type, selector, handler) {
  const listener = event => {
    const target = event.target instanceof Element ? event.target.closest(selector) : null;
    if (target && root.contains(target)) handler(event, target);
  };
  root.addEventListener(type, listener);
  return () => root.removeEventListener(type, listener);
}

/** All named fields of a form as a plain object (checkboxes → boolean). */
export function formValues(form) {
  const values = {};
  for (const element of form.elements) {
    if (!element.name || element.disabled) continue;
    if (element.type === 'checkbox') values[element.name] = element.checked;
    else if (element.type === 'radio') { if (element.checked) values[element.name] = element.value; }
    else values[element.name] = element.value;
  }
  return values;
}

export function setFieldError(form, name, message) {
  const field = form.querySelector(`[name="${CSS.escape(name)}"]`);
  if (!field) return;
  const wrap = field.closest('.hz-field, .qz-field') || field.parentElement;
  let hint = wrap.querySelector('.hz-error');
  if (!message) {
    if (hint && field.getAttribute('aria-describedby') === hint.id) field.removeAttribute('aria-describedby');
    hint?.remove();
    field.removeAttribute('aria-invalid');
    return;
  }
  if (!hint) { hint = document.createElement('span'); hint.className = 'hz-error'; hint.id = `${name}-error`; wrap.append(hint); }
  hint.textContent = message;
  field.setAttribute('aria-invalid', 'true');
  field.setAttribute('aria-describedby', hint.id);
}

// ------------------------------------------------------------------ toast

let toastWrap;
export function toast(message, { kind = 'ok', actionLabel = '', onAction = null, duration = 5000 } = {}) {
  if (!toastWrap) {
    toastWrap = document.createElement('div');
    toastWrap.className = 'qz-toastwrap hz-root';
    toastWrap.setAttribute('role', 'status');
    toastWrap.setAttribute('aria-live', 'polite');
  }
  const host = document.querySelector('dialog.qz-surface[open]') || document.body;
  if (toastWrap.parentElement !== host) host.append(toastWrap);
  const item = document.createElement('div');
  item.className = 'hz-toast';
  const icons = { ok: 'circle-check', info: 'info', warn: 'triangle-alert', danger: 'triangle-alert' };
  item.innerHTML = `${icon(icons[kind] || 'info')}<span></span>`;
  item.querySelector('span:last-child').textContent = message;
  if (actionLabel && onAction) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'hz-textbtn';
    button.textContent = actionLabel;
    button.addEventListener('click', () => { item.remove(); onAction(); });
    item.append(button);
  }
  toastWrap.append(item);
  while (toastWrap.children.length > 3) toastWrap.firstElementChild.remove();
  let timer = setTimeout(() => item.remove(), duration);
  item.addEventListener('mouseenter', () => clearTimeout(timer));
  item.addEventListener('mouseleave', () => { timer = setTimeout(() => item.remove(), duration); });
  return () => item.remove();
}

// ------------------------------------------------------------------ dialogs

let dialogSeq = 0;
/**
 * Open a dialog (a bottom sheet on phones). content: html``. Returns { root, close }.
 * onMount(root, close) wires behaviour. Escape and the scrim close it unless locked().
 * Focus returns to the opener when it closes.
 */
export function openDialog({ title, content, foot = '', wide = false, onMount = null, onClose = null, locked = () => false }) {
  const opener = document.activeElement;
  const id = `qz-dialog-${++dialogSeq}`;
  const scrim = document.createElement('div');
  scrim.className = `qz-scrim hz-root${wide ? ' qz-scrim--wide' : ''}`;
  scrim.innerHTML = String(html`<div class="hz-dialog" role="dialog" aria-modal="true" aria-labelledby="${id}">
    <span class="hz-handle" aria-hidden="true"></span>
    <div class="hz-dialog__head"><h2 class="title-sm" id="${id}">${title}</h2><button class="hz-btn hz-btn--ghost hz-btn--icon" type="button" data-dialog-close aria-label="${t('action.close')}">${icon('x')}</button></div>
    <div class="qz-dialog__body">${content}</div>
    ${foot ? html`<div class="hz-dialog__foot">${foot}</div>` : ''}
  </div>`);
  (document.querySelector('dialog.qz-surface[open]') || document.body).append(scrim);
  document.documentElement.classList.add('qz-modal-open');
  const dialog = scrim.querySelector('.hz-dialog');
  let closed = false;
  const close = result => {
    if (closed) return;
    closed = true;
    scrim.remove();
    if (!document.querySelector('.qz-scrim')) document.documentElement.classList.remove('qz-modal-open');
    document.removeEventListener('keydown', onKey, true);
    opener?.focus?.();
    onClose?.(result);
  };
  const onKey = event => {
    if (event.key === 'Escape' && !locked()) { event.preventDefault(); event.stopPropagation(); close(); }
    if (event.key === 'Tab') {
      const focusables = [...dialog.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])')];
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  };
  document.addEventListener('keydown', onKey, true);
  scrim.addEventListener('click', event => {
    if ((event.target === scrim || event.target.closest('[data-dialog-close]')) && !locked()) close();
  });
  onMount?.(dialog, close);
  setTimeout(() => (dialog.querySelector('[autofocus],input:not([type=hidden]),select,textarea,button:not([data-dialog-close])') || dialog).focus?.(), 0);
  return { root: dialog, close };
}

/** Yes/no question. Resolves true when confirmed. */
export function confirmDialog({ title, body = '', confirmLabel = t('action.confirm'), danger = false }) {
  return new Promise(resolve => {
    let answer = false;
    openDialog({
      title,
      content: body ? html`<p class="body hz-muted">${body}</p>` : '',
      foot: html`<button class="hz-btn hz-btn--secondary" type="button" data-dialog-close>${t('action.cancel')}</button><button class="hz-btn ${danger ? 'hz-btn--danger' : 'hz-btn--primary'}" type="button" data-confirm>${confirmLabel}</button>`,
      onMount: (root, close) => root.querySelector('[data-confirm]').addEventListener('click', () => { answer = true; close(true); }),
      onClose: () => resolve(answer),
    });
  });
}

/** Ask for one value. Resolves the trimmed string, or null when cancelled. */
export function promptDialog({ title, label, value = '', placeholder = '', type = 'text', confirmLabel = t('action.save'), validate = null, help = '' }) {
  return new Promise(resolve => {
    let answer = null;
    openDialog({
      title,
      content: html`<form class="qz-form" novalidate><label class="hz-field"><span class="hz-label">${label}</span><input class="hz-input" name="value" type="${type}" value="${value}" placeholder="${placeholder}" autocomplete="off" autofocus>${help ? html`<span class="hz-hint">${help}</span>` : ''}</label></form>`,
      foot: html`<button class="hz-btn hz-btn--secondary" type="button" data-dialog-close>${t('action.cancel')}</button><button class="hz-btn hz-btn--primary" type="button" data-confirm>${confirmLabel}</button>`,
      onMount: (root, close) => {
        const form = root.querySelector('form');
        const submit = event => {
          event?.preventDefault();
          const text = form.elements.value.value.trim();
          const problem = validate ? validate(text) : (text ? '' : t('error.required'));
          setFieldError(form, 'value', problem);
          if (problem) return;
          answer = text;
          close(text);
        };
        form.addEventListener('submit', submit);
        root.querySelector('[data-confirm]').addEventListener('click', submit);
      },
      onClose: () => resolve(answer),
    });
  });
}

/** Copy text and toast. */
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast(t('action.copied')); }
  catch { toast(t('error.generic'), { kind: 'warn' }); }
}

/** Download a text/blob file. */
export function download(filename, content, type = 'application/octet-stream') {
  const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Visually hidden live region announcer for screen readers. */
export function announce(message) {
  let region = document.getElementById('qz-announcer');
  if (!region) {
    region = document.createElement('div');
    region.id = 'qz-announcer';
    region.className = 'hz-visually-hidden';
    region.setAttribute('aria-live', 'polite');
    document.body.append(region);
  }
  region.textContent = '';
  setTimeout(() => { region.textContent = message; }, 30);
}

export { amountsHidden } from '../shared/prefs.js';

/** Load a slice's own stylesheet once (e.g. '/qz/app/pages/wallet/wallet.css'). */
export function ensureStylesheet(href) {
  if (document.querySelector(`link[data-qz-style="${CSS.escape(href)}"]`)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.dataset.qzStyle = href;
  document.head.append(link);
}
