// Scan a receipt — design: canvas/ScanReceipt.dc.html. Layout: bare.
// Rear camera (getUserMedia) with a shutter, or "choose a photo". There is no text
// recognition service, so the page says so and offers the three quick fields (amount, shop,
// date) that continue to /app/new with the values prefilled. The photo never leaves the
// device: it is an object URL that is revoked when the page closes, and the camera stops then.
// Not shown from the design: flash, "A PDF" and the "Coffer read this" result card.

import { t, register } from '../../../shared/i18n.js';
import { html, raw, icon, on } from '../../ui.js';
import { today, L } from '../../money.js';
import { loadMoneyStyles } from './_money-a-shared.js';
import strings from './scan.i18n.js';

register(strings);

let phase = 'start';     // start | starting | camera | photo | denied | nocamera | error
let stream = null;
let photoUrl = '';
let fields = { amount: '', merchant: '', date: '' };
let fieldError = '';
let pendingStop = null;
let autoTried = false;

const safeReturn = value => (/^\/app\/[^/]/.test(value || '') ? value : '');

function stopCamera() {
  for (const track of stream?.getTracks?.() || []) track.stop();
  stream = null;
}

function dropPhoto() {
  if (photoUrl) URL.revokeObjectURL(photoUrl);
  photoUrl = '';
}

async function startCamera(ctx) {
  if (!navigator.mediaDevices?.getUserMedia) { phase = 'nocamera'; ctx.rerender(); return; }
  phase = 'starting';
  ctx.rerender();
  try {
    const next = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    if (phase !== 'starting') { for (const track of next.getTracks()) track.stop(); return; }
    stream = next;
    phase = 'camera';
  } catch (error) {
    const name = error?.name || '';
    phase = name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'NotReadableError' ? 'nocamera' : 'error';
  }
  ctx.rerender();
}

const corner = position => {
  const sides = { tl: 'left:10%;top:6%;border-left-width:3px;border-top-width:3px;border-radius:10px 0 0 0', tr: 'right:10%;top:6%;border-right-width:3px;border-top-width:3px;border-radius:0 10px 0 0', bl: 'left:10%;bottom:6%;border-left-width:3px;border-bottom-width:3px;border-radius:0 0 0 10px', br: 'right:10%;bottom:6%;border-right-width:3px;border-bottom-width:3px;border-radius:0 0 10px 0' };
  return html`<span class="qz-scan__corner" style="${sides[position]}" aria-hidden="true"></span>`;
};

function frame() {
  let inside;
  if (phase === 'camera') inside = html`<video data-video autoplay playsinline muted aria-label="${t('scan.cameraView')}"></video><span class="small" style="position:absolute;left:0;right:0;bottom:12px;text-align:center;color:#eaf1f0;text-shadow:0 1px 3px #04161b">${t('scan.fitHint')}</span>`;
  else if (phase === 'photo') inside = html`<img src="${photoUrl}" alt="${t('scan.photoAlt')}">`;
  else {
    const message = { start: t('scan.startText'), starting: t('scan.starting'), denied: t('scan.deniedText'), nocamera: t('scan.noCameraText'), error: t('scan.errorText') }[phase];
    const iconName = { denied: 'eye-off', nocamera: 'camera', error: 'triangle-alert' }[phase] || 'scan-line';
    inside = html`<div style="display:flex;flex-direction:column;align-items:center;gap:12px;padding:24px;text-align:center;position:relative" ${phase === 'starting' ? raw('role="status"') : ''}>
      <span class="hz-i hz-i--${iconName} hz-i--xl" aria-hidden="true" style="color:#d3e97f"></span>
      ${phase === 'denied' ? html`<strong>${t('scan.deniedTitle')}</strong>` : ''}
      <span class="small" style="color:#cfe0e3;max-width:280px">${message}</span>
    </div>`;
  }
  return html`<div class="qz-scan__frame">${inside}${phase === 'photo' ? '' : [corner('tl'), corner('tr'), corner('bl'), corner('br')]}</div>`;
}

function controls() {
  const choose = html`<label class="hz-btn hz-btn--on-deep" style="cursor:pointer">${icon('image')}${t('scan.choose')}<input class="hz-visually-hidden" type="file" accept="image/*" data-file></label>`;
  if (phase === 'photo') {
    return html`<div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center"><button class="hz-btn hz-btn--on-deep" type="button" data-action="retake">${icon('rotate-cw')}${t('scan.retake')}</button></div>`;
  }
  return html`<div style="display:flex;flex-direction:column;align-items:center;gap:16px;padding-top:8px">
    ${phase === 'camera' ? html`<button class="qz-scan__shutter" type="button" data-action="capture" aria-label="${t('scan.capture')}"><span></span></button>` : ''}
    <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center">
      ${['start', 'error'].includes(phase) ? html`<button class="hz-btn hz-btn--on-deep" type="button" data-action="camera">${icon('camera')}${phase === 'error' ? t('scan.cameraRetry') : t('scan.camera')}</button>` : ''}
      ${choose}
    </div>
    <div style="display:flex;flex-direction:column;gap:4px;align-items:center"><p class="small qz-scan__note" style="margin:0">${t('scan.cannotReadShort')}</p><p class="small qz-scan__note" style="margin:0">${t('scan.private')}</p></div>
    <a class="hz-textbtn" href="/app/new" style="color:#d3e97f">${t('scan.skip')}</a>
  </div>`;
}

function quickFields() {
  if (phase !== 'photo') return '';
  return html`<section class="hz-root hz-card hz-pop-in" data-theme="dark" style="display:flex;flex-direction:column;gap:14px;color:var(--ink)" aria-labelledby="scan-fields-h">
    <h2 class="heading" id="scan-fields-h">${t('scan.fieldsTitle')}</h2>
    <div class="hz-notice hz-notice--info">${icon('info')}<span>${t('scan.cannotRead')}</span></div>
    <form class="qz-form" data-quick novalidate>
      <label class="hz-field"><span class="hz-label">${t('scan.amount')}</span><input class="hz-input" name="amount" id="scan-amount" inputmode="decimal" autocomplete="off" value="${fields.amount}" placeholder="${t('scan.amountPlaceholder')}" ${fieldError ? raw('aria-invalid="true" aria-describedby="amount-error"') : ''}>${fieldError ? html`<span class="hz-error" id="amount-error">${fieldError}</span>` : ''}</label>
      <label class="hz-field"><span class="hz-label">${t('scan.merchant')}</span><input class="hz-input" name="merchant" id="scan-merchant" maxlength="100" autocomplete="off" value="${fields.merchant}"></label>
      <label class="hz-field"><span class="hz-label">${t('scan.date')}</span><input class="hz-input" type="date" name="date" id="scan-date" value="${fields.date}"></label>
      <button class="hz-btn hz-btn--primary" type="submit">${t('scan.continue')}${icon('arrow-right', { size: 'sm' })}</button>
    </form>
  </section>`;
}

export default {
  title: () => t('scan.title'),
  live: false,
  load() {
    clearTimeout(pendingStop);
    stopCamera();
    dropPhoto();
    phase = 'start';
    fields = { amount: '', merchant: '', date: today() };
    fieldError = '';
    autoTried = false;
  },
  render(ctx) {
    const close = safeReturn(ctx.query.get('return')) || '/app/new';
    return html`<div class="qz-scan hz-root">
      <header style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 20px">
        <a href="${close}" class="hz-btn hz-btn--icon hz-btn--on-deep" aria-label="${t('action.close')}">${icon('x')}</a>
        <h1 class="label" id="qz-page-title" tabindex="-1" style="margin:0">${t('scan.title')}</h1>
        <span style="width:44px" aria-hidden="true"></span>
      </header>
      <main style="flex:1;display:flex;flex-wrap:wrap;gap:24px;justify-content:center;align-items:flex-start;padding:8px 20px 32px">
        ${frame()}
        <div style="width:min(100%,420px);display:flex;flex-direction:column;gap:16px">
          ${controls()}
          ${quickFields()}
        </div>
      </main>
    </div>`;
  },
  mount(root, ctx) {
    // The router re-mounts on every repaint: only stop the camera when the page really closes.
    clearTimeout(pendingStop);
    loadMoneyStyles();
    const video = root.querySelector('[data-video]');
    if (video && stream) { video.srcObject = stream; video.play?.().catch(() => {}); }
    if (phase === 'start' && !autoTried) {
      autoTried = true;
      navigator.permissions?.query?.({ name: 'camera' }).then(result => { if (result.state === 'granted' && phase === 'start') startCamera(ctx); }).catch(() => {});
    }
    const offs = [
      on(root, 'click', '[data-action="camera"]', () => startCamera(ctx)),
      on(root, 'click', '[data-action="capture"]', () => {
        const live = root.querySelector('[data-video]');
        if (!live || !live.videoWidth) return;
        const canvas = document.createElement('canvas');
        canvas.width = live.videoWidth;
        canvas.height = live.videoHeight;
        canvas.getContext('2d').drawImage(live, 0, 0);
        canvas.toBlob(blob => {
          if (!blob) { phase = 'error'; ctx.rerender(); return; }
          dropPhoto();
          photoUrl = URL.createObjectURL(blob);
          stopCamera();
          phase = 'photo';
          ctx.rerender();
        }, 'image/jpeg', 0.9);
      }),
      on(root, 'change', '[data-file]', (event, input) => {
        const file = input.files?.[0];
        if (!file || !String(file.type).startsWith('image/')) return;
        dropPhoto();
        photoUrl = URL.createObjectURL(file);
        stopCamera();
        phase = 'photo';
        ctx.rerender();
      }),
      on(root, 'click', '[data-action="retake"]', () => { dropPhoto(); fieldError = ''; phase = 'start'; autoTried = false; ctx.rerender(); }),
      on(root, 'input', '[data-quick] input', (event, input) => { fields[input.name] = input.value; }),
      on(root, 'submit', '[data-quick]', event => {
        event.preventDefault();
        const amount = fields.amount.trim().replace(/[,，\s¥$€£]/g, '');
        if (amount && !(/^\d+(?:\.\d{1,2})?$/.test(amount) && Number(amount) > 0)) { fieldError = t('scan.amountError'); ctx.rerender(); root.querySelector('#scan-amount')?.focus(); return; }
        const query = new URLSearchParams();
        if (amount) query.set('amount', amount);
        if (fields.merchant.trim()) query.set('merchant', fields.merchant.trim());
        if (L().validDate(fields.date)) query.set('date', fields.date);
        ctx.navigate(`/app/new${query.toString() ? `?${query}` : ''}`);
      }),
    ];
    const onHide = () => stopCamera();
    window.addEventListener('pagehide', onHide);
    return () => {
      offs.forEach(off => off());
      window.removeEventListener('pagehide', onHide);
      pendingStop = setTimeout(() => { stopCamera(); dropPhoto(); phase = 'start'; }, 0);
    };
  },
};
