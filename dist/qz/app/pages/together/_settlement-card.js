// Cream Rice-White (#FAF7F0) + Deep Pine Green (#163A2F) minimalist settlement long-image
// generator for Together split-bill groups (1080px Retina PNG + text summary fallback).

import { t, register, formatDate } from '../../../shared/i18n.js';
import { html, icon, openDialog, download, copyText, initials, toast } from '../../ui.js';
import { today } from '../../money.js';
import { activeMembers, sentenceName, kindLabel, money, shareCentsOf, isSettled } from './_together-shared.js';
import strings from './_settlement-card.i18n.js';

register(strings);

const PALETTE = {
  cream: '#FAF7F0',
  creamDeep: '#F2ECE0',
  paper: '#FFFFFF',
  border: '#E5DEC9',
  divider: '#EDE7D8',
  pine: '#163A2F',
  pineMid: '#215243',
  pineSoft: '#E6EFEA',
  goldSoft: '#E9DFC8',
  ink: '#1C2421',
  muted: '#66706B',
  terracotta: '#9E402D',
  terracottaSoft: '#F9ECE8',
};

const FONT_SANS = '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const FONT_NUM = '"JetBrains Mono", ui-monospace, SFMono-Regular, "PingFang SC", sans-serif';

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function fitText(ctx, text, maxWidth) {
  const raw = String(text || '');
  if (ctx.measureText(raw).width <= maxWidth) return raw;
  let trimmed = raw;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}…`;
}

function drawHorizonMark(ctx, x, y, size, color) {
  ctx.save();
  ctx.fillStyle = color;
  const s = size / 32;
  ctx.beginPath();
  ctx.arc(x + 16 * s, y + 14 * s, 10.5 * s, Math.PI, 0, false);
  ctx.closePath();
  ctx.fill();
  const bars = [[2, 16.25, 28, 3], [9, 21.75, 14, 3], [13, 27.25, 6, 3]];
  for (const [bx, by, bw, bh] of bars) {
    roundRect(ctx, x + bx * s, y + by * s, bw * s, bh * s, 1.5 * s);
    ctx.fill();
  }
  ctx.restore();
}

function drawAvatarBadge(ctx, cx, cy, radius, name, bg, fg) {
  ctx.save();
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.font = `600 ${Math.round(radius * 0.82)}px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(initials(name), cx, cy + 0.5);
  ctx.restore();
}

function buildPosterModel(detail) {
  const members = activeMembers(detail);
  const expenses = [...(detail.expenses || [])]
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => (a.item.date === b.item.date ? b.idx - a.idx : a.item.date < b.item.date ? 1 : -1))
    .map(entry => entry.item);
  const totalCents = expenses.reduce((sum, e) => sum + Math.round(Number(e.amount || 0) * 100), 0);
  const paidMap = new Map(members.map(m => [m.userId, 0]));
  const shareMap = new Map(members.map(m => [m.userId, 0]));
  for (const e of expenses) {
    const cents = Math.round(Number(e.amount || 0) * 100);
    paidMap.set(e.paid_by, (paidMap.get(e.paid_by) || 0) + cents);
    for (const m of members) {
      shareMap.set(m.userId, (shareMap.get(m.userId) || 0) + shareCentsOf(e, m.userId));
    }
  }
  const breakdown = members.map(m => ({
    userId: m.userId,
    name: sentenceName(detail, m.userId),
    paid: (paidMap.get(m.userId) || 0) / 100,
    share: (shareMap.get(m.userId) || 0) / 100,
    net: Number(detail.net?.[m.userId]) || 0,
  }));
  const transfers = (detail.settlePath || []).map(item => ({
    fromName: sentenceName(detail, item.from),
    toName: sentenceName(detail, item.to),
    amount: item.amount,
  }));
  const maxShownExpenses = 12;
  const shownExpenses = expenses.slice(0, maxShownExpenses).map(e => ({
    description: e.description,
    date: formatDate(e.date, 'short'),
    payer: sentenceName(detail, e.paid_by),
    amount: e.amount,
  }));
  const hiddenExpenseCount = Math.max(0, expenses.length - shownExpenses.length);
  return {
    name: detail.name,
    kindText: kindLabel(detail.kind),
    currency: detail.currency,
    dateText: formatDate(today(), 'medium'),
    totalAmount: totalCents / 100,
    peopleCount: members.length,
    expenseCount: expenses.length,
    transfers,
    breakdown,
    shownExpenses,
    hiddenExpenseCount,
  };
}

export function buildSettlementSummaryText(detail) {
  const m = buildPosterModel(detail);
  const lines = [
    t('settlementCard.textHeader', { name: m.name, currency: m.currency }),
    `${t('settlementCard.kpiTotal')}：${money(m.totalAmount, m.currency)} · ${m.peopleCount} / ${m.expenseCount}`,
    '',
    `【${t('settlementCard.planTitle')}】`,
  ];
  if (!m.transfers.length) {
    lines.push(`✓ ${t('settlementCard.allSquare')}`);
  } else {
    for (const tr of m.transfers) {
      lines.push(`• ${tr.fromName} → ${tr.toName}：${money(tr.amount, m.currency)}`);
    }
  }
  lines.push('', `【${t('settlementCard.breakdownTitle')}】`);
  for (const row of m.breakdown) {
    const netText = isSettled(row.net)
      ? t('settlementCard.netSquare')
      : `${row.net > 0 ? '+' : '−'}${money(Math.abs(row.net), m.currency)}`;
    lines.push(`• ${row.name}：${t('settlementCard.colPaid')} ${money(row.paid, m.currency)} / ${t('settlementCard.colShare')} ${money(row.share, m.currency)}（${netText}）`);
  }
  lines.push('', `${t('settlementCard.watermark')}`);
  return lines.join('\n');
}

export function renderSettlementCanvas(detail) {
  const m = buildPosterModel(detail);
  const W = 540;
  const PAD = 24;
  const CARD_W = W - PAD * 2;

  const headerH = 192;
  const transferRowsH = m.transfers.length ? m.transfers.length * 54 : 52;
  const planCardH = 66 + transferRowsH + 14;
  const breakdownCardH = 76 + m.breakdown.length * 44 + 14;
  const billsRowsH = m.shownExpenses.length
    ? m.shownExpenses.length * 46 + (m.hiddenExpenseCount ? 34 : 0)
    : 46;
  const billsCardH = 56 + billsRowsH + 14;
  const footerH = 64;
  const H = PAD + headerH + 16 + planCardH + 16 + breakdownCardH + 16 + billsCardH + footerH + PAD;

  const scale = 2; // 1080px Retina width
  const canvas = document.createElement('canvas');
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  // 1. Cream Rice-White background + subtle inner border frame
  ctx.fillStyle = PALETTE.cream;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = PALETTE.border;
  ctx.lineWidth = 1;
  roundRect(ctx, 10, 10, W - 20, H - 20, 22);
  ctx.stroke();

  let y = PAD;

  // 2. Deep Pine Green Hero Header Card
  roundRect(ctx, PAD, y, CARD_W, headerH, 20);
  ctx.fillStyle = PALETTE.pine;
  ctx.fill();

  drawHorizonMark(ctx, PAD + 22, y + 20, 22, PALETTE.goldSoft);
  ctx.fillStyle = PALETTE.goldSoft;
  ctx.font = `600 12px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(t('settlementCard.eyebrow'), PAD + 52, y + 31);

  ctx.fillStyle = 'rgba(233, 223, 200, 0.78)';
  ctx.font = `500 12px ${FONT_SANS}`;
  ctx.textAlign = 'right';
  ctx.fillText(`${m.kindText} · ${m.currency} · ${m.dateText}`, PAD + CARD_W - 22, y + 31);

  ctx.fillStyle = '#FAF7F0';
  ctx.font = `700 25px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(fitText(ctx, m.name, CARD_W - 44), PAD + 22, y + 72);

  // 3 KPI tiles inside Pine Header
  const kpis = [
    [t('settlementCard.kpiTotal'), money(m.totalAmount, m.currency)],
    [t('settlementCard.kpiPeople'), String(m.peopleCount)],
    [t('settlementCard.kpiBills'), String(m.expenseCount)],
  ];
  const tileGap = 10;
  const tileW = (CARD_W - 44 - tileGap * 2) / 3;
  const tileY = y + 106;
  kpis.forEach(([label, val], idx) => {
    const tx = PAD + 22 + idx * (tileW + tileGap);
    roundRect(ctx, tx, tileY, tileW, 66, 12);
    ctx.fillStyle = 'rgba(250, 247, 240, 0.10)';
    ctx.fill();
    ctx.fillStyle = 'rgba(233, 223, 200, 0.82)';
    ctx.font = `500 11px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(label, tx + 12, tileY + 21);
    ctx.fillStyle = '#FAF7F0';
    ctx.font = `700 17px ${FONT_NUM}`;
    ctx.fillText(fitText(ctx, val, tileW - 20), tx + 12, tileY + 46);
  });

  y += headerH + 16;

  // 3. Fewest-Transfers Settlement Plan Card
  roundRect(ctx, PAD, y, CARD_W, planCardH, 18);
  ctx.fillStyle = PALETTE.paper;
  ctx.fill();
  ctx.strokeStyle = PALETTE.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = PALETTE.pine;
  ctx.font = `700 16px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(t('settlementCard.planTitle'), PAD + 20, y + 28);

  if (m.transfers.length) {
    ctx.fillStyle = PALETTE.muted;
    ctx.font = `500 12px ${FONT_SANS}`;
    ctx.fillText(t('settlementCard.planSub', { count: m.transfers.length }), PAD + 20, y + 48);
    let ry = y + 66;
    m.transfers.forEach((tr, idx) => {
      if (idx > 0) {
        ctx.strokeStyle = PALETTE.divider;
        ctx.beginPath();
        ctx.moveTo(PAD + 20, ry);
        ctx.lineTo(PAD + CARD_W - 20, ry);
        ctx.stroke();
      }
      const cy = ry + 27;
      drawAvatarBadge(ctx, PAD + 34, cy, 14, tr.fromName, PALETTE.creamDeep, PALETTE.pine);
      ctx.fillStyle = PALETTE.ink;
      ctx.font = `600 14px ${FONT_SANS}`;
      ctx.textAlign = 'left';
      const fromText = fitText(ctx, tr.fromName, 108);
      ctx.fillText(fromText, PAD + 56, cy);
      const fromW = ctx.measureText(fromText).width;

      // Pine pill arrow "应付给 →"
      const tagText = `${t('settlementCard.paysTag')} →`;
      ctx.font = `600 11px ${FONT_SANS}`;
      const tagW = ctx.measureText(tagText).width + 16;
      const tagX = PAD + 64 + fromW;
      roundRect(ctx, tagX, cy - 10, tagW, 20, 10);
      ctx.fillStyle = PALETTE.pineSoft;
      ctx.fill();
      ctx.fillStyle = PALETTE.pineMid;
      ctx.fillText(tagText, tagX + 8, cy + 0.5);

      ctx.fillStyle = PALETTE.ink;
      ctx.font = `600 14px ${FONT_SANS}`;
      ctx.fillText(fitText(ctx, tr.toName, 112), tagX + tagW + 8, cy);

      ctx.fillStyle = PALETTE.pine;
      ctx.font = `700 16px ${FONT_NUM}`;
      ctx.textAlign = 'right';
      ctx.fillText(money(tr.amount, m.currency), PAD + CARD_W - 20, cy);
      ry += 54;
    });
  } else {
    roundRect(ctx, PAD + 20, y + 50, CARD_W - 40, 40, 12);
    ctx.fillStyle = PALETTE.pineSoft;
    ctx.fill();
    ctx.fillStyle = PALETTE.pine;
    ctx.font = `600 13px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.fillText(`✓ ${t('settlementCard.allSquare')}`, PAD + CARD_W / 2, y + 70);
  }

  y += planCardH + 16;

  // 4. Per-Person Breakdown Card
  roundRect(ctx, PAD, y, CARD_W, breakdownCardH, 18);
  ctx.fillStyle = PALETTE.paper;
  ctx.fill();
  ctx.strokeStyle = PALETTE.border;
  ctx.stroke();

  ctx.fillStyle = PALETTE.pine;
  ctx.font = `700 16px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(t('settlementCard.breakdownTitle'), PAD + 20, y + 28);

  const colPaidX = PAD + 258;
  const colShareX = PAD + 356;
  const colNetX = PAD + CARD_W - 20;
  ctx.fillStyle = PALETTE.muted;
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(t('settlementCard.colPerson'), PAD + 20, y + 56);
  ctx.textAlign = 'right';
  ctx.fillText(t('settlementCard.colPaid'), colPaidX, y + 56);
  ctx.fillText(t('settlementCard.colShare'), colShareX, y + 56);
  ctx.fillText(t('settlementCard.colNet'), colNetX, y + 56);

  let by = y + 72;
  m.breakdown.forEach(row => {
    ctx.strokeStyle = PALETTE.divider;
    ctx.beginPath();
    ctx.moveTo(PAD + 20, by);
    ctx.lineTo(PAD + CARD_W - 20, by);
    ctx.stroke();
    const cy = by + 22;
    drawAvatarBadge(ctx, PAD + 32, cy, 12, row.name, PALETTE.pineSoft, PALETTE.pine);
    ctx.fillStyle = PALETTE.ink;
    ctx.font = `600 13px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(fitText(ctx, row.name, 130), PAD + 50, cy);

    ctx.fillStyle = PALETTE.muted;
    ctx.font = `500 13px ${FONT_NUM}`;
    ctx.textAlign = 'right';
    ctx.fillText(money(row.paid, m.currency), colPaidX, cy);
    ctx.fillText(money(row.share, m.currency), colShareX, cy);

    if (isSettled(row.net)) {
      ctx.fillStyle = PALETTE.muted;
      ctx.font = `600 12px ${FONT_SANS}`;
      ctx.fillText(t('settlementCard.netSquare'), colNetX, cy);
    } else {
      ctx.fillStyle = row.net > 0 ? PALETTE.pineMid : PALETTE.terracotta;
      ctx.font = `700 13px ${FONT_NUM}`;
      ctx.fillText(`${row.net > 0 ? '+' : '−'}${money(Math.abs(row.net), m.currency)}`, colNetX, cy);
    }
    by += 44;
  });

  y += breakdownCardH + 16;

  // 5. Shared Expense Highlights Card
  roundRect(ctx, PAD, y, CARD_W, billsCardH, 18);
  ctx.fillStyle = PALETTE.paper;
  ctx.fill();
  ctx.strokeStyle = PALETTE.border;
  ctx.stroke();

  ctx.fillStyle = PALETTE.pine;
  ctx.font = `700 16px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(t('settlementCard.billsTitle'), PAD + 20, y + 28);

  if (!m.shownExpenses.length) {
    ctx.fillStyle = PALETTE.muted;
    ctx.font = `500 13px ${FONT_SANS}`;
    ctx.fillText(t('settlementCard.noBills'), PAD + 20, y + 66);
  } else {
    let ey = y + 48;
    m.shownExpenses.forEach((bill, idx) => {
      if (idx > 0) {
        ctx.strokeStyle = PALETTE.divider;
        ctx.beginPath();
        ctx.moveTo(PAD + 20, ey);
        ctx.lineTo(PAD + CARD_W - 20, ey);
        ctx.stroke();
      }
      ctx.fillStyle = PALETTE.ink;
      ctx.font = `600 13px ${FONT_SANS}`;
      ctx.textAlign = 'left';
      ctx.fillText(fitText(ctx, bill.description, CARD_W - 150), PAD + 20, ey + 16);
      ctx.fillStyle = PALETTE.muted;
      ctx.font = `400 11px ${FONT_SANS}`;
      ctx.fillText(fitText(ctx, t('settlementCard.billMeta', { date: bill.date, payer: bill.payer }), CARD_W - 150), PAD + 20, ey + 34);

      ctx.fillStyle = PALETTE.ink;
      ctx.font = `600 13px ${FONT_NUM}`;
      ctx.textAlign = 'right';
      ctx.fillText(money(bill.amount, m.currency), PAD + CARD_W - 20, ey + 24);
      ey += 46;
    });
    if (m.hiddenExpenseCount > 0) {
      ctx.fillStyle = PALETTE.muted;
      ctx.font = `500 12px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.fillText(t('settlementCard.moreBills', { count: m.hiddenExpenseCount }), PAD + CARD_W / 2, ey + 18);
    }
  }

  y += billsCardH;

  // 6. Subtle Editorial Watermark Footer
  drawHorizonMark(ctx, PAD + 8, y + 22, 16, PALETTE.pineMid);
  ctx.fillStyle = PALETTE.muted;
  ctx.font = `500 11px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(`${t('settlementCard.watermark')}`, PAD + 32, y + 31);

  return canvas;
}

function canvasToBlob(canvas) {
  return new Promise(resolve => canvas.toBlob(blob => resolve(blob), 'image/png'));
}

export function openSettlementPoster(detail) {
  const canvas = renderSettlementCanvas(detail);
  const dataUrl = canvas.toDataURL('image/png');
  const summaryText = buildSettlementSummaryText(detail);
  const safeName = String(detail.name || 'group').replace(/[\\/:*?"<>|]/g, '-').trim() || 'group';
  const filename = t('settlementCard.filename', { name: safeName });
  const canShareFiles = typeof navigator !== 'undefined' && typeof File === 'function' && typeof navigator.canShare === 'function';

  openDialog({
    title: t('settlementCard.dialogTitle'),
    wide: true,
    content: html`<div data-settlement-poster style="display:flex;flex-direction:column;gap:14px;align-items:center">
      <div style="width:100%;max-height:66vh;overflow-y:auto;border-radius:16px;border:1px solid var(--line);background:#FAF7F0;padding:8px;display:flex;justify-content:center">
        <img data-poster-preview src="${dataUrl}" alt="${t('settlementCard.dialogTitle')}" style="max-width:100%;height:auto;border-radius:12px;display:block">
      </div>
    </div>`,
    foot: html`<button class="hz-btn hz-btn--ghost" type="button" data-poster-copy>${icon('copy')}${t('settlementCard.copyText')}</button>${canShareFiles ? html`<button class="hz-btn hz-btn--secondary" type="button" data-poster-share>${icon('share-2')}${t('settlementCard.shareImage')}</button>` : ''}<button class="hz-btn hz-btn--primary" type="button" data-poster-download>${icon('download')}${t('settlementCard.download')}</button>`,
    onMount: root => {
      root.querySelector('[data-poster-copy]')?.addEventListener('click', () => copyText(summaryText));
      root.querySelector('[data-poster-download]')?.addEventListener('click', async () => {
        const blob = await canvasToBlob(canvas);
        if (blob) {
          download(filename, blob, 'image/png');
          toast(t('settlementCard.downloaded'));
        }
      });
      root.querySelector('[data-poster-share]')?.addEventListener('click', async () => {
        try {
          const blob = await canvasToBlob(canvas);
          if (!blob) return;
          const file = new File([blob], filename, { type: 'image/png' });
          if (navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title: detail.name, text: summaryText });
            return;
          }
        } catch (error) {
          if (error?.name === 'AbortError') return;
        }
        download(filename, await canvasToBlob(canvas), 'image/png');
        toast(t('settlementCard.downloaded'));
      });
    },
  });
}
