import { t, register, formatMoney, formatDate } from '../../../shared/i18n.js';
import { store } from '../../store.js';
import { L } from '../../money.js';
import { html, raw } from '../../ui.js';
import strings from './review.i18n.js';

register(strings);

// The review queue and entry details (including the drawer) offer the same rule choices.
export function hasMerchant(txn) {
  const name = store.classifier.norm(txn.merchant);
  return Boolean(name) && name !== '未命名交易';
}

export function ruleOptions(txn, selected = 'none') {
  const choices = [['none', 'review.nextOnce']];
  if (hasMerchant(txn)) choices.push(['merchant', 'review.nextMerchant']);
  choices.push(['keyword', 'review.nextKeyword']);
  return html`${choices.map(([key, label]) => html`<option value="${key}" ${key === selected ? raw('selected') : ''}>${t(label)}</option>`)}`;
}

export function categoryError(txn, { rule, keyword, category }) {
  const flow = L().flowOf(txn);
  const stored = store.viewCategories.some(item => item.flow === flow && item.label === category);
  if (!category || (!stored && category !== txn.category)) return 'review.errCategory';
  if (rule === 'none') return '';
  if (!['merchant', 'keyword'].includes(rule) || !['income', 'expense'].includes(flow)) return 'review.errRuleFlow';
  if (!stored) return 'review.errRuleCreate';
  if (rule === 'merchant' && !hasMerchant(txn)) return 'review.errMerchant';
  if (rule === 'keyword') {
    const word = store.classifier.norm(keyword);
    if (!word || !store.classifier.recordText(txn).includes(word)) return 'review.errKeyword';
  }
  return '';
}

// Classify against a prospective rule, including existing higher-priority rules.
// The preview never mutates the live ledger.
function plan(ledger, entry, { rule, keyword, category }) {
  const clf = store.classifier;
  const key = clf.norm(rule === 'merchant' ? entry.merchant : keyword);
  const flow = L().flowOf(entry);
  const matches = [];
  if (rule === 'none' || categoryError(entry, { rule, keyword, category })) return { matches };
  const field = rule === 'merchant' ? 'exactRules' : 'rules';
  const rules = { ...ledger[field], [key]: category };
  for (const row of ledger.transactions) {
    if (row.id === entry.id || row.confirmed !== false || row.qzSandbox || L().flowOf(row) !== flow) continue;
    if (row.refundStatus === 'unmatched' || row.role === 'refund' || ['refund','mortgage','fund','legacy-mixed'].includes(row.reviewType)) continue;
    if (rule === 'merchant' ? clf.norm(row.merchant) !== key : !clf.recordText(row).includes(key)) continue;
    const prediction = clf.classify({ ...row, description: row.note, direction: flow, importedCategory: row.category },
      rule === 'keyword' ? rules : ledger.rules, rule === 'merchant' ? rules : ledger.exactRules);
    if (prediction.ruleKind === rule && prediction.ruleKey === key && prediction.sourceCategory === category) matches.push(row);
  }
  return { matches, field, rules };
}

export function applyRule(ledger, entry, spec, expected) {
  const { matches, field, rules } = plan(ledger, entry, spec);
  if (!field || (expected && JSON.stringify(matches.map(row => row.id)) !== expected)) throw Error(t('review.refreshMatches'));
  ledger[field] = rules;
  let changed = 0;
  for (const row of matches) {
    if (!expected && row.category === spec.category) continue;
    row.category = spec.category;
    row.parent = L().parentOf(row, ledger.categories);
    if (expected) {
      row.confirmed = true;
      row.confidence = 1;
      row.reason = '批量确认';
      delete row.needsReview;
      delete row.reviewType;
    } else row.reason = spec.rule === 'merchant' ? '你确认的商铺规则（请核对）' : '你确认的关键词规则（请核对）';
    changed++;
  }
  return changed;
}

export function previewRule(root, entry, spec) {
  const box = root.querySelector('[data-rule-preview]');
  const one = root.querySelector('[data-save-category], [data-action="confirm"]');
  const { matches } = spec.rule === 'none' ? { matches: [] } : plan(store.ledger, entry, spec);
  if (!one.dataset.original) one.dataset.original = one.innerHTML;
  if (!matches.length) {
    box.replaceChildren();
    one.innerHTML = one.dataset.original;
    one.removeAttribute('aria-label');
    return;
  }
  one.textContent = t('review.only');
  one.setAttribute('aria-label', t('review.only'));
  const totals = new Map();
  for (const row of matches) totals.set(row.currency, (totals.get(row.currency) || 0) + Math.round(row.amount * 100));
  const total = [...totals].map(([unit, cents]) => formatMoney(cents / 100, unit)).join(' · ');
  const line = row => html`<div class="small" style="display:flex;gap:8px;justify-content:space-between;overflow-wrap:anywhere">
    <span>${formatDate(row.date,'medium')} · ${row.merchant}</span><strong>${formatMoney(row.amount,row.currency)}</strong></div>`;
  box.innerHTML = String(html`<div class="hz-card hz-card--tint" style="padding:14px;display:grid;gap:10px;min-width:0">
    <strong>${t('review.matches', { count: matches.length, total })}</strong>
    ${matches.slice(0,3).map(line)}
    ${matches.length > 3 ? html`<details><summary class="hz-textbtn">${t('review.showMore',{ count: matches.length - 3 })}</summary><div data-more-matches style="max-height:260px;overflow:auto"></div></details>` : ''}
    <button type="button" class="hz-btn hz-btn--primary" data-confirm-rule="${entry.id}">${t('review.together', { count: matches.length + 1 })}</button>
  </div>`);
  box.querySelector('details')?.addEventListener('toggle', event => {
    if (event.target.open) box.querySelector('[data-more-matches]').innerHTML = matches.slice(3).map(row => String(line(row))).join('');
  });
  box.querySelector('button').dataset.matchIds = JSON.stringify(matches.map(row => row.id));
}
