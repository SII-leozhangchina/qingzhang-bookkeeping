import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { createFileLedgerStore } from './ledger-store.mjs';
import { createLocalTables } from './server/storage/local-tables.mjs';
import { peerUID } from './server/mac-peer.mjs';
import { createApp, anyOriginGate, JSON_HEADERS } from './server/http-app.mjs';
import { createNodeHttpAdapter } from './server/node-http-adapter.mjs';
import { createStaticFallback } from './server/static.mjs';
import { createLedgerRoutes } from './server/features/ledger.mjs';
import { createOrganizationRoutes } from './server/features/organizations.mjs';
import { createGroupRoutes } from './server/features/groups.mjs';
import { createCommunityRoutes } from './server/features/communities.mjs';
import { createLocalOrganizations } from './server/adapters/local-organizations.mjs';
import { createLocalGroups } from './server/adapters/local-groups.mjs';
import { createLocalCommunities } from './server/adapters/local-communities.mjs';

process.umask(0o077);
const port = Number(process.env.PORT || 8791);
const host = '127.0.0.1';
const directory = resolve(process.env.FIRSTBOOKING_DATA || resolve(homedir(), '.local/share/firstbooking/accounts'));
const root = resolve(import.meta.dirname, 'dist');
if (process.platform !== 'darwin' || process.getuid() === 0) throw Error('Run as an ordinary macOS user.');
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid port');
const stat = statSync(directory);
if (stat.uid !== process.getuid() || (stat.mode & 0o077) || (directory + '/').startsWith(root + '/')) throw Error('Use a private data directory outside dist.');
const bindings = new Map();
const ids = new Set();
for (const { mac, uid, id, name, email, country } of JSON.parse(readFileSync(resolve(directory, 'bindings.json')))) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_.-]*$/.test(mac) || !Number.isInteger(uid) || uid < 500 ||
      !/^[0-9a-f-]{36}$/.test(id) || !name || !email || ids.has(id) || bindings.has(uid) ||
      execFileSync('/usr/bin/id', ['-u', mac], {encoding:'utf8'}).trim() !== String(uid)) throw Error('Invalid user binding');
  ids.add(id);
  bindings.set(uid, { id, name, email, country });
}
if (!bindings.size) throw Error('No Mac users configured');

const ledgerStore = createFileLedgerStore({ directory });
const localDev = createLocalTables({ dataDirectory: directory });
const readLedger = async id => (await ledgerStore.read(id))?.payload || null;
const clients = new WeakMap();
const sessions = new Map();
const authenticate = async ({headers}) => {
  const user = clients.get(headers);
  const session = sessions.get(headers.authorization);
  if (!user || session?.id !== user.id || session.until < Date.now()) return { ok: false, status: 401 };
  return { ok: true, user: { userId: user.id, name: user.name, email: user.email } };
};

const auth = [
  {method: 'GET', pattern: '/api/auth/config', handler: async () => ({
    status: 200, headers: JSON_HEADERS, body: { mode:'mac', required:true, organizations:true,
      accountDeletion:false, cloud:false, localdev:false }
  })},
  {method:'POST', pattern:'/api/mac/session', handler: async ({headers}) => {
    if (headers['x-firstbooking'] !== 'mac') return { status:403 };
    const user = clients.get(headers);
    for (const [key, session] of sessions) if (session.until <= Date.now()) sessions.delete(key);
    if (sessions.size >= 2048) sessions.delete(sessions.keys().next().value);
    const token = randomBytes(32).toString('base64url');
    sessions.set('Bearer ' + token, {id:user.id, until:Date.now()+24*3600_000});
    return {status:200,headers:JSON_HEADERS,body:{user,token}};
  }},
  {method:'DELETE', pattern:'/api/mac/session', handler: async ({headers}) => {
    if ((await authenticate({headers})).ok) sessions.delete(headers.authorization);
    return {status:204};
  }},
  {method:'GET', pattern:'/api/auth/verify', handler: async ({headers}) => {
    const verdict = await authenticate({headers});
    return verdict.ok ? {status:200,headers:JSON_HEADERS,body:verdict.user} : {status:401};
  }},
];
const guard = { authenticate, enabled:true, mutationOriginGate:anyOriginGate() };
const app = createApp({ modules: [
  auth,
  createLedgerRoutes({...guard, ledgerStore}),
  createOrganizationRoutes({...guard, organizationsApi:createLocalOrganizations({localDev,ledgerStore})}),
  createGroupRoutes({...guard, groupsApi:createLocalGroups({localDev,readLedger})}),
  createCommunityRoutes({...guard, communitiesApi:createLocalCommunities({localDev,readLedger})}),
] });
function originAllowed({headers,method}) {
  const authority = headers.host;
  if (authority !== host + ':' + port && authority !== 'localhost:' + port) return false;
  if (headers['sec-fetch-site'] && headers['sec-fetch-site'] !== 'same-origin') return false;
  if (headers.origin) return headers.origin === 'http://' + authority;
  return method === 'GET' || method === 'HEAD';
}
const handle = createNodeHttpAdapter({app, fallback:createStaticFallback({root}), originAllowed});
createServer(async (req,res) => {
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Content-Security-Policy',"connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'");
  try {
    const path = decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    if (path.startsWith('/api')) {
      res.setHeader('Cache-Control','no-store');
      if (!originAllowed(req)) return res.writeHead(403).end();
      const uid = await peerUID(req.socket);
      const user = bindings.get(uid);
      if (!user) return res.writeHead(403).end();
      clients.set(req.headers,user);
    }
    if (/^\/(?:signup|verify|recover)(?:\.html)?\/?$/.test(path)) return res.writeHead(302,{Location:'/login'}).end();
    await handle(req,res);
  } catch {
    if (!res.headersSent) res.writeHead(403,{'Cache-Control':'no-store'});
    res.end();
  }
}).listen(port,host,()=>console.log('Qingzhang listening on http://' + host + ':' + port));
