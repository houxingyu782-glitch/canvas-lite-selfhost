/**
 * 数据缓存单元测试：假的 localStorage + 假时钟，不联网。
 */
import assert from 'node:assert/strict';
import test, { beforeEach, afterEach, mock } from 'node:test';

await import('../public/js/store.js');
const { createStore } = globalThis.CanvasStore;
const START = Date.UTC(2026, 7, 19, 4, 0, 0);
const MINUTE = 60000;

/** 和浏览器的 localStorage 行为一致，quota 是总字符数上限 */
function fakeStorage(quota = Infinity) {
  const map = new Map();
  return {
    map,
    get length() { return map.size; },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    removeItem: (k) => { map.delete(k); },
    setItem(k, v) {
      let total = v.length;
      map.forEach((value, name) => { if (name !== k) total += value.length; });
      if (total > quota) throw new DOMException('满了', 'QuotaExceededError');
      map.set(k, v);
    },
  };
}

const fail = (kind) => Object.assign(new Error(kind), { kind });
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

/** 可以控制每次返回什么的数据源 */
function source(key, replies, ttl = MINUTE) {
  const s = {
    key,
    ttl,
    calls: 0,
    async get() {
      const reply = replies[Math.min(s.calls, replies.length - 1)];
      s.calls += 1;
      if (reply instanceof Error) throw reply;
      return typeof reply === 'function' ? reply() : reply;
    },
  };
  return s;
}

beforeEach(() => mock.timers.enable({ apis: ['Date'], now: START }));
afterEach(() => mock.timers.reset());

test('第一次读：先说在加载，拿到后通知；没过期不重复取', async () => {
  const changed = [];
  const store = createStore({ storage: fakeStorage(), onChange: (key) => changed.push(key) });
  const s = source('todo', [[1]]);
  assert.deepEqual(store.use(s), { data: undefined, at: 0, error: null, loading: true, refreshing: true });
  store.use(s);
  await settle();
  assert.deepEqual(store.use(s), { data: [1], at: START, error: null, loading: false, refreshing: false });
  assert.deepEqual(changed, ['todo']);
  mock.timers.tick(MINUTE);
  assert.equal(store.use(s, { renew: true }).refreshing, false, '重新进页面时，还没过期的也不重复取');
  mock.timers.tick(1);
  assert.equal(store.use(s).refreshing, false, '过期了，但只是重画，不去取');
  assert.equal(store.use(s, { renew: true }).refreshing, true);
  await settle();
  assert.equal(s.calls, 2);
});

test('同一份正在取：点刷新、预取都等那一个，不再多发请求', async () => {
  const store = createStore({ storage: fakeStorage() });
  let release;
  const s = source('todo', [['旧'], () => new Promise((resolve) => { release = () => resolve(['新']); })]);
  store.use(s);
  await settle();
  const both = Promise.all([store.refresh([s]), store.refresh([s]), store.prefetch(s, -1)]);
  await settle();
  assert.equal(s.calls, 2);
  assert.deepEqual([store.status('todo').loading, store.status('todo').refreshing], [false, true], '手上有旧的，不算「加载中」');
  release();
  assert.deepEqual((await both).slice(0, 2), [true, true]);
  assert.deepEqual(store.peek('todo'), ['新']);
});

test('过期了：先给旧的，后台更新；重启后还在，而且只解析用到的那份', async () => {
  const storage = fakeStorage();
  const first = createStore({ storage });
  const s = source('todo', [['旧'], ['新']]);
  first.use(s);
  await settle();
  storage.map.set('canvas-lite.data.broken', '123|{坏掉的 JSON');
  storage.map.set('canvas-lite.data.odd', '123');
  storage.map.set('canvas-lite.data.no-time', 'x|[1]');
  storage.map.set('别的东西', '不是缓存');

  const store = createStore({ storage });
  mock.timers.tick(2 * MINUTE);
  store.use(s);
  assert.equal(s.calls, 1, '只是重画的话不去更新');
  assert.deepEqual(store.use(s, { renew: true }).data, ['旧']);
  await settle();
  assert.deepEqual(store.status('todo'), { data: ['新'], at: START + 2 * MINUTE, error: null, loading: false, refreshing: false });
  assert.deepEqual([store.peek('broken'), store.peek('odd')], [undefined, undefined]);
  assert.deepEqual([store.status('no-time').data, store.status('no-time').at], [[1], 0], '时间写坏了当成很久以前');
  assert.equal(store.peek('no-time'), store.peek('no-time'), '只解析一次');
});

test('存在本机的样子不对（写坏了、以后换了格式）：当没有，重新取', async () => {
  const storage = fakeStorage();
  storage.setItem('canvas-lite.data.todo', `${START}|{"a":1}`);
  storage.setItem('canvas-lite.data.courses', `${START}+|[1]`);
  const store = createStore({ storage, usable: (key, data) => Array.isArray(data) });
  const todo = source('todo', [[2]]);
  assert.equal(store.use(todo).data, undefined);
  await settle();
  assert.deepEqual(store.use(todo).data, [2]);
  assert.equal(store.peek('courses').truncated, true, '样子对的照常用');
});

test('手机时间往回调过：以前存的时间在将来，当成旧的重新取，不会一直不更新', async () => {
  const storage = fakeStorage();
  storage.setItem('canvas-lite.data.todo', `${START + 40 * 24 * 60 * MINUTE}|[1]`);
  storage.setItem('canvas-lite.data.modules:101', `${START + 1}|[1]`);
  const store = createStore({ storage });
  const todo = source('todo', [[2]]);
  assert.deepEqual(store.use(todo, { renew: true }).data, [1], '先用着');
  await settle();
  assert.deepEqual(store.use(todo).data, [2]);
  const modules = source('modules:101', [[2]]);
  await store.prefetch(modules);
  assert.equal(modules.calls, 1, '预取也不会跳过');

  // 开着的时候往回调：刚失败过的也不用等到「将来」才能再试
  const courses = source('courses', [fail('server'), [3]]);
  mock.timers.setTime(START + 60 * MINUTE);
  store.use(courses);
  await settle();
  mock.timers.setTime(START);
  store.use(courses);
  await settle();
  assert.deepEqual(store.use(courses).data, [3]);
});

test('刷新失败：继续用旧数据，但带上失败原因和旧数据的时间', async () => {
  const store = createStore({ storage: fakeStorage() });
  const s = source('planner', [['旧'], fail('network'), ['新']]);
  store.use(s);
  await settle();
  mock.timers.tick(5 * MINUTE);
  assert.equal(await store.refresh([s]), false);
  const res = store.status('planner');
  assert.deepEqual([res.data, res.at, res.error.kind, res.loading], [['旧'], START, 'network', false]);
  // 失败后不会每次重画都去撞；重新进页面、切回前台时马上试
  store.use(s);
  assert.equal(s.calls, 2);
  store.use(s, { renew: true });
  await settle();
  assert.deepEqual([store.status('planner').data, store.status('planner').error], [['新'], null]);
});

test('从没拿到过又失败：没有数据、有原因；网络恢复后马上重试', async () => {
  const store = createStore({ storage: fakeStorage() });
  const s = source('todo', [fail('network'), ['好了']]);
  store.use(s);
  await settle();
  assert.deepEqual([store.use(s).data, store.use(s).error.kind, store.use(s).loading], [undefined, 'network', false]);
  assert.equal(s.calls, 1);
  assert.equal(store.use(s).loading, false);
  store.forgiveNetwork();
  assert.equal(store.use(s).loading, true);
  await settle();
  assert.deepEqual(store.peek('todo'), ['好了']);
  // 没有网络恢复的消息，就隔一分钟再试
  const other = source('planner', [fail('server')]);
  store.use(other);
  await settle();
  mock.timers.tick(MINUTE - 1);
  store.use(other);
  assert.equal(store.status('planner').refreshing, false);
  mock.timers.tick(1);
  assert.equal(store.use(other).refreshing, true);
});

test('没权限的：5 分钟内不重复去问，点刷新除外', async () => {
  const store = createStore({ storage: fakeStorage() });
  const s = source('groups:1', [fail('forbidden')]);
  store.use(s);
  await settle();
  mock.timers.tick(4 * MINUTE);
  store.use(s, { renew: true });
  await store.prefetch(s);
  assert.equal(s.calls, 1);
  await store.refresh([s]);
  assert.equal(s.calls, 2);
  store.forgiveNetwork();
  assert.equal(store.use(s).loading, false, '网络恢复和有没有权限没关系');
  mock.timers.tick(5 * MINUTE);
  assert.equal(store.use(s).loading, true);
  // 被删掉的内容也一样；预取过了 5 分钟会再试
  const gone = source('page:1', [fail('notfound')]);
  await store.prefetch(gone);
  store.use(gone, { renew: true });
  await settle();
  assert.equal(gone.calls, 1);
  mock.timers.tick(5 * MINUTE);
  await store.prefetch(gone);
  assert.equal(gone.calls, 2);
  store.put('page:1', { title: '又有了' });
  assert.equal(store.status('page:1').error, null);
});

test('令牌失效会单独通知；请求被取消不算失败', async () => {
  const errors = [];
  const changed = [];
  const store = createStore({ storage: fakeStorage(), onAuthError: (e) => errors.push(e.kind), onChange: (key) => changed.push(key) });
  store.use(source('a', [fail('auth')]));
  store.use(source('b', [fail('aborted')]));
  ['network', 'forbidden', 'server'].forEach((kind) => store.use(source(kind, [fail(kind)])));
  await settle();
  assert.deepEqual(errors, ['auth'], '别的失败不能把人踢出去');
  assert.deepEqual(changed, ['a', 'network', 'forbidden', 'server'], '被取消的不用重画');
  assert.equal(store.status('b').error, null);
  assert.equal(await store.refresh([source('c', [fail('aborted')])]), false, '被取消的不能说成更新好了');
});

test('别的标签页换了账号：内存里的都忘掉，失败过的也重新试', async () => {
  const storage = fakeStorage(80); // 每条 36 个字符，放得下两条
  const store = createStore({ storage });
  store.put('x', 1);
  const s = source('todo', [fail('forbidden'), ['新账号']]);
  store.use(s);
  await settle();
  // 那边清空了，又存进来两条
  storage.map.clear();
  storage.map.set('canvas-lite.data.b', `${START - 1}|"${'x'.repeat(20)}"`);
  storage.map.set('canvas-lite.data.a', `${START - 2}|"${'x'.repeat(20)}"`);
  store.reset();
  assert.equal(store.peek('x'), undefined);
  store.use(s);
  await settle();
  assert.deepEqual(store.peek('todo'), ['新账号']);
  assert.equal(store.peek('b'), 'x'.repeat(20));
  mock.timers.tick(MINUTE);
  store.put('c', 'x'.repeat(20));
  assert.deepEqual(Array.from(storage.map.keys()).sort(), ['canvas-lite.data.c', 'canvas-lite.data.todo'], '满了照样认得那边存的，从最旧的开始让位');
});

test('重新打开应用：以前存的按时间排，先删最旧的；别的网站数据不碰也不算', async () => {
  const storage = fakeStorage();
  storage.map.set('别的东西', 'z'.repeat(500));
  storage.map.set('canvas-lite.data.new', `${START - 1000}|"${'x'.repeat(20)}"`);
  storage.map.set('canvas-lite.data.old', `${START - 2000}|"${'x'.repeat(20)}"`);
  const store = createStore({ storage, limit: 72 }); // 正好放得下两条
  const fresh = source('new', [['不该来取']]);
  await store.prefetch(fresh);
  assert.equal(fresh.calls, 0, '上次存的还新，预取跳过');
  store.put('c', 'x'.repeat(20));
  assert.deepEqual(Array.from(storage.map.keys()).sort(), ['canvas-lite.data.c', 'canvas-lite.data.new', '别的东西']);
  mock.timers.tick(1000);
  store.put('c', 'y'.repeat(20));
  assert.deepEqual(Array.from(storage.map.keys()).sort(), ['canvas-lite.data.c', 'canvas-lite.data.new', '别的东西'], '更新同一份，不会把别的挤掉');
  store.clear();
  assert.deepEqual(Array.from(storage.map.keys()), ['别的东西']);
});

test('退出登录后，之前发出去的请求回来也不写回', async () => {
  const storage = fakeStorage();
  const changed = [];
  const store = createStore({ storage, onChange: (key) => changed.push(key) });
  let release;
  const slow = source('todo', [() => new Promise((resolve) => { release = () => resolve(['上一个账号']); })]);
  store.use(slow);
  store.put('profile', { id: 1 });
  await settle();
  store.clear();
  assert.equal(storage.map.size, 0);
  release();
  await settle();
  assert.equal(store.peek('todo'), undefined);
  assert.equal(storage.map.size, 0);
  assert.deepEqual(changed, ['profile']);
  // 清完以后同一份可以重新取
  store.use(source('todo', [['新账号']]));
  await settle();
  assert.deepEqual(store.peek('todo'), ['新账号']);
});

test('存满了从最旧的开始删；单份太大就只放内存', async () => {
  const storage = fakeStorage();
  const store = createStore({ storage, limit: 100 });
  for (const key of ['a', 'b', 'c']) {
    store.put(key, 'x'.repeat(20)); // 每条 13 + 1 + 22 = 36 个字符，100 个放得下两条
    mock.timers.tick(1000);
  }
  assert.deepEqual(Array.from(storage.map.keys()), ['canvas-lite.data.b', 'canvas-lite.data.c']);
  store.put('big', 'y'.repeat(500));
  assert.equal(storage.map.has('canvas-lite.data.big'), false);
  assert.equal(store.peek('big').length, 500);

  // 浏览器给的空间比预期小：也能自己腾出来，不会整份清空
  const small = fakeStorage(80);
  const tight = createStore({ storage: small });
  tight.put('a', 'x'.repeat(20));
  mock.timers.tick(1000);
  tight.put('b', 'x'.repeat(20));
  mock.timers.tick(1000);
  tight.put('c', 'x'.repeat(20));
  assert.deepEqual(Array.from(small.map.keys()), ['canvas-lite.data.b', 'canvas-lite.data.c']);
});

test('存满时先删别的，打开应用就要用的那几份留到最后', () => {
  const storage = fakeStorage();
  const store = createStore({ storage, limit: 100, keep: ['a', 'b'] }); // 每条 36 个字符，放得下两条
  const names = () => Array.from(storage.map.keys()).map((k) => k.slice('canvas-lite.data.'.length)).sort().join();
  const put = (key) => { store.put(key, 'x'.repeat(20)); mock.timers.tick(1000); };
  put('a'); // 最早存的
  put('x');
  put('y');
  assert.equal(names(), 'a,y', '后存的 y 挤掉的是 x，不是更早的 a');
  put('b');
  assert.equal(names(), 'a,b');
  put('z');
  assert.equal(names(), 'a,b', '只剩要留的那几份了：新来的只放内存');
  assert.equal(store.peek('z').length, 20);
  store.put('a', 'x'.repeat(60));
  assert.equal(names(), 'a', '要留的几份之间还是先删旧的');
  store.put('a', 'x'.repeat(20));
  put('w');
  store.put('b', 'x'.repeat(60));
  assert.equal(names(), 'b', '先删不用留的，还不够再删要留的');

  const small = fakeStorage(80); // 浏览器给的空间比预期小时也一样
  const tight = createStore({ storage: small, keep: ['a'] });
  tight.put('a', 'x'.repeat(20));
  mock.timers.tick(1000);
  tight.put('x', 'x'.repeat(20));
  mock.timers.tick(1000);
  tight.put('y', 'x'.repeat(20));
  assert.deepEqual(Array.from(small.map.keys()), ['canvas-lite.data.a', 'canvas-lite.data.y']);
});

test('localStorage 完全不能用时也能跑', async () => {
  const broken = new Proxy({}, { get() { throw new Error('禁止访问'); } });
  const store = createStore({ storage: broken });
  store.use(source('todo', [[1]]));
  await settle();
  assert.deepEqual(store.peek('todo'), [1]);
  const s = source('todo', [[2]]);
  await store.prefetch(s);
  assert.equal(s.calls, 0, '内存里有刚取的，预取跳过');
  store.clear();
  assert.equal(store.peek('todo'), undefined);
});

test('「只取了前一部分」的标记存盘后还在', async () => {
  const storage = fakeStorage();
  const list = [1, 2];
  Object.defineProperty(list, 'truncated', { value: true });
  createStore({ storage }).put('courses', list);
  assert.equal(createStore({ storage }).peek('courses').truncated, true);
  createStore({ storage }).put('courses', [1]);
  assert.equal(createStore({ storage }).peek('courses').truncated, undefined);
});

test('退出登录时还在排队的请求不会再发出去', async () => {
  const store = createStore({ storage: fakeStorage() });
  const releases = [];
  const many = Array.from({ length: 6 }, (_, i) => source(`k${i}`, [() => new Promise((resolve) => { releases.push(resolve); })]));
  const pending = store.refresh(many);
  await settle();
  store.clear();
  releases.forEach((release) => release(1));
  assert.equal(await pending, false);
  assert.equal(many.reduce((n, s) => n + s.calls, 0), 4);
});

test('排队时后来的先取：刚点开的页面不用等前一页剩下的', async () => {
  const store = createStore({ storage: fakeStorage() });
  const order = [];
  const make = (name) => source(name, [async () => { order.push(name); await settle(); return name; }]);
  ['旧1', '旧2', '旧3', '旧4', '旧5', '旧6'].forEach((name) => store.use(make(name)));
  await Promise.resolve();
  const now = make('刚点开');
  store.use(now);
  while (!store.peek('刚点开') || !store.peek('旧5')) await settle();
  assert.equal(order.indexOf('刚点开'), 4);
});

test('预取：10 分钟内拿过的不再取；最多同时 4 个请求', async () => {
  const store = createStore({ storage: fakeStorage() });
  const s = source('modules:1', [[1]]);
  await store.prefetch(s);
  mock.timers.tick(5 * MINUTE);
  await store.prefetch(s);
  assert.equal(s.calls, 1);
  mock.timers.tick(6 * MINUTE);
  await store.prefetch(s);
  assert.equal(s.calls, 2);

  let running = 0;
  let peak = 0;
  const many = Array.from({ length: 9 }, (_, i) => source(`k${i}`, [async () => {
    running += 1;
    peak = Math.max(peak, running);
    await settle();
    running -= 1;
    return i;
  }]));
  assert.equal(await store.refresh(many), true);
  assert.equal(peak, 4);
});
