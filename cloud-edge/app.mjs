import { currentLedgerStore } from '../server/storage/current-ledger.mjs';
import { createSupabaseLedgerStore } from '../ledger-store.mjs';
import { createJwksCache, deleteOwnAccount, supabaseServiceHeaders } from '../server-auth.mjs';
import { createCloudCollaboration } from '../server/adapters/cloud-collaboration.mjs';
import { createSupabaseAuth } from '../server/adapters/supabase-auth.mjs';
import { createCloudSessionGuard, createCloudSettingsRoutes } from '../server/cloud-settings.mjs';
import { createAgentRoutes } from '../server/features/agent.mjs';
import { createAuthRoutes } from '../server/features/auth.mjs';
import { createGroupRoutes } from '../server/features/groups.mjs';
import { createLedgerRoutes } from '../server/features/ledger.mjs';
import { createLocaldevSessionNotFoundRoutes } from '../server/features/localdev-sessions.mjs';
import { createOrganizationRoutes } from '../server/features/organizations.mjs';
import { createReportShareRoutes } from '../server/features/report-shares.mjs';
import { createPrivacyRoutes } from '../server/features/privacy.mjs';
import { createApp, exactOriginGate } from '../server/http-app.mjs';
import { createOrganizationsApi } from '../server/services/organizations.mjs';
import { createPrivacyApi, createCloudPrivacyStore } from '../server/services/privacy.mjs';
import { computeSummary, createPrivacyViewsApi, createAccessLogger } from '../server/services/privacy-views.mjs';
import { createProfilesApi } from '../server/services/profiles.mjs';

export function createCloudApp({ supabaseUrl, supabaseAnonKey, serviceKey, trustedOrigin, cacheKeySecret = '', cacheKeyVersion = 1, agent = null, fetchImpl = globalThis.fetch }) {
  for (const [name, value] of Object.entries({ supabaseUrl, supabaseAnonKey, serviceKey, trustedOrigin })) {
    if (!value?.trim()) throw new Error('Missing required cloud configuration: ' + name);
  }
  if (supabaseAnonKey === serviceKey || supabaseAnonKey.startsWith('sb_secret_')) {
    throw new Error('The public Supabase key must differ from the server credential.');
  }
  const options = { supabaseUrl, serviceKey };
  // fetchImpl 是上游 HTTP 能力注入（默认 globalThis.fetch）：测试用合成替身
  // 断言实际发出的查询（如条件读取只 select revision），生产行为不变。
  const ledgerStore = currentLedgerStore(createSupabaseLedgerStore({ ...options, fetchImpl }));
  const identity = createSupabaseAuth({ supabaseUrl, supabaseAnonKey, mode: 'cloud', jwksCache: createJwksCache() });
  const sessionGuard = createCloudSessionGuard(options);
  const authenticate = async request => {
    const verdict = await identity(request);
    return verdict.ok ? sessionGuard({ ...request, user: verdict.user }) : verdict;
  };
  const gates = { authenticate, mutationOriginGate: exactOriginGate(trustedOrigin) };
  const readLedger = async owner => (await ledgerStore.read(owner))?.payload || null;
  const organizationsApi = createOrganizationsApi({
    ...options, readLedger,
  });
  const { groupsApi, reportSharesApi } = createCloudCollaboration(options);

  // ---- Privacy（A 授权/偏好 + B 只读视图）组合根装配 ----
  // 存储：窄 RPC（qz_privacy_op / qz_privacy_consume / privacy_record_access）
  // + settings_documents kind='privacy' 的 version CAS（scripts/privacy-schema.sql）。
  const privacyStore = createCloudPrivacyStore({ ...options, fetchImpl });
  // 所有者时区/显示名来源：settings_documents kind='profile'（缺失回退
  // Asia/Shanghai / id 首段；绝不回退 email）。惰性单例 store 读取。
  const profileOf = async userId => {
    try {
      const [row] = await fetchImpl(String(supabaseUrl).replace(/\/$/, '')
        + `/rest/v1/settings_documents?user_id=eq.${userId}&kind=eq.profile&select=payload`, {
        headers: supabaseServiceHeaders(serviceKey),
      }).then(response => response.ok ? response.json() : []);
      return row?.payload ? { displayName: row.payload.displayName || '', timezone: row.payload.timezone || '' } : null;
    } catch { return null; }
  };
  const privacyApi = createPrivacyApi({
    store: privacyStore, readLedger, computeSummary, profileOf,
    idPattern: /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,
  });
  const viewsApi = createPrivacyViewsApi({
    readLedger, groupsApi, organizationsApi, reportSharesApi,
    preferencesOf: privacyApi.preferencesFor,
    grantsOf: privacyApi.grantsOf, requestsOf: privacyApi.requestsOf,
    logStore: privacyStore.logStore,
  });
  // B 的 groups/organizations/report-shares feature 的 logAccess 注入：
  // 兼容单事件对象与批量数组（createAccessLogger best-effort，失败不影响业务）。
  const accessLogger = createAccessLogger(privacyStore.logStore);
  const logAccess = eventOrEvents => Array.isArray(eventOrEvents)
    ? accessLogger.recordMany(eventOrEvents)
    : accessLogger.record(eventOrEvents);

  return createApp({ modules: [
    createAuthRoutes({
      authenticate, trustedOrigin, verify: authenticate, accountRoutesEnabled: true,
      config: () => ({
        required: true, supabaseUrl, anonKey: supabaseAnonKey, organizations: true,
        accountDeletion: true, mode: 'cloud', cloud: true,
      }),
      deleteAccount: (user, password) => deleteOwnAccount(user, password, { ...options, anonKey: supabaseAnonKey }),
    }),
    // cacheKey：缓存密钥授予能力。secret 缺失/无效 → 路由安全降级
    // {available:false}；绝不把 serviceKey/anonKey 当客户端密钥材料。
    createLedgerRoutes({ ...gates, ledgerStore, enabled: true, cacheKey: { secret: cacheKeySecret, keyVersion: cacheKeyVersion } }),
    createAgentRoutes({ ...gates, readLedger, config: agent, fetchImpl }),
    createOrganizationRoutes({ ...gates, organizationsApi, enabled: true, logAccess }),
    createGroupRoutes({ ...gates, groupsApi, logAccess, preferencesOf: privacyApi.preferencesFor }),
    createReportShareRoutes({ ...gates, reportSharesApi, logAccess }),
    // 单一 /api/privacy 块（协调者方案 1）：A 的 requests/grants/preferences
    // 与 B 的 overview/view/activity 都在本块分发，避免双前缀块互相遮蔽。
    createPrivacyRoutes({ ...gates, privacyApi, viewsApi }),
    createCloudSettingsRoutes({ ...options, ...gates }),
    createLocaldevSessionNotFoundRoutes(),
  ] });
}
