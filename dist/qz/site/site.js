// Language, appearance and offline support for local pages.
import { detectLang, setLang, lang, onLangChange } from '../shared/i18n.js';
import { applyPrefs, storedPrefs } from '../shared/prefs.js';
import { registerServiceWorker } from '../shared/pwa.js';

const ATTRS = ['placeholder', 'aria-label', 'title', 'alt', 'content'];

function translateAttributes(code) {
  for (const attr of ATTRS) {
    for (const element of document.querySelectorAll(`[data-zh-${attr}]`)) {
      if (!element.hasAttribute(`data-en-${attr}`)) element.setAttribute(`data-en-${attr}`, element.getAttribute(attr) || '');
      element.setAttribute(attr, element.getAttribute(code === 'zh' ? `data-zh-${attr}` : `data-en-${attr}`));
    }
  }
  const titleZh = document.querySelector('meta[name="qz-title-zh"]')?.content;
  if (titleZh) {
    if (!document.documentElement.dataset.titleEn) document.documentElement.dataset.titleEn = document.title;
    document.title = code === 'zh' ? titleZh : document.documentElement.dataset.titleEn;
  }
  for (const select of document.querySelectorAll('select[data-qz-lang]')) select.value = code;
}

function chooseLanguage(code) {
  setLang(code, { persist: true });
  const url = new URL(window.location.href);
  url.searchParams.set('lang', code);
  window.history.replaceState(window.history.state, '', url);
}

export function initSite() {
  applyPrefs(storedPrefs(), { persist: false });
  setLang(detectLang(), { persist: false });
  translateAttributes(lang());
  onLangChange(translateAttributes);
  for (const select of document.querySelectorAll('select[data-qz-lang]')) {
    select.value = lang();
    select.addEventListener('change', () => chooseLanguage(select.value));
  }
  document.addEventListener('click', event => {
    const skip = event.target.closest?.('a.qz-skip[href="#main"]');
    if (skip && document.querySelector('#public-pay')) {
      event.preventDefault();
      const main = document.querySelector('#main');
      main?.setAttribute('tabindex', '-1');
      main?.focus();
      main?.scrollIntoView();
      return;
    }
  });
  registerServiceWorker();
}

initSite();
