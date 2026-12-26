const topics = [
  { id: 'entry', view: 'transactions', label: 'nav.transactions', icon: 'book-open' },
  { id: 'search', view: 'transactions', label: 'nav.transactions', icon: 'search' },
  { id: 'import', view: 'review', label: 'nav.review', icon: 'file-up' },
  { id: 'review', view: 'review', label: 'nav.review', icon: 'circle-check' },
  { id: 'insights', view: 'insights', label: 'nav.insights', icon: 'chart-pie' },
  { id: 'budget', view: 'budgets', label: 'mm.tabs.budgets', icon: 'wallet', requires: 'server' },
  { id: 'agent', view: 'agent', label: 'nav.agent', icon: 'compass' },
  { id: 'report', view: 'reports', label: 'mm.tabs.reports', icon: 'share-2', requires: 'server' },
  { id: 'organization', view: 'organizations', label: 'org.title', icon: 'users', requires: 'organizations' },
];

function icon(name) {
  const element = document.createElement('span');
  element.className = 'hz-i hz-i--' + name;
  element.setAttribute('aria-hidden', 'true');
  return element;
}

function topicElement(topic, t, cloud) {
  const prefix = 'help.' + topic.id;
  const details = document.createElement('details');
  details.dataset.helpTopic = topic.id;
  const summary = document.createElement('summary');
  summary.append(icon(topic.icon), t(prefix + '.question'), icon('chevron-down'));
  const steps = document.createElement('ol');
  for (const step of [1, 2, 3]) {
    const item = document.createElement('li');
    const localReportLink = topic.id === 'report' && step === 3 && !cloud;
    item.textContent = t(localReportLink ? 'help.report.localStep3' : prefix + '.step' + step);
    steps.append(item);
  }
  const link = document.createElement('a');
  link.className = 'hz-textbtn';
  const hash = '#/' + topic.view;
  // The alternate shell declares /app.html as its base for static assets.
  link.href = document.querySelector('base') ? location.pathname + location.search + hash : hash;
  link.append(t('help.open', { page: t(topic.label) }), icon('arrow-right'));
  const answer = document.createElement('div');
  answer.className = 'qz-help-answer';
  answer.append(steps, link);
  details.append(summary, answer);
  return details;
}

export function createPage({ store }) {
  let root, search, clear, list;
  let renderedFor = '';

  function filter() {
    const query = search.value.trim().toLowerCase();
    const words = query.split(/\s+/).filter(Boolean);
    let matches = 0;
    for (const topic of list.children) {
      const content = topic.textContent.toLowerCase();
      topic.hidden = !words.every(word => content.includes(word));
      if (!topic.hidden) matches++;
    }
    clear.hidden = !search.value;
    list.hidden = matches === 0;
    root.querySelector('#helpEmpty').hidden = matches !== 0;
    const status = root.querySelector('#helpStatus');
    status.textContent = query ? window.QingZhangI18n.t('help.matches', { n: matches, total: list.children.length }) : '';
  }

  function clearSearch() {
    search.value = '';
    filter();
    search.focus();
  }

  function mount(element) {
    root = element;
    search = root.querySelector('#helpSearch');
    clear = root.querySelector('#helpClear');
    list = root.querySelector('#helpTopics');
    search.addEventListener('input', filter);
    clear.addEventListener('click', clearSearch);
  }

  function render() {
    if (!root) return;
    const i18n = window.QingZhangI18n;
    const flags = store.getSyncFlags();
    const access = {
      server: flags.localDevMode || flags.syncMode === 'cloud',
      organizations: flags.orgEnabled && flags.authActive,
    };
    const key = [i18n.lang(), access.server, access.organizations, flags.syncMode].join('/');
    if (key === renderedFor) return;
    const available = topics.filter(topic => !topic.requires || access[topic.requires]);
    list.replaceChildren(...available.map(topic => topicElement(topic, i18n.t, flags.syncMode === 'cloud')));
    renderedFor = key;
    filter();
  }

  function unmount() {
    if (!root) return;
    search.removeEventListener('input', filter);
    clear.removeEventListener('click', clearSearch);
    search.value = '';
    list.replaceChildren();
    root = null;
    renderedFor = '';
  }

  return { id: 'help', mount, render, unmount, hasDraft: () => false };
}
