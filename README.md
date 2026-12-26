# 清账 · Qingzhang

**一款能把微信、支付宝和银行卡流水整理到一起的个人记账工具。** 支持自托管，也可以在自己的电脑上用示例账本试一遍。

[English](README.en.md) · [本地体验](#本地体验) · [支持的账单](#支持的账单) · [数据与隐私](#数据与隐私) · [开发与部署](#开发与部署)

用微信付了 28 元午饭，绑定的银行卡也记了一笔 28 元扣款。月底把两份账单相加，这顿饭就变成了 56 元。

清账会在导入时核对不同来源的记录，把可能重复的扣款标出来。你可以先看预览、核对账户和分类，再决定哪些交易入账。下次再遇到相同的商户或商品描述，清账会沿用你保存的分类规则。

![清账的账目明细页，微信、支付宝和银行卡的交易按日期排列，可按账户筛选](docs/images/transactions.png)

*文中的界面截图和示例账单均使用虚构数据。*

本页介绍 `main` 分支的网页版。独立的 [macOS 本机版](https://github.com/SII-leozhangchina/qingzhang-bookkeeping/tree/macos)（`macos` 分支）按 Mac 系统账号隔离账本，提供智能对账、账单日历、订阅识别和资产负债趋势。两个版本的账本不会自动同步。

## 本地体验

需要 **Node.js 22.13 或更高版本**。无需安装 npm 依赖、构建前端或注册云端账号。用 Git 运行以下三条命令，或[下载网页版 ZIP](https://github.com/SII-leozhangchina/qingzhang-bookkeeping/archive/refs/heads/main.zip) 解压后在项目根目录执行最后一条。

```sh
git clone https://github.com/SII-leozhangchina/qingzhang-bookkeeping.git
cd qingzhang-bookkeeping
node scripts/demo.mjs
```

打开 [http://127.0.0.1:8788/app.html](http://127.0.0.1:8788/app.html)，选择 **Demo**。如果端口已被占用，可运行 `node scripts/demo.mjs 8789` 并打开终端显示的地址。

### 用 6 笔交易试一次

1. 点击 **导入账单**，选择仓库中的 [examples/sample.csv](examples/sample.csv)。预览会读到 6 笔交易，其中 2 笔待确认分类。点击 **导入交易与账户**。
2. 进入 **待核对**，找到「南门一号」或「西桥二号」。两家店的名字不同，商品说明里都有「午间拼单」。
3. 选择 **餐饮**，在「以后如何处理同类交易」中选择 **记住记录中的关键词**，输入 `午间拼单`。点击 **确认分类**，核对匹配项后选择 **一起确认**。
4. 在 **我的账本** 查看 2026 年 6 月的明细。样例中收入为 6,000 元，支出为 114 元，其中两笔午餐合计 60 元。再导入同一文件，预览会跳过 6 笔重复交易。

按 `Ctrl+C` 停止服务。再次启动会保留 Demo 的数据。体验模式免密码，只监听本机回环地址，请用示例数据，勿将它暴露到公网。

## 日常怎么用

### 先核对，再决定下次怎么分

| 你的选择 | 适合的情况 |
| --- | --- |
| 只确认这一笔 | 偶尔替朋友垫付，不想改变以后的分类 |
| 记住这个商户 | 常去的早餐店，每次都归到餐饮 |
| 记住记录中的关键词 | 几家不同的单车平台，账单里都有「骑行月卡」 |

完整商户规则优先于关键词。规则也可以在单笔详情的 **按商户或关键词分类** 中设置。匹配到其他待核对记录时，可以先看清单，仅确认本笔并保存规则，或一起确认多笔。

![关键词“骑行月卡”匹配到其他两笔待确认交易，用户可预览并决定是否一起确认](docs/images/batch.png)

### 弄清钱花在哪儿

- **月度预算**　为餐饮、出行等分类设定预算，查看已花金额和剩余额度。
- **收支分析**　按时间、币种和分类看支出构成，对照收入、支出与余额趋势，回到明细查看具体交易。
- **一起记账**　记录旅行或合租中的共同支出，分摊费用、查看谁该付给谁。账户共享可单独设置可见范围。
- **导出与备份**　用 CSV 在表格里继续分析，用清账 JSON 备份迁移账本。导入有误时，还可以在导入历史中撤销相应批次。

![半年收支分析，左侧为收入、支出和余额趋势，右侧为各分类的支出占比](docs/images/insights.png)

## 支持的账单

| 来源 | 格式与范围 |
| --- | --- |
| 微信支付 | 导出的 XLSX 账单 |
| 支付宝、银行 | CSV 流水，需有可识别的日期、交易金额等字段，可参考[示例](examples/sample.csv) |
| 中国银行、招商银行借记卡 | 部分带文字层的 PDF 流水 |
| 招商银行、平安银行信用卡 | 部分带文字层的 PDF 账单 |
| 清账 | JSON 账本备份 |

PDF 请使用无需打开密码、能选中文字的原文件。扫描件、截图和未适配的银行版式暂不支持。第一次导入某种账单时，建议对照银行原件核对笔数、金额方向和账户归属。

## 数据与隐私

- **导入文件**由浏览器解析。确认导入后，服务端会保存交易记录，其中可能包含账单里的原始字段和备注。
- **本地体验**把账本和会话文件保存在 `.local-dev-data/demo/`，浏览器也会保存会话。请勿分享或提交这个目录。
- **云端部署**使用 Supabase 认证和存储。请先了解所用服务器及数据库由谁管理，再导入真实账单。
- **Scout 助手**可直接使用内置查询。配置外部模型后，自由提问会向所选模型服务发送对话和汇总数据。体验脚本会禁用外部模型配置。

## 开发与部署

| 位置 | 内容 |
| --- | --- |
| [dist/](dist/) | 受版本控制的前端源码和静态资源，直接修改即可，无需打包 |
| [dist/hz-ui/](dist/hz-ui/) | 页面、路由、交互与中英文文案 |
| [dist/classifier.js](dist/classifier.js) | 自动分类及商户、关键词匹配 |
| [server.mjs](server.mjs) · [server/](server/) | Node.js 服务入口、账本读写、权限与数据校验 |
| [scripts/](scripts/) | 本地体验入口和数据库 SQL 脚本 |

### 自托管网页版

[Dockerfile](Dockerfile) 默认使用 `cloud` 模式。本地体验可以跳过下面的步骤。

1. 准备独立的 Supabase 项目。新建数据库时，按顺序检查并执行以下脚本。

   [cloud-schema.sql](scripts/cloud-schema.sql) → [account-deletion-schema.sql](scripts/account-deletion-schema.sql) → [cloud-collaboration-schema.sql](scripts/cloud-collaboration-schema.sql) → [cloud-settings-schema.sql](scripts/cloud-settings-schema.sql) → [privacy-schema.sql](scripts/privacy-schema.sql)

2. 在服务端设置 `SUPABASE_URL`、`SUPABASE_ANON_KEY`、`SUPABASE_SERVICE_KEY` 和 `TRUSTED_ORIGIN`。最后一项填写用户访问应用的源地址，例如 `https://ledger.example.org`。服务密钥只放在服务器端。
3. 构建并启动容器。默认端口为 `3000`，访问 `/health` 应返回 `ok`。若直接运行 `node server.mjs` 部署，请显式设置 `QINGZHANG_MODE=cloud`。

## 反馈与许可

欢迎提交 Issue 或 Pull Request。反馈账单兼容性问题时，请提供来源、格式、脱敏表头、几行虚构样例和预期结果。请勿上传真实账单、卡号、登录凭据或个人备份。

清账采用 [Apache License 2.0](LICENSE)。随附的 [PDF.js](dist/vendor/PDFJS-LICENSE.txt)、[SheetJS](dist/vendor/SHEETJS-LICENSE.txt) 和[字体](dist/fonts/)保留各自的许可声明。
