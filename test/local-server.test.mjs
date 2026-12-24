/** 本地服务：网页托管 + 转发。上游用一个会记下请求的小服务器代替 Canvas */
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createLocalServer } from '../server/server.mjs';

const listen = (server) => new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve(server.address().port)); });

/** 发一个请求，头和路径原样发出去（fetch 会把 ../ 和特殊字符先处理掉） */
function send(port, path, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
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

test('转发时只带需要的请求头，Cookie 之类的不会漏出去', async (t) => {
  const { port, canvas, seen } = await setup(t, {}, (req, res) => {
    res.writeHead(200, { 'content-type': 'application/json', link: '<x>; rel="next"', 'set-cookie': 'a=1', 'x-request-id': '1' });
    res.end('[1]');
  });
  const res = await send(port, '/api/v1/courses?page=2', {
    headers: { 'X-Canvas-Host': canvas, Authorization: 'Bearer fake', Accept: 'application/json', Cookie: 'other-app=secret', Referer: 'http://127.0.0.1/', Origin: 'http://127.0.0.1' },
  });
  assert.equal(res.body, '[1]');
  assert.equal(seen[0].url, '/api/v1/courses?page=2');
  assert.deepEqual(Object.keys(seen[0].headers).filter((name) => !['host', 'connection'].includes(name)).sort(), ['accept', 'authorization']);
  assert.equal(res.headers.link, '<x>; rel="next"');
  assert.equal(res.headers['set-cookie'], undefined);
  assert.equal(res.headers['x-request-id'], undefined);
});

test('不当内网跳板：本机、内网地址和带账号的地址都不转发', async (t) => {
  const { port } = await setup(t, { allowInsecureLocal: false });
  for (const host of ['http://localhost:9000', 'http://127.0.0.1', '10.0.0.5', '192.168.1.1', '172.16.3.4', '169.254.169.254', 'https://user:pass@canvas.example.edu', 'intranet', '']) {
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
