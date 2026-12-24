/**
 * Cloudflare Pages 上的代理：/api/v1/* 转发到学校 Canvas。
 * 浏览器因此不需要跨域，也不需要单独的 Worker 域名。
 *
 * 网页文件不经过这里：_routes.json 只把 /api/* 交给它，其余由 Cloudflare 直接返回，
 * 又快又不占免费额度。网页的安全响应头写在 _headers。
 */
// Canvas 前面的 CloudFront 会拒绝没有 User-Agent 的请求（返回 403 HTML），
// 所以代理必须带一个固定的浏览器标识。
const UPSTREAM_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 CanvasLite/2.0.2';

const RESPONSE_HEADERS = ['content-type', 'content-disposition', 'link', 'x-rate-limit-remaining', 'retry-after', 'www-authenticate'];

function httpsOrigin(value) {
  try {
    const url = new URL(String(value || '').trim());
    if (url.protocol === 'https:' && url.hostname.includes('.') && url.pathname === '/' &&
        !url.username && !url.password && !url.port && !url.search && !url.hash) return url.origin;
  } catch {
    // 缺少地址或格式无效。
  }
  return null;
}

function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

const error = (message, status, headers) => json({ errors: [{ message }] }, status, headers);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return error('此代理仅支持读取。', 405, { Allow: 'GET, HEAD' });
    }

    const canvasOrigin = httpsOrigin(env.CANVAS_ORIGIN);
    // 登录页来问这个站点配的是哪所学校，好把地址填上
    if (url.pathname === '/api/canvas-lite') return json({ canvas: canvasOrigin });
    if (!url.pathname.startsWith('/api/v1/')) return error('没有这个接口。', 404);

    if (!canvasOrigin) return error('请在 Cloudflare Pages 设置中配置 CANVAS_ORIGIN。', 503);
    if (httpsOrigin(request.headers.get('X-Canvas-Host')) !== canvasOrigin) {
      return error('登录页的 Canvas 地址必须与站点配置的 CANVAS_ORIGIN 一致。', 400);
    }

    const authorization = request.headers.get('Authorization');
    if (!authorization?.startsWith('Bearer ')) return error('需要 Canvas 个人访问令牌。', 401);

    let upstream;
    try {
      // Cloudflare Workers 不支持 redirect: 'error'（会直接抛错），只能用 manual 自己判断
      upstream = await fetch(canvasOrigin + url.pathname + url.search, {
        method: request.method,
        headers: {
          Authorization: authorization,
          Accept: 'application/json',
          'User-Agent': UPSTREAM_USER_AGENT,
        },
        redirect: 'manual',
      });
    } catch {
      return error('代理无法连接 Canvas，请稍后再试。', 502);
    }
    if (upstream.status >= 300 && upstream.status < 400) {
      return error('Canvas 返回了重定向。请把 CANVAS_ORIGIN 改成学校 Canvas 跳转后的最终 HTTPS 地址。', 502);
    }

    const out = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': 'sandbox' });
    for (const name of RESPONSE_HEADERS) {
      const value = upstream.headers.get(name);
      if (value) out.set(name, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers: out });
  },
};
