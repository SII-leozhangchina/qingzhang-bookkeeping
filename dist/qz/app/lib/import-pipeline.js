// dist/qz/app/lib/import-pipeline.js — statement parsing, dedupe and backup merge.
//
// A behaviour-preserving port of the classic import pipeline
// (dist/hz-ui/app/compat-legacy.js: parseCSV … readStatements, mergeBackup).
// The closure globals of the classic code (state, classifier, config, uid) are
// injected through createPipeline(deps), so the module has no DOM or store
// access at import time and the pure parts run in Node (tests/qz-import-pipeline.test.mjs).
//
// Stored values stay exactly as the classic code writes them: Chinese sources
// (微信, 支付宝, 银行, 待指定), categories, account kinds and reasons. Only the
// UI translates them. Differences from the classic code, all additive:
//   - English column names are accepted as aliases (EN_ALIASES); the Chinese
//     names come first, so a Chinese column always wins.
//   - The Qingzhang template (TEMPLATE_HEADERS) keeps the category the person
//     typed (English built-in names map back to the stored Chinese label) and an
//     empty currency means the home currency; its rows are stored as typed by hand (手动).
//   - readStatements also reports what it found per file (result.files).

import {
  inspectRawTable,
  buildMappedTable,
  normalizeMappedDate,
  cleanMappedAmount,
  normalizeClockPart,
  detectColumnDateOrder,
  detectColumnNumberLocale,
  extractDeclaredRecordCount,
  isSummaryOrFooterRow,
} from './csv-mapper.js';
import { orderKey, postingKind } from './cross-source.js';

const clone = value => JSON.parse(JSON.stringify(value));

export const MAX_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_TEXT_FILE_BYTES = 200 * 1024 * 1024;
export const STREAM_THRESHOLD_BYTES = 8 * 1024 * 1024;
export const IMPORT_TIMEOUT_MS = 120000;
/** File types the picker offers (same list the classic reader accepts, plus JSON backups). */
export const ACCEPT = '.csv,.txt,.tsv,.xlsx,.pdf,.json';
/** Label stored for an Alipay row whose payment-method cell is empty (ledger data, never translated). */
export const EMPTY_PAYMENT_METHOD = '未填写收/付款方式';

/** A failure the UI can explain in plain words: code + params (file name …). */
export class ImportError extends Error {
  constructor(code, params = {}, detail = '') {
    super(detail || code);
    this.name = 'ImportError';
    this.code = code;
    this.params = params;
  }
}

// ---------------------------------------------------------------- pure helpers (classic, verbatim semantics)

export function normalizeHeader(x) { return String(x || '').replace(/^﻿/, '').replace(/[\s　（）()【】[\]：:]/g, '').toLowerCase(); }

const HEADER_INDEX_CACHE = new WeakMap();
const NORMALIZED_NAME_CACHE = new Map();
function cachedNormHeader(name) {
  const key = String(name || '');
  let norm = NORMALIZED_NAME_CACHE.get(key);
  if (norm === undefined) {
    norm = normalizeHeader(key);
    if (NORMALIZED_NAME_CACHE.size < 4096) NORMALIZED_NAME_CACHE.set(key, norm);
  }
  return norm;
}
function headerIndexMap(headers) {
  if (!Array.isArray(headers)) return null;
  let map = HEADER_INDEX_CACHE.get(headers);
  if (!map) {
    map = new Map();
    for (let i = 0; i < headers.length; i += 1) {
      const norm = cachedNormHeader(headers[i]);
      if (!map.has(norm)) map.set(norm, i);
    }
    HEADER_INDEX_CACHE.set(headers, map);
  }
  return map;
}

export function getField(row, headers, names) {
  const indexMap = headerIndexMap(headers);
  for (const name of names) {
    const index = indexMap ? (indexMap.get(cachedNormHeader(name)) ?? -1) : headers.findIndex(header => normalizeHeader(header) === normalizeHeader(name));
    if (index >= 0 && row[index] !== undefined) {
      const value = String(row[index] ?? '').trim();
      if (value) return value;
    }
  }
  return '';
}

export function parseCSV(text, delimiter) {
  const out = [];
  let row = [];
  let hasNonEmpty = false;
  let cell = '';
  let sliceStart = 0;
  let usingBuffer = false;
  let quoted = false;
  const len = text.length;
  const pushCell = end => {
    const value = usingBuffer ? cell + text.slice(sliceStart, end) : text.slice(sliceStart, end);
    if (!hasNonEmpty && value.trim()) hasNonEmpty = true;
    row.push(value);
    cell = '';
    usingBuffer = false;
  };
  for (let index = 0; index < len; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted) {
        if (text[index + 1] === '"') {
          cell += text.slice(sliceStart, index + 1);
          usingBuffer = true;
          index += 1;
          sliceStart = index + 1;
        } else {
          cell += text.slice(sliceStart, index);
          usingBuffer = true;
          quoted = false;
          sliceStart = index + 1;
        }
      } else if (!usingBuffer && index === sliceStart) {
        quoted = true;
        sliceStart = index + 1;
      }
    } else if (char === delimiter && !quoted) {
      pushCell(index);
      sliceStart = index + 1;
    } else if ((char === '\n' || char === '\r') && !quoted) {
      pushCell(index);
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      if (hasNonEmpty) out.push(row);
      row = [];
      hasNonEmpty = false;
      sliceStart = index + 1;
    }
  }
  pushCell(len);
  if (hasNonEmpty) out.push(row);
  return out;
}

export function detectDelimiter(text) {
  // Scan only a sample prefix first so multi-megabyte CSVs do not split into 100k strings.
  const pickFrom = sample => {
    const lines = sample.split(/\r?\n/);
    return lines.find(item => /交易时间|交易日期|记账日期|transactiondate|date/i.test(item) && /金额|amount/i.test(item) && /[,\t;]/.test(item))
      || lines.find(item => /[,\t;]/.test(item))
      || '';
  };
  const line = (text.length > 65536 ? pickFrom(text.slice(0, 65536)) : '') || pickFrom(text);
  return ['\t', ',', ';'].sort((a, b) => line.split(b).length - line.split(a).length)[0];
}

function countChar(text, target) {
  let count = 0;
  let pos = -1;
  while ((pos = text.indexOf(target, pos + 1)) !== -1) count += 1;
  return count;
}

/** UTF-8 first; GB18030 when UTF-8 leaves too many replacement characters. */
export function decodeFile(buffer) {
  let text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
  const replacementChar = '\uFFFD';
  const replacements = countChar(text, replacementChar);
  if (replacements > Math.max(2, text.length * 0.005)) {
    try {
      const gb = new TextDecoder('gb18030').decode(buffer);
      if (countChar(gb, replacementChar) < replacements) text = gb;
    } catch { /* decoder unavailable: keep UTF-8 */ }
  }
  return text.replace(/^\uFEFF/, '');
}

/** "¥1,234.50" → 1234.5, "(12.00)" → −12, "" → 0, junk → NaN (classic rules). */
export function parseAmount(value) {
  const raw = String(value || '').trim();
  const wrapped = /^\(.*\)$/.test(raw);
  const number = Number(raw.replace(/[¥￥,，\s]/g, '').replace(/[()]/g, ''));
  return Number.isFinite(number) ? (wrapped ? -Math.abs(number) : number) : NaN;
}

/** "2026年9月3日", "2026/09/03 18:15", "2026.9.3", "20260903" → "2026-09-03"; else "". */
export function parseDate(value) {
  const text = String(value || '').trim();
  let match = text.match(/(20\d{2})[年\-/.](\d{1,2})[月\-/.](\d{1,2})/);
  if (match) return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
  match = text.match(/^(20\d{2})(\d{2})(\d{2})/);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  return '';
}

export function rawCell(row, headers, column) { const index = headers.indexOf(column); return index < 0 ? '' : String(row[index] ?? '').trim(); }
export function isCreditPdfFile(file) { return /\.pdf$/i.test(file.name) || file.type === 'application/pdf'; }
export async function hasPdfSignature(file) { const buffer = await file.slice(0, 5).arrayBuffer(); return new TextDecoder().decode(buffer) === '%PDF-'; }
export function inferSource(name, headers) {
  const lower = name.toLowerCase();
  const columns = new Set(headers.map(normalizeHeader));
  // Prefer distinctive header combinations over a renamed download. A single
  // generic field (e.g. payment method) is not a reliable provider signature.
  const wechat = columns.has('交易单号') && columns.has('当前状态')
    && columns.has('支付方式') && columns.has('交易对方');
  const alipay = columns.has('交易订单号') && columns.has('收/付款方式')
    && columns.has('交易状态') && columns.has('交易对方');
  if (wechat !== alipay) return wechat ? '微信' : '支付宝';
  const joined = [...columns].join(' ');
  if (/微信|wechat/.test(lower + joined)) return '微信';
  if (/支付宝|alipay/.test(lower + joined)) return '支付宝';
  if (headers.includes('二级分类')) return '待指定';
  return '银行';
}
export function accountKindForSource(source) {
  if (source === '微信') return '微信';
  if (source === '支付宝') return '支付宝';
  if (source === '银行') return '银行';
  return '其他';
}

export function inferAccountKind(name, source) {
  const label = String(name || '');
  if (/信用卡/.test(label)) return '信用卡';
  if (/理财通|余额宝|零钱通/.test(label)) return '投资';
  if (/银行/.test(label)) return '银行';
  if (/^微信/.test(label)) return '微信';
  if (/^支付宝/.test(label)) return '支付宝';
  return accountKindForSource(source);
}

const NEUTRAL_DIRECTIONS = new Set(['/', '不计收支', '中性交易', '中性']);
const isNeutralDirection = value => NEUTRAL_DIRECTIONS.has(String(value || '').trim());

function cleanTransferParty(value) {
  const text = String(value || '').trim().replace(/\(\s*\)|（\s*）/g, '').trim();
  if (!text || /^(?:\/+|-+|无|零钱|零钱通|余额|账户余额|微信|微信零钱|支付宝)$/i.test(text)) return '';
  return text;
}

function resolveNeutralTransfer({ source, rawCategory, merchant, paymentMethod }) {
  const wallet = source === '支付宝' ? '支付宝' : '微信';
  const typeCompact = String(rawCategory || '').replace(/\s/g, '');
  const methodParty = cleanTransferParty(paymentMethod);
  const merchantParty = cleanTransferParty(merchant);
  const fromMatch = /^转入(?:零钱通|余额宝)-来自(.+)$/.exec(typeCompact);
  if (fromMatch) {
    return { account: cleanTransferParty(fromMatch[1]) || methodParty || merchantParty || '银行卡', targetAccount: wallet, category: '存款取款' };
  }
  const toMatch = /^(?:零钱通|余额宝)转出-到(.+)$/.exec(typeCompact);
  if (toMatch) {
    return { account: wallet, targetAccount: cleanTransferParty(toMatch[1]) || merchantParty || methodParty || '银行卡', category: '存款取款' };
  }
  if (/充值/.test(typeCompact)) {
    return { account: methodParty || merchantParty || '银行卡', targetAccount: wallet, category: '存款取款' };
  }
  if (/提现/.test(typeCompact)) {
    return { account: wallet, targetAccount: merchantParty || methodParty || '银行卡', category: '存款取款' };
  }
  if (/信用卡还款|还信用卡/.test(typeCompact + merchantParty)) {
    const cardBase = merchantParty.replace(/还款$/, '').trim();
    const cardName = !cardBase ? '信用卡' : /信用卡/.test(cardBase) ? cardBase : `${cardBase}信用卡`;
    return { account: methodParty || wallet, targetAccount: cardName, category: '信用卡还款' };
  }
  if (/理财通/.test(typeCompact) || merchantParty === '理财通') {
    if (/赎回|转出/.test(typeCompact)) {
      return { account: '理财通', targetAccount: methodParty || (merchantParty !== '理财通' ? merchantParty : '') || wallet, category: '其他转账' };
    }
    return { account: methodParty || wallet, targetAccount: '理财通', category: '其他转账' };
  }
  if (methodParty && merchantParty && methodParty !== merchantParty) return { account: methodParty, targetAccount: merchantParty, category: '' };
  if (merchantParty) return { account: wallet, targetAccount: merchantParty, category: '' };
  if (methodParty) return { account: methodParty, targetAccount: wallet, category: '' };
  return { account: wallet, targetAccount: wallet, category: '' };
}

const HEX = Array.from({ length: 256 }, (_, value) => value.toString(16).padStart(2, '0'));
const textEncoder = new TextEncoder();
const yieldToMain = () => new Promise(resolve => setTimeout(resolve, 0));

async function digestBytes(bytes) {
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  let out = '';
  for (let index = 0; index < hash.length; index += 1) out += HEX[hash[index]];
  return out;
}

const digest = text => digestBytes(textEncoder.encode(text));

/** Exact SHA-256 of the lowercase hex encoding of buffer, computed once per file without huge string arrays. */
async function digestBufferHex(buffer) {
  const bytes = new Uint8Array(buffer);
  const ascii = new Uint8Array(bytes.length * 2);
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index];
    const hi = byte >> 4;
    const lo = byte & 0xf;
    ascii[index * 2] = hi < 10 ? 48 + hi : 87 + hi;
    ascii[index * 2 + 1] = lo < 10 ? 48 + lo : 87 + lo;
  }
  return digestBytes(ascii);
}

/** Fast deterministic SHA-256 fingerprint across 1 MB head/mid/tail slices for >8 MB streaming files. */
async function digestLargeFile(file) {
  const size = file.size;
  const win = 1024 * 1024;
  const offsets = [0, Math.max(0, Math.floor(size / 2) - Math.floor(win / 2)), Math.max(0, size - win)];
  const parts = [`size:${size}`];
  for (const off of offsets) {
    const chunk = new Uint8Array(await file.slice(off, Math.min(size, off + win)).arrayBuffer());
    parts.push(await digestBytes(chunk));
  }
  return digest(parts.join('|'));
}

/**
 * Stream-decode and parse a large (>8 MB up to 200 MB) CSV/TSV/TXT file in 4 MB slices
 * so peak memory stays small and UTF-8 / GB18030 multi-byte boundaries never tear.
 */
async function parseLargeTextFileStream(file, onProgress = null) {
  const CHUNK_BYTES = 4 * 1024 * 1024;
  const headBuf = await file.slice(0, Math.min(file.size, 65536)).arrayBuffer();
  const utf8Sample = new TextDecoder('utf-8', { fatal: false }).decode(headBuf);
  const repl = countChar(utf8Sample, '\uFFFD');
  let encoding = 'utf-8';
  if (repl > Math.max(2, utf8Sample.length * 0.005)) {
    try {
      const gbSample = new TextDecoder('gb18030').decode(headBuf);
      if (countChar(gbSample, '\uFFFD') < repl) encoding = 'gb18030';
    } catch { /* fallback utf-8 */ }
  }
  const delimiter = detectDelimiter((encoding === 'gb18030' ? new TextDecoder('gb18030').decode(headBuf) : utf8Sample).replace(/^\uFEFF/, ''));
  const decoder = new TextDecoder(encoding, { fatal: false });

  const out = [];
  let row = [];
  let hasNonEmpty = false;
  let cell = '';
  let cellStarted = false;
  let quoted = false;
  let pendingQuote = false;
  let pendingCR = false;

  const finishCell = () => {
    if (!hasNonEmpty && cell.trim()) hasNonEmpty = true;
    row.push(cell);
    cell = '';
    cellStarted = false;
  };
  const finishRow = () => {
    finishCell();
    if (hasNonEmpty) out.push(row);
    row = [];
    hasNonEmpty = false;
  };

  for (let offset = 0; offset < file.size; offset += CHUNK_BYTES) {
    const isLast = offset + CHUNK_BYTES >= file.size;
    const buf = await file.slice(offset, Math.min(file.size, offset + CHUNK_BYTES)).arrayBuffer();
    let chunk = decoder.decode(buf, { stream: !isLast });
    if (offset === 0) chunk = chunk.replace(/^\uFEFF/, '');

    for (let i = 0; i < chunk.length; i += 1) {
      const ch = chunk[i];
      if (pendingCR) {
        pendingCR = false;
        if (ch === '\n') continue;
      }
      if (pendingQuote) {
        pendingQuote = false;
        if (ch === '"') {
          cell += '"';
          continue;
        }
        quoted = false;
      }
      if (ch === '"') {
        if (quoted) {
          pendingQuote = true;
        } else if (!cellStarted) {
          quoted = true;
          cellStarted = true;
        } else {
          cell += ch;
          cellStarted = true;
        }
      } else if (ch === delimiter && !quoted) {
        finishCell();
      } else if ((ch === '\n' || ch === '\r') && !quoted) {
        if (ch === '\r') pendingCR = true;
        finishRow();
      } else {
        cell += ch;
        cellStarted = true;
      }
    }
    if (onProgress) onProgress({ file: file.name, processed: Math.min(file.size, offset + CHUNK_BYTES), total: file.size });
    await yieldToMain();
  }
  if (pendingQuote) quoted = false;
  if (cellStarted || row.length) finishRow();
  return out;
}

const normalizePaymentMethod = value => String(value ?? '').trim();
const paymentMethodLabel = value => normalizePaymentMethod(value) || EMPTY_PAYMENT_METHOD;
const alipayPaymentMethodKey = (documentKey, currency, methodKey) => digest(JSON.stringify(['alipay-payment-method-v1', documentKey, normalizeHeader('收/付款方式'), normalizePaymentMethod(methodKey), currency]));

function tableStatementLine(documentKey, headers, row, source, accountKey) {
  const signature = JSON.stringify([headers, row.map(value => String(value ?? '').trim())]);
  return { documentKey, lineKey: '', signature, occurrence: 0, role: 'transaction', accountKey, format: 'table-v1', source };
}

/** Deterministic 128-bit (32-hex-char) 4-lane avalanche digest for >5,000-row bulk imports so 100k+ rows don't stall on 200k async WebCrypto IPC calls. */
function fastHash128Hex(str) {
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  let h3 = 0x9e3779b9 ^ str.length;
  let h4 = 0x85ebca6b ^ str.length;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
    h3 = Math.imul(h3 ^ ch, 2246822507);
    h4 = Math.imul(h4 ^ ch, 3266489909);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  h3 = Math.imul(h3 ^ (h3 >>> 16), 2246822507) ^ Math.imul(h4 ^ (h4 >>> 13), 3266489909);
  h4 = Math.imul(h4 ^ (h4 >>> 16), 2246822507) ^ Math.imul(h3 ^ (h3 >>> 13), 3266489909);
  return (
    (h1 >>> 0).toString(16).padStart(8, '0')
    + (h2 >>> 0).toString(16).padStart(8, '0')
    + (h3 >>> 0).toString(16).padStart(8, '0')
    + (h4 >>> 0).toString(16).padStart(8, '0')
  );
}

async function assignTableStatementLines(items) {
  const occurrences = new Map();
  const pending = [];
  for (const txn of items) {
    const line = txn.statementLine;
    if (!line) continue;
    const occurrence = (occurrences.get(line.signature) || 0) + 1;
    occurrences.set(line.signature, occurrence);
    line.occurrence = occurrence;
    pending.push({ txn, line, signature: line.signature, occurrence });
  }
  if (pending.length > 5000) {
    for (let i = 0; i < pending.length; i += 1) {
      const { txn, line, signature, occurrence } = pending[i];
      const lineKey = fastHash128Hex(`${line.documentKey}|${signature}|${occurrence}`);
      line.lineKey = `row:${lineKey}`;
      if (line.format === 'table-v1') delete line.signature;
      if (!txn.id.startsWith('credit-pdf:')) {
        txn.id = `table:${fastHash128Hex(`${line.documentKey}|${lineKey}`)}`;
        txn.generatedStatementId = true;
      }
      if (i > 0 && i % 4096 === 0) await yieldToMain();
    }
    return items;
  }
  const BATCH = 256;
  for (let start = 0; start < pending.length; start += BATCH) {
    const slice = pending.slice(start, start + BATCH);
    await Promise.all(slice.map(async ({ txn, line, signature, occurrence }) => {
      const lineKey = await digest(`${line.documentKey}|${signature}|${occurrence}`);
      line.lineKey = `row:${lineKey.slice(0, 32)}`;
      // Drop the raw row signature from table-v1 items after hashing so saved ledgers stay compact.
      if (line.format === 'table-v1') delete line.signature;
      if (!txn.id.startsWith('credit-pdf:')) {
        txn.id = `table:${await digest(`${line.documentKey}|${lineKey}`)}`;
        txn.generatedStatementId = true;
      }
    }));
    if (start + BATCH < pending.length && (start / BATCH) % 4 === 3) await yieldToMain();
  }
  return items;
}

// ---------------------------------------------------------------- column names

// Classic name lists, then English aliases (normalised: lower case, no spaces/brackets).
const NAMES = {
  date: ['交易时间', '交易创建时间', '付款时间', '交易日期', '记账日期', '日期', '入账日期', 'transactiondate', 'date'],
  clock: ['时间', 'time'],
  status: ['当前状态', '交易状态', '状态'],
  merchant: ['交易对方', '收款方', '对方户名', '对方名称', '商户名称', '商户', 'merchant', 'payee', '交易摘要', '摘要', '用途', '商品名称', '商品', '交易说明', '备注', '描述', 'description'],
  rawCategory: ['交易分类', '分类', '交易类型', '类型', 'category'],
  product: ['交易说明', '商品说明', '商品名称', '商品', '客户摘要', '交易摘要', '摘要', '用途'],
  remark: ['备注', '附言', '说明', '描述', 'note', 'notes', 'memo'],
  direction: ['收/支', '收支', '收支类型', '交易方向', '借贷标志', '方向', '交易类型', 'inorout', 'direction'],
  income: ['收入金额', '收入', '贷方金额', '存入金额'],
  expense: ['支出金额', '支出', '借方金额', '取出金额'],
  amount: ['金额元', '交易金额', '金额', '发生额', 'amount', 'transactionamount'],
  location: ['交易地点', '交易场所', '地点', '场所', '门店', '商户地址', 'address', 'location'],
  currency: ['币种', '货币', 'currency'],
  externalId: ['原始交易号', '交易单号', '交易订单号', '交易号', '订单号', '流水号', '凭证号', 'transactionid'],
  account: ['账户', '源账户', 'account'],
  targetAccount: ['目标账户', '转入账户'],
  tags: ['标签', 'tags'],
  templateCategory: ['分类', 'category'],
};
/** Which aliases were added on top of the classic lists (documentation + tests). */
export const EN_ALIASES = Object.freeze({ clock: 'time', merchant: 'description', rawCategory: 'category', remark: 'note, notes, memo', direction: 'in or out, direction', account: 'account', tags: 'tags' });

const NORMALIZED_NAMES = Object.fromEntries(Object.entries(NAMES).map(([key, list]) => [key, list.map(normalizeHeader)]));
const COL_SUBCAT = [normalizeHeader('二级分类')];
const COL_CAT = [normalizeHeader('分类')];
const COL_SOURCE = [normalizeHeader('来源')];
const COL_REVIEW = [normalizeHeader('是否需要人工确认')];
const COL_COUNTERPARTY = ['对方账号', '交易对方账号'].map(normalizeHeader);
const COL_QZ_ID = [normalizeHeader('清账ID')];
const COL_PARENT = [normalizeHeader('一级分类')];
const COL_TARGET_AMOUNT = [normalizeHeader('转入金额')];
const COL_TARGET_CURRENCY = [normalizeHeader('目标币种')];
const COL_PAYMENT_METHOD = ['支付方式', '收/付款方式'].map(normalizeHeader);

function prepareHeaderLookup(headers) {
  const byNormalized = new Map();
  for (let index = 0; index < headers.length; index += 1) {
    const normalized = normalizeHeader(headers[index]);
    if (!byNormalized.has(normalized)) byNormalized.set(normalized, index);
  }
  return { byNormalized, hasStatus: headers.includes('状态'), template: isTemplateHeaders(headers) };
}

function getFieldIndexed(row, byNormalized, normalizedNames) {
  for (let i = 0; i < normalizedNames.length; i += 1) {
    const index = byNormalized.get(normalizedNames[i]);
    if (index !== undefined && row[index] !== undefined) {
      const value = String(row[index] ?? '').trim();
      if (value) return value;
    }
  }
  return '';
}

const EXPLICIT_FLOW = { income: 'income', expense: 'expense', transfer: 'transfer', balance: 'balance', 收入: 'income', 支出: 'expense', 转账: 'transfer', 余额调整: 'balance' };
// English direction words map to the Chinese word the classifier understands.
const EN_DIRECTION = { in: '收入', moneyin: '收入', out: '支出', moneyout: '支出', transfer: '转账' };
const canonicalDirection = value => EN_DIRECTION[String(value || '').toLowerCase().replace(/\s/g, '')] || value;

/**
 * The Qingzhang CSV template: same columns in Chinese and English.
 * Only "date", "payee" and "amount" are required.
 */
export const TEMPLATE_COLUMNS = Object.freeze([
  { key: 'date', zh: '交易时间', en: 'Date', required: true },
  { key: 'payee', zh: '交易对方', en: 'Payee', required: true },
  { key: 'amount', zh: '金额', en: 'Amount', required: true },
  { key: 'currency', zh: '币种', en: 'Currency', required: false },
  { key: 'direction', zh: '收/支', en: 'In or out', required: false },
  { key: 'account', zh: '账户', en: 'Account', required: false },
  { key: 'category', zh: '分类', en: 'Category', required: false },
  { key: 'note', zh: '备注', en: 'Note', required: false },
  { key: 'tags', zh: '标签', en: 'Tags', required: false },
]);
const TEMPLATE_SETS = ['zh', 'en'].map(language => TEMPLATE_COLUMNS.filter(column => column.required || column.key === 'category').map(column => normalizeHeader(column[language])));
/** True when a header row is the Qingzhang template (either language). */
export const isTemplateHeaders = headers => TEMPLATE_SETS.some(set => set.every(name => headers.includes(name))) && !headers.includes('状态') && !headers.includes('二级分类');

/** Build the template CSV (UTF-8 with BOM). rows: arrays in TEMPLATE_COLUMNS order. */
export function templateCsv(language = 'zh', rows = []) {
  const cell = value => {
    let text = String(value ?? '');
    if (typeof value !== 'number' && /^[=+@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [TEMPLATE_COLUMNS.map(column => column[language === 'en' ? 'en' : 'zh']), ...rows];
  return `﻿${lines.map(line => line.map(cell).join(',')).join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------- pipeline with injected state

/**
 * deps:
 *   getLedger()      → the current books ({transactions, accounts, categories, rules, exactRules, statementLinks, importBatches})
 *   getClassifier()  → QingZhangClassifier instance (classify, fallback, threshold, mapLegacy?)
 *   getConfig()      → classifier-rules.json (for replace-restore with no categories)
 *   uid()            → new random id (classic: crypto.randomUUID)
 *   homeCurrency()   → used only for template rows without a currency
 *   categoryAliases  → { 'food and eating out': '餐饮', … } (lower-case English → stored label)
 *   loadXlsx()       → Promise<XLSX> (lazy; only when an .xlsx arrives)
 *   loadPdfjs()      → Promise<pdfjs> (lazy; only when a PDF arrives)
 *   L, runtime, bankPdf, importAccounts, creditCardImport, statementLinks → classic modules (default: globals)
 */
export function createPipeline(deps = {}) {
  const globals = globalThis;
  const L = () => deps.L || globals.QingZhangLedger;
  const runtime = () => deps.runtime || globals.QingZhangClassifierRuntime;
  const bankPdf = () => deps.bankPdf || globals.QingZhangBankPdf;
  const importAccounts = () => deps.importAccounts || globals.QingZhangImportAccounts;
  const creditCardImport = () => deps.creditCardImport || globals.QingZhangCreditCardImport;
  const statementLinks = () => deps.statementLinks || globals.QingZhangStatementLinks;
  const ledger = () => deps.getLedger();
  const classifier = () => deps.getClassifier();
  const uid = () => (deps.uid ? deps.uid() : globals.crypto.randomUUID());
  const homeCurrency = () => (deps.homeCurrency ? deps.homeCurrency() : 'CNY');
  const aliases = deps.categoryAliases || {};

  function prepareCategoryLookup(categories, mapLegacy) {
    const exact = new Map();
    const legacy = mapLegacy ? new Map() : null;
    for (const category of categories) {
      const exactKey = `${category.flow}|${category.label}`;
      if (!exact.has(exactKey)) exact.set(exactKey, category);
      if (legacy) {
        const legacyKey = `${category.flow}|${mapLegacy(category.label)}`;
        if (!legacy.has(legacyKey)) legacy.set(legacyKey, category);
      }
    }
    return { exact, legacy, mapLegacy };
  }

  const importedCategoryLabel = (label, flow, categoryLookup = null) => {
    if (categoryLookup) {
      return categoryLookup.exact.get(`${flow}|${label}`) || (categoryLookup.legacy ? categoryLookup.legacy.get(`${flow}|${categoryLookup.mapLegacy(label)}`) : undefined);
    }
    const categories = ledger().categories || [];
    const map = classifier().mapLegacy;
    return categories.find(c => c.label === label && c.flow === flow) || (map ? categories.find(c => map(c.label) === map(label) && c.flow === flow) : undefined);
  };
  const canAutoConfirm = prediction => runtime().automaticConfirmation(prediction, classifier().threshold);
  const templateCategory = value => aliases[String(value || '').trim().toLowerCase()] || value;

  const COMPACT_RAW_KEEP = new Set(['支付方式', '收/付款方式', '收付款方式', '商品', '商品名称', '商品说明', '交易分类', '交易类型', '银行余额', '清账id']);

  // Large exports still need original evidence for cross-source matching.
  // Skip these extra columns on independent wallet payments.
  const MATCH_RAW_KEEP = new Set([
    ...NORMALIZED_NAMES.date, ...NORMALIZED_NAMES.clock, ...NORMALIZED_NAMES.account,
    '交易对方', '收款方', '对方户名', '对方名称', '商户名称', '商户', 'merchant', 'payee',
    '商户订单号', '商户单号', '交易摘要', '摘要', '类型', '交易说明', '交易渠道', '渠道', '渠道名称',
    '备注', '附言', '付款方式', '收款方式', '银行名称', '开户行', '开户银行', '发卡行',
    '银行卡号', '卡号', '账号', '本方账号', '卡尾号',
  ]);

  function rowToTransaction(row, headers, source, ctx = null) {
    const rules = ctx?.rules || L();
    const books = ctx?.books || ledger();
    const clf = ctx?.classifier || classifier();
    const lookup = ctx?.lookup || prepareHeaderLookup(headers);
    const byNormalized = lookup.byNormalized;
    const field = names => getFieldIndexed(row, byNormalized, names);
    const rawTime = field(NORMALIZED_NAMES.date);
    let date = parseDate(rawTime);
    let normalizedDateTime = '';
    if (!date && rawTime) {
      normalizedDateTime = normalizeMappedDate(rawTime, { dateOrder: ctx?.dateOrder || 'auto', allowExcelSerial: Boolean(ctx?.allowExcelSerial) });
      date = normalizedDateTime.slice(0, 10);
    }
    if (!rules.validDate(date)) return null;
    const rawClock = field(NORMALIZED_NAMES.clock) || normalizedDateTime.slice(11) || rawTime;
    const parsedClock = /\b(?:AM|PM)\b|上午|下午|晚上|凌晨/i.test(rawClock) ? normalizeClockPart(rawClock) : '';
    const timeMatch = (parsedClock || rawClock).match(/(?:\s|T|^)(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    const time = `${date} ${timeMatch ? `${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}:${timeMatch[3] || '00'}` : '00:00:00'}`;
    const status = field(NORMALIZED_NAMES.status);
    if (/失败|关闭|撤销|取消|未支付|处理中|^(?:failed|cancelled|canceled|declined|voided|reversed)$/i.test(status)) return null;
    const rawCategory = field(NORMALIZED_NAMES.rawCategory);
    const rawMerchant = field(NORMALIZED_NAMES.merchant).replace(/\(\s*\)|（\s*）/g, '').trim();
    const product = field(NORMALIZED_NAMES.product);
    const remark = field(NORMALIZED_NAMES.remark);
    const fallbackMerchant = [product, remark, rawCategory].find(v => v && !/^\/+$/.test(v));
    const merchant = (!rawMerchant || /^\/+$/.test(rawMerchant)) ? (fallbackMerchant || '未命名交易') : rawMerchant;
    const description = [product, remark].filter((value, index, list) => value && list.indexOf(value) === index).join(' / ') || rawCategory;
    const direction = canonicalDirection(field(NORMALIZED_NAMES.direction));
    const neutral = isNeutralDirection(direction);
    const template = lookup.template;
    const importedCategory = field(COL_SUBCAT) || (lookup.hasStatus ? field(COL_CAT) : '') || (template ? templateCategory(field(NORMALIZED_NAMES.templateCategory)) : '');
    const numberLocale = ctx?.numberLocale || 'auto';
    let inferredSymbolCurrency = '';
    const parseCellAmount = rawText => {
      const classicVal = parseAmount(rawText);
      if (Number.isFinite(classicVal)) return classicVal;
      const cleaned = cleanMappedAmount(rawText, { numberLocale });
      if (cleaned.symbolCurrency && !inferredSymbolCurrency) inferredSymbolCurrency = cleaned.symbolCurrency;
      return cleaned.text ? Number(cleaned.text) : NaN;
    };
    const incomeValue = parseCellAmount(field(NORMALIZED_NAMES.income));
    const expenseValue = parseCellAmount(field(NORMALIZED_NAMES.expense));
    const rawValue = field(NORMALIZED_NAMES.amount);
    let amount = Number.isFinite(incomeValue) && incomeValue !== 0 ? Math.abs(incomeValue) : Number.isFinite(expenseValue) && expenseValue !== 0 ? -Math.abs(expenseValue) : parseCellAmount(rawValue);
    if (!Number.isFinite(amount)) return null;
    const explicit = EXPLICIT_FLOW[direction];
    let flow;
    if (explicit === 'expense' || explicit === 'transfer' || /支出|付款|消费|借|debit|^dr$|^db$|outflow/i.test(direction)) amount = -Math.abs(amount);
    else if (explicit === 'income' || /收入|收款|入账|贷|credit|^cr$|inflow/i.test(direction)) amount = Math.abs(amount);
    else if (amount > 0 && (source === '微信' || source === '支付宝')) amount = -amount;
    if (amount === 0 && explicit !== 'balance') return null;
    const raw = {};
    const actualSource = field(COL_SOURCE) || source;
    const compactRaw = Boolean(ctx?.compactRaw);
    const keepEvidence = compactRaw && (/银行$|^银行卡$/.test(actualSource) || ['微信', '支付宝'].includes(actualSource))
      && !/余额|零钱|花呗|分付|亲情卡/.test(field(COL_PAYMENT_METHOD));
    for (let index = 0; index < headers.length; index += 1) {
      const header = headers[index];
      if (!header) continue;
      if (compactRaw && !COMPACT_RAW_KEEP.has(header) && !(keepEvidence && MATCH_RAW_KEEP.has(header)) &&
          !(header === '金额' && headers.includes('银行余额'))) continue;
      const value = String(row[index] ?? '').trim();
      if (value) raw[header] = value;
    }
    const location = field(NORMALIZED_NAMES.location);
    const predicted = clf.classify({ merchant, description, rawCategory, type: rawCategory, product, remark, status, amount, direction, importedCategory, needsReview: field(COL_REVIEW), account: field(COL_COUNTERPARTY), raw, location, source: actualSource, date, time }, books.rules, books.exactRules || {});
    if (predicted.flow === 'transfer' && (!explicit || explicit === 'expense' || explicit === 'income')) flow = 'transfer';
    const hasHolding = Boolean(rules.holdingProduct({ raw }));
    const isNeutralTransfer = neutral && !explicit && predicted.reviewType !== 'refund' && !/退款|退货|收益发放|利息收入|结息|存款利息/.test(`${rawCategory} ${product} ${remark}`);
    flow = hasHolding || isNeutralTransfer ? 'transfer' : flow || explicit || predicted.flow;
    if (field(COL_QZ_ID).startsWith('cmb-debit-pdf:')) flow = amount > 0 ? 'income' : amount < 0 ? 'expense' : 'balance';
    if (flow === 'income') amount = Math.abs(amount); else if (flow === 'expense' || flow === 'transfer') amount = -Math.abs(amount);
    const givenCategory = importedCategory ? importedCategoryLabel(importedCategory, flow, ctx?.categoryLookup || null) : undefined;
    const usesImportedCategory = Boolean(givenCategory && !predicted.userRule && !predicted.needsReview && predicted.reviewType !== 'refund' && !['会员订阅', '聚会支出', '租金贷款'].includes(importedCategory));
    const explicitAccount = field(NORMALIZED_NAMES.account);
    const explicitTargetAccount = field(NORMALIZED_NAMES.targetAccount);
    const neutralAccounts = neutral && flow === 'transfer' && !hasHolding && !explicitTargetAccount && (actualSource === '微信' || actualSource === '支付宝')
      ? resolveNeutralTransfer({ source: actualSource, rawCategory, merchant: rawMerchant, paymentMethod: field(COL_PAYMENT_METHOD) })
      : null;
    const fallbackTransferCategory = flow === 'transfer' ? (neutralAccounts?.category || (clf.fallback(flow) === '其他支出' ? '其他转账' : clf.fallback(flow))) : clf.fallback(flow);
    const category = flow === 'balance' ? '余额调整' : predicted.userRule ? predicted.category : predicted.needsReview ? predicted.category : givenCategory?.label || (predicted.flow === flow ? (neutralAccounts?.category && predicted.category === '其他转账' ? neutralAccounts.category : predicted.category) : fallbackTransferCategory);
    const rawCurrencyField = field(NORMALIZED_NAMES.currency).toUpperCase();
    const currencyCode = ({ '人民币': 'CNY', '人民币元': 'CNY', '美元': 'USD' })[rawCurrencyField] || rawCurrencyField;
    const currency = currencyCode || inferredSymbolCurrency || (template ? (ctx?.homeCurrency ?? homeCurrency()) : 'CNY');
    if (!/^[A-Z]{3}$/.test(currency)) return null;
    const rawExternalId = field(NORMALIZED_NAMES.externalId);
    const externalId = /^(?:\/+|-+|无|0|none|null|n\/a)$/i.test(rawExternalId) ? '' : rawExternalId;
    const autoConfirm = ctx ? ctx.runtime.automaticConfirmation(predicted, clf.threshold) : canAutoConfirm(predicted);
    return rules.normalize({
      id: field(COL_QZ_ID) || uid(), date, time, merchant: merchant.slice(0, 100), amount: Math.round(amount * 100) / 100, flow, category,
      parent: field(COL_PARENT), currency, source: actualSource,
      account: explicitAccount || neutralAccounts?.account || actualSource,
      targetAccount: explicitTargetAccount || neutralAccounts?.targetAccount || '',
      targetAmount: parseCellAmount(field(COL_TARGET_AMOUNT)) || Math.abs(amount), targetCurrency: field(COL_TARGET_CURRENCY).toUpperCase() || currency,
      tags: field(NORMALIZED_NAMES.tags).split(/[,，]/).map(tag => tag.trim()).filter(Boolean),
      confidence: usesImportedCategory ? 0.99 : (neutralAccounts && predicted.confidence < 0.9 ? 0.95 : predicted.confidence),
      confirmed: status === '待确认' ? false : status === '已确认' && predicted.userRule ? true : (neutralAccounts && !predicted.needsReview ? true : autoConfirm),
      needsReview: predicted.needsReview, reviewType: predicted.reviewType, refundStatus: predicted.refundStatus, note: description,
      reason: usesImportedCategory ? '保留原有分类' : (neutralAccounts && predicted.flow !== 'transfer' ? `中性交易自动归为转账：${category}` : predicted.reason), externalId, raw, location,
    });
  }

  function deduplicate(items, existing, { reviewUncertain = false } = {}) {
    const rules = L();
    const byId = new Set(existing.flatMap(txn => [txn.id, txn.raw?.['清账ID']].filter(Boolean)));
    const byStatement = new Map();
    // A provider can reuse an ID for distinct rows. Keep the signed amount,
    // currency and refund state in the index, then compare time and merchant.
    const byExternal = new Map();
    const externalKey = txn => JSON.stringify([txn.source, txn.externalId, txn.currency || 'CNY',
      rules.cents(txn.amount), txn.flow, postingKind(txn)]);
    const bySignature = new Map();
    const normMerchant = txn => String(txn.merchant || '').toLowerCase().replace(/\s/g, '');
    const txnTime = txn => txn.time || `${txn.date} 00:00:00`;
    const sameTime = (a, b) => a === b || ((a.endsWith(':00') || b.endsWith(':00')) && a.slice(0, 16) === b.slice(0, 16));
    const signature = txn => `${txn.source}|${txn.account || ''}|${txn.currency || 'CNY'}|${txnTime(txn)}|${Number(txn.amount).toFixed(2)}|${normMerchant(txn)}|${txn.flow || ''}|${postingKind(txn)}`;
    const remember = (txn, fromExisting) => {
      byId.add(txn.id);
      if (txn.statementLine?.documentKey && txn.statementLine?.lineKey) byStatement.set(`${txn.statementLine.documentKey}|${txn.statementLine.lineKey}`, txn);
      if (txn.externalId) {
        const extKey = externalKey(txn);
        if (!byExternal.has(extKey)) byExternal.set(extKey, []);
        byExternal.get(extKey).push({ txn, fromExisting });
      }
      if (reviewUncertain) return;
      const key = signature(txn);
      if (!bySignature.has(key)) bySignature.set(key, []);
      bySignature.get(key).push(txn);
    };
    const matchesExternal = txn => {
      if (!txn.externalId) return false;
      const list = byExternal.get(externalKey(txn));
      if (!list) return false;
      const time = txnTime(txn);
      const merchant = normMerchant(txn);
      return list.some(({ txn: old, fromExisting }) => {
        if (fromExisting) return sameTime(txnTime(old), time);
        return txnTime(old) === time && normMerchant(old) === merchant;
      });
    };
    existing.forEach(txn => remember(txn, true));
    const unique = [];
    let duplicates = 0;
    for (const txn of items) {
      const seen = reviewUncertain ? [] : bySignature.get(signature(txn)) || [];
      if (byId.has(txn.id) || (txn.statementLine?.documentKey && txn.statementLine?.lineKey && byStatement.has(`${txn.statementLine.documentKey}|${txn.statementLine.lineKey}`)) || matchesExternal(txn) || seen.some(old => !old.externalId || !txn.externalId || old.externalId === txn.externalId)) { duplicates += 1; continue; }
      remember(txn, false);
      unique.push(txn);
    }
    return { unique, duplicates };
  }

  function alignImportedAccounts(items, plan) {
    const accountsById = new Map(plan.accounts.map(item => [item.id, item]));
    for (const txn of items) {
      const id = plan.accountIds[txn.accountId];
      if (id) {
        const account = accountsById.get(id);
        if (account) { txn.accountId = account.id; txn.account = account.name; }
      }
      const targetId = txn.targetAccountId ? plan.accountIds[txn.targetAccountId] : '';
      if (targetId) {
        const target = accountsById.get(targetId);
        if (target) { txn.targetAccountId = target.id; txn.targetAccount = target.name; }
      }
    }
  }

  function potentialDuplicates(incoming, existing) {
    const byTimeAndAmount = new Map();
    const key = txn => JSON.stringify([txn.time || `${txn.date} 00:00:00`, txn.currency, L().cents(txn.amount)]);
    for (const transaction of existing) {
      const k = key(transaction);
      if (!byTimeAndAmount.has(k)) byTimeAndAmount.set(k, []);
      byTimeAndAmount.get(k).push(transaction);
    }
    const matches = [];
    for (const txn of incoming) {
      const similar = (byTimeAndAmount.get(key(txn)) || []).filter(old => (txn.accountId && old.accountId ? txn.accountId === old.accountId : txn.account === old.account));
      if (similar.length) matches.push({ id: txn.id, transaction: txn, similar });
    }
    return matches;
  }

  function reconcileBankBalances(pdfItems, plan, unique, existing) {
    const rules = L();
    const latest = new Map();
    for (const txn of pdfItems) {
      const balance = Number(txn.raw?.['银行余额']);
      if (!Number.isFinite(balance) || !txn.accountId) continue;
      const accountId = plan.accountIds[txn.accountId] || txn.accountId;
      const key = `${accountId}|${txn.currency}`;
      const previous = latest.get(key);
      // CMB debit exports carry the day only. Their closing balance covers
      // all entries on that date, including timed wallet and manual records.
      const time = String(txn.id).startsWith('cmb-debit-pdf:') ? txn.date + ' 23:59:59' : txn.time;
      if (!previous || time > previous.time) latest.set(key, { accountId, currency: txn.currency, time, statementBalance: rules.cents(balance) / 100 });
    }
    return [...latest.values()].filter(entry => plan.accounts.some(a => a.id === entry.accountId)).map(entry => {
      const account = plan.accounts.find(item => item.id === entry.accountId);
      const transactions = [...existing, ...unique].filter(txn => (txn.time || `${txn.date} 00:00:00`) <= entry.time);
      const projectedBalance = rules.balances([account], transactions, entry.time.slice(0, 10))[0].balance;
      return { ...entry, accountName: account.name, projectedBalance, difference: (rules.cents(projectedBalance) - rules.cents(entry.statementBalance)) / 100 };
    });
  }

  /** Classic ensureAccounts on a copy: every account name used by an entry exists. */
  function ensureAccounts(pending) {
    const byId = new Map();
    const byNameCurrency = new Map();
    for (const account of pending.accounts) {
      if (!byId.has(account.id)) byId.set(account.id, account);
      const nameKey = `${account.name}\0${account.currency}`;
      if (!byNameCurrency.has(nameKey)) byNameCurrency.set(nameKey, account);
    }
    for (const txn of pending.transactions) {
      for (const [name, currency, target] of [[txn.account, txn.currency, false], [txn.targetAccount, txn.targetCurrency || txn.currency, true]]) {
        if (!name) continue;
        const wantedId = target ? txn.targetAccountId : txn.accountId;
        const nameKey = `${name}\0${currency}`;
        let account = (wantedId ? byId.get(wantedId) : undefined) || byNameCurrency.get(nameKey);
        if (!account) {
          account = { id: uid(), name, currency, kind: inferAccountKind(name, txn.source), openingBalance: 0, hidden: false };
          pending.accounts.push(account);
          byId.set(account.id, account);
          if (!byNameCurrency.has(nameKey)) byNameCurrency.set(nameKey, account);
        }
        if (target) txn.targetAccountId = account.id; else txn.accountId = account.id;
      }
    }
    L().syncAccountNames(pending.accounts, pending.transactions);
    return pending;
  }

  const validRepaymentBank = (account, currency) => account && !account.hidden && account.kind === '银行' && account.currency === currency;

  /**
   * Read statement files → the classic preview result
   * {items, duplicates, skipped, unreadable, candidates, bankItems, bankReconciliations, metadata, accountPlan, creditItems, creditBase, creditChoices}
   * plus files: [{ name, size, status: read|unreadable, kind, entries }].
   */
  async function readStatements(files, { columnMappings = {}, onProgress = null, autoTransform = true } = {}) {
    const rules = L();
    const rt = runtime();
    const books = ledger();
    const clf = classifier();
    const categoryLookup = prepareCategoryLookup(books.categories || [], clf.mapLegacy);
    const home = homeCurrency();
    const all = [];
    const pdfItems = [];
    const accounts = [];
    const categories = [];
    const checks = [];
    const statements = [];
    const creditDocuments = [];
    const methodGroups = new Map();

    const report = [];
    let skipped = 0;
    let unreadable = 0;
    for (const file of files) {
      const entry = { name: file.name, size: file.size, status: 'read', kind: '', entries: 0, skipped: 0 };
      report.push(entry);
      const isPdf = isCreditPdfFile(file) || (!/\.(csv|txt|tsv|xlsx|json)$/i.test(file.name) && await hasPdfSignature(file));
      const isTextTable = !isPdf && /\.(csv|txt|tsv)$/i.test(file.name);
      const maxAllowedBytes = isTextTable ? MAX_TEXT_FILE_BYTES : MAX_FILE_BYTES;
      if ((!/\.(csv|txt|tsv|xlsx)$/i.test(file.name) && !isPdf) || file.size > maxAllowedBytes) {
        unreadable += 1;
        Object.assign(entry, { status: 'unreadable', reason: file.size > maxAllowedBytes ? 'tooBig' : 'type' });
        continue;
      }
      const useStreamingText = isTextTable && file.size > STREAM_THRESHOLD_BYTES;
      const buffer = useStreamingText ? null : await file.arrayBuffer();
      let rows;
      if (isPdf) {
        const pdfjs = await deps.loadPdfjs();
        const parsed = await bankPdf().read(buffer, pdfjs);
        if (parsed.kind === 'credit-card') {
          if (!Array.isArray(parsed.entries) || !parsed.entries.length) throw new ImportError('noCreditEntries', { file: file.name }, `${file.name} 没有可导入的信用卡交易。`);
          accounts.push(...parsed.accounts);
          checks.push(...(parsed.checks || []));
          statements.push(parsed.statement);
          creditDocuments.push({ statement: parsed.statement, accounts: parsed.accounts, entries: parsed.entries });
          all.push(...parsed.entries.map(creditEntry => {
            const stagedEntry = { ...creditEntry, category: creditEntry.category || ({ purchase: '其他支出', refund: '退款', creditAdjustment: '其他支出', repayment: '信用卡还款', installmentPrincipal: '其他转账' }[creditEntry.role] || '其他支出'), source: creditEntry.source || parsed.provider, confidence: creditEntry.confidence ?? (creditEntry.role === 'creditAdjustment' ? 0.5 : 0.95), confirmed: creditEntry.role === 'refund' ? false : creditEntry.confirmed ?? creditEntry.role !== 'creditAdjustment', reason: creditEntry.reason || '信用卡账单原始分类', tags: creditEntry.tags || [] };
            if (['purchase', 'refund'].includes(creditEntry.role) && !creditEntry.confirmed) {
              const prediction = clf.classify({ ...creditEntry, merchant: creditEntry.merchant, description: creditEntry.raw?.description, direction: creditEntry.flow, importedCategory: creditEntry.category, raw: creditEntry.raw, source: parsed.provider, date: creditEntry.date, time: creditEntry.time }, books.rules, books.exactRules || {});
              const givenCategory = categoryLookup.exact.get(`${creditEntry.flow}|${prediction.category}`);
              if (givenCategory || prediction.userRule || prediction.reviewType === 'refund') {
                Object.assign(stagedEntry, { category: prediction.category, confidence: prediction.confidence, reason: prediction.reason || stagedEntry.reason, confirmed: canAutoConfirm(prediction), needsReview: prediction.needsReview, reviewType: prediction.reviewType, refundStatus: prediction.refundStatus });
              }
            }
            return stagedEntry;
          }));
          Object.assign(entry, { kind: 'creditPdf', entries: parsed.entries.length });
          continue;
        }
        const pdfLookup = prepareHeaderLookup(parsed.headers);
        const pdfRowCtx = { rules, runtime: rt, books, classifier: clf, categoryLookup, homeCurrency: home, lookup: pdfLookup };
        for (const row of parsed.rows) {
          const txn = rowToTransaction(row, parsed.headers, parsed.provider, pdfRowCtx);
          if (!txn) throw new ImportError('badPdfRow', { file: file.name }, `${file.name} 有无法转换的交易行，尚未导入`);
          if (txn.id.startsWith('cmb-debit-pdf:')) bankPdf().verifyPosting(row, txn);
          txn.accountId = parsed.accounts.find(account => account.name === txn.account && account.currency === txn.currency)?.id || '';
          all.push(txn);
          pdfItems.push(txn);
        }
        accounts.push(...parsed.accounts);
        Object.assign(entry, { kind: 'bankPdf', entries: parsed.rows.length });
        continue;
      }
      if (/\.xlsx$/i.test(file.name)) {
        const XLSX = await deps.loadXlsx();
        try {
          const book = XLSX.read(buffer, { type: 'array', cellDates: false });
          rows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, raw: false, defval: '' }).map(row => row.map(value => String(value ?? '')));
        } catch {
          unreadable += 1;
          Object.assign(entry, { status: 'unreadable', reason: 'sheet' });
          continue;
        }
      } else if (useStreamingText) {
        rows = await parseLargeTextFileStream(file, onProgress);
      } else {
        const content = decodeFile(buffer);
        rows = parseCSV(content, detectDelimiter(content));
      }
      const customMapping = columnMappings?.[file.name] || null;
      let headers;
      let dataRows;
      let source;
      let rawHeaderRow = [];
      let isMapped = false;
      let isAutoMapped = false;
      let attachedTable = null;
      let declaredCount = null;
      let footerRows = 0;
      let dateOrder = 'auto';
      let numberLocale = 'auto';
      if (customMapping) {
        attachedTable = inspectRawTable(rows);
        const mapped = buildMappedTable(rows, customMapping, { homeCurrency: home });
        headers = mapped.headers.map(normalizeHeader);
        dataRows = mapped.dataRows;
        source = customMapping.source || inferSource(file.name, attachedTable?.headers || []);
        isMapped = true;
        declaredCount = attachedTable?.declaredCount ?? null;
        footerRows = mapped.footerRows || 0;
      } else {
        const headerIndex = rows.findIndex(row => {
          const normalized = row.map(normalizeHeader);
          return normalized.some(value => ['交易时间', '交易创建时间', '交易日期', '记账日期', '日期', 'transactiondate', 'date'].includes(value)) && normalized.some(value => value.includes('金额') || value === 'amount');
        });
        if (headerIndex < 0) {
          const unmappedTable = inspectRawTable(rows);
          if (autoTransform !== false && unmappedTable?.autoReady) {
            const mapped = buildMappedTable(rows, unmappedTable.guess, { homeCurrency: home });
            headers = mapped.headers.map(normalizeHeader);
            dataRows = mapped.dataRows;
            source = inferSource(file.name, unmappedTable.headers);
            isMapped = true;
            isAutoMapped = true;
            attachedTable = unmappedTable;
            declaredCount = unmappedTable.declaredCount ?? null;
            footerRows = mapped.footerRows || 0;
          } else {
            unreadable += 1;
            Object.assign(entry, { status: 'unreadable', reason: 'columns', ...(unmappedTable ? { unmappedTable } : {}) });
            continue;
          }
        } else {
          rawHeaderRow = rows[headerIndex];
          headers = rawHeaderRow.map(normalizeHeader);
          declaredCount = extractDeclaredRecordCount(rows, headerIndex);
          const lookupPreview = prepareHeaderLookup(headers);
          const dateColIdx = NORMALIZED_NAMES.date.map(n => lookupPreview.byNormalized.get(n)).find(idx => idx !== undefined) ?? -1;
          dateOrder = detectColumnDateOrder(rows, dateColIdx, headerIndex + 1);
          const amtCols = [...NORMALIZED_NAMES.amount, ...NORMALIZED_NAMES.income, ...NORMALIZED_NAMES.expense]
            .map(n => lookupPreview.byNormalized.get(n))
            .filter(idx => idx !== undefined);
          numberLocale = detectColumnNumberLocale(rows, amtCols, headerIndex + 1);
          const rawSlice = rows.slice(headerIndex + 1);
          dataRows = [];
          for (let rIdx = 0; rIdx < rawSlice.length; rIdx += 1) {
            const r = rawSlice[rIdx];
            if (isSummaryOrFooterRow(r, dateColIdx, dateOrder)) {
              footerRows += 1;
              continue;
            }
            dataRows.push(r);
          }
          // The Qingzhang template holds entries typed by hand (source 手动); other files keep the classic inference.
          source = isTemplateHeaders(headers) ? '手动' : inferSource(file.name, headers);
        }
      }
      const documentKey = useStreamingText ? await digestLargeFile(file) : await digestBufferHex(buffer);
      const lookup = prepareHeaderLookup(headers);
      const rowCtx = {
        rules,
        runtime: rt,
        books,
        classifier: clf,
        categoryLookup,
        homeCurrency: home,
        lookup,
        dateOrder,
        numberLocale,
        compactRaw: dataRows.length > 5000,
      };
      const methodColumn = normalizeHeader('收/付款方式');
      const methodColIndex = headers.indexOf(methodColumn);
      const methodFileEnabled = !isMapped && source === '支付宝' && methodColIndex >= 0 && !(rawHeaderRow.some(header => /微信|wechat/i.test(String(header))) && !/支付宝|alipay/i.test(file.name + rawHeaderRow.join(' ')));
      const fileMethodKeys = new Map();
      const tableRows = [];
      let fileSkipped = 0;
      if (onProgress && dataRows.length >= 500) onProgress({ file: file.name, processed: 0, total: dataRows.length });
      for (let rowIndex = 0; rowIndex < dataRows.length; rowIndex += 1) {
        const row = dataRows[rowIndex];
        const txn = rowToTransaction(row, headers, source, rowCtx);
        if (!txn) { skipped += 1; fileSkipped += 1; } else {
          const methodEnabled = methodFileEnabled && txn.source === '支付宝';
          const methodKey = methodEnabled ? normalizePaymentMethod(row[methodColIndex]) : '';
          txn.statementLine = tableStatementLine(documentKey, headers, row, source, methodEnabled ? `alipay-method:${methodKey}` : txn.account || source);
          if (methodEnabled) {
            const methodCacheKey = `${txn.currency}\0${methodKey}`;
            let groupKey = fileMethodKeys.get(methodCacheKey);
            if (!groupKey) {
              groupKey = await alipayPaymentMethodKey(documentKey, txn.currency, methodKey);
              fileMethodKeys.set(methodCacheKey, groupKey);
            }
            const accountId = `alipay-method:${groupKey}`;
            txn.paymentMethodGroupKey = groupKey;
            txn.accountId = accountId;
            txn.account = paymentMethodLabel(methodKey);
            if (!methodGroups.has(groupKey)) {
              methodGroups.set(groupKey, { key: groupKey, incomingId: accountId, methodKey, label: paymentMethodLabel(methodKey), currency: txn.currency, itemIds: [] });
            }
          }
          if (/还款|信用卡|自动还款|智能还款/.test(txn.merchant)) txn.statementLine.role = 'bankRepayment';
          all.push(txn);
          tableRows.push(txn);
        }
        if ((rowIndex + 1) % 2000 === 0) {
          if (onProgress) onProgress({ file: file.name, processed: rowIndex + 1, total: dataRows.length });
          await yieldToMain();
        }
      }
      if (onProgress && dataRows.length >= 500) onProgress({ file: file.name, processed: dataRows.length, total: dataRows.length });
      await assignTableStatementLines(tableRows);
      for (const txn of tableRows) if (txn.paymentMethodGroupKey) methodGroups.get(txn.paymentMethodGroupKey).itemIds.push(txn.id);
      Object.assign(entry, {
        kind: isAutoMapped ? 'autoMapped' : isMapped ? 'mapped' : lookup.template ? 'template' : { 微信: 'wechat', 支付宝: 'alipay', 银行: 'bank', 待指定: 'unknown', 手动: 'template' }[source],
        entries: tableRows.length,
        skipped: fileSkipped,
        actualDataRows: dataRows.length,
        footerRows,
        ...(declaredCount !== null ? { declaredCount } : {}),
        ...(isAutoMapped ? { autoMapped: true } : {}),
        ...(attachedTable ? { unmappedTable: attachedTable } : {}),
      });
    }
    const knownAccountIds = new Set(accounts.map(account => account.id));
    const genericAccounts = new Map();
    for (const txn of all) {
      if (txn.role) continue;
      for (const [name, currency, currentId] of [[txn.account, txn.currency || 'CNY', txn.accountId], [txn.targetAccount, txn.targetCurrency || txn.currency || 'CNY', txn.targetAccountId]]) {
        if (!name || knownAccountIds.has(currentId)) continue;
        const key = JSON.stringify([name, currency]);
        if (genericAccounts.has(key)) continue;
        genericAccounts.set(key, { id: uid(), name, currency, kind: inferAccountKind(name, txn.source), openingBalance: 0, hidden: false });
      }
    }
    for (const group of methodGroups.values()) accounts.push({ id: group.incomingId, name: `支付宝 · ${group.label}`, currency: group.currency, kind: '支付宝', openingBalance: 0, hidden: false, requireManualChoice: true, paymentMethodGroup: group.key });
    accounts.push(...genericAccounts.values());
    const accountsByNameCurrency = new Map();
    for (const account of accounts) {
      const nameKey = `${account.name}\0${account.currency}`;
      if (!accountsByNameCurrency.has(nameKey)) accountsByNameCurrency.set(nameKey, account.id);
    }
    for (const txn of all) {
      if (!txn.accountId) txn.accountId = accountsByNameCurrency.get(`${txn.account}\0${txn.currency}`) || '';
      if (txn.targetAccount && !txn.targetAccountId) txn.targetAccountId = accountsByNameCurrency.get(`${txn.targetAccount}\0${txn.targetCurrency || txn.currency}`) || '';
    }
    const existingAccounts = books.accounts || [];
    const existingTransactions = books.transactions || [];
    const basePlan = importAccounts().planAccounts(accounts, existingAccounts, existingTransactions);
    const creditChoices = new Map();
    const creditAccounts = accounts.filter(account => account.kind === '信用卡' && account.statementKey);
    const creditEntries = all.filter(txn => txn.role);
    for (const account of creditAccounts) {
      const exact = existingAccounts.filter(item => !item.hidden && item.kind === '信用卡' && item.currency === account.currency && item.name === account.name);
      const tail = Array.isArray(account.cardLast4s) && account.cardLast4s.length === 1 ? existingAccounts.filter(item => !item.hidden && item.kind === '信用卡' && item.currency === account.currency && item.cardNumber && String(item.cardNumber).replace(/[\s-]/g, '').slice(-4) === account.cardLast4s[0]) : [];
      if (exact.length === 1) creditChoices.set(account.id, exact[0].id);
      else if (tail.length === 1) creditChoices.set(account.id, tail[0].id);
    }
    const repaymentSources = {};
    for (const account of creditAccounts) {
      const cardId = creditChoices.get(account.id);
      const policy = existingAccounts.find(card => card.id === cardId)?.repaymentPolicy;
      if (policy?.mode !== 'record') continue;
      for (const creditEntry of creditEntries.filter(item => item.role === 'repayment' && item.accountId === account.id)) {
        const bank = existingAccounts.find(item => item.id === policy.accountId);
        if (validRepaymentBank(bank, creditEntry.currency)) repaymentSources[creditEntry.id] = bank.id;
      }
    }
    const resolvedCredit = creditEntries.length ? creditCardImport().buildPlan({ entries: creditEntries, accounts: creditAccounts, existingAccounts, existingTransactions, choices: Object.fromEntries(creditChoices), newAccountIds: creditAccounts.filter(account => !creditChoices.has(account.id)).map(account => account.id), repaymentSources, repaymentLinks: {}, statementLinks: books.statementLinks || [], importBatches: books.importBatches || [], allowUnresolved: true }) : null;
    const originalCreditEntries = clone(creditEntries);
    const accountIds = { ...basePlan.accountIds, ...(resolvedCredit?.accountIds || {}) };
    const baseAccountsById = new Map(basePlan.accounts.map(item => [item.id, item]));
    const creditAccountsById = new Map((resolvedCredit?.accounts || []).map(item => [item.id, item]));
    for (const txn of all) {
      if (txn.role) {
        const id = resolvedCredit?.accountIds?.[txn.accountId];
        if (id) { const account = creditAccountsById.get(id); txn.accountId = id; txn.account = account.name; }
      } else {
        const id = accountIds[txn.accountId];
        const account = baseAccountsById.get(id);
        if (account) { txn.accountId = id; txn.account = account.name; }
        if (txn.targetAccountId) {
          const targetId = accountIds[txn.targetAccountId];
          const target = baseAccountsById.get(targetId);
          if (target) { txn.targetAccountId = targetId; txn.targetAccount = target.name; }
        }
      }
    }
    const live = new Set(existingTransactions.map(row => row.id));
    const linked = (books.statementLinks || []).filter(link => link.crossSource && live.has(link.transactionId));
    const linkedRows = new Set(linked.map(link => link.crossSource.rowId));
    const linkedOrders = new Set(linked.map(link => link.crossSource.orderKey).filter(Boolean));
    const fresh = all.filter(row => !linkedRows.has(row.id) && !(row.externalId && linkedOrders.has(orderKey(row))));
    const { unique, duplicates: repeated } = deduplicate(fresh, existingTransactions, { reviewUncertain: true });
    const duplicates = repeated + all.length - fresh.length;
    const importedIds = new Set(unique.map(txn => txn.id));
    for (const group of methodGroups.values()) group.itemIds = group.itemIds.filter(id => importedIds.has(id));
    const candidates = potentialDuplicates(unique, existingTransactions);
    const bankReconciliations = reconcileBankBalances(pdfItems, basePlan, unique, existingTransactions);
    return { items: unique, duplicates, skipped, unreadable, candidates, bankItems: pdfItems, bankReconciliations, metadata: { accounts, categories, checks, statements, creditDocuments, paymentMethodGroups: [...methodGroups.values()] }, accountPlan: basePlan, creditItems: originalCreditEntries, creditBase: resolvedCredit, creditChoices: Object.fromEntries(creditChoices), files: report };
  }

  /**
   * Classic mergeBackup on a copy of the books. replace=true swaps in the backup
   * (keeping this app's qz settings when the backup has none); merge keeps every
   * local entry, adds the backup's new ones and lets local rules win.
   * → { state, added, duplicates }
   */
  function mergeBackup(books, data, replace) {
    const rules = L();
    if (replace) {
      const config = deps.getConfig ? deps.getConfig() : null;
      const state = {
        format: 'qingzhang-backup', version: 2,
        transactions: data.transactions,
        categories: data.categories?.length ? data.categories : clone(config?.categories || []),
        accounts: data.accounts,
        rules: data.rules && typeof data.rules === 'object' ? data.rules : {},
        exactRules: data.exactRules && typeof data.exactRules === 'object' ? data.exactRules : {},
        fallbackByFlow: data.fallbackByFlow || {},
        tags: Array.isArray(data.tags) ? data.tags : [],
        templates: Array.isArray(data.templates) ? data.templates : [],
        queries: Array.isArray(data.queries) ? data.queries : [],
        importBatches: Array.isArray(data.importBatches) ? data.importBatches : [],
        statementLinks: Array.isArray(data.statementLinks) ? data.statementLinks : [],
        qz: data.qz && typeof data.qz === 'object' && Object.keys(data.qz).some(key => !['subscriptions','reconciliation'].includes(key))
          ? data.qz : { ...books.qz, reconciliation:data.qz?.reconciliation || {history:[]}, subscriptions:data.qz?.subscriptions || {items:[]} },
      };
      return { state, added: data.transactions.length, duplicates: 0 };
    }
    const state = clone(books);
    for (const key of ['transactions', 'accounts', 'categories', 'tags', 'templates', 'queries', 'importBatches', 'statementLinks']) if (!Array.isArray(state[key])) state[key] = [];
    const incoming = clone(data.transactions);
    const accountMap = new Map();
    for (const account of data.accounts || []) {
      const found = state.accounts.find(item => item.id === account.id) || state.accounts.find(item => item.name === account.name && item.currency === account.currency);
      if (found) accountMap.set(account.id, found); else { state.accounts.push(account); accountMap.set(account.id, account); }
    }
    for (const txn of incoming) {
      const account = accountMap.get(txn.accountId);
      const target = accountMap.get(txn.targetAccountId);
      if (account) { txn.accountId = account.id; txn.account = account.name; }
      if (txn.bankStatementAccountId) txn.bankStatementAccountId = accountMap.get(txn.bankStatementAccountId)?.id || txn.bankStatementAccountId;
      if (target) { txn.targetAccountId = target.id; txn.targetAccount = target.name; }
    }
    const { unique, duplicates } = deduplicate(incoming, state.transactions);
    const transactionMap = new Map(state.transactions.map(txn => [txn.id, txn]));
    const uniqueIds = new Set(unique.map(item => item.id));
    for (const txn of incoming) if (uniqueIds.has(txn.id)) transactionMap.set(txn.id, txn);
    state.transactions.push(...unique);
    for (const category of data.categories || []) { if (!state.categories.some(item => rules.keyOf(item) === rules.keyOf(category))) state.categories.push(category); }
    state.tags = [...new Set([...state.tags, ...(data.tags || []), ...incoming.flatMap(txn => txn.tags)])];
    state.rules = { ...(data.rules || {}), ...state.rules };
    state.exactRules = { ...(data.exactRules || {}), ...(state.exactRules || {}) };
    state.fallbackByFlow = { ...(data.fallbackByFlow || {}), ...state.fallbackByFlow };
    for (const key of ['templates', 'queries']) for (const item of data[key] || []) {
      if (!item || state[key].some(old => old?.id === item.id)) continue;
      const copy = clone(item);
      if (key === 'templates' && copy.entry) {
        const account = accountMap.get(copy.entry.accountId);
        const target = accountMap.get(copy.entry.targetAccountId);
        if (account) Object.assign(copy.entry, { accountId:account.id, account:account.name });
        if (target) Object.assign(copy.entry, { targetAccountId:target.id, targetAccount:target.name });
      }
      state[key].push(copy);
    }
    // Decisions and audit entries belong to the books, even in a data-only backup.
    for (const [section,key] of [['reconciliation','history'],['subscriptions','items']]) {
      const rows = data.qz?.[section]?.[key];
      if (!Array.isArray(rows) || !rows.length) continue;
      state.qz ||= {};
      state.qz[section] ||= {};
      const saved = (state.qz[section][key] ||= []);
      const known = new Set(saved.map(r=>r.id));
      for (const item of rows) {
        if (!item?.id || known.has(item.id)) continue;
        if (section==='subscriptions' && saved.some(r=>r.anchorId === item.anchorId)) continue;
        saved.push({ ...item, accountId:accountMap.get(item.accountId)?.id || item.accountId });
        known.add(item.id);
      }
      if (section==='reconciliation') saved.sort((a,b)=>String(a.at).localeCompare(String(b.at)));
    }
    const acceptedLinks = [];
    const linkedIdentities = new Set(state.statementLinks.map(old => `${old.documentKey}|${old.lineKey}`));
    for (const original of data.statementLinks || []) {
      const linked = transactionMap.get(original.transactionId);
      if (!linked) continue;
      const link = { ...original, transactionId: linked.id, snapshot: { ...original.snapshot, accountId: linked.accountId, targetAccountId: linked.targetAccountId }, fingerprint: statementLinks().fingerprint(linked) };
      const bank = accountMap.get(link.crossSource?.bankAccountId);
      if (bank) link.crossSource = { ...link.crossSource, bankAccountId: bank.id };
      const identity = `${link.documentKey}|${link.lineKey}`;
      if (linkedIdentities.has(identity)) continue;
      if (!statementLinks().validateLink(link, state).valid) continue;
      acceptedLinks.push(link);
      linkedIdentities.add(identity);
    }
    state.statementLinks.push(...acceptedLinks);
    for (const batch of data.importBatches || []) {
      if (state.importBatches.some(old => old.id === batch.id)) continue;
      const copy = clone(batch);
      copy.transactionIds = (copy.transactionIds || []).filter(id => transactionMap.has(id));
      copy.createdAccounts = (copy.createdAccounts || []).map(account => accountMap.get(account.id)).filter(Boolean);
      copy.openingChanges = (copy.openingChanges || []).filter(change => accountMap.has(change.id)).map(change => ({ ...change, id: accountMap.get(change.id).id }));
      const retainedLinks = new Map((copy.statementLinks || []).filter(link => acceptedLinks.some(other => other.id === link.id)).map(link => [link.id, link]));
      copy.statementLinks = (copy.statementLinks || []).filter(link => retainedLinks.has(link.id));
      state.importBatches.push(copy);
    }
    return { state, added: unique.length, duplicates };
  }

  return { rowToTransaction, deduplicate, alignImportedAccounts, potentialDuplicates, reconcileBankBalances, ensureAccounts, readStatements, mergeBackup, accountKindForSource, uid };
}

/** Race a promise against the 120 s import timeout. */
export function withImportTimeout(work, ms = IMPORT_TIMEOUT_MS) {
  let timer;
  return Promise.race([work, new Promise((_, reject) => { timer = setTimeout(() => reject(new ImportError('timeout')), ms); })]).finally(() => clearTimeout(timer));
}
