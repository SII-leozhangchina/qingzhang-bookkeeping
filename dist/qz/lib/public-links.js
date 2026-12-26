// Share links carry untrusted display data, never payment instructions to execute.
export function invitationDestination(code) {
  return /^[A-Z0-9]{6}$/i.test(String(code || '')) ? `/app/together/join?code=${encodeURIComponent(code)}` : '/app/together/join';
}

export function decodePayRequest(fragment, now = Date.now()) {
  const parts = new URLSearchParams(String(fragment).replace(/^#/, ''));
  const token = parts.get('d');
  if (parts.getAll('d').length !== 1 || !token || token.length > 16000 || !/^[\w-]+$/.test(token)) throw Error('invalid');
  let data;
  try {
    const bytes = Uint8Array.from(atob(token.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch { throw Error('invalid'); }
  if (data?.v !== 1 || typeof data.amount !== 'number' || !Number.isFinite(data.amount) || data.amount <= 0 || data.amount > 1e12 || !/^[A-Z]{3}$/.test(data.currency || '')) throw Error('invalid');
  for (const key of ['group', 'groupId', 'to', 'toEmail', 'from', 'note', 'expires']) if (typeof data[key] !== 'string' || data[key].length > 500) throw Error('invalid');
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(data.expires);
  if (dateOnly) {
    const date = new Date(`${data.expires}T00:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== data.expires) throw Error('invalid');
  }
  const expires = dateOnly ? new Date(`${data.expires}T23:59:59`).getTime() : Date.parse(data.expires);
  if (!Number.isFinite(expires)) throw Error('invalid');
  if (expires <= now) throw Error('expired');
  return { v: 1, group: data.group, groupId: data.groupId, to: data.to, toEmail: data.toEmail, from: data.from, note: data.note, amount: data.amount, currency: data.currency, expires: data.expires };
}
