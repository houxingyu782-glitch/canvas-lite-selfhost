/**
 * 请求层单元测试：假的 fetch，不联网。
 * 重点是「分清错误」：令牌失效才登出；没权限、限流、断网、认证页都不能当成别的情况。
 */
import assert from 'node:assert/strict';
import test, { beforeEach, mock } from 'node:test';

await import('../public/js/api.js');
const API = globalThis.CanvasAPI;
const PROFILE = '/api/v1/users/self/profile';

const json = (body, { status = 200, ...headers } = {}) => new Response(JSON.stringify(body), { status, headers });
const notAuthorized = () => json({ status: 'unauthorized', errors: [{ message: 'user not authorized to perform that action' }] }, { status: 401 });

/** routes(url, 第几次) → Response；记录每次请求的地址 */
function serve(routes) {
  const calls = [];
  globalThis.fetch = async (input, init) => {
    if (init.signal && init.signal.aborted) throw new DOMException('aborted', 'AbortError'); // 真的 fetch 也是这样，不会发出去
    const url = new URL(input, 'https://site.example.com');
    calls.push(url.pathname + decodeURIComponent(url.search));
    const seen = calls.filter((x) => x.startsWith(url.pathname)).length;
    return routes(url, seen, init);
  };
  return calls;
}

const messageOf = (promise) => promise.then(() => null, (err) => err.message);
const nextTurn = () => new Promise((resolve) => { setImmediate(resolve); });
/** 一直不回答的服务器，直到请求被取消 */
const hang = (url, n, { signal }) => new Promise((resolve, reject) => {
  signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
});

const failsWith = (promise, kind) => assert.rejects(promise, (err) => {
  assert.equal(err.name, 'ApiError');
  assert.equal(err.kind, kind, `应该是 ${kind}，实际是 ${err.kind}（${err.message}）`);
  return true;
});

beforeEach(() => {
  API.cancelAll(); // 每个测试都从头开始：上一个测试里记住的「哪些课不让看公告」不带过来
  API.setConfig({ baseUrl: 'https://canvas.example.edu', token: 'fake', proxyUrl: '' });
});

test('学校地址：从浏览器地址栏整条复制过来的也行', () => {
  const site = 'https://canvas.example.edu';
  const same = [site, `${site}/`, 'canvas.example.edu', ' Canvas.Example.EDU ', `${site}/?login_success=1`, `${site}/profile/settings`,
    `${site}/courses/123/assignments/4?module_item_id=5#top`, 'canvas.example.edu/login/canvas', 'canvas。example。edu'];
  assert.deepEqual(same.map(API.normalizeBaseUrl), same.map(() => site));
  assert.equal(API.normalizeBaseUrl('http://127.0.0.1:9911/x'), 'http://127.0.0.1:9911');
  assert.equal(API.normalizeBaseUrl(''), '');
  assert.equal(API.normalizeBaseUrl(null), '');
  assert.equal(API.normalizeBaseUrl('不是 网址'), 'https://不是 网址', '看不懂的原样留着，由登录页提示');
  assert.deepEqual([' proxy.example.com/ ', 'https://proxy.example.com/canvas//', 'http://127.0.0.1:8787', '', null].map(API.normalizeProxyUrl),
    ['https://proxy.example.com', 'https://proxy.example.com/canvas', 'http://127.0.0.1:8787', '', '']);
});

test('登录信息：存在本机，读出来就能用；坏了、存不进去也不出错；退出登录只留外观', () => {
  const box = new Map();
  const storage = { getItem: (k) => (box.has(k) ? box.get(k) : null), setItem: (k, v) => { box.set(k, v); } };
  const use = (value) => Object.defineProperty(globalThis, 'localStorage', { value, configurable: true });
  const empty = { baseUrl: '', token: '', proxyUrl: '', theme: 'auto' };
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    use(storage);
    assert.deepEqual({ ...API.loadConfig() }, empty);
    assert.equal(API.isConfigured(), false);
    box.set(API.CONFIG_KEY, JSON.stringify({ baseUrl: 'canvas.example.edu/courses', token: 'fake', proxyUrl: 'proxy.example.com/', theme: 'dark' }));
    assert.deepEqual({ ...API.loadConfig() }, { baseUrl: 'https://canvas.example.edu', token: 'fake', proxyUrl: 'https://proxy.example.com', theme: 'dark' });
    assert.equal(API.isConfigured(), true);
    assert.equal(API.canvasOrigin(), 'https://canvas.example.edu');
    API.setConfig({ token: '' });
    assert.equal(API.isConfigured(), false, '只有地址、没有令牌，不算登录');
    API.setConfig({ token: 'fake', baseUrl: '' });
    assert.deepEqual([API.isConfigured(), API.canvasOrigin()], [false, '']);
    API.clearConfig();
    assert.deepEqual(JSON.parse(box.get(API.CONFIG_KEY)), { ...empty, theme: 'dark' });
    box.set(API.CONFIG_KEY, '{坏掉的');
    assert.deepEqual({ ...API.loadConfig() }, empty);
    use(undefined); // 有的浏览器禁用了 localStorage
    API.setConfig({ baseUrl: 'https://canvas.example.edu', token: 'fake' });
    assert.equal(API.isConfigured(), true);
  } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before); else delete globalThis.localStorage;
  }
});

test('发出去的每个请求：地址和参数', async () => {
  const course = '/api/v1/courses/7';
  const expected = [
    [() => API.profile(), PROFILE],
    [() => API.courses(), '/api/v1/courses?per_page=100&enrollment_state=active&include[]=term&include[]=total_scores&include[]=favorites'],
    [() => API.todo(), '/api/v1/users/self/todo?per_page=50'],
    [() => API.planner('2026-08-05', '2026-09-16'), '/api/v1/planner/items?per_page=100&start_date=2026-08-05&end_date=2026-09-16'],
    [() => API.assignments(7), `${course}/assignments?per_page=100&include[]=submission&order_by=due_at`],
    [() => API.assignmentGroups(7), `${course}/assignment_groups?per_page=50&include[]=assignments&include[]=submission`],
    [() => API.assignment(7, 9), `${course}/assignments/9?include[]=submission&include[]=submission_comments&include[]=rubric_assessment`],
    [() => API.modules(7), `${course}/modules?per_page=100&include[]=items`],
    [() => API.announcements(7), `${course}/discussion_topics?per_page=15&only_announcements=true`],
    [() => API.announcement(7, 9), `${course}/discussion_topics/9`],
    [() => API.allAnnouncements([7], { start: '2026-07-01', end: '2026-08-20' }), '/api/v1/announcements?per_page=50&context_codes[]=course_7&start_date=2026-07-01&end_date=2026-08-20'],
    [() => API.frontPage(7), `${course}/front_page`],
    [() => API.page(7, 'week-1/2?'), `${course}/pages/week-1%2F2%3F`],
    [() => API.tabs(7), `${course}/tabs?per_page=100`],
    [() => API.file(9), '/api/v1/files/9'],
    [() => API.signedUrl(9), '/api/v1/files/9/public_url'],
    [() => API.tokenExpiry(), '/api/v1/users/self/user_generated_tokens?per_page=100'],
  ];
  const inits = [];
  for (const [ask, address] of expected) {
    const calls = serve((url, n, init) => { inits.push(init); return json(/profile$|front_page$|public_url$|[/]9$|[/]pages[/]/.test(url.pathname) ? { id: 1 } : []); });
    await ask();
    assert.deepEqual(calls, [address]);
  }
  for (const { headers, signal, ...rest } of inits) {
    assert.deepEqual(headers, { Authorization: 'Bearer fake', Accept: 'application/json', 'X-Canvas-Host': 'https://canvas.example.edu' });
    assert.deepEqual(rest, { credentials: 'omit', mode: 'cors', cache: 'no-store' }, '只会发 GET，不带浏览器里的登录状态，也不让浏览器存一份');
    assert.ok(signal instanceof AbortSignal);
  }
});

test('令牌失效：报 auth', async () => {
  serve(() => json({ errors: [{ message: 'Invalid access token.' }] }, { status: 401 }));
  await failsWith(API.todo(), 'auth');
  serve(() => json({ errors: [{ message: '登录信息无效' }] }, { status: 401, 'WWW-Authenticate': 'Bearer realm="canvas-lms"' }));
  await failsWith(API.todo(), 'auth');
  serve(() => json({ status: 'unauthenticated', errors: [{ message: 'user authorization required' }] }, { status: 401 }));
  await failsWith(API.todo(), 'auth');
  // 这几种都不用再拿自己的资料去试
  for (const answer of [
    () => json({ errors: [{ message: 'Expired access token.' }] }, { status: 401 }),
    () => json({ errors: [{ message: '登录信息无效' }] }, { status: 401, 'WWW-Authenticate': 'Bearer realm="canvas-lms"' }),
  ]) {
    const calls = serve(answer);
    await failsWith(API.todo(), 'auth');
    assert.equal(calls.length, 1);
  }
  const calls = serve(() => json({ errors: [{ message: '说不清' }] }, { status: 401 }));
  await failsWith(API.profile(), 'auth');
  assert.equal(calls.length, 1, '拿不到自己的资料就是失效了');
});

test('没权限看某一项：虽然也是 401，但不能当成令牌失效', async () => {
  const calls = serve(notAuthorized);
  await failsWith(API.frontPage(1), 'forbidden');
  assert.equal(calls.length, 1, '看文字就能判断，不用多发请求');
  // 还没听 Canvas 说过剩多少额度时，不能当成用完了
  serve(() => new Response('', { status: 403 }));
  await failsWith(API.todo(), 'forbidden');
  assert.equal(API.isRateLow(), false);
});

test('401 说不清原因：拿自己的资料试一次，能拿到就不登出', async () => {
  const vague = (profile) => (url) => (url.pathname === PROFILE ? profile() : json({ errors: [{ message: '无权访问' }] }, { status: 401 }));
  const calls = serve(vague(() => json({ id: 1 })));
  const results = await Promise.allSettled([API.tabs(1), API.tabs(2), API.tabs(3)]);
  assert.deepEqual(results.map((r) => r.reason.kind), ['forbidden', 'forbidden', 'forbidden']);
  assert.equal(calls.filter((c) => c === PROFILE).length, 1, '同时来的几个 401 只试一次');
  serve(vague(() => json({ errors: [] }, { status: 401 })));
  await failsWith(API.tabs(1), 'auth');
  serve(vague(() => { throw new TypeError('Failed to fetch'); }));
  await failsWith(API.tabs(1), 'forbidden');
});

test('限流：403 带「Rate Limit Exceeded」、额度为负、429 都认得出来，之后预取先停下', async () => {
  serve(() => new Response('403 Forbidden (Rate Limit Exceeded)', { status: 403, headers: { 'X-Rate-Limit-Remaining': '12.5' } }));
  await failsWith(API.todo(), 'rate');
  assert.equal(API.isRateLow(), true);
  serve(() => new Response('', { status: 403, headers: { 'X-Rate-Limit-Remaining': '-3.2' } }));
  await failsWith(API.todo(), 'rate');
  serve(() => new Response('', { status: 429, headers: { 'X-Rate-Limit-Remaining': '600' } }));
  await failsWith(API.todo(), 'rate');
  serve(() => json({ errors: [{ message: 'no' }] }, { status: 403, 'X-Rate-Limit-Remaining': '650.0' }));
  await failsWith(API.todo(), 'forbidden');
  serve(() => new Response('', { status: 403, headers: { 'X-Rate-Limit-Remaining': '0' } }));
  await failsWith(API.todo(), 'rate');
  serve(() => new Response('', { status: 403, headers: { 'X-Rate-Limit-Remaining': '0.5' } }));
  await failsWith(API.todo(), 'forbidden');
});

test('额度快用完了：剩不到 150，或者 5 分钟内刚被限流过', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2099, 0, 1) }); // 前面的测试里被限流过，隔开
  const left = (remaining) => { serve(() => json([], remaining == null ? {} : { 'X-Rate-Limit-Remaining': remaining })); return API.todo(); };
  try {
    await left('150');
    assert.equal(API.isRateLow(), false);
    await left('149.9');
    assert.equal(API.isRateLow(), true);
    await left();
    assert.equal(API.isRateLow(), true, '这次没说，就按上次的算');
    await left('700');
    assert.equal(API.isRateLow(), false);
    serve(() => new Response('Rate Limit Exceeded', { status: 403, headers: { 'X-Rate-Limit-Remaining': '700' } }));
    await failsWith(API.todo(), 'rate');
    mock.timers.tick(5 * 60000 - 1);
    assert.equal(API.isRateLow(), true);
    mock.timers.tick(1);
    assert.equal(API.isRateLow(), false);
    serve(notAuthorized);
    await failsWith(API.todo(), 'forbidden');
    assert.equal(API.isRateLow(), false, '没权限不是限流');
  } finally {
    mock.timers.reset();
  }
});

test('200 却不是数据（登录页、Wi-Fi 认证页）：报错，不当成「没有内容」', async () => {
  serve(() => new Response('<html>请先登录校园网</html>', { status: 200 }));
  await failsWith(API.todo(), 'badresponse');
  serve(() => json({ message: '不是列表' }));
  await failsWith(API.todo(), 'badresponse');
  for (const answer of [() => json({ hello: 'world' }), () => json(null), () => json('你好'), () => json({ errors: [{ message: 'not found' }] }, { status: 404 })]) {
    serve(answer);
    const err = await API.testConnection(API.config).catch((e) => e);
    assert.equal(err.kind, 'badresponse');
    assert.match(err.message, /没有找到 Canvas，请检查学校 Canvas 地址/, '登录时说清楚是地址的问题');
  }
});

test('登录页预填学校地址：问站点自己；问不到就空着', async () => {
  const calls = serve(() => json({ canvas: 'canvas.example.edu' }));
  assert.equal(await API.siteCanvas(), 'https://canvas.example.edu');
  assert.deepEqual(calls, ['/api/canvas-lite']);
  serve(() => json({}));
  assert.equal(await API.siteCanvas(), '');
  serve(() => new Response('<html>', { status: 404 }));
  assert.equal(await API.siteCanvas(), '');
});

test('文件：下载地址自带钥匙就照用；没带的换成临时签名的，换不到再用原来的', async () => {
  const site = 'https://canvas.example.edu';
  const serveFile = (url, publicUrl) => serve(({ pathname }) => {
    if (!pathname.endsWith('/public_url')) return json({ id: 7, url });
    return publicUrl ? json({ public_url: publicUrl }) : notAuthorized();
  });
  const urlOf = async () => (await API.file(7)).url;

  let calls = serveFile(`${site}/files/7/download?download_frd=1&verifier=abc`);
  assert.equal(await urlOf(), `${site}/files/7/download?download_frd=1&verifier=abc`);
  assert.equal(calls.length, 1, '带着钥匙的不用再问一次');

  const bare = `${site}/files/7/download?download_frd=1`;
  const cloud = 'https://inst-fs-iad-prod.inscloudgate.net/files/uuid/a%20b.pdf?token=x.y-z_1';
  calls = serveFile(bare, cloud);
  assert.equal(await urlOf(), `${cloud}&download=1`, '要下载，不要在当前页打开');
  assert.deepEqual(calls, ['/api/v1/files/7', '/api/v1/files/7/public_url']);
  serveFile(bare, 'https://bucket.s3.amazonaws.com/a.pdf?X-Amz-Signature=1');
  assert.equal(await urlOf(), 'https://bucket.s3.amazonaws.com/a.pdf?X-Amz-Signature=1', '别的存储不能乱加参数，签名会对不上');
  serveFile(bare, `${cloud}&download=1`);
  assert.equal(await urlOf(), `${cloud}&download=1`);
  serveFile(bare, '');
  assert.equal(await urlOf(), bare);
  serve(({ pathname }) => json(pathname.endsWith('/public_url') ? {} : { id: 7, url: bare }));
  assert.equal(await urlOf(), bare, '没给地址也算换不到');
  calls = serveFile('');
  assert.equal(await urlOf(), '', '锁住的文件没有地址，不用再问');
  assert.equal(calls.length, 1);
  serveFile('https://elsewhere.example.com/a.pdf', 'https://should.not/be-used');
  assert.equal(await urlOf(), 'https://elsewhere.example.com/a.pdf');
});

test('登录前试一次令牌：用的是新填的那一套，现在登录着的不动', async () => {
  const before = { ...API.config };
  const login = { baseUrl: 'https://other.example.edu', token: 'new', proxyUrl: 'https://proxy.example.com' };
  const seen = [];
  serve((url, n, { headers }) => { seen.push([url.origin, headers.Authorization, headers['X-Canvas-Host']]); return json({ id: 42 }); });
  assert.equal((await API.testConnection(login)).id, 42);
  assert.equal((await API.testConnection({ ...login, proxyUrl: '' })).id, 42);
  await API.todo().catch(() => {});
  assert.deepEqual(seen, [
    ['https://proxy.example.com', 'Bearer new', undefined],
    ['https://site.example.com', 'Bearer new', 'https://other.example.edu'],
    ['https://site.example.com', 'Bearer fake', 'https://canvas.example.edu'],
  ]);
  serve(() => json({ errors: [{ message: 'Invalid access token.' }] }, { status: 401 }));
  await failsWith(API.testConnection(login), 'auth');
  assert.deepEqual(API.config, before);
});

test('报错换成人话；代理自己的中文提示原样保留', async () => {
  serve(() => json({ errors: [{ message: 'The specified resource does not exist.' }] }, { status: 404 }));
  assert.match(await messageOf(API.page(1, 'x')), /找不到这项内容/);
  serve(() => json({ errors: [{ message: '请在 Cloudflare Pages 设置中配置 CANVAS_ORIGIN。' }] }, { status: 503 }));
  assert.match(await messageOf(API.todo()), /CANVAS_ORIGIN/);
  // 没见过的情况把原话带上，好查原因
  serve(() => json({ errors: [{ message: 'Invalid start_date' }] }, { status: 400 }));
  await failsWith(API.todo(), 'http');
  assert.equal(await messageOf(API.todo()), 'Canvas 返回 400：Invalid start_date');
  serve(() => json({ message: 'Teapot' }, { status: 418 }));
  assert.equal(await messageOf(API.todo()), 'Canvas 返回 418：Teapot');
  for (const body of ['', '<html>', 'null', '{"errors":{}}', '{"errors":[]}', '{"errors":[null]}']) {
    serve(() => new Response(body, { status: 418 }));
    assert.equal(await messageOf(API.todo()), 'Canvas 返回 418');
  }
});

test('网关临时出错或连接断了：再试一次；一直不行才报错', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  // 重试前要等半秒：把钟拨快，测试不用真的等
  const hurry = async (promise) => {
    let done = false;
    promise.finally(() => { done = true; }).catch(() => {});
    while (!done) { await nextTurn(); mock.timers.tick(100); }
    return promise;
  };
  try {
    for (const status of [502, 504]) {
      const calls = serve((url, n) => (n === 1 ? new Response('', { status }) : json([{ id: 1 }])));
      assert.equal((await hurry(API.todo())).length, 1);
      assert.equal(calls.length, 2);
    }
    serve((url, n) => { if (n === 1) throw new TypeError('Failed to fetch'); return json([]); });
    assert.deepEqual([...await hurry(API.todo())], []);
    let calls = serve(() => { throw new TypeError('Failed to fetch'); });
    await failsWith(hurry(API.todo()), 'network');
    assert.equal(calls.length, 2);
    calls = serve(() => json({ errors: [] }, { status: 500 }));
    await failsWith(hurry(API.todo()), 'server');
    assert.equal(calls.length, 1, '500 不重试');

    calls = serve(() => new Response('', { status: 502 }));
    const pending = API.todo();
    await nextTurn();
    API.clearConfig();
    API.cancelAll();
    await failsWith(hurry(pending), 'aborted');
    assert.equal(calls.length, 1, '等着重试的时候退出登录了，就不再发');
  } finally {
    mock.timers.reset();
  }
});

test('手机没网：不重试，马上说', async () => {
  Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true });
  try {
    const calls = serve(() => { throw new TypeError('Failed to fetch'); });
    await failsWith(API.todo(), 'network');
    assert.equal(calls.length, 1);
  } finally {
    delete globalThis.navigator.onLine;
  }
});

test('正文卡住也会超时', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    serve((url, n, { signal }) => new Response(new ReadableStream({
      start(controller) { signal.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError'))); },
    })));
    const pending = API.todo().catch((err) => err);
    await nextTurn();
    mock.timers.tick(45000);
    const { kind, message } = await pending;
    assert.equal(kind, 'network');
    assert.match(message, /响应超时/, '超时就不再试第二次，那样要等一分半');
  } finally {
    mock.timers.reset();
  }
});

test('退出登录：没回来的请求全部取消，之后不再发新的', async () => {
  const calls = serve(hang);
  const pending = failsWith(API.todo(), 'aborted');
  API.clearConfig();
  API.cancelAll();
  await pending;
  await failsWith(API.todo(), 'aborted');
  assert.equal(calls.length, 1);
});

test('翻页：沿着 Link 往下取，地址改回走代理，令牌不会发到别的域名', async () => {
  const hosts = new Set();
  globalThis.fetch = async (input) => {
    const url = new URL(input, 'https://site.example.com');
    hosts.add(url.host);
    const page = Number(url.searchParams.get('page') || 1);
    const to = (rel, n) => `<https://canvas.example.edu/api/v1/courses/1/assignments?page=${n}&per_page=100>; rel="${rel}"`;
    const next = page < 3 ? [to('next', page + 1)] : [];
    return json([{ id: page }, null], { Link: [to('current', page), ...next, to('first', 1), to('last', 3)].join(',') });
  };
  const list = await API.assignments(1);
  assert.deepEqual(list.map((x) => x.id), [1, 2, 3], '空的条目不要');
  assert.equal(list.truncated, false);
  assert.deepEqual([...hosts], ['site.example.com']);
});

test('翻页：太长的列表只取前 8 页，并且做上记号', async () => {
  // 有的列表用书签翻页，地址里带逗号；也接受只写路径的
  let calls = serve((url, n) => json([n], { Link: `</api/v1/courses?page=bookmark:a,${n + 1}>; rel="next",</api/v1/courses?page=1>; rel="first"` }));
  const list = await API.courses();
  assert.deepEqual([...list], [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(list.truncated, true);
  assert.deepEqual([calls.length, calls[1], calls[7]], [8, '/api/v1/courses?page=bookmark:a,2', '/api/v1/courses?page=bookmark:a,8']);
  calls = serve(() => json([1], { Link: '</api/v1/courses/7/discussion_topics?page=2>; rel="next"' }));
  assert.equal((await API.announcements(7)).truncated, true);
  assert.equal(calls.length, 1, '一门课的公告只要最近一页');
});

test('公告：带上截止日期；一门课没权限时退回逐门取', async () => {
  let calls = serve(() => json([{ id: 9 }]));
  await API.allAnnouncements([1, 2], { start: '2026-07-01', end: '2026-08-20' });
  assert.match(calls[0], /context_codes\[\]=course_1&context_codes\[\]=course_2&start_date=2026-07-01&end_date=2026-08-20/);

  calls = serve((url) => (url.searchParams.getAll('context_codes[]').includes('course_2')
    ? notAuthorized()
    : json([{ id: Number(url.searchParams.get('context_codes[]').slice(7)) * 10 }])));
  const list = await API.allAnnouncements([1, 2, 3], { start: '2026-07-01', end: '2026-08-20' });
  assert.deepEqual(list.map((a) => a.id), [10, 30]);
  assert.equal(calls.length, 4);

  serve(notAuthorized);
  await failsWith(API.allAnnouncements([4, 5], { start: '2026-07-01', end: '2026-08-20' }), 'forbidden');
  // 逐门取的时候，有一门临时出错就先跳过，下次还会问；令牌失效要停下来
  const range = { start: '2026-07-01', end: '2026-08-20' };
  const oneByOne = (third) => serve((url) => {
    const codes = url.searchParams.getAll('context_codes[]').join();
    return codes === 'course_1' ? json([{ id: 10 }]) : codes === 'course_3' ? third() : notAuthorized();
  });
  oneByOne(() => json({}, { status: 500 }));
  assert.deepEqual((await API.allAnnouncements([1, 2, 3], range)).map((a) => a.id), [10]);
  calls = serve(() => json([]));
  await API.allAnnouncements([1, 2, 3], range);
  assert.equal(calls[0].includes('course_3') && !calls[0].includes('course_2'), true);
  API.cancelAll();
  oneByOne(() => json({ errors: [{ message: 'Invalid access token.' }] }, { status: 401 }));
  await failsWith(API.allAnnouncements([1, 2, 3], range), 'auth');
  oneByOne(() => { API.cancelAll(); throw new TypeError('Failed to fetch'); });
  await failsWith(API.allAnnouncements([1, 2, 3], range), 'aborted');
  calls = serve(() => json([]));
  assert.deepEqual(await API.allAnnouncements([], range), []);
  assert.equal(calls.length, 0, '没有课就不用问');
  calls = serve(() => new Response('Rate Limit Exceeded', { status: 403 }));
  await failsWith(API.allAnnouncements([1, 2, 3], { start: '2026-07-01', end: '2026-08-20' }), 'rate');
  assert.equal(calls.length, 1, '限流时不能再逐门去撞');
});

test('公告：记住哪门课不让看，之后一个小时直接跳过；换账号就忘掉', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 7, 19) });
  try {
    const range = { start: '2026-07-01', end: '2026-08-20' };
    const calls = serve((url) => (url.searchParams.getAll('context_codes[]').includes('course_2') ? notAuthorized() : json([{ id: 1 }])));
    const requests = async (ids) => { calls.length = 0; await API.allAnnouncements(ids, range); return calls.length; };
    assert.equal(await requests([1, 2, 3]), 4, '第一次：先试一次，再逐门取');
    assert.equal(await requests([1, 2, 3]), 1, '第二次只要一个请求');
    assert.doesNotMatch(calls[0], /course_2/);
    mock.timers.tick(61 * 60000);
    assert.equal(await requests([1, 2, 3]), 4, '过了一小时再问一次，说不定老师开放了');
    API.cancelAll();
    assert.equal(await requests([1, 2, 3]), 4, '换了账号，权限可能不一样');
    calls.length = 0;
    await failsWith(API.allAnnouncements([2], range), 'forbidden');
    assert.equal(calls.length, 1, '只剩不让看的课时照实报错，不能说成没有公告');
  } finally {
    mock.timers.reset();
  }
});

test('作业分组：和作业列表重复的说明、评分细则不留，得分留着', async () => {
  const a = { id: 1, name: 'A', description: '<p>很长</p>', rubric: [{ id: 'r' }], points_possible: 10, submission: { score: 8 } };
  serve(() => json([{ id: 1, name: '作业', group_weight: 100, assignments: [a, null] }, { id: 2, name: '空的' }]));
  const [group] = await API.assignmentGroups(1);
  assert.deepEqual(group.assignments[0], { id: 1, name: 'A', points_possible: 10, submission: { score: 8 } });
});

test('模块：Canvas 省略了条目就单独补取，补不到也不影响其他模块', async () => {
  const calls = serve((url) => {
    if (url.pathname.endsWith('/modules')) {
      return json([
        { id: 1, items_count: 1, items: [{ id: 11 }] },
        { id: 3, items_count: 70 },
        { id: 2, items_count: 60 },
        { id: 4, items_count: 0 },
      ]);
    }
    return url.pathname.endsWith('/2/items') ? json([{ id: 21 }, { id: 22 }]) : json({ errors: [] }, { status: 500 });
  });
  const list = await API.modules(7);
  assert.deepEqual(list.map((m) => (m.items ? m.items.length : null)), [1, null, 2, null]);
  assert.equal(calls.length, 3);
  // 被限流了就不再补取，先给看手上的；令牌失效、退出登录要照实报
  const bulky = (answer) => serve((url) => (url.pathname.endsWith('/modules') ? json([1, 2, 3].map((id) => ({ id, items_count: 60 }))) : answer(url)));
  const limited = bulky(() => new Response('Rate Limit Exceeded', { status: 403 }));
  assert.deepEqual((await API.modules(7)).map((m) => m.items), [undefined, undefined, undefined]);
  assert.equal(limited.length, 2);
  bulky(() => json({ errors: [{ message: 'Invalid access token.' }] }, { status: 401 }));
  await failsWith(API.modules(7), 'auth');
  bulky(() => { API.cancelAll(); throw new TypeError('Failed to fetch'); });
  await failsWith(API.modules(7), 'aborted');
});

test('令牌到期日：认得出是哪一个才说，拿不准就说不知道', async () => {
  const soon = '2099-04-03T13:59:59Z';
  const later = '2099-08-01T00:00:00Z';
  const ask = async (token, list) => {
    API.setConfig({ token });
    serve(() => json(list));
    return API.tokenExpiry();
  };
  const own = '10716~AbCdEfGhIjKlMnOp';
  assert.deepEqual(await ask(own, [{ token_hint: 'zzzzz', expires_at: soon }]), { known: true, at: soon }, '只有一个，就是它');
  assert.deepEqual(await ask(own, [{ token_hint: 'zzzzz', expires_at: null }]), { known: true, at: null }, '不会过期');
  for (const hint of ['AbCdE', '10716~AbCdE']) {
    assert.deepEqual(await ask(own, [{ token_hint: 'zzzzz', expires_at: later }, { token_hint: hint, expires_at: soon }]), { known: true, at: soon }, `按开头几个字认：${hint}`);
  }
  assert.deepEqual(await ask(own, [{ token_hint: '10716', expires_at: later }, { token_hint: '10716', expires_at: soon }]), { known: false }, '两个都像，日期又不同');
  assert.deepEqual(await ask(own, [{ expires_at: '2020-01-01T00:00:00Z' }, { expires_at: later, workflow_state: 'deleted' }, { expires_at: soon }]), { known: true, at: soon }, '已经过期、删掉的不可能是现在用的');
  assert.deepEqual(await ask(own, []), { known: false });
});

test('令牌到期日：学校不让查时不当成令牌失效；没网、限流才算失败', async () => {
  const refusal = (status, message, headers) => () => json({ errors: [{ message }] }, { status, ...headers });
  for (const answer of [
    refusal(401, 'You are not allowed to manage access tokens.', { 'WWW-Authenticate': 'Bearer realm="canvas-lms"' }),
    refusal(401, 'user not authorized to perform that action'),
    refusal(403, 'forbidden'),
    refusal(404, 'The specified resource does not exist.'),
    () => new Response('<html>', { status: 200 }),
  ]) {
    serve(answer);
    assert.deepEqual(await API.tokenExpiry(), { known: false });
  }
  serve(refusal(403, 'Rate Limit Exceeded'));
  await failsWith(API.tokenExpiry(), 'rate');
  serve(refusal(500, 'oops'));
  await failsWith(API.tokenExpiry(), 'server');
  serve(() => { API.cancelAll(); throw new TypeError('Failed to fetch'); });
  await failsWith(API.tokenExpiry(), 'aborted');
  Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true });
  serve(() => { throw new TypeError('Failed to fetch'); });
  await failsWith(API.tokenExpiry(), 'network').finally(() => { delete globalThis.navigator.onLine; });
});
