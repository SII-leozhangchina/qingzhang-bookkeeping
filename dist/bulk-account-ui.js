(function (root) {
  'use strict';

  function open({ledger, selection, identity, openEditor, save, esc, english = false}) {
    const L = root.QingZhangLedger;
    const text = (zh,en) => english ? en : zh;
    const owner = identity();
    const selected = new Set(selection());
    const rows = ledger().transactions.filter(t => selected.has(t.id));
    if (!rows.length) throw Error(text('请先选择筛选结果中的交易。','Select transactions in the filtered results.'));
    const title = text('批量更改账户','Change selected accounts');
    const formHtml = `<p data-bulk-account-count></p><label class="qz-field field">${text('新账户','New account')}<select class="hz-select" name="bulkAccountTarget" required></select></label><p class="small hz-muted" data-bulk-account-summary aria-live="polite"></p>`;
    const editable = rows.filter(t => L.canReassignEntryAccount(t));
    const ids = editable.map(t => t.id);
    let pending = false;
    const modal = root.document.querySelector('#editorModal');
    openEditor(title,formHtml,async fd => {
      if (pending) throw Error(text('正在保存。','Saving.'));
      const targetId = String(fd.get('bulkAccountTarget') || '');
      if (!targetId) throw Error(text('请选择新账户。','Choose an account.'));
      pending = true;
      modal.inert = true;
      try {
        const result = await save(draft => {
          const active = new Set(selection());
          if (identity() !== owner || ids.some(id => !active.has(id))) throw Error(text('选中的交易已变化，请重新打开批量更改。','The selection changed. Reopen the account editor.'));
          const changed = L.changeEntryAccounts(draft,ids,targetId);
          if (!changed) throw Error(text('所选交易已在此账户。','The selected entries already use this account.'));
          return changed;
        });
        return result;
      } finally { pending = false; modal.inert = false; }
    },text('确认更改','Confirm changes'));
    const selector = modal.querySelector('[name="bulkAccountTarget"]');
    const note = modal.querySelector('[data-bulk-account-summary]');
    const confirm = modal.querySelector('button[type="submit"]');
    function updateSummary() {
      const target = ledger().accounts.find(a => a.id === selector.value);
      const changed = target ? editable.filter(t => t.accountId !== target.id || t.account !== target.name).length : 0;
      confirm.disabled = !changed;
      if (!ids.length) note.textContent = text('所选交易中没有可批量更改账户的收入或支出。','No selected entries allow this change.');
      else if (selector.options.length === 1) note.textContent = text('没有全部适用的未归档账户，请按币种缩小选择范围。','No active account fits all entries. Narrow the selection by currency.');
      else if (target) note.textContent = text(`确认后更改 ${changed} 笔交易的账户，新账户为「${target.name}」，另有 ${ids.length-changed} 笔已在此账户。`,`Change the account for ${changed} entries to “${target.name}”. ${ids.length-changed} already use this account.`);
      else note.textContent = '';
    }
    const skipped = rows.filter(t => !L.canReassignEntryAccount(t));
    const transfers = skipped.filter(t => L.flowOf(t)==='transfer').length;
    const balances = skipped.filter(t => L.flowOf(t)==='balance').length;
    const locked = skipped.length - transfers - balances;
    const exclusions = [
      [transfers,text('转账','transfers')], [balances,text('余额调整','balance adjustments')],
      [locked,text('受账单规则保护的交易','protected statement entries')]
    ].filter(([count]) => count).map(([count,label]) => english ? `${count} ${label}` : `${label} ${count} 笔`);
    modal.querySelector('[data-bulk-account-count]').textContent = text(
      `已选择 ${rows.length} 笔 · 可批量更改 ${ids.length} 笔收入或支出。${exclusions.length?'将跳过'+exclusions.join('、')+'。':''}`,
      `${rows.length} selected · ${ids.length} eligible income or expense entries.${exclusions.length?' Skipped: '+exclusions.join(', ')+'.':''}`
    );
    const available = ids.length ? L.bulkAccountOptions(ledger(),ids) : [];
    selector.innerHTML = `<option value="">${text('请选择账户','Choose an account')}</option>` + available.map(a => `<option value="${esc(a.id)}">${esc(a.name)} · ${esc(a.currency)}</option>`).join('');
    selector.addEventListener('change',updateSummary);
    updateSummary();
  }

  root.QingZhangBulkAccountUI = {open};
})(typeof window === 'undefined' ? globalThis : window);
