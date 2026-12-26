// =========================================================
// hz-ui/settings-notifications-bridge.js — 通知偏好/月度小结的写通道装配
// （Settings 通知特性专属；经典脚本，装载于 budget-alerts.js 之后、
//  app/bootstrap.js 之前——两个壳 dist/app.html 与 dist/hz-ui/app.html）。
//
// 职责：把 dist/settings-notifications.js 纯核心接到既有唯一提交通道：
//   - commitNotificationsPrefs(patch, {scope})：偏好写入。mutate 在 pending
//     副本上调 setQuiet/setSummary（白名单校验，非法整单拒绝），随后按
//     当前权威做小结到期投递（deliverSummary，纯派生）——同一次 POST 原子
//     落库。经 QingZhangHzLedgerCommitterFactory（bootstrap 装配的
//     ledger-committer：expectedRevision 乐观锁 + inFlight 防双击 + 迟到
//     成功/用户切换丢弃）提交；409/断网/校验失败保持 before，reject 给
//     调用方显示错误，绝不假成功。
//   - syncNotificationsOnInboxRead({scope})：收件箱读路径的到期检查
//     （应用打开/收件箱刷新时生成小结——没有后台守护进程）。到期且不在
//     免打扰窗口 → 一次权威提交生成真实收件箱条目；静音窗口内 → 排队
//     （不写、不投递），窗口结束后下一次读路径复查。绝不抛错阻断收件箱
//     渲染；inFlight/失败静默放弃，下次读路径自然重试。
//   - markNotificationRead(id, {now})：小结标已读（幂等纯核心 markRead，
//     一次权威提交，与 markBudgetAlertRead 同一形状）。
//   - notificationsUnreadCount(scope)/listNotificationItems(scope)：只读
//     投影（收件箱分区与徽标消费；纯读取绝不触发保存）。
//
// 隔离：一切读写都以 store 当前权威（当前用户账本）为输入；scope 键进
// item id（个人='personal'），跨用户由账本存储天然隔离，跨作用域由 id
// 前缀隔离。本文件不自行 POST、不绕过 committer、不写 localStorage。
// =========================================================
(function(root) {
  'use strict';

  const N = () => root.QingZhangSettingsNotifications || null;
  const pages = () => root.QingZhangHzAppPages || (root.QingZhangHzAppPages = {});
  const storeOf = () => {
    const holder = root.QingZhangHzAppRouter;
    return (holder && holder.store) || null;
  };
  const scopeOf = options => String((options && options.scope) || 'personal');
  const nowOf = options => (options && options.now instanceof Date) ? options.now : new Date();

  function committer() {
    const factory = root.QingZhangHzLedgerCommitterFactory;
    return typeof factory === 'function' ? factory() : null;
  }
  function toast(message) {
    const b = pages();
    if (typeof b.toast === 'function') { try { b.toast(message); } catch (e) { /* toast 失败不阻断 */ } }
  }
  function rerender() {
    try {
      const holder = root.QingZhangHzAppRouter;
      if (holder && holder.controller && typeof holder.controller.renderCurrent === 'function') holder.controller.renderCurrent();
    } catch (e) { /* 渲染失败不阻断（用户可手动刷新） */ }
  }
  function errorMessage(error) {
    return (error && error.message) ? error.message : '保存失败，请稍候重试。';
  }

  // 统一提交包装：与 actions-legacy commitLedgerAction 同语义（成功
  // rerender + 可选成功文案；失败 409 走存储警告条、其余 toast，权威保持
  // before）。silent=true 用于读路径自动投递：不打扰用户（无成功 toast），
  // 失败也静默（下一次读路径重试），但绝不假成功。
  async function commitNotifications({ mutate, message, silent }) {
    const instance = committer();
    if (!instance) { const error = Error('保存组件未初始化'); if (!silent) toast(error.message); return { ok: false, error }; }
    const result = await instance.commitAction({
      mutate,
      onCommitted: () => {
        rerender();
        if (!silent && message) toast(typeof message === 'function' ? message() : message);
      },
      onRejected: error => {
        if (silent) return;
        if (error && error.code === 'REVISION_CONFLICT') {
          const text = `${errorMessage(error)} 本次操作未保存。`;
          if (typeof root.QingZhangHzUIBridgeShowStorageWarning === 'function') root.QingZhangHzUIBridgeShowStorageWarning(text);
          else {
            const warning = typeof document !== 'undefined' ? document.querySelector('#storageWarning') : null;
            if (warning) {
              const node = document.querySelector('#storageWarningText');
              if (node) node.textContent = text;
              warning.hidden = false;
              warning.classList.remove('qz-hidden');
            }
          }
        }
        toast(errorMessage(error));
      },
    });
    return result;
  }

  // 偏好写入 + 同单到期投递（原子：一次 POST）。patch = { quiet?, summary? }。
  async function commitNotificationsPrefs(patch, options) {
    const core = N();
    const store = storeOf();
    if (!core || !store) throw Error('通知模块未加载，请刷新后重试。');
    const scope = scopeOf(options);
    const now = nowOf(options);
    const result = await commitNotifications({
      mutate: pending => {
        let next = pending;
        if (patch && patch.quiet) next = core.setQuiet(next, patch.quiet);
        if (patch && patch.summary) next = core.setSummary(next, patch.summary);
        pending.notifications = core.readPrefs(next);
        // 偏好变更后立即按新偏好复查到期（开启小结/改时间当场生效；
        // 静音窗口内 deliverSummary 纯派生判定不投递）。
        const delivery = core.deliverSummary(pending, now, scope);
        if (delivery.changed) pending.notifications = delivery.state.notifications;
      },
      message: () => {
        const I = root.QingZhangI18n;
        return I && I.lang() === 'en' ? 'Notification preferences saved.' : '通知偏好已保存。';
      },
    });
    if (result.ok) return result;
    throw result.error || Error('保存失败，请稍候重试。');
  }

  // 收件箱读路径的到期检查（应用打开/刷新时）。绝不抛错、绝不阻断渲染。
  // 到期才提交；未到期/静音排队/已投递 → 零写入（读收件箱本身零保存的
  // 既有纪律保持：只有真有到期小结才发生一次权威提交）。
  let syncInFlight = false;
  async function syncNotificationsOnInboxRead(options) {
    const core = N();
    const store = storeOf();
    if (!core || !store || syncInFlight) return { delivered: false };
    const scope = scopeOf(options);
    const now = nowOf(options);
    let verdict = null;
    try { verdict = core.dueSummary(store.getState(), now, scope); }
    catch (e) { return { delivered: false }; }
    if (!verdict || !verdict.due) return { delivered: false, queued: Boolean(verdict && verdict.queued) };
    syncInFlight = true;
    try {
      const result = await commitNotifications({
        silent: true,
        mutate: pending => {
          const delivery = core.deliverSummary(pending, now, scope);
          if (delivery.changed) pending.notifications = delivery.state.notifications;
        },
      });
      return { delivered: Boolean(result.ok) };
    } catch (e) {
      return { delivered: false };
    } finally {
      syncInFlight = false;
    }
  }

  // 小结标已读：幂等纯核心 markRead；一次权威提交（读状态写入 = 一次
  // expectedRevision 提交的单一形状，与 markBudgetAlertRead 同款）。
  async function markNotificationRead(id, options) {
    const core = N();
    const store = storeOf();
    if (!core || !store) throw Error('通知模块未加载，请刷新后重试。');
    const now = nowOf(options);
    const result = await commitNotifications({
      mutate: pending => {
        const marked = core.markRead(pending, String(id), now);
        pending.notifications = marked.state.notifications;
      },
      message: () => {
        const I = root.QingZhangI18n;
        return I && I.lang() === 'en' ? 'Marked as read.' : '已标为已读。';
      },
    });
    if (result.ok) return result;
    throw result.error || Error('保存失败，请稍候重试。');
  }

  // 只读投影（收件箱分区/徽标）：桥键缺席或核心未加载 → 空/0（如实空态）。
  function listNotificationItems(scope) {
    const core = N();
    const store = storeOf();
    if (!core || !store) return [];
    try { return core.listItems(store.getState(), String(scope || 'personal')); }
    catch (e) { return []; }
  }
  function notificationsUnreadCount(scope) {
    const core = N();
    const store = storeOf();
    if (!core || !store) return 0;
    try { return core.unreadCount(store.getState(), String(scope || 'personal')); }
    catch (e) { return 0; }
  }

  // 预算提醒的免打扰投影（收件箱第四源消费；与月度小结同一窗口判定）：
  // 窗口内未读提醒暂不展示/不计徽标，已读历史照常；快照与读状态原样保留
  // 在账本，窗口结束后同一批未读原 id 恢复。核心缺席 → 原样透传（不压）。
  function projectAlertsForQuiet(alerts, now) {
    const core = N();
    const store = storeOf();
    const list = Array.isArray(alerts) ? alerts : [];
    if (!core || !store) return { alerts: list, held: 0, releaseAt: null };
    try { return core.visibleAlerts(store.getState(), list, now instanceof Date ? now : new Date()); }
    catch (e) { return { alerts: list, held: 0, releaseAt: null }; }
  }
  // 当前免打扰窗口结束时刻（不在窗口 → null）：收件箱页据此设一次性
  // 恢复定时器（精确跨午夜退出；dispose 清除）。
  function quietReleaseAt(now) {
    const core = N();
    const store = storeOf();
    if (!core || !store) return null;
    try {
      const prefs = core.readPrefs(store.getState());
      return core.quietEndAt(prefs.quiet, now instanceof Date ? now : new Date());
    } catch (e) { return null; }
  }
  // 下一次窗口边界（进入 start 或退出 end）：收件箱页对两个方向都排
  // 一次性定时器——打开收件箱一分钟后才进入窗口也能准点静音。
  function nextQuietTransition(now) {
    const core = N();
    const store = storeOf();
    if (!core || !store) return null;
    try {
      const prefs = core.readPrefs(store.getState());
      return core.nextQuietTransition(prefs.quiet, now instanceof Date ? now : new Date());
    } catch (e) { return null; }
  }

  const b = pages();
  b.commitNotificationsPrefs = commitNotificationsPrefs;
  b.syncNotificationsOnInboxRead = syncNotificationsOnInboxRead;
  b.markNotificationRead = markNotificationRead;
  b.listNotificationItems = listNotificationItems;
  b.notificationsUnreadCount = notificationsUnreadCount;
  b.projectAlertsForQuiet = projectAlertsForQuiet;
  b.quietReleaseAt = quietReleaseAt;
  b.nextQuietTransition = nextQuietTransition;
})(typeof window === 'undefined' ? globalThis : window);