(function(root) {
  'use strict';

  // =========================================================
  // report-share.js — Reports 分享载荷构建/校验（纯函数，DOM/网络无关）
  //
  // 分享后端契约（localdev 与 cloud，本站点同源）：
  //   POST /api/report-shares
  //     body { period:{kind,key}, withCategories:boolean, summary:{...} }
  //     → 201 { token, url:'/r/<token>', expiresAt:ISO, revoked:false }
  //     summary 只含 label/currencies[/categories]——period/withCategories
  //     只放顶层，summary 内不得冗余携带（服务端白名单只送必要字段）。
  //     token = 64 个 lowercase hex 字符（服务端 crypto.randomBytes(32)
  //     .toString('hex')，256 位）；expiresAt 对外是 ISO 串，消费端兼容
  //     数字毫秒/秒时间戳（夹具/旧记录回写）。
  //   GET /api/report-shares → { shares:[{token,period,withCategories,
  //     createdAt,expiresAt,revoked}] }
  //   DELETE /api/report-shares/<token> → 200 { revoked:true }
  //   公开 GET /r/<token>（无需鉴权）→ 最小 HTML 汇总页；过期/撤销 404/410。
  //
  // 脱敏是客户端的硬责任（服务端原样存储并渲染）：summary 只允许白名单
  // 字段——期间标签 label、各币种 incomeCents/expenseCents/netCents
  // （整数分，绝不元浮点）、withCategories 时 categories:[{name,currency,
  // amountCents}]（name 是单层具体分类名=用户数据聚合维度，允许；商户/备注/
  // 账户/余额/单笔交易一律不得进入）。buildSummary 做显式字段投影，
  // validatePayload 再做一道白名单校验（多余字段直接抛错），双防线。
  //
  // 7 天到期由服务端权威判定；本模块的 shareStatus 只是 UI 展示投影
  // （撤销 > 过期 > 生效），绝不据此放行访问。
  // =========================================================

  const text = value => value == null ? '' : String(value);
  const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;
  const YEAR_KEY = /^\d{4}$/;
  // token 形状与服务端契约一致：64 个 lowercase hex 字符（服务端
  // crypto.randomBytes(32).toString('hex')，256 位）。其他格式一律拒绝。
  const TOKEN_PATTERN = /^[0-9a-f]{64}$/;
  const CURRENCY_PATTERN = /^[A-Z]{3}$/;
  // 上限与服务端权威白名单一致（server/services/report-shares.mjs）：
  // 分类 ≤100、币种 ≤20、文本 ≤200 字符、整数分 |x| < 1e13——客户端
  // 先拒，避免发出必被 400 的载荷（服务端仍是最终权威）。
  const MAX_CATEGORIES = 100;
  const MAX_CURRENCIES = 20;
  const MAX_NAME = 200;
  const MAX_AMOUNT_CENTS = 1e13;

  function assertCents(value, field) {
    if (!Number.isSafeInteger(value) || Math.abs(value) >= MAX_AMOUNT_CENTS) throw new Error(`分享金额无效：${field} 需为整数分（|x| < 1e13）。`);
    return value;
  }
  function periodOf(period) {
    const kind = text(period?.kind), key = text(period?.key);
    if (kind === 'month' && MONTH_KEY.test(key)) return { kind, key };
    if ((kind === 'ytd' || kind === 'year') && YEAR_KEY.test(key)) return { kind, key };
    throw new Error(`分享期间无效：${kind || '(空)'}/${key || '(空)'}。`);
  }

  // ---------- 载荷构建（白名单投影） ----------
  // report：QingZhangReportStats.report(...) 的输出（或同构对象）。
  // label：已本地化的期间标签（页面经 i18n 求值后传入；本模块不产文案）。
  // 输出恒为全新对象，绝不携带 report 上的其余字段（months/delta/rows…）。
  function buildSummary(report, { label = '', withCategories = false } = {}) {
    // 期间严格校验（只校验、不投影）：非法期间在此即抛错，绝不产出坏
    // summary；period 本身仍只由 buildPayload 投影到 POST 顶层。
    periodOf(report?.period);
    const byCurrency = Array.isArray(report?.byCurrency) ? report.byCurrency : [];
    if (!byCurrency.length) throw new Error('分享汇总缺少币种统计（空期间不可分享）。');
    if (byCurrency.length > MAX_CURRENCIES) throw new Error(`分享币种数 ${byCurrency.length} 项，超过分享上限 ${MAX_CURRENCIES} 项，无法完整分享本期各币种合计。`);
    const currencies = byCurrency.map(g => ({
      currency: (() => {
        const code = text(g.currency);
        if (!CURRENCY_PATTERN.test(code)) throw new Error(`分享币种无效：${code || '(空)'}。`);
        return code;
      })(),
      incomeCents: assertCents(g.incomeCents, 'incomeCents'),
      expenseCents: assertCents(g.expenseCents, 'expenseCents'),
      netCents: assertCents(g.netCents, 'netCents'),
    }));
    // summary 白名单投影：只含 label/currencies[/categories]。
    // period/withCategories 只放 POST 顶层——summary 内冗余携带会被
    // 服务端 400 拒绝（只送必要字段）。
    // 标签不做静默截断：超限直接抛错（与服务端 requireText 同语义，
    // 截断会产出一个与用户所见不同的期间名）。
    const labelText = text(label);
    if (!labelText || labelText.length > MAX_NAME) throw new Error(`分享期间标签需为 1 至 ${MAX_NAME} 字符。`);
    const summary = {
      label: labelText,
      currencies,
    };
    if (withCategories) {
      // 分类合计按 币种×父分类 分列（绝不跨币种归并）：主币种用现成
      // groups，其余币种由调用方经 extraGroups 传入同构分组（页面用
      // QingZhangReportStats.expenseGroups 逐币种计算）。
      const groupsByCurrency = [{ currency: text(report?.currency) || 'CNY', groups: report?.groups || [] },
        ...(Array.isArray(report?.extraGroups) ? report.extraGroups : [])];
      const categories = [];
      const seen = new Set();
      for (const { currency, groups } of groupsByCurrency) {
        if (!CURRENCY_PATTERN.test(currency) || seen.has(currency)) continue;
        seen.add(currency);
        for (const g of Array.isArray(groups) ? groups : []) {
          const name = text(g.name);
          if (!name || name.length > MAX_NAME) throw new Error(`分享分类名需为 1 至 ${MAX_NAME} 字符。`);
          categories.push({
            name,
            currency,
            amountCents: assertCents(g.amountCents, 'categories.amountCents'),
          });
        }
      }
      // 分类合计不做静默截断：分享面板「链接会展示：分类合计」承诺过的
      // 内容必须完整——超限（服务端白名单 ≤MAX_CATEGORIES）直接抛明确
      // 错误（含数量与上限，页面 reportsShareError 行内提示关闭开关），
      // 绝不截断后照常产出载荷（那会悄悄丢弃已承诺分享的分类汇总）。
      if (categories.length > MAX_CATEGORIES) throw new Error(`本期分类合计 ${categories.length} 项，超过分享上限 ${MAX_CATEGORIES} 项，请关闭「包含分类合计」后再分享。`);
      summary.categories = categories;
    }
    return summary;
  }

  // POST body：period/withCategories 只在顶层（服务端按顶层建索引；
  // summary 内不得冗余携带这两个字段——见 buildSummary 白名单投影）。
  function buildPayload(report, options = {}) {
    const summary = buildSummary(report, options);
    return { period: periodOf(report?.period), withCategories: Boolean(options.withCategories), summary };
  }

  // ---------- 白名单校验（客户端第二道防线，也用于测试断言） ----------
  // summary 不含 period/withCategories（这两个字段只在 payload 顶层）。
  const SUMMARY_KEYS = ['label', 'currencies', 'categories'];
  const CURRENCY_KEYS = ['currency', 'incomeCents', 'expenseCents', 'netCents'];
  const CATEGORY_KEYS = ['name', 'currency', 'amountCents'];
  function assertKeys(object, allowed, scope) {
    for (const key of Object.keys(object || {})) {
      if (!allowed.includes(key)) throw new Error(`分享载荷含非白名单字段：${scope}.${key}`);
    }
  }
  function validatePayload(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('分享载荷必须是对象。');
    assertKeys(payload, ['period', 'withCategories', 'summary'], 'payload');
    periodOf(payload.period);
    if (typeof payload.withCategories !== 'boolean') throw new Error('分享载荷 withCategories 需为布尔。');
    const summary = payload.summary;
    if (!summary || typeof summary !== 'object' || Array.isArray(summary)) throw new Error('分享载荷缺少 summary。');
    assertKeys(summary, SUMMARY_KEYS, 'summary');
    if (typeof summary.label !== 'string' || !summary.label || summary.label.length > MAX_NAME) throw new Error('分享期间标签无效。');
    if (!Array.isArray(summary.currencies) || !summary.currencies.length || summary.currencies.length > MAX_CURRENCIES) throw new Error(`分享载荷 currencies 需为 1 至 ${MAX_CURRENCIES} 项。`);
    const seenCurrency = new Set();
    for (const g of summary.currencies) {
      assertKeys(g, CURRENCY_KEYS, 'currencies[]');
      if (!CURRENCY_PATTERN.test(text(g.currency)) || seenCurrency.has(g.currency)) throw new Error('分享币种无效或重复。');
      seenCurrency.add(g.currency);
      assertCents(g.incomeCents, 'incomeCents'); assertCents(g.expenseCents, 'expenseCents'); assertCents(g.netCents, 'netCents');
      if (g.netCents !== g.incomeCents - g.expenseCents) throw new Error('分享净额与收支不一致。');
    }
    if (payload.withCategories) {
      if (!Array.isArray(summary.categories) || summary.categories.length > MAX_CATEGORIES) throw new Error(`勾选分类合计时 categories 需为不超过 ${MAX_CATEGORIES} 项的数组。`);
      for (const c of summary.categories) {
        assertKeys(c, CATEGORY_KEYS, 'categories[]');
        if (typeof c.name !== 'string' || !c.name || c.name.length > MAX_NAME) throw new Error('分享分类名无效。');
        if (!CURRENCY_PATTERN.test(text(c.currency))) throw new Error('分享分类币种无效。');
        assertCents(c.amountCents, 'categories.amountCents');
      }
    } else if (summary.categories !== undefined) {
      throw new Error('未勾选分类合计时不得携带 categories。');
    }
    return true;
  }

  // ---------- token / URL ----------
  // 分享页面与当前服务同源，token 由服务端生成。
  function shareUrl(origin, token) {
    const base = text(origin).replace(/\/+$/, '');
    if (!/^https?:\/\//.test(base)) throw new Error(`分享地址 origin 无效：${base || '(空)'}。`);
    if (!TOKEN_PATTERN.test(text(token))) throw new Error(`分享 token 无效：${text(token) || '(空)'}。`);
    return `${base}/r/${token}`;
  }

  // ---------- 到期/撤销状态（UI 展示投影；服务端才是权威） ----------
  // 时间戳归一（与服务端 timestampOf 同口径）：契约对外是 ISO 串，同时
  // 兼容数字时间戳——|x| >= 1e11 视为毫秒，否则视为秒（秒级 unix 时间戳
  // 在可预见范围内远小于 1e11，毫秒级自 1973 年起大于 1e11）。非法 → NaN。
  function expiryMillis(value) {
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return NaN;
      return Math.abs(value) >= 1e11 ? value : value * 1000;
    }
    if (typeof value === 'string' && value) {
      const parsed = Date.parse(value);
      return Number.isFinite(parsed) ? parsed : NaN;
    }
    return NaN;
  }
  // 'revoked' 撤销 > 'expired' 过期 > 'active' 生效；expiresAt 非法视为
  // 'unknown'（如实降级，不猜测有效）。now 显式收取（核心不藏 Date.now）。
  function shareStatus(share, now) {
    if (share?.revoked) return 'revoked';
    const expiry = expiryMillis(share?.expiresAt);
    if (!Number.isFinite(expiry)) return 'unknown';
    const at = now instanceof Date ? now.getTime() : Date.parse(text(now));
    if (!Number.isFinite(at)) throw new Error('shareStatus 需要合法的 now。');
    return at >= expiry ? 'expired' : 'active';
  }

  const api = { buildSummary, buildPayload, validatePayload, shareUrl, shareStatus, expiryMillis };
  root.QingZhangReportShare = api;
  if (typeof window === 'undefined' && typeof module === 'object' && module.exports) module.exports = api;
})(typeof window === 'undefined' ? globalThis : window);