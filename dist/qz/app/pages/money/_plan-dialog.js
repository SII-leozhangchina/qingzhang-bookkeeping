import { t, register, formatDate } from '../../../shared/i18n.js';
import { amountsHidden } from '../../../shared/prefs.js';
import { html, raw, openDialog, toast } from '../../ui.js';
import { store, commitErrorMessage } from '../../store.js';
import { newId } from '../../model.js';
import { today, homeCurrency, flowLabel } from '../../money.js';
import { activeAccounts } from './_forecast.js';
import { buildTemplateFromEntry, normalizeRecurring } from './_entry-assist.js';
import { categoryOptions } from './_money-b-shared.js';
import { categoriesFor, coffer } from './_money-a-shared.js';
import { parseDecimalAmount } from './_reconcile-split.js';
import { plusDays, dateOK } from './_schedule.js';
import strings from './forecast.i18n.js';
register(strings);
const label = key => t('fc.' + key);
const option = (val, text, selected) => html`<option value="${val}" ${val === selected ? raw('selected') : ''}>${text}</option>`;
const field = (key, control) => html`<label class="hz-field" data-plan-field="${key}"><span class="hz-label">${label(key)}</span>${control}</label>`;
const select = (name, choices) => html`<select class="hz-select" name="${name}">${choices}</select>`;

export function editSchedule(id, date, accountId, after) {
  if (id && amountsHidden()) return toast(label('hidden'), {kind:'warn'});
  const tpl = id && store.ledger.templates.find(x => x?.id === id);
  if (id && !tpl) return;
  if (id && store.qz.subscriptions?.items?.some(item => item.templateId === id && item.status === 'cancelled'))
    return toast(label('planAgain'), {kind:'warn'});
  const accounts = activeAccounts(store.ledger.accounts);
  const entry = tpl?.entry || {};
  const flow = entry.flow || 'expense';
  const schedule = normalizeRecurring(tpl?.recurring) || { cadence:'monthly' };
  const start = schedule.startDate || date || today();
  const weekday = new Date(start + 'T00:00:00Z').getUTCDay();
  const choices = selected => [option('', label('noAccount'), selected),
    ...accounts.map(a => option(a.id, a.name + ' · ' + a.currency, selected)),
    selected && !accounts.some(a => a.id === selected) ? option(selected, label('unavailable'), selected) : ''];
  let busy = false;
  openDialog({
    title: label(tpl ? 'edit' : 'add'), locked: () => busy,
    content: html`<form id="fc-form" class="fc-form">
      ${field('one', html`<input class="hz-input" name="title" value="${tpl?.name || ''}" maxlength="60" required>`)}
      ${field('name', html`<input class="hz-input" name="merchant" value="${entry.merchant || ''}" maxlength="100">`)}
      ${field('flow',select('flow',['expense','income','transfer'].map(f => option(f,flowLabel(f),flow))))}
      ${field('cat',select('category',categoryOptions(categoriesFor(flow),entry.category)))}
      ${field('account',select('account',choices(tpl ? entry.accountId : accountId)))}
      ${field('amount',html`<input class="hz-input" name="amount" inputmode="decimal" value="${Math.abs(entry.amount) || ''}" required><span class="hz-hint" data-unit></span>`)}
      ${field('target',select('target',choices(entry.targetAccountId)))}
      ${field('receive',html`<input class="hz-input" name="receive" inputmode="decimal" value="${entry.targetAmount || ''}">`)}
      ${field('cadence',select('cadence',['weekly','monthly','quarterly','yearly'].map(c => option(c,label(c),schedule.cadence))))}
      ${field('dayOfMonth',html`<input class="hz-input" type="number" min="1" max="31" name="day" value="${schedule.dayOfMonth || Number(start.slice(-2))}" required>`)}
      ${field('weekday',select('weekday',Array.from({length:7},(_,i) => option(i,formatDate(plusDays('2026-01-04',i),'weekdayShort'),schedule.weekday ?? weekday))))}
      ${field('start',html`<input class="hz-input" type="date" name="start" min="1900-01-01" max="9998-12-31" value="${id && !schedule.startDate ? '' : start}" ${id && !schedule.startDate ? '' : raw('required')}>`)}
      ${field('end',html`<input class="hz-input" type="date" name="end" min="1900-01-01" max="9998-12-31" value="${schedule.endDate || ''}">`)}
      ${tpl ? html`<label class="fc-check"><input type="checkbox" name="paused" ${schedule.paused ? raw('checked') : ''}>${label('pause')}</label>` : ''}
      <p class="hz-hint">${label('hint')}</p><p class="hz-error" role="alert" hidden></p>
    </form>`,
    foot: html`<button class="hz-btn hz-btn--secondary" data-dialog-close>${t('action.cancel')}</button>
      <button class="hz-btn hz-btn--primary" form="fc-form" type="submit">${t('action.save')}</button>`,
    onMount(root, close) {
      const form = root.querySelector('form'), f = form.elements;
      const find = input => accounts.find(a => a.id === input.value);
      const unit = () => find(f.account)?.currency || entry.currency || homeCurrency();
      const show = (key, state) => { root.querySelector(`[data-plan-field="${key}"]`).hidden = !state; };
      function sync() {
        const transfer = f.flow.value === 'transfer';
        const cross = transfer && find(f.target) && find(f.target).currency !== unit();
        show('target', transfer); show('receive', cross);
        f.receive.required = Boolean(cross);
        const weekly = f.cadence.value === 'weekly';
        show('dayOfMonth', !weekly); show('weekday', weekly); f.day.disabled = weekly;
        f.start.required = !id || Boolean(schedule.startDate) || ['yearly','quarterly'].includes(f.cadence.value);
        root.querySelector('[data-unit]').textContent = unit();
      }
      f.flow.addEventListener('change', () => {
        f.category.innerHTML = String(categoryOptions(categoriesFor(f.flow.value), f.flow.value === flow ? entry.category : ''));
      });
      f.start.addEventListener('change', () => {
        if (dateOK(f.start.value)) {
          f.day.value = Number(f.start.value.slice(-2));
          f.weekday.value = new Date(f.start.value+'T00:00:00Z').getUTCDay();
        }
      });
      form.addEventListener('change', sync); sync();
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (busy) return;
        const issue = msg => { const p = form.querySelector('[role=alert]'); p.hidden = false; p.textContent = msg; p.scrollIntoView({block:'nearest'}); };
        const transfer = f.flow.value === 'transfer', acc = find(f.account), target = transfer && find(f.target);
        const name = f.title.value.trim(), startDate = f.start.value, endDate = f.end.value;
        const amount = parseDecimalAmount(f.amount.value,{digits:coffer().amountDigits(unit())});
        const receive = target && target.currency !== unit() ? parseDecimalAmount(f.receive.value,{digits:coffer().amountDigits(target.currency)}) : amount;
        if (!name || !f.category.value || !amount.ok || !receive.ok || (f.account.value && !acc)
          || (transfer && (!acc || !target || acc.id === target.id)) || (endDate && endDate < startDate)) return issue(label('failed'));
        const category = categoriesFor(f.flow.value,{includeHidden:true}).find(c => c.label === f.category.value);
        const recurring = {cadence:f.cadence.value, dayOfMonth:Number(f.day.value), weekday:Number(f.weekday.value),
          startDate, endDate, paused:f.paused?.checked};
        const plan = buildTemplateFromEntry({...entry, flow:f.flow.value, category:f.category.value,
          parent:category?.parent, merchant:f.merchant.value.trim() || name, currency:unit(),
          accountId:acc?.id, account:acc?.name, amount:amount.value * (f.flow.value === 'income' ? 1 : -1),
          targetAccountId:target?.id, targetAccount:target?.name, targetCurrency:target?.currency, targetAmount:transfer ? receive.value : 0,
        },{name, id:id || newId('tpl'), recurring});
        busy = true;
        const save = root.querySelector('[type=submit]'); save.disabled = true;
        const result = await store.commit(book => {
          const i = book.templates.findIndex(tpl => tpl?.id === plan.id);
          if (id && i < 0) throw new Error(label('failed'));
          if (i === -1 && book.templates.length >= 100) throw new Error(label('limit'));
          if (i === -1) book.templates.push(plan);
          else book.templates[i] = {...book.templates[i], ...plan};
        });
        busy = false; save.disabled = false;
        if (!result.ok) return issue(commitErrorMessage(result.error));
        close(); toast(label('saved')); after?.(plan);
      });
    },
  });
}
