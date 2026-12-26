// =========================================================
// scout.js — Scout 虚拟额度（CNY）的纯逻辑核心（DOM/网络无关）。
//
// 与真实账户/交易/分类预算完全独立：本模块只读写账本 payload 顶层
// `scout` 段，绝不读/写 budgets、budgetAlerts、transactions、accounts、
// categories（也不依赖 budget-stats/budget-savings 的任何口径——Scout
// 的用量是用户手记的独立流水，不是从交易推导的统计）。无银行授权、
// 无同步、无换汇：币种恒为 'CNY'。
//
// 数据契约（锁定，UI 按此对接）：
//   scout: {
//     currency: 'CNY',
//     quotaCents: null | 整数分（0 <= x < 1e14），   // null = 额度未设置
//     entries: [ { id, date: 'YYYY-MM-DD', amountCents: 正整数分 <1e14,
//                  note?: string<=2000（默认 ''）, createdAt: ISO 串,
//                  updatedAt?: ISO 串 } ]
//   }
//
// 语义（信封式，跨月累计）：usedCents = 全部 entries 之和（不分月份——
// 上个月的用量继续占用额度，额度绝不按月自动重置）；remainingCents =
// quotaCents − usedCents（可为负）；overspentCents = max(0, usedCents −
// quotaCents)；hasQuota = quotaCents !== null。更正（correctEntry）只改
// 既有 entry 的金额/日期/备注，绝不生成交易。byMonth 仅是展示分组。
//
// 金额一律整数分（禁止浮点）；纯函数显式收 now 参数（核心不藏
// Date.now()）；set/correct 是纯变换：输入账本不被改动，返回
// {state, record?, changed}——state 是浅拷贝账本 + 全新 scout 段（其余
// 字段保持原引用，与 budgets.js withRecords 同约定）。changed=false
// 表示幂等重放（额度同值/更正空补丁或同值）。
//
// 老账本兼容：payload.scout 缺席/null/损坏 → readScout 视为
// {currency:'CNY', quotaCents:null, entries:[]}，绝不报错、不强制迁移；
// 数组内损坏记录跳过，同 id 去重（后写覆盖先写）。首次写入自然长出段。
//
// 并发写入边界（与 budgets/budget-alerts 同款）：本模块绝不 POST/写盘。
// 调用方（hz-ui/app/ledger-actions.js 的 setScoutQuota/addScoutUsage/
// correctScoutUsage）把 result.state.scout 并入 pending 副本，经既有
// commit(expectedRevision) 通道一次提交；409（REVISION_CONFLICT）冲突
// 即既有乐观锁机制：失败保持 before，本模块无需、也不得自行写。
// =========================================================
(function(root) {
  'use strict';
  const copy = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

  // 整数分上限：与 budgets.js MAX_AMOUNT_CENTS 同口径（绝对值 <1e12 元）。
  const MAX_AMOUNT_CENTS = 1e14;
  const MAX_ENTRIES = 10000;        // 与服务端 scout.entries 上限一致。
  const MAX_ENTRY_ID = 120;         // 应用生成的 id（与服务端 MAX_CODE 一致）。
  const MAX_NOTE = 2000;            // 与账本自由文本上限一致。
  const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
  const ISO_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

  // now（Date 或可转 Date 的值）→ ISO 串。非法输入抛错（核心不静默吞
  // 时间错误，与 budget-alerts.js currentMonth 同纪律）。
  function isoOf(now) {
    const date = now instanceof Date ? now : new Date(now);
    if (Number.isNaN(date.getTime())) throw Error('now 必须是合法时间。');
    return date.toISOString();
  }
  // YYYY-MM-DD 且必须是真实日历日期（2026-02-30 之类拒绝；UTC 口径
  // 往返核对，避免本地时区偏移造成的伪合法）。
  function normalizeDate(value) {
    if (typeof value !== 'string' || !DATE_PATTERN.test(value)) throw Error('Scout 日期必须是 YYYY-MM-DD 格式。');
    const probe = new Date(value + 'T00:00:00Z');
    if (Number.isNaN(probe.getTime()) || probe.toISOString().slice(0, 10) !== value) throw Error('Scout 日期必须是真实存在的日历日期。');
    return value;
  }
  // 用量金额：正整数分且 <1e14（0 分不是合法用量——「记一笔 ¥0」无意义）。
  function assertUsageCents(value) {
    if (!Number.isSafeInteger(value) || value <= 0 || value >= MAX_AMOUNT_CENTS) throw Error('Scout 用量必须是正整数分（amountCents），且小于 1e14。');
    return value;
  }
  // 额度：null = 未设置（合法）；否则非负整数分且 <1e14（0 分是合法额度）。
  function normalizeQuota(value) {
    if (value === null) return null;
    if (!Number.isSafeInteger(value) || value < 0 || value >= MAX_AMOUNT_CENTS) throw Error('Scout 额度必须是非负整数分（amountCents）或 null，且小于 1e14。');
    return value;
  }
  function normalizeNote(value) {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string') throw Error('Scout 备注必须是字符串。');
    if (value.length > MAX_NOTE) throw Error(`Scout 备注必须不超过 ${MAX_NOTE} 字符。`);
    return value;
  }

  // ---------- 反序列化（老账本兼容，绝不因 scout 数据失败） ----------
  // 单条 entry 的宽容读取：损坏（非对象/id 非法/日期非法/金额非法/
  // createdAt 非法）→ null（调用方跳过）；note/updatedAt 损坏按缺席降级。
  function readEntry(item) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    if (typeof item.id !== 'string' || !item.id || item.id.length > MAX_ENTRY_ID) return null;
    if (typeof item.date !== 'string' || !DATE_PATTERN.test(item.date)) return null;
    const probe = new Date(item.date + 'T00:00:00Z');
    if (Number.isNaN(probe.getTime()) || probe.toISOString().slice(0, 10) !== item.date) return null;
    if (!Number.isSafeInteger(item.amountCents) || item.amountCents <= 0 || item.amountCents >= MAX_AMOUNT_CENTS) return null;
    if (typeof item.createdAt !== 'string' || !ISO_TIME_PATTERN.test(item.createdAt)) return null;
    const entry = { id: item.id, date: item.date, amountCents: item.amountCents, note: typeof item.note === 'string' && item.note.length <= MAX_NOTE ? item.note : '', createdAt: item.createdAt };
    if (typeof item.updatedAt === 'string' && ISO_TIME_PATTERN.test(item.updatedAt)) entry.updatedAt = item.updatedAt;
    return entry;
  }
  // payload.scout 缺席/null/非对象 → 默认段；quotaCents 损坏 → null；
  // entries 非数组 → []；损坏记录跳过；同 id 去重（后写覆盖先写）。
  // 输出按 (date, createdAt, id) 稳定排序（展示序；去重保留首次出现位置）。
  function readScout(ledger) {
    const raw = ledger && typeof ledger === 'object' && !Array.isArray(ledger) ? ledger.scout : null;
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const quota = Number.isSafeInteger(source.quotaCents) && source.quotaCents >= 0 && source.quotaCents < MAX_AMOUNT_CENTS ? source.quotaCents : null;
    const rawEntries = Array.isArray(source.entries) ? source.entries : [];
    const byId = new Map();
    for (const item of rawEntries) {
      const entry = readEntry(item);
      if (!entry) continue;
      byId.set(entry.id, entry); // Map.set 覆盖值但保留首次插入位置（顺序稳定）。
    }
    const entries = [...byId.values()].sort((a, b) =>
      a.date < b.date ? -1 : a.date > b.date ? 1 :
      a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 :
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    return { currency: 'CNY', quotaCents: quota, entries };
  }
  // 序列化：写回账本用的规范段（深拷贝，调用方改返回值不影响输入）。
  function serializeScout(ledger) { return copy(readScout(ledger)); }

  // ---------- 纯变换 ----------
  function withScout(ledger, scout) { return { ...ledger, scout }; }

  // setQuota(ledger, amountCentsOrNull, {now})：设置/更新/清除额度。
  // now 显式收取（与其余写函数同一签名纪律）但额度本身无时间戳字段，
  // 仅校验其合法性——核心不藏 Date.now()。同值重放 changed=false；
  // state.scout 恒存在（老账本由此自然升级出默认段）。
  function setQuota(ledger, amountCentsOrNull, { now } = {}) {
    const quota = normalizeQuota(amountCentsOrNull === undefined ? null : amountCentsOrNull);
    if (now !== undefined) isoOf(now);
    const stored = readScout(ledger);
    // 同值重放 changed=false（与 budgets.setBudget 同款：只比较额度值，
    // 不做存储形态规范化探测——写入侧恒产出规范段）。
    const changed = stored.quotaCents !== quota;
    return { state: withScout(ledger, { ...stored, quotaCents: quota }), changed };
  }

  // entry id：JSON 数组编码 (now, date, amountCents, noteDigest, seq)——
  // 各段被引号包围、分隔符字符被转义，任何构造串只对应唯一 JSON 文本，
  // 不可能碰撞（与 budget-alerts.js alertId 同一选择）。note 可达 2000
  // 字符而 id 上限 120（服务端 MAX_CODE 同口径），故 note 先取 FNV-1a
  // 32 位摘要（确定性、无 Math.random/Date.now，纯函数可重放）再入编码；
  // 摘要碰撞由 seq + 既有 id 集合兜底（同 now 同内容的重复添加也由 seq
  // 区分），最终 id 恒唯一且 ≤120 字符。
  function noteDigest(note) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < note.length; i++) {
      hash ^= note.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(36);
  }
  function entryId(now, entry, seq) {
    return `scout:${JSON.stringify([now, entry.date, entry.amountCents, noteDigest(entry.note), seq])}`;
  }

  // addEntry(ledger, {date, amountCents, note}, {now})：追加一条用量。
  // 校验失败抛错（调用方在 mutate 内整单拒绝，POST 不发出）。
  function addEntry(ledger, { date, amountCents, note } = {}, { now } = {}) {
    const when = isoOf(now);
    const normalized = { date: normalizeDate(date), amountCents: assertUsageCents(amountCents), note: normalizeNote(note) };
    const stored = readScout(ledger);
    if (stored.entries.length >= MAX_ENTRIES) throw Error(`Scout 用量记录不能超过 ${MAX_ENTRIES} 条。`);
    const taken = new Set(stored.entries.map(entry => entry.id));
    let seq = 0;
    let id = entryId(when, normalized, seq);
    while (taken.has(id)) { seq += 1; id = entryId(when, normalized, seq); }
    const record = { id, ...normalized, createdAt: when };
    const next = { ...stored, entries: [...stored.entries, record] };
    return { state: withScout(ledger, readScout({ scout: next })), record: copy(record), changed: true };
  }

  // correctEntry(ledger, id, patch {date?, amountCents?, note?}, {now})：
  // 更正既有用量（不生成交易）。id 不存在抛错；空补丁/同值补丁是幂等
  // no-op（changed=false，不刷新 updatedAt）；真实变更设置 updatedAt。
  function correctEntry(ledger, id, patch = {}, { now } = {}) {
    const stored = readScout(ledger);
    const index = stored.entries.findIndex(entry => entry.id === id);
    if (index < 0) throw Error('该 Scout 用量记录不存在，请刷新后重试。');
    const current = stored.entries[index];
    const next = { ...current };
    if (patch.date !== undefined) next.date = normalizeDate(patch.date);
    if (patch.amountCents !== undefined) next.amountCents = assertUsageCents(patch.amountCents);
    if (patch.note !== undefined) next.note = normalizeNote(patch.note);
    const changed = next.date !== current.date || next.amountCents !== current.amountCents || next.note !== current.note;
    if (!changed) {
      return { state: withScout(ledger, stored), record: copy(current), changed: false };
    }
    next.updatedAt = isoOf(now);
    const entries = [...stored.entries];
    entries[index] = next;
    return { state: withScout(ledger, readScout({ scout: { ...stored, entries } })), record: copy(next), changed: true };
  }

  // ---------- 汇总（只读，跨月累计） ----------
  // usedCents 汇总全部 entries（信封式：往月用量继续占用额度，绝不按
  // 月重置）；byMonth 仅是展示分组（YYYY-MM 升序），不影响总额口径。
  // 未设额度（quotaCents=null）时 remaining/overspent 为 null（无从比较），
  // hasQuota=false；已设额度时 remainingCents 可为负、overspentCents>=0。
  function summary(ledger) {
    const stored = readScout(ledger);
    let usedCents = 0;
    const months = new Map();
    for (const entry of stored.entries) {
      usedCents += entry.amountCents;
      const month = entry.date.slice(0, 7);
      const bucket = months.get(month) || { month, usedCents: 0, count: 0 };
      bucket.usedCents += entry.amountCents;
      bucket.count += 1;
      months.set(month, bucket);
    }
    const hasQuota = stored.quotaCents !== null;
    return {
      currency: 'CNY',
      quotaCents: stored.quotaCents,
      hasQuota,
      usedCents,
      remainingCents: hasQuota ? stored.quotaCents - usedCents : null,
      overspentCents: hasQuota ? Math.max(0, usedCents - stored.quotaCents) : null,
      entryCount: stored.entries.length,
      byMonth: [...months.values()].sort((a, b) => a.month < b.month ? -1 : a.month > b.month ? 1 : 0),
    };
  }

  root.QingZhangScout = { readScout, serializeScout, setQuota, addEntry, correctEntry, summary };
})(typeof window === 'undefined' ? globalThis : window);