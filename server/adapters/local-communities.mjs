// server/adapters/local-communities.mjs — localdev file-backed Adapter for the
// community treasury (server/services/communities.mjs).
//
// Two stores behind one REST-shaped client, routed by table name:
//   organizations / organization_members → organizations.json (READ ONLY here:
//     memberships and admin roles are owned by the organizations service)
//   community_*                          → communities.json (one store instance, so
//     its write queue serialises every treasury write in this process)

import { createCommunitiesApi } from '../services/communities.mjs';

const ORG_TABLES = new Set(['organizations', 'organization_members']);
const COMMUNITY_TABLES = new Set(['community_settings', 'community_entries', 'community_requests', 'community_votes', 'community_dues']);

const tableOf = url => String(url).replace(/^https?:\/\/[^/]+/, '').replace(/^\/rest\/v1\//, '').split('?')[0];

export function createLocalCommunities({ localDev, now, readLedger = null } = {}) {
  const communityStore = localDev.createCommunityStore();
  return createCommunitiesApi({
    now,
    readLedger,
    createRestClient: {
      request: (url, init) => {
        const method = init?.method || 'GET';
        const body = init?.body ? JSON.parse(init.body) : undefined;
        const done = (rows, status = 200) => ({ ok: status < 400, status, json: async () => rows });
        const refuse = () => Promise.resolve({ ok: false, status: 405, json: async () => null });
        const table = tableOf(url);
        let store;
        if (ORG_TABLES.has(table)) {
          if (method !== 'GET') return refuse(); // never write memberships from here
          store = localDev.createOrgStore();
        } else if (COMMUNITY_TABLES.has(table)) store = communityStore;
        else return refuse();
        if (method === 'GET') return store.select(url).then(rows => done(rows));
        if (method === 'POST') return store.insert(url, body).then(rows => done(rows, 201));
        if (method === 'PATCH') return store.update(url, body).then(rows => done(rows));
        if (method === 'DELETE') return store.remove(url).then(() => ({ ok: true, status: 204, json: async () => null }));
        return refuse();
      },
    },
  });
}
