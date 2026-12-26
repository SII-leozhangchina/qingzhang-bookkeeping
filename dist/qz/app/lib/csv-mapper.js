// dist/qz/app/lib/csv-mapper.js — Pure zero-DOM helpers for inspecting
// raw heterogeneous CSV/TSV/XLSX tables, inferring column semantics across languages
// and bank formats, auto-transforming verifiable schemas without manual templates,
// and converting user-adjusted column mappings into canonical Qingzhang rows.

const ISO_LIKE = /\b(19\d{2}|20\d{2})[年\-/.](\d{1,2})[月\-/.](\d{1,2})日?(?:[\sT]+(\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?(?:\s*(?:AM|PM|am|pm))?))?/;
const COMPACT_DATE = /^(19\d{2}|20\d{2})(\d{2})(\d{2})(?:[\sT]+(\d{1,2}:?\d{2}(?::?\d{2})?))?$/;
const SLASH_YEAR_LAST = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](19\d{2}|20\d{2}|\d{2})(?:[\sT,]+(.+))?$/;

const MONTH_NAME_MAP = {
  jan: 1, january: 1,
  feb: 2, february: 2, peb: 2,
  mar: 3, march: 3, maret: 3,
  apr: 4, april: 4,
  may: 5, mei: 5,
  jun: 6, june: 6, juni: 6,
  jul: 7, july: 7, juli: 7,
  aug: 8, august: 8, agu: 8, agustus: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, okt: 10, oktober: 10,
  nov: 11, november: 11, nop: 11,
  dec: 12, december: 12, des: 12, desember: 12,
};

// Multi-character prefixes first so US$, HK$, NT$, Rp, IDR match before bare $ or R.
const CURRENCY_PATTERNS = [
  [/\bUSD\b|US\$/i, 'USD'],
  [/\bHKD\b|HK\$/i, 'HKD'],
  [/\bSGD\b|S\$/i, 'SGD'],
  [/\bTWD\b|NT\$/i, 'TWD'],
  [/\bAUD\b|AU\$|A\$/i, 'AUD'],
  [/\bCAD\b|CA\$|C\$/i, 'CAD'],
  [/\bNZD\b|NZ\$/i, 'NZD'],
  [/\bIDR\b|\bRp\.?(?=\s*[\d(+-])/i, 'IDR'],
  [/\bMYR\b|\bRM(?=\s*[\d(+-])/i, 'MYR'],
  [/\bTHB\b|฿/i, 'THB'],
  [/\bKRW\b|₩/i, 'KRW'],
  [/\bJPY\b|JP¥|円/i, 'JPY'],
  [/\bEUR\b|€/i, 'EUR'],
  [/\bGBP\b|£/i, 'GBP'],
  [/\bINR\b|₹/i, 'INR'],
  [/\bPHP\b|₱/i, 'PHP'],
  [/\bVND\b|₫/i, 'VND'],
  [/\bCNY\b|\bRMB\b|CN¥|CN￥|[¥￥]|元$/i, 'CNY'],
  [/\$/, 'USD'],
];

function validYmd(year, month, day) {
  if (!Number.isInteger(year) || year < 1970 || year > 2099) return false;
  if (!Number.isInteger(month) || month < 1 || month > 12) return false;
  if (!Number.isInteger(day) || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

function formatYmd(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Normalize clock strings ("14:20", "2:30:15 PM", "下午 3:05", "14:20:00.000Z") -> "HH:MM" or "HH:MM:SS".
 */
export function normalizeClockPart(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  const isPM = /\bPM\b|下午|晚上/i.test(text);
  const isAM = /\bAM\b|上午|凌晨/i.test(text);
  const m = text.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) {
    const compact = text.match(/^(\d{2})(\d{2})(\d{2})$/);
    if (compact) {
      const hh = Number(compact[1]), mm = Number(compact[2]), ss = Number(compact[3]);
      if (hh < 24 && mm < 60 && ss < 60) return `${compact[1]}:${compact[2]}:${compact[3]}`;
    }
    return '';
  }
  let hh = Number(m[1]);
  const mm = Number(m[2]);
  const ss = m[3] !== undefined ? Number(m[3]) : null;
  if (mm >= 60 || (ss !== null && ss >= 60)) return '';
  if (isPM && hh < 12) hh += 12;
  if (isAM && hh === 12) hh = 0;
  if (hh >= 24) return '';
  const base = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  return ss !== null ? `${base}:${String(ss).padStart(2, '0')}` : base;
}

function expandTwoDigitYear(y) {
  const num = Number(y);
  if (num >= 100) return num;
  return num >= 70 ? 1900 + num : 2000 + num;
}

/**
 * Normalize common international, English/Indonesian month-name, & Chinese date strings
 * into YYYY-MM-DD (preserving HH:MM[:SS] if present).
 * Supports dateOrder: 'auto' | 'mdy' | 'dmy' and optional separate timeRaw.
 */
export function normalizeMappedDate(raw, options = {}) {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  const dateOrder = options?.dateOrder || 'auto';
  const extraClock = options?.timeRaw ? normalizeClockPart(options.timeRaw) : '';
  const attachClock = (ymd, inlineClockRaw = '') => {
    const clock = normalizeClockPart(inlineClockRaw) || extraClock;
    return clock ? `${ymd} ${clock}` : ymd;
  };

  // 1. YYYY-MM-DD / YYYY/MM/DD / YYYY年M月D日 / ISO-8601
  let match = text.match(ISO_LIKE);
  if (match) {
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    if (validYmd(year, month, day)) return attachClock(formatYmd(year, month, day), match[4] || '');
  }

  // 2. Compact YYYYMMDD
  match = text.match(COMPACT_DATE);
  if (match) {
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    if (validYmd(year, month, day)) return attachClock(formatYmd(year, month, day), match[4] || '');
  }

  // 3. Slash/dash/dot year-last: DD/MM/YYYY or MM/DD/YYYY (also 2-digit year when separator is / or -)
  match = text.match(SLASH_YEAR_LAST);
  if (match) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    const rawYear = match[3];
    if (rawYear.length === 4 || text.includes('/') || text.includes('-')) {
      const year = expandTwoDigitYear(rawYear);
      let month = first;
      let day = second;
      if (first > 12 && second <= 12) {
        day = first;
        month = second;
      } else if (second > 12 && first <= 12) {
        month = first;
        day = second;
      } else if (dateOrder === 'dmy') {
        day = first;
        month = second;
      }
      if (validYmd(year, month, day)) return attachClock(formatYmd(year, month, day), match[4] || '');
    }
  }

  // 4. Day-MonthName-Year: "15 Dec 2026", "15-Dec-26", "15 Mei 2026 14:30"
  match = text.match(/^(\d{1,2})[\s\-.\/,]+([A-Za-z]{3,9})\.?[\s\-.\/,]+(19\d{2}|20\d{2}|\d{2})(?:[\sT,]+(.+))?$/);
  if (match) {
    const month = MONTH_NAME_MAP[match[2].toLowerCase()];
    if (month) {
      const day = Number(match[1]);
      const year = expandTwoDigitYear(match[3]);
      if (validYmd(year, month, day)) return attachClock(formatYmd(year, month, day), match[4] || '');
    }
  }

  // 5. MonthName-Day-Year: "Dec 15, 2026", "December 15 2026 09:15 AM"
  match = text.match(/^([A-Za-z]{3,9})\.?[\s\-.\/]+(\d{1,2})(?:st|nd|rd|th)?[\s,\/\-]+(19\d{2}|20\d{2}|\d{2})(?:[\sT,]+(.+))?$/i);
  if (match) {
    const month = MONTH_NAME_MAP[match[1].toLowerCase()];
    if (month) {
      const day = Number(match[2]);
      const year = expandTwoDigitYear(match[3]);
      if (validYmd(year, month, day)) return attachClock(formatYmd(year, month, day), match[4] || '');
    }
  }

  // 6. Excel serial date when explicitly enabled (e.g. raw numeric date column 35000..58000)
  if (options?.allowExcelSerial && /^\d{5}(?:\.\d+)?$/.test(text)) {
    const serial = Number(text);
    if (serial >= 32874 && serial <= 65745) {
      const utcMs = Math.round((serial - 25569) * 86400 * 1000);
      const d = new Date(utcMs);
      const ymd = formatYmd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
      const frac = serial - Math.floor(serial);
      if (frac > 0.0001) {
        const totalSec = Math.round(frac * 86400) % 86400;
        const hh = String(Math.floor(totalSec / 3600)).padStart(2, '0');
        const mm = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
        const ss = String(totalSec % 60).padStart(2, '0');
        return `${ymd} ${hh}:${mm}:${ss}`;
      }
      return attachClock(ymd);
    }
  }

  return '';
}

/**
 * Scan a date column across sample rows to disambiguate DD/MM/YYYY vs MM/DD/YYYY.
 */
export function detectColumnDateOrder(rows = [], dateCol = -1, startRow = 1) {
  if (dateCol < 0) return 'auto';
  let dmyEvidence = 0;
  let mdyEvidence = 0;
  const end = Math.min(rows.length, startRow + 250);
  for (let i = startRow; i < end; i += 1) {
    const cell = String(rows[i]?.[dateCol] ?? '').trim();
    const m = cell.match(SLASH_YEAR_LAST);
    if (!m) continue;
    const first = Number(m[1]);
    const second = Number(m[2]);
    if (first > 12 && first <= 31 && second >= 1 && second <= 12) dmyEvidence += 1;
    else if (second > 12 && second <= 31 && first >= 1 && first <= 12) mdyEvidence += 1;
  }
  if (dmyEvidence > mdyEvidence) return 'dmy';
  if (mdyEvidence > dmyEvidence) return 'mdy';
  return 'auto';
}

/**
 * Normalize localized numeric strings ("1,234.56" vs European/Indonesian "1.234,56" or "150.000")
 * into standard JS decimal string ("1234.56").
 */
function normalizeNumberSeparators(numStr, numberLocale = 'auto') {
  const s = numStr.replace(/[\s\u00A0']/g, '').replace(/，/g, ',');
  if (!s) return '';
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');

  if (hasComma && hasDot) {
    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    if (lastComma > lastDot) {
      // "1.234,56" -> comma is decimal, dot is thousands
      return s.replace(/\./g, '').replace(',', '.');
    }
    // "1,234.56" -> dot is decimal, comma is thousands
    return s.replace(/,/g, '');
  }

  if (hasComma && !hasDot) {
    if (numberLocale === 'eu' || /^\d+,\d{1,2}$/.test(s)) {
      // Comma decimal ("12,50" or "12,5") unless standard 3-digit grouping like "1,000"
      if (numberLocale === 'eu' || !/^\d{1,3}(?:,\d{3})+$/.test(s)) {
        return s.replace(',', '.');
      }
    }
    if (/^\d{1,3}(?:,\d{3})+$/.test(s)) return s.replace(/,/g, '');
    if (/^[+-]?\d{1,3}(?:,\d{3})+$/.test(s)) return s.replace(/,/g, '');
    if (/^[+-]?\d+,\d{1,2}$/.test(s)) return s.replace(',', '.');
    return s.replace(/,/g, '');
  }

  if (hasDot && !hasComma) {
    if (numberLocale === 'eu') {
      if (/^[+-]?\d{1,3}(?:\.\d{3})+$/.test(s)) return s.replace(/\./g, '');
    } else if (/^[+-]?\d{1,3}(?:\.\d{3}){2,}$/.test(s)) {
      // Multiple dot-thousands groups e.g. "1.500.000" -> 1500000
      return s.replace(/\./g, '');
    }
  }

  return s;
}

/**
 * Detect whether an amount column uses European/Indonesian dot-thousands + comma-decimal ("150.000" / "12.500,00").
 */
export function detectColumnNumberLocale(rows = [], cols = [], startRow = 1) {
  const validCols = cols.filter(c => Number.isInteger(c) && c >= 0);
  if (!validCols.length) return 'auto';
  let euScore = 0;
  let stdScore = 0;
  const end = Math.min(rows.length, startRow + 200);
  for (let i = startRow; i < end; i += 1) {
    for (const col of validCols) {
      const raw = String(rows[i]?.[col] ?? '').trim();
      if (!raw) continue;
      if (/\d\.\d{3},\d{1,2}\b/.test(raw) || /\bRp\.?\s*[\d.]+/i.test(raw) || /\d{1,3}(?:\.\d{3}){2,}\b/.test(raw)) euScore += 2;
      else if (/^\D*\d+,\d{2}\D*$/.test(raw)) euScore += 1;
      else if (/\d,\d{3}\.\d{1,2}\b/.test(raw) || /\d+\.\d{2}\b/.test(raw)) stdScore += 2;
    }
  }
  return euScore > stdScore && euScore >= 2 ? 'eu' : 'std';
}

/**
 * Strip common currency symbols, ISO prefixes, accounting brackets, trailing minus, and DR/CR markers.
 * Returns { text, symbolCurrency, signed: 'negative' | 'positive' | 'unsigned' }.
 */
export function cleanMappedAmount(raw, options = {}) {
  const original = String(raw ?? '').trim();
  if (!original) return { text: '', symbolCurrency: '', signed: 'unsigned' };

  let symbolCurrency = '';
  for (const [regex, code] of CURRENCY_PATTERNS) {
    if (regex.test(original)) {
      symbolCurrency = code;
      break;
    }
  }

  let working = original;
  let drCr = '';
  if (/(?:^|\s)(DR|DB|DEBIT)(?:\s|$)/i.test(working)) {
    drCr = 'negative';
    working = working.replace(/(?:^|\s)(?:DR|DB|DEBIT)(?:\s|$)/gi, ' ');
  } else if (/(?:^|\s)(CR|CREDIT)(?:\s|$)/i.test(working)) {
    drCr = 'positive';
    working = working.replace(/(?:^|\s)(?:CR|CREDIT)(?:\s|$)/gi, ' ');
  }

  const trimmedWork = working.trim();
  const wrapped = /^\(.*\)$/.test(trimmedWork);
  const trailingMinus = !wrapped && /-\s*$/.test(trimmedWork);

  let stripped = trimmedWork
    .replace(/\b(?:USD|EUR|GBP|HKD|SGD|TWD|AUD|CAD|NZD|IDR|MYR|THB|KRW|JPY|INR|PHP|VND|CNY|RMB)\b/gi, '')
    .replace(/US\$|HK\$|S\$|NT\$|AU\$|CA\$|NZ\$|A\$|C\$|CN¥|CN￥|JP¥|\bRp\.?|\bRM|[฿₩€£₹₱₫$¥￥]|元/gi, '')
    .replace(/[()]/g, '')
    .trim();

  if (trailingMinus) stripped = `-${stripped.replace(/-\s*$/, '').trim()}`;
  // Collapse space between sign and digits e.g. "- 42.50" -> "-42.50"
  stripped = stripped.replace(/^([+-])\s+/, '$1');
  stripped = normalizeNumberSeparators(stripped, options?.numberLocale || 'auto');

  if (!stripped || !/^[+-]?\d+(?:\.\d+)?$/.test(stripped)) {
    return { text: '', symbolCurrency, signed: 'unsigned' };
  }
  const num = Number(stripped);
  if (!Number.isFinite(num)) return { text: '', symbolCurrency, signed: 'unsigned' };

  if (wrapped || stripped.startsWith('-') || drCr === 'negative') {
    const absText = stripped.replace(/^[+-]/, '');
    const formattedNeg = wrapped ? `-${Math.abs(num)}` : `-${absText}`;
    return { text: formattedNeg, symbolCurrency, signed: 'negative' };
  }
  if (stripped.startsWith('+') || drCr === 'positive') {
    return { text: stripped.replace(/^\+/, ''), symbolCurrency, signed: 'positive' };
  }
  return { text: stripped, symbolCurrency, signed: 'unsigned' };
}

const isNumericLike = cell => {
  const s = String(cell ?? '').trim();
  if (!s) return false;
  return Boolean(cleanMappedAmount(s).text);
};

const headerKey = text => String(text ?? '').replace(/^\uFEFF/, '').toLowerCase().replace(/[\s_\-（）()【】[\]：:\/.,]/g, '');

const BALANCE_HEADER_RE = /^(balance|runningbalance|closingbalance|availablebalance|ledgerbalance|endingbalance|saldo|saldoakhir|余额|账户余额|联机余额|当前余额|可用余额|本次余额|账面余额)$/;
const DATE_HEADER_PATTERNS = [
  /^(date|txndate|transactiondate|posteddate|postingdate|postedon|transdate|bookingdate|valuedate|settledate|settlementdate|createdat|timestamp|datetime|when|day|tanggal|tanggaltransaksi|tgl|日期|交易日期|记账日期|入账日期|发生日期|消费日期|结算日期|账单日期|交易时间|交易创建时间|付款时间|发生时间|消费时间|入账时间|时间|日付|利用日)$/,
  /(?:date|tanggal|日期|交易时间|创建时间|付款时间|发生时间|入账时间|postedon|when)/,
];
const TIME_ONLY_PATTERNS = [
  /^(time|txntime|transactiontime|clock|jam|waktu|时间|交易时间|发生时间|时刻)$/,
];
const INCOME_HEADER_PATTERNS = [
  /^(credit|creditamount|deposit|deposits|inflow|moneyin|paidin|received|income|cr|mutasikredit|kredit|uangmasuk|收入|收入金额|存入|存入金额|贷方|贷方金额|贷方发生额|转入金额|入金)$/,
];
const EXPENSE_HEADER_PATTERNS = [
  /^(debit|debitamount|withdrawal|withdrawals|outflow|moneyout|paidout|spent|expense|payment|dr|mutasidebet|debet|uangkeluar|支出|支出金额|取出|取出金额|借方|借方金额|借方发生额|转出金额|消费金额|出金)$/,
];
const AMOUNT_HEADER_PATTERNS = [
  /^(amount|transactionamount|txnamount|sum|total|value|money|price|cost|net|netamount|nominal|jumlah|mutasi|金额|金额元|交易金额|发生额|交易额|消费金额|入账金额|结算金额|账单金额|费用|数额|金額|利用金額)$/,
  /(?:amount|nominal|jumlah|金额|发生额|交易额)(?!.*(?:balance|余额))/,
];
const MERCHANT_HEADER_PATTERNS = [
  /^(merchant|merchantname|payee|payeename|vendor|shop|store|counterparty|counterpartyname|beneficiary|recipient|sender|party|description|narrative|particulars|title|name|item|summary|details|keterangan|uraian|merchantdeskripsi|nama|交易对方|对方户名|对方名称|收款方|付款方|商户|商户名称|对方|摘要|交易摘要|商品名称|商品|名称|项目|用途|内容|利用先)$/,
  /(?:merchant|payee|vendor|counterparty|shop|store|narrative|particulars|keterangan|description|summary|detail|商户|对方|收款方|摘要|名称)/,
];
const PRODUCT_HEADER_PATTERNS = [
  /^(product|item|goods|commodity|reference|particulars|商品|商品名称|商品说明|交易说明|客户摘要|用途|项目)$/,
];
const DIRECTION_HEADER_PATTERNS = [
  /^(direction|type|transactiontype|txntype|inorout|flow|dc|drcr|crdr|dbcr|jenis|tipe|收支|收支类型|交易方向|借贷|借贷标志|出入|方向)$/,
  /(?:direction|inorout|drcr|crdr|收支|借贷|方向)/,
];
const CATEGORY_HEADER_PATTERNS = [
  /^(category|subcategory|cat|group|label|classification|kategori|分类|交易分类|二级分类|类别|类型|交易类型)$/,
  /(?:category|kategori|分类|类别)/,
];
const CURRENCY_HEADER_PATTERNS = [
  /^(currency|currencycode|ccy|curr|matauang|valuta|币种|货币|交易币种|结算币种)$/,
  /(?:currency|ccy|matauang|币种|货币)/,
];
const ACCOUNT_HEADER_PATTERNS = [
  /^(account|accountname|accountnumber|accountno|acct|wallet|card|cardno|cardnumber|paymentmethod|paidwith|bank|rekening|账户|账号|交易卡号|卡号|银行卡|支付方式|收付款方式|付款方式|账户名称)$/,
  /(?:account|wallet|card|paymentmethod|rekening|账户|卡号|支付方式)/,
];
const NOTE_HEADER_PATTERNS = [
  /^(note|notes|memo|remark|remarks|comment|comments|additionalinfo|catatan|berita|附言|备注|交易附言|说明|补充说明)$/,
  /(?:note|memo|remark|comment|catatan|备注|附言)/,
];
const EXTERNAL_ID_PATTERNS = [
  /^(transactionid|txnid|id|ref|reference|referenceno|refno|orderid|orderno|serialno|receiptno|原始交易号|交易单号|交易订单号|订单号|交易号|流水号|银行流水号|凭证号|检索参考号)$/,
];
const STATUS_HEADER_PATTERNS = [
  /^(status|transactionstatus|paymentstatus|state|当前状态|交易状态|状态)$/,
];

const KNOWN_HEADER_TOKEN = /(?:date|time|when|tanggal|日期|时间|amount|debit|credit|inflow|outflow|moneyin|moneyout|deposit|withdrawal|sum|total|value|price|nominal|jumlah|mutasi|金额|发生额|收入|支出|借方|贷方|merchant|payee|vendor|description|keterangan|summary|商户|对方|摘要|商品|account|wallet|card|账户|卡号|支付方式|category|分类|note|memo|备注)/;

/**
 * Extract a declared record count from statement preamble rows if present (e.g. "共43笔记录", "Total records: 43").
 */
export function extractDeclaredRecordCount(rows = [], headerRowIndex = 0) {
  const limit = Math.min(rows.length, Math.max(0, headerRowIndex));
  for (let i = 0; i < limit; i += 1) {
    const line = (Array.isArray(rows[i]) ? rows[i] : []).map(c => String(c ?? '').trim()).filter(Boolean).join(' ');
    if (!line) continue;
    let m = line.match(/共\s*(\d+)\s*笔(?:记录|交易|明细)?/);
    if (m) return Number(m[1]);
    m = line.match(/(?:交易笔数|总笔数|记录数|total\s+(?:records|transactions|entries|rows))\s*[：:=]?\s*(\d+)/i);
    if (m) return Number(m[1]);
  }
  return null;
}

/**
 * Pick the most likely header row index from a parsed matrix (scans up to 80 preamble lines).
 */
export function detectHeaderRowIndex(rows = []) {
  const limit = Math.min(rows.length, 80);
  let best = 0;
  let bestScore = -1;
  for (let i = 0; i < limit; i += 1) {
    const row = Array.isArray(rows[i]) ? rows[i] : [];
    const nonEmpty = row.map(c => String(c ?? '').trim()).filter(Boolean);
    if (nonEmpty.length < 2) continue;
    // Skip pure divider lines like "-----"
    if (nonEmpty.every(c => /^[-=_*#\s]+$/.test(c))) continue;
    const textCells = nonEmpty.filter(c => !isNumericLike(c) && !normalizeMappedDate(c)).length;
    if (textCells < Math.ceil(nonEmpty.length / 2)) continue;
    const semanticHits = nonEmpty.filter(c => KNOWN_HEADER_TOKEN.test(headerKey(c))).length;
    // Check if the next non-empty row looks like data (contains a date or numeric cell)
    const nextRow = rows.slice(i + 1, i + 6).find(r => Array.isArray(r) && r.some(c => String(c ?? '').trim()));
    const nextHasData = nextRow ? nextRow.some(c => Boolean(normalizeMappedDate(c)) || isNumericLike(c)) : false;
    const score = nonEmpty.length * 2 + textCells * 3 + semanticHits * 8 + (nextHasData ? 6 : 0) - i * 0.15;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

function matchHeader(headers, patterns, exclude = new Set(), rejectRe = null) {
  for (const pattern of patterns) {
    const idx = headers.findIndex((h, i) => {
      if (exclude.has(i)) return false;
      const key = headerKey(h);
      if (!key) return false;
      if (rejectRe && rejectRe.test(key)) return false;
      return pattern.test(key);
    });
    if (idx >= 0) return idx;
  }
  return -1;
}

/**
 * Suggest initial column indices from header labels and sample row cell values.
 */
export function guessColumnMapping(headers = [], sampleRows = [], headerRowIndex = 0) {
  const used = new Set();
  const balanceCols = new Set();
  headers.forEach((h, idx) => {
    if (BALANCE_HEADER_RE.test(headerKey(h))) balanceCols.add(idx);
  });

  const pick = (patterns, rejectRe = null) => {
    const idx = matchHeader(headers, patterns, used, rejectRe);
    if (idx >= 0) used.add(idx);
    return idx;
  };

  let dateCol = pick(DATE_HEADER_PATTERNS);
  if (dateCol < 0 && sampleRows.length) {
    dateCol = headers.findIndex((_, col) => {
      const cells = sampleRows.map(r => String(r[col] ?? '').trim()).filter(Boolean);
      return cells.length > 0 && cells.filter(c => Boolean(normalizeMappedDate(c))).length >= Math.ceil(cells.length / 2);
    });
    if (dateCol >= 0) used.add(dateCol);
  }

  // Optional separate clock column (e.g. ICBC/CMB "交易日期" + "交易时间")
  let timeCol = pick(TIME_ONLY_PATTERNS);
  if (timeCol >= 0 && sampleRows.length) {
    const clockHits = sampleRows.map(r => String(r[timeCol] ?? '').trim()).filter(Boolean);
    if (clockHits.length && !clockHits.some(c => Boolean(normalizeClockPart(c)))) {
      used.delete(timeCol);
      timeCol = -1;
    }
  }

  const incomeCol = pick(INCOME_HEADER_PATTERNS, BALANCE_HEADER_RE);
  const expenseCol = pick(EXPENSE_HEADER_PATTERNS, BALANCE_HEADER_RE);
  let amountMode = incomeCol >= 0 && expenseCol >= 0 ? 'split' : 'single';
  let amountCol = -1;
  if (amountMode === 'single') {
    if (incomeCol >= 0) used.delete(incomeCol);
    if (expenseCol >= 0) used.delete(expenseCol);
    amountCol = pick(AMOUNT_HEADER_PATTERNS, BALANCE_HEADER_RE);
    if (amountCol < 0 && sampleRows.length) {
      // Score numeric columns, avoiding balance columns and pure integer ID columns (> 12 digits)
      let bestCol = -1;
      let bestScore = -1;
      headers.forEach((_, col) => {
        if (used.has(col) || balanceCols.has(col)) return;
        const cells = sampleRows.map(r => String(r[col] ?? '').trim()).filter(Boolean);
        if (!cells.length) return;
        const validNums = cells.filter(c => isNumericLike(c) && !/^\d{11,}$/.test(c.replace(/\s/g, '')));
        if (validNums.length < Math.ceil(cells.length / 2)) return;
        const hasDecimalsOrSymbols = validNums.filter(c => /[.,$€£¥￥฿₩()]|Rp|RM/i.test(c)).length;
        const score = validNums.length * 2 + hasDecimalsOrSymbols * 3;
        if (score > bestScore) {
          bestScore = score;
          bestCol = col;
        }
      });
      if (bestCol >= 0) {
        amountCol = bestCol;
        used.add(amountCol);
      }
    }
  }

  const statusCol = pick(STATUS_HEADER_PATTERNS);
  const externalIdCol = pick(EXTERNAL_ID_PATTERNS);
  const directionCol = pick(DIRECTION_HEADER_PATTERNS);
  const currencyCol = pick(CURRENCY_HEADER_PATTERNS);

  let merchantCol = pick(MERCHANT_HEADER_PATTERNS);
  if (merchantCol < 0 && sampleRows.length) {
    merchantCol = headers.findIndex((_, col) => {
      if (used.has(col) || balanceCols.has(col)) return false;
      const cells = sampleRows.map(r => String(r[col] ?? '').trim()).filter(Boolean);
      return cells.length > 0 && cells.every(c => !isNumericLike(c) && !normalizeMappedDate(c));
    });
    if (merchantCol >= 0) used.add(merchantCol);
  }

  const productCol = pick(PRODUCT_HEADER_PATTERNS);
  const categoryCol = pick(CATEGORY_HEADER_PATTERNS);
  const accountCol = pick(ACCOUNT_HEADER_PATTERNS);
  const noteCol = pick(NOTE_HEADER_PATTERNS);

  return {
    headerRowIndex,
    amountMode,
    dateCol,
    timeCol,
    amountCol,
    incomeCol: amountMode === 'split' ? incomeCol : -1,
    expenseCol: amountMode === 'split' ? expenseCol : -1,
    merchantCol,
    productCol,
    directionCol,
    categoryCol,
    currencyCol,
    accountCol,
    noteCol,
    externalIdCol,
    statusCol,
    defaultFlow: 'auto',
  };
}

const SUMMARY_ROW_RE = /^(?:(?:合计|总计|小计|本页合计|汇总|期末余额|期初余额)(?:$|[\s:：—\-（(])|(?:total|totals|subtotal|grand\s*total|closing\s*balance|opening\s*balance|saldo\s*akhir|saldo\s*awal|end\s*of\s*statement)\b)/i;

export function isSummaryOrFooterRow(row = [], dateCol = -1, dateOrder = 'auto') {
  if (!Array.isArray(row)) return false;
  const nonEmpty = row.map(c => String(c ?? '').trim()).filter(Boolean);
  if (!nonEmpty.length) return true;
  if (nonEmpty.every(c => /^[-=_*#\s]+$/.test(c))) return true;
  if (dateCol >= 0 && normalizeMappedDate(row[dateCol], { dateOrder })) return false;
  return nonEmpty.some(c => SUMMARY_ROW_RE.test(c));
}

/**
 * Inspect a parsed 2D array from a CSV/TSV/XLSX file for automatic or interactive column mapping.
 */
export function inspectRawTable(rows = []) {
  if (!Array.isArray(rows) || rows.length < 2) return null;
  const headerRowIndex = detectHeaderRowIndex(rows);
  const rawHeader = Array.isArray(rows[headerRowIndex]) ? rows[headerRowIndex] : [];
  const dataSlice = rows.slice(headerRowIndex + 1).filter(row => Array.isArray(row) && row.some(cell => String(cell ?? '').trim()));
  if (!dataSlice.length) return null;
  const width = Math.max(rawHeader.length, ...dataSlice.slice(0, 10).map(r => r.length));
  if (width < 2) return null;
  const headers = Array.from({ length: width }, (_, idx) => String(rawHeader[idx] ?? '').trim() || `Column ${idx + 1}`);
  const profileRows = dataSlice.slice(0, 25).map(row => Array.from({ length: width }, (_, idx) => String(row[idx] ?? '').trim()));
  const sampleRows = profileRows.slice(0, 3);
  const guess = guessColumnMapping(headers, profileRows, headerRowIndex);
  const dateOrder = detectColumnDateOrder(rows, guess.dateCol, headerRowIndex + 1);
  const amountCols = guess.amountMode === 'split' ? [guess.incomeCol, guess.expenseCol] : [guess.amountCol];
  const numberLocale = detectColumnNumberLocale(rows, amountCols, headerRowIndex + 1);
  guess.dateOrder = dateOrder;
  guess.numberLocale = numberLocale;

  // Verify auto-transform readiness: valid schema + header semantic signal + high sample row parse rate
  const mappingCheck = validateColumnMapping(guess);
  const semanticHeaderHits = rawHeader.filter(h => KNOWN_HEADER_TOKEN.test(headerKey(h))).length;
  let validSampleCount = 0;
  let checkedSampleCount = 0;
  for (const r of profileRows) {
    if (isSummaryOrFooterRow(r, guess.dateCol, dateOrder)) continue;
    checkedSampleCount += 1;
    const hasDate = Boolean(normalizeMappedDate(r[guess.dateCol], { dateOrder, timeRaw: guess.timeCol >= 0 ? r[guess.timeCol] : '' }));
    let hasAmount = false;
    if (guess.amountMode === 'split') {
      const inc = guess.incomeCol >= 0 ? cleanMappedAmount(r[guess.incomeCol], { numberLocale }).text : '';
      const exp = guess.expenseCol >= 0 ? cleanMappedAmount(r[guess.expenseCol], { numberLocale }).text : '';
      hasAmount = Boolean((inc && Number(inc) !== 0) || (exp && Number(exp) !== 0));
    } else {
      const amt = cleanMappedAmount(r[guess.amountCol], { numberLocale }).text;
      hasAmount = Boolean(amt && Number.isFinite(Number(amt)));
    }
    if (hasDate && hasAmount) validSampleCount += 1;
  }
  const autoReady = Boolean(
    mappingCheck.ok
    && semanticHeaderHits >= 1
    && checkedSampleCount >= 1
    && (validSampleCount / checkedSampleCount) >= 0.7
  );

  return {
    headerRowIndex,
    headers,
    sampleRows,
    totalRows: dataSlice.length,
    declaredCount: extractDeclaredRecordCount(rows, headerRowIndex),
    guess,
    autoReady,
  };
}

/**
 * Validate a user column mapping before converting rows.
 */
export function validateColumnMapping(mapping) {
  if (!mapping || typeof mapping !== 'object') return { ok: false, error: 'date' };
  if (!Number.isInteger(mapping.dateCol) || mapping.dateCol < 0) return { ok: false, error: 'date' };
  if (mapping.amountMode === 'split') {
    const hasIn = Number.isInteger(mapping.incomeCol) && mapping.incomeCol >= 0;
    const hasOut = Number.isInteger(mapping.expenseCol) && mapping.expenseCol >= 0;
    if (!hasIn && !hasOut) return { ok: false, error: 'splitAmount' };
    return { ok: true, error: '' };
  }
  if (!Number.isInteger(mapping.amountCol) || mapping.amountCol < 0) return { ok: false, error: 'amount' };
  return { ok: true, error: '' };
}

// Keep indices 0..9 unchanged for full backward compatibility; append extra fields at 10..12.
export const MAPPED_HEADERS = Object.freeze([
  '交易时间',
  '交易对方',
  '金额',
  '收入金额',
  '支出金额',
  '收/支',
  '币种',
  '账户',
  '分类',
  '备注',
  '交易单号',
  '当前状态',
  '商品',
]);

function normalizeDirectionFlag(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const low = s.toLowerCase().replace(/[\s_-]/g, '');
  if (['/', '不计收支', '中性交易', '中性', 'transfer', 'internaltransfer', '转账', '账户互转'].includes(low)) return '/';
  if (/^(?:out|outflow|moneyout|debit|dr|db|withdrawal|expense|payment|paidout|keluar|支出|支|借|借方|转出|消费|-)$/.test(low)) return '支出';
  if (/^(?:in|inflow|moneyin|credit|cr|deposit|income|received|paidin|masuk|收入|收|贷|贷方|转入|存入|\+)$/.test(low)) return '收入';
  return s;
}

/**
 * Convert raw CSV/TSV/XLSX rows using a validated column mapping into canonical Qingzhang rows.
 */
export function buildMappedTable(rows = [], mapping = {}, { homeCurrency = 'CNY' } = {}) {
  const check = validateColumnMapping(mapping);
  if (!check.ok) throw new Error(`Invalid column mapping: ${check.error}`);
  const start = (Number.isInteger(mapping.headerRowIndex) && mapping.headerRowIndex >= 0 ? mapping.headerRowIndex : 0) + 1;
  const cell = (row, col) => (Number.isInteger(col) && col >= 0 && row[col] !== undefined ? String(row[col] ?? '').trim() : '');
  const defaultFlow = ['expense', 'income'].includes(mapping.defaultFlow) ? mapping.defaultFlow : 'auto';
  const dateOrder = mapping.dateOrder || detectColumnDateOrder(rows, mapping.dateCol, start);
  const amountCols = mapping.amountMode === 'split' ? [mapping.incomeCol, mapping.expenseCol] : [mapping.amountCol];
  const numberLocale = mapping.numberLocale || detectColumnNumberLocale(rows, amountCols, start);
  const dataRows = [];
  let footerRows = 0;

  for (let i = start; i < rows.length; i += 1) {
    const row = rows[i];
    if (!Array.isArray(row) || !row.some(v => String(v ?? '').trim())) continue;
    if (isSummaryOrFooterRow(row, mapping.dateCol, dateOrder)) {
      footerRows += 1;
      continue;
    }
    const dateVal = normalizeMappedDate(cell(row, mapping.dateCol), {
      dateOrder,
      timeRaw: cell(row, mapping.timeCol),
      allowExcelSerial: true,
    });
    const primaryMerchant = cell(row, mapping.merchantCol);
    const productVal = cell(row, mapping.productCol);
    const noteRaw = cell(row, mapping.noteCol);
    const categoryVal = cell(row, mapping.categoryCol);
    const merchantVal = (!primaryMerchant || /^[/\-]+$/.test(primaryMerchant))
      ? (productVal || noteRaw || categoryVal || '')
      : primaryMerchant;

    let amountVal = '';
    let incomeVal = '';
    let expenseVal = '';
    let directionVal = normalizeDirectionFlag(cell(row, mapping.directionCol));
    let inferredCurrency = '';

    if (mapping.amountMode === 'split') {
      const inClean = cleanMappedAmount(cell(row, mapping.incomeCol), { numberLocale });
      const outClean = cleanMappedAmount(cell(row, mapping.expenseCol), { numberLocale });
      if (inClean.text && Number(inClean.text) !== 0) {
        incomeVal = String(Math.abs(Number(inClean.text)));
        inferredCurrency = inClean.symbolCurrency;
        if (!directionVal) directionVal = '收入';
      } else if (outClean.text && Number(outClean.text) !== 0) {
        expenseVal = String(Math.abs(Number(outClean.text)));
        inferredCurrency = outClean.symbolCurrency;
        if (!directionVal) directionVal = '支出';
      }
    } else {
      const cleaned = cleanMappedAmount(cell(row, mapping.amountCol), { numberLocale });
      amountVal = cleaned.text;
      inferredCurrency = cleaned.symbolCurrency;
      if (!directionVal) {
        if (cleaned.signed === 'negative') directionVal = '支出';
        else if (cleaned.signed === 'positive' && defaultFlow === 'auto') directionVal = '收入';
        else if (cleaned.signed === 'unsigned' && defaultFlow !== 'auto') {
          directionVal = defaultFlow === 'income' ? '收入' : '支出';
        }
      }
    }

    const rawCurrency = cell(row, mapping.currencyCol).toUpperCase();
    const currencyVal = /^[A-Z]{3}$/.test(rawCurrency) ? rawCurrency : (inferredCurrency || homeCurrency);
    const accountVal = cell(row, mapping.accountCol);
    const noteVal = noteRaw && noteRaw !== merchantVal ? noteRaw : '';
    const externalIdVal = cell(row, mapping.externalIdCol);
    const statusVal = cell(row, mapping.statusCol);

    dataRows.push([
      dateVal,
      merchantVal,
      amountVal,
      incomeVal,
      expenseVal,
      directionVal,
      currencyVal,
      accountVal,
      categoryVal,
      noteVal,
      externalIdVal,
      statusVal,
      productVal && productVal !== merchantVal ? productVal : '',
    ]);
  }

  return { headers: [...MAPPED_HEADERS], dataRows, footerRows };
}
