// Shared horizontal scale for all three panels. A preview only moves the
// cursor. A click, tap or key press also moves the snapshot and attribution.
import { html, icon, on } from '../../ui.js';
import { t, formatMoney, formatDate } from '../../../shared/i18n.js';
import { amountsHidden } from '../../../shared/prefs.js';

const colors = ['var(--chart-1)', 'var(--chart-4)', 'var(--ink)', 'var(--agent)'];
const dashes = ['none', '8 3', '2 3', '8 3 2 3'];
const x = (i, length) => 100 * (i + 0.5) / length;
const clamp = (i, length) => Math.max(0, Math.min(length - 1, i));
const valueAt = (view, i) => view.points[clamp(i, view.points.length)];

export function periodText(point) {
  const end = formatDate(point.to, 'medium');
  return point.from === point.to ? end : `${formatDate(point.from, 'medium')} – ${end}`;
}

function lineSeries(view) {
  const { history, points, compare } = view;
  if (view.split) return [
    { label: t('assets.assets'), values: points.map(p => p.assets) },
    { label: t('assets.debt'), values: points.map(p => p.debt) },
  ];
  if (!compare.length) return [{ label: t('assets.net'), values: points.map(p => p.net) }];
  return compare.map(i => ({
    label: history.selected[i].name,
    values: points.map(p => history.accountAt(i, p.to).converted),
  }));
}

function plot(series, bars, currency) {
  const values = series.flatMap(s => s.values);
  const n = series[0].values.length;
  let top = Math.max(...values), bottom = Math.min(...values);
  if (bars) { top = Math.max(0, top); bottom = Math.min(0, bottom); }
  if (top === bottom) {
    const pad = Math.max(1, Math.ceil(Math.abs(top) / 20));
    top += pad;
    if (!bars) bottom -= pad;
  }
  const y = value => 93 - 86 * (value - bottom) / (top - bottom);
  const zero = y(Math.max(bottom, Math.min(top, 0)));
  const px = i => (x(i, n) * 10).toFixed(2);
  const paths = series.map(({ values }, index) => {
    if (bars) {
      const width = Math.min(64, 690 / n);
      const d = values.map((value, i) => value ? `M${(+px(i) - width / 2).toFixed(2)} ${zero.toFixed(2)}v${(y(value) - zero).toFixed(2)}h${width.toFixed(2)}V${zero.toFixed(2)}Z` : '').join(' ');
      return html`<path fill="${bars === 'income' ? colors[0] : colors[1]}" d="${d}"/>`;
    }
    const d = values.map((v, i) => `${i ? 'L' : 'M'}${px(i)} ${y(v).toFixed(2)}`).join(' ');
    return html`
      ${series.length === 1 ? html`<path d="${d} V100 H${px(0)} Z" fill="url(#qza-fill)"/>` : ''}
      <path d="${d}" fill="none" stroke="${colors[index]}" stroke-linejoin="round" stroke-dasharray="${dashes[index]}" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
  });
  const money = value => formatMoney(value, currency, { decimals: top - bottom >= 100 ? 0 : undefined });
  return html`<div class="qza-plot${bars ? ' is-bar' : ''}" aria-hidden="true">
    <div class="qza-scale small hz-muted"><span>${money(top)}</span><span>${money(bottom)}</span></div>
    <div class="qza-field" data-asset-plot>
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none">
        ${!bars ? html`<defs><linearGradient id="qza-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--chart-1)" stop-opacity=".24"/><stop offset="1" stop-color="var(--chart-1)" stop-opacity=".015"/></linearGradient></defs>` : ''}
        <path d="${bars ? 'M0 7 H1000 M0 93 H1000' : 'M0 7 H1000 M0 50 H1000 M0 93 H1000'}" fill="none" stroke="var(--line)" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>
        ${top >= 0 && bottom <= 0 ? html`<path d="M0 ${zero}H1000" stroke="var(--line-strong)" vector-effect="non-scaling-stroke"/>` : ''}
        ${paths}
      </svg>
      <i class="qza-cursor"></i>
      ${series.map(({ values }, i) => html`<i class="qza-dot" data-heights="${values.map(v => y(v).toFixed(2)).join(',')}" style="border-color:${bars === 'expense' ? colors[1] : colors[i]}"></i>`)}
    </div>
  </div>`;
}

export function chartBody(view) {
  const { history: { display }, points, index } = view;
  if (amountsHidden()) return html`<p class="hz-muted">${t('assets.hidden')}</p>`;
  const lines = lineSeries(view);
  const series = [
    ...lines,
    { label: t('assets.income'), values: points.map(p => p.impact.income) },
    { label: t('assets.expense'), values: points.map(p => -p.impact.expense) },
  ];
  const daily = points.every(p => p.from === p.to);
  const key = v => formatMoney(v, display);
  const width = x(index, points.length);
  const captions = points.map(periodText);
  return html`
    <div class="qza-control">
      <div class="qza-step">
        <button type="button" data-asset-step="-1" class="hz-btn hz-btn--ghost hz-btn--icon" aria-label="${t('assets.earlier')}">${icon('chevron-left')}</button>
        <span data-asset-label>${captions[index]}</span>
        <button type="button" data-asset-step="1" class="hz-btn hz-btn--ghost hz-btn--icon" aria-label="${t('assets.later')}">${icon('chevron-right')}</button>
      </div>
      <span class="small hz-muted">${t(daily ? 'assets.unitDay' : 'assets.unitPeriod')} · ${display}</span>
    </div>
    <div class="qza-graph" id="assets-graph" data-asset-graph tabindex="0" role="slider" aria-label="${t('assets.select')}"
      aria-valuemin="1" aria-valuemax="${points.length}" aria-valuenow="${index + 1}" aria-describedby="assets-instructions" style="--cursor:${width}%">
      ${['', 'income', 'expense'].map((kind, part) => {
        const offset = part ? lines.length + part - 1 : 0;
        const entries = !part ? lines : [series[offset]];
        return html`<div class="qza-panel">
          <div class="qza-signals">${entries.map((s, i) => html`<span>
            <i style="background:${colors[kind === 'expense' ? 1 : i]}"></i>
            <span class="small hz-muted">${s.label}</span>
            <strong class="qz-amount" data-amount data-asset-value="${offset + i}">${key(s.values[index])}</strong>
          </span>`)}</div>
          ${plot(entries, kind, display)}
        </div>`;
      })}
      <div class="qza-axis small hz-muted"><span>${formatDate(points[0].from, 'medium')}</span>${points.length > 1 ? html`<span>${formatDate(points.at(-1).to, 'medium')}</span>` : ''}</div>
    </div>
    <div class="qza-flex">
      <span class="small hz-muted" id="assets-instructions"><span class="qza-pointer">${t('assets.cursor')}</span><span class="qza-touch">${t('assets.touch')}</span></span>
      <div class="qza-actions">
        ${daily ? '' : html`<button class="hz-textbtn" type="button" data-asset-zoom>${t('assets.expand')}</button>`}
        <button class="hz-textbtn" type="button" data-asset-detail="point">${t('assets.details')}${icon('chevron-right', { size: 'sm' })}</button>
      </div>
    </div>
    <div class="hz-visually-hidden"><table><caption>${t('assets.table')}</caption>
      <thead><tr><th scope="col">${t('assets.period')}</th>${series.map(s => html`<th scope="col">${s.label}</th>`)}</tr></thead>
      <tbody>${points.map((p, i) => html`<tr><th scope="row">${captions[i]}</th>${series.map(s => html`<td>${key(s.values[i])}</td>`)}</tr>`)}</tbody>
    </table></div>`;
}

// Keep preview movement local to the graph. Snapshot changes also update the page.
export function bindChart(root, view, update) {
  const graph = root.querySelector('[data-asset-graph]');
  if (!graph) return () => {};
  const series = [
    ...lineSeries(view),
    { label: t('assets.income'), values: view.points.map(p => p.impact.income) },
    { label: t('assets.expense'), values: view.points.map(p => -p.impact.expense) },
  ];
  const values = [...graph.querySelectorAll('[data-asset-value]')];
  const heights = [...graph.querySelectorAll('.qza-dot')].map(dot => [dot, dot.dataset.heights.split(',')]);
  const label = root.querySelector('[data-asset-label]');
  const n = view.points.length;
  const prev = root.querySelector('[data-asset-step="-1"]'), next = root.querySelector('[data-asset-step="1"]');
  let shown = -1;
  function paint(i) {
    if (shown === i) return;
    shown = i;
    label.textContent = periodText(valueAt(view, i));
    graph.style.setProperty('--cursor', x(i, n) + '%');
    heights.forEach(([dot, levels]) => dot.style.top = levels[i] + '%');
    const text = series.map((s, j) => {
      const v = formatMoney(s.values[i], view.history.display);
      values[j].textContent = v;
      return s.label + ' ' + v;
    });
    graph.setAttribute('aria-valuenow', String(i + 1));
    graph.setAttribute('aria-valuetext', [label.textContent, ...text].join(', '));
  }
  function select(target) {
    const i = clamp(target, n);
    paint(i);
    prev.disabled = i === 0;
    next.disabled = i === n - 1;
    if (view.index === i) return;
    view.index = i;
    update(view.points[i].to);
  }
  const locate = (event, field) => {
    const bounds = field.getBoundingClientRect();
    return clamp(Math.floor(n * (event.clientX - bounds.left) / Math.max(1, bounds.width)), n);
  };
  const reset = () => paint(view.index);
  let pending = null;
  const cancel = () => {
    if (pending !== null) cancelAnimationFrame(pending);
    pending = null;
  };
  const clear = () => { cancel(); reset(); };
  graph.addEventListener('pointerleave', clear);
  const offs = [
    on(root, 'click', '[data-asset-step]', (e, button) => select(view.index + Number(button.dataset.assetStep))),
    on(graph, 'pointermove', '[data-asset-plot]', (e, field) => {
      cancel();
      pending = requestAnimationFrame(() => { pending = null; paint(locate(e, field)); });
    }),
    on(graph, 'pointercancel', '[data-asset-plot]', clear),
    on(graph, 'pointerup', '[data-asset-plot]', (e, field) => {
      if (e.button !== 0) return;
      cancel();
      select(locate(e, field));
    }),
    on(root, 'keydown', '[data-asset-graph]', e => {
      const targets = {
        Home: 0, End: n - 1, ArrowLeft: view.index - 1, ArrowRight: view.index + 1,
        ArrowDown: view.index - 1, ArrowUp: view.index + 1, PageUp: view.index + 7, PageDown: view.index - 7,
      };
      if (!Object.hasOwn(targets, e.key)) return;
      e.preventDefault();
      cancel(); select(targets[e.key]);
    }),
  ];
  select(view.index);
  return () => { cancel(); graph.removeEventListener('pointerleave', clear); offs.forEach(off => off()); };
}
