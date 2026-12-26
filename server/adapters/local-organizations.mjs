// server/adapters/local-organizations.mjs — localdev 文件后端 Adapter。
//
// 包装 createOrganizationsApi({ createRestClient, readLedger })：把旧
// server.mjs:393-403 的内联 fake-fetch REST 适配器（localDev.createOrgStore）
// 搬到这里，与 createOrganizationsApi 的注入点对齐。
// supabase 分支不需要独立 Adapter 文件——createOrganizationsApi({ supabaseUrl,
// serviceKey, readLedger }) 本身就是（避免只转发一次调用的空壳）。

import { createOrganizationsApi } from '../services/organizations.mjs';

export function createLocalOrganizations({ localDev, ledgerStore }) {
  const readLedger = async ownerId => {
    const document = await ledgerStore.read(ownerId);
    return document?.payload || null;
  };
  return createOrganizationsApi({
    createRestClient: {
      request: (url, init) => {
        const method = init?.method || 'GET';
        const body = init?.body ? JSON.parse(init.body) : undefined;
        const done = (rows, status = 200) => ({ ok: status < 400, status, json: async () => rows });
        const store = localDev.createOrgStore();
        if (method === 'GET') return store.select(url).then(rows => done(rows));
        if (method === 'POST') return store.insert(url, body).then(rows => done(rows, 201));
        if (method === 'PATCH') return store.update(url, body).then(rows => done(rows));
        if (method === 'DELETE') return store.remove(url).then(() => ({ ok: true, status: 204, json: async () => null }));
        return Promise.resolve({ ok: false, status: 405, json: async () => null });
      },
    },
    readLedger,
  });
}
