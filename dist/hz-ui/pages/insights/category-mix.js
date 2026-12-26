import { esc, lang, money, t } from '../../app/legacy-adapter.js';

// QingZhangLedger.group supplies the same ordered groups used by the CSV and drill-down.
export function renderCategoryMix(groups, currency, flow) {
  const english = lang() === 'en';
  if (!groups.length) return `<p class="small hz-muted">${esc(t(flow === 'expense' ? 'insights.noexp' : 'insights.noincome'))}</p>`;

  const rows = groups.map(group => ({
    ...group,
    amountCents: globalThis.QingZhangLedger.cents(group.amount),
  }));
  const { totalCents, slices } = globalThis.QingZhangReportStats.donutSlices(rows);
  const canShowShare = totalCents > 0 && rows.every(row => row.amountCents >= 0);
  const share = cents => {
    const percent = cents / totalCents * 100;
    return percent > 0 && percent < 0.1 ? '&lt;0.1%' : `${percent.toFixed(1)}%`;
  };
  const value = cents => esc(money(cents / 100, currency));
  const other = slices.find(slice => slice.isOther);
  const headCount = other ? slices.length - 1 : rows.length;
  const colorOf = slice => slice.isOther ? '--ink-muted' : slice.colorVar;

  // Size each sector from unrounded cents. Rounded labels can sum to 99.9%.
  let through = 0;
  const stops = canShowShare ? slices.map(slice => {
    const start = through / totalCents * 100;
    through += slice.amountCents;
    return `var(${colorOf(slice)}) ${start}% ${through / totalCents * 100}%`;
  }) : [];
  const fill = stops.length === 1 ? `var(${colorOf(slices[0])})` : `conic-gradient(${stops.join(',')})`;
  const dot = color => color ? `<i class="hz-mix-dot" style="background:var(${color})" aria-hidden="true"></i>` : '';
  const renderRow = (row, color) => `<li><button type="button" class="hz-mix-row" data-analysis-group="${esc(row.name)}">
    <span class="hz-mix-name">${dot(color)}<span>${esc(row.name)}</span></span>
    <span class="hz-mix-value">${value(row.amountCents)}${canShowShare ? `<small>${share(row.amountCents)}</small>` : ''}</span>
  </button></li>`;
  const totalLabel = flow === 'expense'
    ? (english ? 'Total spending' : '支出合计')
    : (english ? 'Total income' : '收入合计');
  const remainder = rows.slice(headCount);
  return `<div class="hz-mix-summary">
      ${canShowShare ? `<div class="hz-donut" aria-hidden="true" style="background:${fill}"></div>` : ''}
      <div><span class="small hz-muted">${totalLabel}</span><strong>${value(totalCents)}</strong></div>
    </div>
    <ol class="hz-mix-list">${rows.slice(0, headCount).map((row, i) => renderRow(row, canShowShare && colorOf(slices[i]))).join('')}</ol>
    ${other ? `<details class="hz-mix-more">
      <summary><span class="hz-mix-row"><span class="hz-mix-name">${dot(canShowShare && colorOf(other))}
        <span>${english ? 'Other categories' : '其余分类'} (${remainder.length})</span></span>
        <span class="hz-mix-value">${value(other.amountCents)}${canShowShare ? `<small>${share(other.amountCents)}</small>` : ''}</span>
      </span></summary>
      <ol class="hz-mix-list" start="${headCount + 1}">${remainder.map(row => renderRow(row)).join('')}</ol>
    </details>` : ''}`;
}
