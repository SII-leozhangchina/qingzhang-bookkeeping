// server/http-app.mjs — seam 核心：路由表 + 请求值 → 响应描述符。
//
// 这是功能模块化的中心 seam（模块化单体，不是微服务接口——进程内调用与跨进程
// HTTP 在失败模式/超时/序列化上不同；本 seam 是未来放置 Remote*Http 之类远程
// Adapter 的位置）。
//
// 请求值（feature handler 唯一可见的东西，不含 body）：
//   { method, pathname, params, query, headers, origin, readBody }
// 响应描述符：
//   { status, headers, body }  body 为 undefined 时不写响应体（204/空）。
//
// 错误协议（唯一一种方式，不允许两种并存）：
//   - 已知业务失败：handler 返回响应描述符（含原有中文文案/特殊 header）。
//   - 意外异常：dispatch 兜底——console.error 记录 + 固定 500 响应
//     （不读取 error.status / 不用 error.message 拼内容，防止未知异常伪装业务响应）。
//
// body 为 pull 模式：readBody(maxBytes) 由 handler 在校验链最后一步调用
// （路由匹配 → Origin → 鉴权 → Content-Type → 读 body），杜绝预读导致
// 401→400 漂移。未匹配路由时 Adapter 负责耗尽并丢弃请求流。
//
// ============ 旧版（8e71d83:server.mjs）方法分发语义（集中在此，勿散落） ============
// 旧 server.mjs 的路由块是「路径块 + 块内方法 if 链」：所有方法先过块级
// enabled/Origin/鉴权门，门全过后才按方法分发——不支持的方法在门后 405，
// 门失败时 404/403/401 优先（即 405 绝不先于门）。方法分发采用「块」路由
// （method: '*'）复刻该语义：dispatch 匹配路径后把 method 交给块 handler，
// 由块 handler 决定 404/403/401/405 的先后——这是唯一的分发点，禁止各
// feature 零散硬编码方法例外。
//
// 405 语义：旧版的 405 分两种——块尾 405（/api/ledger、/api/local-ledger 为
// Allow: 'GET, POST'；/api/auth/account 为 Allow: 'DELETE'）在门之后；全局
// 静态前 405（Allow: 'GET, HEAD'）只对「没进入任何路由块」的路径生效，已由
// static.mjs 的 fallback 405 门承载。dispatch 层不再做「先方法后路径」的
// 405 预过滤（那是改造回归：405 抢在了门前面）。

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

// 意外异常的固定兜底（与旧行为一致的 JSON 头）。body 保持对象形态（响应
// 描述符契约：body 为对象，序列化由 Adapter writeResponse 统一承担）；
// 线上响应字节与原先的预序列化字符串完全一致。
const INTERNAL_ERROR_BODY = { message: '服务器内部错误' };

// ============ 旧版路径匹配兼容规则（集中封装，对照 8e71d83:server.mjs） ============
// 旧版的路径匹配共有三种写法，行为各不相同，这里是它们的逐字对照与集中实现：
//
// ① 精确相等（旧 :213/:243/:370：pathname === '/api/auth/account' 等）：
//    字符串全等。尾斜杠不命中（'/api/ledger/' !== '/api/ledger' → 落静态 404）；
//    连续斜杠/多余段同理不命中。compile() 的「字面路由」分支逐字复刻。
//
// ② split('/') 切片（旧 :424-425 orgs、:492-494 groups：orgId=split[3]、
//    tail=split[4]、expenseId=split[5]）：按 '/' 切开后取固定下标，空段用
//    || '' 兜住。推论（段边界路由必须全部满足）：
//      a. 尾斜杠被吞：'/api/organizations/<id>/' 的 split[4]='' → 等价
//         「:orgId 无 tail」，命中 detail。
//      b. 连续斜杠吞掉的是 :id 段本身：'/api/groups//<id>' 的 split[3]=''
//         （实测），经 || '' 兜底 groupId 为 falsy → 不进 :id 分支，块尾
//         404 固定文案。
//      c. 多余段被截断：'/api/organizations/<id>/visible/x' 的 tail 恒为
//         'visible'，多余段被忽略 → 仍命中 visible 路由。
//      d. 集合级精确匹配仍然全等：'/api/organizations' 与 '/api/groups' 的
//         if 是 pathname ===，尾斜杠不命中集合级，落到前缀兜底。
//    注意：orgs/groups 的路径分发不经过 compile() 的参数路由分支——它们是
//    'prefix:' 前缀块 + handler 内用 splitSlices（split('/') 固定下标
//    || '' 兜底）复刻旧版。compile() 的「参数路由」分支（filter 掉空段后
//    逐段对位比较）与旧版固定下标切片**在算法上不等价**：
//      - filter(Boolean) 会把空段全部去掉再做对位比较，固定下标则按位置取值；
//      - 对尾斜杠（a）与多余段（c）两种场景两者行为恰好一致（实测）；
//      - 对连续斜杠（b）：filter 后 ':id' 对位 '<id>'、段数相等 → 参数路由
//        会命中并返回 params.id='<id>'，而旧版固定下标 split[3]='' → falsy
//        → 不进 :id 分支 → 404。**两者结果不一致**（见针对性测试
//        http-app-compile.test.mjs 的「连续斜杠」用例）。
//    当前仓库没有任何 ':param' 参数路由在使用（全部路由是字面路由、
//    'prefix:' 前缀块或路径块 method:'*'），该分支仅作能力保留，其语义以
//    测试钉死，不声称与旧版全路径等价。
//
// ③ startsWith 前缀块（旧 :311 local-ledger、:382 orgs、:455 groups）：
//    前缀字符串比较，无段边界——'/api/organizationsfoo' 也进块（过门后 404
//    固定文案；local-ledger 块内 404 无文案）。compile() 的「前缀路由」
//    分支（'prefix:' 前缀 pattern）用 startsWith 复刻，不用段比较。
//
// 编码路径：pathname 已在 node-http-adapter.mjs 按 decodeURIComponent 恰好
// 解码一次，%2F 解码成真实 '/' 参与上述切分（旧行为），%252F 只解一层。
// 查询串不参与匹配（preview 的 account 参数走 query.searchParams）。
function compile(pattern) {
  // 前缀路由：'prefix:/api/organizations' —— 旧 startsWith 块语义（无段边界）。
  if (pattern.startsWith('prefix:')) {
    const prefix = pattern.slice('prefix:'.length);
    return {
      pattern,
      match(rawPathname) { return rawPathname.startsWith(prefix) ? {} : null; },
    };
  }
  const segments = pattern.split('/').filter(segment => segment !== '');
  const hasParams = segments.some(segment => segment.startsWith(':'));
  const allLiteral = segments.filter(segment => !segment.startsWith(':')).map(segment => '/' + segment).join('');
  return {
    pattern,
    match(rawPathname) {
      // ① 字面路由（无 ':' 无 '*'）：严格字符串相等（尾斜杠/空段一律不命中）。
      if (!hasParams) return rawPathname === pattern ? {} : null;
      // ② 参数路由：filter(Boolean) 去空段后逐段对位比较 + 段数相等。
      //    与旧版固定下标切片**不等价**（算法与结果都不同，见文件头 ② 项
      //    的对照说明与 http-app-compile.test.mjs 的针对性测试）；当前仓库
      //    无 ':param' 路由在使用，仅作能力保留。
      const parts = rawPathname.split('/').filter(part => part !== '');
      if (parts.length !== segments.length) return null;
      const params = {};
      for (let i = 0; i < segments.length; i++) {
        const segment = segments[i];
        if (segment.startsWith(':')) params[segment.slice(1)] = parts[i];
        else if (segment !== parts[i]) return null;
      }
      return params;
    },
  };
}

/**
 * createApp({ modules }) → { dispatch, routes }
 * modules: 数组，每项是一个 feature 模块返回的路由数组：
 *   [{ method, pattern, maxBodyBytes, handler }]
 * method 为 '*' 表示「路径块」路由（旧版路由块语义：块内所有方法先过门，
 * 方法分发由 handler 自己做，见文件头注释）。
 * dispatch(requestValue) → 响应描述符。不处理 Node req/res（见 node-http-adapter）。
 */
export function createApp({ modules }) {
  const routes = [];
  for (const module of modules) {
    for (const route of module) {
      routes.push({ ...route, matcher: compile(route.pattern) });
    }
  }
  return {
    routes,
    async dispatch(requestValue) {
      const { method, pathname } = requestValue;
      // 路由匹配只看路径不看方法：路径块（method:'*'）承接旧版「先门后方法」
      // 的分发语义；带方法的路由仅在方法相等时分发。
      for (const route of routes) {
        const params = route.matcher.match(pathname);
        if (params === null) continue;
        if (route.method !== '*' && route.method !== method) continue;
        try {
          const result = await route.handler({ ...requestValue, params });
          // null/undefined → 未处理：交静态回退（个别路由按需表达，见 static.mjs 的说法）。
          if (result === null || result === undefined) return null;
          return result;
        } catch (error) {
          console.error(`[http-app] ${method} ${pathname} 意外异常：`, error);
          return { status: 500, headers: JSON_HEADERS, body: INTERNAL_ERROR_BODY };
        }
      }
      return null; // 未匹配：交给静态回退（由 Adapter 处理）
    },
  };
}

// ============ 来源策略（mutation origin gate，集中定义） ============
// 旧行为里「写操作的 Origin 门」按部署来源分三种（8e71d83:server.mjs）：
//   - cloud（old:266 / :439）：Origin 必须精确等于 trustedOrigin（缺失也拒）。
//   - localdev（old:267 的 else / :440）：只要带 Origin 头。
//   - local（else 分支 / :439-440 都不命中）：orgs :id 变异无 Origin 门；ledger
//     POST 与 localdev 同款（仅要求带 Origin，old:267）。
// 这是一个「来源策略」能力：feature 接受 { mutationOriginGate }（函数），组合根
// 按模式注入上述三种之一——feature 不再感知 mode/trustedOrigin 环境变量。
// 两个工厂（exactOrigin/anyOrigin/none）即三种策略的显式表达，无新增空壳层。

/** cloud：Origin 精确等于 trustedOrigin（缺失 → false）。 */
export function exactOriginGate(trustedOrigin) {
  return origin => origin === trustedOrigin;
}
/** localdev / local 的 ledger POST：只要带 Origin 头。 */
export function anyOriginGate() {
  return origin => Boolean(origin);
}
/** local 的 orgs :id 变异：无 Origin 门。 */
export function noOriginGate() {
  return () => true;
}

/** 与旧路由一致的路径比较：原样字符串（'/api/ledger/' !== '/api/ledger'）。 */
export const legacyPath = { compile };

export { JSON_HEADERS };
