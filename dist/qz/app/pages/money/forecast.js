import { t, formatDate, formatMoney } from '../../../shared/i18n.js';
import { amountsHidden } from '../../../shared/prefs.js';
import { html, raw, icon, on } from '../../ui.js';
import { store } from '../../store.js';
import { today, homeCurrency, monthRange, categoryIcon, categoryLabel } from '../../money.js';
import { moneyTabs } from './tabs.js';
import { addMonths } from './_money-b-shared.js';
import { activeAccounts } from './_forecast.js';
import { dateOK, plusDays, normalizeRecurring } from './_schedule.js';
import { fc, moneyPlan } from './_forecast-summary.js';
import { editSchedule } from './_plan-dialog.js';

const fmt = (value, currency) => html`<span class="qz-amount" data-amount>${formatMoney(value,currency)}</span>`;
const selected = v => v ? raw('selected') : '';
const short = date => formatDate(date,'short');
const invoice = event => event.template?.name || event.entry.merchant || categoryLabel(event.entry.category);
const plus = (n, cur) => formatMoney(n,cur,{sign:true});
const sums = (key, value, foot) => html`<div><span class="small hz-muted">${fc(key)}</span><strong>${value}</strong><span class="small hz-muted">${foot}</span></div>`;

function controls(view, list) {
  return html`<div class="fc-between fc-actions">
    <div class="fc-cluster">
      <select class="hz-select" id="fc-scope" aria-label="${fc('scope')}">
        <option value="">${fc('cash')}</option>
        <option value="*" ${selected(view.scope === '*')}>${fc('all')}</option>
        ${list.map(a => html`<option value="${a.id}" ${selected(view.scope === a.id)}>${a.name} · ${a.currency}</option>`)}
      </select>
      <select class="hz-select" id="fc-days" aria-label="${fc('duration')}">${[7,30,90].map(n => html`<option value="${n}" ${selected(n===view.days)}>${fc('days',{n})}</option>`)}</select>
    </div>
    <div class="fc-cluster">
      <a href="/app/money/subscriptions" class="hz-btn hz-btn--secondary">${t('moneyTabs.subscriptions')}</a>
      <button class="hz-btn hz-btn--primary" data-plan="">${icon('plus')}${fc('add')}</button>
    </div>
  </div>`;
}

// Selectable daily balances share the same calculation as the calendar and list.
function plot(f,view) {
  if (amountsHidden() || f.missing.length) return '';
  const rows = f.timeline.slice(0,f.days);
  const high = Math.max(f.initial, ...rows.map(d=>d.balance));
  const low = Math.min(f.initial, ...rows.map(d=>d.balance));
  const x = i => (i + .5) / f.days * 1000;
  const y = amount => high === low ? 47 : 85 - (amount-low) / (high-low) * 75;
  const points = [[0,y(f.initial)],...rows.map((d,i)=>[x(i),y(d.balance)]),[1000,y(f.closing)]].map(([a,b])=>a.toFixed(2)+','+b.toFixed(2)).join(' ');
  const focus = rows.find(row => row.date === view.date) || rows[0];
  return html`<div class="fc-plot">
    <div class="fc-track" style="--pick:${x(rows.indexOf(focus))/10}%"><svg viewBox="0 0 1000 96" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0,96 L${points} L1000,96Z" fill="var(--tide)" opacity=".09"/>
      ${low<0 && high>=0 ? html`<path d="M0 ${y(0)}H1000" stroke="var(--danger)" stroke-dasharray="4 4"/>` : ''}
      <polyline points="${points}" fill="none" stroke="var(--tide)" stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    </svg></div>
    <input id="fc-scrub" type="range" min="0" max="${rows.length-1}" value="${rows.indexOf(focus)}" aria-label="${fc('closing')}" aria-valuetext="${short(focus.date)} · ${formatMoney(focus.balance,f.currency)}">
    <div class="fc-between small hz-muted"><span>${short(today())}</span><output for="fc-scrub">${short(focus.date)} · ${formatMoney(focus.balance,f.currency)}</output><span>${short(f.until)}</span></div>
  </div>`;
}

function summary(f, view) {
  const amount = n => f.missing.length ? '—' : fmt(n,f.currency);
  return html`<section class="hz-card fc-summary">
    <div class="fc-figures">
      ${sums('now',amount(f.initial),short(today()))}
      ${sums('arrive',amount(f.inflow),f.opening ? html`${fc('opening')} ${amount(f.opening)}` : '')}
      ${sums('leave',amount(f.outflow),view.everyday ? fc('daily',{amount:formatMoney(f.daily,f.currency)}) : '')}
      ${sums('lowest',amount(f.lowest.balance),f.missing.length ? '' : short(f.lowest.date))}
      ${sums('future',amount(f.closing),short(f.until))}
    </div>
    ${plot(f,view)}
    <div class="fc-between">
      <label class="fc-check"><input type="checkbox" id="fc-daily" ${view.everyday ? raw('checked') : ''}>${fc('variable')}</label>
      <details><summary>${fc('method')}</summary><p>${fc('explain')}</p><p>${fc('basis')}</p><p>${fc('match')}</p></details>
    </div>
    ${f.approximate ? html`<p class="small hz-muted">${fc('fx')}</p>` : ''}
    ${f.unknownAccount ? html`<p class="fc-warning">${fc('unknown')}</p>` : ''}
    ${f.missing.length ? html`<p class="fc-warning">${fc('missing',{currencies:f.missing.join(', ')})}</p>` : html`
      ${!view.scope && f.allowance !== null ? html`<a class="fc-link" href="/app/money/budgets">${icon('wallet',{size:'sm'})}${fc('pace',{reserved:formatMoney(f.reserved,homeCurrency()),daily:formatMoney(f.allowance,homeCurrency())})}</a>` : ''}
      ${f.nextIncome ? html`<p class="fc-link">${icon('banknote',{size:'sm'})}${fc('toPay',{date:short(f.nextIncome),amount:formatMoney(f.beforeIncome,f.currency)})}</p>` : ''}`}
    ${f.warnings.map(msg=>html`<p class="fc-warning">${icon('triangle-alert',{size:'sm'})} ${fc('warning',{account:msg.account.name,date:short(msg.date),amount:formatMoney(msg.balance,msg.account.currency)})}</p>`)}
  </section>`;
}

function calendar(f,view,range) {
  const startDay = Number(store.qz.prefs.weekStart) || 0;
  const offset = (new Date(range.from + 'T00:00:00Z').getUTCDay() - startDay + 7) % 7;
  const days = Array.from({length:Number(range.to.slice(-2))},(_,i)=>plusDays(range.from,i));
  return html`<section class="hz-card fc-month">
    <div class="fc-between">
      <h2 class="heading">${formatDate(range.from,'monthYear')}</h2>
      <div class="fc-cluster">
        <button class="hz-btn hz-btn--ghost hz-btn--icon" id="fc-prev" data-month="-1" aria-label="${fc('prev')}" ${range.from <= addMonths(today(),-12) ? raw('disabled') : ''}>${icon('chevron-left')}</button>
        <button class="hz-textbtn" data-month="0">${fc('today')}</button>
        <button class="hz-btn hz-btn--ghost hz-btn--icon" id="fc-next" data-month="1" aria-label="${fc('nextMonth')}" ${range.from >= addMonths(today(),12) ? raw('disabled') : ''}>${icon('chevron-right')}</button>
      </div>
    </div>
    <div class="fc-grid">
      ${Array.from({length:7},(_,i)=>html`<span class="small hz-muted">${formatDate(plusDays('2026-01-04',i+startDay),'weekdayShort')}</span>`)}
      ${Array.from({length:offset},()=>html`<span></span>`)}
      ${days.map((date,i)=>{
        const events = (f.byDay.get(date)||[]).filter(event=>!view.status || event.status===view.status);
        const kinds = [...new Set(events.map(e=>e.status))];
        const text = events.length ? events.slice(0,3).map(invoice).join(' · ') : '';
        return html`<button class="fc-day" id="day-${date}" data-date="${date}" aria-pressed="${date===view.date}"
          ${date===today()? raw('aria-current="date"'):''} aria-label="${fc('dayHint',{date:formatDate(date,'medium'),n:events.length,status:kinds.map(k=>fc(k)).join(', ')})}" title="${text}">
          <span>${i+1}</span><span class="fc-dots">${kinds.map(k=>html`<i class="fc-${k}"></i>`)}</span>
          <span class="fc-bill-name">${events.length>1?fc('events',{n:events.length}):text}</span>
        </button>`;
      })}
    </div>
    <div class="fc-key">${['expected','logged','overdue','booked'].map(k=>html`<span><i class="fc-${k}"></i>${fc(k)}</span>`)}</div>
  </section>`;
}

function billRow(event) {
  const { entry:e, row, template:tpl, date, status } = event;
  const detail = row ? '/app/money/entry/' + encodeURIComponent(row.id)
    : '/app/new?template=' + encodeURIComponent(tpl.id) + '&date=' + date + '&return=' + encodeURIComponent('/app/money/forecast?date=' + date);
  return html`<div class="fc-row">
    <span class="hz-cat hz-cat--sm">${icon(categoryIcon(e.category,e.flow))}</span>
    <div class="fc-desc"><a href="${detail}">${invoice(event)}</a>
      <span class="small hz-muted">${short(date)} · ${fc(status)}${e.account ? ' · ' + e.account : ''}</span>
      ${row && event.plannedDate && event.plannedDate !== date ? html`<span class="small hz-muted">${fc('plannedFor',{date:short(event.plannedDate)})}</span>` : ''}
    </div>
    <div class="fc-figure"><strong class="qz-amount" data-amount>${plus(e.amount,e.currency)}</strong>
      <div class="fc-cluster">
        ${tpl ? html`<button data-plan="${tpl.id}" class="hz-textbtn">${fc('fix')}</button>` : ''}
        ${!row ? html`<a href="${detail}" class="hz-textbtn">${fc('record')}</a>` : ''}
      </div>
    </div>
  </div>`;
}

function agenda(f, view, range) {
  const day = f.timeline.find(row=>row.date===view.date);
  const show = f.events.filter(e=>(view.monthList ? e.date>=range.from && e.date<=range.to : e.date===view.date) && (!view.status || view.status===e.status));
  return html`<section class="hz-card fc-agenda">
    <div class="fc-between">
      <div class="fc-mode">${['day','list'].map(k=>html`<button class="hz-chip" data-view="${k}" aria-pressed="${view.monthList === (k==='list')}">${fc(k)}</button>`)}</div>
      <select id="fc-status" class="hz-select" aria-label="${fc('filter')}">
        ${['','expected','overdue','logged','booked'].map(k=>html`<option value="${k}" ${selected(view.status===k)}>${fc(k||'allStatus')}</option>`)}
      </select>
    </div>
    <h2 class="heading">${formatDate(view.date, view.monthList?'monthYear':'weekday')}</h2>
    ${!view.monthList && day && !f.missing.length ? html`<div class="fc-between small"><span class="hz-muted">${fc('closing')}</span>${fmt(day.balance,f.currency)}</div>` : ''}
    <div class="fc-scroll">${show.length ? show.map(billRow) : html`<p class="hz-muted small">${fc(view.monthList?'monthEmpty':'dateEmpty')}</p>`}</div>
    <button class="hz-textbtn" data-plan="">${icon('plus',{size:'sm'})}${fc('add')}</button>
  </section>`;
}

function plans() {
  const schedules = store.ledger.templates.filter(x=>x?.entry && normalizeRecurring(x.recurring));
  return html`<section class="hz-card fc-plans">
    <div class="fc-between"><h2 class="heading">${fc('plans')}</h2><span class="small hz-muted">${fc('based')}</span></div>
    ${schedules.length ? schedules.map(tpl=>{
      const e=tpl.entry, s=tpl.recurring;
      return html`<div class="fc-row">
        <span class="hz-cat hz-cat--sm">${icon(categoryIcon(e.category,e.flow))}</span>
        <div class="fc-desc"><strong>${tpl.name}</strong><span class="small hz-muted">${[fc(s.cadence),e.account,s.paused ? fc('paused') : s.endDate && s.endDate<today()?fc('ended'):null].filter(Boolean).join(' · ')}</span></div>
        ${fmt(e.amount,e.currency)}
        <button class="hz-textbtn" data-plan="${tpl.id}">${fc('edit')}</button>
      </div>`;
    }) : html`<p class="hz-muted">${fc('noPlans')}</p>`}
  </section>`;
}

export default {
  title: () => fc('title'),
  load(ctx) {
    const date = ctx.query.get('date');
    const valid = dateOK(date) && date>=addMonths(today(),-12) && date<addMonths(today(),13);
    return { date:valid?date:today(), days:30, everyday:false, scope:ctx.query.get('account')||'',
      monthList:!valid, status:'', edit:ctx.query.get('template') };
  },
  render(ctx,view) {
    const list = activeAccounts(store.ledger.accounts);
    if (view.scope !== '*' && !list.some(a=>a.id===view.scope)) view.scope = '';
    const range = monthRange(view.date);
    const f = moneyPlan({...view,calendarFrom:range.from,calendarTo:range.to});
    view.timeline = f.timeline;
    return html`${moneyTabs('forecast')}<div class="fc-page">
      ${controls(view,list)}
      ${!list.length ? html`<p class="small">${fc('empty')} · <a class="hz-textbtn" href="/app/money/accounts">${fc('newAccount')}</a></p>` : ''}
      ${summary(f,view)}
      <div class="fc-calendar">${calendar(f,view,range)}${agenda(f,view,range)}</div>
      ${plans()}
    </div>`;
  },
  mount(root,ctx,view) {
    const update = patch => { Object.assign(view,patch); ctx.rerender(); };
    const open = id => editSchedule(id,view.date,view.scope==='*'?'':view.scope,plan=>{
      const start = plan.recurring.startDate;
      if (!id && start && start>=addMonths(today(),-12) && start<addMonths(today(),13)) update({date:start,monthList:true});
    });
    if (view.edit) { const id=view.edit; view.edit=''; open(id); }
    const events = [
      on(root,'change','#fc-scope',(_,el)=>update({scope:el.value})),
      on(root,'change','#fc-days',(_,el)=>update({days:Number(el.value)})),
      on(root,'change','#fc-daily',(_,el)=>update({everyday:el.checked})),
      on(root,'change','#fc-status',(_,el)=>update({status:el.value})),
      on(root,'click','[data-plan]',(_,el)=>open(el.dataset.plan)),
      on(root,'click','[data-view]',(_,el)=>update({monthList:el.dataset.view==='list'})),
      on(root,'click','[data-month]',(_,el)=>{
        const n=Number(el.dataset.month); update({date:n?addMonths(view.date,n):today(),monthList:Boolean(n)});
      }),
      on(root,'click','[data-date]',(_,el)=>{
        const date=el.dataset.date;
        update({date,monthList:false});
        root.querySelector('#day-'+date)?.focus({preventScroll:true});
      }),
      on(root,'input','#fc-scrub',(_,el)=>{
        const day=view.timeline[Number(el.value)];
        const text=short(day.date)+' · '+formatMoney(day.balance,store.ledger.accounts.find(a=>a.id===view.scope)?.currency||homeCurrency());
        root.querySelector('.fc-track').style.setProperty('--pick', (Number(el.value)+.5)/view.days*100+'%');
        root.querySelector('.fc-plot output').textContent=text;
        el.setAttribute('aria-valuetext',text);
      }),
      on(root,'change','#fc-scrub',(_,el)=>update({date:view.timeline[Number(el.value)].date,monthList:false})),
    ];
    return () => events.forEach(off=>off());
  },
};
