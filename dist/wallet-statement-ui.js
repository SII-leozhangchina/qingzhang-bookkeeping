(function (root) {
  'use strict';

  function platform(name, headers, preamble) {
    if (['清账id','二级分类','来源','源账户','目标账户'].some(h => headers.includes(h))) return '';
    const title = preamble.flat().join(' ');
    if (/微信支付(?:账单|交易明细)|微信昵称/.test(title)) return '微信';
    if (/支付宝(?:交易记录|交易明细|账单|账户)/.test(title)) return '支付宝';
    if (!headers.some(h => ['交易对方','交易单号','交易订单号','收/付款方式','支付方式'].includes(h))) return '';
    const hint = name + ' ' + headers.join(' ');
    if (/微信|wechat/i.test(hint)) return '微信';
    if (/支付宝|alipay/i.test(hint)) return '支付宝';
    return '';
  }

  function tableContext(name, headers, preamble, fallbackSource, documentKey, accounts, groups, wallets) {
    const walletSource = platform(name, headers, preamble);
    const source = walletSource || fallbackSource;
    const owner = walletSource ? root.QingZhangImportAccounts.walletOwner(walletSource, preamble) : '';
    const methodIndex = headers.findIndex(h => ['收/付款方式','支付方式','付款方式','收款方式'].includes(h));
    const alipayIndex = headers.indexOf('收/付款方式');
    const fileGroups = new Map();
    const directionIndex = headers.findIndex(h => ['收/支','收支','收支类型','交易方向','方向'].includes(h));
    function shouldSkipNeutral(row) {
      if (!walletSource || directionIndex < 0) return false;
      const direction = String(row[directionIndex] ?? '').normalize('NFKC').replace(/\s/g, '');
      if (walletSource === '微信' && direction === '/') return true;
      return ['不计收支', '不计入收支', '不计入收支统计', '中性交易'].includes(direction);
    }
    return {source, shouldSkipNeutral, async stage(t, row) {
      const methodKey = String(row[methodIndex] ?? '').trim();
      const originalAlipay = source === '支付宝' && t.source === '支付宝' && alipayIndex >= 0;
      const accountKey = originalAlipay ? `alipay-method:${String(row[alipayIndex] ?? '').trim()}` : t.account || source;
      const signature = JSON.stringify([headers, row.map(value => String(value ?? '').trim())]);
      t.statementLine = {documentKey, lineKey:'', signature, occurrence:0, role:'transaction', accountKey, format:'table-v1', source};
      if (!walletSource || t.source !== walletSource) return;
      const key = JSON.stringify([t.currency, methodKey]);
      if (!fileGroups.has(key)) {
        const {wallet, group, account} = await root.QingZhangImportAccounts.walletStatement({
          source, owner, documentKey, currency:t.currency, methodKey, methodLabel:methodKey || '未填写收/付款方式'
        });
        if (!wallets.has(wallet.key)) wallets.set(wallet.key, {...wallet, fileName:name});
        if (!groups.has(group.key)) {
          groups.set(group.key, group);
          accounts.push(account);
        }
        fileGroups.set(key, group);
      }
      const group = fileGroups.get(key);
      t.paymentMethodGroupKey = group.key;
      t.accountId = group.incomingId;
      t.account = wallets.get(group.walletKey).name;
    }};
  }

  function reviewCounts(selected, groups, ledgerAccounts, unresolvedIds) {
    const groupByKey = new Map(groups.map(g => [g.key,g]));
    const existing = new Set(ledgerAccounts.map(a => a.id));
    const unresolved = selected.some(t => {
      const group = groupByKey.get(t.paymentMethodGroupKey);
      return group && group.incomingId === t.accountId && unresolvedIds.includes(group.incomingId);
    });
    const mapped = new Set(selected.filter(t => existing.has(t.accountId)).map(t => t.accountId)).size;
    return {unresolved, mapped};
  }

  function holdingPreview(items, plan, existing) {
    const accounts = plan?.accounts || existing;
    const byId = new Map(accounts.map(a => [a.id,a]));
    const unresolved = new Set(plan?.unresolved || []);
    const resolved = [];
    for (const t of items) {
      if (t.paymentMethodGroupKey && unresolved.has(t.accountId)) continue;
      const account = byId.get(t.accountId) || byId.get(plan?.accountIds?.[t.accountId]);
      resolved.push(account ? {...t, accountId:account.id, account:account.name} : t);
    }
    return {accounts, items:resolved};
  }

  function removedRowsList(removed, esc, english = false) {
    if (!removed.size) return '';
    const rows = [...removed.values()].map(t => `<li>${esc(t.date)} · ${esc(t.merchant)} · ${esc(t.amount)} ${esc(t.currency)} <button class="hz-textbtn text-link" type="button" data-import-restore-row="${esc(t.id)}">${english ? 'Restore' : '恢复'}</button></li>`);
    return `<section><h3 class="heading">${english ? 'Removed from this import' : '已从本次导入移除'}（${removed.size}）</h3><ul>${rows.join('')}</ul></section>`;
  }

  function crossSourceDetails(rows, esc, english = false, open = false) {
    if (!rows?.length) return '';
    const items = rows.map(row => {
      const kept = english ? (row.existing ? 'Kept existing' : 'Keeping') : (row.existing ? '保留已入账的' : '保留本次的');
      const skipped = english ? 'Skipped' : '跳过本次的';
      const source = (name, number) => esc(name) + (number ? ' (' + esc(number) + ')' : '');
      const amount = Number(row.amount).toFixed(2);
      return `<li><strong>${esc(row.merchant)}</strong> · ${esc(row.time)} · ${esc(row.currency)} ${esc(amount)}<br>${kept} ${source(row.retainedSource,row.retainedExternalId)} · ${skipped} ${source(row.source,row.externalId)}</li>`;
    }).join('');
    const title = english ? 'Automatic duplicate matches' : '自动去重明细';
    return `<details data-cross-source-details style="overflow-wrap:anywhere" ${open ? 'open' : ''}><summary>${title}（${rows.length}）</summary><ul>${items}</ul></details>`;
  }

  function openDetails(container) {
    return new Set(Array.from(container?.querySelectorAll?.('details[data-wallet-details][open]') || [], el => el.dataset.walletDetails));
  }

  function render(wallets, groups, open, {esc, option, english = false}) {
    const label = (zh, en) => english ? en : zh;
    return wallets.map(wallet => {
      const key = esc(wallet.key);
      const methodGroups = groups.filter(group => group.walletKey === wallet.key);
      const chosenName = wallet.choice === 'new' ? wallet.name : wallet.available.find(a => a.id === wallet.choice)?.name;
      const displayTarget = chosenName || label('所选账户','the selected account');
      const rememberLabel = wallet.source === '微信'
        ? label(`将微信昵称「${wallet.owner}」记为「${displayTarget}」的账单昵称`, `Remember “${wallet.owner}” as the WeChat nickname for “${displayTarget}”`)
        : label(`记住支付宝账号「${wallet.owner}」对应「${displayTarget}」`, `Remember “${wallet.owner}” as the Alipay account for “${displayTarget}”`);
      const status = wallet.reason === 'bound' ? label('已按上次确认的身份绑定选中账户','Using the saved account for this identity') :
        wallet.reason === 'unique' ? label('已选中唯一同平台账户','Selected the only matching platform account') :
        wallet.choice ? '' : label('请为本次账单选择一个账户','Choose an account for this statement');
      const candidateIds = new Set(wallet.candidates.map(a => a.id));
      const accountOptions = (rows, title) => rows.length ? `<optgroup label="${title}">${rows.map(a => option(a.id, a.name + ' · ' + a.currency, wallet.choice)).join('')}</optgroup>` : '';
      const targetOptions = option('', label('请选择账户','Choose an account'), wallet.choice) +
        accountOptions(wallet.candidates, label('同平台账户','Matching platform accounts')) +
        accountOptions(wallet.available.filter(a => !candidateIds.has(a.id)), label('其他可用账户','Other available accounts')) +
        option('new', label('新建一个平台账户','Create one platform account') + ' · ' + wallet.name, wallet.choice);
      const rows = methodGroups.map(group => {
        const choice = group.ignored ? 'ignore' : group.choice || 'inherit';
        const options = option('inherit', label('跟随本次归属','Use statement account') + (chosenName ? ' · ' + chosenName : ''), choice) +
          wallet.available.map(a => option(a.id, a.name + ' · ' + a.currency, choice)).join('') +
          option('new:' + group.incomingId, label('为此付款方式新建账户','Create an account for this payment method') + ' · ' + group.label, choice) +
          option('ignore', label('整组忽略，本次不导入','Skip this group'), choice);
        return `<label class="qz-field field"><span>${esc(group.label)} · ${group.itemIds.length} ${label('笔','entries')}</span><select class="hz-select" data-payment-method="${esc(group.key)}">${options}</select></label>`;
      }).join('');
      return `<section class="hz-card" style="padding:14px 16px;display:grid;gap:8px"><h3 class="heading">${esc(wallet.source)} · ${esc(wallet.owner || wallet.fileName || label('账单账户','Statement account'))} · ${esc(wallet.currency)}</h3>
        <label class="qz-field field"><span>${label('本次账单归属','Statement account')}</span><select class="hz-select" data-wallet-target="${key}">${targetOptions}</select></label>
        ${status ? `<small class="hz-muted">${status}</small>` : ''}
        ${wallet.owner ? `<label><input type="checkbox" data-wallet-remember="${key}" ${wallet.remember?'checked':''} ${wallet.choice?'':'disabled'}> ${esc(rememberLabel)}</label>` : ''}
        <details data-wallet-details="${key}" ${open.has(wallet.key)?'open':''}><summary>${label('按付款方式调整','Adjust by payment method')}（${methodGroups.length}）</summary><div style="display:grid;gap:8px;padding-top:8px">${rows}</div></details></section>`;
    }).join('');
  }

  root.QingZhangWalletStatementUI = {tableContext, crossSourceDetails, openDetails, reviewCounts, holdingPreview, removedRowsList, render};
})(typeof window === 'undefined' ? globalThis : window);
