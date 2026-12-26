// server/features/billing-invoice.mjs — /api/billing/invoice-settings 路由（个人发票信息）。
//
// 接收能力：{ billingInvoiceApi, authenticate, mutationOriginGate }。
// billingInvoiceApi 是 createBillingInvoiceApi 实例（localdev 文件存储由组合
// 根构造）；mutationOriginGate 与 ledger POST 同款来源策略能力（localdev 注入
// anyOriginGate——带 Origin 即可，feature 不感知 mode/trustedOrigin）。
//
// 门序纪律（http-app.mjs 文件头）：路径块 → originAllowed → 鉴权 → 方法级
// Origin 门 → Content-Type → readBody（pull 模式，校验链最后才读 body）；
// 405 在门后。GET 是读操作，无 Origin 变异门。
//
// 隐私语义：这两个字段（invoiceName/email）只在 localdev 本机文件存储；
// feature 与 service 都没有任何外发（网络/第三方/云端）代码路径。
// body 白名单只有 invoiceName/email/expectedRevision——支付凭据（卡号/
// 有效期/CVV）不在白名单内，任何包含它们的请求一律 400。
//
// 非 localdev：createBillingInvoiceNotFoundRoutes 复刻 profiles 的 404 门
// 语义（进入即 404、无响应体、不做任何 Origin/鉴权检查，任何方法一律 404），
// cloud/local 模式绝不启用发票信息存储。

import { JSON_HEADERS } from '../http-app.mjs';

const MAX_INVOICE_BODY_BYTES = 8 * 1024;

export function createBillingInvoiceRoutes({ billingInvoiceApi, authenticate, mutationOriginGate }) {
  // 已知业务失败（service 抛 {status, message}）→ 响应描述符；这是本 feature
  // 唯一的异常翻译点（与 profiles feature 的 run 同款）。意外异常交给 dispatch 500。
  const run = async (action, status = 200) => {
    try {
      const payload = await action();
      return { status, headers: JSON_HEADERS, body: payload };
    } catch (error) {
      return { status: error.status || 500, headers: JSON_HEADERS, body: { message: error.message || '服务器内部错误' } };
    }
  };

  const parseBody = async readBody => {
    try { return JSON.parse((await readBody(MAX_INVOICE_BODY_BYTES)).toString('utf8')); }
    catch {
      // readBody 超限抛的错误同样落进这里（与 profiles/groups 的 parseBody
      // 同款写法）：超限与坏 JSON 统一 400『请求格式无效。』。
      throw { status: 400, message: '请求格式无效。' };
    }
  };

  // /api/billing 路径块：集合级 GET/PUT（无子路径资源——发票信息只有「本人」一份）。
  // 父级匹配精确限制为 '/api/billing/' 前缀（注册带尾斜杠）；'/api/billing'
  // 精确与 '/api/billingx'、'/api/billing-extra/…' 等相似前缀由同厂返回的第二个
  // 404 兜底路由承接——任何方法一律 404，绝不落到静态回退的 405。端点本身是
  // 字面精确匹配（尾斜杠/多余段/相似前缀一律 404）。
  const INVOICE_PATH = '/api/billing/invoice-settings';
  const block = async ctx => {
    const { method, pathname, origin, headers, readBody } = ctx;
    if (!ctx.originAllowed()) return { status: 403 };
    const verdict = await authenticate({ headers });
    if (!verdict.ok) return { status: verdict.status || 401 };
    const user = verdict.user;

    if (pathname === INVOICE_PATH) {
      if (method === 'GET') return run(() => billingInvoiceApi.getInvoiceSettings(user));
      if (method === 'PUT') {
        // 来源策略门（与 ledger POST 同款：localdev 带 Origin 即可）→ 403。
        if (!mutationOriginGate(origin)) return { status: 403 };
        if (headers['content-type']?.split(';')[0] !== 'application/json') return { status: 403 };
        return run(async () => {
          const body = await parseBody(readBody);
          return billingInvoiceApi.updateInvoiceSettings(user, body);
        });
      }
      // 门后块尾 405（集合级只支持 GET/PUT；405 绝不先于门）。
      return { status: 405, headers: { Allow: 'GET, PUT' } };
    }
    // 门后兜底：其他 /api/billing/* 路径（含尾斜杠/多余段）→ 404 固定文案。
    return { status: 404, headers: JSON_HEADERS, body: { message: '未知的发票信息接口。' } };
  };
  const prefixFallback = async () => ({ status: 404, headers: JSON_HEADERS, body: { message: '未知的发票信息接口。' } });

  return [
    { method: '*', pattern: 'prefix:/api/billing/', maxBodyBytes: MAX_INVOICE_BODY_BYTES, handler: block },
    { method: '*', pattern: 'prefix:/api/billing', handler: prefixFallback },
  ];
}

/**
 * 非 localdev 模式的发票信息 404 门：与 createProfileNotFoundRoutes 同款
 * 语义——进入即 404（无响应体），不做任何 Origin/鉴权检查，所有方法一律 404
 *（不是静态回退、不是 405）。cloud/local 绝不启用发票信息存储。
 */
export function createBillingInvoiceNotFoundRoutes() {
  const notFound = async () => ({ status: 404 });
  return [
    { method: '*', pattern: 'prefix:/api/billing', handler: notFound },
  ];
}
