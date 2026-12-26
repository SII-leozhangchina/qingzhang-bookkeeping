// Private monthly reconciliation. Automatic checks surface evidence; only an
// explicit user confirmation may write a check or an adjustment.
import { register, t, formatMoney, formatDate, formatDateTime, currencyDigits } from '../../../shared/i18n.js';
import { html, raw, icon, emptyState, notice, status, on, openDialog, confirmDialog, amountsHidden, toast } from '../../ui.js';
import { store } from '../../store.js';
import { L, today, sourceLabel, flowLabel } from '../../money.js';
import { newId } from '../../model.js';
import { moneyTabs } from './tabs.js';
import { addMonths, runCommit, showFormError } from './_money-b-shared.js';
import { analyzeReconciliation, recordCheck, undoCheck, canUndo } from './_reconcile-ledger.js';
import { computeReconciliation } from './_reconcile-split.js';
import strings from './reconcile.i18n.js';

register(strings);
const label = (key, params) => t('rec.' + key, params);
const money = (r, cents, sign = false) => formatMoney(cents / 100, r.account.currency, { sign });
const href = (account, month) => '/app/money/reconcile?' + new URLSearchParams({ account, month });
const viewOnly = r => r.account.hidden || amountsHidden();
const flagged = day => day.delta || day.issues.length;
const endOfDay = '23:59:59';
const when = day => day.observed?.precise ? day.observed.time : label('end');
const limit = 40;
const selected = yes => yes ? raw('selected') : '';
const disabled = yes => yes ? raw('disabled') : '';
const books = () => store.ledger.accounts.filter(a => !a.qzSandbox);
const valueText = (v, r) => (v / 100).toFixed(currencyDigits(r.account.currency));

function initialView(ctx) {
  const available = books();
  const account = available.find(a => a.id === ctx.query.get('account')) ||
    available.find(a => !a.hidden && a.kind === '银行') || available.find(a => !a.hidden) || available[0];
  const now = today();
  const choice = ctx.query.get('month');
  const month = choice && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(choice) && choice <= now.slice(0, 7) ? choice : now.slice(0, 7);
  return { accountId:account?.id, month, date:ctx.query.get('day'), filter:'all', count:limit };
}

function controls(r) {
  return html`<div class="rc-tools">
    <select class="hz-select" name="check-account" aria-label="${label('account')}">
      ${books().map(a => html`<option value="${a.id}" ${selected(a.id === r.account.id)}>${a.name} · ${a.currency}${a.hidden ? ' · ' + label('archived') : ''}</option>`)}
    </select>
    <div class="rc-month">
      <button class="hz-btn hz-btn--ghost hz-btn--icon" type="button" data-rc-skip="-1" aria-label="${label('prev')}" ${disabled(r.month === '1000-01')}>${icon('chevron-left')}</button>
      <input class="hz-input" name="check-month" type="month" aria-label="${label('month')}" min="1000-01" max="${today().slice(0, 7)}" value="${r.month}">
      <button class="hz-btn hz-btn--ghost hz-btn--icon" type="button" data-rc-skip="1" aria-label="${label('next')}" ${disabled(r.month >= today().slice(0, 7))}>${icon('chevron-right')}</button>
    </div>
    <a class="hz-btn hz-btn--secondary" href="/app/import">${icon('file-down')}${label('import')}</a>
    ${!viewOnly(r) ? html`<button class="hz-btn hz-btn--primary" type="button" data-rc-manual>${icon('scale')}${label('manual')}</button>` : ''}
  </div>`;
}

function metric(key, value, highlight = false) {
  return html`<div class="rc-metric${highlight ? ' rc-warn' : ''}"><span class="small hz-muted">${key}</span><strong class="qz-amount" data-amount>${value}</strong></div>`;
}

function summary(r) {
  const last = r.checked.at(-1);
  const first = r.mismatches[0];
  const revisit = r.staleMonths.filter(month => month !== r.month);
  const verified = r.verification && !r.stale;
  return html`<section class="hz-card rc-card">
    <div class="rc-bar">
      <h2 class="heading">${label('summary')} <span class="small hz-muted">· ${label('upto', {date:formatDate(r.to, 'medium')})}</span></h2>
      ${r.stale ? status('pending', label('stale')) : verified ? status('ok', label('checked', {date:formatDate(r.verification.date, 'medium')})) : status('neutral', label('open'), 'clock')}
    </div>
    <div class="rc-metrics">
      ${metric(label('before'), money(r,r.opening))}
      ${metric(label('net'), money(r,r.balance - r.opening,true))}
      ${metric(label('current'), money(r,r.balance))}
    </div>
    ${r.stale ? notice('warn','',label('changes')) : ''}
    ${revisit.length ? html`<div class="rc-bar rc-revisit">
      <label for="rc-stale" class="label">${icon('triangle-alert',{size:'sm'})}${label('revisit', {count:revisit.length})}</label>
      <select class="hz-select" name="check-stale" id="rc-stale">
        <option value="">${label('pickMonth')}</option>
        ${revisit.map(month => html`<option value="${month}">${formatDate(month + '-01','monthYear')}</option>`)}
      </select>
    </div>` : ''}
    ${last ? html`<div class="rc-statement">
        <div class="rc-bar"><h3 class="label">${label('compared',{when:formatDate(last.date,'medium') + ' ' + when(last)})}</h3>
          <span class="small hz-muted">${label('coverage',{count:r.checked.length,bad:r.mismatches.length})}</span></div>
        <div class="rc-metrics">
          ${metric(label('actual'), money(r,last.observed.balance))}
          ${metric(label('bookAt'), money(r,last.atBank))}
          ${metric(label('difference'), money(r,last.delta,true), last.delta)}
        </div>
      </div>` : html`<p class="small hz-muted">${label('noEvidence')}</p>`}
    <div class="rc-bar">
      ${first ? html`<button class="hz-textbtn" type="button" data-rc-first="${first.date}">${icon('calendar', {size:'sm'})}${label('first',{date:formatDate(first.date,'medium')})}${icon('arrow-right',{size:'sm'})}</button>`
      : html`<span class="small hz-muted">${label('entryCount', { count:r.count })}</span>`}
      ${!viewOnly(r) && (!verified || r.verification.date !== r.to) ? html`<button type="button" class="hz-btn hz-btn--secondary hz-btn--sm" data-rc-mark>${icon('circle-check')}${label('mark')}</button>` : ''}
    </div>
  </section>`;
}

function visible(r, view) {
  return r.days.filter(day => view.filter === 'flagged' ? flagged(day) : view.filter === 'rows' ? day.events.length || day.evidence.length : true);
}
function dayPicker(r, view) {
  const days = visible(r, view);
  return html`<section class="hz-card rc-card rc-picker">
    <div class="rc-bar">
      <h2 class="heading">${label('header')}</h2>
      <select name="check-filter" class="hz-select" aria-label="${label('header')}">
        ${[['all','days'],['flagged','flagged'],['rows','rows']].map(([value, key]) => html`<option value="${value}" ${selected(view.filter === value)}>${label(key)}</option>`)}
      </select>
    </div>
    <div class="rc-days" data-rc-days>
      ${days.length ? days.map(d => html`<button type="button" data-rc-day="${d.date}" aria-pressed="${String(d.date === view.date)}" aria-controls="rc-detail">
        <span class="rc-day"><strong>${formatDate(d.date,'short')}</strong><span class="caption hz-muted">${label('entryCount',{count:d.events.length})}</span></span>
        <span class="rc-day-result small${flagged(d) ? ' rc-warn' : ''}">
          ${d.delta ? html`<span>${label('delta',{amount:money(r,d.delta,true)})}</span>` : d.issues.length ? label('unresolved') : d.observed ? label('isMatch') : html`<span class="hz-muted">${label('unchecked')}</span>`}
          ${d.issues.length ? html`<span class="caption">${label('suspicious',{count:d.issues.length})}</span>` : ''}
        </span>
      </button>`) : html`<span class="small hz-muted">${label('noDays')}</span>`}
    </div>
  </section>`;
}

function entryHref(r, row) {
  const back = href(r.account.id,r.month) + '&day=' + row.date;
  return '/app/money/entry/' + encodeURIComponent(row.id) + '?return=' + encodeURIComponent(back);
}
function clues(r, day, count) {
  if (!day.issues.length) return '';
  return html`<div class="rc-clues">
    <h4 class="label">${icon('triangle-alert',{size:'sm'})}${label('clues')}</h4>
    ${day.issues.slice(0,count).map(issue => html`<div class="rc-clue small">
      <p>${label(issue.kind === 'date' ? 'dateChanged' : issue.kind, { time:issue.time, amount:money(r,issue.expected,true) })}
      ${issue.expected != null && issue.kind !== 'intraday' ? label(['gap','extra'].includes(issue.kind) ? 'step' : 'expected',{amount:money(r,issue.expected,true)}) : ''}</p>
      ${issue.rows.slice(0, count).map(row => html`<a class="hz-textbtn" href="${entryHref(r,row)}">${sourceLabel(row.source)} · ${row.merchant} · ${formatMoney(row.amount,row.currency)} ${icon('arrow-up-right',{size:'sm'})}</a>`)}
    </div>`)}
  </div>`;
}

function originals(r, day, count) {
  if (!day.evidence.length) return '';
  return html`<details class="rc-source">
    <summary class="label">${label('original')} · ${day.evidence.length}</summary>
    ${day.evidence.slice(0,count).map(e => html`<div class="rc-row small">
      <div><strong>${e.merchant}</strong><span class="hz-muted">${sourceLabel(e.source)} · ${e.precise ? e.time : e.date}</span></div>
      <div class="rc-trailing"><span class="qz-amount">${e.amount != null ? money(r,e.amount,true) : '—'}</span>
        <span class="hz-muted">${label('atBalance',{amount:money(r,e.balance)})}</span></div>
    </div>`)}
  </details>`;
}

function detail(r, view) {
  const day = r.days.find(d => d.date === view.date);
  if (!day) return '';
  const { count } = view;
  const more = [day.events.length, day.issues.length, day.evidence.length].some(n => n > count) || day.issues.some(i => i.rows.length > count);
  const back = href(r.account.id,r.month) + '&day=' + day.date;
  const add = '/app/new?' + new URLSearchParams({ account:r.account.id, date:day.date, return:back });
  const sameTime = day.events.some((e,i) => i && e.time === day.events[i-1].time);
  return html`<div class="rc-card" id="rc-detail" tabindex="-1">
    <div class="rc-bar">
      <h3 class="heading">${label('dayDetail',{date:formatDate(day.date,'medium')})}</h3>
      ${day.delta ? status('pending',label('delta',{amount:money(r,day.delta,true)})) : day.observed ? status('ok',label('isMatch')) : ''}
    </div>
    <div class="rc-metrics rc-compact">
      ${metric(label('endBalance'),money(r,day.balance))}
      ${day.observed ? html`${metric(label('bankAt',{time:when(day)}),money(r,day.observed.balance))}
        ${metric(label('bookAt'),money(r,day.atBank))}` : metric(label('net'),money(r,day.net,true))}
    </div>
    ${!viewOnly(r) ? html`<div class="rc-tools">
      <a class="hz-btn hz-btn--secondary hz-btn--sm" href="${add}">${icon('plus',{size:'sm'})}${label('add')}</a>
      <button type="button" class="hz-btn hz-btn--secondary hz-btn--sm" data-rc-compare>${label(day.delta ? 'adjust' : 'dailyCheck')}</button>
    </div>` : ''}
    ${clues(r,day,count)}
    ${originals(r,day,count)}
    <div class="rc-book">
      <h4 class="label">${label('txns')} · ${day.events.length}</h4>
      ${sameTime ? html`<span class="caption hz-muted">${label('chronology')}</span>` : ''}
      ${day.events.length ? day.events.slice(0,count).map(({row,time,amount,balance}) => html`<a class="rc-row" href="${entryHref(r,row)}">
        <div><strong>${row.merchant}</strong>
          <span class="small hz-muted">${time === '00:00:00' ? '' : time + ' · '}${sourceLabel(row.source)} · ${flowLabel(row.flow)}</span>
          ${(r.links.get(row.id) || []).map(link => html`<span class="small rc-link">${icon('link',{size:'sm'})}${label('source',{source:sourceLabel(link.crossSource?.source) || label('repayment')})}
            ${link.crossSource?.merchant ? ' · ' + link.crossSource.merchant : ''}</span>`)}
        </div>
        <div class="rc-trailing"><strong class="qz-amount" data-amount>${money(r,amount,true)}</strong>
          ${!sameTime ? html`<span class="small hz-muted">${label('atBalance',{amount:money(r,balance)})}</span>` : ''}
        </div>${icon('chevron-right',{size:'sm'})}
      </a>`) : html`<p class="small hz-muted">${label('emptyDay')}</p>`}
    </div>
    ${more ? html`<button class="hz-textbtn" type="button" data-rc-more>${label('more')}</button>` : ''}
  </div>`;
}
function history(r) {
  return html`<section class="hz-card rc-card">
    <h2 class="heading">${label('history')}</h2>
    ${!r.history.length ? html`<p class="small hz-muted">${label('noHistory')}</p>` : r.history.map(h => html`<div class="rc-log">
      <div class="rc-bar">
        <strong>${label(h.type === 'adjust' ? 'adjusted' : 'verified')} · ${formatDate(h.date,'medium')}</strong>
        <span class="qz-amount" data-amount>${h.type === 'adjust' ? formatMoney(h.before,h.currency) + ' → ' : ''}${formatMoney(h.actual,h.currency)}</span>
      </div>
      <div class="rc-bar">
        <span class="small hz-muted">${formatDateTime(h.at)}${h.note && !amountsHidden() ? ' · ' + h.note : ''}</span>
        ${h.undoneAt ? html`<span class="small hz-muted">${label('deleted',{at:formatDateTime(h.undoneAt)})}</span>` : !viewOnly(r) ?
          r.undoable.has(h.id) ? html`<button type="button" class="hz-textbtn" data-rc-undo="${h.id}">${icon('undo-2',{size:'sm'})}${label('undo')}</button>` : html`<span class="small hz-muted">${label('changedEntry')}</span>` : ''}
      </div>
    </div>`)}
  </section>`;
}

function adjust(r, day, useEvidence = false) {
  const digits = currencyDigits(r.account.currency);
  const fixed = useEvidence && day.observed;
  const time = fixed ? fixed.time : endOfDay;
  let saving = false;
  openDialog({
    title:r.account.name + ' · ' + label('manual'),
    locked:() => saving,
    content:html`<form class="qz-form" novalidate>
      <label class="hz-field"><span class="hz-label">${label('date')}</span>
        <input class="hz-input" type="date" name="date" min="${r.from}" max="${r.to}" value="${day.date}" ${disabled(fixed)} required>
      </label>
      <div class="rc-bar"><span class="small hz-muted">${label('current')} · ${fixed ? when(day) : label('end')}</span><strong class="qz-amount" data-rc-book></strong></div>
      <label class="hz-field"><span class="hz-label">${label('real',{currency:r.account.currency})}</span>
        <input type="text" class="hz-input" inputmode="decimal" name="actual" autocomplete="off" value="${fixed ? valueText(fixed.balance,r) : ''}" required>
        <span class="hz-hint">${label(fixed ? 'bankHelp' : 'manualHelp')}</span>
      </label>
      <label class="hz-field"><span class="hz-label">${label('note')}</span><input class="hz-input" name="note" maxlength="200"></label>
      <div data-rc-preview aria-live="polite"></div>
      <p class="hz-error" role="alert" data-form-error hidden></p>
    </form>`,
    foot:html`<button type="button" class="hz-btn hz-btn--secondary" data-dialog-close>${t('action.cancel')}</button>
      <button type="button" data-rc-post class="hz-btn hz-btn--primary" disabled>${label('post')}</button>`,
    onMount:(root,close) => {
      const form = root.querySelector('form');
      const post = root.querySelector('[data-rc-post]');
      const preview = root.querySelector('[data-rc-preview]');
      const input = form.elements;
      const refresh = () => {
        const active = r.days.find(d => d.date === input.date.value);
        const before = fixed ? day.atBank : active?.balance;
        root.querySelector('[data-rc-book]').textContent = active ? money(r,before) : '—';
        showFormError(form,'');
        const rawActual = input.actual.value.trim();
        const result = computeReconciliation({ currentBalance:before / 100, actualRaw:rawActual, digits });
        const invalid = !result.ok || result.currentBalance !== before / 100 || Math.abs(result.delta) >= 1e12;
        const matched = result.direction === 'matched';
        const canVerify = !fixed && active?.date === r.to;
        post.disabled = saving || !active || invalid || (matched && !canVerify);
        post.textContent = label(matched && canVerify ? 'mark' : 'post');
        preview.innerHTML = String(!active ? notice('warn','',label('dateErr')) :
          !rawActual ? notice('info','',label('fill')) :
          invalid ? notice('warn','',label('err')) :
          matched ? notice('ok','',label('matched')) :
          notice('warn','',label('willAdjust',{amount:formatMoney(result.delta,r.account.currency,{sign:true})})));
      };
      const submit = async event => {
        event.preventDefault();
        if (saving || amountsHidden()) return;
        refresh();
        if (post.disabled) return;
        const args = {date:input.date.value, actual:input.actual.value, note:input.note.value, time, digits, newId, now:new Date().toISOString(), error:label('refresh')};
        saving = true;
        const result = await runCommit(post, draft => recordCheck(draft,r,args,L()),label('done'),{inline:message => showFormError(form,message)});
        saving = false;
        if (result.ok) close();
      };
      form.addEventListener('input',refresh);
      form.addEventListener('submit',submit);
      post.addEventListener('click',submit);
      refresh();
      input.actual.focus();
    },
  });
}

async function mark(r,button) {
  const yes = await confirmDialog({
    title:label('mark'),
    body:html`${r.account.name} · ${money(r,r.balance)}<br>${label('confirmHelp',{date:formatDate(r.to,'medium')})}
      ${r.mismatches.length ? html`<br>${label('confirmWarn')}` : ''}`,
    confirmLabel:label('mark'),
  });
  if (!yes || amountsHidden()) return;
  await runCommit(button, draft => recordCheck(draft,r,{
    date:r.to, actual:valueText(r.balance,r), digits:currencyDigits(r.account.currency), newId, now:new Date().toISOString(), error:label('refresh'),
  },L()),label('done'));
}

async function undo(r,button) {
  const record = r.history.find(h => h.id === button.dataset.rcUndo);
  if (!canUndo(store.ledger,record)) { toast(label('refresh'),{kind:'warn'}); return; }
  const yes = await confirmDialog({title:label('confirmUndo'),confirmLabel:label('undo'),danger:true,
    body:record.type === 'adjust' ? label('undoAdjust',{amount:formatMoney(record.actual-record.before,record.currency,{sign:true})}) : label('undoVerify')});
  if (!yes || amountsHidden()) return;
  await runCommit(button, draft => undoCheck(draft,record.id,new Date().toISOString(),label('refresh')),label('undoDone'));
}

function panel(r, view) {
  const days = visible(r,view);
  if (!days.some(d => d.date === view.date)) {
    view.date = (days.find(d => r.mismatches.includes(d)) || days.find(flagged) || days.findLast(d => d.events.length) || days.at(-1))?.date;
  }
  return html`${dayPicker(r,view)}
    ${view.date ? html`<section class="hz-card rc-focus">${detail(r,view)}</section>` : ''}
  `;
}

export default {
  title:() => label('title'),
  load:initialView,
  render(ctx,view) {
    const r = analyzeReconciliation(store.ledger,{accountId:view.accountId,month:view.month,today:today()},L());
    view.report = r;
    return html`<div class="qz-mb-page rc-page">
      ${moneyTabs('reconcile')}
      ${r ? html`
        ${controls(r)}
        ${viewOnly(r) ? notice('info','',label(r.account.hidden ? 'viewOnly' : 'unmask')) : ''}
        ${r.account.kind === '信用卡' && r.account.repaymentPolicy?.mode !== 'record' ? notice('warn','',label('credit')) : ''}
        ${summary(r)}
        <div class="rc-panel" data-rc-panel>${panel(r,view)}</div>
        <span class="caption hz-muted">${label('diffDefinition')}</span>
        ${history(r)}` :
        emptyState({title:label('noAccount'),text:label('noAccountText'),href:'/app/money/accounts',actionLabel:label('accounts'),iconName:'landmark'})}
    </div>`;
  },
  mount(root,ctx,view) {
    const r = view.report;
    if (!r) return;
    const go = (account,month) => ctx.navigate(href(account,month),{replace:true});
    const container = root.querySelector('[data-rc-panel]');
    const reveal = () => {
      const active = container.querySelector('[data-rc-day][aria-pressed="true"]');
      const bar = container.querySelector('[data-rc-days]');
      if (!active || !bar) return;
      if (bar.scrollWidth > bar.clientWidth) bar.scrollLeft = active.offsetLeft - (bar.clientWidth-active.offsetWidth)/2;
      if (bar.scrollHeight > bar.clientHeight) bar.scrollTop = active.offsetTop - (bar.clientHeight-active.offsetHeight)/2;
    };
    const choose = (date, jump = false) => {
      view.date = date;
      view.count = limit;
      if (jump) {
        view.filter = 'all';
        container.innerHTML = String(panel(r,view));
        reveal();
        container.querySelector('#rc-detail')?.focus({preventScroll:true});
        container.scrollIntoView({block:'start'});
      } else {
        for (const node of container.querySelectorAll('[data-rc-day]')) node.setAttribute('aria-pressed',String(node.dataset.rcDay === date));
        container.querySelector('.rc-focus').innerHTML = String(detail(r,view));
      }
    };
    reveal();
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reveal);
    resize?.observe(container);
    const off = [
      on(root,'change','[name="check-month"]',(_,el) => {
        if (/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(el.value) && el.value <= today().slice(0,7)) go(r.account.id,el.value);
        else { el.value = r.month; toast(label('dateErr'), {kind:'warn'}); }
      }),
      on(root,'change','[name="check-account"]',(_,el) => go(el.value,r.month)),
      on(root,'change','[name="check-stale"]',(_,el) => { if (el.value) go(r.account.id,el.value); }),
      on(root,'click','[data-rc-skip]',(_,el) => go(r.account.id,addMonths(r.from, Number(el.dataset.rcSkip)).slice(0,7))),
      on(root,'click','[data-rc-first]',(_,el) => choose(el.dataset.rcFirst,true)),
      on(root,'click','[data-rc-day]',(_,el) => choose(el.dataset.rcDay)),
      on(root,'change','[name="check-filter"]',(_,el) => {
        view.filter = el.value;
        view.count = limit;
        container.innerHTML = String(panel(r,view));
        reveal();
        container.querySelector('[name="check-filter"]').focus({preventScroll:true});
      }),
      on(root,'click','[data-rc-more]',() => {
        view.count += limit;
        const opened = container.querySelector('details')?.open;
        container.querySelector('.rc-focus').innerHTML = String(detail(r,view));
        if (opened) container.querySelector('details').open = true;
      }),
      on(root,'click','[data-rc-manual]',() => adjust(r,r.days.at(-1))),
      on(root,'click','[data-rc-mark]',(_,button) => mark(r,button)),
      on(root,'click','[data-rc-compare]',() => {
        const day = r.days.find(d => d.date === view.date);
        if (day) adjust(r,day,Boolean(day.delta));
      }),
      on(root,'click','[data-rc-undo]',(_,button) => undo(r,button)),
    ];
    return () => { resize?.disconnect(); off.forEach(stop => stop()); };
  },
};
