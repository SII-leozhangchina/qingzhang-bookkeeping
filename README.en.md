# Qingzhang · 清账

**A self-hostable personal ledger for WeChat Pay, Alipay and bank statements.** Import files in your browser, check likely duplicates, and teach the app how to categorize the next statement.

[简体中文](README.md) · [Try it locally](#try-it-locally) · [Supported files](#supported-files) · [Privacy](#privacy) · [Development](#development)

A ¥28 lunch paid through WeChat can appear twice, once in your wallet and again on the linked card. Adding both statements makes lunch look like a ¥56 expense. Qingzhang compares records across sources and shows you what it found before you commit the import.

![Transactions from different accounts in one searchable ledger](docs/images/transactions.png)

*All screenshots and the sample statement use fictional data. The interface is available in Chinese and English.*

This guide covers the `main` branch. The separate [macOS edition](https://github.com/SII-leozhangchina/qingzhang-bookkeeping/tree/macos) (branch `macos`) isolates ledgers by macOS user and adds reconciliation, a bill calendar, subscription detection and historical net worth. The editions do not sync automatically.

## Try it locally

Use **Node.js 22.13 or later**. No npm dependencies, build step or cloud account are required. Run these commands with Git, or [download the ZIP](https://github.com/SII-leozhangchina/qingzhang-bookkeeping/archive/refs/heads/main.zip), extract it and run just the last command from the project root.

```sh
git clone https://github.com/SII-leozhangchina/qingzhang-bookkeeping.git
cd qingzhang-bookkeeping
node scripts/demo.mjs
```

Open [http://127.0.0.1:8788/app.html](http://127.0.0.1:8788/app.html) and select **Demo**. If the port is busy, run `node scripts/demo.mjs 8789` and use the URL printed in your terminal.

### Walk through six transactions

1. Import [examples/sample.csv](examples/sample.csv). The preview should show six transactions with two categories to review. Confirm the import.
2. Open the review queue. Two merchants, 南门一号 and 西桥二号, share the phrase `午间拼单` in the description of a lunch order.
3. Choose the dining category (餐饮). Select the keyword option, enter `午间拼单` and confirm the category. Check the other match before confirming both entries together.
4. Check June 2026 in the ledger. You should find ¥6,000 in income and ¥114 in spending, including ¥60 for the two lunches. Importing the unchanged file again should skip all six rows.

Stop the server with `Ctrl+C`. Restarting it keeps the demo ledger. The demo has no password and binds to the loopback interface. Use fictional data and keep the demo off the public internet.

## Working with the ledger

- **Categorization** — Confirm an exception once, remember a merchant by exact name, or use a keyword that appears across merchants. Exact merchant rules take precedence. From a transaction or the review queue, you can preview other matches and choose which action to take.
- **Budgeting and reports** — Set monthly category budgets and compare income, spending and balance trends by time period and currency. Follow totals back to individual entries.
- **Shared expenses** — Split travel or household expenses, check who owes whom, and control which accounts are shared.
- **Portability** — Export CSV for analysis, save a Qingzhang JSON backup, or undo an import batch from the import history.

<details>
<summary>Previewing a keyword rule</summary>

![Three bike pass charges matched by the same keyword](docs/images/batch.png)

</details>

![Six months of income, spending, balance trends and category breakdowns](docs/images/insights.png)

## Supported files

| Source | Supported formats |
| --- | --- |
| WeChat Pay | XLSX exports |
| Alipay and banks | CSV with recognizable date and amount fields. See the [example](examples/sample.csv). |
| Bank of China and China Merchants Bank debit cards | Selected text-based PDF layouts |
| China Merchants Bank and Ping An Bank credit cards | Selected text-based PDF layouts |
| Qingzhang | JSON ledger backups |

For PDFs, use a file with selectable text that opens without a password. Scans, screenshots and unrecognized layouts are unsupported. Check the transaction count, signs and account assignments against the original when trying a new format.

## Privacy

- The browser parses the original files. Once you confirm the import, the server stores transaction data, which may include notes and original statement fields.
- The local demo stores data and session files in `.local-dev-data/demo/`. Your browser also retains a session. Keep these files private.
- Cloud deployments use Supabase for authentication and storage. Check who operates the server and database before importing personal records.
- Scout supports built-in queries. If an external model is configured, free-form questions can send the conversation and financial summaries to that provider. The demo launcher disables external models.

## Development

The frontend lives directly in [dist/](dist/). It is checked-in source. Start with [dist/hz-ui/](dist/hz-ui/) for pages and interaction logic, [dist/classifier.js](dist/classifier.js) for matching rules, and [server.mjs](server.mjs) and [server/](server/) for the Node.js backend.

### Self-hosting the web app

The [Dockerfile](Dockerfile) uses `cloud` mode. Skip these steps for the local demo.

1. Create a dedicated Supabase project. On a fresh database, review and apply the scripts in order.

   [cloud-schema.sql](scripts/cloud-schema.sql) → [account-deletion-schema.sql](scripts/account-deletion-schema.sql) → [cloud-collaboration-schema.sql](scripts/cloud-collaboration-schema.sql) → [cloud-settings-schema.sql](scripts/cloud-settings-schema.sql) → [privacy-schema.sql](scripts/privacy-schema.sql)

2. Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_KEY` and `TRUSTED_ORIGIN` on the server. Set the last value to the public origin of your app, for example `https://ledger.example.org`. Keep the service key on the server.
3. Build and run the container. It listens on port `3000` by default. Check that `/health` returns `ok`. If deploying with `node server.mjs` directly, set `QINGZHANG_MODE=cloud` explicitly.

## Feedback and license

Issues and pull requests are welcome. To report a statement format issue, share sanitized headers, fictional rows and the expected result. Keep real bank statements, card numbers, login credentials and personal backups private.

Qingzhang is licensed under [Apache 2.0](LICENSE). The bundled [PDF.js](dist/vendor/PDFJS-LICENSE.txt), [SheetJS](dist/vendor/SHEETJS-LICENSE.txt) and [fonts](dist/fonts/) retain their respective licenses.
