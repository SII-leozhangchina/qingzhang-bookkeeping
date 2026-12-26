import { currentLedgerStore } from './server/storage/current-ledger.mjs';
import { createCloudApp } from './cloud-edge/app.mjs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { createJwksCache } from './server-auth.mjs';
import { createFileLedgerStore } from './ledger-store.mjs';
import { createApp, anyOriginGate, noOriginGate } from './server/http-app.mjs';
import { createNodeHttpAdapter } from './server/node-http-adapter.mjs';
import { createStaticFallback } from './server/static.mjs';
import { createAuthRoutes } from './server/features/auth.mjs';
import { createLocaldevAuthRoutes } from './server/features/localdev-auth.mjs';
import { createAgentRoutes } from './server/features/agent.mjs';
import { agentConfig } from './server/services/agent-model.mjs';
import { createLedgerRoutes } from './server/features/ledger.mjs';
import { createLocalLedgerRoutes, createLocaldevLocalLedgerRoutes } from './server/features/local-ledger.mjs';
import { createOrganizationRoutes } from './server/features/organizations.mjs';
import { createGroupRoutes, createGroupNotFoundRoutes } from './server/features/groups.mjs';
import { createLocalAuth } from './server/adapters/local-auth.mjs';
import { createSupabaseAuth } from './server/adapters/supabase-auth.mjs';
import { createLocalOrganizations } from './server/adapters/local-organizations.mjs';
import { createLocalGroups } from './server/adapters/local-groups.mjs';
import { createOrganizationsApi } from './server/services/organizations.mjs';
import { createReportShareRoutes, createReportShareNotFoundRoutes } from './server/features/report-shares.mjs';
import { createReportSharesApi } from './server/services/report-shares.mjs';
import { createProfileRoutes, createProfileNotFoundRoutes } from './server/features/profiles.mjs';
import { createProfilesApi } from './server/services/profiles.mjs';
import { createLocaldevSessionRoutes, createLocaldevSessionNotFoundRoutes } from './server/features/localdev-sessions.mjs';
import { createLocaldevSessionsApi } from './server/services/localdev-sessions.mjs';
import { createChildProfileRoutes, createChildProfileNotFoundRoutes } from './server/features/child-profiles.mjs';
import { createChildProfilesApi, createChildProfilesFileStore } from './server/services/child-profiles.mjs';
import { createBillingInvoiceRoutes, createBillingInvoiceNotFoundRoutes } from './server/features/billing-invoice.mjs';
import { createBillingInvoiceApi, createBillingInvoiceFileStore } from './server/services/billing-invoice.mjs';
import { createPrivacyRoutes, createPrivacyNotFoundRoutes } from './server/features/privacy.mjs';
import { createPrivacyApi } from './server/services/privacy.mjs';
import { createLocalPrivacyStore } from './server/adapters/local-privacy.mjs';
import { computeSummary, createPrivacyViewsApi, createAccessLogger } from './server/services/privacy-views.mjs';

const ledgerDirectory = process.env.QINGZHANG_LOCALDEV_DATA
  ? resolve(process.env.QINGZHANG_LOCALDEV_DATA)
  : resolve(import.meta.dirname, 'data');
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';
const supabaseUrl = process.env.SUPABASE_URL ? process.env.SUPABASE_URL.replace(/\/$/, '') : '';
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || '';
const supabaseServiceKey = process.env.SUPABASE_SERVICE_KEY || '';
const authRequired = Boolean(supabaseUrl && supabaseAnonKey);
const organizationsEnabled = Boolean(authRequired && supabaseServiceKey);
// MODE: 'cloud' (public deployment), 'local' (legacy desktop file mode),
// or 'localdev' (isolated local development environment — signed test users,
// file-backed organizations, dedicated data directory; never loads Supabase).
const mode = process.env.QINGZHANG_MODE || (supabaseServiceKey ? 'cloud' : 'local');
// 独立业务仓库仅提供真实业务页面，不包含原设计包演示预览。
const root = resolve(import.meta.dirname, 'dist');
const trustedOrigin = process.env.TRUSTED_ORIGIN || '';
// 设备缓存密钥根材料（独立于服务凭据；缺失/弱配置由路由层安全降级为
// {available:false}）。生成方式：openssl rand -base64 32
const cacheKeySecret = process.env.COFFER_CACHE_KEY_SECRET || '';
const cacheKeyVersion = Number(process.env.COFFER_CACHE_KEY_VERSION || 1);
const agent = agentConfig(name => process.env[name]);
const jwksCache = createJwksCache();

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535');
}

// Production must never fall back to the no-login local mode.
if (mode === 'cloud') {
  for (const [name, value] of [['SUPABASE_URL', supabaseUrl], ['SUPABASE_ANON_KEY', supabaseAnonKey], ['SUPABASE_SERVICE_KEY', supabaseServiceKey], ['TRUSTED_ORIGIN', trustedOrigin]]) {
    if (!value) throw new Error(`云端模式缺少 ${name}，拒绝启动（不会退回无登录模式）。`);
  }
}
if (mode === 'local' && trustedOrigin) {
  throw new Error('TRUSTED_ORIGIN 已配置但 QINGZHANG_MODE 未设为 cloud；本地开发不需要该变量。');
}

// localdev：独立本地开发环境。必须在独立的 QINGZHANG_LOCALDEV_DATA 目录上运行，
// 并且明确拒绝任何 SUPABASE_*/TRUSTED_ORIGIN 配置，防止本地开发继承生产配置。
let localDev = null;
if (mode === 'localdev') {
  if (!process.env.QINGZHANG_LOCALDEV_DATA) throw new Error('QINGZHANG_MODE=localdev 需要 QINGZHANG_LOCALDEV_DATA 指向专用开发数据目录（例如 .local-dev-data）。');
  if (supabaseUrl || supabaseAnonKey || supabaseServiceKey) throw new Error('localdev 模式检测到 SUPABASE_* 环境变量：本地开发不得继承生产云配置，请使用 node scripts/demo.mjs 启动本地体验。');
  if (trustedOrigin) throw new Error('localdev 模式不允许配置 TRUSTED_ORIGIN。');
  // localdev 只允许绑定回环地址。若默认 host=0.0.0.0，originAllowed 的 localServer
  // 判定会对所有登录/账本接口静默返回 403；启动期显式失败优于运行期排障。
  if (!['127.0.0.1', '::1'].includes(host)) throw new Error('localdev 模式必须绑定回环地址：请设置 HOST=127.0.0.1。');
  const { createLocalDevEnv } = await import('./localdev.mjs');
  localDev = createLocalDevEnv({ dataDirectory: ledgerDirectory });
}

const originAllowed = makeOriginAllowed();

function makeOriginAllowed() {
  return request => {
    if (mode === 'cloud') {
      const origin = request.headers.origin;
      return !origin || origin === trustedOrigin;
    }
    // local / localdev：回环 + same-origin + same-site + 绑定地址四重检查（旧行为）。
    let requestHost = '', sameOrigin = false;
    try {
      requestHost = new URL(`http://${request.headers.host || 'invalid'}`).hostname;
      sameOrigin = !request.headers.origin || new URL(request.headers.origin).host === request.headers.host;
    } catch { return false; }
    const localAddress = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress);
    const localHost = ['localhost', '127.0.0.1', '[::1]'].includes(requestHost);
    const sameSite = !request.headers['sec-fetch-site'] || request.headers['sec-fetch-site'] === 'same-origin';
    const localServer = ['127.0.0.1', '::1'].includes(host);
    return localAddress && localHost && sameOrigin && sameSite && localServer;
  };
}

function createLocalApp() {
  const ledgerStore = currentLedgerStore(createFileLedgerStore({ directory: ledgerDirectory }));
  const authenticate = localDev
    ? createLocalAuth({ localDev })
    : createSupabaseAuth({ supabaseUrl, supabaseAnonKey, mode, jwksCache });

  const readLedger = async ownerId => {
    const document = await ledgerStore.read(ownerId);
    return document?.payload || null;
  };

  const organizationsApi = localDev
    ? createLocalOrganizations({ localDev, ledgerStore })
    : (organizationsEnabled
      ? createOrganizationsApi({ supabaseUrl, serviceKey: supabaseServiceKey, readLedger })
      : null);

  const groupsApi = localDev ? createLocalGroups({ localDev }) : null;

  const authRoutes = createAuthRoutes({
    // 旧行为（8e71d83:server.mjs:214）：/api/auth/account 仅在 cloud && authRequired
    // 时进入路由块，其余模式 404（组合根不注册该路径，路径块 404 门在此表达）。
    accountRoutesEnabled: false,
    config: localDev
      ? async () => ({
        required: true, supabaseUrl: '', anonKey: '', organizations: true,
        accountDeletion: false, mode: 'localdev', localdev: true, cloud: false,
        users: await localDev.listUsers(),
      })
      : () => ({ required: authRequired, supabaseUrl: authRequired ? supabaseUrl : '', anonKey: authRequired ? supabaseAnonKey : '', organizations: organizationsEnabled, accountDeletion: false, mode, cloud: false }),
    // 旧行为（8e71d83:server.mjs:370-377）：localdev（localDev 非空）走
    // resolveUser 的 localdev 分支；无 authRequired（且非 localdev）→ 无条件
    // 200 {userId:null}；其余 resolveUser 失败 → error.status||401。
    verify: async ({ headers }) => {
      if (!authRequired && !localDev) return { ok: true, user: { userId: null } };
      const verdict = await authenticate({ headers });
      if (verdict.ok) return { ok: true, user: verdict.user };
      return { ok: false, status: verdict.status };
    },
    authenticate,
    trustedOrigin,
  });

  const ledgerMutationOriginGate = anyOriginGate();
  const orgMutationOriginGate = mode === 'localdev' ? anyOriginGate() : noOriginGate();

  const ledgerRoutes = createLedgerRoutes({
    ledgerStore,
    authenticate,
    enabled: Boolean(authRequired || localDev),
    mutationOriginGate: ledgerMutationOriginGate,
    cacheKey: { secret: cacheKeySecret, keyVersion: cacheKeyVersion },
  });

  const localLedgerRoutes = localDev
    ? createLocaldevLocalLedgerRoutes({ ledgerStore, authenticate, authRequired })
    : createLocalLedgerRoutes({
      ledgerDirectory,
      ledgerStore,
      authenticate,
      authRequired,
    });

  // Privacy 访问日志/偏好裁剪的延迟注入闭包：org/group/report 路由先于
  // privacy 装配创建，故用闭包持有「稍后赋值」的 logger/preferencesOf，
  // 请求时（装配完成后）才解引用——避免捕获 undefined（localdev 真实日志）。
  let privacyLoggerRef = null;
  let privacyPreferencesRef = null;
  const privacyLogAccess = eventOrEvents => {
    if (!privacyLoggerRef) return;
    return Array.isArray(eventOrEvents) ? privacyLoggerRef.recordMany(eventOrEvents) : privacyLoggerRef.record(eventOrEvents);
  };
  const privacyPreferencesOf = userId => (privacyPreferencesRef ? privacyPreferencesRef(userId) : null);

  const organizationRoutes = createOrganizationRoutes({
    organizationsApi: organizationsApi || null,
    authenticate,
    enabled: Boolean(organizationsEnabled || localDev),
    mutationOriginGate: orgMutationOriginGate,
    logAccess: privacyLogAccess,
  });

  const groupRoutes = groupsApi ? createGroupRoutes({
    groupsApi, authenticate, logAccess: privacyLogAccess,
    preferencesOf: privacyPreferencesOf,
  }) : createGroupNotFoundRoutes();

  const reportSharesApi = localDev
    ? createReportSharesApi({ store: localDev.createReportShareStore() })
    : null;
  const reportShareRoutes = reportSharesApi ? createReportShareRoutes({
    reportSharesApi, authenticate, mutationOriginGate: ledgerMutationOriginGate, logAccess: privacyLogAccess,
  }) : createReportShareNotFoundRoutes();

  const profilesApi = localDev ? createProfilesApi({ store: localDev.createProfileStore(), now: () => Date.now() }) : null;
  const profileRoutes = localDev ? createProfileRoutes({
    profilesApi,
    authenticate,
    mutationOriginGate: ledgerMutationOriginGate,
  }) : createProfileNotFoundRoutes();

  const localdevAuthRoutes = localDev ? createLocaldevAuthRoutes({
    listUsers: async () => {
      const users = await localDev.listUsers();
      return Promise.all(users.map(async user => {
        try {
          const view = await profilesApi.getProfile({ userId: user.id, email: user.email, name: user.name });
          return { id: user.id, email: user.email, name: view.profile.displayName || user.name };
        } catch { return { id: user.id, email: user.email, name: user.name }; }
      }));
    },
    register: localDev.registerUser,
    login: localDev.tokenForSession,
    // 真实撤销（第二阶段）：POST /api/localdev/logout 读取 Bearer（不回显）→
    // verify 后撤销调用者当前凭证（新格式撤销 sid；旧格式已在 verify 时按治理
    // 机制认领）+ 推进本人 cutoff → 「登出后同令牌访问受保护接口 → 401」真实
    // 成立。无 Bearer/无效凭证仍 204 如实不撤销（幂等）。
    logout: localDev.logoutByToken,
    displayNameFor: async user => {
      const view = await profilesApi.getProfile({ userId: user.id, email: user.email, name: user.name });
      return view.profile.displayName || user.name;
    },
  }) : [];

  const localdevSessionRoutes = localDev ? createLocaldevSessionRoutes({
    sessionsApi: createLocaldevSessionsApi({ store: localDev.createSessionStore(), now: () => Date.now() }),
    authenticate,
    mutationOriginGate: ledgerMutationOriginGate,
  }) : createLocaldevSessionNotFoundRoutes();

  const childProfileRoutes = localDev ? createChildProfileRoutes({
    childProfilesApi: createChildProfilesApi({ store: createChildProfilesFileStore(resolve(ledgerDirectory, 'family-kids.json')), now: () => Date.now() }),
    authenticate,
    mutationOriginGate: ledgerMutationOriginGate,
  }) : createChildProfileNotFoundRoutes();

  const billingInvoiceRoutes = localDev ? createBillingInvoiceRoutes({
    billingInvoiceApi: createBillingInvoiceApi({ store: createBillingInvoiceFileStore(resolve(ledgerDirectory, 'billing-invoice-settings.json')), now: () => Date.now() }),
    authenticate,
    mutationOriginGate: ledgerMutationOriginGate,
  }) : createBillingInvoiceNotFoundRoutes();

  // ---- Privacy（A 授权/偏好 + B 只读视图）localdev 装配 ----
  // 与 cloud 同契约同语义：同一份 createPrivacyApi 业务规则 + 文件存储替身
  //（consume 单串行任务 = 检查+消费+审计原子；关系退出惰性永久作废）。
  // groups/orgs/report-shares 的 logAccess 注入兼容单事件与批量数组。
  let privacyRoutes = createPrivacyNotFoundRoutes();
  if (localDev) {
    const privacyStore = createLocalPrivacyStore({
      filePath: resolve(ledgerDirectory, 'privacy.json'),
      groupStore: localDev.createGroupStore(),
      orgStore: localDev.createOrgStore(),
    });
    const privacyApi = createPrivacyApi({
      store: privacyStore,
      readLedger,
      computeSummary,
      profileOf: async userId => {
        const users = await localDev.listUsers();
        const identity = users.find(item => item.id === userId);
        if (!identity) return null;
        const view = await profilesApi.getProfile({ userId: identity.id, email: identity.email, name: identity.name });
        return { displayName: view.profile.displayName || identity.name, timezone: view.profile.timezone || '' };
      },
    });
    const viewsApi = createPrivacyViewsApi({
      readLedger, groupsApi, organizationsApi, reportSharesApi,
      preferencesOf: privacyApi.preferencesFor,
      grantsOf: privacyApi.grantsOf, requestsOf: privacyApi.requestsOf,
      logStore: privacyStore.logStore,
    });
    const accessLogger = createAccessLogger(privacyStore.logStore);
    privacyLoggerRef = accessLogger;
    privacyPreferencesRef = privacyApi.preferencesFor;
    privacyRoutes = createPrivacyRoutes({
      privacyApi, viewsApi, authenticate, mutationOriginGate: ledgerMutationOriginGate,
    });
  }

  return createApp({ modules: [
    authRoutes,
    localdevAuthRoutes,
    localDev ? createAgentRoutes({ authenticate, mutationOriginGate: ledgerMutationOriginGate, readLedger, config: agent }) : [],
    ledgerRoutes,
    localLedgerRoutes,
    organizationRoutes,
    groupRoutes,
    reportShareRoutes,
    profileRoutes, localdevSessionRoutes, childProfileRoutes, billingInvoiceRoutes,
    privacyRoutes,
  ] });
}

const app = mode === 'cloud'
  ? createCloudApp({ supabaseUrl, supabaseAnonKey, serviceKey: supabaseServiceKey, trustedOrigin, cacheKeySecret, cacheKeyVersion, agent })
  : createLocalApp();

const fallback = createStaticFallback({ root });
const handle = createNodeHttpAdapter({ app, fallback, originAllowed });

const server = createServer(async (request, response) => {
  await handle(request, response);
});

server.listen(port, host, () => {
  console.log(`Qingzhang (${mode}) listening on ${host}:${port}`);
  if (localDev) {
    console.log(`[localdev] 独立本地开发环境：数据目录 ${ledgerDirectory}`);
    console.log(`[localdev] 本地测试身份仅在本进程内有效，与生产 Supabase 认证完全隔离；组织数据存 ${resolve(ledgerDirectory, 'organizations.json')}`);
  }
});
