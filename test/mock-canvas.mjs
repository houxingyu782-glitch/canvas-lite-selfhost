/**
 * 测试用的假 Canvas 服务器（只实现本项目会用到的接口）
 *
 * 单独启动：npm run mock          # http://127.0.0.1:9911，令牌见下面的 TOKEN
 *          npm run mock -- 9911 messy   # 换成「真实但不规整」的那份数据
 * 测试里：  const mock = await createMock({ data: messyData() }); … await mock.close();
 *
 * 数据在 mock-data.mjs。这里负责把 Canvas 的脾气演得像一点：分页、公告只给 28 天、
 * 有一门课没权限就拒绝整个请求、条目多的模块不带 items、限流时返回 403。
 */
import fs from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { basicData, messyData } from './mock-data.mjs';

export const TOKEN = 'test-token-0123456789abcdef';

const DAY = 86400000;

/**
 * options.data：一份数据（mock-data.mjs 里的函数生成）；options.port：0 = 随便挑一个空闲端口
 * 返回的 mock 上可以随时改这几个开关：
 *   mock.token     现在有效的令牌（改掉就等于在 Canvas 里撤销了旧令牌）
 *   mock.failing   (path) => 'server' | 'rate' | 'forbidden' | 'expired' | 'html' | undefined，让某些接口出错
 *   mock.delay     每个请求先等多少毫秒，也可以是 (path) => 毫秒
 *   mock.requests  收到过的请求地址，按先后
 */
export async function createMock({ data = basicData(), port = 0 } = {}) {
  const mock = { token: TOKEN, failing: () => undefined, delay: 0, requests: [], data, url: '' };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const path = url.pathname;
    // 数据里的 {BASE} 换成自己的地址
    const json = (status, body, headers) => send(res, status, JSON.stringify(body).replaceAll('{BASE}', mock.url), headers);
    if (path === '/healthz') {
      json(200, { ok: true });
      return;
    }
    mock.requests.push(req.url);
    const wait = typeof mock.delay === 'function' ? mock.delay(path) : mock.delay;
    if (wait) await new Promise((resolve) => { setTimeout(resolve, wait); });

    // 浏览器直接打开的文件，不带令牌：下载地址自带钥匙（verifier），或者是临时签名的地址（public_url）
    const opened = path.match(/^\/(files|signed)\/(\d+)(\/download)?$/);
    if (opened && url.searchParams.get(opened[1] === 'signed' ? 'signature' : 'verifier')) {
      const info = data.files[opened[2]];
      if (info['content-type'] === 'image/svg+xml') send(res, 200, '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"/>', { 'content-type': 'image/svg+xml' });
      else send(res, 200, '%PDF-1.4 mock', { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${info.filename}"` });
      return;
    }

    const failure = FAILURES[req.headers.authorization === `Bearer ${mock.token}` ? mock.failing(path) : 'expired'];
    if (failure) {
      send(res, failure.status, failure.text, failure.headers);
      return;
    }
    const answer = route(mock, path, url.searchParams) || notFound(`mock 未实现：${path}`);
    if (answer.status) json(answer.status, answer.body);
    else if (Array.isArray(answer)) json(200, ...onePage(mock, answer, url));
    else json(200, answer);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  mock.url = `http://127.0.0.1:${server.address().port}`;
  mock.close = () => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(resolve);
  });
  return mock;
}

/* ---------- 回应 ---------- */

function send(res, status, text, headers = {}) {
  if (res.destroyed) return; // 浏览器已经不等了
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'x-rate-limit-remaining': '698.0',
    ...headers,
  });
  res.end(text);
}

/** 列表都会分页，返回 [这一页, 响应头]。数据里写了 smallPages 的接口每页只给 2 条，逼着网页翻页 */
function onePage(mock, items, url) {
  const page = Number(url.searchParams.get('page') || 1);
  const asked = Number(url.searchParams.get('per_page') || 10);
  const perPage = mock.data.smallPages && mock.data.smallPages.test(url.pathname) ? 2 : Math.min(asked, 100);
  const start = (page - 1) * perPage;
  const headers = {};
  if (start + perPage < items.length) {
    const link = (number, rel) => {
      const target = new URL(url.pathname + url.search, mock.url);
      target.searchParams.set('page', number);
      target.searchParams.set('per_page', perPage);
      return `<${target}>; rel="${rel}"`;
    };
    headers.link = `${link(page + 1, 'next')}, ${link(page, 'current')}`;
  }
  return [items.slice(start, start + perPage), headers];
}

const notFound = (message = 'The specified resource does not exist.') => ({ status: 404, body: { errors: [{ message }] } });
/** 没权限看某一项时 Canvas 给的也是 401，和「令牌失效」只差在文字上 */
const notAuthorized = () => ({ status: 401, body: { status: 'unauthorized', errors: [{ message: 'user not authorized to perform that action' }] } });

/** 有的学校不让学生查自己的令牌。文字里带着 access token，很容易被误当成「令牌失效」 */
const notManageable = () => ({ status: 401, body: { errors: [{ message: 'You are not allowed to manage access tokens.' }] } });

const FAILURES = {
  server: { status: 500, text: JSON.stringify({ errors: [{ message: 'An error occurred.' }] }) },
  forbidden: { status: 401, text: JSON.stringify(notAuthorized().body) },
  expired: { status: 401, text: JSON.stringify({ errors: [{ message: 'Invalid access token.' }] }), headers: { 'www-authenticate': 'Bearer realm="canvas-lms"' } },
  rate: { status: 403, text: '403 Forbidden (Rate Limit Exceeded)\n', headers: { 'content-type': 'text/plain', 'x-rate-limit-remaining': '-12.5' } },
  // 校园网、酒店 Wi-Fi 的认证页：状态码是 200，内容却是网页
  html: { status: 200, text: '<html><title>Wi-Fi Login</title></html>', headers: { 'content-type': 'text/html' } },
};

/* ---------- 接口 ---------- */

function route(mock, path, query) {
  const { data } = mock;
  const includes = new Set(query.getAll('include[]'));

  if (path === '/api/v1/users/self/profile') return data.profile;
  if (path === '/api/v1/users/self/user_generated_tokens') return data.tokens || notManageable();
  if (path === '/api/v1/courses') return data.courses;
  if (path === '/api/v1/users/self/todo') return data.todo;
  if (path === '/api/v1/planner/items') {
    if (!data.planner) return { status: 403, body: { errors: [{ message: 'Planner is disabled for this account' }] } };
    return data.planner.filter((item) => inRange(item.plannable_date, query.get('start_date'), query.get('end_date')));
  }
  if (path === '/api/v1/announcements') {
    const ids = query.getAll('context_codes[]').map((code) => Number(code.replace('course_', '')));
    if (ids.some((id) => data.noAnnouncements.includes(id))) return notAuthorized();
    // end_date 不写的话，Canvas 按 start_date 之后 28 天算
    const start = query.get('start_date');
    const end = query.get('end_date') || new Date(Date.parse(start) + 28 * DAY).toISOString();
    return ids
      .flatMap((id) => (data.announcements[id] || []).map((a) => ({ ...a, context_code: `course_${id}` })))
      .filter((a) => inRange(a.posted_at, start, end))
      .sort((a, b) => Date.parse(b.posted_at) - Date.parse(a.posted_at));
  }

  const file = path.match(/^\/api\/v1\/files\/(\d+)(\/public_url)?$/);
  if (file && !data.files[file[1]]) return notFound();
  if (file) return file[2] ? { public_url: `{BASE}/signed/${file[1]}?signature=mock` } : data.files[file[1]];

  const m = path.match(/^\/api\/v1\/courses\/(\d+)(\/.*)$/);
  if (!m) return null;
  const id = Number(m[1]);
  const rest = m[2];
  const sub = (pattern) => rest.match(pattern);
  const assignments = data.assignments[id] || [];

  if (rest === '/assignments') return assignments.map((a) => trimAssignment(a, includes));
  if (rest === '/assignment_groups') return (data.groups[id] || []).map((g) => ({ ...g, assignments: g.assignments.map((a) => trimAssignment(a, includes)) }));
  if (rest === '/tabs') return data.tabs[id] || [];
  if (rest === '/front_page') return data.frontPages[id] || notFound('No front page has been set');

  let part = sub(/^\/assignments\/(\d+)$/);
  if (part) {
    const found = assignments.find((a) => a.id === Number(part[1]));
    return found ? trimAssignment(found, includes) : notFound();
  }

  if (rest === '/discussion_topics') {
    if (data.noAnnouncements.includes(id)) return notAuthorized();
    return data.announcements[id] || [];
  }
  part = sub(/^\/discussion_topics\/(\d+)$/);
  if (part) return [...(data.announcements[id] || []), ...(data.topics[id] || [])].find((t) => t.id === Number(part[1])) || notFound();

  part = sub(/^\/pages\/([^/]+)$/);
  if (part) return (data.pages[id] || {})[decodeURIComponent(part[1])] || notFound('page not found');

  if (rest === '/modules') {
    return (data.modules[id] || []).map((module) => {
      const { items, ...info } = module;
      const out = { ...info, items_count: items.length };
      // 条目多的模块，Canvas 就算你要了 items 也不给，得按模块再取一次
      if (includes.has('items') && !module.bulky) out.items = items;
      delete out.bulky;
      return out;
    });
  }
  part = sub(/^\/modules\/(\d+)\/items$/);
  if (part) {
    const module = (data.modules[id] || []).find((item) => item.id === Number(part[1]));
    return module ? module.items : notFound();
  }
  return null;
}

/** 没要的东西 Canvas 不会给：提交、评语、细则得分都得在 include[] 里写明 */
function trimAssignment(assignment, includes) {
  const { submission, ...out } = assignment;
  if (!submission || !includes.has('submission')) return out;
  const { submission_comments: comments, rubric_assessment: rubric, ...rest } = submission;
  if (includes.has('submission_comments') && comments) rest.submission_comments = comments;
  if (includes.has('rubric_assessment') && rubric) rest.rubric_assessment = rubric;
  return { ...out, submission: rest };
}

function inRange(date, start, end) {
  const time = Date.parse(date);
  return (!start || time >= Date.parse(start)) && (!end || time <= Date.parse(end));
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] || 9911);
  const mock = await createMock({ port, data: process.argv[3] === 'messy' ? messyData() : basicData() });
  console.log(`mock canvas on ${mock.url} (token: ${TOKEN})`);
}
