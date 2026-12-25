#!/usr/bin/env node
/**
 * Canvas Lite 本地服务
 *
 * 作用：
 *   1. 托管 public/ 里的网页（同源，所以没有跨域问题）
 *   2. 把 /api/v1/... 的请求转发到你的 Canvas 实例，并带上你的 API token
 *
 * 用法：
 *   node server/server.mjs                                  # 默认 http://127.0.0.1:8787
 *   PORT=9000 node server/server.mjs                        # 换端口
 *   CANVAS_HOST=https://canvas.example.edu node server/...  # 只转发到这个学校（不填则用网页里填的地址）
 */
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import dns from 'node:dns';

const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

const CONNECT_TIMEOUT = 12000; // 连不上就换一条新连接再试一次
const TOTAL_TIMEOUT = 40000; // 网页等 45 秒就放弃，这里早一点，好把原因说清楚

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

// 只转发这几个请求头。不能原样照搬：浏览器会把 127.0.0.1 上别的程序的 Cookie 也带过来
const REQUEST_HEADERS = ['authorization', 'accept', 'accept-encoding', 'user-agent'];
const RESPONSE_HEADERS = ['content-type', 'content-encoding', 'content-disposition', 'link', 'x-rate-limit-remaining', 'retry-after', 'www-authenticate'];

/* ---------- 连接 Canvas ---------- */

const dnsCache = new Map();

/** 带缓存的 DNS 查询：手机网络的 DNS 偶尔会卡十几秒，缓存后不再每个请求都查 */
function cachedLookup(hostname, options, callback) {
  const reply = (addresses) => {
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  };
  const hit = dnsCache.get(hostname);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) {
    reply(hit.addresses);
    return;
  }
  dns.lookup(hostname, { family: 4, all: true }, (err, addresses) => {
    if (err || !addresses.length) {
      callback(err || new Error('DNS 解析失败'));
      return;
    }
    dnsCache.set(hostname, { at: Date.now(), addresses });
    reply(addresses);
  });
}

const keepAlive = new https.Agent({ keepAlive: true, maxSockets: 12, maxFreeSockets: 4, timeout: 20000 });

/** 只允许普通域名，禁止 localhost / 内网 / 带路径，避免被当成内网跳板 */
function parseCanvasHost(raw, allowInsecureLocal) {
  const value = String(raw || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  const m = value.match(/^([a-z0-9.-]+)(?::(\d+))?$/i);
  if (!m) return null;
  const host = m[1].toLowerCase();
  const local = host === 'localhost' || host.endsWith('.localhost') || /^(127\.|10\.|0\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(host);
  if (local) return allowInsecureLocal ? { host, port: Number(m[2]) || 80, secure: false } : null;
  return host.includes('.') ? { host, port: Number(m[2]) || 443, secure: true } : null;
}

function sendJson(res, status, body, headers = {}) {
  if (res.destroyed) return;
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

const sendError = (res, status, message, headers) => sendJson(res, status, { errors: [{ message }] }, headers);

function proxy(req, res, url, target, log) {
  const headers = {};
  for (const name of REQUEST_HEADERS) if (req.headers[name]) headers[name] = req.headers[name];
  const started = Date.now();
  const label = `${req.method} ${url.pathname}${url.search.slice(0, 60)}`;
  let upstream = null;
  let answered = false;
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    upstream.destroy(new Error('Canvas 太久没有回应'));
  }, TOTAL_TIMEOUT);
  // 浏览器不等了（切走页面、退出登录），就别让请求空转
  res.on('close', () => {
    clearTimeout(timer);
    upstream.destroy();
  });

  const attempt = (retried) => {
    upstream = (target.secure ? https : http).request({
      hostname: target.host,
      port: target.port,
      path: url.pathname + url.search,
      method: req.method,
      headers,
      agent: target.secure && !retried ? keepAlive : false,
      lookup: cachedLookup,
    });
    const connectTimer = setTimeout(() => upstream.destroy(new Error('连接超时')), CONNECT_TIMEOUT);
    const connected = () => clearTimeout(connectTimer);
    upstream.on('socket', (socket) => {
      if (socket.connecting) socket.once('connect', connected);
      else connected();
    });
    upstream.on('close', connected);

    upstream.on('response', (up) => {
      answered = true;
      clearTimeout(timer);
      const took = Date.now() - started;
      log(`${label} → ${up.statusCode} (${took}ms)${took > 5000 ? ' ⚠️ 慢' : ''}`);
      if (up.statusCode >= 300 && up.statusCode < 400) {
        up.resume();
        sendError(res, 502, 'Canvas 返回了重定向。请把学校 Canvas 地址换成跳转之后的最终地址。');
        return;
      }
      const out = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': 'sandbox' };
      for (const name of RESPONSE_HEADERS) if (up.headers[name]) out[name] = up.headers[name];
      res.writeHead(up.statusCode, out);
      pipeline(up, res, () => {}); // 中途断开时两头都会关掉，浏览器那边会报网络错误
    });

    upstream.on('error', (err) => {
      if (answered || res.destroyed) return;
      // 常见于复用了被服务器关掉的空闲连接：换一条新连接再试一次
      if (!retried && !timedOut) {
        log(`重试 ${label}：${err.message}`);
        attempt(true);
        return;
      }
      log(`失败 ${label}：${err.message}`);
      sendError(res, timedOut ? 504 : 502, timedOut ? 'Canvas 太久没有回应，请稍后再试。' : `连接 Canvas 失败：${err.message}`);
    });
    upstream.end();
  };
  attempt(false);
}

/* ---------- 网页文件 ---------- */

/** 安全响应头只写一份，在 public/_headers：线上由 Cloudflare 读，本地照着加 */
function readHeadersFile(dir) {
  const out = {};
  for (const line of fs.readFileSync(path.join(dir, '_headers'), 'utf8').split('\n')) {
    const m = line.match(/^\s+([\w-]+):\s*(.+?)\s*$/);
    if (m) out[m[1].toLowerCase()] = m[2];
  }
  return out;
}

function serveStatic(req, res, url, dir, pageHeaders) {
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400).end('Bad request');
    return;
  }
  // 单页应用：不带扩展名的路径都给首页
  if (!path.extname(pathname)) pathname = '/index.html';

  const file = path.resolve(dir, `.${pathname}`);
  let data;
  try {
    // 下划线开头的是给 Cloudflare 用的，不是网页文件
    if (!file.startsWith(dir + path.sep) || path.basename(file).startsWith('_')) throw new Error('not public');
    data = fs.readFileSync(file);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
    return;
  }
  res.writeHead(200, {
    ...pageHeaders,
    'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'content-length': data.length,
    'cache-control': 'no-cache',
  });
  res.end(data); // HEAD 请求 Node 自己会省掉正文
}

/* ---------- 服务 ---------- */

/** options.canvasHost：固定学校地址。
 *  后两个只给测试用 —— allowInsecureLocal：允许转发到本机的 http 服务；publicDir：换一份网页文件 */
export function createLocalServer({ canvasHost = '', allowInsecureLocal = false, publicDir = PUBLIC_DIR, log = () => {} } = {}) {
  const fixed = canvasHost.trim();
  const fixedBase = fixed && (/^https?:\/\//i.test(fixed) ? fixed : `https://${fixed}`).replace(/\/+$/, '');
  const pageHeaders = readHeadersFile(publicDir);

  return http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendError(res, 405, '本地服务仅支持读取。', { allow: 'GET, HEAD' });
      return;
    }
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      res.writeHead(400).end('Bad request');
      return;
    }

    if (url.pathname === '/healthz') {
      sendJson(res, 200, { ok: true, uptime: process.uptime() });
      return;
    }
    if (!url.pathname.startsWith('/api/')) {
      serveStatic(req, res, url, publicDir, pageHeaders);
      return;
    }
    // 登录页来问有没有指定学校，好把地址填上
    if (url.pathname === '/api/canvas-lite') {
      sendJson(res, 200, { canvas: fixedBase || null });
      return;
    }
    if (!url.pathname.startsWith('/api/v1/')) {
      sendError(res, 404, '没有这个接口。');
      return;
    }

    const asked = req.headers['x-canvas-host'];
    const target = parseCanvasHost(fixed || asked, allowInsecureLocal);
    if (!target) {
      sendError(res, 400, '没有可用的 Canvas 域名，请在网页里填写学校 Canvas 地址（如 https://canvas.example.edu）。');
      return;
    }
    const wanted = asked ? parseCanvasHost(asked, allowInsecureLocal) : target;
    if (!wanted || wanted.host !== target.host || wanted.port !== target.port) {
      sendError(res, 400, '登录页的 Canvas 地址必须与启动时指定的 CANVAS_HOST 一致。');
      return;
    }
    proxy(req, res, url, target, log);
  });
}

function main() {
  const wanted = Number(process.env.PORT || 8787); // 0 表示随便找一个空闲的
  const host = process.env.HOST || '127.0.0.1';
  const canvasHost = (process.env.CANVAS_HOST || '').trim();
  const log = (text) => console.log(`[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${text}`);

  const server = createLocalServer({ canvasHost, allowInsecureLocal: process.env.ALLOW_INSECURE_LOCAL === '1', log });
  server.listen(wanted, host, () => {
    const { port } = server.address();
    console.log(`\n  Canvas Lite 已启动\n  本机打开：http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`);
    if (host === '0.0.0.0') {
      Object.values(os.networkInterfaces()).flat().filter((item) => item.family === 'IPv4' && !item.internal)
        .forEach((item) => console.log(`  同一 Wi-Fi 下：http://${item.address}:${port}`));
    }
    console.log(canvasHost ? '' : '\n  提示：在网页里填写学校 Canvas 地址即可，无需重启。\n');
    // 提前解析一次域名，登录时的第一个请求就不用等
    const target = parseCanvasHost(canvasHost);
    if (target) cachedLookup(target.host, { all: true }, (err) => { if (err) log(`DNS 预解析失败 ${target.host}：${err.message}`); });
  });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') console.error(`端口 ${wanted} 已被占用，换一个：PORT=${wanted + 1} node server/server.mjs`);
    else console.error(err);
    process.exit(1);
  });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
