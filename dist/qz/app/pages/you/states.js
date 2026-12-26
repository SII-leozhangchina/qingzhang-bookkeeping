// States.dc.html: an explicitly illustrative state gallery, never fake activity.
// Each card uses the same component as the design board (empty, skeleton, notices,
// offline banner, permission card, file row, toast); the copy describes what this
// app really does, and every link opens a real page.
import { register, t } from '../../../shared/i18n.js';
import { FEATURES } from '../../../shared/features.js';
import { html, pageHead, icon, on } from '../../ui.js';
import { loadYouCss } from './_you-shared.js';
import strings from './states.i18n.js';
register(strings);

let undone = false;

const card = (key, stage, { align = '' } = {}) => html`<section class="ys-st" aria-labelledby="state-${key}">
  <span class="ys-st__name"><h2 class="label" id="state-${key}">${t(`states.${key}`)}</h2><span class="small hz-muted">${t(`states.${key}Sub`)}</span></span>
  <div class="ys-st__stage"${align ? html` style="align-items:${align}"` : ''}>${stage}</div>
</section>`;

const skelRow = (main, sub) => html`<span style="display:flex;gap:12px;align-items:center"><span class="hz-skel" style="width:36px;height:36px;border-radius:50%"></span><span style="flex:1;display:flex;flex-direction:column;gap:6px"><span class="hz-skel" style="height:12px;width:${main}"></span><span class="hz-skel" style="height:10px;width:${sub}"></span></span></span>`;

function cards() {
  return [
    card('empty', html`<div class="hz-empty" style="padding:28px 18px;gap:10px"><span class="hz-cat hz-cat--lg hz-cat--tide">${icon('book-open')}</span><span class="hz-empty__title" style="font-size:21px;line-height:26px">${t('states.emptyTitle')}</span><span class="hz-empty__text small">${t('states.emptyBody')}</span><span style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center"><a class="hz-btn hz-btn--primary hz-btn--sm" href="/app/new">${t('states.add')}</a><a class="hz-btn hz-btn--secondary hz-btn--sm" href="/app/import">${t('states.bringIn')}</a></span></div>`),
    card('loading', html`<div class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-busy="true" aria-label="${t('states.loading')}"><span class="hz-skel" style="height:14px;width:40%"></span><span class="hz-skel" style="height:30px;width:65%"></span>${skelRow('70%', '40%')}${skelRow('55%', '35%')}</div>`),
    card('connection', html`<div class="hz-notice hz-notice--warn">${icon('rotate-cw')}<span style="flex:1;display:flex;flex-direction:column;gap:6px"><span><strong>${t('states.connectionLead')}</strong> ${t('states.connectionBody')}</span><a class="hz-textbtn" href="/app/import/upload" style="align-self:flex-start">${t('states.import')}</a></span></div>`),
    card('offline', html`<div style="border-radius:var(--radius-md);overflow:hidden;border:1px solid var(--line);background:var(--surface)"><div class="hz-banner" style="background:var(--surface-deep);color:var(--on-deep)"><span class="hz-i hz-i--wifi-off" aria-hidden="true" style="color:var(--on-deep)"></span>${t('states.offlineBanner')}</div><div style="padding:14px 16px;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap"><span class="label">${t('states.offlineRow')}</span><span class="hz-status hz-status--neutral">${icon('clock')}${t('states.offlineStatus')}</span></div></div>`),
    ...(FEATURES.wallet ? [
      card('wallet', html`<div class="hz-card" style="display:flex;flex-direction:column;gap:10px"><span class="hz-cat">${icon('globe-lock')}</span><span class="label">${t('states.walletTitle')}</span><span class="small hz-muted">${t('states.walletBody')}</span><span style="display:flex;gap:8px;flex-wrap:wrap"><a class="hz-btn hz-btn--primary hz-btn--sm" href="/app/wallet">${t('states.openWallet')}</a><a class="hz-btn hz-btn--ghost hz-btn--sm" href="/help">${t('states.whereWorks')}</a></span></div>`),
      card('failed', html`<div class="hz-notice hz-notice--danger">${icon('circle-alert')}<span style="flex:1;display:flex;flex-direction:column;gap:8px"><span><strong>${t('states.failedLead')}</strong> ${t('states.failedBody')}</span><span style="display:flex;gap:8px;flex-wrap:wrap"><a class="hz-btn hz-btn--primary hz-btn--sm" href="/app/wallet">${t('states.openWalletShort')}</a><a class="hz-btn hz-btn--ghost hz-btn--sm" href="/app/together">${t('states.payOtherWay')}</a></span></span></div>`),
    ] : []),
    card('permission', html`<div class="hz-card" style="display:flex;flex-direction:column;gap:10px"><span class="label" style="display:flex;gap:8px;align-items:center">${icon('lock')}${t('states.permissionTitle')}</span><span class="small hz-muted">${t('states.permissionBody')}</span><a class="hz-btn hz-btn--secondary hz-btn--sm" href="/app/together/join" style="align-self:flex-start">${t('states.join')}</a></div>`),
    card('private', html`<div class="hz-card" style="display:flex;flex-direction:column;align-items:center;text-align:center;gap:10px;padding:22px"><span class="hz-cat hz-cat--lg">${icon('eye-off')}</span><span class="label">${t('states.privateTitle')}</span><span class="small hz-muted">${t('states.privateBody')}</span><a class="hz-btn hz-btn--primary" href="/app/privacy">${t('states.privacy')}</a></div>`),
    card('conflict', html`<div class="hz-card" style="display:flex;flex-direction:column;gap:10px"><span class="hz-cat">${icon('history')}</span><span class="label">${t('states.conflictTitle')}</span><span class="small hz-muted">${t('states.conflictBody')}</span><a class="hz-btn hz-btn--secondary hz-btn--sm" href="/app/money" style="align-self:flex-start">${t('states.seeActivity')}</a></div>`),
    card('file', html`<div class="hz-file"><span class="hz-filetype">PDF</span><span class="hz-file__main"><span class="hz-file__name">${t('states.fileName')}</span><span class="small" style="color:var(--danger)">${t('states.fileProblem')}</span></span></div><span class="small hz-muted">${t('states.fileBody')}</span><span style="display:flex;gap:8px;flex-wrap:wrap"><a class="hz-btn hz-btn--secondary hz-btn--sm" href="/app/import/upload">${t('states.uploadAgain')}</a><a class="hz-btn hz-btn--ghost hz-btn--sm" href="/app/new">${t('states.typeThem')}</a></span>`),
    card('help', html`<div class="hz-notice hz-notice--info">${icon('circle-help')}<span style="flex:1;display:flex;flex-direction:column;gap:6px"><span><strong>${t('states.helpLead')}</strong> ${t('states.helpBody')}</span><a class="hz-textbtn" href="/help" style="align-self:flex-start">${t('states.openHelp')}</a></span></div>`),
    card('undo', undone
      ? html`<div class="hz-toast hz-pop-in" role="status">${icon('undo-2')}<span>${t('states.undoDone')}</span></div>`
      : html`<div class="hz-toast">${icon('circle-check')}<span>${t('states.undoToast')}</span><button class="hz-textbtn" type="button" data-action="demo-undo">${t('action.undo')}</button></div>`, { align: 'flex-start' }),
  ];
}

export default {
  title: () => t('states.title'),
  render() {
    return html`${pageHead({ title: t('states.title'), subtitle: t('states.lead') })}<div class="ys-st-grid">${cards()}</div>`;
  },
  mount(root, ctx) {
    loadYouCss();
    undone = false;
    const off = on(root, 'click', '[data-action="demo-undo"]', () => { undone = true; ctx.rerender(); });
    return () => off();
  },
};
