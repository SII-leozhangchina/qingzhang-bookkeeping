import { JSON_HEADERS } from '../http-app.mjs';
import { agentLedger } from '../services/agent-ledger.mjs';
import { askAgentModel } from '../services/agent-model.mjs';

const MAX_BODY_BYTES = 96 * 1024;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const errors = {
  AGENT_INVALID_REQUEST: [400, '请求格式无效，请检查月份或对话长度。', 'Check the month and conversation format or length.'],
  AGENT_UNCONFIGURED: [503, '尚未配置模型服务，可使用快捷查询。', 'The model is not configured. Quick queries are available.'],
  AGENT_RATE_LIMIT: [429, '本分钟的提问次数已用完，请稍后再试。', 'You have reached the per-minute question limit. Try again shortly.'],
  AGENT_BUSY: [429, '已有提问正在处理，请稍后再试。', 'A request is already running. Try again shortly.'],
  PROVIDER_RATE_LIMIT: [429, '模型服务的额度或频率已达上限，请稍后再试。', 'The model provider has reached its quota or rate limit.'],
  PROVIDER_TIMEOUT: [504, '等待模型回复超时，请稍后再试。', 'The model provider timed out. Try again later.'],
  PROVIDER_ERROR: [502, '模型服务未能返回有效回复，请检查服务端配置或稍后再试。', 'The model provider could not return a valid reply. Check its configuration or try again later.'],
  AGENT_LEDGER_ERROR: [500, '暂时无法读取账本汇总，请稍后再试。', 'The ledger summary is unavailable. Try again later.'],
};
const json = (status, body) => ({ status, headers: JSON_HEADERS, body });
function error(code, lang) {
  const [status, zh, en] = errors[code];
  return json(status, { code, message: lang === 'en' ? en : zh });
}
const onlyKeys = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).every(key => keys.includes(key));

function parseQuery(body) {
  if (!onlyKeys(body, ['intent', 'messages', 'month', 'lang'])) return null;
  if ('lang' in body && !['zh', 'en'].includes(body.lang)) return null;
  if ('month' in body && (typeof body.month !== 'string' || !MONTH.test(body.month))) return null;
  const month = body.month || agentLedger.currentMonth();
  const lang = body.lang || 'zh';
  if ('intent' in body) {
    if ('messages' in body || !['summary','review','budget'].includes(body.intent)) return null;
    return { intent: body.intent, month, lang };
  }
  const messages = body.messages;
  if (!Array.isArray(messages) || !messages.length || messages.length > 9 || messages.length % 2 === 0) return null;
  for (const [i, entry] of messages.entries()) {
    const role = i % 2 ? 'assistant' : 'user';
    if (!onlyKeys(entry, ['role','content']) || entry.role !== role || typeof entry.content !== 'string' ||
        !entry.content.trim() || entry.content.length > (role === 'user' ? 1200 : 4000)) return null;
  }
  return { messages, month, lang };
}

export function createAgentRoutes({ authenticate, mutationOriginGate, readLedger, config, fetchImpl = globalThis.fetch }) {
  // Entries contain timestamps/counts only. Keep concurrent calls single-flight
  // per signed-in identity even if the browser opens multiple tabs.
  const users = new Map();
  function reserve(userId) {
    const now = Date.now();
    for (const [id, slot] of users) {
      if (!slot.busy && slot.expires <= now) users.delete(id);
    }
    const slot = users.get(userId);
    if (slot?.busy) return { error: 'AGENT_BUSY' };
    if ((slot?.count || 0) >= 6 || (!slot && users.size >= 4096)) return { error: 'AGENT_RATE_LIMIT' };
    const next = slot || { count: 0, expires: now + 60_000 };
    next.busy = true;
    next.count++;
    users.set(userId, next);
    return { release: () => { next.busy = false; } };
  }

  async function handler(ctx) {
    if (!ctx.originAllowed()) return { status: 403, headers: JSON_HEADERS };
    const auth = await authenticate({ headers: ctx.headers });
    if (!auth.ok || !auth.user?.userId) return { status: auth.status || 401, headers: JSON_HEADERS };
    const statusRoute = ctx.pathname === '/api/agent/status';
    const allowed = statusRoute ? 'GET' : 'POST';
    if (ctx.method !== allowed) return { status: 405, headers: { ...JSON_HEADERS, Allow: allowed } };
    if (!statusRoute && !mutationOriginGate(ctx.origin)) return { status: 403, headers: JSON_HEADERS };
    if (ctx.query?.size) return error('AGENT_INVALID_REQUEST');
    if (statusRoute) return json(200, { configured: Boolean(config) });
    if (ctx.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') return { status: 415, headers: JSON_HEADERS };
    let query;
    try { query = parseQuery(JSON.parse((await ctx.readBody(MAX_BODY_BYTES)).toString('utf8'))); }
    catch { return error('AGENT_INVALID_REQUEST'); }
    if (!query) return error('AGENT_INVALID_REQUEST');
    const { lang, month } = query;
    const userId = auth.user.userId;
    if (!query.intent && !config) return error('AGENT_UNCONFIGURED', lang);
    const slot = query.intent ? null : reserve(userId);
    if (slot?.error) return error(slot.error, lang);
    try {
      const ledger = await readLedger(userId);
      if (query.intent) return json(200, { mode: 'local', month, answer: agentLedger.localAnswer(ledger, query) });
      const context = agentLedger.modelContext(ledger, month);
      const result = await askAgentModel(config, { messages: query.messages, context, lang }, fetchImpl);
      return result.error ? error(result.error, lang) : json(200, { mode: 'model', month, answer: result.answer });
    } catch { return error('AGENT_LEDGER_ERROR', lang); }
    finally { slot?.release(); }
  }

  return ['status','chat'].map(name => ({ method: '*', pattern: '/api/agent/' + name, maxBodyBytes: MAX_BODY_BYTES, handler }));
}
