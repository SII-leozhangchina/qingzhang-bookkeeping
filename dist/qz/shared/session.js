// The server determines identity from the macOS owner of the loopback client.
// Tokens live only in memory and are accepted only for that same OS identity.
let session, ready;
export const currentUser = () => session?.user || null;
export const sessionMode = () => 'mac';
export const sessionConfig = () => ({ mode:'mac', users:session ? [session.user] : [], organizations:true, accountDeletion:false });
export const isSignedIn = () => Boolean(session);
export const authHeaders = async () => session ? { Authorization:'Bearer ' + session.token } : {};

export async function initSession() {
  if (sessionStorage.getItem('mac-signed-out') === 'yes') return { user:null };
  return ready ||= (async () => {
    const response = await fetch('/api/mac/session', {
      method:'POST', headers:{'X-FirstBooking':'mac'}, cache:'no-store'
    });
    if (!response.ok) throw Error('无法识别当前 Mac 用户，请检查本机账号绑定。');
    session = await response.json();
    return session;
  })().catch(error => { ready = null; throw error; });
}

function clearEntryDrafts() {
  for (const key of Object.keys(sessionStorage)) if (key.startsWith('qz.entry.v1:')) sessionStorage.removeItem(key);
}

export async function signOut() {
  clearEntryDrafts();
  sessionStorage.setItem('mac-signed-out','yes');
  try {
    await fetch('/api/mac/session', {method:'DELETE',headers:await authHeaders()});
  } finally {
    session = ready = null;
    location.replace('/login');
  }
}

export function sessionExpired() {
  clearEntryDrafts();
  session = ready = null;
  sessionStorage.setItem('mac-signed-out','yes');
  location.replace('/login?next=' + encodeURIComponent(location.pathname + location.search));
}

/** Only same-site app paths are allowed as a post-login destination. */
export function safeNext(value, fallback = '/app/') {
  const text = String(value || '');
  if (!/^\/app(?:\/|[?#]|$)/.test(text) || /[\\\u0000-\u001f\u007f]/.test(text)) return fallback;
  try {
    const base = 'https://example.invalid';
    const rawPath = decodeURIComponent(text.split(/[?#]/, 1)[0]);
    if (rawPath.split('/').some(segment => segment === '.' || segment === '..')) return fallback;
    const url = new URL(text, base);
    const decoded = decodeURIComponent(url.pathname);
    if (/[\\\u0000-\u001f\u007f]/.test(decoded)) return fallback;
    const normalized = new URL(decoded, base);
    if (url.origin !== base || normalized.origin !== base || !/^\/app(?:\/|$)/.test(normalized.pathname)) return fallback;
    return url.pathname + url.search + url.hash;
  } catch { return fallback; }
}
