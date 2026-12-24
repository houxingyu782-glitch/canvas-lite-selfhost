/* Canvas Lite · Canvas REST API 封装
 * 只用官方公开接口：https://canvas.instructure.com/doc/api/
 * 认证方式：Authorization: Bearer <个人访问令牌>
 * 只读：这里只会发 GET，没有任何写操作的入口。
 * 挂在 window.CanvasAPI（Node 测试里是 globalThis.CanvasAPI）。
 */
(function (global) {
  'use strict';

  const CONFIG_KEY = 'canvas-lite.config.v1';
  const REQUEST_TIMEOUT = 45000;
  const RETRY_DELAY = 500;

  const DEFAULTS = { baseUrl: '', token: '', proxyUrl: '', theme: 'auto' };
  const config = { ...DEFAULTS };

  /** kind：auth 令牌失效 · forbidden 没权限看这一项 · notfound 找不到 · rate 限流 · server Canvas 出错 ·
   *        network 连不上 · badresponse 返回的不是数据 · aborted 已取消 · http 其他 */
  class ApiError extends Error {
    constructor(message, options = {}) {
      super(message);
      this.name = 'ApiError';
      this.status = options.status || 0;
      this.kind = options.kind || 'http';
      this.detail = options.detail || '';
    }
  }

  /* ---------------- 地址与登录信息 ---------------- */

  /** 只留「https://学校域名」：地址多半是从浏览器地址栏整条复制的，后面带着路径和参数 */
  function normalizeBaseUrl(input) {
    let value = String(input || '').trim();
    if (!value) return '';
    if (!/^[a-z]+:\/\//i.test(value)) value = 'https://' + value;
    try {
      return new URL(value).origin;
    } catch (e) {
      return value; // 不像网址，原样留着，登录页会提示
    }
  }

  function normalizeProxyUrl(input) {
    let value = String(input || '').trim();
    if (!value) return '';
    if (!/^https?:\/\//i.test(value)) value = 'https://' + value;
    return value.replace(/\/+$/, '');
  }

  /** 存的是什么就用什么；别的标签页改过之后再读一次也走这里 */
  function loadConfig() {
    let saved = null;
    try {
      saved = JSON.parse(global.localStorage.getItem(CONFIG_KEY) || 'null');
    } catch (e) {
      /* 忽略损坏的本地数据 */
    }
    Object.assign(config, DEFAULTS, saved);
    config.baseUrl = normalizeBaseUrl(config.baseUrl);
    config.proxyUrl = normalizeProxyUrl(config.proxyUrl);
    return setConfig(config);
  }

  function setConfig(patch) {
    Object.assign(config, patch);
    try {
      global.localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
    } catch (e) {
      /* 隐私模式下可能写不进去 */
    }
    return config;
  }

  /** 退出登录：地址和令牌清掉，外观设置不属于账号，留着 */
  function clearConfig() {
    setConfig({ baseUrl: '', token: '', proxyUrl: '' });
  }

  function isConfigured() {
    return !!(config.baseUrl && config.token);
  }

  // 每一行链接都要用到，记住算好的，不用每次重新解析地址
  let originMemo = { base: '', origin: '' };
  function canvasOrigin() {
    const base = config.baseUrl;
    if (originMemo.base !== base) {
      let origin = '';
      try { origin = new URL(base).origin; } catch (e) { /* 地址还没填，或者填错了 */ }
      originMemo = { base, origin };
    }
    return originMemo.origin;
  }

  function buildUrl(path, query, { proxyUrl } = config) {
    const clean = path.startsWith('/') ? path : '/' + path;
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query || {})) {
      if (value === undefined || value === null || value === '') continue;
      if (Array.isArray(value)) value.forEach((v) => params.append(key, String(v)));
      else params.append(key, String(value));
    }
    const qs = params.toString();
    // 本地服务和 Cloudflare Pages 都自带同源代理，写相对地址就行；另外填了代理地址的走那边
    return proxyUrl + clean + (qs ? (clean.includes('?') ? '&' : '?') + qs : '');
  }

  /* ---------------- 发请求 ---------------- */

  // 哪些课不让看公告（课程编号 → 什么时候被拒的）。记住了就不用每次更新都先失败一回，再逐门课取一遍
  const refused = new Map();
  const REFUSED_FOR = 60 * 60000;

  // 退出登录、换账号时把还没回来的请求全部取消，免得上一个账号的数据又写回缓存
  let session = new AbortController();

  function cancelAll() {
    session.abort();
    session = new AbortController();
    refused.clear();
  }

  // Canvas 每次都会告诉还剩多少额度；快用完时预取会先停下，把额度留给正在看的页面
  const rate = { remaining: null, limitedAt: 0 };

  function isRateLow() {
    return Date.now() - rate.limitedAt < 5 * 60000 || (rate.remaining != null && rate.remaining < 150);
  }

  /** 发一次请求，返回 { status, ok, headers, text }；连不上、超时、被取消都抛 ApiError */
  async function send(url, { baseUrl, token, proxyUrl } = config) {
    const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
    if (!proxyUrl) headers['X-Canvas-Host'] = baseUrl;

    const { signal } = session;
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort);
    let timedOut = false;
    // 计时要管到正文收完：只等到响应头就停表的话，正文卡住时页面会一直转
    const timer = setTimeout(() => { timedOut = true; abort(); }, REQUEST_TIMEOUT);
    try {
      const res = await fetch(url, { headers, signal: controller.signal, credentials: 'omit', mode: 'cors', cache: 'no-store' });
      const text = await res.text();
      return { status: res.status, ok: res.ok, headers: res.headers, text };
    } catch (err) {
      if (timedOut) throw new ApiError('Canvas 响应超时，可能是网络较慢，请再点一次重试。', { kind: 'network', detail: 'timeout' });
      if (controller.signal.aborted) throw new ApiError('请求已取消', { kind: 'aborted' });
      throw new ApiError('连不上 Canvas，请检查网络后重试。', { kind: 'network', detail: String((err && err.message) || err) });
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  }

  const offline = () => !!global.navigator && global.navigator.onLine === false;

  /** 连接断了、网关临时出错，马上再试一次多半就好；超时、限流和明确的拒绝不重试 */
  async function sendWithRetry(url, login) {
    try {
      const res = await send(url, login);
      if (res.status !== 502 && res.status !== 504) return res;
    } catch (err) {
      if (err.kind !== 'network' || err.detail === 'timeout' || offline()) throw err;
    }
    await new Promise((resolve) => { setTimeout(resolve, RETRY_DELAY); });
    return send(url, login);
  }

  function parseJson(text) {
    try {
      return { ok: true, data: JSON.parse(text) };
    } catch (e) {
      return { ok: false, data: null };
    }
  }

  function serverMessage(text) {
    const { data } = parseJson(text);
    if (typeof data === 'string') return data;
    const first = data && Array.isArray(data.errors) ? data.errors[0] : null;
    return String((first && first.message) || (data && data.message) || '');
  }

  const PROFILE_PATH = '/api/v1/users/self/profile';
  let probing = null;

  /** 401 说不清原因时，拿自己的资料试一次：能拿到就说明令牌没问题，只是那一项不让看 */
  function tokenStillWorks() {
    if (!probing) {
      probing = send(buildUrl(PROFILE_PATH))
        .then((res) => res.status !== 401, () => true) // 网络不通时不下结论，别误登出
        .finally(() => { probing = null; });
    }
    return probing;
  }

  /** Canvas 对「令牌失效」和「没权限看这一项」都可能返回 401，只有前者才该让人重新登录 */
  async function classify401(res, path) {
    if (path === PROFILE_PATH || res.headers.get('WWW-Authenticate')) return 'auth';
    if (/access token|authorization required|unauthenticated|访问令牌/i.test(res.text)) return 'auth';
    if (/not authorized/i.test(res.text)) return 'forbidden';
    return (await tokenStillWorks()) ? 'forbidden' : 'auth';
  }

  async function classify(res, path) {
    const { status, text } = res;
    if (status === 429 || (status === 403 && (/rate limit exceeded/i.test(text) || (rate.remaining != null && rate.remaining <= 0)))) return 'rate';
    if (status === 401) return classify401(res, path);
    if (status === 403) return 'forbidden';
    if (status === 404) return 'notfound';
    return status >= 500 ? 'server' : 'http';
  }

  const FRIENDLY = {
    auth: 'Canvas 令牌无效或已过期，请重新生成。',
    forbidden: '没有权限看这一项，可能是老师没有开放，或者课程已经结束。',
    notfound: '找不到这项内容，可能已经被删除，或者还没发布。',
    rate: '请求太频繁，触发了 Canvas 限流，请过几分钟再试。',
    server: 'Canvas 服务器出错了，通常过一会儿就好。',
  };

  function httpError(status, text, kind) {
    const raw = serverMessage(text);
    // 两个代理自己的报错是中文，直接给用户看；Canvas 的英文报错换成人话，原文留在 detail
    const readable = /[\u4e00-\u9fff]/.test(raw);
    return new ApiError(readable ? raw : FRIENDLY[kind] || `Canvas 返回 ${status}`, { status, kind, detail: readable ? '' : raw });
  }

  function parseNextLink(linkHeader) {
    if (!linkHeader) return null;
    for (const part of String(linkHeader).split(',')) {
      if (/rel="?next"?/.test(part)) {
        const m = part.match(/<([^>]+)>/);
        if (m) return m[1];
      }
    }
    return null;
  }

  /** login：用哪一套地址和令牌，一般就是现在登录着的 */
  async function request(path, query, login = config) {
    // 退出登录后，翻页翻到一半的请求到这里就停
    if (!login.token) throw new ApiError('请求已取消', { kind: 'aborted' });
    const res = await sendWithRetry(buildUrl(path, query, login), login);

    const remaining = Number.parseFloat(res.headers.get('X-Rate-Limit-Remaining'));
    if (Number.isFinite(remaining)) rate.remaining = remaining;

    if (!res.ok) {
      const kind = await classify(res, path);
      if (kind === 'rate') rate.limitedAt = Date.now();
      throw httpError(res.status, res.text, kind);
    }

    const { ok, data } = parseJson(res.text);
    if (!ok) {
      // 200 却不是 JSON：多半是登录页，或者校园网、酒店 Wi-Fi 的认证页。当成「没有数据」会误导人
      throw new ApiError('收到的不是 Canvas 数据。可能是当前网络要先登录认证（校园网、酒店 Wi-Fi），或者学校地址填错了。', { status: res.status, kind: 'badresponse' });
    }
    return { data, next: parseNextLink(res.headers.get('Link')) };
  }

  const getOne = (path, query) => request(path, query).then((res) => res.data);

  async function getAll(path, { query, perPage = 100, maxPages = 8 } = {}) {
    const collected = [];
    let next = path;
    for (let page = 0; next && page < maxPages; page += 1) {
      const res = await request(next, page === 0 ? { per_page: perPage, ...query } : undefined);
      if (!Array.isArray(res.data)) throw new ApiError('Canvas 返回的数据格式不对，请稍后再试。', { kind: 'badresponse' });
      collected.push(...res.data.filter((x) => x != null));
      if (!res.next) { next = null; break; }
      // Link 里是 Canvas 的绝对地址，只留路径：该走代理的继续走代理，令牌也不会发到别的域名
      const url = new URL(res.next, canvasOrigin() || undefined);
      next = url.pathname + url.search;
    }
    Object.defineProperty(collected, 'truncated', { value: !!next, enumerable: false });
    return collected;
  }

  /** 这类失败换个接口也一样会失败，不用再退而求其次 */
  const isFatal = (err) => ['auth', 'rate', 'network', 'aborted'].includes(err && err.kind);

  /* ---------------- 具体接口 ---------------- */

  /** 所有课程的公告一次取回：一个请求代替 N 门课 × 1 个请求。
   *  end 一定要写：不写的话 Canvas 只给 start 之后 28 天内的，最近的公告反而拿不到。 */
  async function allAnnouncements(courseIds, { start, end }) {
    const all = courseIds || [];
    if (!all.length) return [];
    const allowed = all.filter((id) => !(Date.now() - refused.get(String(id)) < REFUSED_FOR));
    const ids = allowed.length ? allowed : all;
    const fetchFor = (list) => getAll('/api/v1/announcements', {
      perPage: 50,
      maxPages: 4,
      query: { 'context_codes[]': list.map((id) => `course_${id}`), start_date: start, end_date: end },
    });
    try {
      return await fetchFor(ids);
    } catch (err) {
      // 只要有一门课不让看公告，Canvas 就拒绝整个请求。退回逐门取，别让一门课拖累全部
      if (err.kind !== 'forbidden' || ids.length < 2) throw err;
      const out = [];
      const denied = [];
      let loaded = 0;
      for (const id of ids) {
        try {
          out.push(...await fetchFor([id]));
          loaded += 1;
        } catch (e) {
          if (isFatal(e)) throw e;
          if (e.kind === 'forbidden') denied.push(String(id));
        }
      }
      if (!loaded) throw err;
      denied.forEach((id) => refused.set(id, Date.now()));
      return out;
    }
  }

  async function modules(courseId) {
    const base = `/api/v1/courses/${courseId}/modules`;
    const list = await getAll(base, { query: { 'include[]': 'items' } });
    // 条目很多的模块，Canvas 会省略 items，要单独再取一次；取不到就留空，界面上会说明
    for (const m of list) {
      if (!m || Array.isArray(m.items) || !(m.items_count > 0)) continue;
      try {
        m.items = await getAll(`${base}/${m.id}/items`);
      } catch (err) {
        if (err.kind === 'auth' || err.kind === 'aborted') throw err;
        if (isFatal(err)) break;
      }
    }
    return list;
  }

  /** 这个文件地址要登录 Canvas 才打得开吗：地址里没带钥匙（verifier）的就是。别的域名的都带着签名，不用 */
  function needsLogin(url) {
    try {
      const { origin, searchParams } = new URL(url, canvasOrigin() || undefined);
      return origin === canvasOrigin() && !searchParams.has('verifier');
    } catch (e) {
      return false;
    }
  }

  /** 临时签名的文件地址：不用登录 Canvas 也打得开，过一阵子失效 */
  const signedUrl = async (fileId) => (await getOne(`/api/v1/files/${fileId}/public_url`) || {}).public_url || '';

  /** 文件信息。Canvas 说过要把下载地址里的钥匙去掉（2026 年改了几次日期，还没定），到时候换成临时签名的地址 */
  async function file(fileId) {
    const info = await getOne(`/api/v1/files/${fileId}`);
    if (info && info.url && needsLogin(info.url)) {
      const url = await signedUrl(fileId).catch(() => '');
      // Canvas 的文件服务器不加 download=1 就直接在浏览器里打开，PDF 会把应用这一页顶掉；签名不管这个参数
      const inline = /^https:\/\/[^/]+\.inscloudgate\.net\/[^?]*\?/.test(url) && !/[?&]download=/.test(url);
      info.url = (inline ? `${url}&download=1` : url) || info.url;
    }
    return info;
  }

  /** 现在用的令牌哪天到期（学生自己生成的，Canvas 规定最长 120 天，学校可能更短）。
   *  返回 { known, at }：at 是 null 表示不会过期；known 为假表示问不到，或者认不出是哪一个 */
  async function tokenExpiry() {
    const own = config.token;
    let list;
    try {
      list = await getAll('/api/v1/users/self/user_generated_tokens');
    } catch (err) {
      if (['network', 'rate', 'server', 'aborted'].includes(err.kind)) throw err;
      return { known: false }; // 学校不让查就算了。这里的 401 不说明令牌失效，不能因此退回登录页
    }
    const live = list.filter((t) => t.workflow_state !== 'deleted' && !(Date.parse(t.expires_at) <= Date.now()));
    // 令牌本身 Canvas 不会再给，只给开头几个字（token_hint）：有对得上的就看它，没有就看全部。日期只有一种才算数
    const starts = (hint) => !!hint && (own.startsWith(hint) || own.split('~').pop().startsWith(hint));
    const mine = live.filter((t) => starts(t.token_hint));
    const dates = new Set((mine.length ? mine : live).map((t) => t.expires_at || null));
    return dates.size === 1 ? { known: true, at: Array.from(dates)[0] } : { known: false };
  }

  /** 登录前拿这一套地址和令牌试一次，现在登录着的不受影响。
   *  地址填错时常常也会得到 200（学校主页之类），要确认拿到的真是自己的资料 */
  async function testConnection(login) {
    const wrongAddress = () => new ApiError('在这个地址没有找到 Canvas，请检查学校 Canvas 地址。', { kind: 'badresponse' });
    const { data } = await request(PROFILE_PATH, undefined, login).catch((err) => { throw err.kind === 'notfound' ? wrongAddress() : err; });
    if (!data || typeof data !== 'object' || data.id == null) throw wrongAddress();
    return data;
  }

  /** 这个站点配的是哪所学校（两个代理都会回答），登录页拿来预填。问不到就返回空，让用户自己填 */
  async function siteCanvas() {
    try {
      const res = await fetch('/api/canvas-lite', { cache: 'no-store' });
      return normalizeBaseUrl((await res.json()).canvas);
    } catch (e) {
      return '';
    }
  }

  global.CanvasAPI = {
    CONFIG_KEY,
    config,
    ApiError,
    isConfigured,
    canvasOrigin,
    normalizeBaseUrl,
    normalizeProxyUrl,
    loadConfig,
    setConfig,
    clearConfig,
    cancelAll,
    isRateLow,

    // 下面这些直接返回资源对象，页面层不关心分页和响应包装
    testConnection,
    siteCanvas,
    allAnnouncements,
    modules,
    file,
    needsLogin,
    signedUrl,
    tokenExpiry,

    profile: () => getOne(PROFILE_PATH),

    courses: () =>
      getAll('/api/v1/courses', {
        query: {
          enrollment_state: 'active',
          // 不带 teachers：课程列表请求从 40KB/620ms 降到 12KB/300ms
          'include[]': ['term', 'total_scores', 'favorites'],
        },
      }),

    todo: () => getAll('/api/v1/users/self/todo', { perPage: 50 }),

    planner: (startDate, endDate) =>
      getAll('/api/v1/planner/items', { query: { start_date: startDate, end_date: endDate } }),

    assignments: (courseId) =>
      getAll(`/api/v1/courses/${courseId}/assignments`, {
        query: { 'include[]': 'submission', order_by: 'due_at' },
      }),

    // 作业分组：含每组权重、去分规则、组内作业和自己的提交得分，用来算每项占比。
    // 作业说明和评分细则去掉：作业列表里已经有一份，再存一遍白占一倍的地方
    assignmentGroups: async (courseId) => {
      const groups = await getAll(`/api/v1/courses/${courseId}/assignment_groups`, {
        perPage: 50,
        query: { 'include[]': ['assignments', 'submission'] },
      });
      groups.flatMap((g) => g.assignments || []).forEach((a) => {
        if (!a) return;
        delete a.description;
        delete a.rubric;
      });
      return groups;
    },

    assignment: (courseId, assignmentId) =>
      getOne(`/api/v1/courses/${courseId}/assignments/${assignmentId}`, {
        'include[]': ['submission', 'submission_comments', 'rubric_assessment'],
      }),

    // 公告只取最近一页：之前跟着 Link 翻 8 页，一门课要 10 秒
    announcements: (courseId) =>
      getAll(`/api/v1/courses/${courseId}/discussion_topics`, {
        perPage: 15,
        maxPages: 1,
        query: { only_announcements: 'true' },
      }),

    announcement: (courseId, topicId) => getOne(`/api/v1/courses/${courseId}/discussion_topics/${topicId}`),


    frontPage: (courseId) => getOne(`/api/v1/courses/${courseId}/front_page`),

    page: (courseId, slug) => getOne(`/api/v1/courses/${courseId}/pages/${encodeURIComponent(slug)}`),

    // 课程左侧导航（含 Ed Discussion 等外部工具）；学生看不到被隐藏的栏目
    tabs: (courseId) => getAll(`/api/v1/courses/${courseId}/tabs`, { maxPages: 1 }),
  };
})(typeof window !== 'undefined' ? window : globalThis);
