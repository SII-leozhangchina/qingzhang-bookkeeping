import { sandboxLedgerAccount } from '../../../lib/sandbox-wallet.js';
import { L } from '../../money.js';

/** Link the simulated expense to the same dedicated account as sandbox transfers. */
export function appendPaymentEntry(draft, payment) {
  if (payment.status !== 'done') return;
  const { id, txnId, day, at, payee, amount, currency, token, network, tokenAmount, previousBalance } = payment;
  const account = sandboxLedgerAccount(draft, { owner: 'agent', token, network, openingBalance: previousBalance });
  draft.transactions.push(L().normalize({
    id: txnId, date: day, amount: -tokenAmount, currency: 'USD', flow: 'expense',
    merchant: payee, category: '其他支出', account: account.name, accountId: account.id,
    tags: ['sandbox', 'agent'], note: '', source: '手动', confirmed: true,
    qzSandbox: { paymentId: id, kind: 'agentPayment', token, network, amount: tokenAmount, fiatAmount: amount, fiatCurrency: currency, at },
  }));
}
