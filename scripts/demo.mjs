// Local walkthrough for the README. No cloud or external model credentials.
import { resolve } from 'node:path';
import { createLocalDevEnv } from '../localdev.mjs';

const port = Number(process.argv[2] ?? 8788);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('请输入有效的端口号，例如 node scripts/demo.mjs 8789');
}
for (const key of Object.keys(process.env)) {
  if (/^(SUPABASE_|QZ_AGENT_|COFFER_CACHE_KEY_|TRUSTED_ORIGIN$)/i.test(key)) delete process.env[key];
}

const dataDirectory = resolve(import.meta.dirname, '..', '.local-dev-data', 'demo');
Object.assign(process.env, {
  QINGZHANG_MODE: 'localdev',
  QINGZHANG_LOCALDEV_DATA: dataDirectory,
  HOST: '127.0.0.1',
  PORT: String(port),
});
const dev = createLocalDevEnv({ dataDirectory });
await dev.registerUser({ email: 'demo@example.test', name: 'Demo' });
console.log(`打开 http://127.0.0.1:${port}/app.html 并选择 Demo。仅用于本机体验，请使用示例数据。`);
await import('../server.mjs');
