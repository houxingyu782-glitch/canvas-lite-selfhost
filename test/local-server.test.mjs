/** 本地服务：网页托管 + 转发。上游用一个会记下请求的小服务器代替 Canvas */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { once } from 'node:events';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createLocalServer } from '../server/server.mjs';

const listen = (server) => new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve(server.address().port)); });

/** 发一个请求，头和路径原样发出去（fetch 会把 ../ 和特殊字符先处理掉） */
function send(port, path, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function setup(t, options, answer = (req, res) => res.end('[]')) {
  const seen = [];
  const upstream = http.createServer((req, res) => {
    seen.push(req);
    answer(req, res);
  });
  const canvas = `http://127.0.0.1:${await listen(upstream)}`;
  const server = createLocalServer({ allowInsecureLocal: true, ...(typeof options === 'function' ? options(canvas) : options) });
  const port = await listen(server);
  t.after(() => [server, upstream].forEach((s) => { s.closeAllConnections(); s.close(); }));
  return { port, canvas, seen };
}

const message = (res) => JSON.parse(res.body).errors[0].message;

test('网页文件带安全响应头；不带扩展名的地址都是首页', async (t) => {
  const { port } = await setup(t);
  for (const path of ['/', '/index.html', '/anything']) {
    const res = await send(port, path);
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/html/);
    assert.match(res.headers['content-security-policy'], /script-src 'self'/);
    assert.match(res.body, /js\/app\.js/);
  }
  const head = await send(port, '/js/app.js', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
  assert.ok(Number(head.headers['content-length']) > 10000);
  // 类型不对的话浏览器不认：脚本、样式不执行，图标、应用信息不显示
  const types = { '/js/app.js': 'text/javascript', '/css/style.css': 'text/css', '/manifest.webmanifest': 'application/manifest+json', '/icons/icon-192.png': 'image/png', '/icons/icon.svg': 'image/svg+xml' };
  for (const [path, type] of Object.entries(types)) {
    const res = await send(port, path);
    assert.equal(res.status, 200, path);
    assert.equal(res.headers['content-type'].split(';')[0], type, path);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
  }
  assert.equal(JSON.parse((await send(port, '/healthz')).body).ok, true);
});

test('拿不到 public 以外的文件，也拿不到给 Cloudflare 用的文件', async (t) => {
  const { port } = await setup(t);
  for (const path of ['/../package.json', '/..%2f..%2fpackage.json', '/%2e%2e/server/server.mjs', '/_worker.js', '/_headers.txt', '/js/none.js', '/.git/config.txt']) {
    assert.equal((await send(port, path)).status, 404, path);
  }
  assert.equal((await send(port, '/%E0%A4%A')).status, 400);
});

test('只放行读取，只转发 Canvas 的 REST 接口', async (t) => {
  const { port, canvas, seen } = await setup(t);
  const headers = { 'X-Canvas-Host': canvas };
  assert.equal((await send(port, '/api/v1/courses', { method: 'POST', headers })).status, 405);
  assert.equal((await send(port, '/api/graphql', { headers })).status, 404);
  assert.equal(seen.length, 0);
});

test('转发时只带需要的请求头，Cookie 之类的不会漏出去；回来的也只留用得上的', async (t) => {
  const useful = {
    'content-type': 'application/json', 'content-encoding': 'identity', 'content-disposition': 'inline', link: '<x>; rel="next"',
    'x-rate-limit-remaining': '512.5', 'retry-after': '3', 'www-authenticate': 'Bearer realm="canvas-lms"',
  };
  const { port, canvas, seen } = await setup(t, {}, (req, res) => {
    res.writeHead(200, { ...useful, 'set-cookie': 'a=1', 'x-request-id': '1' });
    res.end('[1]');
  });
  const wanted = { authorization: 'Bearer fake', accept: 'application/json', 'accept-encoding': 'gzip, br', 'user-agent': 'Test/1' };
  const res = await send(port, '/api/v1/courses?page=2', {
    headers: { ...wanted, 'X-Canvas-Host': canvas, Cookie: 'other-app=secret', Referer: 'http://127.0.0.1/', Origin: 'http://127.0.0.1' },
  });
  assert.equal(res.body, '[1]');
  assert.equal(seen[0].url, '/api/v1/courses?page=2');
  const { host, connection, ...sent } = seen[0].headers;
  assert.deepEqual(sent, wanted);
  const { date, 'keep-alive': _, connection: __, 'transfer-encoding': ___, ...back } = res.headers;
  assert.deepEqual(back, { ...useful, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': 'sandbox' });
});

test('真的 Canvas 走 https：域名只查一次，空闲连接留着用，断了换新的', async (t) => {
  const { port: upstream } = await setup(t); // 冒充 https 那一头
  const { port } = await setup(t, { canvasHost: ' Canvas.Example.edu/ ', allowInsecureLocal: false });
  const looked = t.mock.method(dns, 'lookup', (name, options, callback) => {
    assert.deepEqual(options, { family: 4, all: true });
    if (name === 'typo.example.edu') callback(new Error('getaddrinfo ENOTFOUND'));
    else callback(null, name === 'empty.example.edu' ? [] : [{ address: '192.0.2.7', family: 4 }]);
  });
  const lookup = (options, name, how) => new Promise((resolve) => { options.lookup(name, how, (err, ...found) => resolve(err ? err.message : found)); });
  let broken = 1;
  const opened = [];
  t.mock.method(https, 'request', (options) => {
    opened.push(options);
    broken -= 1;
    return http.request({ host: '127.0.0.1', port: broken === 0 ? 1 : upstream, path: '/healthz', agent: false });
  });
  const res = await send(port, '/api/v1/courses?page=2', { headers: { 'X-Canvas-Host': 'https://canvas.example.edu', Authorization: 'Bearer fake' } });
  assert.equal(res.status, 200);
  assert.equal(opened.length, 2, '第一条断了，再开一条');
  const [first, second] = opened;
  assert.deepEqual([first.hostname, first.port, first.path, first.method, first.headers], ['canvas.example.edu', 443, '/api/v1/courses?page=2', 'GET', { authorization: 'Bearer fake' }]);
  assert.equal(first.agent.options.keepAlive, true);
  assert.equal(second.agent, false);

  assert.deepEqual(await lookup(first, 'canvas.example.edu', { all: true }), [[{ address: '192.0.2.7', family: 4 }]]);
  assert.deepEqual(await lookup(first, 'canvas.example.edu', {}), ['192.0.2.7', 4]);
  assert.equal(looked.mock.callCount(), 1, '10 分钟内不重复查');
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 10 * 60000 });
  await lookup(first, 'canvas.example.edu', { all: true });
  assert.equal(looked.mock.callCount(), 2);
  assert.match(await lookup(first, 'typo.example.edu', { all: true }), /ENOTFOUND/);
  assert.match(await lookup(first, 'empty.example.edu', { all: true }), /DNS 解析失败/);

  for (const other of ['canvas.example.edu:8443', 'other.example.edu']) {
    assert.equal((await send(port, '/api/v1/courses', { headers: { 'X-Canvas-Host': other } })).status, 400, other);
  }
  assert.equal(opened.length, 2, '域名、端口有一样不同就是另一个地方');
});

test('Canvas 一直不回答：40 秒后说清楚，不让页面干等', async (t) => {
  const reached = [];
  const { port, canvas, seen } = await setup(t, {}, () => reached.pop()());
  const arrived = new Promise((resolve) => { reached.push(resolve); });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = send(port, '/api/v1/slow', { headers: { 'X-Canvas-Host': canvas } });
  await arrived;
  t.mock.timers.tick(39999);
  t.mock.timers.tick(1);
  const res = await pending;
  assert.equal(res.status, 504);
  assert.match(message(res), /太久没有回应/);
  assert.equal(seen.length, 1, '等过一次了，不再从头等一遍');
});

test('回答得慢的内容不会被中途掐断', async (t) => {
  let finish;
  const { port, canvas } = await setup(t, {}, (req, res) => { res.write('['); finish = () => res.end('1]'); });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = send(port, '/api/v1/big', { headers: { 'X-Canvas-Host': canvas } });
  while (!finish) await new Promise((resolve) => { setImmediate(resolve); });
  await new Promise((resolve) => { setImmediate(resolve); });
  t.mock.timers.tick(41000);
  finish();
  assert.equal((await pending).body, '[1]');
});

test('不当内网跳板：本机、内网地址和带账号的地址都不转发', async (t) => {
  const { port } = await setup(t, { allowInsecureLocal: false });
  for (const host of ['http://localhost:9000', 'LOCALHOST', 'http://app.localhost', 'http://127.0.0.1', '10.0.0.5', '0.0.0.0', '192.168.1.1', '172.16.3.4', '169.254.169.254', 'https://user:pass@canvas.example.edu', 'http://[::1]:80', 'intranet', '']) {
    const res = await send(port, '/api/v1/courses', { headers: { 'X-Canvas-Host': host } });
    assert.equal(res.status, 400, host);
    assert.match(message(res), /没有可用的 Canvas 域名/);
  }
});

test('启动时指定了学校：登录页问得到地址，别的学校不转发', async (t) => {
  const { port, canvas, seen } = await setup(t, (url) => ({ canvasHost: `${url}/` }));
  assert.deepEqual(JSON.parse((await send(port, '/api/canvas-lite')).body), { canvas });
  const other = await send(port, '/api/v1/courses', { headers: { 'X-Canvas-Host': 'https://other.example.edu' } });
  assert.equal(other.status, 400);
  assert.match(message(other), /CANVAS_HOST/);
  assert.equal(seen.length, 0);
  assert.equal((await send(port, '/api/v1/courses', { headers: { 'X-Canvas-Host': canvas } })).status, 200);
});

test('没指定学校时，登录页得到的是空', async (t) => {
  const { port } = await setup(t);
  assert.deepEqual(JSON.parse((await send(port, '/api/canvas-lite')).body), { canvas: null });
});

test('学校地址在跳转、连不上时，说清楚是怎么回事', async (t) => {
  const { port, canvas } = await setup(t, {}, (req, res) => {
    if (req.url.includes('move')) res.writeHead(302, { location: 'https://elsewhere.example.edu/' }).end();
    else req.socket.destroy();
  });
  const headers = { 'X-Canvas-Host': canvas };
  const moved = await send(port, '/api/v1/move', { headers });
  assert.equal(moved.status, 502);
  assert.match(message(moved), /重定向/);
  const broken = await send(port, '/api/v1/broken', { headers });
  assert.equal(broken.status, 502);
  assert.match(message(broken), /连接 Canvas 失败/);
});

test('空闲连接被对方关掉时，自动换一条重试一次', async (t) => {
  let calls = 0;
  const { port, canvas } = await setup(t, {}, (req, res) => {
    calls += 1;
    if (calls === 1) req.socket.destroy();
    else res.end('[]');
  });
  assert.equal((await send(port, '/api/v1/courses', { headers: { 'X-Canvas-Host': canvas } })).status, 200);
  assert.equal(calls, 2);
});

test('内容传到一半断了：让浏览器知道没传完，不拿半截数据充数，也不重来', async (t) => {
  let calls = 0;
  const { port, canvas } = await setup(t, {}, (req, res) => {
    calls += 1;
    res.write('[{"id":1},');
    setTimeout(() => req.socket.destroy(), 20);
  });
  await assert.rejects(send(port, '/api/v1/courses', { headers: { 'X-Canvas-Host': canvas } }), /aborted/);
  assert.equal(calls, 1);
  assert.equal((await send(port, '/')).status, 200, '服务还好好的');
});

test('浏览器中途不等了，对 Canvas 的请求也跟着取消', async (t) => {
  let closed;
  const gone = new Promise((resolve) => { closed = resolve; });
  let arrived;
  const reached = new Promise((resolve) => { arrived = resolve; });
  const { port, canvas } = await setup(t, {}, (req, res) => {
    res.on('close', closed);
    arrived();
  });
  const req = http.request({ host: '127.0.0.1', port, path: '/api/v1/slow', headers: { 'X-Canvas-Host': canvas } });
  req.on('error', () => {});
  req.end();
  await reached;
  req.destroy();
  await gone;
});

test('命令行启动：告诉人打开哪个地址；端口被占用时说怎么办', async (t) => {
  const start = (env) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../server/server.mjs', import.meta.url))], { env: { ...process.env, CANVAS_HOST: '', HOST: '', ...env } });
    t.after(() => child.kill());
    child.said = '';
    [child.stdout, child.stderr].forEach((stream) => stream.setEncoding('utf8').on('data', (text) => { child.said += text; }));
    return child;
  };
  const server = start({ PORT: '0' });
  while (!server.said.includes('无需重启')) await once(server.stdout, 'data');
  const [, port] = server.said.match(/本机打开：http:\/\/127\.0\.0\.1:(\d+)\n/);
  assert.match((await send(Number(port), '/')).body, /js\/app\.js/);

  const second = start({ PORT: port });
  assert.deepEqual(await once(second, 'exit'), [1, null]);
  assert.match(second.said, new RegExp(`端口 ${port} 已被占用，换一个：PORT=${Number(port) + 1}`));
});
