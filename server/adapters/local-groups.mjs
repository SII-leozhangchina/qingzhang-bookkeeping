// Localdev group storage adapter; business rules live in server/services.
import { createGroupsApi } from '../services/groups.mjs';

export function createLocalGroups({ localDev, readLedger = null }) {
  return createGroupsApi({
    readLedger,
    createRestClient: {
      request: (url, init) => {
        const method = init?.method || 'GET';
        const body = init?.body ? JSON.parse(init.body) : undefined;
        const done = (rows, status = 200) => ({ ok: status < 400, status, json: async () => rows });
        const store = localDev.createGroupStore();
        if (method === 'GET') return store.select(url).then(rows => done(rows));
        if (method === 'POST') return store.insert(url, body).then(rows => done(rows, 201));
        if (method === 'PATCH') return store.update(url, body).then(rows => done(rows));
        if (method === 'DELETE') return store.remove(url).then(() => ({ ok: true, status: 204, json: async () => null }));
        return Promise.resolve({ ok: false, status: 405, json: async () => null });
      },
    },
  });
}
