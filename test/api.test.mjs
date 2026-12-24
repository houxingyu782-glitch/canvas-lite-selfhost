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
    const url = new URL(input, 'https://site.example.com');
    calls.push(url.pathname + decodeURIComponent(url.search));
    const seen = calls.filter((x) => x.startsWith(url.pathname)).length;
    return routes(url, seen, init);
  };
  return calls;
}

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
  assert.equal(API.normalizeBaseUrl('不是 网址'), 'https://不是 网址', '看不懂的原样留着，由登录页提示');
});

test('令牌失效：报 auth', async () => {
  serve(() => json({ errors: [{ message: 'Invalid access token.' }] }, { status: 401 }));
  await failsWith(API.todo(), 'auth');
  serve(() => json({ errors: [{ message: '登录信息无效' }] }, { status: 401, 'WWW-Authenticate': 'Bearer realm="canvas-lms"' }));
  await failsWith(API.todo(), 'auth');
  serve(() => json({ status: 'unauthenticated', errors: [{ message: 'user authorization required' }] }, { status: 401 }));
  await failsWith(API.todo(), 'auth');
});

test('没权限看某一项：虽然也是 401，但不能当成令牌失效', async () => {
  const calls = serve(notAuthorized);
  await failsWith(API.frontPage(1), 'forbidden');
  assert.equal(calls.length, 1, '看文字就能判断，不用多发请求');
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
});

test('200 却不是数据（登录页、Wi-Fi 认证页）：报错，不当成「没有内容」', async () => {
  serve(() => new Response('<html>请先登录校园网</html>', { status: 200 }));
  await failsWith(API.todo(), 'badresponse');
  serve(() => json({ message: '不是列表' }));
  await failsWith(API.todo(), 'badresponse');
  serve(() => json({ hello: 'world' }));
  await failsWith(API.testConnection(API.config), 'badresponse');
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
  serveFile(bare, '');
  assert.equal(await urlOf(), bare);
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
  const messageOf = (promise) => promise.then(() => null, (err) => err.message);
  serve(() => json({ errors: [{ message: 'The specified resource does not exist.' }] }, { status: 404 }));
  assert.match(await messageOf(API.page(1, 'x')), /找不到这项内容/);
  serve(() => json({ errors: [{ message: '请在 Cloudflare Pages 设置中配置 CANVAS_ORIGIN。' }] }, { status: 503 }));
  assert.match(await messageOf(API.todo()), /CANVAS_ORIGIN/);
});

test('网关临时出错或连接断了：再试一次；一直不行才报错', async () => {
  let calls = serve((url, n) => (n === 1 ? new Response('', { status: 502 }) : json([{ id: 1 }])));
  assert.equal((await API.todo()).length, 1);
  assert.equal(calls.length, 2);
  calls = serve((url, n) => { if (n === 1) throw new TypeError('Failed to fetch'); return json([]); });
  assert.deepEqual([...await API.todo()], []);
  calls = serve(() => { throw new TypeError('Failed to fetch'); });
  await failsWith(API.todo(), 'network');
  assert.equal(calls.length, 2);
  calls = serve(() => json({ errors: [] }, { status: 500 }));
  await failsWith(API.todo(), 'server');
  assert.equal(calls.length, 1, '500 不重试');
});

test('正文卡住也会超时', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    serve((url, n, { signal }) => new Response(new ReadableStream({
      start(controller) { signal.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError'))); },
    })));
    const pending = failsWith(API.todo(), 'network');
    await new Promise((resolve) => { setImmediate(resolve); });
    mock.timers.tick(45000);
    await pending;
  } finally {
    mock.timers.reset();
  }
});

test('退出登录：没回来的请求全部取消，之后不再发新的', async () => {
  const calls = serve((url, n, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  }));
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
    return json([{ id: page }], page < 3 ? { Link: `<https://canvas.example.edu/api/v1/courses/1/assignments?page=${page + 1}&per_page=100>; rel="next"` } : {});
  };
  const list = await API.assignments(1);
  assert.deepEqual(list.map((x) => x.id), [1, 2, 3]);
  assert.equal(list.truncated, false);
  assert.deepEqual([...hosts], ['site.example.com']);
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
  await failsWith(API.allAnnouncements([1, 2], { start: '2026-07-01', end: '2026-08-20' }), 'forbidden');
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
        { id: 2, items_count: 60 },
        { id: 3, items_count: 70 },
        { id: 4, items_count: 0 },
      ]);
    }
    return url.pathname.endsWith('/2/items') ? json([{ id: 21 }, { id: 22 }]) : json({ errors: [] }, { status: 500 });
  });
  const list = await API.modules(7);
  assert.deepEqual(list.map((m) => (m.items ? m.items.length : null)), [1, 2, null, null]);
  assert.equal(calls.length, 3);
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
});
