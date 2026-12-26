const tasks = [
  {intent: 'summary', view: 'insights', icon: 'chart-pie'},
  {intent: 'review', view: 'review', icon: 'list-checks'},
  {intent: 'budget', view: 'budgets', icon: 'wallet'},
];
const localOwner = Symbol('browser ledger');
const text = (key, args) => window.QingZhangI18n.t('agent.' + key, args);
const shanghaiMonth = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit'});
const icon = name => `<span class="hz-i hz-i--${name}" aria-hidden="true"></span>`;
function deviceMonth(date = new Date()) {
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
}

function layout() {
  // Only first-party translations and the fixed task list enter this template.
  // User questions and answers are inserted via textContent below.
  return `<div class="qz-agent">
    <header class="qz-agent-head">
      <span class="hz-avatar hz-avatar--agent">${icon('compass')}</span>
      <div><h1 class="headline" id="agentTitle">${text('title')}</h1><p class="hz-muted">${text('intro')}</p></div>
    </header>
    <section class="hz-card hz-card--agent qz-agent-card" aria-labelledby="agentQuick">
      <div class="qz-agent-heading"><div><h2 class="heading" id="agentQuick">${text('quick')}</h2><p class="small">${text('quick.note')}</p></div>
        <label class="qz-agent-tools small" for="agentMonth">${text('month')} <input class="hz-input" type="month" id="agentMonth" required></label></div>
      <div class="qz-agent-questions">${tasks.map(({intent, icon: glyph}) =>
        `<button type="button" data-agent-intent="${intent}">${icon(glyph)}<span>${text(intent)}</span>${icon('chevron-right')}</button>`).join('')}</div>
      <p class="small hz-muted" id="agentMonthNote" hidden></p>
    </section>
    <div id="agentLog" class="hz-chat qz-agent-log" role="log" aria-label="${text('privateLog')}" aria-live="polite"></div>
    <aside id="agentError" class="qz-agent-feedback" role="alert" hidden><span></span><button type="button" class="hz-textbtn" data-agent-retry>${text('retry')}</button></aside>
    <section class="hz-card qz-agent-card" aria-labelledby="agentChat">
      <div class="qz-agent-heading"><h2 class="heading" id="agentChat">${text('chat')}</h2>
        <button class="hz-textbtn qz-agent-tools" data-agent-clear type="button" hidden>${text('clear')}</button></div>
      <div class="qz-agent-feedback"><p class="hz-muted" id="agentStatus" role="status"></p>
        <button type="button" class="hz-textbtn" data-agent-refresh hidden>${text('refresh')}</button></div>
      <p class="small hz-muted" id="agentPrivacy">${text('privacy')}</p>
      <form id="agentForm" class="hz-agentbar" autocomplete="off">
        <label for="agentQuestion" class="hz-visually-hidden">${text('question')}</label>
        <textarea id="agentQuestion" rows="2" maxlength="1200" aria-describedby="agentStatus agentPrivacy" placeholder="${text('placeholder')}" disabled></textarea>
        <button id="agentSend" class="hz-btn hz-btn--agent" type="submit" disabled>${icon('send')}${text('send')}</button>
      </form>
      <p class="small hz-muted">${text('session')}</p>
    </section>
  </div>`;
}

function bubble(label, value, mode, task, month) {
  const row = document.createElement('div');
  row.className = 'hz-msg' + (mode === 'user' ? ' hz-msg--me' : '');
  const body = document.createElement('div');
  const meta = document.createElement('div');
  meta.className = 'hz-msg__meta';
  meta.textContent = label;
  const content = document.createElement('div');
  content.className = 'hz-msg__bubble';
  const message = document.createElement('p');
  message.className = 'qz-agent-message qz-amount';
  message.textContent = value;
  content.append(message);
  if (mode !== 'user') content.dataset.agentAnswer = mode;
  if (task) {
    const link = document.createElement('a');
    link.className = 'hz-textbtn';
    link.dataset.agentLink = task.intent;
    // The alternate shell declares a <base>; preserve its current pathname.
    link.href = location.pathname + location.search + '#/' + task.view;
    if (task.intent === 'summary') link.hash += '?month=' + encodeURIComponent(month);
    const linkKey = task.intent === 'review' && month !== deviceMonth() ? 'openOther.' : 'open.';
    link.textContent = text(linkKey + task.intent);
    content.append(link);
  }
  body.append(meta, content);
  row.append(body);
  return row;
}

export function createPage({store, orgFetch}) {
  let root, owner, lang, status, statusRequest, chatRequest, pending, failure;
  let month;
  let exchanges = [];
  let unsubscribe;
  const get = selector => root.querySelector(selector);
  const provider = () => store.getSyncFlags().localDevMode ? window.QingZhangLocalDevAuth : window.QingZhangAuth;
  function usesServerLedger() {
    const flags = store.getSyncFlags();
    return flags.localDevMode || flags.syncMode === 'cloud';
  }
  function currentMonth(now = new Date()) {
    return usesServerLedger() ? shanghaiMonth.format(now) : deviceMonth(now);
  }
  function activeOwner() {
    const flags = store.getSyncFlags();
    if (!usesServerLedger() && !flags.authRequired) return localOwner;
    const id = provider()?.currentUser()?.id;
    return flags.authActive && id && id === flags.currentUserId ? id : null;
  }

  function abortRequests() {
    statusRequest?.abort();
    chatRequest?.abort();
    statusRequest = chatRequest = null;
  }
  function clearConversation() {
    chatRequest?.abort();
    chatRequest = pending = failure = null;
    exchanges = [];
    get('#agentQuestion').value = '';
    drawLog();
    drawControls();
  }
  function lock() {
    abortRequests();
    owner = null;
    status = 'locked';
    clearConversation();
  }
  function isCurrent() {
    if (!root || !owner) return false;
    if (owner === activeOwner()) return true;
    lock();
    return false;
  }
  function taskLabel(task) {
    return text(task.intent === 'summary' && month !== currentMonth() ? 'selectedSummary' : task.intent);
  }
  function drawLog() {
    const log = get('#agentLog');
    const nodes = [];
    for (const item of exchanges) {
      nodes.push(bubble(text('you'), item.task ? taskLabel(item.task) : item.question, 'user'));
      nodes.push(bubble(text(item.task ? 'ruleAnswer' : 'modelAnswer') + ' · ' + month, item.answer, item.task ? 'local' : 'model', item.task, month));
    }
    if (pending) nodes.push(bubble(text('you'), pending.task ? taskLabel(pending.task) : pending.question, 'user'));
    log.replaceChildren(...nodes);
  }
  function drawControls() {
    const question = get('#agentQuestion');
    const canAsk = status === 'configured';
    get('#agentStatus').dataset.state = status;
    get('#agentStatus').textContent = text(pending ? (pending.task ? 'querying' : 'thinking') : status);
    get('[data-agent-refresh]').hidden = status !== 'error' && status !== 'unconfigured';
    get('#agentPrivacy').hidden = !canAsk;
    get('#agentMonth').disabled = !owner;
    const now = new Date();
    const scout = currentMonth(now), budgets = deviceMonth(now);
    const monthNote = get('#agentMonthNote');
    monthNote.hidden = scout === budgets;
    monthNote.textContent = monthNote.hidden ? '' : text('monthDifference', {scout, budgets});
    get('[data-agent-intent="summary"] > span:nth-child(2)').textContent = taskLabel(tasks[0]);
    question.disabled = !canAsk;
    question.readOnly = !!pending;
    get('#agentSend').disabled = !canAsk || !!pending || !question.value.trim();
    get('[data-agent-clear]').hidden = !exchanges.length && !pending && !failure && !question.value;
    for (const button of root.querySelectorAll('[data-agent-intent]')) button.disabled = !owner || !!pending;
    const error = get('#agentError');
    error.hidden = !failure;
    error.firstElementChild.textContent = failure ? text(failure.key) : '';
    get('[data-agent-retry]').hidden = !failure || (!failure.task && !canAsk);
  }

  async function checkStatus() {
    if (!isCurrent() || !usesServerLedger()) return;
    statusRequest?.abort();
    const request = statusRequest = new AbortController();
    const timer = setTimeout(() => request.abort(), 12000);
    status = 'loading';
    drawControls();
    try {
      const result = await orgFetch('/api/agent/status', {cache: 'no-store', signal: request.signal});
      if (typeof result?.configured !== 'boolean') throw Error();
      if (isCurrent() && statusRequest === request) status = result.configured ? 'configured' : 'unconfigured';
    } catch (error) {
      if (!isCurrent() || statusRequest !== request) return;
      if (error.status === 401 || error.status === 403) { lock(); return; }
      status = 'error';
    } finally {
      clearTimeout(timer);
      if (isCurrent() && statusRequest === request) { statusRequest = null; drawControls(); }
    }
  }
  async function ask(task, question) {
    if (!isCurrent() || pending || (!task && (!question || status !== 'configured'))) return;
    const args = {month, lang};
    const request = chatRequest = new AbortController();
    const timer = setTimeout(() => request.abort(), 45000);
    pending = {task, question};
    failure = null;
    drawLog();
    drawControls();
    try {
      let answer;
      if (!usesServerLedger()) {
        answer = window.QingZhangAgentQuery.localAnswer(store.getState(), {...args, intent: task.intent});
      } else {
        const body = {...args};
        if (task) body.intent = task.intent;
        else {
          // Only explicit free-form exchanges go to the model. Rule results stay private.
          body.messages = exchanges.filter(item => !item.task).slice(-4).flatMap(item => [
            {role: 'user', content: item.question}, {role: 'assistant', content: item.answer.slice(0, 4000)},
          ]);
          body.messages.push({role: 'user', content: question});
        }
        const reply = await orgFetch('/api/agent/chat', {method: 'POST', body: JSON.stringify(body), signal: request.signal});
        if (reply?.mode !== (task ? 'local' : 'model')) throw Error();
        answer = reply.answer;
      }
      if (!isCurrent() || chatRequest !== request) return;
      if (typeof answer !== 'string' || !answer.trim()) throw Error();
      exchanges.push({task, question, answer});
      if (!task) get('#agentQuestion').value = '';
    } catch (error) {
      if (!isCurrent() || chatRequest !== request) return;
      if (error.status === 401 || error.status === 403) { lock(); return; }
      if (error.code === 'AGENT_UNCONFIGURED') status = 'unconfigured';
      const key = error.status === 429 ? 'rate' : error.status === 504 || request.signal.aborted ? 'timeout' : 'failed';
      failure = {task, question, key};
    } finally {
      clearTimeout(timer);
      if (isCurrent() && chatRequest === request) {
        chatRequest = pending = null;
        drawLog();
        drawControls();
      }
    }
  }
  function onClick(event) {
    if (event.target.closest('[data-agent-link="budget"]') && isCurrent() && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      store.setRuntime({budgetsFocusMonth: month});
    }
    const target = event.target.closest('button');
    if (!target || !isCurrent()) return;
    if (target.hasAttribute('data-agent-clear')) clearConversation();
    else if (target.hasAttribute('data-agent-refresh')) checkStatus();
    else if (target.hasAttribute('data-agent-retry') && failure) ask(failure.task, failure.question);
    else if (target.dataset.agentIntent) {
      const task = tasks.find(item => item.intent === target.dataset.agentIntent);
      if (task) ask(task, '');
    }
  }
  function onSubmit(event) {
    event.preventDefault();
    ask(null, get('#agentQuestion').value.trim());
  }
  function onInput(event) {
    if (!isCurrent()) return;
    if (event.target.id === 'agentMonth') return;
    if (failure && !failure.task) failure = null;
    drawControls();
  }
  function onMonthChange(event) {
    if (event.target.id !== 'agentMonth' || !isCurrent()) return;
    const selected = event.target.value;
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(selected) && selected !== month) {
      month = selected;
      clearConversation();
    }
    event.target.value = month;
  }
  function onStorage(event) {
    const key = store.getSyncFlags().localDevMode ? 'qingzhang-localdev-session' : 'qingzhang-auth';
    if (owner === localOwner || (event.key !== key && event.key !== null)) return;
    try {
      if (owner && event.newValue && JSON.parse(event.newValue)?.user?.id === owner) return;
    } catch { /* Invalid stored sessions are cleared along with signed-out sessions. */ }
    lock();
  }
  function mount(element) {
    root = element;
    owner = activeOwner();
    lang = window.QingZhangI18n.lang();
    status = !owner ? 'locked' : usesServerLedger() ? 'loading' : 'offline';
    root.innerHTML = layout();
    month ??= currentMonth();
    get('#agentMonth').value = month;
    root.addEventListener('submit', onSubmit);
    root.addEventListener('input', onInput);
    root.addEventListener('change', onMonthChange);
    root.addEventListener('click', onClick);
    window.addEventListener('pagehide', lock);
    window.addEventListener('storage', onStorage);
    if (owner && owner !== localOwner) {
      unsubscribe = provider()?.onAuthStateChange?.(isCurrent);
      checkStatus();
    }
  }
  function render() {
    if (!root) return;
    isCurrent();
    if (lang !== window.QingZhangI18n.lang()) {
      lang = window.QingZhangI18n.lang();
      const draft = get('#agentQuestion').value;
      root.innerHTML = layout();
      get('#agentMonth').value = month;
      get('#agentQuestion').value = draft;
      drawLog();
    }
    drawControls();
  }
  function unmount() {
    if (!root) return;
    abortRequests();
    unsubscribe?.();
    root.removeEventListener('submit', onSubmit);
    root.removeEventListener('input', onInput);
    root.removeEventListener('change', onMonthChange);
    root.removeEventListener('click', onClick);
    window.removeEventListener('pagehide', lock);
    window.removeEventListener('storage', onStorage);
    root.replaceChildren();
    root = owner = pending = failure = null;
    exchanges = [];
  }
  return {id: 'agent', mount, render, unmount, hasDraft: () => false};
}
