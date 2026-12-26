// =========================================================
// pages/money-flows/sankey.js — 资金流图纯布局（DOM/window 无关）
//
// 输入：aggregateFlows 的单币种节 { incomeCents, expenseCents, netCents,
// sources[], spends[] }（有符号整数分）+ 可选几何参数。输出节点/连接带
// 几何，渲染层只负责转成 SVG 字符串（标签/翻译在渲染层，本模块不做 i18n）。
//
// 布局契约（对齐设计稿 MoneyFlows.dc.html）：
//  - viewBox 宽 1240；左列 x=0、中列 x=400、右列 x=984，条宽 16。
//  - 中列「你的资金」高度 ∝ 收入；左列收入来源节点 fill var(--inflow)，
//    中列 var(--brand)，右列支出分项 var(--chart-1..5) 循环、超出 5 类
//    小额合并 other（var(--ink-muted)），末尾 leftover（var(--inflow)）。
//  - 全图共用一个金额→像素比例尺 s：每条带高 = amountCents * s（严格
//    比例，绝不因节点钳制而失真）。几何守恒按构造成立：
//      左入带合计 = income*s = 中列高 = 右出带合计(支出+leftover)。
//  - 节点高 = max(minHeight, 带高)：最小高度钳制只抬高节点 rect，带堆
//    在节点内垂直居中，端点绝不溢出节点上下缘。s 取「两列节点堆
//    （含间隙）都放得进内容高度」的最大值（二分求解），间隙 ≥18 保证
//    两行标签（名称+金额）不重叠，小额单行（twoLine=false）。
//  - 结余百分比唯一数据来源 = group.leftoverPct（flows.js 一位小数，
//    如 97.1）；leftover 节点原样携带，渲染层不得再自行舍入整数百分比。
//  - 连接带为贝塞尔 ribbon：左→中 fill = var(--brand) opacity .16；
//    中→右 fill = 目标色 opacity .3。绝不绘制反向（右→左）连接带。
//  - drawable:false 降级判定（任一命中即降级，渲染层改画有符号表格，
//    绝不画假流/错误几何/反向连线）：
//      incomeCents<=0            → degrade:'no-income'（零/负收入；
//                                   渲染层按 incomeCount 区分零收入
//                                   与负收入冲销，本模块不做 i18n）
//      expenseCents<0            → degrade:'negative-expense'
//      任一来源桶净额≤0          → degrade:'nonpositive-source'
//      任一分项桶净额≤0          → degrade:'nonpositive-spend'
//      other 合并净额≤0          → degrade:'nonpositive-other'
//      netCents<0                → degrade:'overspent'（支出超过收入；
//                                   旧缺口带右→左反连易误读，已移除；
//                                   负冲销桶原因优先如实报告）
//    降级返回 { drawable:false, degrade, width, height:0, mid:null,
//    left:[], right:[], bands:[] }——聚合层已有有符号 buckets，降级表
//    直接用 aggregateFlows 数据即可，本模块不重复输出。
// =========================================================

const DEFAULTS = {
  width: 1240, nodeWidth: 16,
  leftX: 0, midX: 400, rightX: 984,
  padTop: 40, padBottom: 24, gap: 18, minHeight: 8,
  maxSpends: 5,
};
const CHART_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)'];
const round1 = n => Math.round(n * 10) / 10;

// 列节点堆在比例尺 s 下的总高：Σ max(minHeight, v*s) + 间隙。
function stackHeight(values, s, minHeight, gap) {
  return values.reduce((a, v) => a + Math.max(minHeight, v * s), 0) + gap * Math.max(0, values.length - 1);
}
// 求最大比例尺 s：两列节点堆都 ≤ avail。stackHeight 对 s 单调递增，
// 二分收敛（s=0 时总高 = n*minHeight+gaps ≤ avail 由调用方保证）。
function scaleOf(columns, avail, minHeight, gap) {
  const fits = s => columns.every(c => stackHeight(c.values, s, minHeight, gap) <= avail + 1e-9);
  let lo = 0;
  let hi = avail / Math.max(1, ...columns.map(c => c.total));
  if (fits(hi)) return hi;
  for (let pass = 0; pass < 60; pass += 1) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid; else hi = mid;
  }
  return lo;
}

// ribbon(x1, y1Top, h1, x2, y2Top, h2)：两端各自高度的贝塞尔连接带。
// 同时输出数值端点区间（from:[top,bottom] 在 x1 侧、to:[top,bottom] 在
// x2 侧，均为 round1 后的实际路径坐标），供守恒/端点∈节点的数值校验。
function ribbon(x1, y1, h1, x2, y2, h2) {
  const cx1 = round1(x1 + (x2 - x1) * 0.5), cx2 = cx1;
  const a = round1(y1), b = round1(y1 + h1), c = round1(y2), d = round1(y2 + h2);
  return {
    path: `M${x1} ${a} C${cx1} ${a} ${cx2} ${c} ${x2} ${c} L${x2} ${d} C${cx2} ${d} ${cx1} ${b} ${x1} ${b} Z`,
    from: [a, b], to: [c, d],
  };
}

// 不可绘图输入的统一降级出口（绝不产出几何）。
function undrawable(o, degrade) {
  return { drawable: false, degrade, width: o.width, height: 0, mid: null, left: [], right: [], bands: [] };
}

// sankeyLayout(group, options?) →
// { drawable, degrade?, width, height, mid: {key:'mid',x,y,w,h,amountCents},
//   left: [{key,name,amountCents,count,x,y,w,h,color,label:{x,y,twoLine}}],
//   right: [{key:'spend'|'other'|'leftover',bandKey,name,
//            amountCents,count,pct?,x,y,w,h,color,label:{x,y,twoLine}}],
//   bands: [{path,fill,opacity,kind:'income'|'spend',
//            sourceKey,targetKey,amountCents,from:[yTop,yBottom],
//            to:[yTop,yBottom]}] }
// 带的 sourceKey/targetKey 关联节点：左列用 node.key（'source-i'），
// 右列用 node.bandKey（'spend-i'|'other'|'leftover'），中列固定 'mid'。
// 所有带 from 端在源节点右缘、to 端在目标节点左缘（只左→右，无反向）。
// leftover 节点的 pct 直接取 group.leftoverPct（flows.js 一位小数，唯一
// 数据来源）；本模块绝不再自行舍入整数百分比（旧整数 pct 会产出 97.0%
// 之类与摘要 97.1% 不一致的标签）。其余右列节点不带 pct。
export function sankeyLayout(group, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const income = group.incomeCents, expense = group.expenseCents;
  const sources = Array.isArray(group.sources) ? group.sources : [];
  const spends = Array.isArray(group.spends) ? group.spends : [];
  if (!(income > 0)) return undrawable(o, 'no-income');
  if (expense < 0) return undrawable(o, 'negative-expense');
  if (sources.some(s => !(s.amountCents > 0))) return undrawable(o, 'nonpositive-source');
  if (spends.some(s => !(s.amountCents > 0))) return undrawable(o, 'nonpositive-spend');
  if (group.netCents < 0) return undrawable(o, 'overspent');

  // 右列分项：前 maxSpends 大类 + 其余合并 other；末尾 leftover（净结余
  // ≥0，负结余已在上方降级，绝不再有 overspent/缺口带）。
  const topSpends = spends.slice(0, o.maxSpends);
  const restSpends = spends.slice(o.maxSpends);
  const restCents = restSpends.reduce((total, s) => total + s.amountCents, 0);
  if (restSpends.length && !(restCents > 0)) return undrawable(o, 'nonpositive-other');
  const rightItems = topSpends.map((s, i) => ({ key: 'spend', name: s.name, amountCents: s.amountCents, count: s.count, color: CHART_COLORS[i % CHART_COLORS.length] }));
  if (restCents > 0) rightItems.push({ key: 'other', name: null, amountCents: restCents, count: restSpends.reduce((n, s) => n + s.count, 0), color: 'var(--ink-muted)' });
  rightItems.push({ key: 'leftover', name: null, amountCents: group.netCents, count: 0, color: 'var(--inflow)' });

  const midTotal = income; // 收入总额（net≥0 时收入 ≥ 支出）
  const leftValues = sources.map(s => s.amountCents);
  const rightValues = rightItems.map(s => s.amountCents);
  const rightTotal = rightValues.reduce((a, b) => a + b, 0); // = 收入（支出+leftover）

  // 画布高度：取两列「最小高 + 间隙」需求与基准高度的较大者，保证标签空间。
  const leftNeed = leftValues.length * o.minHeight + Math.max(0, leftValues.length - 1) * o.gap;
  const rightNeed = rightValues.length * o.minHeight + Math.max(0, rightValues.length - 1) * o.gap;
  const scaleHeight = 380; // 与中列基准高度同数量级（设计稿 380）
  const contentH = Math.max(scaleHeight, leftNeed, rightNeed);
  const height = Math.ceil(o.padTop + contentH + o.padBottom);
  const midY = o.padTop;

  // 全图唯一比例尺：两列节点堆（含最小高度钳制与间隙）都放得进 contentH。
  const s = scaleOf([{ values: leftValues, total: income }, { values: rightValues, total: rightTotal }], contentH, o.minHeight, o.gap);
  // 中列 rect 高 = 中列金额 * s = 带合计（守恒见文件头契约）。
  const midH = midTotal * s;
  const nodeH = v => Math.max(o.minHeight, v * s);
  // 带堆在钳高节点内垂直居中（节点高 ≥ 带高，端点不溢出节点上下缘）。
  const bandTopIn = (nodeY, h, bh) => nodeY + Math.max(0, (h - bh) / 2);

  const left = [];
  const bands = [];
  let ly = o.padTop, lBandY = midY;
  sources.forEach((src, i) => {
    const h = nodeH(src.amountCents);
    const key = `source-${i}`;
    const node = { key, name: src.name, amountCents: src.amountCents, count: src.count, x: o.leftX, y: round1(ly), w: o.nodeWidth, h: round1(h), color: 'var(--inflow)', label: { x: o.leftX + o.nodeWidth + 12, y: round1(ly + h / 2), twoLine: h >= 30 } };
    left.push(node);
    // 左→中：目标色 = 中列 var(--brand)，opacity .16。
    const bh = src.amountCents * s;
    bands.push({
      ...ribbon(o.leftX + o.nodeWidth, bandTopIn(ly, h, bh), bh, o.midX, lBandY, bh),
      fill: 'var(--brand)', opacity: 0.16, kind: 'income', sourceKey: key, targetKey: 'mid', amountCents: src.amountCents,
    });
    ly += h + o.gap;
    lBandY += bh;
  });

  const right = [];
  let ry = o.padTop, rBandY = midY;
  rightItems.forEach((item, i) => {
    const h = nodeH(item.amountCents);
    const bandKey = item.key === 'spend' ? `spend-${i}` : item.key;
    // 保留原 item.key（'spend'|'other'|'leftover'）供渲染层分支；带端点
    // 关联用独立的 bandKey（spend 按索引唯一）。leftover 的 pct 唯一来源
    // = group.leftoverPct（flows.js 一位小数），绝不在这里重算整数百分比。
    const node = { ...item, bandKey, x: o.rightX, y: round1(ry), w: o.nodeWidth, h: round1(h), label: { x: o.rightX + o.nodeWidth + 10, y: round1(ry + h / 2), twoLine: h >= 30 } };
    if (item.key === 'leftover') node.pct = group.leftoverPct != null ? group.leftoverPct : null;
    right.push(node);
    const bh = item.amountCents * s;
    bands.push({
      ...ribbon(o.midX + o.nodeWidth, rBandY, bh, o.rightX, bandTopIn(ry, h, bh), bh),
      fill: item.color, opacity: 0.3, kind: 'spend', sourceKey: 'mid', targetKey: bandKey, amountCents: item.amountCents,
    });
    rBandY += bh;
    ry += h + o.gap;
  });

  return {
    drawable: true, width: o.width, height,
    mid: { key: 'mid', x: o.midX, y: round1(midY), w: o.nodeWidth, h: round1(midH), amountCents: midTotal },
    left, right, bands,
  };
}