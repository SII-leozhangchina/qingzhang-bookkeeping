// =========================================================
// pages/settings/data.js — Settings「Your data / 你的数据」面板（独立新增）
//
// 设计参考：docs/Coffer_Horizon_Design_Source_v1.0/canvas/DataExport.dc.html
// （Download a copy 卡：类别勾选 + 格式 + 时间范围 + 真实下载）。本文件
// 实现导出卡 + 「结账（注销账号）」安全入口——状态经每次 load 新鲜
// GET /api/auth/config 如实展示（localdev accountDeletion=false → 不可用）；
// 仅当能力开启且当前是外部认证的云端用户时，给出指向历史云端页
// app-legacy.html 的显式意图链接（?intent=delete-account#deleteAccount，
// 密码+输入确认在那一页的既有守卫流程完成）。本面板绝不执行注销/删除等
// 破坏性操作，也不发出任何 DELETE。
//
// 契约：export function createPanel(context) → { render(root), dispose() }。
// context 与 settings/index.js panelContext 同源：{ store, authHeaders,
// localDevAuth, isStale, toast, … }（isStale 是宿主 epoch 令牌，异步路径
// await 后先查再写 DOM）；独立宿主（浏览器验收脚本直接 createPanel）可
// 只给 { store } 或省略——authHeaders 回落 window.QingZhangHzAppLegacy-
// AuthHeaders，store 回落 window.QingZhangHzAppRouter.store（reports 页
// 同款）。settings/index.js 的 data tab 经 dynamic import('./data.js')
// 按需装载本面板（该接线由 settings 页批次完成，本文件不改它）。
//
// 真实数据（不造假）：
//  - 账本经 GET /api/ledger（鉴权头 window.QingZhangHzAppLegacyAuthHeaders，
//    bootstrap 装配；与 store.loadProjectLedger 同一 API），服务端权威，
//    不读 localStorage 镜像（镜像可能落后于服务端）。
//  - 群组经 GET /api/groups + GET /api/groups/:id（server/services/
//    groups.mjs myGroups/groupDetail）；导出只投影当前用户的成员身份
//    字段（myRole/myNet）与本人录入的支出（created_by === userId），
//    绝不导出其他成员的成员行/净额/份额、邀请码、全组结清历史。
//  - 可用性如实：账本加载失败时全部类别禁用并报错；群组接口不存在
//    （非 localdev 404）时该类别置灰注明不可用；唯一永久置灰类别是
//    files——未配置外部钱包网络回单与附件二进制 localdev 确实取不到。
//    其余本地真实存在的数据全部可真实导出：账本内的对账单关联
//    （statementLinks）、个人电子钱包（wallet：EWALLET_KINDS 账户 +
//    accountMatch 两腿流水）、分类规则（rules/exactRules + 账本顶层
//    disabledRules 启停标记，与分类页/分类器同一存储约定）、Scout 真实
//    用量（账本顶层 scout.entries，dist/scout.js readScout 同一宽容读取）。
//
// 下载时授权复核（freshness）：doExport 在生成文件之前对 LIVE 服务端
// 重新取数并复核授权，绝不导出陈旧缓存——
//  - GET /api/auth/verify：会话服务端有效性（浏览器令牌未变但服务端
//    已过期/吊销 → 401 → 拒绝导出，双语报错，控件恢复可用，重新登录后
//    重试即成功）；响应的 userId 是服务端权威身份，群组投影独占使用
//    （本地 currentUser/store 快照可能滞后）——缺失或与本地身份不一致
//    且勾选了群组 → 整单拒绝（error.identity），绝不按旧身份串导；
//  - GET /api/ledger：新鲜权威账本（服务端为准，本地镜像不参与）；
//  - 仅当所选类别含 groups 时：GET /api/groups + 逐组 GET /api/groups/:id
//    重验当前成员身份/权限（被移出群组 → 403 → 整单拒绝并如实报错，
//    绝不导出旧缓存里的群组数据）；只选个人账本类别时不发任何群组请求。
//  - GET /api/auth/config：结账（注销）能力只读展示。
//  所有复核请求走同一 apiGet（AbortController + identityKey 双守卫），
//  dispose/身份切换即中止；失败后 ui.exporting 复位，重试可用。
//
// 导出格式：
//  - CSV：BOM + CRLF + 全单元格双引号转义（引号翻倍）+ 公式注入前缀
//    （与 compat-legacy.js:3995 csvCell 同款语义，独立实现不改它）。
//    多类别一个文件、分节（section 行 + 表头行），表头随语言。
//  - JSON：稳定带版本的文档化 schema（见 EXPORT_SCHEMA 注释）。字段名
//    与 qingzhang-backup v2（server-ledger-validate.mjs / dist/import-
//    batches.js）对齐：transactions/accounts/categories/budgets/
//    importBatches/statementLinks 沿用备份字段名与语义（amount 主单位、
//    预算 amountCents 整数分）；有意不复用 format:'qingzhang-backup'
//    标记——本导出是白名单投影（丢字段），不是可回导的完整备份，用
//    独立 format+schemaVersion 防止被误当完整备份导入。
//
// 白名单投影（每类别显式枚举字段，未知字段一律丢弃；凭据/卡号/raw
// 不透明嵌套一律不出现）：见 PROJECTIONS。数组内非字符串项、对象值
// 一律丢弃（只允许标量与字符串数组）。
//
// 跨用户隔离（任何竞态下不串数据）：
//  - 所有取数/缓存按 identityKey = userId + 会话令牌 键控；
//  - 每次 fetch 携带 AbortController；身份变化（切用户/会话过期/换
//    令牌）或 dispose() → abort 全部在途请求 + 作废 token + 清空缓存；
//  - 响应落地前与导出前都重验 identityKey（响应可能在身份切换后才到，
//    AbortController 之外再加身份守卫双保险）；
//  - render(root) 每次调用先检查身份，变化即清缓存重取（宿主重渲染 =
//    刷新语义，服务端权威重取，API 改动后 render 即见新数据）。
//
// i18n：全部 UI 文案 zh/en 自包含于 STRINGS（不改 i18n.js）；语言每次
// render/导出时经 window.QingZhangI18n.lang() 求值（app 的 active-locale
// 机制），宿主切语言后重 render 即生效。用户数据（商户/备注/分类名）
// 原样导出，不翻译。
//
// §7 零相对依赖：不 import 兄弟模块；依赖来自 window.QingZhang* 与 context。
// =========================================================

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function lang() {
  const T = host().QingZhangI18n;
  return T && typeof T.lang === 'function' && T.lang() === 'en' ? 'en' : 'zh';
}
function storeOf(context) {
  if (context && context.store) return context.store;
  const holder = host().QingZhangHzAppRouter;
  return (holder && holder.store) || null;
}
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ---------- 自包含双语文案（{param} 插值；不写入全局 i18n 字典） ----------
export const STRINGS = {
  zh: {
    'title': '你的数据',
    'lead': '你放进清账的数据都可以带走。',
    'download.title': '下载副本',
    'download.note': '选择要包含的内容。群组只包含你自己的成员信息与录入的支出，不含其他成员的私人数据。',
    'refresh': '刷新',
    'loading': '正在读取你的数据…',
    'cat.transactions': '交易记录',
    'cat.transactions.note': '收入、支出、转账与余额调整（含待核对）',
    'cat.accounts': '账户',
    'cat.accounts.note': '含已归档账户；不含银行卡号',
    'cat.categories': '分类',
    'cat.categories.note': '收支分类（单层，具体分类名）',
    'cat.budgets': '预算',
    'cat.budgets.note': '月度分类预算（整数分）；月份与所选时间范围有交集即导出',
    'cat.imports': '导入批次',
    'cat.imports.note': '每批导入的批次信息与交易 ID 引用（按导入时间过滤）',
    'cat.statementLinks': '对账单关联',
    'cat.statementLinks.note': '交易与对账单行的关联元数据（按创建时间过滤；不含指纹与快照原文）',
    'cat.groups': '群组（仅我的部分）',
    'cat.groups.note': '我的角色与净额、我录入的支出；不含其他成员数据',
    'cat.rules': '分类规则',
    'cat.rules.note': '商户与关键词规则（含启用/停用状态）；与日期无关的现行配置',
    'cat.scout': 'Scout 用量记录',
    'cat.scout.note': '本地账本 scout 段的真实用量流水（整数分，按日期过滤）',
    'cat.wallet': '个人电子钱包',
    'cat.wallet.note': '微信/支付宝/电子钱包账户与相关流水（转账两腿都含，按日期过滤）',
    'cat.files': '小票与文件',
    'cat.files.note': '未配置外部钱包网络回单与附件二进制：本地环境无法获取，无内容可导出',
    'count.entries': '{n} 条',
    'count.accounts': '{n} 个账户（含 {archived} 个已归档）',
    'count.budgets': '{n} 条预算',
    'count.imports': '{n} 批导入',
    'count.links': '{n} 条关联',
    'count.groups': '{n} 个群组',
    'count.rules': '{n} 条规则',
    'count.scout': '{n} 条用量',
    'count.wallet': '{n} 个钱包账户 · {entries} 笔流水',
    'count.zero': '0 条',
    'unavailable.groups': '群组接口不可用',
    'unavailable.ledger': '账本尚未读取',
    'meta.undated': '账户、分类与分类规则是与日期无关的现行配置，按全量导出，不受时间范围影响。',
    'cache.title': '在这台设备上缓存个人账本',
    'cache.note': '开启后，这台设备会用加密形式保存你的个人账本副本，下次打开更快；解密密钥只在联网校验后于内存中使用，绝不落盘。此开关只作用于个人账本的持久加密缓存。账户共享页会在当前标签页短暂保留账户概览（账户名与显示用余额）以便刷新时先展示，原始交易明细不保存，关闭标签页即清除，不受此开关影响。',
    'cache.on': '已开启：仅本设备、仅你的个人账本。',
    'cache.off': '已关闭：这台设备不保留账本副本。',
    'cache.unavailable': '当前会话不可用（仅云端登录的个人账本可开启；本地开发与本地模式不提供设备缓存）。',
    'cache.disabledServer': '服务端未开放设备缓存密钥，暂无法开启；账本功能不受影响。',
    'cache.clear': '关闭开关会立即清除这台设备上的缓存副本。',
    'close.title': '结账（注销账号）',
    'close.unavailable': '当前服务端未开放自助注销账号（accountDeletion=false 或未启用），此处仅如实展示状态。',
    'close.unknown': '无法读取服务端注销能力（/api/auth/config），状态未知。',
    'close.session': '注销账号只向外部登录的云端账号开放；当前会话（本地开发/未登录/身份不明）不显示注销入口。',
    'close.link': '前往云端页面注销账号（历史页面 app-legacy.html）',
    'close.linkNote': '注销在历史云端页面完成：需要输入当前密码，并输入“注销账号”确认；本页不会执行注销。',
    'close.note': '只读状态展示：本面板不会执行结账/注销等破坏性操作。',
    'format': '格式',
    'format.csv': '表格（CSV）',
    'format.json': '结构化 JSON',
    'format.csv.hint': '一个 CSV 文件按类别分节，可用任意表格软件打开。',
    'format.json.hint': '带版本号的结构化文档（schema qingzhang-data-export v1），字段与清账备份 v2 对齐。',
    'range': '时间范围',
    'range.all': '全部时间',
    'range.month': '本月',
    'range.year': '今年',
    'range.custom': '自定义',
    'range.from': '从',
    'range.to': '到',
    'range.note': '时间范围作用于交易、群组支出、Scout 用量与钱包流水（按日期）、导入批次（按导入时间）、对账单关联（按创建时间）与预算（月份与范围有交集即导出）；账户、分类与分类规则是与日期无关的现行配置，按全量导出。',
    'range.invalid': '开始日期不能晚于结束日期。',
    'export': '生成并下载',
    'export.busy': '正在准备…',
    'export.done': '已导出：{name}',
    'error.empty': '请至少选择一个有数据的类别。',
    'error.norows': '所选类别在当前时间范围内没有可导出的数据。',
    'error.expired': '登录已过期，请重新登录后再导出。',
    'error.noauth': '未登录或无法取得会话凭据，请先登录。',
    'error.network': '网络错误，无法读取数据，请重试。',
    'error.server': '读取数据失败（HTTP {status}），请稍后重试。',
    'error.groups': '群组数据读取失败：{message}',
    'error.membership': '你已不再是该群组的成员，群组数据未导出；请刷新后重试。',
    'error.identity': '无法核实当前登录身份，群组数据未导出；请刷新或重新登录后重试。',
    'error.blob': '当前环境不支持文件下载。',
    'error.retry': '重试',
    'privacy': '导出只包含白名单字段：不含密码、令牌、会话密钥、银行卡号或原始导入内容。',
    'csv.section': '类别',
    'csv.col.section': '类别',
    'csv.col.id': 'ID',
    'csv.col.date': '日期',
    'csv.col.time': '时间',
    'csv.col.merchant': '商户',
    'csv.col.amount': '金额',
    'csv.col.currency': '币种',
    'csv.col.flow': '收支类型',
    'csv.col.category': '分类',
    'csv.col.parent': '父分类',
    'csv.col.account': '账户',
    'csv.col.accountId': '账户ID',
    'csv.col.targetAccount': '目标账户',
    'csv.col.targetAccountId': '目标账户ID',
    'csv.col.targetAmount': '转入金额',
    'csv.col.targetCurrency': '目标币种',
    'csv.col.tags': '标签',
    'csv.col.source': '来源',
    'csv.col.confirmed': '已核对',
    'csv.col.note': '备注',
    'csv.col.name': '名称',
    'csv.col.kind': '类型',
    'csv.col.openingBalance': '期初余额',
    'csv.col.openingDate': '期初日期',
    'csv.col.hidden': '已归档',
    'csv.col.label': '标签',
    'csv.col.color': '颜色',
    'csv.col.order': '排序',
    'csv.col.description': '说明',
    'csv.col.keywords': '关键词',
    'csv.col.month': '月份',
    'csv.col.categoryId': '预算分类',
    'csv.col.amountCents': '金额（分）',
    'csv.col.importedAt': '导入时间',
    'csv.col.undoneAt': '撤回时间',
    'csv.col.transactionIds': '交易ID列表',
    'csv.col.transactionId': '交易ID',
    'csv.col.statementId': '对账单行ID',
    'csv.col.documentKey': '对账单文档键',
    'csv.col.lineKey': '对账单行键',
    'csv.col.decision': '关联决策',
    'csv.col.createdAt': '创建时间',
    'csv.col.updatedAt': '更新时间',
    'csv.col.ruleKind': '规则类型',
    'csv.col.match': '匹配内容',
    'csv.col.enabled': '已启用',
    'csv.col.balance': '当前余额',
    'csv.col.quotaCents': '额度（分）',
    'csv.col.usedCents': '已用（分）',
    'csv.col.groupId': '群组ID',
    'csv.col.groupName': '群组名',
    'csv.col.groupKind': '群组类型',
    'csv.col.myRole': '我的角色',
    'csv.col.myNet': '我的净额',
    'csv.col.description': '描述',
    'csv.col.paidByMe': '我代付',
    'csv.col.splitMode': '分账方式',
    'yes': '是',
    'no': '否',
    'exportname': 'qingzhang-your-data',
  },
  en: {
    'title': 'Your data',
    'lead': 'Everything you put into Coffer is yours to take with you.',
    'download.title': 'Download a copy',
    'download.note': 'Pick what to include. Groups only include your own membership and the expenses you entered, never other members\u2019 private data.',
    'refresh': 'Refresh',
    'loading': 'Reading your data\u2026',
    'cat.transactions': 'Transactions',
    'cat.transactions.note': 'Income, expenses, transfers and balance adjustments (incl. pending review)',
    'cat.accounts': 'Accounts',
    'cat.accounts.note': 'Includes archived accounts; card numbers are never exported',
    'cat.categories': 'Categories',
    'cat.categories.note': 'Income/expense categories (single tier, concrete names)',
    'cat.budgets': 'Budgets',
    'cat.budgets.note': 'Monthly category budgets (integer cents); a month is included when it overlaps the date range',
    'cat.imports': 'Import batches',
    'cat.imports.note': 'Batch metadata and transaction ID references per import (filtered by import time)',
    'cat.statementLinks': 'Statement links',
    'cat.statementLinks.note': 'Metadata linking entries to statement rows (filtered by creation time; no fingerprints or raw snapshots)',
    'cat.groups': 'Groups (my part only)',
    'cat.groups.note': 'My role and net balance, plus expenses I entered; no other members\u2019 data',
    'cat.rules': 'Sorting rules',
    'cat.rules.note': 'Merchant and keyword rules incl. enabled/disabled state; date-independent active configuration',
    'cat.scout': 'Scout usage log',
    'cat.scout.note': 'Real usage entries from the local ledger scout section (integer cents, filtered by date)',
    'cat.wallet': 'Personal e-wallets',
    'cat.wallet.note': 'WeChat/Alipay/e-wallet accounts and their entries (both transfer legs, filtered by date)',
    'cat.files': 'Receipts and files',
    'cat.files.note': 'Unconfigured external-wallet network receipts and receipt binaries cannot be fetched by this local environment; nothing to export',
    'count.entries': '{n} entries',
    'count.accounts': '{n} accounts ({archived} archived)',
    'count.budgets': '{n} budgets',
    'count.imports': '{n} batches',
    'count.links': '{n} links',
    'count.groups': '{n} groups',
    'count.rules': '{n} rules',
    'count.scout': '{n} usage entries',
    'count.wallet': '{n} wallet accounts · {entries} entries',
    'count.zero': '0 entries',
    'unavailable.groups': 'Groups API unavailable',
    'unavailable.ledger': 'Ledger not loaded yet',
    'meta.undated': 'Accounts, categories and sorting rules are date-independent active configuration; they are always exported in full, regardless of the date range.',
    'cache.title': 'Cache my personal ledger on this device',
    'cache.note': 'When enabled, this device keeps an encrypted copy of your personal ledger so the next visit opens faster. The decryption key is fetched online and used in memory only, never written to disk. This switch controls only the persistent encrypted cache of your personal ledger. The Shared books page briefly keeps an account overview (account names and display balances) within the current tab so refreshes can show it first; raw entry details are never stored, it is cleared when the tab closes, and it is not affected by this switch.',
    'cache.on': 'On: this device only, your personal ledger only.',
    'cache.off': 'Off: this device keeps no ledger copy.',
    'cache.unavailable': 'Not available for this session (only signed-in cloud personal ledgers can enable device caching; local development and local mode do not offer it).',
    'cache.disabledServer': 'The server does not offer a device-cache key right now; caching cannot be enabled. Your ledger works as usual.',
    'cache.clear': 'Turning this off immediately clears the cached copy on this device.',
    'close.title': 'Close your account',
    'close.unavailable': 'This server does not offer self-service account closing (accountDeletion=false or not enabled); shown here for transparency only.',
    'close.unknown': 'Could not read the server account-closing capability (/api/auth/config); status unknown.',
    'close.session': 'Account closing is only offered to externally signed-in cloud accounts; this session (local development / signed out / identity unclear) shows no closing entry.',
    'close.link': 'Close your account on the legacy cloud page (app-legacy.html)',
    'close.linkNote': 'Closing happens on the legacy cloud page: it asks for your current password and a typed confirmation. Nothing is deleted from this page.',
    'close.note': 'Read-only status: this panel never performs closing/deletion or any destructive operation.',
    'format': 'Format',
    'format.csv': 'Spreadsheet (CSV)',
    'format.json': 'Structured JSON',
    'format.csv.hint': 'One CSV file with a section per category. Opens in any spreadsheet app.',
    'format.json.hint': 'Versioned structured document (schema qingzhang-data-export v1); field names align with the qingzhang-backup v2 ledger format.',
    'range': 'Date range',
    'range.all': 'Everything',
    'range.month': 'This month',
    'range.year': 'This year',
    'range.custom': 'Custom',
    'range.from': 'From',
    'range.to': 'To',
    'range.note': 'The date range applies to transactions, group expenses, Scout usage and wallet entries (by date), import batches (by import time), statement links (by creation time) and budgets (a month qualifies when it overlaps the range); accounts, categories and sorting rules are date-independent active configuration exported in full.',
    'range.invalid': 'The start date must not be after the end date.',
    'export': 'Prepare my download',
    'export.busy': 'Preparing\u2026',
    'export.done': 'Exported: {name}',
    'error.empty': 'Select at least one category that has data.',
    'error.norows': 'The selected categories have no data in the current date range.',
    'error.expired': 'Your login has expired. Sign in again before exporting.',
    'error.noauth': 'Not signed in or no session credentials available. Sign in first.',
    'error.network': 'Network error while reading your data. Please retry.',
    'error.server': 'Failed to read your data (HTTP {status}). Please retry later.',
    'error.groups': 'Failed to read group data: {message}',
    'error.membership': 'You are no longer a member of this group; its data was not exported. Refresh and try again.',
    'error.identity': 'Could not confirm your signed-in identity; group data was not exported. Refresh or sign in again, then retry.',
    'error.blob': 'File downloads are not supported in this environment.',
    'error.retry': 'Retry',
    'privacy': 'Exports contain allowlisted fields only: no passwords, tokens, session keys, card numbers or raw import payloads.',
    'csv.section': 'Category',
    'csv.col.section': 'Category',
    'csv.col.id': 'ID',
    'csv.col.date': 'Date',
    'csv.col.time': 'Time',
    'csv.col.merchant': 'Merchant',
    'csv.col.amount': 'Amount',
    'csv.col.currency': 'Currency',
    'csv.col.flow': 'Flow',
    'csv.col.category': 'Category',
    'csv.col.parent': 'Parent category',
    'csv.col.account': 'Account',
    'csv.col.accountId': 'Account ID',
    'csv.col.targetAccount': 'Target account',
    'csv.col.targetAccountId': 'Target account ID',
    'csv.col.targetAmount': 'Target amount',
    'csv.col.targetCurrency': 'Target currency',
    'csv.col.tags': 'Tags',
    'csv.col.source': 'Source',
    'csv.col.confirmed': 'Confirmed',
    'csv.col.note': 'Note',
    'csv.col.name': 'Name',
    'csv.col.kind': 'Kind',
    'csv.col.openingBalance': 'Opening balance',
    'csv.col.openingDate': 'Opening date',
    'csv.col.hidden': 'Archived',
    'csv.col.label': 'Label',
    'csv.col.color': 'Colour',
    'csv.col.order': 'Order',
    'csv.col.description': 'Description',
    'csv.col.keywords': 'Keywords',
    'csv.col.month': 'Month',
    'csv.col.categoryId': 'Budget category',
    'csv.col.amountCents': 'Amount (cents)',
    'csv.col.importedAt': 'Imported at',
    'csv.col.undoneAt': 'Undone at',
    'csv.col.transactionIds': 'Transaction IDs',
    'csv.col.transactionId': 'Transaction ID',
    'csv.col.statementId': 'Statement row ID',
    'csv.col.documentKey': 'Statement document key',
    'csv.col.lineKey': 'Statement line key',
    'csv.col.decision': 'Link decision',
    'csv.col.createdAt': 'Created at',
    'csv.col.updatedAt': 'Updated at',
    'csv.col.ruleKind': 'Rule kind',
    'csv.col.match': 'Match',
    'csv.col.enabled': 'Enabled',
    'csv.col.balance': 'Current balance',
    'csv.col.quotaCents': 'Quota (cents)',
    'csv.col.usedCents': 'Used (cents)',
    'csv.col.groupId': 'Group ID',
    'csv.col.groupName': 'Group name',
    'csv.col.groupKind': 'Group kind',
    'csv.col.myRole': 'My role',
    'csv.col.myNet': 'My net balance',
    'csv.col.paidByMe': 'Paid by me',
    'csv.col.splitMode': 'Split mode',
    'yes': 'Yes',
    'no': 'No',
    'exportname': 'qingzhang-your-data',
  },
};
function tr(key, params) {
  const dict = STRINGS[lang()] || STRINGS.zh;
  let text = dict[key] != null ? dict[key] : (STRINGS.zh[key] != null ? STRINGS.zh[key] : key);
  if (params) for (const k of Object.keys(params)) text = text.split('{' + k + '}').join(String(params[k]));
  return text;
}

// ---------- 结账（注销账号）安全入口 ----------
// 唯一给出链接的组合：新鲜 /api/auth/config accountDeletion===true，且
// 当前会话是外部认证的云端用户（非 localdev、非未登录、身份明确）。
// 链接指向同源历史云端页 app-legacy.html（server/static.mjs 直接服务 dist/），
// 查询显式意图 ?intent=delete-account + 锚点 #deleteAccount（app.js init 末尾
// 的意图处理复核能力/用户/外部认证后才打开既有密码+输入确认编辑器）。
// 其余一切组合（能力 false/未知/缺席、localdev 会话、未登录、外部认证状态
// 不明）保持只读状态展示，绝不出现链接，也绝不发出 DELETE。
export const CLOSE_ACCOUNT_HREF = '/app-legacy.html?intent=delete-account#deleteAccount';
// capability=null（config 不可读）→ unknown；available=false → unavailable；
// available=true 但会话不是「外部认证的云端用户」（config.localdev!==true
// 且 required===true 且 cloud===true，且外部认证 currentUser 有真实 id、
// 无 localdev 会话）→ unavailable（close.session）。任何分支都不执行注销。
export function closeAccountEntry(capability, user) {
  if (!capability) return { status: 'unknown', key: 'close.unknown', link: false };
  if (!capability.available) return { status: 'unavailable', key: 'close.unavailable', link: false };
  const config = capability.config;
  const externalCloud = config?.localdev !== true && config?.required === true && config?.cloud === true;
  if (!externalCloud || !user?.id) return { status: 'unavailable', key: 'close.session', link: false };
  return { status: 'available', key: 'close.linkNote', link: true };
}

// ---------- 白名单投影（导出字段显式枚举；未知字段/凭据/不透明嵌套丢弃） ----------
// 字段名与 qingzhang-backup v2 对齐（server-ledger-validate.mjs 同名列）。
// 每字段声明类型：'string' | 'number' | 'boolean' | 'string[]'；
// 类型不符或值缺席（undefined/null）→ 该字段不出现在导出行里。
// 绝不投影：raw（原始导入不透明对象）、cardNumber（卡号）、holdingPolicies
// （嵌套对象）、password/token/secret 等任何凭据字段、以及一切未列出字段。
export const PROJECTIONS = {
  transactions: {
    id: 'string', date: 'string', time: 'string', merchant: 'string',
    amount: 'number', currency: 'string', flow: 'string',
    // 单层分类：只导出具体分类名 category；旧一级 parent 不再导出。
    category: 'string',
    account: 'string', accountId: 'string',
    targetAccount: 'string', targetAccountId: 'string',
    targetAmount: 'number', targetCurrency: 'string',
    tags: 'string[]', source: 'string', confirmed: 'boolean',
    note: 'string', externalId: 'string', importBatchId: 'string',
  },
  accounts: {
    id: 'string', name: 'string', currency: 'string', kind: 'string',
    openingBalance: 'number', openingDate: 'string', hidden: 'boolean',
  },
  categories: {
    label: 'string', flow: 'string', color: 'string',
    order: 'number', hidden: 'boolean', description: 'string', keywords: 'string[]',
    // 分类图标（自动 = 无字段）：三种有界格式的唯一规范化权威在
    // hz-ui/coffer-local-core.js normalizeCategoryIcon，导入边界已清洗；
    // 导出只透传字符串，让 JSON 备份/恢复往返保真。CSV 有意不加列：
    // 图标文本/base64 会撑爆单元格，且既有 CSV 导入不解析该列。
    icon: 'string',
  },
  budgets: {
    month: 'string', categoryId: 'string', currency: 'string', amountCents: 'number',
  },
  // 导入批次只导出批次头 + 交易 ID 引用（dist/import-batches.js record 的
  // id/label/importedAt/transactionIds/undoneAt）；createdAccounts/
  // openingChanges/statementLinks 等嵌套快照有意不导出（账户/关联已各自
  // 成类，避免重复与不透明膨胀）。
  importBatches: {
    id: 'string', label: 'string', importedAt: 'string', undoneAt: 'string',
    transactionIds: 'string[]',
  },
  // 真实 schema = dist/statement-links.js createLink 的白名单子集：
  // id/documentKey/lineKey/transactionId/decision/kind/createdAt。
  // fingerprint（实质字段指纹）、rowSignature（原始行签名）与 snapshot
  // （业务快照原文）一律不导出——它们是敏感的原始载荷/校验材料。
  // 旧形状 {statementId} 仅作为历史数据兼容读取（真实账本不存在该字段）。
  statementLinks: {
    id: 'string', transactionId: 'string', statementId: 'string',
    documentKey: 'string', lineKey: 'string', decision: 'string', kind: 'string',
    createdAt: 'string',
  },
  // 分类规则：账本 rules（关键词）与 exactRules（完整商户名）字典 +
  // 顶层 disabledRules 启停标记（dist/classifier.js ruleEnabled /
  // coffer-local-core.js isRuleDisabled 同一判定：bucket[key]===true
  // 且 own-property 才算停用；缺席 = 全部启用）。不另建平行存储。
  rules: {
    ruleKind: 'string', match: 'string', category: 'string', enabled: 'boolean',
  },
  // Scout 用量：dist/scout.js readEntry 的合法行（id/date/amountCents/
  // note/createdAt/updatedAt；amountCents 正整数分）。额度上下文在
  // buildJson 的 meta.scout（currency/quotaCents/usedCents）。
  scoutEntries: {
    id: 'string', date: 'string', amountCents: 'number', note: 'string',
    createdAt: 'string', updatedAt: 'string',
  },
};
// 个人电子钱包账户：accounts 投影 + 当前余额（L.balances 语义，主单位）。
export const WALLET_ACCOUNT_PROJECTION = { ...PROJECTIONS.accounts, balance: 'number' };
// 群组：只导出当前用户可见的「我的」字段。members/net/settlePath/
// inviteCode/他人份额一律不投影。myExpenses = created_by === 本人 的支出行。
export const GROUP_PROJECTION = { id: 'string', name: 'string', kind: 'string', currency: 'string', myRole: 'string', myNet: 'number' };
export const GROUP_EXPENSE_PROJECTION = {
  id: 'string', groupId: 'string', date: 'string', description: 'string',
  amount: 'number', currency: 'string', paidByMe: 'boolean', splitMode: 'string',
};

export const CATEGORY_IDS = ['transactions', 'accounts', 'categories', 'budgets', 'imports', 'statementLinks', 'groups', 'rules', 'scout', 'wallet'];
// 新增可选类别（rules/scout/wallet）：真实存在、可勾选，但默认不勾选——
// 默认导出内容与 v1 完全一致，勾选后才进入导出（可选语义）。
export const OPTIONAL_CATEGORY_IDS = ['rules', 'scout', 'wallet'];
export const DEFAULT_SELECTED_CATEGORY_IDS = CATEGORY_IDS.filter(id => !OPTIONAL_CATEGORY_IDS.includes(id));
// localdev 确实取不到的数据：未配置外部钱包网络回单 + 附件二进制文件。
// 如实置灰（不可勾选、不出现在导出里）。其余本地存在的数据一律真实导出。
export const UNAVAILABLE_CATEGORIES = ['files'];

function projectRow(row, projection) {
  const out = {};
  if (!row || typeof row !== 'object' || Array.isArray(row)) return out;
  for (const field of Object.keys(projection)) {
    const value = row[field];
    if (value === undefined || value === null) continue;
    const type = projection[field];
    if (type === 'string' && typeof value === 'string') out[field] = value;
    else if (type === 'number' && typeof value === 'number' && Number.isFinite(value)) out[field] = value;
    else if (type === 'boolean' && typeof value === 'boolean') out[field] = value;
    else if (type === 'string[]' && Array.isArray(value)) {
      const items = value.filter(item => typeof item === 'string');
      if (items.length) out[field] = items;
    }
    // 类型不符（对象/函数/混合数组等）→ 丢弃，绝不 JSON 化不透明嵌套。
  }
  return out;
}

// ---------- 时间范围 ----------
export function resolveRange(preset, custom, anchor = today()) {
  if (preset === 'month') return { from: `${anchor.slice(0, 7)}-01`, to: anchor };
  if (preset === 'year') return { from: `${anchor.slice(0, 4)}-01-01`, to: anchor };
  if (preset === 'custom') {
    const from = /^\d{4}-\d{2}-\d{2}$/.test(custom?.from || '') ? custom.from : '';
    const to = /^\d{4}-\d{2}-\d{2}$/.test(custom?.to || '') ? custom.to : '';
    return { from, to };
  }
  return { from: '', to: '' };
}
function inRange(date, range) {
  const value = String(date || '').slice(0, 10);
  if (!value) return !range.from && !range.to; // 无日期的行只在全量范围导出
  if (range.from && value < range.from) return false;
  if (range.to && value > range.to) return false;
  return true;
}
// 预算月份（dist/budgets.js：YYYY-MM）与所选范围求交集：该月首日 ≤ to
// 且该月末日 ≥ from 即命中；范围开放端不限制对应方向。
function monthEnd(month) {
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7));
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}
export function monthInRange(month, range) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ''))) return !range.from && !range.to;
  if (range.to && `${month}-01` > range.to) return false;
  if (range.from && monthEnd(month) < range.from) return false;
  return true;
}

// ---------- 个人电子钱包（与 pages/wallet/index.js + shared/ledger-rules.cjs 同语义） ----------
// §7 零相对依赖：不 import 兄弟模块；宿主已加载 QingZhangLedger 时直接复用
// 其 accountMatch/balances/flowOf（单一权威实现），缺席时用下方逐字同形的
// 本地实现兜底（与 dist/shared/ledger-rules.cjs 保持一致，改动须同步）。
const EWALLET_KINDS = new Set(['微信', '支付宝', '电子钱包']);
function ledgerRules() {
  const L = host().QingZhangLedger;
  return L && typeof L.accountMatch === 'function' && typeof L.balances === 'function' && typeof L.flowOf === 'function' ? L : null;
}
function flowOfLocal(t) { return t.flow || (t.category === '转账' ? 'transfer' : Number(t.amount) > 0 ? 'income' : 'expense'); }
// shared/ledger-rules.cjs accountMatch 逐字同形：id 权威（有 id 绝不回退），
// 无 id 旧行按 名称+币种 回退；转账两腿都算（targetCurrency||currency）。
function accountMatchLocal(txn, account) {
  if (!txn || !account || !account.id) return false;
  const currency = account.currency || 'CNY';
  if (txn.accountId) { if (txn.accountId === account.id) return true; }
  else if (txn.account === account.name && (txn.currency || 'CNY') === currency) return true;
  if (txn.targetAccountId) { if (txn.targetAccountId === account.id) return true; }
  else if (txn.targetAccount && txn.targetAccount === account.name && (txn.targetCurrency || txn.currency || 'CNY') === currency) return true;
  return false;
}
// shared/ledger-rules.cjs balances/balanceEvents 逐字同形（整数分累计；
// 转账两腿各按自身腿金额记一次；openingDate 晚于 asOf 的期初不计）。
function balancesLocal(accounts, transactions, asOf = '9999-12-31') {
  const cents = n => Math.round(Number(n || 0) * 100);
  const byId = new Map(), byName = new Map(), events = [];
  const index = (map, key, i) => { if (!map.has(key)) map.set(key, []); map.get(key).push(i); };
  accounts.forEach((a, i) => { index(byId, a.id, i); index(byName, a.name, i); });
  const add = (t, id, name, currency, amount) => {
    for (const i of (id ? byId.get(id) : byName.get(name)) || []) {
      if (accounts[i].currency === currency) events.push({ date: t.date, index: i, cents: cents(amount) });
    }
  };
  for (const t of transactions) {
    add(t, t.accountId, t.account, t.currency, t.amount);
    if (flowOfLocal(t) === 'transfer') add(t, t.targetAccountId, t.targetAccount, t.targetCurrency || t.currency, t.targetAmount ?? Math.abs(t.amount));
  }
  const values = accounts.map(a => a.openingDate && a.openingDate > asOf ? 0 : cents(a.openingBalance));
  for (const event of events) if (!(event.date > asOf)) values[event.index] += event.cents;
  return accounts.map((a, i) => ({ ...a, balance: values[i] / 100 }));
}
// 钱包导出集合：可见（未归档）且 kind ∈ EWALLET_KINDS；余额按全量账本
// 计算（与钱包页一致，不折算不跨币加总）；流水 = 与任一钱包账户
// accountMatch 的交易（转账两腿；单记录转账只出一行），再按用户时间范围过滤。
export function buildWalletExport(ledger, range) {
  const accounts = Array.isArray(ledger?.accounts) ? ledger.accounts.filter(a => a && typeof a === 'object') : [];
  const transactions = Array.isArray(ledger?.transactions) ? ledger.transactions.filter(t => t && typeof t === 'object') : [];
  const L = ledgerRules();
  const match = L ? L.accountMatch : accountMatchLocal;
  const withBalance = L ? L.balances(accounts, transactions, today()) : balancesLocal(accounts, transactions, today());
  const visible = withBalance.filter(a => !a.hidden && EWALLET_KINDS.has(a.kind));
  return {
    accounts: visible.map(a => projectRow(a, WALLET_ACCOUNT_PROJECTION)),
    entries: transactions
      .filter(t => visible.some(a => match(t, a)) && inRange(t.date, range))
      .map(t => projectRow(t, PROJECTIONS.transactions)),
  };
}

// ---------- 分类规则（账本 rules/exactRules + disabledRules，含启停态） ----------
function ruleDisabled(ledger, kind, match) {
  const bucket = ledger?.disabledRules?.[kind];
  return Boolean(bucket && Object.prototype.propertyIsEnumerable.call(bucket, match) && bucket[match] === true);
}
export function buildRulesExport(ledger) {
  const rows = [];
  for (const [kind, dictionary] of [['merchant', ledger?.exactRules], ['keyword', ledger?.rules]]) {
    if (!dictionary || typeof dictionary !== 'object' || Array.isArray(dictionary)) continue;
    for (const match of Object.keys(dictionary)) {
      const category = dictionary[match];
      if (typeof category !== 'string') continue;
      rows.push(projectRow({ ruleKind: kind, match, category, enabled: !ruleDisabled(ledger, kind, match) }, PROJECTIONS.rules));
    }
  }
  return rows;
}

// ---------- Scout 真实用量（dist/scout.js readScout 同一宽容读取，逐字同形） ----------
const SCOUT_MAX_AMOUNT_CENTS = 1e14;
const SCOUT_MAX_ENTRY_ID = 120;
const SCOUT_MAX_NOTE = 2000;
const SCOUT_ISO_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
function scoutReadEntry(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  if (typeof item.id !== 'string' || !item.id || item.id.length > SCOUT_MAX_ENTRY_ID) return null;
  if (typeof item.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) return null;
  const probe = new Date(item.date + 'T00:00:00Z');
  if (Number.isNaN(probe.getTime()) || probe.toISOString().slice(0, 10) !== item.date) return null;
  if (!Number.isSafeInteger(item.amountCents) || item.amountCents <= 0 || item.amountCents >= SCOUT_MAX_AMOUNT_CENTS) return null;
  if (typeof item.createdAt !== 'string' || !SCOUT_ISO_TIME_PATTERN.test(item.createdAt)) return null;
  const entry = { id: item.id, date: item.date, amountCents: item.amountCents, note: typeof item.note === 'string' && item.note.length <= SCOUT_MAX_NOTE ? item.note : '', createdAt: item.createdAt };
  if (typeof item.updatedAt === 'string' && SCOUT_ISO_TIME_PATTERN.test(item.updatedAt)) entry.updatedAt = item.updatedAt;
  return entry;
}
export function readScoutSection(ledger) {
  const raw = ledger && typeof ledger === 'object' && !Array.isArray(ledger) ? ledger.scout : null;
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const quota = Number.isSafeInteger(source.quotaCents) && source.quotaCents >= 0 && source.quotaCents < SCOUT_MAX_AMOUNT_CENTS ? source.quotaCents : null;
  const rawEntries = Array.isArray(source.entries) ? source.entries : [];
  const byId = new Map();
  for (const item of rawEntries) {
    const entry = scoutReadEntry(item);
    if (!entry) continue;
    byId.set(entry.id, entry); // 同 id 去重（后写覆盖先写，保留首次位置）。
  }
  const entries = [...byId.values()].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 :
    a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 :
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return { currency: 'CNY', quotaCents: quota, entries };
}

// ---------- 选择与投影（导出内容唯一入口，UI 与测试共用） ----------
// selection: { categories:[id], range:{from,to} }
// data: { ledger, groups:[{group投影源, expenses:[原始detail支出行]}], userId }
// 返回 { transactions, accounts, categories, budgets, importBatches,
//        statementLinks, groups:[{…group, myExpenses:[…]}],
//        rules, scoutEntries, wallet:{accounts,entries} }（仅所选类别）。
// 时间语义：transactions/群组支出/scoutEntries/wallet.entries 按 date；
// importBatches 按 importedAt；statementLinks 按 createdAt；budgets 按
// 月份交集；accounts/categories/rules 是无日期的现行配置，全量导出。
export function buildExportData(selection, data) {
  const chosen = new Set((selection.categories || []).filter(id => CATEGORY_IDS.includes(id)));
  const range = selection.range || { from: '', to: '' };
  const ledger = data.ledger || {};
  const out = {};
  if (chosen.has('transactions')) {
    out.transactions = (Array.isArray(ledger.transactions) ? ledger.transactions : [])
      .filter(row => inRange(row?.date, range))
      .map(row => projectRow(row, PROJECTIONS.transactions));
  }
  if (chosen.has('accounts')) out.accounts = (Array.isArray(ledger.accounts) ? ledger.accounts : []).map(row => projectRow(row, PROJECTIONS.accounts));
  if (chosen.has('categories')) out.categories = (Array.isArray(ledger.categories) ? ledger.categories : []).map(row => projectRow(row, PROJECTIONS.categories));
  if (chosen.has('budgets')) {
    out.budgets = (Array.isArray(ledger.budgets) ? ledger.budgets : [])
      .filter(row => monthInRange(row?.month, range))
      .map(row => projectRow(row, PROJECTIONS.budgets));
  }
  if (chosen.has('imports')) {
    out.importBatches = (Array.isArray(ledger.importBatches) ? ledger.importBatches : [])
      .filter(row => inRange(String(row?.importedAt || '').slice(0, 10), range))
      .map(row => projectRow(row, PROJECTIONS.importBatches));
  }
  if (chosen.has('statementLinks')) {
    out.statementLinks = (Array.isArray(ledger.statementLinks) ? ledger.statementLinks : [])
      .filter(row => inRange(row?.createdAt, range))
      .map(row => projectRow(row, PROJECTIONS.statementLinks));
  }
  if (chosen.has('groups')) {
    const userId = data.userId || '';
    out.groups = (Array.isArray(data.groups) ? data.groups : [])
      // 没有真实 userId 时不导出任何群组支出（宁可少导绝不猜归属）。
      .filter(entry => entry && entry.group && entry.group.id)
      .map(entry => {
      const group = projectRow(entry.group, GROUP_PROJECTION);
      group.myExpenses = !userId ? [] : (Array.isArray(entry.expenses) ? entry.expenses : [])
        .filter(row => row && row.created_by === userId && inRange(row.date, range))
        .map(row => projectRow({
          id: row.id, groupId: group.id, date: row.date, description: row.description,
          amount: row.amount, currency: group.currency,
          paidByMe: row.paid_by === userId, splitMode: row.split_mode,
        }, GROUP_EXPENSE_PROJECTION));
          return group;
      });
  }
  if (chosen.has('rules')) out.rules = buildRulesExport(ledger);
  if (chosen.has('scout')) {
    out.scoutEntries = readScoutSection(ledger).entries
      .filter(entry => inRange(entry.date, range))
      .map(entry => projectRow(entry, PROJECTIONS.scoutEntries));
  }
  if (chosen.has('wallet')) out.wallet = buildWalletExport(ledger, range);
  return out;
}

// ---------- CSV（BOM + CRLF + 全引号 + 公式注入前缀，与 compat-legacy 同语义） ----------
export function csvCell(value) {
  let s = String(value ?? '');
  if (typeof value !== 'number' && /^[=+@\-\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}
// CSV 列顺序 = 投影字段声明顺序；表头经 tr('csv.col.*') 随语言。
const CSV_COLUMNS = {
  transactions: ['id', 'date', 'time', 'merchant', 'amount', 'currency', 'flow', 'category', 'account', 'accountId', 'targetAccount', 'targetAccountId', 'targetAmount', 'targetCurrency', 'tags', 'source', 'confirmed', 'note', 'externalId', 'importBatchId'],
  accounts: ['id', 'name', 'currency', 'kind', 'openingBalance', 'openingDate', 'hidden'],
  // categories 有意不加 icon 列：图标是 lucide slug / base64 PNG，会撑爆
  // 单元格且既有 CSV 导入不解析该列（加列会破坏导入往返）；icon 只走
  // JSON 导出与完整备份（PROJECTIONS.categories.icon）。
  categories: ['label', 'flow', 'color', 'order', 'hidden', 'description', 'keywords'],
  budgets: ['month', 'categoryId', 'currency', 'amountCents'],
  importBatches: ['id', 'label', 'importedAt', 'undoneAt', 'transactionIds'],
  statementLinks: ['id', 'transactionId', 'statementId', 'documentKey', 'lineKey', 'decision', 'kind', 'createdAt'],
  groups: ['id', 'name', 'kind', 'currency', 'myRole', 'myNet'],
  groupExpenses: ['id', 'groupId', 'date', 'description', 'amount', 'currency', 'paidByMe', 'splitMode'],
  rules: ['ruleKind', 'match', 'category', 'enabled'],
  scoutEntries: ['id', 'date', 'amountCents', 'note', 'createdAt', 'updatedAt'],
  walletAccounts: ['id', 'name', 'currency', 'kind', 'openingBalance', 'openingDate', 'hidden', 'balance'],
};
const CSV_HEADER_KEYS = { splitMode: 'csv.col.splitMode' };
function headerKey(field) { return CSV_HEADER_KEYS[field] || `csv.col.${field}`; }
function csvValue(field, value) {
  if (field === 'confirmed' || field === 'hidden' || field === 'paidByMe' || field === 'enabled') return value === true ? tr('yes') : value === false ? tr('no') : '';
  if (Array.isArray(value)) return value.join(';');
  return value ?? '';
}
export function buildCsv(exportData) {
  const lines = [];
  const section = (id, rows, columns, titleKey) => {
    if (!rows || !rows.length) return;
    lines.push([tr('csv.section'), tr(titleKey || `cat.${id}`)]);
    lines.push(columns.map(field => tr(headerKey(field))));
    for (const row of rows) lines.push(columns.map(field => csvValue(field, row[field])));
    lines.push([]);
  };
  section('transactions', exportData.transactions, CSV_COLUMNS.transactions);
  section('accounts', exportData.accounts, CSV_COLUMNS.accounts);
  section('categories', exportData.categories, CSV_COLUMNS.categories);
  section('budgets', exportData.budgets, CSV_COLUMNS.budgets);
  section('imports', exportData.importBatches, CSV_COLUMNS.importBatches, 'cat.imports');
  section('statementLinks', exportData.statementLinks, CSV_COLUMNS.statementLinks);
  section('groups', exportData.groups, CSV_COLUMNS.groups);
  if (Array.isArray(exportData.groups)) {
    const expenses = exportData.groups.flatMap(group => group.myExpenses || []);
    section('groupExpenses', expenses, CSV_COLUMNS.groupExpenses, 'cat.groups');
  }
  section('rules', exportData.rules, CSV_COLUMNS.rules);
  section('scout', exportData.scoutEntries, CSV_COLUMNS.scoutEntries, 'cat.scout');
  if (exportData.wallet && typeof exportData.wallet === 'object') {
    section('walletAccounts', exportData.wallet.accounts, CSV_COLUMNS.walletAccounts, 'cat.wallet');
    section('wallet', exportData.wallet.entries, CSV_COLUMNS.transactions, 'cat.wallet');
  }
  while (lines.length && lines[lines.length - 1].length === 0) lines.pop();
  return '\uFEFF' + lines.map(row => row.map(csvCell).join(',')).join('\r\n');
}

// ---------- JSON schema（稳定、带版本、在此文档化） ----------
// {
//   format: 'qingzhang-data-export',        // 固定标识（≠ qingzhang-backup：
//                                           // 白名单投影不是可回导完整备份）
//   schemaVersion: 2,                       // v2：statementLinks 真实字段、
//                                           // 预算/关联时间语义、rules/scout/
//                                           // wallet 类别与 meta（v1 冻结）
//   exportedAt: ISO8601,                    // 导出时刻
//   range: { from: 'YYYY-MM-DD'|'', to: …}, // 生效时间范围（''=不限）
//   categories: [所选类别 id],
//   meta: {                                 // 导出元数据（双语随 active locale）
//     undatedSections: ['accounts','categories','rules'], // 与日期无关的现行配置
//     undatedNote: string,                  // 上述配置全量导出的双语说明
//     dateSemantics: { transactions:'date', groupExpenses:'date',
//       scoutEntries:'date', walletEntries:'date', importBatches:'importedAt',
//       statementLinks:'createdAt', budgets:'month-intersection' },
//     scout?: { currency:'CNY', quotaCents:number|null, usedCents:number },
//                                           // 仅选 scout 时出现；usedCents 为
//                                           // 全量信封口径（跨月累计，非范围小计）
//   },
//   data: {                                 // 仅含所选类别键；行字段=PROJECTIONS
//     transactions: […], accounts: […], categories: […], budgets: […],
//     importBatches: […], statementLinks: […],
//     groups: [{ id,name,kind,currency,myRole,myNet, myExpenses:[…] }],
//     rules: [{ruleKind,match,category,enabled}],
//     scoutEntries: [{id,date,amountCents,note,createdAt,updatedAt?}],
//     wallet: { accounts:[…+balance], entries:[…transactions 投影] },
//   }
// }
// 金额语义与 qingzhang-backup v2 相同：transactions/accounts.amount、
// wallet.accounts.balance/openingBalance 为原币主单位数字；
// budgets.amountCents 为非负整数分；scoutEntries.amountCents 为正整数分
// （dist/scout.js）；groups.myNet/myExpenses.amount 为主单位（服务端
// groupDetail 已 cents/100）。导出单位在此文档化并被测试钉死。
export const EXPORT_FORMAT = 'qingzhang-data-export';
export const EXPORT_SCHEMA_VERSION = 2;
export function buildJson(selection, exportData, exportedAt = new Date().toISOString(), meta = {}) {
  const chosen = CATEGORY_IDS.filter(id => (selection.categories || []).includes(id));
  const document = {
    format: EXPORT_FORMAT,
    schemaVersion: EXPORT_SCHEMA_VERSION,
    exportedAt,
    range: { from: selection.range?.from || '', to: selection.range?.to || '' },
    categories: chosen,
    meta: {
      undatedSections: ['accounts', 'categories', 'rules'].filter(id => chosen.includes(id)),
      undatedNote: tr('meta.undated'),
      dateSemantics: {
        transactions: 'date', groupExpenses: 'date', scoutEntries: 'date', walletEntries: 'date',
        importBatches: 'importedAt', statementLinks: 'createdAt', budgets: 'month-intersection',
      },
      ...(meta.scout ? { scout: meta.scout } : {}),
    },
    data: exportData,
  };
  return document;
}

// ---------- 设备缓存开关（仅云端登录的个人账本可自愿开启） ----------
// 开关按用户命名空间存本机 localStorage（bootstrap 装配的 preference 实例
// 是唯一读写口）；关闭立即清除该设备缓存并广播其他标签。服务端未开放密钥
// （cache-key available:false / 401 / 网络失败）时如实展示不可开启，账本
// 功能不受影响。本面板不 import 缓存模块，经 window 装配面取实例。
function cachePreferenceOf(context) {
  if (context && context.cachePreference) return context.cachePreference;
  const preference = host().QingZhangHzLedgerCachePreference;
  return preference && typeof preference.isEnabled === 'function' && typeof preference.setEnabled === 'function' ? preference : null;
}
function cacheEligible(store) {
  const flags = store?.getSyncFlags?.() || {};
  const userId = flags.currentUserId || host().QingZhangAuth?.currentUser?.()?.id || null;
  return Boolean(flags.syncMode === 'cloud' && !flags.localDevMode && flags.authRequired && flags.authActive && userId);
}

// ---------- 面板 ----------
export function createPanel(context) {
  const store = storeOf(context);
  let disposed = false;
  let root = null;
  let identityKey = null;         // userId + 会话令牌（缓存/在途请求的身份键）
  let identityUserId = null;
  let fetchToken = 0;             // 每次取数递增；旧结果一律作废
  let loadingPromise = null;      // 在途 render/load 闭环（防重复发起）
  const controllers = new Set();  // 在途 AbortController
  const cleanups = [];
  const objectUrls = new Set();
  // 缓存严格随 identityKey 生命周期存在；身份变化/dispose 即清空。
  let cache = null;               // { ledger, groups, groupsError, revision }
  // 结账（注销）能力：每次 load 新鲜 GET /api/auth/config；null=未知。
  // 只读展示 + 安全入口判定（closeAccountEntry），绝不据此发起任何 DELETE。
  let closeCapability = null;     // { available: boolean, config: object } | null
  const ui = {
    status: 'idle',               // idle | loading | ready | error
    error: '',                    // 已翻译错误文案
    selected: new Set(DEFAULT_SELECTED_CATEGORY_IDS),
    format: 'csv',
    rangePreset: 'all',
    customFrom: '',
    customTo: '',
    exporting: false,
    notice: '',                   // 导出成功/失败提示（已翻译）
    cacheBusy: false,             // 设备缓存开关在途（在线取钥/清除）
    cacheServerUnavailable: false, // 服务端未开放密钥（如实展示，可重试）
  };

  function authHeadersFn() {
    // settings/index.js panelContext 注入的 authHeaders 优先（真实对象，
    // 内部转发 QingZhangHzAppLegacyAuthHeaders）；独立宿主（验收脚本直接
    // createPanel）回落全局装配。
    if (context && typeof context.authHeaders === 'function') return () => context.authHeaders();
    const fn = host().QingZhangHzAppLegacyAuthHeaders;
    return typeof fn === 'function' ? fn : null;
  }
  // 身份 = 会话令牌 + 该令牌对应的真实用户。userId 优先取 localdev
  // 当前会话用户（与令牌同源同刻切换）；store.currentUserId 是 bootstrap
  // 登录时写入的快照，同文档内切换用户后会滞后——只在没有 localdev
  // 会话可对照时（如 cloud 模式）才采信。绝不把上一个用户的 id 配上
  // 新令牌（那会让 identityKey 不变、缓存不清、群组支出归属过滤串人）。
  async function readIdentity() {
    const fn = authHeadersFn();
    let token = null;
    if (fn) {
      try { const headers = await fn(); token = headers && headers.Authorization ? String(headers.Authorization) : null; } catch { token = null; }
    }
    const flags = store?.getSyncFlags?.() || {};
    const cloud = !flags.localDevMode && flags.syncMode === 'cloud';
    const auth = cloud ? host().QingZhangAuth : ((context && context.localDevAuth) || host().QingZhangLocalDevAuth);
    const sessionUserId = auth && typeof auth.currentUser === 'function' ? (auth.currentUser()?.id || null) : null;
    let storeUserId = null;
    try { storeUserId = (store && store.getSyncFlags().currentUserId) || null; } catch { storeUserId = null; }
    const userId = cloud ? sessionUserId : (sessionUserId || storeUserId);
    if (!token || !userId) return { key: null, userId: null };
    return { key: `${userId}|${token}`, userId };
  }
  function abortInFlight() {
    fetchToken += 1;
    for (const controller of controllers) { try { controller.abort(); } catch { /* 忽略 */ } }
    controllers.clear();
  }
  function clearIdentityState() {
    abortInFlight();
    cache = null;
    identityKey = null;
    identityUserId = null;
    closeCapability = null;
    ui.status = 'idle';
    ui.error = '';
    ui.notice = '';
  }
  // 宿主（settings/index.js）下发的 epoch 令牌：tab 切走/父页重绘后
  // 旧实例的一切异步路径不得再写 DOM（dispose 之外的第二道防线）。
  function hostStale() {
    return disposed || (context && typeof context.isStale === 'function' && context.isStale());
  }
  // 响应落地/导出前的身份守卫：即使 AbortController 未生效（stub fetch
  // 不理会 signal），过期身份的结果也绝不进入缓存或导出。
  async function identityStill(key) {
    if (hostStale() || key !== identityKey) return null;
    const current = await readIdentity();
    return !hostStale() && current.key === key ? current : null;
  }

  async function apiGet(path, key) {
    const fn = authHeadersFn();
    if (!fn) { const e = new Error(tr('error.noauth')); e.code = 'noauth'; throw e; }
    const controller = new AbortController();
    controllers.add(controller);
    try {
      const doFetch = host().fetch || (typeof fetch !== 'undefined' ? fetch : null);
      if (!doFetch) { const e = new Error(tr('error.network')); e.code = 'network'; throw e; }
      let response;
      try {
        response = await doFetch(path, { cache: 'no-store', headers: { ...(await fn()) }, signal: controller.signal });
      } catch (error) {
        if (controller.signal.aborted || disposed) { const e = new Error('aborted'); e.code = 'aborted'; throw e; }
        const e = new Error(tr('error.network')); e.code = 'network'; throw e;
      } finally {
        controllers.delete(controller);
      }
      if (!(await identityStill(key))) { const e = new Error('stale'); e.code = 'stale'; throw e; }
      if (response.status === 401) {
        const e = new Error(tr('error.expired')); e.code = 'expired'; e.status = response.status; throw e;
      }
      // 403 是来源/权限拒绝而非会话过期：如实走服务器错误分支。
      if (!response.ok) {
        const e = new Error(tr('error.server', { status: response.status })); e.code = 'server'; e.status = response.status; throw e;
      }
      let body;
      try { body = await response.json(); } catch { const e = new Error(tr('error.server', { status: response.status })); e.code = 'server'; throw e; }
      if (!(await identityStill(key))) { const e = new Error('stale'); e.code = 'stale'; throw e; }
      return body;
    } finally {
      controllers.delete(controller);
    }
  }

  // 取数：账本权威 + 群组（myGroups → 逐组 detail，reports 页同模式）。
  // 群组失败不拖垮账本类别：groupsError 如实展示、groups 类别置灰。
  // forceFresh=true（用户显式点「刷新/重试」）：绕过 store 快照复用，
  // 对服务端重取权威；常规 render/load 复用 store 已确认快照，不再全量 GET。
  async function load({ forceFresh = false } = {}) {
    const identity = await readIdentity();
    if (hostStale()) return;
    if (!identity.key) {
      clearIdentityState();
      ui.status = 'error';
      ui.error = authHeadersFn() ? tr('error.expired') : tr('error.noauth');
      paint();
      return;
    }
    if (identity.key !== identityKey) clearIdentityState();
    identityKey = identity.key;
    identityUserId = identity.userId;
    const key = identity.key;
    abortInFlight(); // 作废并中止上一轮在途请求（刷新/重试/换身份同语义）
    const token = ++fetchToken;
    const stale = () => hostStale() || token !== fetchToken || key !== identityKey;
    ui.status = 'loading';
    ui.error = '';
    paint();
    let ledger = null;
    let revision = null;
    try {
      // 账本读取：store 已持有服务端确认的权威快照（bootstrap 条件读取/
      // 完整 GET 的产物，且面板身份与 store 当前用户一致）时直接复用，
      // 不再发全量 GET；否则带 store revision 发 ifRevision 条件请求，
      // 命中（matched:true）用 store 快照，未命中才接收完整快照。
      // 导出路径（doExport）仍独立新鲜全量重取，语义不变。
      const storeRevision = (() => {
        try { return store && typeof store.getRevision === 'function' ? store.getRevision() : null; } catch { return null; }
      })();
      const storeSnapshot = (() => {
        try {
          const state = store && typeof store.getState === 'function' ? store.getState() : null;
          return state && Array.isArray(state.transactions) ? state : null;
        } catch { return null; }
      })();
      const flags = store?.getSyncFlags?.() || {};
      const storeUserMatches = !flags.currentUserId || flags.currentUserId === identity.userId;
      const serverAuthoritative = Boolean(flags.localDevMode || flags.syncMode === 'cloud') && flags.authActive !== false && storeUserMatches;
      if (!forceFresh && serverAuthoritative && storeSnapshot && Number.isSafeInteger(storeRevision) && storeRevision > 0) {
        // store 快照即服务端确认版本（revision 单调、提交门保证）：直接复用。
        ledger = storeSnapshot;
        revision = storeRevision;
      } else {
        // store 无权威快照（独立宿主/未加载）→ 无条件全量 GET（旧行为）。
        const body = await apiGet('/api/ledger', key);
        if (stale()) return;
        ledger = body && body.ledger ? body.ledger : { transactions: [], accounts: [], categories: [] };
        revision = Number.isInteger(body?.revision) ? body.revision : null;
      }
    } catch (error) {
      if (stale() || error.code === 'aborted' || error.code === 'stale') return;
      cache = null;
      ui.status = 'error';
      ui.error = error.message;
      paint();
      return;
    }
    // 结账（注销）能力：新鲜 config（无鉴权门），失败只降级为「未知」，
    // 不拖垮导出类别（与群组错误同一容错模式）。原始 config 一并留存，
    // 供 closeAccountEntry 判定外部云端会话（localdev/cloud/required）。
    try {
      const authConfig = await apiGet('/api/auth/config', key);
      if (stale()) return;
      closeCapability = { available: authConfig?.accountDeletion === true, config: authConfig };
    } catch (error) {
      if (stale() || error.code === 'aborted' || error.code === 'stale') return;
      closeCapability = null;
    }
    let groups = [];
    let groupsError = '';
    try {
      const list = await apiGet('/api/groups', key);
      if (stale()) return;
      const items = Array.isArray(list?.groups) ? list.groups : [];
      for (const item of items) {
        const detail = await apiGet(`/api/groups/${encodeURIComponent(item.id)}`, key);
        if (stale()) return;
        // 只保留导出需要的字段来源；detail 其余字段（members/net/
        // settlePath/inviteCode）不缓存、不投影。
        groups.push({
          group: { id: item.id, name: item.name, kind: item.kind, currency: item.currency, myRole: detail?.myRole ?? item.myRole, myNet: item.myNet },
          expenses: Array.isArray(detail?.expenses) ? detail.expenses.map(row => ({ id: row.id, created_by: row.created_by, paid_by: row.paid_by, date: row.date, description: row.description, amount: row.amount, split_mode: row.split_mode })) : [],
        });
      }
    } catch (error) {
      if (stale() || error.code === 'aborted' || error.code === 'stale') return;
      groups = [];
      groupsError = error.code === 'expired' ? error.message : tr('error.groups', { message: error.message });
    }
    if (stale()) return;
    cache = { ledger, groups, groupsError, revision };
    ui.status = 'ready';
    ui.error = '';
    paint();
  }

  // ---------- 可用性/计数（如实：只基于已读取的服务端数据） ----------
  function availability() {
    const ready = ui.status === 'ready' && cache;
    const ledger = ready ? cache.ledger : null;
    const count = (rows, dateField) => {
      const list = Array.isArray(rows) ? rows : [];
      const range = resolveRange(ui.rangePreset, { from: ui.customFrom, to: ui.customTo });
      if (!dateField) return list.length;
      if (dateField === 'month') return list.filter(row => monthInRange(row?.month, range)).length;
      const valueOf = row => dateField === 'importedAt' ? String(row?.importedAt || '').slice(0, 10) : dateField === 'createdAt' ? String(row?.createdAt || '').slice(0, 10) : row?.date;
      return list.filter(row => inRange(valueOf(row), range)).length;
    };
    const info = {};
    const ledgerCountText = (id, n) => n > 0 ? tr(id === 'accounts' ? 'count.accounts' : id === 'transactions' ? 'count.entries' : id === 'budgets' ? 'count.budgets' : id === 'imports' ? 'count.imports' : 'count.links', id === 'accounts' ? { n, archived: (ledger.accounts || []).filter(a => a && a.hidden === true).length } : { n }) : tr('count.zero');
    const dateFieldOf = { transactions: 'date', imports: 'importedAt', statementLinks: 'createdAt', budgets: 'month' };
    for (const id of ['transactions', 'accounts', 'categories', 'budgets', 'imports', 'statementLinks']) {
      const sourceKey = id === 'imports' ? 'importBatches' : id;
      const rows = ledger ? ledger[sourceKey] : null;
      const n = ready ? count(rows, dateFieldOf[id] || null) : 0;
      info[id] = { available: Boolean(ready), count: n, text: ready ? ledgerCountText(id, n) : tr('unavailable.ledger') };
    }
    const groupsAvailable = Boolean(ready) && !cache.groupsError;
    info.groups = { available: groupsAvailable, count: ready && groupsAvailable ? cache.groups.length : 0, text: !ready ? tr('unavailable.ledger') : cache.groupsError ? tr('unavailable.groups') : tr('count.groups', { n: cache.groups.length }) };
    // 新增可选类别：与账本类别同生命周期（账本未读取时不可用）。
    const range = resolveRange(ui.rangePreset, { from: ui.customFrom, to: ui.customTo });
    const rulesCount = ready ? buildRulesExport(ledger).length : 0;
    info.rules = { available: Boolean(ready), count: rulesCount, text: ready ? (rulesCount > 0 ? tr('count.rules', { n: rulesCount }) : tr('count.zero')) : tr('unavailable.ledger') };
    const scoutCount = ready ? count(readScoutSection(ledger).entries, 'date') : 0;
    info.scout = { available: Boolean(ready), count: scoutCount, text: ready ? (scoutCount > 0 ? tr('count.scout', { n: scoutCount }) : tr('count.zero')) : tr('unavailable.ledger') };
    const walletView = ready ? buildWalletExport(ledger, range) : { accounts: [], entries: [] };
    info.wallet = { available: Boolean(ready), count: walletView.entries.length, text: ready ? tr('count.wallet', { n: walletView.accounts.length, entries: walletView.entries.length }) : tr('unavailable.ledger') };
    for (const id of UNAVAILABLE_CATEGORIES) info[id] = { available: false, count: 0, text: '' };
    return info;
  }

  // ---------- 渲染 ----------
  function option(value, label, chosen) { return `<option value="${esc(value)}"${value === chosen ? ' selected' : ''}>${esc(label)}</option>`; }
  function paint() {
    if (hostStale() || !root) return;
    const info = availability();
    const range = resolveRange(ui.rangePreset, { from: ui.customFrom, to: ui.customTo });
    const rangeInvalid = ui.rangePreset === 'custom' && range.from && range.to && range.from > range.to;
    const categoryRow = id => {
      const item = info[id];
      const unavailable = UNAVAILABLE_CATEGORIES.includes(id);
      const disabled = !item.available;
      const checked = ui.selected.has(id) && !disabled;
      const note = tr(`cat.${id}.note`);
      const status = unavailable ? '' : `<span class="small hz-muted" data-export-count="${esc(id)}">${esc(item.text)}</span>`;
      return `<label style="display:flex;gap:12px;align-items:flex-start;${disabled ? 'opacity:.55;cursor:not-allowed' : 'cursor:pointer'}" data-export-category="${esc(id)}">
        <input class="hz-check" type="checkbox" data-export-check="${esc(id)}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''} style="margin-top:2px" aria-label="${esc(tr(`cat.${id}`))}">
        <span style="display:flex;flex-direction:column;gap:2px;min-width:0"><span class="label">${esc(tr(`cat.${id}`))}</span><span class="small hz-muted">${esc(note)}</span>${status}</span>
      </label>`;
    };
    const categoriesHtml = [...CATEGORY_IDS, ...UNAVAILABLE_CATEGORIES].map(categoryRow).join('');
    const formatSeg = [['csv', tr('format.csv')], ['json', tr('format.json')]].map(([value, label]) =>
      `<button class="hz-seg__item${ui.format === value ? ' is-active' : ''}" type="button" role="radio" aria-checked="${ui.format === value}" data-export-format="${value}">${esc(label)}</button>`).join('');
    const rangeOptions = [['all', tr('range.all')], ['month', tr('range.month')], ['year', tr('range.year')], ['custom', tr('range.custom')]]
      .map(([value, label]) => option(value, label, ui.rangePreset)).join('');
    const busy = ui.status === 'loading' || ui.exporting;
    const canExport = ui.status === 'ready' && !ui.exporting && !rangeInvalid;
    const errorHtml = ui.status === 'error'
      ? `<div class="hz-notice hz-notice--danger" role="alert" data-export-error><span class="hz-i hz-i--triangle-alert" aria-hidden="true"></span><span style="flex:1">${esc(ui.error)}</span><button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="yourDataRetry">${esc(tr('error.retry'))}</button></div>`
      : '';
    const groupsErrorHtml = ui.status === 'ready' && cache && cache.groupsError
      ? `<div class="hz-notice hz-notice--warn" role="status" data-export-groups-error><span class="hz-i hz-i--triangle-alert" aria-hidden="true"></span><span style="flex:1">${esc(cache.groupsError)}</span></div>`
      : '';
    const noticeHtml = ui.notice ? `<div class="hz-notice hz-notice--ok" role="status" data-export-notice><span class="hz-i hz-i--check" aria-hidden="true"></span><span style="flex:1">${esc(ui.notice)}</span></div>` : '';
    const rangeErrorHtml = rangeInvalid ? `<p class="small" role="alert" data-export-range-error style="color:var(--danger);margin:0">${esc(tr('range.invalid'))}</p>` : '';
    // 结账（注销）安全入口：能力+外部云端用户全过才出链接（纯 <a href>，
    // 键盘/读屏可达，文案如实说明注销在历史云端页完成）；否则只读状态。
    const closeUser = (() => {
      const localAuth = (context && context.localDevAuth) || host().QingZhangLocalDevAuth;
      const flags = store?.getSyncFlags?.() || {};
      if ((flags.localDevMode || flags.syncMode !== 'cloud') && localAuth && typeof localAuth.currentUser === 'function' && localAuth.currentUser()?.id) return null; // localdev 会话不给入口
      const external = host().QingZhangAuth;
      const user = external && typeof external.currentUser === 'function' ? external.currentUser() : null;
      return user && user.id ? user : null;
    })();
    const closeEntry = closeAccountEntry(closeCapability, closeUser);
    // 设备缓存开关：仅云端登录的个人账本可操作；其余会话如实置灰。
    const preference = cachePreferenceOf(context);
    const cacheEligibility = cacheEligible(store);
    const cacheOn = Boolean(preference && cacheEligibility && preference.isEnabled());
    const cacheDisabled = !preference || !cacheEligibility || ui.cacheBusy;
    const cacheStatusKey = !cacheEligibility ? 'cache.unavailable' : ui.cacheServerUnavailable ? 'cache.disabledServer' : cacheOn ? 'cache.on' : 'cache.off';
    const cacheHtml = `
        <div class="hz-notice" role="status" data-cache-status="${cacheOn ? 'on' : 'off'}" style="align-items:flex-start">
          <span class="hz-i hz-i--database" aria-hidden="true"></span>
          <span style="flex:1;display:flex;flex-direction:column;gap:6px">
            <span class="label">${esc(tr('cache.title'))}</span>
            <span class="small hz-muted">${esc(tr('cache.note'))}</span>
            <label style="display:flex;gap:10px;align-items:center;${cacheDisabled ? 'opacity:.55;cursor:not-allowed' : 'cursor:pointer'}">
              <input class="hz-check" type="checkbox" data-cache-toggle${cacheOn ? ' checked' : ''}${cacheDisabled ? ' disabled' : ''} aria-label="${esc(tr('cache.title'))}">
              <span class="small" data-cache-state>${esc(tr(cacheStatusKey))}</span>
            </label>
            <span class="small hz-muted">${esc(tr('cache.clear'))}</span>
          </span>
        </div>`;
    const closeHtml = `
        <div class="hz-notice hz-notice--warn" role="status" data-export-close-status="${closeEntry.status}" style="align-items:flex-start">
          <span class="hz-i hz-i--triangle-alert" aria-hidden="true"></span>
          <span style="flex:1;display:flex;flex-direction:column;gap:2px"><span class="label">${esc(tr('close.title'))}</span><span class="small">${esc(tr(closeEntry.key))}</span>${closeEntry.link ? `<a class="hz-btn hz-btn--secondary hz-btn--sm" href="${esc(CLOSE_ACCOUNT_HREF)}" data-export-close-link style="align-self:flex-start">${esc(tr('close.link'))}</a>` : ''}<span class="small hz-muted">${esc(tr('close.note'))}</span></span>
        </div>`;
    root.innerHTML = `
      <section class="hz-card" style="display:flex;flex-direction:column;gap:20px;padding:26px" aria-labelledby="yourDataH" data-your-data-panel>
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
          <div style="display:flex;flex-direction:column;gap:4px"><h2 class="title-sm" id="yourDataH" style="margin:0">${esc(tr('download.title'))}</h2><span class="small hz-muted">${esc(tr('download.note'))}</span></div>
          <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" id="yourDataRefresh"${ui.status === 'loading' ? ' disabled' : ''}>${esc(tr('refresh'))}</button>
        </div>
        ${errorHtml}
        ${groupsErrorHtml}
        ${ui.status === 'loading' ? `<div class="small hz-muted" role="status" data-export-loading>${esc(tr('loading'))}</div>` : ''}
        <div style="display:flex;flex-direction:column;gap:10px" data-export-categories>${categoriesHtml}</div>
        <div style="display:flex;flex-direction:column;gap:16px">
          <div class="hz-field"><span class="hz-label">${esc(tr('format'))}</span>
            <div class="hz-seg hz-seg--block" role="radiogroup" aria-label="${esc(tr('format'))}">${formatSeg}</div>
            <span class="hz-hint">${esc(tr(ui.format === 'csv' ? 'format.csv.hint' : 'format.json.hint'))}</span>
          </div>
          <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end">
            <label class="hz-field" style="max-width:260px"><span class="hz-label">${esc(tr('range'))}</span><select class="hz-select" id="yourDataRange" aria-label="${esc(tr('range'))}">${rangeOptions}</select></label>
            ${ui.rangePreset === 'custom' ? `
            <label class="hz-field" style="max-width:180px"><span class="hz-label">${esc(tr('range.from'))}</span><input class="hz-input" type="date" id="yourDataFrom" value="${esc(ui.customFrom)}" aria-label="${esc(tr('range.from'))}"></label>
            <label class="hz-field" style="max-width:180px"><span class="hz-label">${esc(tr('range.to'))}</span><input class="hz-input" type="date" id="yourDataTo" value="${esc(ui.customTo)}" aria-label="${esc(tr('range.to'))}"></label>` : ''}
          </div>
          ${rangeErrorHtml}
          <span class="hz-hint">${esc(tr('range.note'))}</span>
        </div>
        <button class="hz-btn hz-btn--primary hz-btn--lg" type="button" id="yourDataExport"${canExport ? '' : ' disabled'} style="align-self:flex-start" data-export-busy="${busy}"><span class="hz-i hz-i--download" aria-hidden="true"></span>${esc(ui.exporting ? tr('export.busy') : tr('export'))}</button>
        ${noticeHtml}
        ${cacheHtml}
        ${closeHtml}
        <p class="small hz-muted" style="margin:0">${esc(tr('privacy'))}</p>
      </section>`;
  }

  // ---------- 下载（Blob + object URL；dispose 时统一 revoke） ----------
  function downloadText(filename, text, mime) {
    const h = host();
    const doc = typeof document !== 'undefined' ? document : null;
    if (!h.Blob || !h.URL || typeof h.URL.createObjectURL !== 'function' || !doc || !doc.createElement) throw Error(tr('error.blob'));
    const blob = new h.Blob([text], { type: mime });
    const url = h.URL.createObjectURL(blob);
    objectUrls.add(url);
    const a = doc.createElement('a');
    a.href = url; a.download = filename;
    (doc.body || doc.documentElement).appendChild(a);
    a.click();
    a.remove();
    // 点击同步触发下载后即可回收（与 compat-legacy download 同语义）；
    // 集合兜底 dispose 再 revoke 一次（幂等）。
    h.URL.revokeObjectURL(url);
    objectUrls.delete(url);
  }

  async function doExport() {
    if (hostStale() || ui.exporting || ui.status !== 'ready' || !cache) return;
    const range = resolveRange(ui.rangePreset, { from: ui.customFrom, to: ui.customTo });
    if (range.from && range.to && range.from > range.to) { ui.notice = tr('range.invalid'); paint(); return; }
    const info = availability();
    const chosen = CATEGORY_IDS.filter(id => ui.selected.has(id) && info[id].available);
    if (!chosen.length) { ui.notice = tr('error.empty'); paint(); return; }
    ui.exporting = true;
    ui.notice = '';
    paint();
    const key = identityKey;
    const token = fetchToken;
    const stale = () => hostStale() || token !== fetchToken || key !== identityKey;
    try {
      // 导出前重验身份：会话可能在渲染后过期/切换（在途 fetch 之外，
      // 缓存数据同样绝不允许给另一个身份导出）。
      // 身份守卫只做竞态作废；群组投影身份以 verify 的服务端 userId 为准
      //（verdict.userId 是浏览器侧 currentUser/store 快照，cloud 模式下可能
      // 滞后），绝不读可能已被并发 load/render 改写的闭包 identityUserId
      //（在途切换竞态下旧闭包值会把他人支出当成本人支出投影）。
      const verdict = await identityStill(key);
      if (!verdict) {
        if (disposed) return;
        clearIdentityState();
        ui.status = 'error';
        ui.error = tr('error.expired');
        paint();
        return;
      }
      // ---- 下载时授权复核（freshness）：对 LIVE 服务端重验会话与所选
      // 数据范围的权限，并用新鲜响应构建导出，绝不使用陈旧缓存。----
      // 1) 会话服务端有效性：浏览器令牌未变但服务端已过期/吊销 → 401。
      //    verify 响应（{userId,email}，server/features/auth.mjs）的 userId
      //    是签名令牌对应的服务端权威身份，群组投影只用它。
      //    verify 路由缺席（旧服务端/最小桩 404）时降级：紧随其后的新鲜
      //    /api/ledger 同样经服务端鉴权门，401 等价拒绝（绝不放行）；个人
      //    类别仍按本地身份导出，群组投影在下方 fail closed。
      let serverUserId = null;
      try {
        const verified = await apiGet('/api/auth/verify', key);
        serverUserId = typeof verified?.userId === 'string' && verified.userId ? verified.userId : null;
      } catch (error) {
        if (stale() || error.code === 'aborted' || error.code === 'stale') return;
        if (!(error.code === 'server' && error.status === 404)) throw error;
      }
      if (stale()) return;
      // 群组投影身份 = 服务端权威 userId，独占（本地快照不参与）。缺失或
      // 与浏览器侧身份不一致（陈旧 currentUser/store）时不投影任何群组成员
      // 行/支出——宁可拒绝整单，绝不按旧身份把他人支出当本人支出导出。
      const exportUserId = serverUserId;
      if (chosen.includes('groups') && (!exportUserId || exportUserId !== verdict.userId)) {
        const e = new Error(tr('error.identity')); e.code = 'identity'; throw e;
      }
      // 2) 新鲜权威账本（服务端为准）。
      const ledgerBody = await apiGet('/api/ledger', key);
      if (stale()) return;
      const freshLedger = ledgerBody && ledgerBody.ledger ? ledgerBody.ledger : { transactions: [], accounts: [], categories: [] };
      const freshRevision = Number.isInteger(ledgerBody?.revision) ? ledgerBody.revision : null;
      // 3) 仅当所选含群组数据时：重验当前成员身份/权限（fresh membership）。
      //    被移出群组 → groupDetail 403 → 整单拒绝（error.membership），
      //    绝不导出旧缓存中的群组数据；只选个人类别时不发任何群组请求。
      let freshGroups = [];
      let freshGroupsError = '';
      if (chosen.includes('groups')) {
        const list = await apiGet('/api/groups', key);
        if (stale()) return;
        const items = Array.isArray(list?.groups) ? list.groups : [];
        // 成员身份复核：面板已展示过的群组若从新鲜 myGroups 消失（被移出/
        // 退出/删除），同样整单拒绝——绝不静默丢弃已勾选的群组数据，也绝不
        // 退回旧缓存。用户刷新后看到真实列表，可取消勾选再导出。
        const freshIds = new Set(items.map(item => item?.id));
        const lost = (cache.groups || []).some(entry => entry?.group?.id && !freshIds.has(entry.group.id));
        if (lost) { const e = new Error(tr('error.membership')); e.code = 'membership'; throw e; }
        for (const item of items) {
          let detail;
          try {
            detail = await apiGet(`/api/groups/${encodeURIComponent(item.id)}`, key);
          } catch (error) {
            if (stale() || error.code === 'aborted' || error.code === 'stale') return;
            if (error.status === 403) { const e = new Error(tr('error.membership')); e.code = 'membership'; throw e; }
            throw error;
          }
          if (stale()) return;
          freshGroups.push({
            group: { id: item.id, name: item.name, kind: item.kind, currency: item.currency, myRole: detail?.myRole ?? item.myRole, myNet: item.myNet },
            expenses: Array.isArray(detail?.expenses) ? detail.expenses.map(row => ({ id: row.id, created_by: row.created_by, paid_by: row.paid_by, date: row.date, description: row.description, amount: row.amount, split_mode: row.split_mode })) : [],
          });
        }
      } else {
        // 未选群组：沿用缓存的群组可用性状态（不发请求、不导出群组）。
        freshGroups = cache.groups || [];
        freshGroupsError = cache.groupsError || '';
      }
      if (stale()) return;
      // 复核通过：新鲜数据替换缓存（后续 UI 计数与再次导出同源一致）。
      cache = { ledger: freshLedger, groups: freshGroups, groupsError: freshGroupsError, revision: freshRevision };
      const exportData = buildExportData({ categories: chosen, range }, { ledger: freshLedger, groups: freshGroups, userId: exportUserId });
      const totalRows = Object.values(exportData).reduce((n, value) => n + (Array.isArray(value) ? value.length : value && typeof value === 'object' ? (value.accounts?.length || 0) + (value.entries?.length || 0) : 0), 0);
      if (!totalRows) { ui.exporting = false; ui.notice = tr('error.norows'); paint(); return; }
      // Scout 额度上下文（信封口径全量 usedCents；meta 注明非范围小计）。
      const meta = {};
      if (chosen.includes('scout')) {
        const scout = readScoutSection(freshLedger);
        meta.scout = { currency: scout.currency, quotaCents: scout.quotaCents, usedCents: scout.entries.reduce((n, entry) => n + entry.amountCents, 0) };
      }
      const stamp = today();
      if (ui.format === 'json') {
        const doc = buildJson({ categories: chosen, range }, exportData, new Date().toISOString(), meta);
        const name = `${tr('exportname')}-${stamp}.json`;
        downloadText(name, JSON.stringify(doc, null, 2), 'application/json');
        ui.notice = tr('export.done', { name });
      } else {
        const name = `${tr('exportname')}-${stamp}.csv`;
        downloadText(name, buildCsv(exportData), 'text/csv;charset=utf-8');
        ui.notice = tr('export.done', { name });
      }
    } catch (error) {
      if (stale() || error.code === 'aborted' || error.code === 'stale') return;
      if (error.code === 'expired' || error.code === 'noauth') {
        // 服务端会话失效：清空陈旧缓存并如实报错；控件恢复可用，
        // 重新登录后经 刷新/重试 即恢复（不留永久禁用态）。
        clearIdentityState();
        ui.status = 'error';
        ui.error = error.message;
      } else {
        // 服务器/网络/成员身份错误：保留已读取数据，如实提示，可重试。
        ui.notice = String(error && error.message || error);
      }
    } finally {
      // 任何失败路径都复位导出中状态（dispose 后不复活 UI）。
      ui.exporting = false;
    }
    if (!hostStale()) paint();
  }

  // ---------- 设备缓存开关动作 ----------
  // 开启：先在线取钥（GET /api/ledger/cache-key 经缓存模块），服务端确认
  // 可用才落开关；不可用如实提示，不启用。关闭：立即清除该设备缓存并
  // 广播其他标签。任何失败都不影响账本功能。
  async function toggleDeviceCache(turnOn) {
    const preference = cachePreferenceOf(context);
    if (!preference || ui.cacheBusy || !cacheEligible(store)) return;
    const key = identityKey;
    ui.cacheBusy = true;
    paint();
    try {
      if (turnOn) {
        // 开关先行：缓存模块的资格门含「开关已开启」，取钥成功后服务端
        // 不可用则立即回滚（开关短暂开启期间无密钥，不会有任何落盘）。
        ui.cacheServerUnavailable = false;
        preference.setEnabled(true);
        const cache = host().QingZhangHzLedgerCache;
        const material = cache && typeof cache.ensureKey === 'function' ? await cache.ensureKey() : null;
        if (hostStale() || key !== identityKey) return;
        if (!material) {
          preference.setEnabled(false);
          ui.cacheServerUnavailable = true;
        }
      } else {
        preference.setEnabled(false);
        // 清除该用户在本设备的缓存条目（幂等；模块内部含其他标签广播）。
        const cache = host().QingZhangHzLedgerCache;
        const userId = store?.getSyncFlags?.().currentUserId || null;
        try { await cache?.handleSignOut?.(userId); } catch { /* 清除失败不阻断开关 */ }
      }
    } finally {
      ui.cacheBusy = false;
      if (!hostStale()) paint();
    }
  }

  // ---------- 事件（render 时一次性委托绑定） ----------
  function bind(target) {
    const onChange = event => {
      if (disposed) return;
      const el = event.target;
      if (el.dataset && 'cacheToggle' in el.dataset) { toggleDeviceCache(Boolean(el.checked)); return; }
      const checkId = el.dataset ? el.dataset.exportCheck : null;
      if (checkId) {
        if (el.checked) ui.selected.add(checkId); else ui.selected.delete(checkId);
        paint();
        return;
      }
      if (el.id === 'yourDataRange') { ui.rangePreset = el.value; paint(); return; }
      if (el.id === 'yourDataFrom') { ui.customFrom = el.value; paint(); return; }
      if (el.id === 'yourDataTo') { ui.customTo = el.value; paint(); return; }
    };
    const onClick = event => {
      if (disposed) return;
      const button = event.target.closest ? event.target.closest('button') : null;
      if (!button || button.disabled) return;
      if (button.dataset.exportFormat) { ui.format = button.dataset.exportFormat === 'json' ? 'json' : 'csv'; paint(); return; }
      // 刷新/重试：强制重取（load 内部 abort 在途请求并作废其结果）。
      if (button.id === 'yourDataRefresh' || button.id === 'yourDataRetry') { ui.notice = ''; load({ forceFresh: true }); return; }
      if (button.id === 'yourDataExport') { doExport(); return; }
    };
    target.addEventListener('change', onChange);
    target.addEventListener('click', onClick);
    const cleanup = () => { target.removeEventListener('change', onChange); target.removeEventListener('click', onClick); };
    cleanups.push(cleanup);
  }

  // render(root)：挂载/重渲染入口。每次调用先核对身份——变化即清空
  // 缓存与在途请求（切用户/过期后旧数据绝不残留），再按需取数。
  // 取数不在此 await：render 同步返回（页面 render 协议），加载结果经
  // paint 落地；调用方（宿主/测试）等待 loading→ready/error 即可。
  function render(rootEl) {
    if (hostStale()) return;
    const target = rootEl || root;
    if (!target) return;
    if (root !== target) {
      while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 忽略 */ } }
      root = target;
      bind(target);
    }
    if (loadingPromise && ui.status === 'ready' && cache) {
      // 仅当已有缓存可立即重画时才短路；加载中/错误态的重渲染必须
      // 重新核对身份（切用户/会话过期的竞态入口），不得被在途闭包挡住。
      paint();
      return;
    }
    loadingPromise = (async () => {
      const identity = await readIdentity();
      if (hostStale()) return;
      if (identity.key !== identityKey) {
        clearIdentityState();
        if (identity.key) { identityKey = identity.key; identityUserId = identity.userId; }
      }
      if (!identity.key) {
        ui.status = 'error';
        ui.error = authHeadersFn() ? tr('error.expired') : tr('error.noauth');
        paint();
        return;
      }
      if (cache && ui.status === 'ready') {
        // 宿主重渲染（settings 切语言等）时若账本已被其他页面更新（store
        // revision 前进），丢弃缓存重取服务端权威——刷新即见新数据。
        let revision = null;
        try { revision = store && typeof store.getRevision === 'function' ? store.getRevision() : null; } catch { revision = null; }
        if (revision !== null && cache.revision !== null && revision !== cache.revision) cache = null;
        else { paint(); return; }
      }
      await load();
    })().catch(() => { /* load 内部已翻译错误；此处兜底防未处理拒绝 */ }).finally(() => { loadingPromise = null; });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    abortInFlight();
    cache = null;
    identityKey = null;
    identityUserId = null;
    closeCapability = null;
    while (cleanups.length) { const cleanup = cleanups.pop(); try { cleanup(); } catch { /* 忽略 */ } }
    const h = host();
    for (const url of objectUrls) { try { h.URL.revokeObjectURL(url); } catch { /* 忽略 */ } }
    objectUrls.clear();
    if (root) { try { root.innerHTML = ''; } catch { /* 忽略 */ } }
    root = null;
  }

  return { render, dispose };
}