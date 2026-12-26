// dist/qz/app/charts.js — the few chart forms the design uses, built to the
// dataviz rules: 2px lines, ≥8px markers, one axis, recessive grid, a legend
// for ≥2 series, values in ink (never the series colour), a crosshair +
// tooltip on hover/focus, and a data table for screen readers and print.
//
// Colour (validated with the dataviz palette script, see plan decision log):
//   money in  = var(--chart-1) (teal)   money out = var(--chart-4) (warm)
// The design's chart-1/chart-2 pair is too close in dark mode (ΔE 5.3), so
// "out" uses chart-4. Category breakdowns use single-hue labelled bars, never
// a multi-hue donut (the 5-colour set fails as a categorical palette).
//
//   lineChart(spec)  → html; call bindCharts(root) in mount() for hover
//   hbars(items)     → design "hz-hbar" rows (label, value, track)
//   columnChart(spec)→ vertical bars for month-by-month comparisons

import { html, raw } from './ui.js';
import { t } from '../shared/i18n.js';

export const SERIES = Object.freeze({ in: 'var(--chart-1)', out: 'var(--chart-4)', net: 'var(--chart-1)', neutral: 'var(--chart-5)', agent: 'var(--agent)', community: 'var(--community)' });

const W = 600;
const H = 160;
const PAD = 12;
let chartSeq = 0;

function niceMax(value) {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(candidate => candidate * power >= value) || 10;
  return step * power;
}

/** Smooth path through points (monotone-ish cubic, like the design's curves). */
function pathOf(points) {
  if (!points.length) return '';
  if (points.length === 1) return `M${points[0][0]} ${points[0][1]}`;
  let d = `M${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
  for (let index = 1; index < points.length; index += 1) {
    const [x0, y0] = points[index - 1];
    const [x1, y1] = points[index];
    const dx = (x1 - x0) * 0.4;
    d += ` C${(x0 + dx).toFixed(1)} ${y0.toFixed(1)} ${(x1 - dx).toFixed(1)} ${y1.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  }
  return d;
}

/**
 * spec: { labels: ['May',…] (tooltip + table), xTicks?: x-axis text (defaults to labels; '' hides one), series: [{ key, label, values, color, area }],
 *         format: value → text, axisFormat?: value → short text, ariaLabel, height }
 */
export function lineChart({ labels, xTicks = labels, series, format = String, axisFormat = format, ariaLabel = '', height = 200 }) {
  const id = `qz-chart-${++chartSeq}`;
  const all = series.flatMap(item => item.values.map(Number)).filter(Number.isFinite);
  const min = Math.min(0, ...all);
  const max = niceMax(Math.max(...all, 0) - min) + min;
  const span = max - min || 1;
  const x = index => (labels.length <= 1 ? W / 2 : (index / (labels.length - 1)) * W);
  const y = value => PAD + (1 - (Number(value) - min) / span) * (H - PAD * 2);
  const ticks = [max, min + span / 2, min];
  const grid = ticks.map(value => `M0 ${y(value).toFixed(1)}H${W}`).join('');
  const lines = series.map((item, seriesIndex) => {
    const points = item.values.map((value, index) => [x(index), y(value)]);
    const d = pathOf(points);
    const gradient = `${id}-g${seriesIndex}`;
    return `${item.area ? `<defs><linearGradient id="${gradient}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:${item.color};stop-opacity:.22"></stop><stop offset="1" style="stop-color:${item.color};stop-opacity:0"></stop></linearGradient></defs><path d="${d} L${W} ${H} L0 ${H} Z" fill="url(#${gradient})"></path>` : ''}<path d="${d}" style="fill:none;stroke:${item.color}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linecap="round"></path>`;
  }).join('');
  const lastIndex = labels.length - 1;
  const ends = series.map(item => {
    const value = item.values[lastIndex];
    if (!Number.isFinite(Number(value))) return '';
    return `<i class="qz-chart__end" style="top:calc(${((y(value)) / H * 100).toFixed(2)}% - 5px);border-color:${item.color}"></i>`;
  }).join('');
  const data = { labels, series: series.map(item => ({ label: item.label, color: item.color, text: item.values.map(value => format(value)) })), w: W };
  return html`<figure class="qz-chart" data-chart="${JSON.stringify(data)}" style="margin:0">
    <div class="qz-chart__plot" style="--qz-chart-h:${height}px">
      <div class="qz-chart__axis" aria-hidden="true">${ticks.map(value => html`<span>${axisFormat(value)}</span>`)}</div>
      <div class="qz-chart__area" tabindex="0" role="img" aria-label="${ariaLabel}">
        ${raw(`<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path d="${grid}" style="stroke:var(--line);fill:none" stroke-dasharray="3 5" vector-effect="non-scaling-stroke"></path>${lines}<line class="qz-chart__cross" x1="0" x2="0" y1="0" y2="${H}" vector-effect="non-scaling-stroke" style="display:none"></line></svg>`)}
        ${raw(ends)}
        <div class="qz-chart__tip" hidden></div>
      </div>
    </div>
    <div class="qz-chart__labels" aria-hidden="true">${xTicks.map(label => html`<span>${label}</span>`)}</div>
    ${series.length > 1 ? html`<div class="qz-chart__legend">${series.map(item => html`<span><i style="background:${item.color}"></i>${item.label}</span>`)}</div>` : ''}
    <div class="hz-visually-hidden"><table><caption>${ariaLabel}</caption><thead><tr><th scope="col">${t('chart.period')}</th>${series.map(item => html`<th scope="col">${item.label}</th>`)}</tr></thead>
      <tbody>${labels.map((label, index) => html`<tr><th scope="row">${label}</th>${series.map(item => html`<td>${format(item.values[index])}</td>`)}</tr>`)}</tbody></table></div>
  </figure>`;
}

/** Wire crosshair + tooltip for every lineChart inside root. Returns cleanup. */
export function bindCharts(root) {
  const offs = [];
  for (const figure of root.querySelectorAll('.qz-chart[data-chart]')) {
    let data;
    try { data = JSON.parse(figure.dataset.chart); } catch { continue; }
    const area = figure.querySelector('.qz-chart__area');
    const tip = figure.querySelector('.qz-chart__tip');
    const cross = figure.querySelector('.qz-chart__cross');
    const count = data.labels.length;
    let active = -1;
    const show = index => {
      active = Math.max(0, Math.min(count - 1, index));
      const xPos = count <= 1 ? data.w / 2 : (active / (count - 1)) * data.w;
      cross.setAttribute('x1', xPos);
      cross.setAttribute('x2', xPos);
      cross.style.display = '';
      tip.hidden = false;
      tip.replaceChildren();
      const title = document.createElement('strong');
      title.textContent = data.labels[active];
      tip.append(title);
      for (const series of data.series) {
        const row = document.createElement('span');
        const swatch = document.createElement('i');
        swatch.style.background = series.color;
        row.append(swatch, `${series.label}  ${series.text[active]}`);
        tip.append(row);
      }
      const ratio = count <= 1 ? 0.5 : active / (count - 1);
      tip.style.left = `${Math.min(Math.max(ratio * 100, 12), 88)}%`;
    };
    const hide = () => { active = -1; tip.hidden = true; cross.style.display = 'none'; };
    const onMove = event => {
      const rect = area.getBoundingClientRect();
      const ratio = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1);
      show(Math.round(ratio * (count - 1)));
    };
    const onKey = event => {
      if (event.key === 'ArrowRight') { event.preventDefault(); show(active < 0 ? 0 : active + 1); }
      else if (event.key === 'ArrowLeft') { event.preventDefault(); show(active < 0 ? count - 1 : active - 1); }
      else if (event.key === 'Escape') hide();
    };
    area.addEventListener('pointermove', onMove);
    area.addEventListener('pointerleave', hide);
    area.addEventListener('focus', () => show(count - 1));
    area.addEventListener('blur', hide);
    area.addEventListener('keydown', onKey);
    offs.push(() => { area.removeEventListener('pointermove', onMove); area.removeEventListener('pointerleave', hide); area.removeEventListener('keydown', onKey); });
  }
  return () => offs.forEach(off => off());
}

/** Design hz-hbar rows: [{ label, value, text, max?, color?, sub? }]. One hue; identity by label. */
export function hbars(items, { max = Math.max(...items.map(item => Number(item.value) || 0), 1) } = {}) {
  return items.map(item => {
    const width = Math.max(0, Math.min(100, ((Number(item.value) || 0) / (item.max || max)) * 100));
    return html`<div class="hz-hbar"><span class="small">${item.label}</span><span class="figure qz-amount" style="font-size:14px">${item.text}</span><div class="hz-hbar__track"><span style="width:${width.toFixed(1)}%${item.color ? `;background:${item.color}` : ''}"></span></div></div>`;
  });
}

/** Vertical columns per period, optionally two series side by side. */
export function columnChart({ labels, series, format = String, ariaLabel = '', height = 180 }) {
  const max = niceMax(Math.max(...series.flatMap(item => item.values.map(Number)), 0));
  return html`<figure class="qz-columns" style="margin:0;--qz-chart-h:${height}px">
    <div class="qz-columns__plot" role="img" aria-label="${ariaLabel}">${labels.map((label, index) => html`<div class="qz-columns__group" title="${label}: ${series.map(item => `${item.label} ${format(item.values[index])}`).join(', ')}">${series.map(item => html`<span class="qz-columns__bar" style="height:${((Number(item.values[index]) || 0) / max * 100).toFixed(1)}%;background:${item.color}"></span>`)}</div>`)}</div>
    <div class="qz-chart__labels" aria-hidden="true">${labels.map(label => html`<span>${label}</span>`)}</div>
    ${series.length > 1 ? html`<div class="qz-chart__legend">${series.map(item => html`<span><i style="background:${item.color}"></i>${item.label}</span>`)}</div>` : ''}
    <div class="hz-visually-hidden"><table><caption>${ariaLabel}</caption><thead><tr><th scope="col">${t('chart.period')}</th>${series.map(item => html`<th scope="col">${item.label}</th>`)}</tr></thead>
      <tbody>${labels.map((label, index) => html`<tr><th scope="row">${label}</th>${series.map(item => html`<td>${format(item.values[index])}</td>`)}</tr>`)}</tbody></table></div>
  </figure>`;
}
