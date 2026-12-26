// =========================================================
// pages/settings/notifications.js — Settings「Notifications」面板（真实实现）
//
// 数据源盘点（设计稿 SettingsNotifications.dc.html 与真实能力的取舍）：
//  - 站内预算提醒：唯一真实提醒源。开关直接读写 LIVE 桥
//    window.QingZhangHzAppPages.alertsEnabled / setBudgetAlertsEnabled
//    （ledger-actions → commit(expectedRevision) → POST /api/ledger；
//    409/断网保持 before，绝不假成功）。不建平行状态。提醒命中即出现在
//    收件箱「预算提醒」分区并计入真实未读徽标（pages/inbox/index.js）。
//  - 免打扰时段：账本 payload 顶层 notifications.quiet（纯核心
//    dist/settings-notifications.js）。跨午夜窗口 [start,end)：start 含、
//    end 不含。没有后台守护进程——被压下的月度小结排队，窗口结束后的
//    下一次应用打开/收件箱刷新时投递；文案如实说明。
//  - 月度小结：notifications.summary（三档 schedule）。金额完全来自
//    QingZhangReportStats 对上一自然月真实账本的按币种统计（剔除转账/
//    余额调整，绝不折算）。投递为真实收件箱条目（可读/标已读/计徽标）。
//    生成时机 = 应用打开/收件箱刷新时检查到期（无后台进程，文案如实）。
//  - 渠道矩阵：App 列只有预算提醒/月度小结两个真实可切项（其余站内提醒
//    ——待核对/导入批次/还款——常开无开关，如实标注）；Email/Text 无后端
//    → 全部如实「未接入」置灰，绝不渲染假邮箱/假手机号/假开关。
//    设计稿「Still let urgent things through」不实现：本部署没有任何
//    「紧急投递」通道，放一个假开关就是造假——以如实说明替代。
//  - Where they go：无邮件/短信服务 → 如实「未接入」，不展示编造联系人。
//
// 持久化/隔离：偏好与小结条目存在当前用户账本 payload（users/<id>/
// ledger.json），天然按用户隔离；作用域键 scopeKey='personal'（本面板
// 只操作个人账本；群组账本无通知通道，不虚构）。保存全部经既有
// commit(expectedRevision) 乐观锁通道（桥 commitNotificationsPrefs），
// 在途禁用控件防双击；失败显示错误并还原乐观 UI。
//
// 面板契约：export createPanel(context) → { render(root), dispose() }。
// render 可重复调用（父页重绘不重挂监听）；一切异步路径 await 后先查
// context.isStale()（settings 页 epoch 令牌）+ 自身 disposed；dispose 解绑
// 监听、失效在途响应，绝无 post-dispose DOM 写。
// 双语：文件内 zh/en 字典（不改共享 i18n.js），语言现取 QingZhangI18n.lang()。
// §7 零相对依赖：不 import 兄弟模块；依赖来自 context 与 window.QingZhang*。
// =========================================================

function host() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined') return globalThis;
  return {};
}
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
function bridge() { return host().QingZhangHzAppPages || null; }
function core() { return host().QingZhangSettingsNotifications || null; }

// ---------- 面板私有双语文案（zh/en key 集合一致，回归钉死） ----------
const zh = {
  'ntf.title': '通知',
  'ntf.subtitle': '选择什么提醒你、什么时候提醒。所有通知只送到应用内收件箱；偏好随当前账号的账本保存。',
  'ntf.unavailable': '通知组件未加载，无法读取或保存通知偏好。请刷新后重试。',
  'ntf.matrix.title': '提醒方式',
  'ntf.matrix.col.event': '提醒我',
  'ntf.matrix.col.app': '应用内',
  'ntf.matrix.col.email': '邮件',
  'ntf.matrix.col.text': '短信',
  'ntf.row.budget.title': '预算达到 80%',
  'ntf.row.budget.text': '当月某分类支出达到预算的 80% 时，在收件箱提醒。',
  'ntf.row.summary.title': '每月小结',
  'ntf.row.summary.text': '上一个自然月的收入与支出，按币种分列。',
  'ntf.row.review.title': '待核对与导入提醒',
  'ntf.row.review.text': '待核对交易、导入批次与还款核对一直在收件箱，无需开关。',
  'ntf.channel.unavailable': '未接入',
  'ntf.channel.email.note': '本部署没有邮件服务：不会发送任何邮件。',
  'ntf.channel.text.note': '本部署没有短信服务：不会发送任何短信。',
  'ntf.always.on': '常开',
  'ntf.inbox.link': '打开收件箱',
  'ntf.inbox.note': '全部提醒都进入应用内收件箱，并计入侧栏未读徽标。',
  'ntf.quiet.title': '免打扰时段',
  'ntf.quiet.toggle': '夜间暂停通知',
  'ntf.quiet.from': '开始',
  'ntf.quiet.until': '结束',
  'ntf.quiet.note': '时段内未读的预算提醒会暂缓显示、不计未读徽标（已读历史照常可见），时段结束后原样恢复；到期的月度小结会排队，时段结束后的下一次打开应用或刷新收件箱时送达。没有后台进程：恢复靠收件箱页的一次性定时器或下次打开/刷新，不会准点推送。开始时刻起静音，结束时刻起恢复。',
  'ntf.quiet.same': '开始与结束时间不能相同。',
  'ntf.quiet.active': '现在处于免打扰时段，{end} 恢复。',
  'ntf.summary.title': '每月小结',
  'ntf.summary.toggle': '生成每月小结',
  'ntf.summary.when': '投递时间',
  'ntf.summary.first-evening': '每月 1 日傍晚（18:00 起）',
  'ntf.summary.first-morning': '每月 1 日早上（07:00 起）',
  'ntf.summary.last-sunday': '当月最后一个周日（18:00 起）',
  'ntf.summary.note': '默认关闭，需在此明确开启。内容为上一自然月真实账本的收支合计，按币种分列，不含转账与余额调整，不做汇率折算。小结在到达投递时间后的下一次打开应用或刷新收件箱时生成并送达；上一月没有任何收支时不投递。',
  'ntf.where.title': '通知去向',
  'ntf.where.app': '应用内收件箱',
  'ntf.where.app.value': '可用',
  'ntf.where.email': '邮件',
  'ntf.where.text': '短信',
  'ntf.where.off': '未接入：没有邮件/短信服务，也不会展示虚构的联系方式。',
  'ntf.saving': '保存中…',
  'ntf.saved': '已保存。',
  'ntf.save.error': '保存失败：{message}',
  'ntf.busy': '另一项保存尚未完成，请稍候。',
  'ntf.scope': '作用范围：当前账号的个人账本（群组账本没有通知通道）。',
};
const en = {
  'ntf.title': 'Notifications',
  'ntf.subtitle': 'Choose what reaches you and when. Everything is delivered to the in-app inbox; preferences are saved with this account\u2019s ledger.',
  'ntf.unavailable': 'The notifications module is not loaded, so preferences cannot be read or saved. Refresh and try again.',
  'ntf.matrix.title': 'Tell me when',
  'ntf.matrix.col.event': 'Tell me when',
  'ntf.matrix.col.app': 'App',
  'ntf.matrix.col.email': 'Email',
  'ntf.matrix.col.text': 'Text',
  'ntf.row.budget.title': 'A budget reaches 80%',
  'ntf.row.budget.text': 'An inbox alert when a category\u2019s monthly spend reaches 80% of its budget.',
  'ntf.row.summary.title': 'Your monthly summary',
  'ntf.row.summary.text': 'Last calendar month\u2019s money in and out, listed per currency.',
  'ntf.row.review.title': 'Entries to check and imports',
  'ntf.row.review.text': 'Pending entries, import batches and repayment checks are always in the inbox; no toggle needed.',
  'ntf.channel.unavailable': 'Not connected',
  'ntf.channel.email.note': 'This deployment has no email service: no email is ever sent.',
  'ntf.channel.text.note': 'This deployment has no SMS service: no text is ever sent.',
  'ntf.always.on': 'Always on',
  'ntf.inbox.link': 'Open the inbox',
  'ntf.inbox.note': 'Every alert lands in the in-app inbox and counts towards the sidebar unread badge.',
  'ntf.quiet.title': 'Quiet hours',
  'ntf.quiet.toggle': 'Hold notifications at night',
  'ntf.quiet.from': 'From',
  'ntf.quiet.until': 'Until',
  'ntf.quiet.note': 'During quiet hours, unread budget alerts are held back from the inbox and the unread badge (read history stays visible) and return unchanged when the window ends; a monthly summary that comes due is queued and delivered the next time you open the app or refresh the inbox after the window ends. There is no background process: restoration relies on a one-shot timer on the inbox page or your next open/refresh, so nothing arrives on the dot. Muted from the start minute; back to normal at the end minute.',
  'ntf.quiet.same': 'Start and end must be different.',
  'ntf.quiet.active': 'Quiet hours are active now; notifications resume at {end}.',
  'ntf.summary.title': 'Monthly summary',
  'ntf.summary.toggle': 'Generate a monthly summary',
  'ntf.summary.when': 'Send it on',
  'ntf.summary.first-evening': 'The 1st, in the evening (from 18:00)',
  'ntf.summary.first-morning': 'The 1st, in the morning (from 07:00)',
  'ntf.summary.last-sunday': 'The last Sunday of the month (from 18:00)',
  'ntf.summary.note': 'Off by default; opt in here. Totals come from last calendar month\u2019s real ledger, listed per currency, excluding transfers and balance adjustments, with no currency conversion. The summary is generated and delivered the next time you open the app or refresh the inbox after its scheduled time; nothing is sent for a month with no income or spending.',
  'ntf.where.title': 'Where they go',
  'ntf.where.app': 'In-app inbox',
  'ntf.where.app.value': 'Available',
  'ntf.where.email': 'Email',
  'ntf.where.text': 'Text',
  'ntf.where.off': 'Not connected: there is no email or SMS service, and no made-up contact details are shown.',
  'ntf.saving': 'Saving…',
  'ntf.saved': 'Saved.',
  'ntf.save.error': 'Save failed: {message}',
  'ntf.busy': 'Another save is still in progress; please wait.',
  'ntf.scope': 'Scope: this account\u2019s personal ledger (group ledgers have no notification channel).',
};
function interpolate(textValue, params) {
  let out = String(textValue);
  if (params) for (const k of Object.keys(params)) out = out.split('{' + k + '}').join(String(params[k]));
  return out;
}

// 免打扰时间控件：原生 <input type="time">（任意 HH:MM 可达、键盘/读屏
// 原生可用）；step=60 分钟粒度，与核心 [start,end) 分钟语义一致。

// ---------- createPanel ----------
export function createPanel(context) {
  const store = (context && context.store) || null;
  const rootEl = (typeof document !== 'undefined' && document.createElement) ? document.createElement('div') : null;
  if (rootEl) {
    rootEl.id = 'settingsNotificationsPanel';
    rootEl.className = 'qz-viewbody';
    rootEl.setAttribute('data-settings-panel-instance', 'notifications');
    rootEl.setAttribute('data-notifications-panel', '');
    rootEl.setAttribute('style', 'display:flex;flex-direction:column;gap:20px');
  }
  let disposed = false;
  let saving = false;             // 在途保存（防双击：期间全部控件禁用）
  let notice = '';                // 成功提示（短暂，随下一次动作清除）
  let saveError = '';             // 失败提示（role=alert）
  const SCOPE = 'personal';       // 本面板只操作个人账本（真实唯一有通知通道的作用域）

  const stale = () => disposed || Boolean(context && typeof context.isStale === 'function' && context.isStale());
  function text(key, params) {
    const I = host().QingZhangI18n;
    const lang = (I && typeof I.lang === 'function' && I.lang() === 'en') ? 'en' : 'zh';
    const dict = lang === 'en' ? en : zh;
    return interpolate(dict[key] != null ? dict[key] : key, params);
  }
  function readState() {
    try { return (store && typeof store.getState === 'function' && store.getState()) || null; }
    catch { return null; }
  }
  function alertsEnabledNow() {
    const b = bridge();
    try { return Boolean(b && typeof b.alertsEnabled === 'function' && b.alertsEnabled()); }
    catch { return false; }
  }
  function prefsNow() {
    const N = core();
    const state = readState();
    if (!N || !state) return null;
    try { return N.readPrefs(state); } catch { return null; }
  }

  // ---------- 渲染 ----------
  function channelCellDisabled() {
    return `<span role="cell" style="display:flex;justify-content:center"><span class="small hz-muted" title="${esc(text('ntf.channel.unavailable'))}" data-ntf-channel-off><span class="hz-i hz-i--lock hz-i--sm" aria-hidden="true"></span><span class="hz-visually-hidden">${esc(text('ntf.channel.unavailable'))}</span></span></span>`;
  }
  function matrixHtml(prefs, alertsOn) {
    const disabledAttr = saving ? ' disabled' : '';
    const row = (titleKey, textKey, appCell, dataRow) => `
      <div class="hz-rows__row" role="row" data-ntf-row="${dataRow}">
        <span role="cell" style="display:flex;flex-direction:column;min-width:0"><span class="label">${esc(text(titleKey))}</span><span class="small hz-muted">${esc(text(textKey))}</span></span>
        ${appCell}
        ${channelCellDisabled()}
        ${channelCellDisabled()}
      </div>`;
    const budgetCell = `<span role="cell" style="display:flex;justify-content:center"><input class="hz-check" type="checkbox" data-ntf-budget${alertsOn ? ' checked' : ''}${disabledAttr} aria-label="${esc(text('ntf.row.budget.title') + ' · ' + text('ntf.matrix.col.app'))}"></span>`;
    const summaryCell = `<span role="cell" style="display:flex;justify-content:center"><input class="hz-check" type="checkbox" data-ntf-summary${prefs.summary.enabled ? ' checked' : ''}${disabledAttr} aria-label="${esc(text('ntf.row.summary.title') + ' · ' + text('ntf.matrix.col.app'))}"></span>`;
    const reviewCell = `<span role="cell" style="display:flex;justify-content:center"><span class="small hz-muted" title="${esc(text('ntf.always.on'))}"><span class="hz-i hz-i--lock hz-i--sm" aria-hidden="true"></span><span class="hz-visually-hidden">${esc(text('ntf.always.on'))}</span></span></span>`;
    return `<section class="hz-card" data-ntf-matrix aria-labelledby="ntfMatrixH" style="display:flex;flex-direction:column;gap:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <h2 class="heading" id="ntfMatrixH" style="margin:0">${esc(text('ntf.matrix.title'))}</h2>
        <button class="hz-btn hz-btn--secondary hz-btn--sm" type="button" data-ntf-inbox>${esc(text('ntf.inbox.link'))}</button>
      </div>
      <div class="hz-rows" role="table" aria-label="${esc(text('ntf.matrix.title'))}" style="--cols:minmax(0,1fr) 72px 72px 72px;--cols-phone:minmax(0,1fr) 44px 44px 44px">
        <div class="hz-rows__head" role="row"><span role="columnheader">${esc(text('ntf.matrix.col.event'))}</span><span role="columnheader" style="text-align:center">${esc(text('ntf.matrix.col.app'))}</span><span role="columnheader" style="text-align:center">${esc(text('ntf.matrix.col.email'))}</span><span role="columnheader" style="text-align:center">${esc(text('ntf.matrix.col.text'))}</span></div>
        ${row('ntf.row.budget.title', 'ntf.row.budget.text', budgetCell, 'budget')}
        ${row('ntf.row.summary.title', 'ntf.row.summary.text', summaryCell, 'summary')}
        ${row('ntf.row.review.title', 'ntf.row.review.text', reviewCell, 'review')}
      </div>
      <span class="small hz-muted">${esc(text('ntf.inbox.note'))}</span>
      <span class="small hz-muted">${esc(text('ntf.channel.email.note'))} ${esc(text('ntf.channel.text.note'))}</span>
    </section>`;
  }
  function quietHtml(prefs) {
    const N = core();
    const disabledAttr = saving ? ' disabled' : '';
    const quiet = prefs.quiet;
    let activeNote = '';
    if (quiet.enabled && N) {
      try {
        const end = N.quietEndAt(quiet, new Date());
        if (end) activeNote = `<span class="small hz-muted" data-ntf-quiet-active>${esc(text('ntf.quiet.active', { end: `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}` }))}</span>`;
      } catch { /* 时钟异常不阻断渲染 */ }
    }
    return `<section class="hz-card" data-ntf-quiet aria-labelledby="ntfQuietH" style="display:flex;flex-direction:column;gap:14px">
      <h2 class="heading" id="ntfQuietH" style="margin:0">${esc(text('ntf.quiet.title'))}</h2>
      <label class="hz-switchrow" style="min-height:44px;cursor:pointer"><span class="label">${esc(text('ntf.quiet.toggle'))}</span><input class="hz-switch" type="checkbox" data-ntf-quiet-toggle${quiet.enabled ? ' checked' : ''}${disabledAttr}></label>
      ${quiet.enabled ? `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(160px,100%),1fr));gap:12px">
        <label class="hz-field"><span class="hz-label">${esc(text('ntf.quiet.from'))}</span><input class="hz-input" type="time" step="60" required value="${esc(quiet.start)}" data-ntf-quiet-start${disabledAttr} aria-label="${esc(text('ntf.quiet.from'))}"></label>
        <label class="hz-field"><span class="hz-label">${esc(text('ntf.quiet.until'))}</span><input class="hz-input" type="time" step="60" required value="${esc(quiet.end)}" data-ntf-quiet-end${disabledAttr} aria-label="${esc(text('ntf.quiet.until'))}"></label>
      </div>` : ''}
      ${activeNote}
      <span class="small hz-muted">${esc(text('ntf.quiet.note'))}</span>
    </section>`;
  }
  function summaryHtml(prefs) {
    const disabledAttr = saving ? ' disabled' : '';
    const options = ['first-evening', 'first-morning', 'last-sunday']
      .map(v => `<option value="${v}"${prefs.summary.schedule === v ? ' selected' : ''}>${esc(text('ntf.summary.' + v))}</option>`).join('');
    return `<section class="hz-card" data-ntf-summary-card aria-labelledby="ntfSummaryH" style="display:flex;flex-direction:column;gap:12px">
      <h2 class="heading" id="ntfSummaryH" style="margin:0">${esc(text('ntf.summary.title'))}</h2>
      <label class="hz-switchrow" style="min-height:44px;cursor:pointer"><span class="label">${esc(text('ntf.summary.toggle'))}</span><input class="hz-switch" type="checkbox" data-ntf-summary-toggle${prefs.summary.enabled ? ' checked' : ''}${disabledAttr} aria-label="${esc(text('ntf.summary.toggle'))}"></label>
      <label class="hz-field"><span class="hz-label">${esc(text('ntf.summary.when'))}</span><select class="hz-select" data-ntf-summary-schedule${prefs.summary.enabled ? '' : ' disabled'}${disabledAttr} aria-label="${esc(text('ntf.summary.when'))}">${options}</select></label>
      <span class="small hz-muted">${esc(text('ntf.summary.note'))}</span>
    </section>`;
  }
  function whereHtml() {
    const line = (label, value, off) => `<span class="small" style="display:flex;justify-content:space-between;gap:12px"><span class="hz-muted">${esc(label)}</span><span${off ? ' class="hz-muted"' : ''}>${esc(value)}</span></span>`;
    return `<section class="hz-card hz-card--sunken" data-ntf-where aria-labelledby="ntfWhereH" style="display:flex;flex-direction:column;gap:8px">
      <h2 class="heading" id="ntfWhereH" style="margin:0">${esc(text('ntf.where.title'))}</h2>
      ${line(text('ntf.where.app'), text('ntf.where.app.value'), false)}
      ${line(text('ntf.where.email'), text('ntf.channel.unavailable'), true)}
      ${line(text('ntf.where.text'), text('ntf.channel.unavailable'), true)}
      <span class="small hz-muted">${esc(text('ntf.where.off'))}</span>
    </section>`;
  }
  function paint() {
    if (stale() || !rootEl) return;
    const prefs = prefsNow();
    const statusHtml = `${saving ? `<span class="small hz-muted" role="status" data-ntf-saving>${esc(text('ntf.saving'))}</span>` : ''}
      ${notice ? `<span class="hz-status hz-status--ok" role="status" data-ntf-saved>${esc(notice)}</span>` : ''}
      ${saveError ? `<span class="qz-formerror" role="alert" data-ntf-error>${esc(saveError)}</span>` : ''}`;
    const header = `<header style="display:flex;flex-direction:column;gap:4px">
      <h2 class="title-sm" style="margin:0">${esc(text('ntf.title'))}</h2>
      <span class="small hz-muted">${esc(text('ntf.subtitle'))}</span>
      <span class="small hz-muted">${esc(text('ntf.scope'))}</span>
      ${statusHtml}
    </header>`;
    if (!prefs || !core() || !bridge() || typeof bridge().setBudgetAlertsEnabled !== 'function' || typeof bridge().commitNotificationsPrefs !== 'function') {
      rootEl.innerHTML = `${header}<div class="qz-empty" data-ntf-unavailable>${esc(text('ntf.unavailable'))}</div>`;
      return;
    }
    rootEl.innerHTML = `${header}
      <div class="hz-pair">
        <div style="display:flex;flex-direction:column;gap:12px;min-width:0">${matrixHtml(prefs, alertsEnabledNow())}</div>
        <div style="display:flex;flex-direction:column;gap:16px">${quietHtml(prefs)}${summaryHtml(prefs)}${whereHtml()}</div>
      </div>`;
  }

  // ---------- 保存（全部经真实桥；失败还原乐观 UI，绝不假成功） ----------
  // 每次保存是一个独立 async 动作：saving 门 + 桥内 commit inFlight 双保险。
  // 成功后 store 权威已被提交层更新，paint 直接重读权威（无平行状态）。
  async function runSave(action) {
    if (stale() || saving) return;
    saving = true; notice = ''; saveError = '';
    paint();
    let failure = null;
    try { await action(); }
    catch (error) { failure = error; }
    saving = false;
    if (stale()) return;                       // 晚到响应：不写任何 DOM
    if (failure) saveError = text('ntf.save.error', { message: String((failure && failure.message) || failure) });
    else notice = text('ntf.saved');
    paint();
  }
  function toggleBudget(enabled) {
    return runSave(() => bridge().setBudgetAlertsEnabled(enabled));
  }
  function saveQuiet(patch) {
    const N = core();
    const prefs = prefsNow();
    if (!N || !prefs) return;
    const next = { ...prefs.quiet, ...patch };
    if (next.start === next.end) { notice = ''; saveError = text('ntf.quiet.same'); paint(); return; }
    return runSave(() => bridge().commitNotificationsPrefs({ quiet: next }, { scope: SCOPE }));
  }
  function saveSummary(patch) {
    const prefs = prefsNow();
    if (!prefs) return;
    const next = { ...prefs.summary, ...patch };
    return runSave(() => bridge().commitNotificationsPrefs({ summary: next }, { scope: SCOPE }));
  }
  function gotoInbox() {
    const h = host().QingZhangHzUI;
    if (h && typeof h.switchView === 'function') { h.switchView('inbox'); return; }
    const b = bridge();
    if (b && typeof b.navigateInbox === 'function') b.navigateInbox();
  }

  // ---------- 事件委托（绑在面板自有容器；paint 重建子树不丢监听） ----------
  function onChange(event) {
    if (stale() || saving) return;
    const target = event && event.target;
    if (!target || !target.hasAttribute) return;
    if (target.hasAttribute('data-ntf-budget')) return void toggleBudget(Boolean(target.checked));
    if (target.hasAttribute('data-ntf-summary') || target.hasAttribute('data-ntf-summary-toggle')) return void saveSummary({ enabled: Boolean(target.checked) });
    if (target.hasAttribute('data-ntf-quiet-toggle')) return void saveQuiet({ enabled: Boolean(target.checked) });
    if (target.hasAttribute('data-ntf-quiet-start') || target.hasAttribute('data-ntf-quiet-end')) {
      // time input：空/非法值不提交（清除中的中间态不打扰用户）。
      const value = String(target.value || '');
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return;
      return void saveQuiet(target.hasAttribute('data-ntf-quiet-start') ? { start: value } : { end: value });
    }
    if (target.hasAttribute('data-ntf-summary-schedule')) return void saveSummary({ schedule: String(target.value || '') });
  }
  function onClick(event) {
    if (stale()) return;
    const button = event && event.target && event.target.closest ? event.target.closest('button') : null;
    if (!button || button.disabled) return;
    if (button.hasAttribute('data-ntf-inbox')) gotoInbox();
  }
  if (rootEl) {
    rootEl.addEventListener('change', onChange);
    rootEl.addEventListener('click', onClick);
  }

  return {
    // 供测试取私有字典 key 清单（zh/en 集合一致性回归）。
    textKeys: lang => Object.keys(lang === 'en' ? en : zh),
    render(root) {
      if (disposed || !root || !rootEl) return;
      if (typeof root.replaceChildren === 'function') root.replaceChildren(rootEl);
      else { root.innerHTML = ''; root.appendChild(rootEl); }
      paint();
    },
    dispose() {
      disposed = true;
      if (rootEl) {
        rootEl.removeEventListener('change', onChange);
        rootEl.removeEventListener('click', onClick);
        if (rootEl.parentNode && typeof rootEl.parentNode.removeChild === 'function') rootEl.parentNode.removeChild(rootEl);
        rootEl.innerHTML = '';
      }
    },
  };
}