// Pure personal-ledger exports. No auth state, remote cache or localStorage input.
export function ledgerBackup(ledger, { includePreferences = true } = {}) {
  const copy = JSON.parse(JSON.stringify(ledger || {}));
  copy.format = 'qingzhang-backup';
  copy.version = 2;
  if (!includePreferences) {
    const records = {};
    if (copy.qz?.reconciliation?.history?.length) records.reconciliation = copy.qz.reconciliation;
    if (copy.qz?.subscriptions?.items?.length) records.subscriptions = copy.qz.subscriptions;
    if (Object.keys(records).length) copy.qz = records;
    else delete copy.qz;
  }
  return copy;
}

const cell = value => {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  let text = String(value ?? '');
  if (/^\s*[=+@\-\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export function transactionsCsv(ledger, { from = '', to = '' } = {}) {
  const keys = ['date', 'flow', 'amount', 'currency', 'merchant', 'account', 'category', 'note'];
  const rows = (ledger?.transactions || []).filter(row => (!from || row.date >= from) && (!to || row.date <= to));
  return '\ufeff' + [keys.join(','), ...rows.map(row => keys.map(key => cell(row[key])).join(','))].join('\r\n') + '\r\n';
}
