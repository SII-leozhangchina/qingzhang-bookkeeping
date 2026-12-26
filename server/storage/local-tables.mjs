import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve, dirname } from 'node:path';
export function createLocalTables({ dataDirectory }) {
  const orgsFile = resolve(dataDirectory, 'organizations.json');
  const groupsFile = resolve(dataDirectory, 'groups.json');
  const communitiesFile = resolve(dataDirectory, 'communities.json');

  const readJson = async (file, fallback) => {
    let raw;
    try { raw = await readFile(file, 'utf8'); }
    catch (error) { if (error?.code === 'ENOENT') return fallback; throw error; }
    try { return JSON.parse(raw); }
    catch (error) {
      throw new Error(`本地开发数据文件损坏，拒绝继续（避免覆盖原文件）：${file}（${error.message}）。可删除该文件后重新初始化。`);
    }
  };
  const writeJson = async (file, value) => {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    const temporary = file + '.tmp-' + process.pid;
    try {
      await writeFile(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
      await rename(temporary, file);
    } catch (error) {
      await (await import('node:fs/promises')).unlink(temporary).catch(() => {});
      throw error;
    }
  };


  const eqValue = (row, key, raw) => {
    let value = raw;
    if (key === 'or') {
      return raw.replace(/^\(/, '').replace(/\)$/, '').split(',').some(condition => {
        const [column, rest] = condition.split('.eq.');
        return String(row[column]) === rest;
      });
    }
    // id=in.(a,b,c) 必须先落 in. 分支：旧写法 value.split(',') 会把 'in.(a' / 'b' / 'c)'
    // 当成三个完整 id，导致 ≥2 个 id 的查询整行丢失（复审 #4）。非 in. 的逗号列表保持原行为。
    if (key === 'id' && value.includes(',') && !value.startsWith('in.')) return value.split(',').includes(String(row.id));
    if (value.startsWith('eq.')) return String(row[key]) === value.slice(3);
    if (value.startsWith('in.')) return value.slice(3).replace(/[()]/g, '').split(',').includes(String(row[key]));
    return true; // 不认识的过滤器与真实 PostgREST 的 select=* 行为一致：不过滤
  };
  const matches = (row, params) => Object.entries(params)
    .filter(([key]) => key !== 'select' && !key.includes('.'))
    .every(([key, value]) => eqValue(row, key, String(value)));

  // 返回一个带 select/insert/update/remove 且形状与 organizations-api.mjs /
  // groups-api.mjs 的 supabase REST 调用兼容的“客户端”——它把这些调用落到本地 JSON 文件。
  // url 形如 /rest/v1/<table>?<query>（localdev 模式下无 host 前缀）。
  // organizations.json 的表结构与行为与抽工厂之前完全一致（重构不改语义）。
  const createRestFileStore = (file, tableNames) => {
    const emptyTables = () => Object.fromEntries(tableNames.map(name => [name, []]));
    const tablesOf = async () => ({ ...emptyTables(), ...(await readJson(file, emptyTables())) });
    const saveTables = async data => writeJson(file, data);
    let queue = Promise.resolve();
    const serialize = task => { queue = queue.then(task, task); return queue; };
    const queryOf = url => {
      const path = String(url).replace(/^https?:\/\/[^/]+/, '');
      const [tablePart, queryPart = ''] = path.replace(/^\/rest\/v1\//, '').split('?');
      const table = tablePart;
      const params = {};
      for (const [key, value] of new URLSearchParams(queryPart)) params[key] = value;
      return { table, params };
    };
    return {
      async select(url) {
        const { table, params } = queryOf(url);
        return serialize(async () => {
          const data = await tablesOf();
          let rows = (data[table] || []).filter(row => matches(row, params));
          if (params.order) {
            const [column, direction] = params.order.split('.');
            rows = [...rows].sort((a, b) => (String(a[column]) < String(b[column]) ? -1 : 1) * (direction === 'desc' ? -1 : 1));
          }
          return rows;
        });
      },
      async insert(url, rows) {
        const { table } = queryOf(url);
        return serialize(async () => {
          const data = await tablesOf();
          const created = (Array.isArray(rows) ? rows : [rows]).map(row => ({ ...row, id: row.id || randomUUID(), created_at: row.created_at || new Date().toISOString() }));
          data[table] = [...(data[table] || []), ...created];
          await saveTables(data);
          return created;
        });
      },
      async update(url, patch) {
        const { table, params } = queryOf(url);
        return serialize(async () => {
          const data = await tablesOf();
          const updated = [];
          data[table] = (data[table] || []).map(row => {
            if (matches(row, params)) { const next = { ...row, ...patch }; updated.push(next); return next; }
            return row;
          });
          await saveTables(data);
          return updated;
        });
      },
      async remove(url) {
        const { table, params } = queryOf(url);
        return serialize(async () => {
          const data = await tablesOf();
          data[table] = (data[table] || []).filter(row => !matches(row, params));
          await saveTables(data);
        });
      },
    };
  };


  const groups = createRestFileStore(groupsFile, ['groups', 'group_members', 'group_expenses', 'group_settlements']);
  const orgs = createRestFileStore(orgsFile, ['organizations', 'organization_members', 'account_sharings']);
  const communities = createRestFileStore(communitiesFile, ['community_settings', 'community_entries', 'community_requests', 'community_votes', 'community_dues']);
  return { createGroupStore: () => groups, createOrgStore: () => orgs, createCommunityStore: () => communities };
}
