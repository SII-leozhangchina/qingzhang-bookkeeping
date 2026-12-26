// Helpers shared by the import pages: plain-language errors, labels for stored
// Chinese values, the back link, and the classic "undo this import" flow.
import { t, register, lang, intlLocale } from '../../../shared/i18n.js';
import { html, icon, confirmDialog, toast } from '../../ui.js';
import { commitErrorMessage } from '../../store.js';
import { ApiError } from '../../api.js';
import { ImportError, EMPTY_PAYMENT_METHOD } from '../../lib/import-pipeline.js';
import { previewUndo, undoBatch } from '../../lib/import-draft.js';
import strings from './shared.i18n.js';

register(strings);

// Classic modules answer in Chinese. Known messages get a plain sentence in both languages.
const CLASSIC_MESSAGES = [
  ['JSON 备份请单独导入', 'importShared.err.backupAlone'],
  ['文件超过15MB', 'importShared.err.tooBig'],
  ['请选择清账 JSON 备份文件。', 'importShared.err.notBackup'],
  ['备份包含无效交易，尚未导入。', 'importShared.err.backupInvalid'],
  ['备份包含重复的交易 ID。', 'importShared.err.backupDuplicateIds'],
  ['备份账户数据不完整。', 'importShared.err.backupAccounts'],
  ['请选择账单来源', 'importShared.err.pickSource'],
  ['请先核对信用卡账户、还款来源和归属冲突，再确认导入。', 'importShared.err.creditOpen'],
  ['请逐笔选择要复用的具体还款转账，或明确新增一笔。', 'importShared.err.repaymentLinkOpen'],
  ['没有需要导入的交易或账户变更。', 'importShared.err.nothingNew'],
  ['请先逐条核对所有疑似重复交易，再确认导入。', 'importShared.err.duplicatesOpen'],
  ['这批导入不存在或已经撤回。', 'importShared.err.batchGone'],
  ['请选择同币种、未归档的账户。', 'importShared.err.sameCurrencyAccount'],
  ['请选择同币种、未归档的信用卡账户。', 'importShared.err.sameCurrencyCard'],
  ['请选择同币种、未归档的付款银行账户。', 'importShared.err.sameCurrencyBank'],
  ['支付宝收/付款方式的归属账户已失效或币种不匹配，请重新选择。', 'importShared.err.methodAccountGone'],
  ['请先确认理财划转的归属账户。', 'importShared.err.holdingAccount'],
  [/^信用卡「.*」的默认付款账户已失效/, 'importShared.err.repaymentBankGone'],
  [/^请选择「.*」的.*合并统计还是单独记账。$/, 'importShared.err.holdingOpen'],
];
const CODES = ['noFiles', 'readerMissing', 'noCreditEntries', 'badPdfRow', 'timeout', 'editMissing', 'editAmountDate', 'editLocked', 'editCategory', 'editCard', 'nothingToSave'];

/** Any import failure → one plain sentence in the reader's language. */
export function errorText(error) {
  if (!error) return '';
  if (error instanceof ApiError) return commitErrorMessage(error);
  if (error instanceof ImportError && CODES.includes(error.code)) return t(`importShared.err.${error.code}`, error.params);
  if (error instanceof SyntaxError) return t('importShared.err.notBackup');
  const message = String(error.message || '');
  if (/另一项保存/.test(message)) return t('error.busy');
  if (/已在其他操作中更新/.test(message)) return t('error.conflict');
  if (lang() === 'en' && /余额与上一笔不连续/.test(message)) return t('importShared.err.cmbBalance');
  if (lang() === 'en' && /招商银行交易流水|导入金额或收支方向与银行流水/.test(message)) return t('importShared.err.cmbFormat');
  for (const [match, key] of CLASSIC_MESSAGES) {
    if (typeof match === 'string' ? message === match : match.test(message)) return t(key);
  }
  if (!message) return t('error.generic');
  return lang() === 'zh' ? message : t('importShared.err.other', { detail: message });
}

/** Stored source value (微信, 支付宝, 银行, 待指定, 手动, a bank name …) → label. */
export function sourceName(source) {
  const keys = { 微信: 'importShared.source.wechat', 支付宝: 'importShared.source.alipay', 银行: 'importShared.source.bank', 待指定: 'importShared.source.unknown', 手动: 'importShared.source.manual' };
  return keys[source] ? t(keys[source]) : (source || t('importShared.source.unknown'));
}

/** Alipay payment-method label as stored (empty cell → a fixed Chinese label). */
export const methodLabel = label => (label === EMPTY_PAYMENT_METHOD ? t('importShared.methodEmpty') : label);
/** Account names created from Alipay methods are stored as "支付宝 · 花呗". */
export const accountName = name => String(name || '').replace(/^支付宝 · /, `${t('importShared.source.alipay')} · `).replace(EMPTY_PAYMENT_METHOD, t('importShared.methodEmpty'));

export const FILE_KIND_KEYS = { wechat: 'importShared.kind.wechat', alipay: 'importShared.kind.alipay', bank: 'importShared.kind.bank', template: 'importShared.kind.template', mapped: 'importShared.kind.mapped', autoMapped: 'importShared.kind.autoMapped', creditPdf: 'importShared.kind.creditPdf', bankPdf: 'importShared.kind.bankPdf', backup: 'importShared.kind.backup', unknown: 'importShared.kind.unknown' };
export const fileIcon = name => (/\.pdf$/i.test(name) ? 'file-text' : /\.json$/i.test(name) ? 'database' : 'file-spreadsheet');

export function fileSize(bytes) {
  const value = Number(bytes) || 0;
  const mb = value >= 1024 * 1024;
  return new Intl.NumberFormat(intlLocale(), { style: 'unit', unit: mb ? 'megabyte' : 'kilobyte', maximumFractionDigits: mb ? 1 : 0 }).format(mb ? value / 1024 / 1024 : Math.max(1, Math.round(value / 1024)));
}

/** "← Back to …" link as in the design (hz-back). */
export const backLink = (href, label) => html`<a class="hz-back" href="${href}">${icon('arrow-left')}${label}</a>`;

/** A batch label is the joined file names ("账单导入" when none). */
export const batchLabel = batch => (batch.label && batch.label !== '账单导入' ? batch.label : t('importShared.batchUnnamed'));

/**
 * Ask, then undo one import batch the classic way (QingZhangImportBatches.undo):
 * removes the batch's entries still in the books, unused accounts it created,
 * and restores opening balances. Resolves true when undone.
 */
export async function undoFlow(batchId) {
  let preview;
  try { preview = previewUndo(batchId); } catch (error) { toast(errorText(error), { kind: 'warn' }); return false; }
  const parts = [t('importShared.undo.entries', { count: preview.removedTransactions })];
  if (preview.removedAccounts) parts.push(t('importShared.undo.accounts', { count: preview.removedAccounts }));
  if (preview.revertedOpenings) parts.push(t('importShared.undo.openings', { count: preview.revertedOpenings }));
  const confirmed = await confirmDialog({
    title: t('importShared.undo.title'),
    body: `${parts.join(' ')} ${t('importShared.undo.keep')}`,
    confirmLabel: t('importShared.undo.confirm'),
    danger: true,
  });
  if (!confirmed) return false;
  const result = await undoBatch(batchId);
  if (!result.ok) { toast(errorText(result.error), { kind: 'warn' }); return false; }
  toast(t('importShared.undo.done', { count: result.result.removedTransactions }));
  return true;
}
