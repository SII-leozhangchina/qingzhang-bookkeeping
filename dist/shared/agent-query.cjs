// Both the signed-in service and the device-only ledger use the report and
// budget engines with the same settings. Only modelContext crosses the model boundary.
(function(root) {
  'use strict';

  function createAgentQuery({ ledgerRules, reports, budgets, budgetStats, budgetScout, currentMonth = () => budgetScout.currentMonth(new Date()) }) {
    const maxCurrencies = 12;
    const maxSuggestions = 24;
    const code = value => /^[A-Z]{3}$/.test(value);
    const currencyList = rows => rows.filter(row => code(row.currency)).slice(0, maxCurrencies);

    function reviewCounts(rows, month) {
      let all = 0, inMonth = 0;
      for (const row of rows) {
        // Ledger normalization treats missing confirmed in legacy backups as true.
        if (row?.confirmed !== false) continue;
        all++;
        if (row.date?.slice(0, 7) === month) inMonth++;
      }
      return { all, inMonth };
    }

    function summary(rows, month) {
      const { byCurrency } = reports.currencyBreakdown(rows, reports.monthBounds(month), [], ledgerRules);
      const currencies = currencyList(byCurrency).map(row => ({
        currency: row.currency, incomeCents: row.incomeCents, expenseCents: row.expenseCents,
        netCents: row.netCents, refundCents: row.refundCents,
        incomeCount: row.incomeCount, expenseCount: row.expenseCount, refundCount: row.refundCount,
      }));
      return { currencies, omittedCurrencies: byCurrency.length - currencies.length };
    }

    function budget(ledger, rows, month) {
      const monthDate = new Date(month + '-15T12:00:00');
      const records = budgets.readBudgets(ledger);
      const byCurrency = new Map();
      const suggestionMonth = currentMonth();
      let suggestions = [];
      if (records.some(row => row.month === month)) {
        const since = month === suggestionMonth ? budgetScout.historyMonths(monthDate)[0] : month;
        const recent = records.filter(row => row.month >= since && row.month <= month);
        // Deduplicate before bounding dates so stable IDs keep the same first
        // occurrence as the budget page, even for an older imported snapshot.
        const recentRows = budgetStats.dedupeTransactions(rows).filter(row => {
          const m = row.date?.slice(0, 7);
          return m >= since && m <= month;
        });
        const comparison = budgetStats.budgetComparison(recentRows, recent, ledgerRules);
        for (const row of comparison) {
          if (row.month !== month || row.budgetCents === null) continue;
          const bucket = byCurrency.get(row.currency) || {
            currency: row.currency, categoryCount: 0, overspentCount: 0,
            allocatedCents: 0, spentCents: 0, suggestionCount: 0,
          };
          bucket.categoryCount++;
          bucket.allocatedCents += row.budgetCents;
          bucket.spentCents += row.spentCents;
          if (row.status === 'overspent') bucket.overspentCount++;
          byCurrency.set(row.currency, bucket);
        }
        if (month === suggestionMonth) {
          suggestions = budgetScout.suggestionsFromComparison(ledger, comparison, monthDate, maxSuggestions + 1);
        }
      }
      const limited = suggestions.length > maxSuggestions;
      suggestions = suggestions.slice(0, maxSuggestions);
      for (const item of suggestions) byCurrency.get(item.currency).suggestionCount++;
      const currencies = currencyList([...byCurrency.values()]);
      return {
        totals: { currencies, omittedCurrencies: byCurrency.size - currencies.length, suggestionMonth, suggestionsLimited: limited },
        examples: suggestions.slice(0, 2),
      };
    }

    const shortCategory = value => [...value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()].slice(0, 50).join('');

    function modelContext(ledger, month) {
      const rows = ledger?.transactions || [];
      const money = summary(rows, month);
      const byCurrency = new Map(money.currencies.map(row => [row.currency, []]));
      const monthRows = budgetStats.dedupeTransactions(rows).filter(row => row.date?.slice(0, 7) === month);
      for (const row of budgetStats.aggregateExpenses(monthRows, ledgerRules)) {
        byCurrency.get(row.currency)?.push(row);
      }
      for (const row of money.currencies) {
        const ranked = byCurrency.get(row.currency).sort((a, b) => b.spentCents - a.spentCents || a.categoryId.localeCompare(b.categoryId));
        row.topExpenseCategories = ranked.slice(0, 3).map(item => ({
          category: shortCategory(item.categoryId), spentCents: item.spentCents,
        }));
      }
      const { totals, examples } = budget(ledger, rows, month);
      const suggestions = examples.map(item => ({
        currency: item.currency, fromCategory: shortCategory(item.donor.categoryId),
        toCategory: shortCategory(item.target.categoryId), adjustCents: item.adjustCents,
      }));
      return { month, money, review: reviewCounts(rows, month), budget: { ...totals, suggestions } };
    }

    function localAnswer(ledger, { intent, month, lang = 'zh' }) {
      const en = lang === 'en';
      const rows = ledger?.transactions || [];
      const amount = value => (value / 100).toFixed(2);
      const more = count => !count ? '' : en ? '\nAdditional currencies omitted: ' + count + '.' : '\n另有 ' + count + ' 种币种未列出。';
      if (intent === 'review') {
        const { all, inMonth } = reviewCounts(rows, month);
        return en ? `Your ledger has ${all} transactions awaiting review, including ${inMonth} in ${month}.`
          : `全账本有 ${all} 笔交易待核对，其中 ${month} 有 ${inMonth} 笔。`;
      }
      if (intent === 'summary') {
        const { currencies, omittedCurrencies } = summary(rows, month);
        if (!currencies.length && !omittedCurrencies) return en ? `No income or expenses recorded for ${month}.` : `${month} 没有收支记录。`;
        const lines = [en ? `${month} cash flow, including transactions awaiting review.` : `${month} 收支（含待核对交易）`];
        for (const c of currencies) {
          lines.push(en
            ? `${c.currency} · Income ${amount(c.incomeCents)} (including refunds ${amount(c.refundCents)}), expenses ${amount(c.expenseCents)}, net ${amount(c.netCents)}.`
            : `${c.currency} · 收入 ${amount(c.incomeCents)}（含退款 ${amount(c.refundCents)}），支出 ${amount(c.expenseCents)}，净额 ${amount(c.netCents)}。`);
        }
        return lines.join('\n') + more(omittedCurrencies);
      }
      if (intent !== 'budget') throw new Error('Unknown agent query.');
      const { totals, examples } = budget(ledger, rows, month);
      if (!totals.currencies.length) return en ? `No category budgets are set for ${month}.` : `${month} 尚未设置分类预算。`;
      const lines = [en ? `${month} category budgets. Spending includes pending transactions in budgeted categories.`
        : `${month} 分类预算（支出仅含已设预算的分类，含待核对交易）`];
      for (const c of totals.currencies) {
        lines.push(en
          ? `${c.currency} · Budget ${amount(c.allocatedCents)}, spent ${amount(c.spentCents)}. ${c.overspentCount} over-budget categories.${month === totals.suggestionMonth ? ' Reallocation suggestions: ' + c.suggestionCount + '.' : ''}`
          : `${c.currency} · 预算 ${amount(c.allocatedCents)}，已支出 ${amount(c.spentCents)}，${c.overspentCount} 个分类超支。${month === totals.suggestionMonth ? '调剂建议 ' + c.suggestionCount + ' 条。' : ''}`);
      }
      if (month !== totals.suggestionMonth) lines.push(en ? `Reallocation suggestions are available only for the current month (${totals.suggestionMonth}).`
        : `调剂建议仅适用于当前月（${totals.suggestionMonth}）。`);
      if (totals.suggestionsLimited) lines.push(en ? 'Only the first 24 suggestions are counted.' : '此处仅统计前 24 条调剂建议。');
      for (const item of examples) {
        const category = name => name || (en ? 'Uncategorized' : '未分类');
        lines.push(en ? `Suggested transfer from “${category(item.donor.categoryId)}” to “${category(item.target.categoryId)}”: ${item.currency} ${amount(item.adjustCents)}.`
          : `可从「${category(item.donor.categoryId)}」调剂 ${item.currency} ${amount(item.adjustCents)} 至「${category(item.target.categoryId)}」。`);
      }
      return lines.join('\n') + more(totals.omittedCurrencies);
    }

    return { localAnswer, modelContext, currentMonth };
  }

  if (typeof window === 'undefined' && typeof module === 'object' && module.exports) module.exports = createAgentQuery;
  else root.QingZhangAgentQuery = createAgentQuery({
    ledgerRules: root.QingZhangLedger, reports: root.QingZhangReportStats, budgets: root.QingZhangBudgets,
    budgetStats: root.QingZhangBudgetStats, budgetScout: root.QingZhangBudgetScout,
  });
})(typeof window === 'undefined' ? globalThis : window);
