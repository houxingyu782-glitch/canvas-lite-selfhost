import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import worker from '../public/_worker.js';

const site = 'https://canvas-lite.example.com';
const origin = 'https://canvas.example.edu';
const env = { CANVAS_ORIGIN: origin };

function canvasRequest(headers = {}, method = 'GET') {
  return new Request(`${site}/api/v1/courses?page=2`, {
    method,
    headers: {
      'X-Canvas-Host': origin,
      Authorization: 'Bearer test-only-token',
      ...headers,
    },
  });
}

test('Pages serves static files without Canvas configuration', async () => {
  const response = await worker.fetch(new Request(site), {
    ASSETS: { fetch: () => new Response('Canvas Lite') },
  });
  assert.equal(await response.text(), 'Canvas Lite');
});

test('Pages rejects missing configuration, mismatched hosts and writes before forwarding', async (t) => {
  const upstream = t.mock.method(globalThis, 'fetch', () => new Response());
  for (const configuration of [{}, { CANVAS_ORIGIN: 'http://canvas.example.edu' }]) {
    assert.equal((await worker.fetch(canvasRequest(), configuration)).status, 503);
  }
  assert.equal((await worker.fetch(canvasRequest({ 'X-Canvas-Host': 'https://other.example.edu' }), env)).status, 400);
  assert.equal((await worker.fetch(canvasRequest({ Authorization: '' }), env)).status, 401);
  const write = await worker.fetch(canvasRequest({}, 'POST'), env);
  assert.equal(write.status, 405);
  assert.equal(write.headers.get('Allow'), 'GET, HEAD');
  assert.equal(upstream.mock.callCount(), 0);
  assert.equal((await worker.fetch(canvasRequest({}, 'HEAD'), env)).status, 200);
  assert.equal(upstream.mock.calls[0].arguments[1].method, 'HEAD');
});

test('Pages forwards reads to the configured origin and preserves Canvas pagination', async (t) => {
  const next = `<${origin}/api/v1/courses?page=3>; rel="next"`;
  const useful = { 'content-type': 'application/json', 'content-disposition': 'inline', link: next, 'x-rate-limit-remaining': '512.5', 'retry-after': '3', 'www-authenticate': 'Bearer realm="canvas-lms"' };
  const upstream = t.mock.method(globalThis, 'fetch', () => Response.json([{ id: 1 }], {
    headers: { ...useful, 'Set-Cookie': 'discard=1', 'X-Request-Id': '1' },
  }));

  const response = await worker.fetch(canvasRequest({ Cookie: 'discard=1' }), env);
  assert.deepEqual(await response.json(), [{ id: 1 }]);
  assert.deepEqual(Object.fromEntries(response.headers), { ...useful, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': 'sandbox' });
  assert.deepEqual(upstream.mock.calls[0].arguments, [
    `${origin}/api/v1/courses?page=2`,
    {
      method: 'GET',
      headers: {
        Authorization: 'Bearer test-only-token',
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 CanvasLite/2.0.2',
      },
      redirect: 'manual',
    },
  ]);
});

test('Pages tells the login page which Canvas it is configured for', async () => {
  const ask = async (configuration) => (await worker.fetch(new Request(`${site}/api/canvas-lite`), configuration)).json();
  assert.deepEqual(await ask(env), { canvas: origin });
  assert.deepEqual(await ask({ CANVAS_ORIGIN: ' https://Canvas.Example.edu/ ' }), { canvas: origin });
  assert.deepEqual(await ask({}), { canvas: null });
  // 只收「https://域名」：别的写法一律当作没配置
  for (const wrong of ['http://canvas.example.edu', 'canvas.example.edu', 'https://localhost', `${origin}/</script>`, `${origin}/canvas`, `${origin}:8443`, `${origin}?a=1`, `${origin}#a`,
    'https://user@canvas.example.edu', 'https://:pass@canvas.example.edu']) {
    assert.deepEqual(await ask({ CANVAS_ORIGIN: wrong }), { canvas: null }, wrong);
  }
});

test('Pages forwards nothing but the Canvas REST API', async (t) => {
  const upstream = t.mock.method(globalThis, 'fetch', () => new Response());
  for (const path of ['/api/graphql', '/api/v10/courses', '/api/', '/api/lti/courses']) {
    const response = await worker.fetch(new Request(site + path, { headers: { 'X-Canvas-Host': origin, Authorization: 'Bearer test-only-token' } }), env);
    assert.equal(response.status, 404, path);
  }
  assert.equal(upstream.mock.callCount(), 0);
});

test('Pages runs the proxy for /api only and sends every page with a security policy', async () => {
  const read = (name) => fs.readFile(new URL(`../public/${name}`, import.meta.url), 'utf8');
  assert.deepEqual(JSON.parse(await read('_routes.json')).include, ['/api/*']);
  const headers = await read('_headers');
  assert.match(headers, /^\/\*$/m);
  assert.match(headers, /^  Content-Security-Policy: default-src 'none'; script-src 'self';/m);
});

test('Pages reports an upstream redirect instead of following it', async (t) => {
  // Workers 只认 follow / manual，传 error 会直接抛错，这里守住这个约束
  const upstream = t.mock.method(globalThis, 'fetch', (input, init) => {
    if (!['follow', 'manual'].includes(init.redirect)) throw new TypeError(`Invalid redirect value: ${init.redirect}`);
    return new Response(null, { status: 302, headers: { Location: 'https://elsewhere.example.edu/login' } });
  });
  const response = await worker.fetch(canvasRequest(), env);
  assert.equal(upstream.mock.calls[0].arguments[1].redirect, 'manual');
  assert.equal(response.status, 502);
  assert.match((await response.json()).errors[0].message, /重定向/);
});

test('Pages passes Canvas errors through unchanged', async (t) => {
  let status = 0;
  t.mock.method(globalThis, 'fetch', () => Response.json({ errors: [{ message: 'Invalid access token.' }] }, { status }));
  for (status of [401, 403, 404, 429, 500]) {
    const response = await worker.fetch(canvasRequest(), env);
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { errors: [{ message: 'Invalid access token.' }] });
  }
});

test('Pages reports a network failure', async (t) => {
  t.mock.method(globalThis, 'fetch', () => Promise.reject(new TypeError('network')));
  const response = await worker.fetch(canvasRequest(), env);
  assert.equal(response.status, 502);
  assert.match((await response.json()).errors[0].message, /无法连接/);
});

