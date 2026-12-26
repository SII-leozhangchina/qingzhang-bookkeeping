import { t, register, onLangChange, formatMoney, formatDate } from '../shared/i18n.js';
import { html } from '../app/ui.js';
import { CATEGORY_EN } from '../shared/categories.i18n.js';
import { decodePayRequest, invitationDestination } from '../lib/public-links.js';
import strings from './public-links.i18n.js';
register(strings);

const join = document.querySelector('#join-signin');
if (join) join.href = '/login?next=' + encodeURIComponent(invitationDestination(new URLSearchParams(location.search).get('code')));

const pay = document.querySelector('#public-pay');
function renderPayment() {
  if (!pay) return;
  try {
    const request = decodePayRequest(location.hash);
    const initial = String(request.to || '?').trim().charAt(0).toUpperCase() || '?';
    pay.innerHTML = String(html`<div style="display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center">
      <span class="hz-avatar hz-avatar--xl" aria-hidden="true">${initial}</span>
      <h1 class="small hz-muted" style="font-weight:600">${t('publicLink.asks', { name: request.to })}</h1>
      <span class="figure-xl">${formatMoney(request.amount, request.currency)}</span>
      <span class="hz-muted">${t('publicLink.share', { group: request.group })}</span>
    </div>
    <div class="hz-card hz-card--sunken qz-pay-facts"><span class="hz-muted">${t('publicLink.to')}</span><strong>${request.to}</strong><span class="hz-muted">${t('publicLink.from')}</span><strong>${request.from}</strong><span class="hz-muted">${t('publicLink.note')}</span><strong>${request.note}</strong><span class="hz-muted">${t('publicLink.expires')}</span><strong>${formatDate(request.expires, 'full')}</strong></div>
    <a class="hz-btn hz-btn--primary hz-btn--lg hz-btn--block" href="/login?next=${encodeURIComponent('/app/group/' + encodeURIComponent(request.groupId))}"><span class="hz-i hz-i--log-in" aria-hidden="true"></span>${t('publicLink.review')}</a>`);
  } catch (error) { pay.innerHTML = String(html`<div style="display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center"><span class="hz-cat hz-cat--lg"><span class="hz-i hz-i--circle-alert" aria-hidden="true"></span></span><h1 class="headline" style="font-size:30px;line-height:36px">${t('publicLink.title')}</h1><p role="alert" class="hz-muted">${t(error.message === 'expired' ? 'publicLink.expired' : 'publicLink.invalid')}</p></div>`); }
}

const community = document.querySelector('#public-community');
const communityHead = document.querySelector('#public-community-head');
let publicData, publicFailure = false, pastYears = [];
const thisYear = () => new Date().getFullYear();
function renderCommunity() {
  if (!community) return;
  if (publicFailure) {
    community.innerHTML = String(html`<div class="hz-card" style="display:flex;flex-direction:column;gap:12px;align-items:flex-start"><p role="status" style="margin:0">${t('publicLink.unavailable')}</p><button class="hz-btn hz-btn--secondary" type="button" data-public-retry>${t('publicLink.retry')}</button></div>`);
    community.querySelector('[data-public-retry]').addEventListener('click', loadCommunity);
    return;
  }
  if (!publicData) return;
  const d = publicData;
  const money = value => formatMoney(Number(value) || 0, d.currency);
  const current = d.year === thisYear();
  const income = Array.isArray(d.byCategory?.in) ? d.byCategory.in : [];
  const categories = Array.isArray(d.byCategory?.out) ? d.byCategory.out : [];
  const dues = income.filter(row => row.category === '会费').reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  const other = (Number(d.totals?.in) || 0) - dues;
  const lastMonth = current ? new Date().getMonth() + 1 : 12;
  const months = (Array.isArray(d.months) ? d.months : []).slice(0, lastMonth);
  const top = Math.max(0, ...months.map(row => Number(row.out) || 0));
  const signin = document.querySelector('#public-community-signin');
  if (signin) signin.href = '/login?next=' + encodeURIComponent('/app/community/' + encodeURIComponent(d.id));
  if (communityHead) communityHead.innerHTML = String(html`<span class="hz-scope hz-scope--community" style="align-self:flex-start;white-space:normal"><span class="hz-i hz-i--heart-handshake" aria-hidden="true"></span>${t('publicLink.scope')}</span>
    <h1 class="display" style="overflow-wrap:anywhere">${d.name}</h1>
    <p class="lead">${d.description ? d.description + ' ' : ''}${t('publicLink.updates')}</p>`);
  const kpi = (iconName, label, value, foot) => html`<div class="hz-kpi"><span class="hz-kpi__label"><span class="hz-i hz-i--${iconName}" aria-hidden="true"></span>${label}</span><span class="hz-kpi__value">${value}</span>${foot ? html`<span class="hz-kpi__foot">${foot}</span>` : ''}</div>`;
  community.innerHTML = String(html`
    <div class="hz-kpis">
      ${kpi('arrow-down-left', t(current ? 'publicLink.inSoFar' : 'publicLink.inYear', { year: d.year }), money(d.totals?.in), dues > 0 ? t('publicLink.inFoot', { dues: money(dues), other: money(other) }) : '')}
      ${kpi('arrow-up-right', t(current ? 'publicLink.outSoFar' : 'publicLink.outYear', { year: d.year }), money(d.totals?.out), categories.length ? t('publicLink.outFoot', { category: categoryName(categories[0].category) }) : '')}
      ${kpi('landmark', t('publicLink.treasury'), money(d.treasury), t('publicLink.balanceFoot'))}
      ${kpi('badge-check', t('publicLink.approvalsShort'), String(Number(d.approvals?.approved) || 0), t('publicLink.approvalsFoot'))}
    </div>
    <div class="hz-pair">
      <section class="hz-card" style="display:flex;flex-direction:column;gap:14px" aria-labelledby="public-months-h">
        <h2 class="heading" id="public-months-h">${t('publicLink.monthsTitle', { year: d.year })}</h2>
        ${top > 0 ? html`<div class="hz-bars" role="img" aria-label="${t('publicLink.monthsLabel', { year: d.year })}">${months.map(row => html`<div class="hz-bars__col"><div class="hz-bars__pair"><span class="hz-bars__bar hz-bars__bar--out" style="height:${((Number(row.out) || 0) / top * 100).toFixed(1)}%"></span></div><span class="hz-bars__label">${formatDate(row.month + '-01', 'monthShort')}</span></div>`)}</div>` : html`<p class="small hz-muted" style="margin:0">${t('publicLink.empty')}</p>`}
        <div class="hz-visually-hidden"><table><caption>${t('publicLink.months')}</caption><thead><tr><th scope="col">${t('publicLink.month')}</th><th scope="col">${t('publicLink.in')}</th><th scope="col">${t('publicLink.out')}</th></tr></thead><tbody>${months.map(row => html`<tr><th scope="row">${formatDate(row.month + '-01', 'month')}</th><td>${money(row.in)}</td><td>${money(row.out)}</td></tr>`)}</tbody></table></div>
      </section>
      <section class="hz-card" style="display:flex;flex-direction:column;gap:12px" aria-labelledby="public-categories-h">
        <h2 class="heading" id="public-categories-h">${t('publicLink.categories')}</h2>
        ${categories.length ? categories.map(row => html`<div class="hz-hbar"><span class="small">${categoryName(row.category)}</span><span class="figure" style="font-size:14px">${money(row.amount)}</span><div class="hz-hbar__track"><span style="width:${Math.max(0, Math.min(100, Number(row.amount) / (Number(d.totals?.out) || 1) * 100))}%"></span></div></div>`) : html`<p class="small hz-muted" style="margin:0">${t('publicLink.empty')}</p>`}
        <span class="small hz-muted">${t('publicLink.private')}</span>
      </section>
    </div>
    <section style="display:flex;flex-direction:column;gap:12px" aria-labelledby="public-years-h">
      <h2 class="title-sm" id="public-years-h">${t('publicLink.years')}</h2>
      ${pastYears.length ? html`<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:12px">${pastYears.map(item => html`<a class="hz-card hz-card--link" href="?id=${encodeURIComponent(d.id)}&year=${item.year}" style="display:flex;flex-direction:column;gap:6px"><span class="label">${item.year}</span><span class="small hz-muted">${t('publicLink.yearCard', { in: money(item.in), out: money(item.out) })}</span></a>`)}</div>` : ''}
      <form data-public-year style="display:flex;gap:10px;align-items:end;flex-wrap:wrap"><label class="hz-field"><span class="hz-label">${t('publicLink.year')}</span><input class="hz-input" type="number" name="year" min="2000" max="2100" step="1" required value="${d.year}" style="width:140px"></label><button class="hz-btn hz-btn--secondary" type="submit">${t('publicLink.show')}</button><span class="hz-error" data-year-error role="alert"></span></form>
    </section>`);
  community.querySelector('[data-public-year]').addEventListener('submit', event => {
    event.preventDefault();
    const year = Number(event.currentTarget.elements.year.value);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) { community.querySelector('[data-year-error]').textContent = t('publicLink.yearError'); return; }
    const url = new URL(location.href); url.searchParams.set('year', year);
    history.replaceState(history.state,'',url); loadCommunity();
  });
}
function categoryName(value) {
  const text = String(value || '');
  if (document.documentElement.lang.startsWith('zh')) return text;
  return text === '会费' ? t('publicLink.dues') : CATEGORY_EN[text] || text;
}
async function loadCommunity() {
  if (!community) return;
  const id = new URLSearchParams(location.search).get('id');
  if (!id) return;
  community.textContent = t('publicLink.loading');
  try {
    const year = new URLSearchParams(location.search).get('year');
    const suffix = /^\d{4}$/.test(year || '') ? '?year=' + encodeURIComponent(year) : '';
    const response = await fetch('/api/public/communities/' + encodeURIComponent(id) + suffix, { cache: 'no-store' });
    if (!response.ok) throw Error('unavailable');
    const data = await response.json();
    if (!data || typeof data.currency !== 'string' || typeof data.name !== 'string') throw Error('invalid');
    publicData = data; publicFailure = false;
    const earlier = [1, 2, 3].map(step => data.year - step).filter(year => year >= 2000);
    const results = await Promise.all(earlier.map(year => fetch('/api/public/communities/' + encodeURIComponent(id) + '?year=' + year, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null)));
    pastYears = results.map((item, index) => ({ year: earlier[index], in: Number(item?.totals?.in) || 0, out: Number(item?.totals?.out) || 0 })).filter(item => item.in > 0 || item.out > 0);
  } catch { publicFailure = true; }
  renderCommunity();
}
renderPayment(); loadCommunity();
window.addEventListener('hashchange', renderPayment);
onLangChange(() => { renderPayment(); renderCommunity(); });
