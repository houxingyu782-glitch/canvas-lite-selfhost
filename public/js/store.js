/* Canvas Lite · 数据缓存
 * 打开页面先用上次的数据，过期了就在后台更新；更新失败继续用旧的，
 * 但会把「这是什么时候的数据、为什么没更新成」一起交给界面，不假装是最新的。
 *
 * 每份数据用一个 source 描述：{ key 名字, ttl 多久算旧（毫秒）, get 怎么取 }。
 * 每份单独存一条 localStorage，格式「时间|JSON」：更新一门课不用重写整个缓存，启动时也只解析用到的。
 * 不碰页面，可以在 Node 里测（test/store.test.mjs）；挂在 window.CanvasStore。
 */
(function (global) {
  'use strict';

  const PREFIX = 'canvas-lite.data.';
  const LIMIT = 1800000; // 总共最多存这么多字符；浏览器一般给 250 万以上
  const RETRY_AFTER = 60000; // 后台刷新失败后，隔这么久再试
  const DENIED_FOR = 5 * 60000; // 没权限、不存在：这么久之内不重复去问
  const DENIED = new Set(['forbidden', 'notfound']);
  const MAX_PARALLEL = 4; // Canvas 按同时进行的请求预扣额度，开太多会被限流

  /** keep：打开应用马上要用的那几份（key 列表），存满时不给别的让位。
   *  usable(key, data)：存在本机的这一份样子对不对，不对就当没有、重新取 */
  function createStore({ storage, limit = LIMIT, keep = [], usable = () => true, onChange = () => {}, onAuthError = () => {} }) {
    const memory = new Map(); // key → { at, data }，null 表示查过了、没有
    const failures = new Map(); // key → { at, error }，最近一次没取到的原因
    const inflight = new Map(); // key → Promise
    let saved = null; // 存盘的每一条：key → { at, size }，第一次要写的时候才统计
    let epoch = 0; // 退出登录、清缓存时加一；之前发出去的请求回来了也不收

    /** 过了多久。时间在将来，说明手机的时间后来往回调过，说不清有多久，当成很久 */
    const since = (at) => (at > Date.now() ? Infinity : Date.now() - at);

    /* ---------- 存盘 ---------- */

    /** 「时间|JSON」里的时间；写坏了就当成很久以前 */
    const timeIn = (raw) => Number.parseInt(raw, 10) || 0;

    function rawOf(key) {
      try {
        return storage.getItem(PREFIX + key) || '';
      } catch (e) {
        return '';
      }
    }

    function listSaved() {
      if (saved) return saved;
      saved = new Map();
      try {
        for (let i = 0; i < storage.length; i += 1) {
          const name = storage.key(i);
          if (!name.startsWith(PREFIX)) continue;
          const raw = storage.getItem(name);
          saved.set(name.slice(PREFIX.length), { at: timeIn(raw), size: raw.length });
        }
      } catch (e) { /* 读不了就当没有 */ }
      return saved;
    }

    function forget(key) {
      try { storage.removeItem(PREFIX + key); } catch (e) { /* 忽略 */ }
      listSaved().delete(key);
    }

    /** 存一条；放不下就从最旧的开始腾地方。存不进去也没关系，内存里还有 */
    function persist(key, at, text) {
      const index = listSaved();
      index.delete(key);
      const oldestFirst = Array.from(index).sort((a, b) => a[1].at - b[1].at).map(([name]) => name);
      const spare = oldestFirst.filter((name) => !keep.includes(name));
      if (keep.includes(key)) spare.push(...oldestFirst.filter((name) => keep.includes(name)));
      let total = text.length;
      index.forEach((item) => { total += item.size; });
      while (total > limit && spare.length) {
        const name = spare.shift();
        total -= index.get(name).size;
        forget(name);
      }
      if (total > limit) return void forget(key);
      for (;;) {
        try {
          storage.setItem(PREFIX + key, text);
          index.set(key, { at, size: text.length });
          return undefined;
        } catch (e) {
          if (!spare.length) return void forget(key);
          forget(spare.shift());
        }
      }
    }

    function read(key) {
      if (memory.has(key)) return memory.get(key);
      const raw = rawOf(key);
      const bar = raw.indexOf('|');
      let entry = null;
      if (bar > 0) {
        try {
          const data = JSON.parse(raw.slice(bar + 1));
          if (usable(key, data)) {
            if (raw[bar - 1] === '+') markTruncated(data);
            entry = { at: timeIn(raw), data };
          }
        } catch (e) { /* 损坏了就当没有 */ }
      }
      memory.set(key, entry);
      return entry;
    }

    // 「列表太长、只取了前一部分」这个标记挂在数组上，JSON 存不下来，用时间后面的加号记
    function markTruncated(list) {
      Object.defineProperty(list, 'truncated', { value: true, enumerable: false, configurable: true });
    }

    function write(key, data) {
      const at = Date.now();
      memory.set(key, { at, data });
      persist(key, at, `${at}${data && data.truncated && Array.isArray(data) ? '+' : ''}|${JSON.stringify(data)}`);
    }

    /* ---------- 取数据 ---------- */

    const waiting = [];
    let running = 0;

    /** 排队取，最多同时 MAX_PARALLEL 个。后来的先取：刚点开的页面比之前剩下的更要紧 */
    function queued(task) {
      const pump = () => {
        while (running < MAX_PARALLEL && waiting.length) {
          running += 1;
          waiting.pop()();
        }
      };
      return new Promise((resolve, reject) => {
        waiting.push(() => {
          Promise.resolve().then(task).then(resolve, reject).finally(() => {
            running -= 1;
            pump();
          });
        });
        pump();
      });
    }

    /** 去取一份，取到返回 true。同一份同时只发一个请求，预取、页面、刷新按钮共用 */
    function fetchInto(source) {
      const { key } = source;
      if (inflight.has(key)) return inflight.get(key);
      const started = epoch;
      const finish = (handle) => (value) => {
        if (started !== epoch) return false;
        inflight.delete(key);
        const ok = handle(value);
        if (ok !== undefined) onChange(key);
        return !!ok;
      };
      const promise = queued(() => (started === epoch ? source.get() : null)).then(
        finish((data) => {
          write(key, data);
          failures.delete(key);
          return true;
        }),
        finish((error) => {
          if (error.kind === 'aborted') return undefined; // 自己取消的，不算失败，也没有什么变化
          failures.set(key, { at: Date.now(), error });
          if (error.kind === 'auth') onAuthError(error);
          return false;
        }),
      );
      inflight.set(key, promise);
      return promise;
    }

    function status(key) {
      const entry = read(key);
      const failed = failures.get(key);
      return {
        data: entry ? entry.data : undefined,
        at: entry ? entry.at : 0,
        error: failed ? failed.error : null, // 有 data 又有 error：手上是旧数据，最近一次没更新成
        loading: !entry && inflight.has(key),
        refreshing: inflight.has(key),
      };
    }

    function isDue({ key, ttl }, renew) {
      const failed = failures.get(key);
      if (failed) {
        const wait = DENIED.has(failed.error.kind) ? DENIED_FOR : renew ? 0 : RETRY_AFTER;
        if (since(failed.at) < wait) return false;
      }
      const entry = read(key);
      return !entry || (renew && since(entry.at) > ttl);
    }

    /** 读一份数据，马上返回；没有就顺便去取，取回来会通知 onChange。
     *  renew：刚进入页面、刚切回前台时为真 —— 旧了的去更新，上次失败的再试一次 */
    function use(source, { renew = false } = {}) {
      if (isDue(source, renew)) fetchInto(source);
      return status(source.key);
    }

    /** 强制更新一批（刷新按钮、重试按钮）；全部成功返回 true */
    async function refresh(sources) {
      const results = await Promise.all(Array.from(sources, fetchInto));
      return results.every(Boolean);
    }

    /** 预取：手上的还算新，或者刚失败过，就跳过 */
    async function prefetch(source, freshFor = 10 * 60000) {
      const { key } = source;
      const failed = failures.get(key);
      if (failed && since(failed.at) < DENIED_FOR) return;
      const entry = memory.get(key);
      const at = entry ? entry.at : timeIn(rawOf(key));
      if (since(at) > freshFor) await fetchInto(source);
    }

    /** 只忘掉内存里的（别的标签页换了账号，存盘的已经由那边处理） */
    function reset() {
      epoch += 1;
      saved = null;
      memory.clear();
      failures.clear();
      inflight.clear();
    }

    return {
      use,
      status,
      refresh,
      prefetch,
      peek: (key) => status(key).data,
      put(key, data) {
        write(key, data);
        failures.delete(key);
        onChange(key);
      },
      /** 网络恢复了：因为断网失败的不用再等，下次用到马上重试 */
      forgiveNetwork() {
        failures.forEach(({ error }, key) => { if (error.kind === 'network') failures.delete(key); });
      },
      reset,
      /** 连存盘的一起删掉（退出登录、清除缓存） */
      clear() {
        reset();
        Array.from(listSaved().keys()).forEach(forget);
      },
    };
  }

  global.CanvasStore = { createStore };
})(typeof window !== 'undefined' ? window : globalThis);
