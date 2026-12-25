/* Canvas Lite v2 · 界面与交互
 * 纯原生 JS，无构建步骤。数据全部来自 Canvas 官方 REST API。
 *
 * 一个页面就是一个 view 函数：用 use(数据源) 读数据，返回 { title, html }。
 * 数据有缓存就马上画，没有就先画骨架；后台拿到新数据后，用到它的那一块会原位重画。
 * 所以 view 会被反复执行，里面只读数据、拼 HTML —— 不发请求、不碰 DOM、不改状态。
 *
 * 结构：
 *   - 「底层页面」（今天 / 课程 / 课程详情 / 公告 / 成绩 / 设置）画在 #app
 *   - 「详情」（作业 / 页面 / 公告 / 课程主页）画在右侧面板 #panel，
 *     底层页面保持不动，关闭面板就回到原来的滚动位置
 *   - 桌面：左侧栏 + 主区域 + 可停靠的详情面板；手机：底部导航 + 全屏详情
 */
(function () {
  'use strict';

  const API = window.CanvasAPI;
  const {
    parseDate, timeOf, addDays, dayDiff, dayKey, isoDay, fmtDate, fmtTime, fmtWeek, fmtDateTime, fmtRelative, fmtStamp, dayTitle, dueMeta, sameClock, greeting, DAY,
    present, submissionState, gradeLabel, assignmentStatus, isQuiz, splitCourseTitle, firstChars, courseCode, courseGrade, sortCourses, courseColorIndex, currentTerm, upcomingWork,
    buildAgenda, normalizeAnnouncement, newestFirst, formatScore, pointsText, fmtPct, formatFileMeta, tokenDaysLeft,
  } = window.CanvasLogic;
  const { computeCourseGrade } = window.CanvasGrades;
  const { sanitize, toText, internalTarget, safeUrl } = window.CanvasRichText;
  const { patch } = window.CanvasDom;

  const config = API.loadConfig();
  const VERSION = '2.7.1';

  const root = document.documentElement;
  const shell = document.getElementById('shell');
  const app = document.getElementById('app');
  const sidebar = document.getElementById('sidebar');
  const tabbar = document.getElementById('tabbar');
  const panel = document.getElementById('panel');
  const panelBody = document.getElementById('panel-body');
  const scrim = document.getElementById('panel-scrim');
  const sheet = document.getElementById('sheet');
  const palette = document.getElementById('palette');
  const toastEl = document.getElementById('toast');

  const media = (query) => (window.matchMedia ? window.matchMedia(query) : { matches: false });
  const dockQuery = media('(min-width: 1100px)');
  const smooth = () => (media('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

  const PREFS_KEY = 'canvas-lite.prefs.v2';
  const SEEN_KEY = 'canvas-lite.seen.v1';
  const SCROLL_KEY = 'canvas-lite.scroll';
  const MODULES_KEY = 'canvas-lite.modules';
  const UPDATED_KEY = 'canvas-lite.updated';

  const state = {
    entry: '', // 当前这条历史记录的编号，记滚动位置用
    renderedUrl: null,
    touched: false, // 打开以后有没有动过
    returnTo: null, // 登录后回到原来想看的那一页
    prefill: null,
    setupNotice: '',
    courseFilter: '',
    feedIds: null, // 上次取公告时用的是哪些课
    prefs: loadPrefs(),
    seen: loadSeen(),
  };

  /* ============================ 小工具 ============================ */

  const $ = (sel, scope) => (scope || document).querySelector(sel);
  const $$ = (sel, scope) => Array.from((scope || document).querySelectorAll(sel));

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }

  function loadPrefs() {
    try {
      return { hideDone: false, ...(JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') || {}) };
    } catch (e) {
      return { hideDone: false };
    }
  }

  function savePrefs(changes) {
    Object.assign(state.prefs, changes);
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(state.prefs)); } catch (e) { /* ignore */ }
  }

  function loadSeen() {
    try {
      return new Set((JSON.parse(localStorage.getItem(SEEN_KEY) || '[]') || []).map(String));
    } catch (e) {
      return new Set();
    }
  }

  function markSeen(ids) {
    state.seen = new Set([...loadSeen(), ...state.seen, ...ids.map(String)]); // 别的标签页里看过的也算
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(Array.from(state.seen).slice(-800))); } catch (e) { /* ignore */ }
  }

  function icon(name, cls) {
    return `<svg class="ico${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  }

  const ICONS = {
    today: '<rect x="3.5" y="5" width="17" height="16" rx="2.5"/><path d="M8 3v4M16 3v4M3.5 10h17"/><path d="M8.5 14.5h3v3h-3z"/>',
    book: '<path d="M2 4h5.5A3.5 3.5 0 0 1 11 7.5V21a3 3 0 0 0-3-3H2z"/><path d="M22 4h-5.5A3.5 3.5 0 0 0 13 7.5V21a3 3 0 0 1 3-3h6z"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.6-5.2"/>',
    tick: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/>',
    left: '<path d="m15 5-7 7 7 7"/>',
    right: '<path d="m9 5 7 7-7 7"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.1 5.4"/><path d="M20 4v7h-7"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 2"/>',
    megaphone: '<path d="M4 10v4l12 5V5L4 10Z"/><path d="M16 8.5a3.5 3.5 0 0 1 0 7"/><path d="M7 15v4"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/>',
    chart: '<path d="M5 20V10M12 20V4M19 20v-7"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5V13M12 16.6v.01"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/>',
    moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a7 7 0 1 0 10.5 10.5Z"/>',
    monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
    page: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
    download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 21h16"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    external: '<path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/>',
    swap: '<path d="M7 4 3 8l4 4"/><path d="M3 8h13a5 5 0 0 1 0 10h-2"/>',
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5.5 9.5V21h13V9.5"/>',
    pen: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/>',
    quiz: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.4M12 16.8v.01"/>',
    event: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5h4"/>',
    chat: '<path d="M4 5h16v11H9l-5 4V5Z"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
  };

  const COLORS = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#c026d3', '#0f766e', '#f472b6', '#a16207', '#65a30d'];

  function fullName(profile) {
    if (!profile) return '同学';
    return profile.short_name || profile.name || profile.display_name || '同学';
  }

  const badAvatars = new Set(); // 取不到的头像（断网、已经换掉），改用名字的首字母

  function avatarHtml(profile, size) {
    const px = size || 36;
    const url = profile && !/avatar-50\.png/.test(profile.avatar_url || '') ? safeUrl(profile.avatar_url, API.canvasOrigin()) : '';
    if (url && !badAvatars.has(url)) return `<img class="avatar-img" src="${esc(url)}" alt="" width="${px}" height="${px}" loading="lazy" referrerpolicy="no-referrer">`;
    const text = profile ? firstChars(fullName(profile).trim(), 1).toUpperCase() : '';
    return `<span class="avatar-fallback" style="width:${px}px;height:${px}px;font-size:${Math.round(px * 0.42)}px">${esc(text || 'C')}</span>`;
  }

  function canvasHref(path) {
    return safeUrl(path || '/', `${API.canvasOrigin()}/`, ['http:', 'https:']) || API.canvasOrigin();
  }

  /** Canvas 给的地址（附件、外部链接）：不是正常网址就返回空，不放进 href */
  function linkHref(url) {
    return safeUrl(url, `${API.canvasOrigin()}/`);
  }

  /** 站内能打开的目标 → 这里的路由 */
  function routeFor(target) {
    if (!target || !target.courseId) return '';
    const course = `#/course/${target.courseId}`;
    switch (target.kind) {
      case 'page': return target.slug ? `${course}/page/${encodeURIComponent(target.slug)}` : '';
      case 'assignment': return `${course}/a/${target.id}`;
      case 'announcement': return `${course}/ann/${target.id}`;
      case 'moduleItem': return moduleItemRoute(target.courseId, target.id);
      case 'course': return `${course}${target.tab ? `?tab=${target.tab}` : ''}${target.moduleId ? `&module=${target.moduleId}` : ''}`;
      default: return '';
    }
  }

  function toast(message, tone) {
    toastEl.textContent = message;
    toastEl.className = `toast show${tone ? ' toast-' + tone : ''}`;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { toastEl.className = 'toast'; }, 2600);
  }

  // 复制到剪贴板：优先用 Clipboard API，失败时退回旧的 execCommand（非 https 或没有权限时）
  async function copyText(text) {
    if (!text) return false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* 没权限就往后退 */ }
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const done = document.execCommand('copy');
      area.remove();
      return done;
    } catch (e) {
      return false;
    }
  }

  async function downloadCanvasFile(fileId, name, fallback) {
    toast('正在准备下载…');
    try {
      const file = await API.file(fileId);
      const url = linkHref(file && file.url);
      if (!url) {
        toast(file && file.locked_for_user ? '这个文件还没开放下载' : '这个文件没有下载地址', 'danger');
        return;
      }
      const label = file.display_name || file.filename || name || '文件';
      const a = document.createElement('a');
      a.href = url;
      a.download = label;
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast(`开始下载：${label}`, 'ok');
    } catch (err) {
      if (err.kind === 'aborted') return;
      if (err.kind === 'auth') return void sessionExpired();
      if (err.kind === 'network' || !fallback) return void toast(err.message, 'danger');
      toast('这里下载不了，正在用 Canvas 打开', 'danger');
      window.open(fallback, '_blank', 'noopener');
    }
  }

  /* ============================ 数据 ============================ */

  const MIN = 60000;
  const FEED_DAYS = 45;
  const EXPIRY_NOTICE = 3; // 令牌还剩这么几天时开始提醒

  /** 所有数据源：叫什么、多久算旧、怎么取。页面、预取、刷新按钮都用这一份 */
  const DATA = {
    profile: { key: 'profile', ttl: 10 * MIN, get: () => API.profile() },
    expiry: { key: 'expiry', ttl: 12 * 60 * MIN, get: () => API.tokenExpiry() },
    courses: { key: 'courses', ttl: 2 * MIN, get: () => API.courses() },
    planner: { key: 'planner', ttl: MIN, get: () => API.planner(isoDay(-14), isoDay(28)) },
    todo: { key: 'todo', ttl: MIN, get: () => API.todo() },
    feed: {
      key: 'feed',
      ttl: 2 * MIN,
      get() {
        const ids = courses().map((c) => c.id);
        state.feedIds = ids.join();
        return API.allAnnouncements(ids, { start: isoDay(-FEED_DAYS), end: isoDay(1) });
      },
    },
    assignments: (c) => ({ key: `assignments:${c}`, ttl: MIN, get: () => API.assignments(c) }),
    groups: (c) => ({ key: `groups:${c}`, ttl: 2 * MIN, get: () => API.assignmentGroups(c) }),
    modules: (c) => ({ key: `modules:${c}`, ttl: 2 * MIN, get: () => API.modules(c) }),
    announcements: (c) => ({ key: `announcements:${c}`, ttl: 2 * MIN, get: () => API.announcements(c) }),
    tabs: (c) => ({ key: `tabs:${c}`, ttl: 360 * MIN, get: () => API.tabs(c) }),
    assignment: (c, id) => ({ key: `assignment:${c}:${id}`, ttl: MIN / 2, get: () => API.assignment(c, id) }),
    page: (c, slug) => ({ key: `page:${c}:${slug}`, ttl: 5 * MIN, get: () => API.page(c, slug) }),
    front: (c) => ({ key: `front:${c}`, ttl: 5 * MIN, get: () => API.frontPage(c) }),
    topic: (c, id) => ({ key: `ann:${c}:${id}`, ttl: 5 * MIN, get: () => API.announcement(c, id) }),
  };

  const SINGLE = /^(profile|expiry|assignment:|page:|front:|ann:)/; // 这几种一份是一个对象，其余的都是列表

  const store = window.CanvasStore.createStore({
    storage: (() => { try { return window.localStorage; } catch (e) { return null; } })(),
    keep: [DATA.profile, DATA.courses, DATA.planner, DATA.todo, DATA.feed].map((source) => source.key),
    usable: (key, data) => !!data && typeof data === 'object' && Array.isArray(data) !== SINGLE.test(key),
    onChange: dataChanged,
    onAuthError: sessionExpired,
  });

  // 正在画某一块的时候，读过的数据都记在这里：以后哪一份变了，就重画用到它的那一块
  let reading = null;

  /** 看一份数据：有就用，没有也不去取 */
  function peek(source) {
    if (reading) reading.add(source.key);
    return store.peek(source.key);
  }

  const peekList = (source) => peek(source) || [];

  let courseMemo = { raw: undefined, list: [], colors: new Map() };
  function courseInfo() {
    const raw = peek(DATA.courses);
    if (raw !== courseMemo.raw) {
      const list = sortCourses(raw);
      courseMemo = { raw, list, colors: courseColorIndex(list, COLORS.length) };
    }
    return courseMemo;
  }

  const courses = () => courseInfo().list;

  function findCourse(id) {
    return courses().find((c) => String(c.id) === String(id)) || null;
  }

  function colorOf(courseId) {
    const index = courseInfo().colors.get(String(courseId));
    return index === undefined ? 'var(--faint)' : COLORS[index];
  }

  /** 已经在手上的作业：先看作业列表，没有再看成绩分组里带的 */
  function cachedAssignment(courseId, id) {
    const same = (a) => !!a && String(a.id) === String(id);
    return peekList(DATA.assignments(courseId)).find(same)
      || peekList(DATA.groups(courseId)).flatMap((g) => present(g.assignments)).find(same) || null;
  }

  let dataVersion = 0;
  let agendaMemo = { stamp: '', list: null, read: null };
  /** 「今天」的时间线；Planner 和 To-do 都还没拿到过就返回 null */
  function agendaNow() {
    const planner = peek(DATA.planner);
    const todo = peek(DATA.todo);
    if (!planner && !todo) return null;
    const stamp = `${dataVersion}:${Math.floor(Date.now() / 30000)}`;
    if (agendaMemo.stamp !== stamp) {
      const outer = reading;
      reading = new Set(); // 排时间线时还查了各门课的作业，也要记下来：直接用上次排好的那一份时，等于也读了它们
      const { time_zone: zone } = peek(DATA.profile) || {};
      agendaMemo = { stamp, list: buildAgenda(planner, todo, { lookup: cachedAssignment, zone }), read: reading };
      reading = outer;
    }
    if (reading) agendaMemo.read.forEach((key) => reading.add(key));
    return agendaMemo.list;
  }

  let feedMemo = { raw: undefined, list: [] };
  function feedItems() {
    const raw = peek(DATA.feed);
    if (raw !== feedMemo.raw) feedMemo = { raw, list: newestFirst((raw || []).map((a) => normalizeAnnouncement(a))) };
    return feedMemo.list;
  }

  const excerpts = new WeakMap();
  function excerpt(a) {
    if (!excerpts.has(a.raw)) excerpts.set(a.raw, toText(a.message, 120));
    return excerpts.get(a.raw);
  }

  function isUnread(item) {
    if (state.seen.has(String(item.id))) return false;
    if (item.readState) return item.readState === 'unread';
    const d = parseDate(item.postedAt);
    return !!d && Date.now() - d.getTime() < 7 * DAY;
  }

  function badges() {
    const urgent = (agendaNow() || []).filter((i) => i.actionable && !i.done && (i.overdue || (!i.closed && i.day && dayDiff(i.day) === 0)));
    return { home: urgent.length, feed: feedItems().filter(isUnread).length };
  }

  /* ---------- 数据变了 → 重画用到它的地方 ---------- */

  const dirty = new Set();
  let repaintTimer = 0;

  function dataChanged(key) {
    dataVersion += 1;
    dirty.add(key);
    // 课程列表变了（开学新加的课），公告要按新名单重取
    if ((key === 'courses' || key === 'feed') && state.feedIds !== null && state.feedIds !== courses().map((c) => c.id).join()) store.refresh([DATA.feed]);
    // 几份数据常常前后脚回来，攒一下一起画
    if (!repaintTimer) repaintTimer = setTimeout(repaintDirty, 16);
  }

  function repaintDirty() {
    repaintTimer = 0;
    const keys = Array.from(dirty);
    dirty.clear();
    if (!API.isConfigured()) return;
    const uses = (area) => keys.some((key) => area.watching.has(key));
    if (uses(base)) paintBase();
    else updateChrome();
    if (detail.open && uses(detail)) paintDetail();
    if (!palette.hidden) runSearch();
    if (keys.includes('courses')) prefetchSoon();
  }

  /** 切回前台、网络恢复、停留久了：旧了的数据更新一遍，「几分钟前」这类字样也跟着走 */
  function renewVisible() {
    if (document.hidden || !API.isConfigured() || base.view === setupView) return;
    paintBase({ renew: true });
    if (detail.open) paintDetail({ renew: true });
    prefetchSoon();
  }

  /** 刷新按钮、重试按钮：只更新这一块用到的数据 */
  async function refreshArea(area, { failedOnly = false } = {}) {
    const all = Array.from(area.sources.values());
    const failed = all.filter((source) => store.status(source.key).error);
    const sources = failedOnly && failed.length ? failed : all;
    if (!sources.length) return;
    const pending = store.refresh(sources);
    if (area === base) paintBase();
    else paintDetail();
    await pending;
    if (!API.isConfigured()) return;
    // 学校关掉的功能（比如 Planner）每次都会失败，点「刷新」时不用每次都报
    const error = sources.map((source) => store.status(source.key).error).find((err) => err && (failedOnly || !DENIED.has(err.kind)));
    toast(error ? error.message : '已更新', error ? 'danger' : 'ok');
  }

  /* ---------- 预取 ---------- */

  let prefetchTimer = 0;
  let prefetching = false;

  function prefetchSoon() {
    clearTimeout(prefetchTimer);
    prefetchTimer = setTimeout(prefetch, 1000);
  }

  function prefetchList() {
    const { saveData, effectiveType = '' } = navigator.connection || {};
    const list = courses();
    if (saveData || !list.length) return [];
    const out = [DATA.planner, DATA.todo, DATA.feed].map((source) => [source, 5 * MIN]); // 角标要用，看着哪一页都保持更新
    out.push([DATA.expiry, DATA.expiry.ttl]);
    const here = base.courseId;
    if (here) [DATA.assignments, DATA.announcements, DATA.modules, DATA.groups].forEach((source) => out.push([source(here)]));
    list.slice(0, /[23]g/.test(effectiveType) ? 2 : list.length).forEach((c, i) => {
      out.push([DATA.assignments(c.id)]);
      if (i < 4) out.push([DATA.groups(c.id)]);
      if (i < 3) out.push([DATA.modules(c.id)]);
    });
    return out;
  }

  /** 一次只预取一个：不和正在看的页面抢连接，也不把 Canvas 的额度用光 */
  async function prefetch() {
    if (prefetching) return;
    prefetching = true;
    const { token } = config;
    const tried = new Set();
    try {
      for (;;) {
        // 每次重新排：中途换了页面，就先取新页面要用的
        const next = prefetchList().find(([source]) => !tried.has(source.key));
        // 正在换令牌的话也停下：旧令牌可能已经在 Canvas 里删了，再用它去取会被当成「失效」
        if (!next || document.hidden || navigator.onLine === false || config.token !== token || base.view === setupView || API.isRateLow()) break;
        tried.add(next[0].key);
        await store.prefetch(...next);
      }
    } finally {
      prefetching = false;
    }
  }

  /* ---------- 登录状态 ---------- */

  function sessionExpired() {
    if (!API.isConfigured()) return;
    API.setConfig({ token: '' });
    API.cancelAll();
    state.setupNotice = '令牌已失效，可能是过期了，或者在 Canvas 里被删掉了。重新生成一个粘贴进来就行。';
    render();
  }

  function logout() {
    API.clearConfig();
    API.cancelAll();
    store.clear();
    state.feedIds = null;
    state.returnTo = null;
    toast('已退出登录');
    go('#/setup', { replace: true, reset: true });
  }

  /* ============================ 路由 ============================ */

  function parseHash(hash) {
    const raw = String(hash || '').replace(/^#/, '') || '/home';
    const cut = raw.indexOf('?');
    const path = cut < 0 ? raw : raw.slice(0, cut);
    return { path: path || '/home', query: new URLSearchParams(cut < 0 ? '' : raw.slice(cut + 1)), hash: '#' + raw };
  }

  const COURSE_TABS = [['overview', '概览'], ['assignments', '作业'], ['announcements', '公告'], ['modules', '模块'], ['grades', '成绩']];
  const COURSE_TAB_KEYS = COURSE_TABS.map(([k]) => k);

  function courseTab(query) {
    const tab = query.get('tab');
    return COURSE_TAB_KEYS.includes(tab) ? tab : 'overview';
  }

  const tabHref = (courseId, tab) => `#/course/${esc(courseId)}${tab === 'overview' ? '' : `?tab=${tab}`}`;

  const BASE_ROUTES = [
    { re: /^\/setup\/?$/, view: setupView, nav: null },
    { re: /^\/home\/?$/, view: todayView, nav: 'home' },
    { re: /^\/courses\/?$/, view: coursesView, nav: 'courses' },
    { re: /^\/course\/(\d+)\/?$/, view: courseView, nav: 'courses' },
    { re: /^\/feed\/?$/, view: feedView, nav: 'feed' },
    { re: /^\/grades\/?$/, view: gradesView, nav: 'grades' },
    { re: /^\/me\/?$/, view: meView, nav: 'me' },
  ];

  const DETAIL_ROUTES = [
    { re: /^\/course\/(\d+)\/a\/(\d+)\/?$/, view: assignmentDetail, kind: 'a' },
    { re: /^\/course\/(\d+)\/page\/([^/]+)\/?$/, view: pageDetail, kind: 'page' },
    { re: /^\/course\/(\d+)\/ann\/(\d+)\/?$/, view: announcementDetail, kind: 'ann' },
    { re: /^\/course\/(\d+)\/front\/?$/, view: frontDetail, kind: 'front' },
  ];

  const LEGACY = [
    [/^\/todo\/?$/, () => '#/home'],
    [/^\/courses\/?$/, (q) => (q.get('tab') === 'grades' ? '#/grades' : null)],
  ];

  function matchRoute(list, path) {
    for (const item of list) {
      const m = path.match(item.re);
      if (m) return { ...item, params: m.slice(1) };
    }
    return null;
  }

  function isDetailHash(hash) {
    return !!(hash && matchRoute(DETAIL_ROUTES, parseHash(hash).path));
  }

  /** 冷启动直接打开详情时，底下垫一个合理的页面 */
  function baseForDetail(matched, query) {
    const from = query.get('from');
    if (from === 'today') return '#/home';
    if (from === 'feed') return '#/feed';
    const fallback = { a: 'assignments', page: 'modules', ann: 'announcements', front: 'overview' }[matched.kind];
    return `#/course/${matched.params[0]}${from === 'overview' || fallback === 'overview' ? '' : `?tab=${COURSE_TAB_KEYS.includes(from) ? from : fallback}`}`;
  }

  /* ---------- 历史记录与滚动位置 ---------- */

  // 滚动位置自己管：后退时页面是重新画的，浏览器记的位置对不上
  try { history.scrollRestoration = 'manual'; } catch (e) { /* 老浏览器忽略 */ }

  const scrollMemo = new Map();
  try { JSON.parse(sessionStorage.getItem(SCROLL_KEY) || '[]').forEach(([id, y]) => scrollMemo.set(id, y)); } catch (e) { /* 忽略 */ }

  let entrySeq = 0;
  function newEntryId() {
    entrySeq += 1;
    return `${Date.now().toString(36)}-${entrySeq}`;
  }

  // 后退回来要恢复到的位置（页面、详情面板各一个）。数据没到齐、页面还不够长时先记着，画出来了再滚过去
  const want = { page: 0, panel: 0 };

  function rememberScroll() {
    if (state.entry) scrollMemo.set(state.entry, { page: Math.round(window.scrollY), panel: Math.round(panelBody.scrollTop) });
  }

  /** 换到另一条历史记录后调用：认领它的编号，没有就发一个 */
  function adoptEntry() {
    const current = history.state || {};
    if (!current.canvasLiteId) history.replaceState({ ...current, canvasLiteId: newEntryId() }, '');
    state.entry = history.state.canvasLiteId;
  }

  function applyScroll() {
    if (want.page) {
      window.scrollTo(0, want.page);
      if (Math.abs(window.scrollY - want.page) < 4) want.page = 0;
    }
    if (want.panel) {
      panelBody.scrollTop = want.panel;
      if (Math.abs(panelBody.scrollTop - want.panel) < 4) want.panel = 0;
    }
  }

  /** 详情面板底下现在垫着的页面；登录页不算 */
  const currentBase = () => (base.hash && base.view !== setupView ? base.hash : null);

  function go(hash, { replace = false, reset = false } = {}) {
    if (hash === location.hash) {
      closeOverlays();
      if (detail.open) return void paintDetail({ renew: true });
      window.scrollTo({ top: 0, behavior: smooth() });
      return void paintBase({ renew: true });
    }
    rememberScroll();
    const here = history.state || {};
    const entry = {
      canvasLiteId: newEntryId(),
      canvasLiteFrom: reset ? null : replace ? here.canvasLiteFrom : location.hash || '#/home',
      canvasLiteBase: isDetailHash(hash) ? currentBase() : null,
    };
    if (replace) history.replaceState(entry, '', hash);
    else history.pushState(entry, '', hash);
    state.entry = entry.canvasLiteId;
    render();
  }

  /** scroll：前进后退时传进来，这一页上次滚到哪里 */
  function render(scroll) {
    takePrefill();
    const route = parseHash(location.hash);
    state.renderedUrl = location.href;
    closeOverlays();

    const setup = route.path === '/setup';
    const renew = setup && route.query.has('renew'); // 登录着的时候来换令牌
    if (!API.isConfigured() && (!setup || renew)) {
      if (!setup && !state.returnTo) state.returnTo = route.hash;
      return void go('#/setup', { replace: true, reset: true });
    }
    if (API.isConfigured() && setup && !renew) return void go('#/home', { replace: true, reset: true });
    for (const [re, to] of LEGACY) {
      const target = re.test(route.path) && to(route.query);
      if (target) return void go(target, { replace: true });
    }

    const matched = matchRoute(DETAIL_ROUTES, route.path);
    if (matched) {
      const under = (history.state && history.state.canvasLiteBase) || currentBase() || baseForDetail(matched, route.query);
      if (under !== base.hash) renderBase(under, scroll);
      openDetail(matched, route, scroll ? scroll.panel : 0);
      return;
    }

    closeDetail();
    if (route.hash !== base.hash) return void renderBase(route.hash, scroll);
    updateChrome();
    updateTitle();
  }

  window.addEventListener('popstate', () => {
    rememberScroll();
    adoptEntry();
    render(scrollMemo.get(state.entry));
  });
  window.addEventListener('hashchange', () => {
    if (state.renderedUrl !== location.href) render();
  });
  window.addEventListener('pagehide', () => {
    rememberScroll();
    try {
      sessionStorage.setItem(SCROLL_KEY, JSON.stringify(Array.from(scrollMemo).slice(-50)));
      sessionStorage.setItem(MODULES_KEY, JSON.stringify(Array.from(openModules).slice(-200)));
    } catch (e) { /* 忽略 */ }
  });
  // 数据没到齐时会等着恢复滚动位置；用户已经自己动了就别再拉回去。
  // touchstart 还有一个用处：iPhone 的 Safari 要有人听它，按住时的 :active 样式才会生效
  ['wheel', 'touchstart', 'touchmove', 'keydown', 'pointerdown'].forEach((type) => window.addEventListener(type, () => {
    state.touched = true;
    want.page = 0;
    want.panel = 0;
  }, { passive: true }));

  /* ============================ 画页面 ============================ */

  /** 两块各自更新的区域。sources = 这次用到、可以刷新的数据；watching = 变了就要重画的 */
  const createArea = () => ({ view: null, params: [], query: new URLSearchParams(), hash: null, title: '', sources: new Map(), watching: new Set() });
  const base = { ...createArea(), nav: null, courseId: null, scrollToId: '' };
  const detail = { ...createArea(), open: false, focusHeading: false };

  function draw(area, renew) {
    const sources = new Map();
    /** 读一份数据；没有或者旧了会自动去取 */
    const use = (source) => {
      sources.set(source.key, source);
      reading.add(source.key);
      return store.use(source, { renew });
    };
    const watching = new Set();
    reading = watching;
    let out;
    try {
      out = area.view({ params: area.params, query: area.query, use });
    } catch (err) {
      console.error(err);
      const box = errorBox({ message: '这一页没能显示出来', kind: 'broken' });
      out = { title: '出错了', html: area === base ? page(box) : box };
    }
    Object.assign(area, { sources, watching, title: out.title || '' });
    reading = null;
    return out;
  }

  function showBusy(area, el) {
    const busy = Array.from(area.sources.keys()).some((key) => store.status(key).refreshing);
    $$('[data-action="refresh"]', el).forEach((btn) => btn.classList.toggle('is-busy', busy));
  }

  function updateTitle() {
    const title = detail.open ? detail.title : base.title;
    document.title = title ? `${title} · Canvas Lite` : 'Canvas Lite';
  }

  /** renew：旧了的数据顺便更新；reset：换了页面，整个重写而不是原位更新 */
  function paintBase({ renew = false, reset = false } = {}) {
    if (base.view === setupView && !reset) return; // 登录表单填到一半不能动
    const out = draw(base, renew);
    if (base.view !== setupView) [DATA.courses, DATA.profile].forEach((source) => store.use(source, { renew })); // 每一页都有的侧栏、角标、头像要用
    if (reset) app.innerHTML = out.html;
    else patch(app, out.html);
    showBusy(base, app);
    updateChrome();
    updateTitle();
    if (detail.open) highlightActiveRow();
    applyScroll();
    const focus = base.scrollToId && document.getElementById(base.scrollToId);
    if (focus) {
      base.scrollToId = '';
      const box = focus.closest('details');
      box.open = true; // 原位更新不动折叠状态，点名要看的模块得自己打开
      setTimeout(() => focus.scrollIntoView({ block: focus === box ? 'start' : 'center', behavior: smooth() }), 60);
    }
  }

  /** 横着滚的筛选条、栏目条：选中的那个要露在外面 */
  function revealActive() {
    $$('.chip-scroll, .tabs', app).forEach((row) => {
      const on = $('.on', row);
      if (on && on.offsetLeft + on.offsetWidth > row.offsetLeft + row.clientWidth) row.scrollLeft = on.offsetLeft - row.offsetLeft - 48;
    });
  }

  function renderBase(hash, scroll) {
    const route = parseHash(hash);
    const matched = matchRoute(BASE_ROUTES, route.path) || { view: notFoundView, nav: null, params: [] };
    // 同一页里换栏目、换筛选：原位更新，页头不闪，焦点也还在刚点的按钮上
    const same = base.view === matched.view && String(base.params) === String(matched.params);
    const stay = same && !scroll && base.query.get('tab') === route.query.get('tab');
    Object.assign(base, {
      hash: route.hash,
      view: matched.view,
      params: matched.params,
      query: route.query,
      nav: matched.nav,
      courseId: matched.view === courseView ? matched.params[0] : null,
      scrollToId: route.query.get('item') ? 'module-target' : route.query.get('module') ? `module-${route.query.get('module')}` : '',
    });
    state.courseFilter = '';
    want.page = 0;
    root.classList.toggle('no-chrome', matched.view === setupView);
    paintBase({ renew: true, reset: !same });
    if (!same) revealActive();
    if (!stay) window.scrollTo(0, 0);
    want.page = scroll ? scroll.page : 0;
    applyScroll();
    if (matched.view === setupView) {
      syncTokenLink();
      $($('#f-base').value ? '#f-token' : '#f-base').focus({ preventScroll: true });
      return void prefillAddress();
    }
    // 刚才点的东西随旧页面一起没了：焦点放到新页面上，键盘和读屏才接得上。刚打开时不用，第一下 Tab 该落在「跳到主要内容」上
    if (state.touched && document.activeElement === document.body) app.focus({ preventScroll: true });
    prefetchSoon();
  }

  function notFoundView() {
    return { title: '页面不存在', html: page(emptyState('alert', '页面不存在', '', '<a class="btn" href="#/home">回到今天</a>')) };
  }

  /* ============================ 外框：侧栏 / 底栏 ============================ */

  const NAV = [
    ['home', '今天', 'today', '#/home'],
    ['courses', '课程', 'book', '#/courses'],
    ['feed', '公告', 'megaphone', '#/feed'],
    ['grades', '成绩', 'chart', '#/grades'],
  ];

  /** 侧栏里的课程。切课时停在同一个栏目 */
  function courseLinks() {
    const tab = base.courseId ? courseTab(base.query) : 'overview';
    return courses().map((c) => `
      <a href="${tabHref(c.id, tab)}" data-course="${esc(c.id)}" ${String(c.id) === base.courseId ? 'aria-current="true"' : ''} title="${esc(c.name)}">
        <span class="dot" style="--c:${colorOf(c.id)}"></span>
        <span class="sb-course-text"><b>${esc(courseCode(c))}</b><small>${esc(splitCourseTitle(c).name)}</small></span>
      </a>`).join('');
  }

  function updateChrome() {
    const visible = API.isConfigured() && !root.classList.contains('no-chrome');
    sidebar.hidden = !visible;
    tabbar.hidden = !visible;
    document.body.classList.toggle('has-chrome', visible);
    if (!visible) return;

    // 某一份数据有问题时，角标和课程不列就是了，导航不能跟着不见
    let links = '';
    let count = {};
    try {
      links = courseLinks();
      count = badges();
    } catch (err) { console.error(err); }
    const active = base.nav;
    const badge = (key) => (count[key] ? `<span class="badge" aria-label="${count[key]} 项">${count[key] > 99 ? '99+' : count[key]}</span>` : '');

    patch(tabbar, NAV.map(([key, label, ic, href]) => `
      <a href="${href}" data-nav="${key}" class="${active === key ? 'active' : ''}" ${active === key ? 'aria-current="page"' : ''}>
        <span class="tab-ico">${icon(ic)}${badge(key)}</span><span>${label}</span>
      </a>`).join(''));

    const profile = peek(DATA.profile);
    const themeIcon = { auto: 'monitor', light: 'sun', dark: 'moon' }[config.theme || 'auto'];

    patch(sidebar, `
      <div class="sb-top">
        <a class="sb-brand" href="#/home">${logoSvg()}<span>Canvas Lite</span></a>
        <button class="sb-search" data-action="search" type="button">${icon('search')}<span>搜索</span><kbd>${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} K</kbd></button>
      </div>
      <nav class="sb-nav" aria-label="主导航">
        ${NAV.map(([key, label, ic, href]) => {
          const on = active === key && !(key === 'courses' && base.courseId);
          return `<a href="${href}" data-nav="${key}" class="${on ? 'active' : ''}" ${on ? 'aria-current="page"' : ''}>${icon(ic)}<span>${label}</span>${badge(key)}</a>`;
        }).join('')}
      </nav>
      ${links ? `<div class="sb-label">我的课程</div>
      <nav class="sb-courses" id="course-links" aria-label="切换课程">${links}</nav>` : '<div class="sb-courses"></div>'}
      <div class="sb-foot">
        <a class="sb-user ${active === 'me' ? 'active' : ''}" href="#/me">
          ${avatarHtml(profile, 30)}<span>${esc(profile ? fullName(profile) : '我的')}</span>
          ${icon('settings', 'sb-user-ico')}
        </a>
        <button class="icon-btn" data-action="cycle-theme" type="button" aria-label="切换外观" title="切换外观">${icon(themeIcon)}</button>
      </div>`);
  }

  function logoSvg() {
    return `<span class="logo" aria-hidden="true"><svg viewBox="0 0 512 512" fill="none"><path d="M334.85 171.15A120 120 0 1 0 334.85 340.85" stroke="#fff" stroke-width="60" stroke-linecap="round"/><circle cx="366" cy="256" r="30" fill="#fff"/></svg></span>`;
  }

  /** 页面顶部：大标题 + 操作按钮（手机上还有搜索和头像） */
  function pageHeader(title, { sub = '', actions = '' } = {}) {
    return `<header class="page-header">
      <div class="ph-text">
        <h1>${esc(title)}</h1>
        ${sub ? `<div class="ph-sub">${sub}</div>` : ''}
      </div>
      <div class="ph-actions">
        ${actions}
        <button class="icon-btn only-mobile" data-action="search" type="button" aria-label="搜索">${icon('search')}</button>
        <button class="icon-btn" data-action="refresh" type="button" aria-label="刷新数据" title="刷新">${icon('refresh')}</button>
        <a class="avatar-btn only-mobile" href="#/me" aria-label="我的与设置">${avatarHtml(peek(DATA.profile), 32)}</a>
      </div>
    </header>`;
  }

  /* ============================ 通用片段 ============================ */

  function page(html, cls = '') {
    return `<div class="page ${cls}">${html}</div>`;
  }

  function chip(tone, label) {
    return label ? `<span class="chip chip-${tone}">${esc(label)}</span>` : '';
  }

  function emptyState(iconName, title, hint = '', extra = '') {
    return `<div class="empty">
      <div class="empty-icon">${icon(iconName)}</div>
      <p class="empty-title">${esc(title)}</p>
      ${hint ? `<p class="empty-hint">${esc(hint)}</p>` : ''}
      ${extra}
    </div>`;
  }

  function errorHint(err) {
    if (err.kind === 'rate') return 'Canvas 对每个账号每 10 分钟有请求上限，等几分钟再刷新即可。';
    if (err.kind === 'network' && navigator.onLine === false) return '现在没有网络，连上以后会自动重试。';
    if (err.kind === 'broken') return '重试没用的话，清掉存在本机的数据重新取一遍。';
    return '';
  }

  function errorBox(err) {
    const hint = errorHint(err || {});
    return `<div class="error-box" role="alert">
      <div class="error-icon">${icon('alert')}</div>
      <p class="error-title">${esc((err && err.message) || '出了点问题')}</p>
      ${hint ? `<p class="error-hint">${esc(hint)}</p>` : ''}
      <button class="btn" data-action="retry" type="button">${icon('refresh')} 重试</button>
      ${err && err.kind === 'broken' ? '<button class="btn" data-action="clear-cache" type="button">清除本地缓存</button>' : ''}
    </div>`;
  }

  const canvasBtn = (path, label) => `<a class="btn" href="${esc(canvasHref(path))}" target="_blank" rel="noopener">${label} ${icon('external')}</a>`;

  /** 一门进行中的课都没有：放假、结课，或者刚开学还没发布。旧课程 Canvas 网页里还列着 */
  function noCourses(iconName) {
    return emptyState(iconName, '现在没有进行中的课程', '放假、结课以后这里会空着；如果刚开学，可能课程还没发布。以前的课和成绩可以到 Canvas 里看。', canvasBtn('/courses', '在 Canvas 中看全部课程'));
  }

  function skeleton(kind) {
    if (kind === 'panel') {
      return `<div class="sk sk-line" style="width:30%"></div><div class="sk sk-title"></div>
        <div class="sk sk-line" style="width:55%"></div><div class="sk sk-block"></div>`;
    }
    if (kind === 'lines') return `<div class="sk-list" aria-busy="true">${'<div class="sk sk-line"></div>'.repeat(3)}</div>`;
    return `<div class="sk-list" aria-busy="true">${'<div class="sk sk-row"></div>'.repeat(4)}</div>`;
  }

  /* ---------- 数据的几种状态 ---------- */

  const DENIED = new Set(['forbidden', 'notfound']);
  const isLoading = (res) => res.data === undefined && (res.loading || !res.error);
  const isDenied = (res) => res.data === undefined && !!res.error && DENIED.has(res.error.kind);

  /** 有数据就画，没有就画骨架或者错误 */
  function show(res, render, kind = 'list') {
    if (res.data !== undefined) return render(res.data);
    return isLoading(res) ? skeleton(kind) : errorBox(res.error);
  }

  function warnNote(key, text, action = '<button class="link-btn" data-action="retry" type="button">重试</button>') {
    return `<div class="note note-warn" data-key="${key}" role="status">${icon('alert')}<span>${esc(text)} ${action}</span></div>`;
  }

  /** 令牌快到期了提前说，免得哪天一打开突然要重新登录。学生的令牌只有 30 天，提醒太早会一直挂着 */
  function expiryNote(info) {
    const days = tokenDaysLeft(info);
    if (days === null || days > EXPIRY_NOTICE) return '';
    return warnNote('expiry', `登录用的令牌${days ? ` ${days} 天后` : '今天'}到期。`, '<a class="link-btn" href="#/setup?renew">换新令牌</a>');
  }

  /** 手上是旧数据、这次又没更新成：说清楚是什么时候的，不假装是最新的 */
  function staleNote(...results) {
    const old = results.filter((res) => res.data !== undefined && res.error);
    if (!old.length) return '';
    const why = navigator.onLine === false ? '当前离线'
      : { network: '连不上 Canvas', rate: '请求太频繁，被 Canvas 限流了', server: 'Canvas 服务器出错了' }[old[0].error.kind] || '没能刷新';
    return warnNote('stale', `${why}，显示的是 ${fmtStamp(Math.min(...old.map((res) => res.at)))} 的数据。`);
  }

  function footStamp(...results) {
    const times = results.filter((res) => res.data !== undefined).map((res) => res.at);
    return times.length ? `<p class="page-foot">数据来自 Canvas · ${esc(fmtStamp(Math.min(...times)))} 更新</p>` : '';
  }

  function courseTag(courseId) {
    const course = findCourse(courseId);
    const code = course ? courseCode(course) : '';
    return code ? `<span class="ctag" style="--c:${colorOf(courseId)}">${esc(code)}</span>` : '';
  }

  /** 附件链接的属性。地址要登录 Canvas 才打得开的，改成点的时候再去取一个能直接下载的 */
  function fileAttrs(url) {
    const href = linkHref(url);
    if (!href) return '';
    const target = API.needsLogin(href) ? internalTarget(href, API.canvasOrigin()) : null;
    const how = target && target.kind === 'file' ? `data-internal="1" data-kind="file" data-id="${target.id}"` : 'target="_blank" rel="noopener"';
    return `href="${esc(href)}" ${how}`;
  }

  /** 附件列表：作业的附件、自己交的文件、公告的附件 */
  function fileList(files) {
    const rows = (files || []).filter(Boolean).map((f) => {
      const attrs = fileAttrs(f.url);
      const name = f.display_name || f.filename || '附件';
      const inner = `<span class="row-ico">${icon('file')}</span>
        <span class="row-main"><span class="row-title">${esc(name)}</span><span class="row-meta"><span>${esc(formatFileMeta(f))}</span></span></span>`;
      return attrs ? `<a class="row" ${attrs}>${inner}${icon('download', 'row-arrow')}</a>` : `<div class="row">${inner}</div>`;
    });
    return rows.length ? `<div class="card list attach-list">${rows.join('')}</div>` : '';
  }

  // 清理过的正文按内容编号：没变就不重新清理，原位更新时整块跳过，图片和视频不会被打断
  const richMemo = new Map();
  let richSeq = 0;
  function richText(html, courseId, fallback) {
    const key = `${courseId}|${html || ''}`;
    if (!richMemo.has(key)) {
      if (richMemo.size > 12) richMemo.delete(richMemo.keys().next().value);
      richSeq += 1;
      richMemo.set(key, { id: richSeq, html: sanitize(html, { origin: API.canvasOrigin(), courseId }) });
    }
    const memo = richMemo.get(key);
    return `<div class="rich-text detail-desc" data-keep="${memo.id}">${memo.html || `<p class="muted">${esc(fallback)}</p>`}</div>`;
  }

  /* ============================ 页面：首次设置 ============================ */

  /** 登录链接可以带上学校地址（?base=…&proxy=…），记下来填进表单，再从网址里去掉 */
  function takePrefill() {
    const params = new URLSearchParams(location.search);
    parseHash(location.hash).query.forEach((value, key) => params.set(key, value));
    if (!params.get('base') && !params.get('proxy')) return;
    if (!API.isConfigured()) {
      state.prefill = { base: API.normalizeBaseUrl(params.get('base')), proxy: API.normalizeProxyUrl(params.get('proxy')) };
    }
    history.replaceState(history.state, '', location.pathname + location.hash.split('?')[0]);
  }

  function setupView() {
    const renewing = API.isConfigured(); // 登录着还能看到这一页，就是来换令牌的
    const { base: linkBase = '', proxy: linkProxy = '' } = state.prefill || {};
    const prefillBase = linkBase || config.baseUrl;
    const prefillProxy = linkProxy || config.proxyUrl;

    return {
      title: renewing ? '换新令牌' : '连接 Canvas',
      html: `
      <div class="setup">
        <section class="setup-intro">
          <div class="setup-brand">${logoSvg()}<span>Canvas Lite</span></div>
          <h1>一个更顺手的<br>Canvas。</h1>
          <p>用个人 API 令牌登录，不用反复过 SSO 验证，也不会一周就掉线。</p>
          <ul class="setup-points">
            <li>${icon('today')}<span><b>今天</b>所有课的截止时间排成一条时间线</span></li>
            <li>${icon('megaphone')}<span><b>公告</b>所有课的公告集中看，未读一目了然</span></li>
            <li>${icon('search')}<span><b>搜索</b>课程、作业、公告、资料随手找到</span></li>
          </ul>
        </section>

        <section class="setup-form-wrap">
          <form class="card setup-form" id="setup-form" novalidate>
            <h2>${renewing ? '换新令牌' : '连接你的 Canvas'}</h2>
            ${state.setupNotice ? `<div class="note note-warn" role="alert">${icon('alert')}<span>${esc(state.setupNotice)}</span></div>` : ''}
            ${renewing ? '<div class="note"><span>现在的令牌还能用。新的验证通过以后才会换掉它，数据都还在。</span></div>' : ''}
            <label class="field">
              <span class="field-label">学校 Canvas 地址</span>
              <input class="input" id="f-base" type="url" inputmode="url" autocomplete="url" autocapitalize="off" spellcheck="false"
                placeholder="https://canvas.yourschool.edu" value="${esc(prefillBase)}" required>
            </label>
            <a class="btn btn-block" id="token-link" target="_blank" rel="noopener" hidden>${icon('external')} 去 Canvas 生成令牌</a>
            <label class="field">
              <span class="field-label">个人访问令牌（API Token）</span>
              <span class="input-wrap">
                <input class="input" id="f-token" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="例如 10716~aBcDeF..." required>
                <button type="button" class="icon-btn input-eye" data-action="toggle-token" aria-label="显示令牌" aria-pressed="false">${icon('eye')}</button>
              </span>
              <span class="field-hint">令牌保存在此浏览器。读取数据时，部署的代理会把令牌转发给 Canvas。</span>
            </label>
            <details class="advanced" ${linkProxy ? 'open' : ''}>
              <summary>代理地址（可选）</summary>
              ${linkProxy ? `<div class="note note-warn" role="alert">${icon('alert')}<span>这个地址是登录链接带来的，你的令牌会经过它。不是你自己的代理就把它清空。</span></div>` : ''}
              <input class="input" id="f-proxy" type="url" inputmode="url" autocapitalize="off" spellcheck="false" aria-label="代理地址"
                placeholder="https://canvas-proxy.xxx.workers.dev" value="${esc(prefillProxy)}">
              <p class="field-hint">使用本地服务或本项目的 Cloudflare Pages 部署时留空。</p>
            </details>
            <div class="form-error" id="setup-error" role="alert" hidden></div>
            <button class="btn btn-primary btn-block" type="submit" id="setup-submit">${renewing ? '换上' : '连接 Canvas'}</button>
            ${renewing ? '<button class="link-btn setup-cancel" type="button" data-action="back" data-fallback="#/me">先不换</button>' : ''}
          </form>

          <details class="card help-card">
            <summary>怎么拿 API 令牌？</summary>
            <ol class="steps">
              <li>点上面的「去 Canvas 生成令牌」。没有这个按钮的话，用浏览器登录学校 Canvas，左上角 <b>Account（账户）</b> → <b>Settings（设置）</b>。</li>
              <li>往下找到 <b>Approved Integrations（已批准的集成）</b>，点 <b>+ New Access Token</b>。</li>
              <li>用途随便填（如 <code>Canvas Lite</code>）。<b>Expiration date（过期日期）</b>选能选的最晚一天：Canvas 现在规定学生的令牌最长 30 天，到期再来生成一个。</li>
              <li>点 <b>Generate Token</b>，复制那一长串字符，粘贴到上面。</li>
            </ol>
            <p class="field-hint">令牌等同于密码，别发给别人。想撤销时回到同一页面点 <b>Delete</b>。<b>+ New Access Token</b> 找不到或者点不了，是学校不让学生自己生成，要问学校 IT。</p>
          </details>
        </section>
      </div>`,
    };
  }

  /** 登录页里填的学校地址；还没填、不像网址就是空的 */
  function schoolAddress() {
    try {
      const { protocol, hostname, origin } = new URL(API.normalizeBaseUrl($('#f-base').value));
      return /^https?:$/.test(protocol) && hostname.includes('.') ? origin : '';
    } catch (e) {
      return '';
    }
  }

  /** 学校地址填好了，就给一个直达「生成令牌」那一页的按钮。
   *  登录链接带来的地址不给：万一是假冒的学校，点过去会被骗走 Canvas 密码 */
  function syncTokenLink() {
    const link = $('#token-link');
    const address = schoolAddress();
    link.hidden = !address || address === (state.prefill || {}).base;
    link.href = `${address}/profile/settings`;
  }

  /** 站点配好了学校的话，地址不用用户自己填 */
  async function prefillAddress() {
    const address = await API.siteCanvas();
    const input = $('#f-base');
    if (!address || !input || input.value) return;
    input.value = address;
    syncTokenLink();
    if (document.activeElement === input) $('#f-token').focus({ preventScroll: true });
  }

  async function submitSetup() {
    const baseInput = $('#f-base');
    const tokenInput = $('#f-token');
    const errorEl = $('#setup-error');
    const submit = $('#setup-submit');
    const address = schoolAddress();
    const token = tokenInput.value.trim();

    const fail = (message, input) => {
      errorEl.hidden = false;
      errorEl.textContent = message;
      input.focus();
    };
    errorEl.hidden = true;
    if (!baseInput.value.trim()) return fail('请填写学校 Canvas 地址。', baseInput);
    if (!address) return fail('地址看起来不对，应该形如 https://canvas.yourschool.edu。', baseInput);
    if (!token) return fail('请粘贴 API 令牌。', tokenInput);
    if (token.length < 20) return fail('令牌好像太短了，请确认复制完整。', tokenInput);
    if (/[^\x21-\x7e]/.test(token)) return fail('令牌里混进了空格或中文字符，请重新复制一次。', tokenInput);

    submit.disabled = true;
    const label = submit.textContent;
    submit.innerHTML = '<span class="spinner"></span> 正在验证…';
    const login = { baseUrl: address, token, proxyUrl: API.normalizeProxyUrl($('#f-proxy').value) };
    try {
      const profile = await API.testConnection(login);
      // 能用，这才换上。还是同一个人的话，上次的数据接着用；换了人就全部清掉
      const renewing = API.isConfigured();
      const samePerson = address === config.baseUrl && (peek(DATA.profile) || {}).id === profile.id;
      const target = state.returnTo || '#/home';
      API.cancelAll();
      API.setConfig(login);
      if (samePerson) store.reset();
      else store.clear();
      store.put('profile', profile);
      store.put('expiry', { known: false }); // 上一个令牌的到期日不算数了
      store.refresh([DATA.expiry]);
      Object.assign(state, { prefill: null, setupNotice: '', returnTo: null, feedIds: null });
      toast(renewing ? '新令牌换上了' : `欢迎，${fullName(profile)}`, 'ok');
      if (renewing) goBack();
      else go(target, { replace: true, reset: true });
    } catch (err) {
      fail(err.message || '连接失败，请检查地址和令牌。', tokenInput);
      submit.disabled = false;
      submit.textContent = label;
    }
    return undefined;
  }

  /* ============================ 页面：今天 ============================ */

  function todayView({ use }) {
    const now = new Date();
    const profile = use(DATA.profile);
    const courseRes = use(DATA.courses);
    const planner = use(DATA.planner);
    const todo = use(DATA.todo);
    const feedRes = courseRes.data ? use(DATA.feed) : courseRes;
    const list = courses();

    const waiting = isLoading(planner) || isLoading(todo);
    const agenda = waiting ? null : agendaNow();
    // Planner 在部分学校是关闭的：没权限不算出错，安静地只用 To-do。其他原因没拿到就要说，免得以为没作业
    const partial = !!agenda && ((planner.data === undefined && !isDenied(planner)) || todo.data === undefined);

    const pending = (agenda || []).filter((i) => i.actionable && !i.done && !i.closed);
    const overdue = pending.filter((i) => i.overdue);
    const coming = pending.filter((i) => !i.overdue && i.day);
    const today = coming.filter((i) => dayDiff(i.day, now) === 0);
    const week = coming.filter((i) => dayDiff(i.day, now) < 7);
    const unread = feedRes.data ? feedItems().filter(isUnread).length : null;

    let summary = '';
    if (!agenda) summary = waiting ? '正在看有什么要交的…' : '';
    else if (overdue.length) summary = `有 <b class="t-danger">${overdue.length} 项已逾期</b>，先处理它们。`;
    else if (today.length) summary = `今天有 <b>${today.length} 项</b>要交，未来 7 天共 ${week.length} 项。`;
    else if (week.length) summary = `今天没有要交的，未来 7 天还有 <b>${week.length} 项</b>。`;
    else if (!partial) summary = '未来 7 天没有要交的东西，可以松口气。';

    const name = profile.data ? fullName(profile.data).split(/\s+/)[0] : '';
    const term = currentTerm(list);
    const n = (items) => (agenda ? items.length : null);

    return {
      title: '今天',
      html: page(`
        ${pageHeader(`${greeting(now)}${name ? `，${name}` : ''}`, { sub: `${now.getMonth() + 1} 月 ${now.getDate()} 日 ${fmtWeek(now)}${term ? ' · ' + esc(term) : ''}` })}
        <p class="today-summary">${summary}</p>
        ${staleNote(courseRes, planner, todo, feedRes)}
        ${partial ? warnNote('partial', '有一部分事项没加载出来，下面可能不全。') : ''}
        ${expiryNote(peek(DATA.expiry))}

        <div class="today-grid">
          <div class="today-main">
            <div class="stat-row">
              ${statCard('逾期', n(overdue), 'danger', '#agenda-overdue')}
              ${statCard('今天截止', n(today), 'warn', `#day-${dayKey(now)}`)}
              ${statCard('7 天内', n(week), 'accent', '#agenda')}
              ${statCard('未读公告', unread, 'info', '#/feed')}
            </div>
            ${weekStrip(agenda, now)}
            <section class="section" id="agenda">
              <div class="section-head">
                <h2>日程</h2>
                <label class="switch"><input type="checkbox" data-action="toggle-done" ${state.prefs.hideDone ? 'checked' : ''}><span>隐藏已完成</span></label>
              </div>
              ${agenda ? agendaHtml(agenda, now, partial) : waiting ? skeleton('list') : errorBox(todo.error || planner.error)}
              ${agenda && isDenied(planner) ? '<p class="empty-inline">学校没有开放完整的日程，这里只列得出 Canvas 待办里要交的作业。</p>' : ''}
            </section>
          </div>

          <aside class="today-side">
            <section class="card side-card">
              <div class="section-head"><h2>最新公告</h2><a class="section-link" href="#/feed">全部 ${icon('right')}</a></div>
              ${feedRes.data && courseRes.data
                ? feedItems().length ? `<div class="mini-list">${feedItems().slice(0, 4).map((a) => miniAnnouncement(a, 'today')).join('')}</div>` : `<p class="empty-inline">最近 ${FEED_DAYS} 天没有公告</p>`
                : isLoading(feedRes) ? skeleton('lines') : '<p class="empty-inline">公告没加载出来</p>'}
            </section>
            <section class="card side-card">
              <div class="section-head"><h2>课程</h2><a class="section-link" href="#/courses">全部 ${icon('right')}</a></div>
              ${courseRes.data
                ? list.length ? `<div class="mini-list">${list.map((c) => miniCourse(c, pending)).join('')}</div>` : '<p class="empty-inline">现在没有进行中的课程</p>'
                : isLoading(courseRes) ? skeleton('lines') : '<p class="empty-inline">课程没加载出来</p>'}
            </section>
          </aside>
        </div>
        ${footStamp(courseRes, planner, todo, feedRes)}`, 'page-today'),
    };
  }

  /** value 为 null 表示还不知道，不能写成 0 */
  function statCard(label, value, tone, target) {
    return `<a class="stat stat-${tone} ${value ? '' : 'is-zero'}" href="${target}" ${target.startsWith('#/') ? '' : 'data-action="scroll-to"'}>
      <b>${value === null ? '–' : value}</b><span>${label}</span>
    </a>`;
  }

  /** agenda 为 null 表示还不知道有什么，不能说「0 项」 */
  function weekStrip(agenda, now) {
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = addDays(now, i);
      const items = (agenda || []).filter((x) => x.day && !x.overdue && !x.closed && dayDiff(x.day, now) === i);
      const open = items.filter((x) => !x.done && x.actionable).length;
      return `<a class="wd ${i === 0 ? 'is-today' : ''} ${items.length ? 'has-items' : ''}" href="#day-${dayKey(d)}" data-action="scroll-to">
        <span class="wd-week">${i === 0 ? '今天' : fmtWeek(d)}</span>
        <span class="wd-date">${d.getDate()}</span>
        <span class="wd-dots">${items.slice(0, 4).map((x) => `<i style="--c:${colorOf(x.courseId)}" class="${x.done ? 'done' : ''}"></i>`).join('')}</span>
        ${agenda ? `<span class="sr-only">${open} 项待完成</span>` : ''}
      </a>`;
    });
    return `<nav class="week-strip" aria-label="未来 7 天">${days.join('')}</nav>`;
  }

  function agendaHtml(agenda, now, partial) {
    const { hideDone } = state.prefs;
    const visible = agenda.filter((i) => !(hideDone && i.done));
    if (!visible.length) {
      if (partial) return emptyState('alert', '没能拿到全部事项', '先别当成没有作业，稍后再刷新看看');
      return emptyState('check', hideDone && agenda.length ? '没有未完成的事项' : '接下来没有要交的东西', '新的作业发布后会出现在这里');
    }

    const groups = [];
    const overdue = visible.filter((i) => i.overdue);
    if (overdue.length) groups.push({ id: 'agenda-overdue', main: '已逾期', sub: `${overdue.length} 项`, tone: 'danger', items: overdue });

    const open = visible.filter((i) => !i.overdue && !i.closed);
    const byDay = new Map();
    open.filter((i) => i.day && dayDiff(i.day, now) <= 6).forEach((item) => {
      const key = dayKey(item.day);
      if (!byDay.has(key)) byDay.set(key, []);
      byDay.get(key).push(item);
    });
    Array.from(byDay).sort(([a], [b]) => (a < b ? -1 : 1)).forEach(([key, items]) => {
      const title = dayTitle(items[0].day, now);
      groups.push({ id: `day-${key}`, main: title.main, sub: title.sub, tone: dayDiff(items[0].day, now) === 0 ? 'accent' : '', items });
    });
    const later = open.filter((i) => i.day && dayDiff(i.day, now) > 6);
    if (later.length) groups.push({ id: 'agenda-later', main: '之后', sub: '7 天以后', items: later });
    const undated = open.filter((i) => !i.day);
    if (undated.length) groups.push({ id: 'agenda-undated', main: '无截止时间', sub: '', items: undated });
    // 用外部工具交的作业，交没交 Canvas 不一定知道：不算逾期，但也别悄悄藏起来
    const closed = visible.filter((i) => i.closed).reverse();
    if (closed.length) groups.push({ id: 'agenda-closed', main: '已截止', sub: 'Canvas 没有标成缺交，拿不准就点开看看', items: closed });

    return `<div class="agenda">${groups.map((g) => `
      <div class="agenda-group" id="${g.id}">
        <div class="ag-head ${g.tone ? 'tone-' + g.tone : ''}"><b>${esc(g.main)}</b><span>${esc(g.sub)}</span></div>
        <div class="card list">${g.items.map((item) => agendaRow(item, now)).join('')}</div>
      </div>`).join('')}</div>`;
  }

  const TYPE_ICON = { 作业: 'pen', 测验: 'quiz', 讨论: 'chat', 日程: 'event', 页面: 'page', 备忘: 'pen', 互评: 'chat', 事项: 'pen' };

  function agendaRow(item, now) {
    let time;
    if (item.overdue || item.closed) time = esc(item.due.label.replace(/ ?已截止 ?/, ''));
    else if (!item.day) time = '—';
    else if (dayDiff(item.day, now) > 6) time = `${esc(fmtDate(item.day, now))}<small>${item.allDay ? '全天' : esc(fmtTime(item.dueAt))}</small>`;
    else time = esc(item.due.short);

    let status = '';
    if (item.ongoing) status = chip('info', '进行中');
    else if (item.state && (item.done || item.state.redo)) status = chip(item.state.tone, item.state.label);
    else if (item.overdue) status = chip('danger', '逾期');
    else if (item.closed) status = chip('muted', '已截止');
    else if (item.actionable && item.due.soon) status = chip('danger', '24 小时内');

    const outside = item.external ? canvasHref(item.external) : '';
    const inside = item.href || routeFor(internalTarget(outside, API.canvasOrigin()));
    const attrs = inside ? `href="${esc(inside)}${inside.includes('?') ? '' : '?from=today'}"` : outside ? `href="${esc(outside)}" target="_blank" rel="noopener"` : '';
    // 有会议链接时一行里有两个能点的地方，链接不能套链接：外层改用 div，标题的链接铺满整行，按钮叠在上面
    const join = linkHref(item.location.url);
    const tag = attrs && !join ? 'a' : 'div';
    const title = `${item.done ? `<span class="done-tick">${icon('tick')}</span>` : ''}${esc(item.title)}`;
    return `<${tag} class="row agenda-row ${item.done ? 'is-done' : ''}" ${join ? '' : attrs} style="--c:${colorOf(item.courseId)}">
      <span class="ar-time ${item.overdue ? 't-danger' : ''}">${time}</span>
      <span class="ar-bar"></span>
      <span class="row-main">
        <span class="row-title">${join && attrs ? `<a class="row-cover" ${attrs}>${title}</a>` : title}</span>
        <span class="row-meta">${courseTag(item.courseId)}<span>${icon(TYPE_ICON[item.typeLabel] || 'pen', 'meta-ico')}${esc(item.typeLabel)}</span>${item.points ? `<span>${esc(pointsText(item.points))}</span>` : ''}${item.location.text ? `<span>${esc(item.location.text)}</span>` : ''}</span>
        ${join ? `<a class="btn btn-sm row-join" href="${esc(join)}" target="_blank" rel="noopener">${icon('external')} ${item.location.meeting ? '加入会议' : '打开链接'}</a>` : ''}
      </span>
      ${status}
    </${tag}>`;
  }

  function miniAnnouncement(a, from) {
    return `<a class="mini-row" href="#/course/${esc(a.courseId)}/ann/${esc(a.id)}?from=${from}">
      <span class="mini-dot ${isUnread(a) ? 'unread' : ''}"></span>
      <span class="row-main">
        <span class="row-title">${isUnread(a) ? '<span class="sr-only">未读：</span>' : ''}${esc(a.title)}</span>
        <span class="row-meta">${courseTag(a.courseId)}<span>${esc(fmtRelative(a.postedAt))}</span></span>
      </span>
    </a>`;
  }

  /** 课程成绩写成文字。有的课只给等级（A、HD），不给百分数 */
  const gradeText = (grade) => (grade.score != null ? formatScore(grade.score) : grade.grade || '');

  /** 显眼处的成绩：分数后面带 %；只有等级的写等级，名字长的（High Distinction）字小一点 */
  function gradeHtml(grade, unit = '<small>%</small>') {
    const text = esc(gradeText(grade));
    if (grade.score != null) return text + unit;
    return text.length > 4 ? `<span class="grade-word">${text}</span>` : text;
  }

  function miniCourse(course, pending) {
    const grade = courseGrade(course);
    const open = pending.filter((i) => String(i.courseId) === String(course.id)).length;
    return `<a class="mini-row" href="#/course/${esc(course.id)}">
      <span class="dot" style="--c:${colorOf(course.id)}"></span>
      <span class="row-main">
        <span class="row-title">${esc(splitCourseTitle(course).name)}</span>
        <span class="row-meta"><span>${esc(courseCode(course))}</span>${open ? `<span>${open} 项待完成</span>` : ''}</span>
      </span>
      <span class="mini-grade">${esc(gradeText(grade))}</span>
    </a>`;
  }

  /* ============================ 页面：课程列表 ============================ */

  function coursesView({ use }) {
    const res = use(DATA.courses);
    const all = courses();
    // 卡片上的「下一项」先看时间线；各门课的作业列表到了再补全，变了会跟着重画
    const planner = use(DATA.planner);
    const todo = use(DATA.todo);
    const waiting = isLoading(planner) || isLoading(todo);
    const partial = !waiting && ((planner.data === undefined && !isDenied(planner)) || todo.data === undefined);
    const term = currentTerm(all);
    const word = state.courseFilter.trim().toLowerCase();
    const shown = word ? all.filter((c) => `${c.name} ${c.course_code || ''}`.toLowerCase().includes(word)) : all;
    const hidden = (res.data || []).filter((c) => c && c.access_restricted_by_date).length;

    return {
      title: '课程',
      html: page(`
        ${pageHeader('课程', { sub: res.data ? `${all.length} 门进行中${term ? ' · ' + esc(term) : ''}` : '' })}
        ${staleNote(res, planner, todo)}
        ${partial ? warnNote('partial', '有一部分事项没加载出来，下面的「下一项」可能不全。') : ''}
        ${show(res, () => (all.length ? `
          <label class="search-box">${icon('search')}<input id="course-search" type="search" placeholder="筛选课程" value="${esc(state.courseFilter)}" autocomplete="off" spellcheck="false" aria-label="筛选课程"></label>
          <div class="course-grid" id="course-list">${shown.length ? shown.map((c) => courseTile(c, peek(DATA.assignments(c.id)), waiting)).join('') : '<p class="empty-inline">没有匹配的课程</p>'}</div>
          ${res.data.truncated ? '<p class="empty-inline">课程较多，只显示了前一部分</p>' : ''}`
          : noCourses('book')))}
        ${hidden ? `<p class="page-foot">另有 ${hidden} 门课还没开放或已经结束，Canvas 不让看内容，这里就没有列出来。</p>` : ''}`),
    };
  }

  function courseTile(course, assignments, waiting) {
    const title = splitCourseTitle(course);
    const grade = courseGrade(course);
    const agenda = waiting ? null : agendaNow(); // 只到了一半时别急着说「下一项」是哪个，可能还有更早的
    const known = !!assignments || !!agenda;
    const work = upcomingWork(course.id, assignments, agenda);
    const due = work.length ? dueMeta(work[0].dueAt) : null;
    const next = due
      ? `${icon('clock')}<span class="ct-next-title">${esc(work[0].title)}</span><span class="due due-${due.tone}">${esc(due.label)}</span>${work.length > 1 ? `<span class="ct-more">+${work.length - 1}</span>` : ''}`
      : `${icon(known ? 'check' : 'clock')}<span class="muted">${known ? '近期没有要交的' : waiting ? '正在加载作业…' : '作业没加载出来'}</span>`;
    return `<a class="course-tile" href="#/course/${esc(course.id)}" style="--c:${colorOf(course.id)}">
      <span class="ct-top">
        <span class="ct-code">${esc(courseCode(course) || '课程')}</span>
        ${course.is_favorite ? '<span class="ct-star" role="img" aria-label="已收藏" title="已收藏">★</span>' : ''}
        <span class="ct-grade">${gradeHtml(grade, `<small>%${grade.grade ? ' · ' + esc(grade.grade) : ''}</small>`) || '<small>暂无成绩</small>'}</span>
      </span>
      <span class="ct-name">${esc(title.name)}</span>
      <span class="ct-meta">${esc((course.term && course.term.name) || '')}</span>
      <span class="ct-next">${next}</span>
    </a>`;
  }

  /* ============================ 页面：课程详情 ============================ */

  function courseView({ params, query, use }) {
    const res = use(DATA.courses);
    const course = findCourse(params[0]);
    if (!course) {
      const back = '<a class="btn" href="#/courses">返回课程</a>';
      if (isLoading(res) || res.refreshing) return { title: '课程', html: page(skeleton('list')) };
      if (res.data === undefined) return { title: '课程', html: page(errorBox(res.error)) };
      return { title: '找不到这门课', html: page(emptyState('book', '找不到这门课', '可能已经结课，或者你不在这门课里', `${back} ${canvasBtn(`/courses/${params[0]}`, '在 Canvas 中打开')}`)) };
    }

    const tab = courseTab(query);
    const ed = edDiscussionTab(use(DATA.tabs(course.id)).data);
    const color = colorOf(course.id);
    const title = splitCourseTitle(course);
    const grade = courseGrade(course);
    const body = { overview: overviewBody, assignments: assignmentsBody, announcements: announcementsBody, modules: modulesBody, grades: gradesBody }[tab];

    return {
      title: `${courseCode(course)} ${COURSE_TABS.find(([key]) => key === tab)[1]}`,
      html: `
      <div class="page course-page" style="--c:${color}">
        <header class="course-head">
          <div class="ch-bar">
            <button class="icon-btn" data-action="back" data-fallback="#/courses" type="button" aria-label="返回" title="返回">${icon('left')}</button>
            <button class="ch-switch" data-action="switch-course" type="button" aria-haspopup="dialog">
              <span class="dot" style="--c:${color}"></span><span>${esc(courseCode(course) || '课程')}</span>${icon('down')}
            </button>
            <span class="ph-actions">
              <button class="icon-btn" data-action="refresh" type="button" aria-label="刷新" title="刷新">${icon('refresh')}</button>
              <a class="icon-btn" href="${esc(canvasHref(`/courses/${course.id}`))}" target="_blank" rel="noopener" aria-label="在 Canvas 中打开" title="在 Canvas 中打开">${icon('external')}</a>
            </span>
          </div>
          <div class="ch-main">
            <div class="ch-text">
              <p class="ch-code">${esc(title.code || course.course_code || '')}</p>
              <h1>${esc(title.name)}</h1>
              <p class="ch-meta">${esc((course.term && course.term.name) || '')}</p>
            </div>
            ${gradeText(grade) ? `<a class="ch-grade" href="${tabHref(course.id, 'grades')}" data-replace-route>
              <b>${gradeHtml(grade)}</b><span>当前成绩${grade.score != null && grade.grade ? ' · ' + esc(grade.grade) : ''}</span></a>` : ''}
          </div>
          <nav class="tabs" aria-label="课程栏目">
            ${COURSE_TABS.map(([key, label]) => `<a data-replace-route class="${tab === key ? 'on' : ''}" ${tab === key ? 'aria-current="page"' : ''} href="${tabHref(course.id, key)}">${label}</a>${key === 'modules' && ed ? edLinkHtml(ed) : ''}`).join('')}
          </nav>
        </header>
        <div id="course-body" class="course-body" data-course-id="${esc(course.id)}">${body(course, { query, use, ed })}</div>
      </div>`,
    };
  }

  // Ed Discussion 是挂在课程导航里的外部工具（LTI），只能经 Canvas 启动：找到就在「模块」旁放一个外链
  function edDiscussionTab(tabs) {
    return (tabs || []).find((t) => t && !t.hidden && t.html_url
      && (t.type === 'external' || /\/external_tools\//.test(t.html_url))
      && /^\s*ed\s*$|\bed\s*discussion\b|\bedstem\b/i.test(t.label || ''));
  }

  function edLinkHtml(tab) {
    return `<a class="tab-ext" data-ed-link href="${esc(canvasHref(tab.html_url))}" target="_blank" rel="noopener"
      title="在 Canvas 中打开 Ed Discussion">Ed 讨论${icon('external')}</a>`;
  }

  function edQuickHtml(tab) {
    return `<a class="quick" data-ed-quick href="${esc(canvasHref(tab.html_url))}" target="_blank" rel="noopener">${icon('chat')}<span><b>Ed Discussion</b><small>课程讨论区，在 Canvas 中打开</small></span>${icon('external', 'row-arrow')}</a>`;
  }

  /* ---------- 概览 ---------- */

  /** 还要做的：没完成，也没有「过了截止时间、Canvas 又没说缺交」 */
  const isOpen = (st) => !st.done && !st.closed;

  function overviewBody(course, { use, ed }) {
    const aRes = use(DATA.assignments(course.id));
    const nRes = use(DATA.announcements(course.id));
    const rows = (aRes.data || []).map((a) => ({ a, st: assignmentStatus(a), due: parseDate(a.due_at) }));
    const overdue = rows.filter((x) => x.st.overdue);
    const todo = rows.filter((x) => isOpen(x.st) && !x.st.overdue);
    const next = todo.filter((x) => x.due).sort((x, y) => x.due - y.due).slice(0, 4);
    const graded = rows.filter(({ a }) => a.submission && a.submission.score != null);
    const anns = newestFirst((nRes.data || []).map((a) => normalizeAnnouncement(a, course.id))).slice(0, 3);
    const grade = courseGrade(course);
    const n = (items) => (aRes.data ? items.length : null);

    return `
      ${staleNote(aRes, nRes)}
      <div class="overview-grid">
        <div class="ov-stats">
          ${linkStat('待完成', n(todo), 'accent', `${tabHref(course.id, 'assignments')}&filter=todo`)}
          ${linkStat('逾期 / 缺交', n(overdue), 'danger', `${tabHref(course.id, 'assignments')}&filter=todo`)}
          ${linkStat('当前成绩', gradeHtml(grade, '') || null, 'ok', tabHref(course.id, 'grades'))}
          ${linkStat('已出分', n(graded), 'info', tabHref(course.id, 'grades'))}
        </div>

        <section class="section">
          <div class="section-head"><h2>接下来</h2><a class="section-link" href="${tabHref(course.id, 'assignments')}" data-replace-route>全部作业 ${icon('right')}</a></div>
          ${show(aRes, () => (next.length
            ? `<div class="card list">${next.map((x) => assignmentRow(x.a, course, 'overview')).join('')}</div>`
            : emptyState('check', '这门课近期没有要交的')))}
        </section>

        <section class="section">
          <div class="section-head"><h2>最新公告</h2><a class="section-link" href="${tabHref(course.id, 'announcements')}" data-replace-route>全部 ${icon('right')}</a></div>
          ${show(nRes, () => (anns.length ? `<div class="card list">${anns.map((a) => announcementRow(a, 'overview', false)).join('')}</div>` : '<p class="empty-inline">还没有公告</p>'), 'lines')}
        </section>

        <section class="section">
          <div class="section-head"><h2>课程资料</h2></div>
          <div class="quick-links">
            <a class="quick" href="#/course/${esc(course.id)}/front?from=overview">${icon('home')}<span><b>课程主页</b><small>老师写的课程说明</small></span>${icon('right', 'row-arrow')}</a>
            <a class="quick" href="${tabHref(course.id, 'modules')}" data-replace-route>${icon('layers')}<span><b>模块</b><small>讲义、页面、文件</small></span>${icon('right', 'row-arrow')}</a>
            ${ed ? edQuickHtml(ed) : ''}
          </div>
        </section>
      </div>`;
  }

  function linkStat(label, value, tone, href) {
    return `<a class="stat stat-${tone} ${value ? '' : 'is-zero'}" href="${href}" data-replace-route><b>${value === null ? '–' : value}</b><span>${label}</span></a>`;
  }

  /* ---------- 作业 ---------- */

  function assignmentsBody(course, { query, use }) {
    const res = use(DATA.assignments(course.id));
    return staleNote(res) + show(res, (assignments) => assignmentsHtml(assignments, course, query.get('filter')));
  }

  function assignmentsHtml(assignments, course, filter) {
    if (!assignments.length) return emptyState('check', '这门课还没有作业', '老师发布后会出现在这里');
    const now = Date.now();
    const rows = assignments.map((a) => ({ a, st: assignmentStatus(a), due: parseDate(a.due_at) }))
      .sort((x, y) => (x.due ? x.due.getTime() : Infinity) - (y.due ? y.due.getTime() : Infinity) || 0);
    const MODES = [
      ['all', '全部', rows],
      ['todo', '待完成', rows.filter((x) => isOpen(x.st))],
      ['done', '已完成', rows.filter((x) => x.st.done)],
    ];
    const [mode, , list] = MODES.find(([key]) => key === filter) || MODES[0];

    const past = list.filter((x) => x.due && x.due < now).reverse(); // 最近截止的在上面
    const groups = [
      ['未来 7 天', list.filter((x) => x.due && x.due >= now && x.due - now < 7 * DAY)],
      ['更晚', list.filter((x) => x.due && x.due - now >= 7 * DAY)],
      ['已截止', past],
      ['无截止时间', list.filter((x) => !x.due)],
    ].filter(([, items]) => items.length);

    return `
      <div class="filter-row" role="group" aria-label="筛选作业">
        ${MODES.map(([key, label, items]) => `
          <a class="filter ${mode === key ? 'on' : ''}" ${mode === key ? 'aria-current="true"' : ''} data-replace-route href="${tabHref(course.id, 'assignments')}${key === 'all' ? '' : '&filter=' + key}">${label}<span>${items.length}</span></a>`).join('')}
      </div>
      ${groups.length ? groups.map(([label, items]) => `
        <section class="section" data-key="${label}">
          <div class="section-head"><h2>${label}</h2><span class="section-count">${items.length}</span></div>
          <div class="card list">${items.map((x) => assignmentRow(x.a, course, 'assignments')).join('')}</div>
        </section>`).join('') : emptyState('check', mode === 'todo' ? '全部完成了' : '还没有完成的作业')}
      ${assignments.truncated ? '<p class="empty-inline">作业较多，只显示了前一部分</p>' : ''}`;
  }

  /** 满分是 0 的作业（只看是否通过、加分题）：写等级或者「+5 分」，写成「5 / 0」看不懂 */
  function zeroPointScore(a) {
    const { score } = a.submission || {};
    return gradeLabel(a) || (score > 0 ? `+${formatScore(score)} 分` : '');
  }

  function assignmentRow(a, course, from) {
    const st = assignmentStatus(a);
    const due = dueMeta(a.due_at, { done: st.done, neutral: st.closed });
    const sub = a.submission || {};
    const tone = st.done ? 'tone-ok' : st.overdue || due.tone === 'danger' ? 'tone-danger' : '';
    return `<a class="row assignment-row ${st.done ? 'is-done' : ''}" href="#/course/${esc(course.id)}/a/${esc(a.id)}?from=${from}">
      <span class="row-ico ${tone}">${st.done ? icon('check') : icon(isQuiz(a) ? 'quiz' : 'pen')}</span>
      <span class="row-main">
        <span class="row-title">${esc(a.name || '未命名作业')}</span>
        <span class="row-meta"><span class="due due-${due.tone}">${esc(due.label)}</span><span>${esc(pointsText(a.points_possible))}</span></span>
      </span>
      ${st.done && sub.score != null && a.points_possible > 0
        ? `<span class="row-score">${esc(formatScore(sub.score))}<small>/${esc(formatScore(a.points_possible))}</small></span>`
        : chip(st.tone, (st.done && zeroPointScore(a)) || st.label)}
    </a>`;
  }

  /* ---------- 公告 ---------- */

  function announcementRow(a, from, showCourse) {
    const unread = isUnread(a);
    return `<a class="row ann-row" href="#/course/${esc(a.courseId)}/ann/${esc(a.id)}?from=${from}">
      <span class="mini-dot ${unread ? 'unread' : ''}"></span>
      <span class="row-main">
        <span class="row-title">${unread ? '<span class="sr-only">未读：</span>' : ''}${esc(a.title)}</span>
        <span class="row-excerpt">${esc(excerpt(a))}</span>
        <span class="row-meta">${showCourse ? courseTag(a.courseId) : ''}${a.author ? `<span>${esc(a.author)}</span>` : ''}<span>${esc(fmtRelative(a.postedAt))}</span></span>
      </span>
    </a>`;
  }

  function announcementsBody(course, { use }) {
    const res = use(DATA.announcements(course.id));
    return staleNote(res) + show(res, (raw) => {
      if (!raw.length) return emptyState('megaphone', '还没有公告');
      const items = newestFirst(raw.map((a) => normalizeAnnouncement(a, course.id)));
      return `<div class="card list">${items.map((a) => announcementRow(a, 'announcements', false)).join('')}</div>
        ${raw.truncated ? `<p class="page-foot">这里只列最近 ${items.length} 条，更早的<a class="link-btn" href="${esc(canvasHref(`/courses/${course.id}/announcements`))}" target="_blank" rel="noopener">在 Canvas 里看</a></p>` : ''}`;
    });
  }

  /* ---------- 模块 ---------- */

  // 手动展开、收起过的模块。去别处看一眼再回来，还是原来的样子（不然滚动位置也对不上）
  const openModules = new Map();
  try { JSON.parse(sessionStorage.getItem(MODULES_KEY) || '[]').forEach(([id, open]) => openModules.set(id, open)); } catch (e) { /* 忽略 */ }

  function modulesBody(course, { query, use }) {
    const res = use(DATA.modules(course.id));
    use(DATA.assignments(course.id)); // 每一项的截止日期、交了没有，测验对应哪个作业，都要从这里看；取不到也不影响列出模块
    const focusId = query.get('module');
    const itemId = query.get('item');
    return staleNote(res) + show(res, (modules) => {
      const list = modules.filter(Boolean);
      if (!list.length) return emptyState('layers', '还没有课程模块', '老师整理好资料后会出现在这里');
      return `
        <div class="module-tools"><button class="btn btn-ghost btn-sm" data-action="modules-toggle" type="button">全部展开 / 收起</button></div>
        <div class="stack">${list.map((m, index) => {
          const focus = String(m.id) === focusId;
          const holdsItem = !!itemId && present(m.items).some((i) => String(i.id) === itemId);
          const open = focus || holdsItem || (openModules.has(String(m.id)) ? openModules.get(String(m.id)) : index === 0);
          const count = Array.isArray(m.items) ? present(m.items).filter((i) => String(i.type).toLowerCase() !== 'subheader').length : m.items_count || 0;
          const opens = parseDate(m.unlock_at);
          const locked = m.state === 'locked' ? (opens && opens > new Date() ? `${fmtDateTime(opens)} 开放` : '未开放') : '';
          // 没有完成要求的模块 Canvas 也算「completed」，那种不用说
          const finished = m.state === 'completed' && present(m.items).some((i) => i.completion_requirement);
          const before = locked ? list.filter((x) => x.state !== 'completed' && present(m.prerequisite_module_ids).some((id) => String(id) === String(x.id))) : [];
          return `<details class="card module ${focus ? 'module-focus' : ''}" id="module-${esc(m.id)}" ${open ? 'open' : ''}>
            <summary>
              <span class="module-name">${esc(m.name || `模块 ${index + 1}`)}</span>
              ${locked ? chip('muted', locked) : finished ? chip('ok', '已完成') : ''}
              <span class="module-count">${count} 项</span>
              ${icon('down', 'module-caret')}
            </summary>
            <div class="module-items">
              ${before.length ? `<p class="empty-inline module-empty">要先完成${esc(before.map((x) => `「${x.name}」`).join('、'))}，这个模块才会开放</p>` : ''}
              ${moduleItemsHtml(m, count, course, itemId)}
            </div>
          </details>`;
        }).join('')}</div>
        ${modules.truncated ? '<p class="empty-inline">模块较多，只显示了前一部分</p>' : ''}`;
    });
  }

  function moduleItemsHtml(m, count, course, itemId) {
    const items = present(m.items);
    if (items.length) return items.map((item) => moduleItemRow(item, course, String(item.id) === itemId)).join('');
    if (!count) return '<p class="empty-inline module-empty">这个模块还没有内容</p>';
    return `<p class="empty-inline module-empty">有 ${count} 项内容没加载出来。<button class="link-btn" data-action="refresh" type="button">刷新试试</button>，或<a class="link-btn" href="${esc(canvasHref(`/courses/${course.id}/modules/${m.id}`))}" target="_blank" rel="noopener">在 Canvas 里看</a></p>`;
  }

  function extractPageSlug(item) {
    if (item && item.page_url) return String(item.page_url);
    const raw = String((item && item.url) || '').split('/pages/')[1] || '';
    const clean = raw.split(/[?#]/)[0];
    try { return decodeURIComponent(clean); } catch (e) { return clean; }
  }

  /** 模块里的作业、测验、计分讨论，在作业列表里是哪一条 */
  function moduleAssignment(item, course) {
    const same = (id) => id != null && String(id) === String(item.content_id);
    const find = {
      assignment: (a) => same(a.id),
      quiz: (a) => same(a.quiz_id),
      discussion: (a) => !!a.discussion_topic && same(a.discussion_topic.id),
    }[String(item.type).toLowerCase()];
    return (find && peekList(DATA.assignments(course.id)).find(find)) || null;
  }

  /** 模块里的一项能不能在这里打开：能就返回 { route } 或 { file }，不能返回 null */
  function moduleTarget(item, course) {
    const type = String(item.type || '').toLowerCase();
    if (type === 'file' && item.content_id) return { file: item.content_id };
    if (type === 'page') {
      const slug = extractPageSlug(item);
      return slug ? { route: routeFor({ kind: 'page', courseId: course.id, slug }) } : null;
    }
    if (type === 'assignment' && item.content_id) return { route: routeFor({ kind: 'assignment', courseId: course.id, id: item.content_id }) };
    if (type === 'discussion' && item.content_id) return { route: routeFor({ kind: 'announcement', courseId: course.id, id: item.content_id }) };
    if (type === 'quiz') {
      const a = moduleAssignment(item, course);
      return a ? { route: routeFor({ kind: 'assignment', courseId: course.id, id: a.id }) } : null;
    }
    if (type === 'externalurl') {
      const target = internalTarget(item.external_url || item.url, API.canvasOrigin());
      if (!target) return null;
      if (target.kind === 'file') return { file: target.id };
      // 指向模块里另一项的，只指过去，不接着往下追：两项互相指着的话就没完没了
      return { route: target.kind === 'moduleItem' ? moduleItemHref(target.courseId, target.id) : routeFor(target) };
    }
    return null;
  }

  const moduleItemHref = (courseId, itemId) => `#/course/${courseId}?tab=modules&item=${itemId}`;

  /** 老师贴的「模块里某一项」的链接：能在这里打开就直接打开；打不开的（文件、别的网站、还没取到）到模块里把它指出来 */
  function moduleItemRoute(courseId, itemId) {
    const item = peekList(DATA.modules(courseId)).flatMap((m) => present(m.items)).find((i) => String(i.id) === String(itemId));
    const target = item && moduleTarget(item, { id: courseId });
    return (target && target.route) || moduleItemHref(courseId, itemId);
  }

  const MODULE_TYPES = {
    assignment: ['作业', 'pen'], quiz: ['测验', 'quiz'], file: ['文件', 'file'], page: ['页面', 'page'],
    discussion: ['讨论', 'chat'], externaltool: ['工具', 'external'], externalurl: ['链接', 'link'],
  };

  /** 老师给这一项设的完成要求。「看过」「标记完成」只认在 Canvas 里做的：这里只读，不会替人打勾 */
  function requirementText({ type, min_score: score, min_percentage: percent }) {
    if (type === 'min_score' && score != null) return `要拿到 ${formatScore(score)} 分`;
    if (type === 'min_percentage' && percent != null) return `要拿到 ${formatScore(percent)}%`;
    return { must_view: '要在 Canvas 里看过', must_submit: '要提交', must_contribute: '要发言', must_mark_done: '要在 Canvas 里标记完成' }[type] || '有完成要求';
  }

  /** 每一项下面的小字：什么时候截止、交了没有；老师设了完成要求的，做到没有 */
  function moduleItemMeta(item, course) {
    const parts = [];
    const add = (tone, text) => parts.push(`<span class="${tone}">${esc(text)}</span>`);
    const a = moduleAssignment(item, course);
    const st = a ? assignmentStatus(a) : {};
    const { score } = (a && a.submission) || {};
    if (st.done) add('t-ok', score != null && a.points_possible > 0 ? `${st.label} ${formatScore(score)}/${formatScore(a.points_possible)}` : zeroPointScore(a) || st.label);
    else if (st.overdue) add('t-danger', st.label);
    if (a && !st.done && parseDate(a.due_at)) {
      const due = dueMeta(a.due_at, { neutral: st.closed });
      add(`due due-${due.tone}`, due.overdue ? due.label : `${due.label} 截止`);
    }
    const rule = item.completion_requirement;
    if (rule && !rule.completed) add('', requirementText(rule));
    else if (rule && !st.done) add('t-ok', '已完成');
    return parts.length ? `<span class="row-meta">${parts.join('')}</span>` : '';
  }

  function moduleItemRow(item, course, isTarget) {
    const type = String(item.type || '').toLowerCase();
    const title = esc(item.title || '');
    if (type === 'subheader') return `<div class="module-sub">${title}</div>`;

    const open = `class="module-item"${isTarget ? ' id="module-target"' : ''}${item.indent ? ` style="--indent:${Math.min(4, Number(item.indent) || 0)}"` : ''}`;
    const [label, ic] = MODULE_TYPES[type] || ['内容', 'link'];
    const inner = (arrow) => `<span class="mi-ico">${icon(ic)}</span><span class="mi-title">${title}${moduleItemMeta(item, course)}</span><span class="mi-type">${label}</span>${arrow ? icon(arrow, 'row-arrow') : ''}`;
    // 外部工具的 external_url 是启动接口，直接打开没用，要从 Canvas 里进
    const outside = linkHref(type === 'externalurl' ? item.external_url || item.html_url : item.html_url);
    const target = moduleTarget(item, course);

    if (target && target.file) {
      return `<button ${open} data-action="download-file" type="button" data-file="${esc(target.file)}" data-name="${esc(item.title || '文件')}" data-href="${esc(outside)}">${inner('download')}</button>`;
    }
    if (target && target.route) {
      return `<a ${open} href="${esc(target.route)}${target.route.includes('?') ? '' : '?from=modules'}">${inner('right')}</a>`;
    }
    if (outside) return `<a ${open} href="${esc(outside)}" target="_blank" rel="noopener">${inner('external')}</a>`;
    return `<div ${open}>${inner('')}</div>`;
  }

  /* ---------- 成绩构成：每项占比 + 已得分 ---------- */

  const GRADE_TARGETS = [50, 65, 75, 85];
  const clampPct = (x) => Math.max(0, Math.min(100, x));

  function gradesBody(course, { use }) {
    // 优先用作业分组算占比；学校关了这个接口，就退回只列已评分作业
    const res = use(DATA.groups(course.id));
    if (!isDenied(res)) return staleNote(res) + show(res, (groups) => gradeBreakdownHtml(groups, course));
    const fallback = use(DATA.assignments(course.id));
    return staleNote(fallback) + show(fallback, (assignments) => gradeListHtml(assignments, course));
  }

  function gradeBreakdownHtml(groups, course) {
    const r = computeCourseGrade(groups, { weighted: !!course.apply_assignment_group_weights });
    const canvas = courseGrade(course);
    const counting = r.groups.some((g) => g.items.some((x) => x.state === 'graded' || x.state === 'pending'));
    if (!counting) {
      return `${gradeText(canvas) ? `<div class="grade-hero card"><div><p class="muted">Canvas 当前成绩</p><p class="big-score">${gradeHtml(canvas)}</p></div></div>` : ''}
        ${emptyState('chart', '这门课还没有计分的作业', '老师发布带分值的作业后，这里会算出每项占比')}`;
    }
    const differs = canvas.score != null && r.current != null && Math.abs(canvas.score - r.current) >= 0.1;
    // 有的课权重合计超过 100（多出来的是加分），条形图和「共」都按实际合计画
    const total = Math.max(100, r.totalWeight);
    const width = (x) => clampPct((x / total) * 100);

    const targets = GRADE_TARGETS.map((t) => {
      const need = r.needed(t);
      let text;
      let tone;
      if (need === 0) { text = '已稳拿'; tone = 'ok'; }
      else if (need > 100) { text = '已无法达到'; tone = 'muted'; }
      else { text = `剩余平均需 ${formatScore(Math.ceil(need * 10 - 1e-4) / 10)}%`; /* 往上取，照着考才够 */ tone = need > 85 ? 'danger' : need > 65 ? 'warn' : 'normal'; }
      return `<div class="target tone-${tone}"><b>${t}</b><span>${esc(text)}</span></div>`;
    }).join('');

    const summary = `<div class="card grade-calc">
      <div class="gc-top">
        <div>
          <p class="muted">当前得分 <small>（只按已评分作业）</small></p>
          <p class="big-score">${r.current != null ? esc(formatScore(r.current)) + '<small>%</small>' : '—'}</p>
          ${gradeText(canvas) ? `<p class="muted gc-canvas">Canvas 官方 ${esc([canvas.score != null ? `${formatScore(canvas.score)}%` : '', canvas.grade].filter(Boolean).join(' · '))}${differs ? '（含额外规则，以 Canvas 为准）' : ''}</p>` : ''}
        </div>
        <div class="gh-side">
          <p>${r.weighted ? '按分组加权' : '按分值合计'}</p>
          <p>已评分 <b>${esc(fmtPct(r.gradedWeight))}%</b> / ${esc(fmtPct(total))}%</p>
        </div>
      </div>
      <div class="gc-bar" role="img" aria-label="总评构成：已拿到 ${esc(fmtPct(r.earned))}%，已扣 ${esc(fmtPct(r.lost))}%，未评分 ${esc(fmtPct(r.remaining))}%">
        <span class="gc-earned" style="width:${width(r.earned)}%"></span><span class="gc-lost" style="width:${width(r.lost)}%"></span>
      </div>
      <div class="gc-legend">
        <span><i class="gc-earned"></i>已拿到 <b>${esc(fmtPct(r.earned))}%</b></span>
        <span><i class="gc-lost"></i>已扣 <b>${esc(fmtPct(r.lost))}%</b></span>
        <span><i class="gc-rest"></i>未评分 <b>${esc(fmtPct(r.remaining))}%</b></span>
      </div>
      ${r.remaining > 0 || r.earned < GRADE_TARGETS[GRADE_TARGETS.length - 1] ? `<p class="gc-sub">总评要达到…</p><div class="targets">${targets}</div>` : ''}
    </div>`;

    const STATE = {
      graded: null, pending: ['muted', '未评分'], excused: ['muted', '免交'], excluded: ['muted', '不计入'], dropped: ['warn', '已丢弃'],
    };
    const groupsHtml = r.groups.filter((g) => g.items.length).map((g) => {
      const rules = [];
      if (g.rules && g.rules.drop_lowest) rules.push(`去掉最低 ${g.rules.drop_lowest} 次`);
      if (g.rules && g.rules.drop_highest) rules.push(`去掉最高 ${g.rules.drop_highest} 次`);
      return `<section class="section grade-group" data-key="group-${esc(g.id)}">
        <div class="section-head">
          <h2>${esc(g.name)}</h2>
          <span class="gg-meta">占总评 <b>${esc(fmtPct(g.weight))}%</b>${g.pct != null ? ` · 组内 ${esc(formatScore(g.pct))}%` : ''}</span>
        </div>
        <div class="gg-bar"><span style="width:${g.weight > 0 ? clampPct((g.earned / g.weight) * 100) : 0}%"></span></div>
        <p class="gg-note">已拿到 ${esc(fmtPct(g.earned))}% / ${esc(fmtPct(g.weight))}%${rules.length ? ' · ' + esc(rules.join('，')) : ''}</p>
        <div class="card list">${g.items.map((x) => {
          const st = STATE[x.state];
          const counts = x.state === 'graded' || x.state === 'pending';
          return `<a class="row grade-item ${counts ? '' : 'is-done'}" href="#/course/${esc(course.id)}/a/${esc(x.id)}?from=grades">
            <span class="row-main">
              <span class="row-title">${esc(x.name)}</span>
              <span class="row-meta">
                <span>占总评 <b>${counts ? esc(fmtPct(x.weight)) + '%' : '—'}</b></span>
                ${x.state === 'graded' ? `<span>已得 <b class="t-ok">${esc(fmtPct(x.earned))}%</b></span>` : ''}
                ${st ? chip(st[0], st[1]) : ''}
              </span>
            </span>
            <span class="gr-num">${x.possible <= 0 ? `<b>${esc(zeroPointScore(x.raw))}</b>` : x.score != null
              ? `<b>${esc(formatScore(x.score))}</b><small>/ ${esc(formatScore(x.possible))}</small><em>${esc(fmtPct((x.score / x.possible) * 100))}%</em>`
              : `<small>满分 ${esc(formatScore(x.possible))}</small>`}</span>
          </a>`;
        }).join('')}</div>
      </section>`;
    }).join('');

    return summary + groupsHtml + `<p class="page-foot">占比按 Canvas 里的作业分组${r.weighted ? '权重' : '分值'}计算；去分规则只按已评分作业估算。最终成绩以 Canvas 为准。</p>`;
  }

  function gradeListHtml(assignments, course) {
    const list = assignments.filter((a) => a.submission && (a.submission.score != null || a.submission.grade != null))
      .sort((a, b) => timeOf(b.submission.graded_at || b.due_at) - timeOf(a.submission.graded_at || a.due_at));
    const grade = courseGrade(course);
    const pcts = list.filter((a) => a.points_possible > 0 && a.submission.score != null).map((a) => (a.submission.score / a.points_possible) * 100);
    const avg = pcts.length ? pcts.reduce((s, x) => s + x, 0) / pcts.length : null;
    const summary = `<div class="grade-hero card">
      <div><p class="muted">当前成绩</p><p class="big-score">${gradeHtml(grade) || '—'}</p>${grade.score != null && grade.grade ? `<p class="muted">等级 ${esc(grade.grade)}</p>` : ''}</div>
      <div class="gh-side"><p><b>${list.length}</b> 次已评分</p>${avg != null ? `<p>作业平均 <b>${esc(formatScore(avg))}%</b></p>` : ''}</div>
    </div>`;
    if (!list.length) return summary + emptyState('chart', '还没有已评分的作业明细', '老师评分后会出现在这里');
    return summary + `<div class="card list">${list.map((a) => {
      const { score } = a.submission;
      const possible = a.points_possible || 0;
      const pct = possible > 0 && score != null ? clampPct((score / possible) * 100) : null;
      return `<a class="row grade-row" href="#/course/${esc(course.id)}/a/${esc(a.id)}?from=grades">
        <span class="row-main">
          <span class="row-title">${esc(a.name)}</span>
          ${pct != null ? `<span class="bar"><span style="width:${pct}%"></span></span>` : ''}
        </span>
        <span class="gr-num">${pct != null
          ? `<b>${esc(formatScore(score))}</b><small>/ ${esc(formatScore(possible))}</small><em>${esc(fmtPct(pct))}%</em>`
          : `<b>${esc(zeroPointScore(a) || a.submission.grade || '—')}</b>`}</span>
      </a>`;
    }).join('')}</div>`;
  }

  /* ============================ 页面：公告 ============================ */

  function feedView({ query, use }) {
    const courseRes = use(DATA.courses);
    const res = courseRes.data ? use(DATA.feed) : courseRes;
    const ready = !!courseRes.data && res.data !== undefined;
    const filter = query.get('course') || '';
    const all = ready ? feedItems() : [];
    const list = filter ? all.filter((a) => String(a.courseId) === filter) : all;
    const unread = all.filter(isUnread).length;

    return {
      title: '公告',
      html: page(`
        ${pageHeader('公告', {
          sub: ready ? `<span>最近 ${FEED_DAYS} 天 · ${unread ? `<b class="t-accent">${unread} 条未读</b>` : '全部已读'}</span>${unread ? ' <button class="btn btn-ghost btn-sm feed-read-btn" data-action="mark-all-read" type="button">全部标为已读</button>' : ''}` : '',
        })}
        ${staleNote(courseRes, res)}
        ${courses().length ? `<div class="chip-scroll" role="group" aria-label="按课程筛选">
          <a class="filter ${filter ? '' : 'on'}" ${filter ? '' : 'aria-current="true"'} href="#/feed" data-replace-route>全部<span>${ready ? all.length : ''}</span></a>
          ${courses().map((c) => {
            const on = filter === String(c.id);
            return `<a class="filter ${on ? 'on' : ''}" ${on ? 'aria-current="true"' : ''} href="#/feed?course=${esc(c.id)}" data-replace-route>
              <i class="dot" style="--c:${colorOf(c.id)}"></i>${esc(courseCode(c))}<span>${ready ? all.filter((a) => String(a.courseId) === String(c.id)).length : ''}</span></a>`;
          }).join('')}
        </div>` : ''}
        ${show(ready ? res : { ...res, data: undefined }, () => (list.length
          ? `<div class="card list feed-list">${list.map((a) => announcementRow(a, 'feed', true)).join('')}</div>${res.data.truncated ? `<p class="page-foot">公告太多，只列了最近的 ${all.length} 条</p>` : ''}`
          : emptyState('megaphone', '没有公告', !courses().length ? '现在没有进行中的课程' : `${filter ? '这门课' : ''}最近 ${FEED_DAYS} 天${filter ? '' : '各门课都'}没有发公告`)))}`, 'page-feed'),
    };
  }

  /* ============================ 页面：成绩 ============================ */

  function gradesView({ use }) {
    const res = use(DATA.courses);
    const list = courses();

    // 成绩构成估算：和课程成绩页同一套算法。主分数优先用 Canvas 官方分，没有官方分才用估算补位
    const rows = list.map((c) => {
      const groups = use(DATA.groups(c.id));
      const official = courseGrade(c);
      const estimate = groups.data ? computeCourseGrade(groups.data, { weighted: !!c.apply_assignment_group_weights }).current : null;
      return { c, groups, grade: official.grade, official: official.score, estimate, score: official.score != null ? official.score : estimate };
    });
    const graded = rows.filter((x) => x.score != null);
    const avg = graded.length ? graded.reduce((s, x) => s + x.score, 0) / graded.length : null;
    const best = graded.slice().sort((a, b) => b.score - a.score)[0];
    const estimated = graded.some((x) => x.official == null);

    // 最近出分：分组数据里就有每份作业的得分，不用另外请求
    const recent = rows.flatMap(({ c, groups }) => (groups.data ? groups.data.flatMap((g) => present(g.assignments)) : peek(DATA.assignments(c.id)) || [])
      .filter((a) => a.submission && a.submission.score != null && !submissionState(a.submission).missing && (a.points_possible > 0 || zeroPointScore(a)))
      .map((a) => ({ a, c, at: a.submission.graded_at || a.submission.submitted_at || a.due_at })))
      .sort((x, y) => timeOf(y.at) - timeOf(x.at)).slice(0, 8);

    return {
      title: '成绩',
      html: page(`
        ${pageHeader('成绩', { sub: list.length ? `${rows.filter((x) => gradeText(x)).length} / ${list.length} 门已出成绩` : '' })}
        ${staleNote(res, ...rows.map((x) => x.groups))}
        ${show(res, () => (list.length ? `
        <div class="grade-overview">
          <div class="card grade-hero">
            <div><p class="muted">平均分（${estimated ? '含构成估算' : rows.some((x) => x.score == null && x.grade) ? '只有等级的课不算' : '已出分课程'}）</p><p class="big-score">${avg != null ? esc(formatScore(avg)) + '<small>%</small>' : '—'}</p></div>
            ${best ? `<div class="gh-side"><p>最高</p><p><b>${esc(courseCode(best.c))}</b> · ${esc(formatScore(best.score))}%</p></div>` : ''}
          </div>
          <div class="card list grade-courses">
            ${rows.map((x) => {
              const byEstimate = x.official == null && x.estimate != null;
              return `<a class="row grade-row" href="${tabHref(x.c.id, 'grades')}" style="--c:${colorOf(x.c.id)}">
                <span class="dot"></span>
                <span class="row-main">
                  <span class="row-title">${esc(splitCourseTitle(x.c).name)}</span>
                  ${x.score != null ? `<span class="bar"><span style="width:${Math.max(2, clampPct(x.score))}%"></span></span>` : ''}
                  <span class="row-meta">
                    <span>${esc(courseCode(x.c))}</span>
                    ${x.grade && x.score != null ? `<span>${esc(x.grade)}</span>` : ''}
                    ${byEstimate ? '<span>Canvas 暂无分数 · 按构成估算</span>' : x.estimate != null ? `<span>构成估算 ${esc(formatScore(x.estimate))}%</span>` : ''}
                  </span>
                </span>
                <span class="gr-num">${byEstimate ? '<em class="est-tag">估算</em>' : ''}<b>${gradeHtml(x, '') || '—'}</b>${x.score != null ? '<small>%</small>' : ''}</span>
              </a>`;
            }).join('')}
          </div>
        </div>
        <p class="page-foot">主分数优先用 Canvas 官方成绩；官方没有分数时用「构成估算」补位（按作业分组权重与已评分作业计算）。</p>
        ${recent.length ? `<section class="section" data-key="recent">
          <div class="section-head"><h2>最近出分</h2></div>
          <div class="card list">${recent.map(({ a, c }) => {
            const pct = a.points_possible > 0 ? (a.submission.score / a.points_possible) * 100 : null;
            return `<a class="row" href="#/course/${esc(c.id)}/a/${esc(a.id)}?from=grades">
              <span class="row-main"><span class="row-title">${esc(a.name)}</span><span class="row-meta">${courseTag(c.id)}${a.submission.graded_at ? `<span>${esc(fmtRelative(a.submission.graded_at))}</span>` : ''}</span></span>
              ${pct != null ? `<span class="row-score">${esc(formatScore(a.submission.score))}<small>/${esc(formatScore(a.points_possible))}</small><em>${esc(fmtPct(pct))}%</em></span>` : chip(assignmentStatus(a).tone, zeroPointScore(a))}
            </a>`;
          }).join('')}</div>
        </section>` : ''}` : noCourses('chart')))}`),
    };
  }

  /* ============================ 页面：设置 ============================ */

  // Canvas 只在自己的 profile 里给出日历订阅地址：/feeds/calendars/user_xxxx.ics
  function calendarFeedUrl(profile) {
    const ics = profile && profile.calendar && profile.calendar.ics;
    return typeof ics === 'string' && /^https?:\/\//i.test(ics.trim()) ? ics.trim() : '';
  }

  // 手机点 webcal:// 会直接打开系统日历去订阅，不用自己粘贴网址
  function webcalUrl(url) {
    return String(url || '').replace(/^https?:\/\//i, 'webcal://');
  }

  function meView({ use }) {
    const res = use(DATA.profile);
    const profile = res.data;
    const theme = config.theme || 'auto';
    const feed = calendarFeedUrl(profile);
    const zone = profile && profile.time_zone;
    const expiry = use(DATA.expiry).data;
    const daysLeft = tokenDaysLeft(expiry);
    const expires = daysLeft === Infinity ? '不会过期' : daysLeft ? `${fmtDate(expiry.at)}，还有 ${daysLeft} 天` : '今天';
    const via = config.proxyUrl ? '云端代理' : /^(localhost|127\.|10\.|192\.168\.)/.test(location.hostname) ? '本机代理' : '网站自带的代理';

    return {
      title: '设置',
      html: page(`
        ${pageHeader('设置')}
        ${staleNote(res)}
        <section class="card profile-card">
          <span class="avatar">${avatarHtml(profile, 56)}</span>
          <div class="profile-main">
            <p class="profile-name">${esc(profile ? fullName(profile) : isLoading(res) ? '正在加载…' : '账号信息没加载出来')}</p>
            <p class="profile-sub">${esc((profile && (profile.login_id || profile.email || profile.primary_email)) || '')}</p>
          </div>
        </section>

        <section class="section">
          <div class="section-head"><h2>偏好</h2></div>
          <div class="card list">
            <div class="setting-row">
              <span class="setting-label">外观</span>
              <div class="seg" role="group" aria-label="外观">
                ${[['auto', '跟随系统', 'monitor'], ['light', '浅色', 'sun'], ['dark', '深色', 'moon']].map(([key, label, ic]) => `
                  <button class="seg-btn ${theme === key ? 'on' : ''}" aria-pressed="${theme === key}" data-action="theme" data-value="${key}" type="button">${icon(ic)}<span>${label}</span></button>`).join('')}
              </div>
            </div>
            <label class="setting-row">
              <span class="setting-label">「今天」里隐藏已完成的事项</span>
              <span class="switch"><input type="checkbox" data-action="toggle-done" ${state.prefs.hideDone ? 'checked' : ''}><span></span></span>
            </label>
            <button class="setting-row as-button" data-action="clear-cache" type="button">
              <span class="setting-label">清除本地缓存</span><span class="setting-value">${icon('refresh')}</span>
            </button>
            <button class="setting-row as-button" data-action="hard-reload" type="button">
              <span class="setting-label">${update.ready ? '新版本下载好了，点这里换上' : '强制更新到最新版'}</span><span class="setting-value">v${VERSION} ${icon('refresh')}</span>
            </button>
          </div>
        </section>

        <section class="section">
          <div class="section-head"><h2>日历订阅</h2></div>
          <div class="card list">
            ${feed ? `
            <div class="setting-row is-url">
              <span class="setting-label">订阅地址</span>
              <span class="setting-value mono is-url" title="${esc(feed)}">${esc(feed)}</span>
            </div>
            <button class="setting-row as-button" data-action="copy-ics" type="button">
              <span class="setting-label">复制订阅链接</span><span class="setting-value">${icon('file')} 复制</span>
            </button>
            <a class="setting-row as-button" href="${esc(webcalUrl(feed))}" rel="noopener">
              <span class="setting-label">在手机日历里订阅</span><span class="setting-value">${icon('event')} 打开</span>
            </a>
            ` : `
            <div class="setting-row">
              <span class="setting-label">日历订阅</span>
              <span class="setting-value">${profile ? '学校没有提供' : '还没加载出来'}</span>
            </div>
            `}
          </div>
          ${feed ? `<p class="setting-hint">把作业截止时间同步到手机或电脑的日历，只读，Canvas 改了会自动跟着变。这个链接等于你日历的钥匙，别发给别人。</p>` : ''}
        </section>

        <section class="section">
          <div class="section-head"><h2>连接</h2></div>
          <div class="card list">
            <div class="setting-row"><span class="setting-label">Canvas 地址</span><span class="setting-value mono">${esc(config.baseUrl || '未设置')}</span></div>
            <div class="setting-row"><span class="setting-label">令牌</span><span class="setting-value mono">••••${esc((config.token || '').slice(-4))}</span></div>
            ${daysLeft === null ? '' : `<div class="setting-row"><span class="setting-label">令牌到期</span><span class="setting-value">${daysLeft <= EXPIRY_NOTICE ? `<b class="t-danger">${esc(expires)}</b>` : esc(expires)}</span></div>`}
            <a class="setting-row as-button" href="#/setup?renew"><span class="setting-label">换新令牌</span><span class="setting-value">${icon('right')}</span></a>
            <div class="setting-row"><span class="setting-label">连接方式</span><span class="setting-value">${via}</span></div>
            ${config.proxyUrl ? `<div class="setting-row"><span class="setting-label">代理地址</span><span class="setting-value mono">${esc(config.proxyUrl)}</span></div>` : ''}
          </div>
          ${zone && !sameClock(zone) ? `<p class="setting-hint">这里的时间都按这台设备的时区显示。你在 Canvas 里设的时区是 ${esc(zone)}，和设备不一样，对截止时间时留意一下。</p>` : ''}
        </section>

        <section class="section">
          <div class="section-head"><h2>帮助</h2></div>
          <div class="card list">
            <details class="help-row"><summary>快捷键</summary><div class="help-body">
              <p><kbd>/</kbd> 或 <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>K</kbd> 搜索；<kbd>Esc</kbd> 关闭详情面板或弹窗。</p></div></details>
            <details class="help-row"><summary>令牌会过期吗？怎么换？</summary><div class="help-body">
              <p>会。Canvas 从 2026 年 7 月起规定，学生自己生成的令牌最长 30 天，有的学校更短。学校允许查的话，上面会写哪天到期，最后 ${EXPIRY_NOTICE} 天「今天」也会提醒。</p>
              <p>换的时候点上面的「换新令牌」，在 Canvas 里生成一个粘贴进来就行，这里的数据和设置都还在。</p></div></details>
            <details class="help-row"><summary>为什么网页版需要代理？</summary><div class="help-body">
              <p>Canvas 的 API 默认不允许别的网站直接读取（CORS 限制）。本地运行时由 <code>server/server.mjs</code> 转发；在线版由同源的 Cloudflare 代理转发。</p></div></details>
            <details class="help-row"><summary>数据安全吗？</summary><div class="help-body">
              <p>令牌保存在此浏览器。代理读取数据时会将令牌转发给 Canvas。请使用自己管理或信任的部署，公共电脑上用完请退出登录。</p></div></details>
            <details class="help-row"><summary>装到手机桌面</summary><div class="help-body">
              <p>Chrome 菜单 → <b>添加到主屏幕</b>；Safari → 分享 → <b>添加到主屏幕</b>。装好后像 App 一样全屏打开，离线也能看到上次的数据。</p></div></details>
          </div>
        </section>

        <button class="btn btn-danger btn-block" data-action="logout" type="button">${icon('logout')} 退出登录 / 换账号</button>
        <p class="page-foot">Canvas Lite v${VERSION} · 非官方客户端，只读取你自己的 Canvas 数据</p>`, 'page-me'),
    };
  }

  /* ============================ 详情面板 ============================ */

  function decodePart(text) {
    try { return decodeURIComponent(text); } catch (e) { return text; }
  }

  function openDetail(matched, route, scroll) {
    Object.assign(detail, { view: matched.view, params: matched.params.map(decodePart), query: route.query, hash: route.hash, focusHeading: true });
    root.classList.toggle('panel-dock', dockQuery.matches);
    scrim.hidden = dockQuery.matches;
    if (!detail.open) {
      detail.open = true;
      panel.hidden = false;
      root.classList.add('panel-open');
      requestAnimationFrame(() => panel.classList.add('in'));
    }
    updateInert();
    if (matched.kind === 'ann' && !state.seen.has(detail.params[1])) {
      markSeen([detail.params[1]]);
      paintBase(); // 列表里的未读点和角标一起消掉
    }
    paintDetail({ renew: true, reset: true });
    panelBody.scrollTop = 0;
    want.panel = scroll;
    applyScroll();
    prefetchSoon();
  }

  function closeDetail() {
    if (!detail.open) return;
    const row = panel.contains(document.activeElement) && $('#app .is-active');
    Object.assign(detail, createArea(), { open: false });
    panel.classList.remove('in');
    panel.hidden = true;
    scrim.hidden = true;
    root.classList.remove('panel-open', 'panel-dock');
    panelBody.innerHTML = '';
    updateInert();
    highlightActiveRow();
    if (row) row.focus({ preventScroll: true }); // 焦点还给刚才点开的那一行，键盘可以接着往下走
  }

  function highlightActiveRow() {
    const path = detail.open ? detail.hash.split('?')[0] : null;
    $$('#app a[href^="#/course/"]').forEach((a) => a.classList.toggle('is-active', a.getAttribute('href').split('?')[0] === path));
  }

  function paintDetail({ renew = false, reset = false } = {}) {
    const out = draw(detail, renew);
    detail.watching.add(DATA.courses.key); // 顶上要写课程名
    const html = `${panelBar(detail.params[0], out.href)}<article class="panel-pad detail">${out.html}</article>`;
    if (reset) panelBody.innerHTML = html;
    else patch(panelBody, html);
    panel.setAttribute('aria-label', detail.title || '详情');
    highlightActiveRow();
    updateTitle();
    applyScroll();
    const heading = detail.focusHeading && $('h1', panelBody);
    if (heading) {
      detail.focusHeading = false;
      heading.focus({ preventScroll: true });
    }
  }

  function panelBar(courseId, href) {
    const course = findCourse(courseId);
    const canStepBack = isDetailHash(history.state && history.state.canvasLiteFrom);
    return `<div class="panel-bar">
      <button class="icon-btn panel-back ${canStepBack ? 'can-step' : ''}" data-action="panel-back" type="button" aria-label="返回" title="返回">${icon('left')}</button>
      ${course ? `<a class="panel-course" href="#/course/${esc(course.id)}" style="--c:${colorOf(course.id)}"><span class="dot"></span>${esc(courseCode(course))}<span class="pc-name">${esc(splitCourseTitle(course).name)}</span></a>` : '<span></span>'}
      <span class="panel-actions">
        ${href ? `<a class="icon-btn" href="${esc(href)}" target="_blank" rel="noopener" aria-label="在 Canvas 中打开" title="在 Canvas 中打开">${icon('external')}</a>` : ''}
        <button class="icon-btn panel-close" data-action="panel-close" type="button" aria-label="关闭" title="关闭 (Esc)">${icon('close')}</button>
      </span>
    </div>`;
  }

  /* ---------- 作业 ---------- */

  const SUBMISSION_TYPES = {
    online_upload: '上传文件', online_text_entry: '在线文本', online_url: '网址', online_quiz: '在线测验', discussion_topic: '讨论',
    media_recording: '音视频', student_annotation: '在线批注', external_tool: '外部工具', on_paper: '纸质', none: '无需提交', not_graded: '不计分',
  };

  function assignmentDetail({ params: [courseId, id], use }) {
    const res = use(DATA.assignment(courseId, id));
    // 完整内容没到之前，先用手上的那一条垫着：作业列表里的少了评语，成绩分组里的连作业说明也没有
    const a = res.data || cachedAssignment(courseId, id);
    const href = canvasHref((a && a.html_url) || `/courses/${courseId}/assignments/${id}`);
    if (!a) return { title: '作业', href, html: show(res, () => '', 'panel') };

    const sub = a.submission || {};
    const st = assignmentStatus(a);
    const due = dueMeta(a.due_at, { done: st.done, neutral: st.closed });
    const types = (a.submission_types || []).map((t) => SUBMISSION_TYPES[t] || t).join('、');
    const attempts = [a.allowed_attempts > 0 ? `最多 ${a.allowed_attempts} 次` : '', sub.attempt > 0 && (a.allowed_attempts > 0 || sub.attempt > 1) ? `已交 ${sub.attempt} 次` : ''].filter(Boolean).join('，');
    const fact = (ic, label, html, cls = '') => (html ? `<div><dt>${icon(ic)} ${label}</dt><dd class="${cls}">${html}</dd></div>` : '');
    const when = (value) => (parseDate(value) ? `${esc(fmtDateTime(value))}<small>${esc(fmtRelative(value))}</small>` : '');

    const rubric = rubricHtml(a);
    const feedback = `${commentsHtml(sub)}${submittedHtml(sub, courseId)}`;
    const noTask = !res.data && a.description === undefined;
    const task = noTask ? (isLoading(res) ? '<div class="sk sk-block" aria-busy="true"></div>' : '')
      : `${a.description || !a.locked_for_user ? richText(a.description, courseId, '老师没有写作业说明。') : ''}${fileList(a.attachments)}`;
    const marked = sub.score != null || !!sub.rubric_assessment;

    return {
      title: a.name,
      href,
      html: `
        ${staleNote(res)}
        ${!res.data && res.error ? warnNote('partial', noTask ? '没能取到作业说明、评语和评分细则。' : '没能取到最新内容，评语和评分细则可能看不到。') : ''}
        <div class="chips">${chip(st.tone, st.label)}${sub.late ? chip('warn', '迟交') : ''}${chip('muted', pointsText(a.points_possible))}${a.group_category_id ? chip('muted', '小组作业') : ''}${a.peer_reviews ? chip('muted', '有互评') : ''}</div>
        <h1 tabindex="-1">${esc(a.name)}</h1>
        <dl class="facts">
          ${fact('clock', '截止', when(a.due_at) || '无截止时间', due.tone === 'danger' ? 't-danger' : '')}
          ${parseDate(a.unlock_at) > new Date() ? fact('clock', '开放', when(a.unlock_at)) : ''}
          ${fact('clock', '关闭', when(a.lock_at))}
          ${fact('pen', '提交方式', esc(types))}
          ${fact('refresh', '提交次数', esc(attempts))}
          ${fact('check', '已提交', sub.submitted_at ? esc(fmtDateTime(sub.submitted_at)) : '')}
          ${fact('chart', '得分', st.missing ? '' : scoreHtml(a))}
        </dl>
        ${lockNote(a, '作业说明')}
        ${marked ? `${rubric}${feedback}${task}` : `${feedback}${task}${rubric}`}
        <div class="panel-cta">
          <a class="btn btn-primary btn-block" href="${esc(href)}" target="_blank" rel="noopener">在 Canvas 中${st.done ? '查看' : '提交 / 查看'} ${icon('external')}</a>
          <p class="page-foot">Canvas Lite 只读：交作业、测验仍在 Canvas 完成。</p>
        </div>`,
    };
  }

  function scoreHtml(a) {
    const sub = a.submission || {};
    const label = gradeLabel(a);
    if (sub.score == null) return esc(label);
    const notes = [];
    if (a.points_possible > 0) notes.push(`${fmtPct((sub.score / a.points_possible) * 100)}%`);
    if (sub.points_deducted > 0) notes.push(`迟交扣了 ${formatScore(sub.points_deducted)} 分`);
    if (sub.grade_matches_current_submission === false) notes.push('是上一次提交的分数，新交的还没评');
    const score = a.points_possible > 0 ? `<b>${esc(formatScore(sub.score))}</b> / ${esc(formatScore(a.points_possible))}` : label ? '' : `<b>${esc(zeroPointScore(a) || '0')}</b>`;
    return [score, label ? `<b>${esc(label)}</b>` : '', notes.length ? `<small>${esc(notes.join(' · '))}</small>` : ''].filter(Boolean).join(' ');
  }

  /** 没开放、已关闭：说清楚为什么看不到，别让人以为老师没写 */
  function lockNote(item, what) {
    if (!item.locked_for_user) return '';
    const opens = parseDate(item.unlock_at || (item.lock_info && item.lock_info.unlock_at));
    const closed = parseDate(item.lock_at);
    let text;
    if (opens && opens > new Date()) text = `老师设置了 ${fmtDateTime(opens)} 才开放，在那之前看不到${what}。`;
    else if (closed && closed < new Date()) text = `已经在 ${fmtDateTime(closed)} 关闭，不能再提交了。`;
    else text = `这一项现在是锁定的。${toText(item.lock_explanation, 300)}`;
    return `<div class="note" data-key="lock">${icon('alert')}<span>${esc(text)}</span></div>`;
  }

  function submittedHtml(sub, courseId) {
    const link = sub.submission_type === 'online_url' ? linkHref(sub.url) : '';
    const text = sub.submission_type === 'online_text_entry' && sub.body;
    const files = fileList(sub.attachments);
    if (!link && !text && !files) return '';
    return `<section class="detail-section" data-key="mine">
      <div class="detail-section-head"><h2>我交的内容</h2></div>
      ${files}
      ${link ? `<div class="card list"><a class="row" href="${esc(link)}" target="_blank" rel="noopener"><span class="row-ico">${icon('link')}</span><span class="row-main"><span class="row-title">${esc(link)}</span></span>${icon('external', 'row-arrow')}</a></div>` : ''}
      ${text ? `<details class="card fold"><summary>展开看正文</summary>${richText(text, courseId, '')}</details>` : ''}
    </section>`;
  }

  const numberOrNull = (value) => (value != null && Number.isFinite(Number(value)) ? Number(value) : null);

  function rubricHtml(a) {
    const criteria = present(a.rubric);
    const assessment = (a.submission && a.submission.rubric_assessment) || {};
    const settings = a.rubric_settings || {};
    const rows = criteria.map((c) => {
      const mark = assessment[c.id] || {};
      const rating = present(c.ratings).find((r) => mark.rating_id != null && String(r.id) === String(mark.rating_id));
      return {
        title: c.description || '评分项',
        about: toText(c.long_description),
        max: numberOrNull(c.points),
        points: numberOrNull(mark.points),
        rating: (rating && rating.description) || '',
        comment: String(mark.comments || '').trim(),
        counts: !c.ignore_for_scoring,
      };
    });
    // 老师临时加的、细则里没有的评分项
    const known = new Set(criteria.map((c) => String(c.id)));
    Object.entries(assessment).forEach(([id, mark]) => {
      if (known.has(id) || !mark || typeof mark !== 'object') return;
      rows.push({ title: mark.description || '评分项', about: '', max: null, points: numberOrNull(mark.points), rating: '', comment: String(mark.comments || '').trim(), counts: true });
    });
    if (!rows.length) return '';

    const assessed = rows.some((r) => r.points != null || r.rating || r.comment);
    const scored = rows.some((r) => r.points != null);
    const sum = (pick) => rows.reduce((total, r) => total + ((r.counts && pick(r)) || 0), 0);
    const max = settings.hide_points || settings.hide_score_total ? 0 : sum((r) => r.max); // 老师可以选不给学生看分数，或者不给看总分

    return `<section class="detail-section" data-key="rubric">
      <div class="detail-section-head">
        <h2>${assessed ? '评分细则' : '评分标准'}</h2>
        ${max > 0 ? `<span class="detail-section-meta">${scored ? `<b>${esc(formatScore(sum((r) => r.points)))}</b> / ${esc(formatScore(max))} 分` : `共 ${esc(formatScore(max))} 分`}</span>` : ''}
      </div>
      <div class="card list rubric-list">
        ${rows.map((r) => {
          let score = '';
          if (settings.hide_points) score = '';
          else if (r.points != null) score = `<b>${esc(formatScore(r.points))}</b>${r.max != null ? `<small> / ${esc(formatScore(r.max))}</small>` : ''}`;
          else if (r.max != null) score = `<small>满分 ${esc(formatScore(r.max))}</small>`;
          const about = assessed ? '' : r.about;
          return `<div class="rubric-row">
            <div class="rubric-top"><span class="rubric-title">${esc(r.title)}</span><span class="rubric-score">${score}</span></div>
            ${score && r.max > 0 && r.points != null ? `<span class="bar rubric-bar"><span style="width:${clampPct((r.points / r.max) * 100)}%"></span></span>` : ''}
            ${r.rating || r.comment || about ? `<div class="rubric-sub">
              ${r.rating ? chip('muted', r.rating) : ''}
              ${r.comment ? `<p class="rubric-comment">${esc(r.comment)}</p>` : ''}
              ${about ? `<p class="rubric-desc">${esc(about)}</p>` : ''}
            </div>` : ''}
          </div>`;
        }).join('')}
      </div>
    </section>`;
  }

  function commentsHtml(sub) {
    const me = peek(DATA.profile);
    const comments = present(sub.submission_comments).map((c) => {
      const media = c.media_comment && linkHref(c.media_comment.url);
      return {
        id: c.id,
        author: c.author_name || (c.author && c.author.display_name) || '老师',
        mine: !!me && c.author_id != null && String(c.author_id) === String(me.id),
        at: fmtDateTime(c.created_at),
        // 录音、录像评语的文字部分只是一句固定的英文，换成能点的链接
        text: media ? '' : String(c.comment || '').trim(),
        files: [
          ...(media ? [{ name: `${c.media_comment.media_type === 'video' ? '录像' : '录音'}评语`, attrs: fileAttrs(media) }] : []),
          ...present(c.attachments).map((f) => ({ name: f.display_name || f.filename || '附件', attrs: fileAttrs(f.url) })),
        ],
      };
    }).filter((c) => c.text || c.files.length);
    if (!comments.length) return '';

    return `<section class="detail-section" data-key="comments">
      <div class="detail-section-head">
        <h2>${comments.some((c) => c.mine) ? '评语与留言' : '老师评语'}</h2>
        <span class="detail-section-meta">${comments.length} 条</span>
      </div>
      <div class="card list comment-list">
        ${comments.map((c) => `<div class="comment-item">
          <div class="comment-head">
            <b class="comment-author">${esc(c.author)}${c.mine ? '（我）' : ''}</b>
            ${c.at ? `<span class="comment-time">${esc(c.at)}</span>` : ''}
          </div>
          ${c.text ? `<p class="comment-body">${esc(c.text)}</p>` : ''}
          ${c.files.length ? `<div class="comment-atts">${c.files.map((f) => (f.attrs
            ? `<a class="comment-att" ${f.attrs}>${icon('file')}<span>${esc(f.name)}</span>${icon('download')}</a>`
            : `<span class="comment-att">${icon('file')}<span>${esc(f.name)}</span></span>`)).join('')}</div>` : ''}
        </div>`).join('')}
      </div>
    </section>`;
  }

  /* ---------- 页面、课程主页、公告 ---------- */

  const updatedAt = (page) => (page.updated_at ? `<p class="detail-meta">${icon('clock')} 更新于 ${esc(fmtDateTime(page.updated_at))}</p>` : '');

  function pageDetail({ params: [courseId, slug], use }) {
    const res = use(DATA.page(courseId, slug));
    const p = res.data || {};
    return {
      title: p.title || '课程页面',
      href: canvasHref(p.html_url || `/courses/${courseId}/pages/${encodeURIComponent(slug)}`),
      html: staleNote(res) + show(res, () => `
        <p class="eyebrow">${icon('page')} 课程页面</p>
        <h1 tabindex="-1">${esc(p.title || '课程页面')}</h1>
        ${updatedAt(p)}
        ${lockNote(p, '内容')}
        ${p.body || !p.locked_for_user ? richText(p.body, courseId, '这一页还没有内容。') : ''}`, 'panel'),
    };
  }

  function frontDetail({ params: [courseId], use }) {
    const res = use(DATA.front(courseId));
    const course = findCourse(courseId);
    const name = course ? splitCourseTitle(course).name : '课程主页';
    const href = canvasHref(`/courses/${courseId}`);
    const none = `<p class="eyebrow">${icon('home')} 课程主页</p><h1 tabindex="-1">${esc(name)}</h1>
      ${emptyState('home', '这门课没有主页内容', '老师可能把内容放在模块里', `<a class="btn" href="${tabHref(courseId, 'modules')}">去看模块</a>`)}`;
    // 没设主页时 Canvas 回 404；断网、限流是另一回事，要照实说
    if (res.data === undefined && res.error && res.error.kind === 'notfound') return { title: '课程主页', href, html: none };
    return {
      title: (res.data && res.data.title) || '课程主页',
      href,
      html: staleNote(res) + show(res, (p) => (p.body ? `
        <p class="eyebrow">${icon('home')} 课程主页</p>
        <h1 tabindex="-1">${esc(p.title || name)}</h1>
        ${updatedAt(p)}
        ${richText(p.body, courseId, '')}` : none), 'panel'),
    };
  }

  const FROM_ANNOUNCEMENTS = new Set(['today', 'feed', 'announcements', 'overview']);

  function announcementDetail({ params: [courseId, id], query, use }) {
    const listed = [...(peek(DATA.announcements(courseId)) || []), ...(peek(DATA.feed) || [])].find((a) => String(a.id) === id);
    const res = listed ? { data: listed } : use(DATA.topic(courseId, id));
    const a = normalizeAnnouncement(res.data || {}, courseId);
    // 模块里的讨论也从这里打开，和公告是同一种东西，只是能回复。
    // is_announcement 不在 Canvas 的文档里，没给的话看是从哪里点进来的：公告栏目里找不到的，多半是讨论
    const { is_announcement: flag, assignment_id: assignmentId } = res.data || {};
    const discussion = !!res.data && !listed && (typeof flag === 'boolean' ? !flag : !FROM_ANNOUNCEMENTS.has(query.get('from')));
    const kind = discussion ? '讨论' : '公告';
    const replies = discussion && Number(res.data.discussion_subentry_count);
    const graded = discussion && assignmentId != null ? cachedAssignment(courseId, assignmentId) || res.data.assignment : null;
    const href = canvasHref(a.htmlUrl || `/courses/${courseId}/discussion_topics/${id}`);
    return {
      title: res.data ? a.title : kind,
      href,
      html: staleNote(res) + show(res, (raw) => `
        <p class="eyebrow">${icon(discussion ? 'chat' : 'megaphone')} ${kind}</p>
        <h1 tabindex="-1">${esc(a.title)}</h1>
        <p class="detail-meta">${a.author ? `${icon('user')} ${esc(a.author)} · ` : ''}${esc(fmtDateTime(a.postedAt))}</p>
        ${graded ? `<div class="card list attach-list">${assignmentRow({ ...graded, name: '这个讨论计分' }, { id: courseId }, 'modules')}</div>` : ''}
        ${lockNote(raw, '内容')}
        ${a.message || !raw.locked_for_user ? richText(a.message, courseId, '没有正文。') : ''}
        ${fileList(raw.attachments)}
        ${discussion ? `<div class="panel-cta"><a class="btn btn-primary btn-block" href="${esc(href)}" target="_blank" rel="noopener">${replies ? `在 Canvas 中看 ${replies} 条回复` : '在 Canvas 中参与讨论'} ${icon('external')}</a></div>` : ''}`, 'panel'),
    };
  }

  /* ============================ 弹层：搜索、切换课程 ============================ */

  /** 弹层盖住页面时，底下的内容不该再被 Tab 键和读屏软件碰到 */
  function updateInert() {
    const covered = !palette.hidden || !sheet.hidden;
    const modal = detail.open && !dockQuery.matches;
    shell.inert = covered || modal;
    tabbar.inert = covered || modal;
    panel.inert = covered;
    panel.setAttribute('aria-modal', String(modal));
  }

  let focusBefore = null;
  let closeWatcher = null;

  function openOverlay(el, html) {
    closeOverlays();
    focusBefore = document.activeElement;
    el.innerHTML = html;
    el.hidden = false;
    updateInert();
    // 安卓的返回键、返回手势：先关弹层，而不是直接退到上一页
    if (window.CloseWatcher) {
      closeWatcher = new window.CloseWatcher();
      closeWatcher.addEventListener('close', closeOverlays);
    }
  }

  function closeOverlays() {
    if (palette.hidden && sheet.hidden) return;
    if (closeWatcher) closeWatcher.destroy();
    closeWatcher = null;
    [palette, sheet].forEach((el) => {
      el.hidden = true;
      el.innerHTML = '';
    });
    updateInert();
    if (focusBefore && focusBefore.isConnected) focusBefore.focus({ preventScroll: true });
    focusBefore = null;
  }

  /* ---------- 搜索 ---------- */

  let hits = { word: '', items: [], index: 0 };
  let searchMemo = { stamp: -1, items: [] };

  /** 能搜的全部内容。数据没变就不重新整理，打字才不会卡 */
  function searchItems() {
    if (searchMemo.stamp === dataVersion) return searchMemo.items;
    const out = [];
    const seen = new Set();
    const now = Date.now();
    const add = (item) => {
      const key = item.href || item.outside || `file:${item.file}`;
      if (seen.has(key)) return;
      seen.add(key);
      const text = `${item.title} ${item.sub || ''} ${item.keywords || ''}`.toLowerCase();
      out.push({ rank: 0, ...item, key, text, dense: text.replace(/\s+/g, '') });
    };
    const inCourse = (id, rest) => {
      const course = findCourse(id);
      return [course && courseCode(course), rest].filter(Boolean).join(' · ');
    };
    const addAssignment = (courseId, id, title, dueAt, due) => {
      const at = parseDate(dueAt);
      // 同样匹配时：快截止的在前，过去的按远近往后排
      const rank = !at ? 3e13 : at >= now ? at - now : 1e13 + (now - at);
      add({ group: '作业', title, sub: inCourse(courseId, due.label), icon: 'pen', href: `#/course/${courseId}/a/${id}`, color: colorOf(courseId), rank });
    };
    const addAnnouncement = (a) => add({
      group: '公告', title: a.title, sub: inCourse(a.courseId, fmtRelative(a.postedAt)), icon: 'megaphone', href: `#/course/${a.courseId}/ann/${a.id}`,
      color: colorOf(a.courseId), rank: now - (parseDate(a.postedAt) || 0),
    });

    NAV.forEach(([, label, ic, href]) => add({ group: '跳转', title: label, icon: ic, href }));
    add({ group: '跳转', title: '设置', sub: '外观、缓存、退出登录', icon: 'settings', href: '#/me' });
    courses().forEach((c) => add({ group: '课程', title: splitCourseTitle(c).name, sub: courseCode(c), icon: 'book', href: `#/course/${c.id}`, color: colorOf(c.id), keywords: c.name }));
    courses().forEach((c) => {
      peekList(DATA.assignments(c.id)).forEach((a) => addAssignment(c.id, a.id, a.name, a.due_at, dueMeta(a.due_at, { done: submissionState(a.submission).done })));
      peekList(DATA.announcements(c.id)).forEach((a) => addAnnouncement(normalizeAnnouncement(a, c.id)));
      peekList(DATA.modules(c.id)).forEach((m) => present(m.items).forEach((item) => {
        const type = String(item.type || '').toLowerCase();
        if (!item.title || type === 'subheader' || type === 'assignment') return;
        const target = moduleTarget(item, c);
        const outside = linkHref(type === 'externalurl' ? item.external_url || item.html_url : item.html_url);
        if (!target && !outside) return;
        add({
          group: '资料', title: item.title, sub: inCourse(c.id, m.name), icon: (MODULE_TYPES[type] || ['', 'link'])[1], color: colorOf(c.id),
          file: target && target.file, href: target && target.route, outside,
        });
      }));
    });
    (agendaNow() || []).forEach((i) => { if (i.href) addAssignment(i.courseId, i.assignmentId, i.title, i.dueAt, i.due); });
    feedItems().forEach(addAnnouncement);
    searchMemo = { stamp: dataVersion, items: out };
    return out;
  }

  const GROUP_WEIGHT = { 跳转: 0, 课程: 0.1, 作业: 0.2, 公告: 0.3, 资料: 0.4 };

  function searchFor(word) {
    const items = searchItems();
    if (!word) return items.filter((x) => x.group === '跳转' || x.group === '课程');
    const terms = word.split(/\s+/);
    return items
      .filter((x) => terms.every((t) => x.text.includes(t) || x.dense.includes(t)))
      .map((x) => {
        const title = String(x.title).toLowerCase();
        return { x, score: (title.startsWith(word) ? 0 : title.includes(word) ? 1 : 2) + GROUP_WEIGHT[x.group] };
      })
      .sort((a, b) => a.score - b.score || a.x.rank - b.x.rank)
      .slice(0, 40)
      .map((r) => r.x);
  }

  function openPalette() {
    if (!API.isConfigured()) return;
    hits = { word: '', items: [], index: 0 };
    openOverlay(palette, `
      <div class="palette-scrim" data-action="overlay-close"></div>
      <div class="palette-box" role="dialog" aria-modal="true" aria-label="搜索">
        <label class="palette-input">${icon('search')}
          <input id="palette-input" type="search" role="combobox" aria-expanded="true" aria-controls="palette-results" aria-autocomplete="list" aria-label="搜索课程、作业、公告、资料"
            placeholder="搜索课程、作业、公告、资料…" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go">
          <button class="icon-btn" data-action="overlay-close" type="button" aria-label="关闭">${icon('close')}</button>
        </label>
        <div class="palette-results" id="palette-results" role="listbox" aria-label="搜索结果"></div>
        <p class="palette-foot" id="palette-foot"></p>
      </div>`);
    // 还没看过的课，趁现在把作业和模块取回来，不然搜不到
    if (navigator.onLine !== false && !API.isRateLow()) {
      courses().forEach((c) => [DATA.modules(c.id), DATA.assignments(c.id)].forEach((source) => store.use(source)));
    }
    runSearch();
    $('#palette-input').focus();
  }

  function runSearch() {
    const input = $('#palette-input');
    if (!input) return;
    const word = input.value.trim().toLowerCase();
    // 数据补进来重算结果时，选中的还是原来那一项
    const chosen = word === hits.word && hits.items[hits.index];
    const items = searchFor(word);
    hits = { word, items, index: Math.max(0, chosen ? items.findIndex((x) => x.key === chosen.key) : 0) };
    paintHits();
  }

  function paintHits() {
    const { items, index, word } = hits;
    const loading = courses().some((c) => [DATA.assignments(c.id), DATA.modules(c.id)].some((source) => store.status(source.key).loading));
    let group = '';
    patch($('#palette-results'), items.length ? items.map((x, i) => {
      const head = x.group !== group ? `<p class="pr-group" role="presentation">${esc((group = x.group))}</p>` : '';
      return `${head}<button class="pr-item ${i === index ? 'on' : ''}" id="pr-${i}" role="option" aria-selected="${i === index}" tabindex="-1" data-action="palette-pick" data-index="${i}" type="button" ${x.color ? `style="--c:${x.color}"` : ''}>
        <span class="pr-ico ${x.color ? 'tinted' : ''}">${icon(x.icon)}</span>
        <span class="row-main"><span class="row-title">${esc(x.title)}</span>${x.sub ? `<span class="row-meta"><span>${esc(x.sub)}</span></span>` : ''}</span>
        ${x.file ? icon('download', 'row-arrow') : x.href ? '' : icon('external', 'row-arrow')}
      </button>`;
    }).join('') : `<p class="empty-inline">${loading ? '正在找…' : `没有找到「${esc(word)}」`}</p>`);
    patch($('#palette-foot'), loading ? '有的课程还在加载，结果会自动补上' : '搜索范围：课程、作业、公告、模块里的资料 · <kbd>↑</kbd><kbd>↓</kbd> 选择 · <kbd>Enter</kbd> 打开');
    const input = $('#palette-input');
    if (items.length) input.setAttribute('aria-activedescendant', `pr-${index}`);
    else input.removeAttribute('aria-activedescendant');
  }

  function moveHit(step) {
    const n = hits.items.length;
    if (!n) return;
    hits.index = (hits.index + step + n) % n;
    paintHits();
    $(`#pr-${hits.index}`).scrollIntoView({ block: 'nearest' });
  }

  function chooseHit(i) {
    const x = hits.items[i];
    if (!x) return;
    closeOverlays();
    if (x.file) downloadCanvasFile(x.file, x.title, x.outside);
    else if (x.href) go(x.href);
    else window.open(x.outside, '_blank', 'noopener');
  }

  /* ---------- 切换课程 ---------- */

  function openCourseSheet() {
    const tab = base.courseId ? courseTab(base.query) : 'overview';
    openOverlay(sheet, `
      <div class="sheet-scrim" data-action="overlay-close"></div>
      <div class="sheet-box" role="dialog" aria-modal="true" aria-label="切换课程">
        <div class="sheet-grip"></div>
        <div class="sheet-head"><h2>切换课程</h2><button class="icon-btn" data-action="overlay-close" type="button" aria-label="关闭">${icon('close')}</button></div>
        <div class="sheet-list" id="sheet-courses">
          ${courses().map((c) => {
            const current = String(c.id) === base.courseId;
            return `<a class="row" data-course="${esc(c.id)}" href="${tabHref(c.id, tab)}" ${current ? 'aria-current="true"' : ''}>
              <span class="dot" style="--c:${colorOf(c.id)}"></span>
              <span class="row-main"><span class="row-title">${esc(splitCourseTitle(c).name)}</span><span class="row-meta"><span>${esc(courseCode(c))}</span></span></span>
              ${current ? icon('tick', 'row-arrow') : ''}
            </a>`;
          }).join('')}
        </div>
      </div>`);
    const first = $('[aria-current="true"]', sheet) || $('a', sheet);
    if (first) first.focus();
  }

  /* ============================ 全局事件 ============================ */

  /** 回到来的那一页；直接打开的没有来处，就去 fallback */
  function goBack(fallback = '#/home') {
    const from = history.state && history.state.canvasLiteFrom;
    if (from && !isDetailHash(from)) history.back();
    else go(fallback, { replace: true });
  }

  function panelBack() {
    if (history.state && history.state.canvasLiteFrom) history.back();
    else go(base.hash || '#/home', { replace: true });
  }

  function panelClose() {
    if (history.state && history.state.canvasLiteFrom === base.hash) history.back();
    else go(base.hash || '#/home');
  }

  function setTheme(theme) {
    API.setConfig({ theme });
    applyTheme();
    if (API.isConfigured()) paintBase();
  }

  /** 点击 data-action 元素时做什么；参数是被点的元素 */
  const ACTIONS = {
    back: (el) => goBack(el.dataset.fallback),
    'panel-back': panelBack,
    'panel-close': panelClose,
    refresh: (el) => refreshArea(panel.contains(el) ? detail : base),
    retry: (el) => refreshArea(panel.contains(el) ? detail : base, { failedOnly: true }),
    'scroll-to': (el) => {
      const id = decodePart((el.getAttribute('href') || '').slice(1));
      const target = id && document.getElementById(id);
      if (target) target.scrollIntoView({ behavior: smooth(), block: 'start' });
      else if (!id.startsWith('rt-')) toast(id === 'agenda-overdue' ? '没有逾期的' : '这一天没有要交的');
    },
    search: openPalette,
    'overlay-close': closeOverlays,
    'palette-pick': (el) => chooseHit(Number(el.dataset.index)),
    'switch-course': openCourseSheet,
    'toggle-token': (el) => {
      const input = $('#f-token');
      const reveal = input.type === 'password';
      input.type = reveal ? 'text' : 'password';
      el.setAttribute('aria-pressed', String(reveal));
      input.focus();
    },
    theme: (el) => setTheme(el.dataset.value),
    'cycle-theme': () => {
      const order = ['auto', 'light', 'dark'];
      const next = order[(order.indexOf(config.theme) + 1) % order.length];
      setTheme(next);
      toast({ auto: '外观：跟随系统', light: '外观：浅色', dark: '外观：深色' }[next]);
    },
    'copy-ics': async () => {
      const done = await copyText(calendarFeedUrl(peek(DATA.profile)));
      toast(done ? '订阅链接已复制' : '复制失败，长按上面的地址手动复制', done ? 'ok' : 'danger');
    },
    'mark-all-read': () => {
      markSeen(feedItems().map((a) => a.id));
      paintBase();
      toast('已全部标为已读', 'ok');
    },
    'modules-toggle': () => {
      const modules = $$('#course-body details.module');
      const open = modules.some((d) => !d.open);
      modules.forEach((d) => { d.open = open; });
    },
    'download-file': async (el) => {
      el.disabled = true;
      await downloadCanvasFile(el.dataset.file, el.dataset.name, el.dataset.href);
      el.disabled = false;
    },
    'hard-reload': async () => {
      // 没网时把离线文件删掉，就再也打不开了
      if (navigator.onLine === false) return void toast('现在离线，联网后再更新', 'danger');
      try {
        if (window.caches) await Promise.all((await caches.keys()).filter((key) => key.startsWith('canvas-lite-')).map((key) => caches.delete(key)));
        if (navigator.serviceWorker) await Promise.all((await navigator.serviceWorker.getRegistrations()).map((reg) => reg.unregister()));
      } catch (e) { /* 忽略 */ }
      location.reload();
      return undefined;
    },
    'clear-cache': () => {
      if (navigator.onLine === false) return void toast('现在离线，清掉就什么都看不到了，联网后再清', 'danger');
      store.clear();
      state.feedIds = null;
      paintBase({ renew: true });
      if (detail.open) paintDetail({ renew: true });
      toast('本地缓存已清除', 'ok');
      return undefined;
    },
    logout,
  };

  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    const target = event.target.closest('[data-action]');
    if (target) {
      const action = ACTIONS[target.dataset.action];
      if (!action) return; // 复选框走 change 事件
      event.preventDefault();
      action(target);
      return;
    }

    // 站内路由链接：统一走 pushState，保证「返回」逻辑一致
    const link = event.target.closest('a[href^="#/"], a[data-internal]');
    if (!link || link.target) return;
    event.preventDefault();
    if (!link.dataset.internal) return void go(link.getAttribute('href'), { replace: link.hasAttribute('data-replace-route') });
    const { kind, course, slug, id, tab, module } = link.dataset;
    if (kind === 'file') downloadCanvasFile(id, link.textContent.trim(), link.href);
    else go(routeFor({ kind, courseId: course, slug, id, tab, moduleId: module }) || '#/home');
  });

  document.addEventListener('change', (event) => {
    if (!event.target.matches('[data-action="toggle-done"]')) return;
    savePrefs({ hideDone: event.target.checked });
    paintBase();
  });

  document.addEventListener('input', (event) => {
    if (event.target.id === 'palette-input') runSearch();
    else if (event.target.id === 'f-base') syncTokenLink();
    else if (event.target.id === 'course-search') {
      state.courseFilter = event.target.value;
      paintBase();
    }
  });

  // 这两种事件不冒泡，要在捕获阶段听
  document.addEventListener('toggle', (event) => {
    if (event.target.matches('details.module')) openModules.set(event.target.id.replace('module-', ''), event.target.open);
  }, true);
  document.addEventListener('error', ({ target: el }) => {
    if (!el.matches) return;
    if (el.matches('.rich-text img')) retryImage(el);
    if (!el.matches('.avatar-img') || badAvatars.has(el.src)) return;
    badAvatars.add(el.src);
    paintBase();
  }, true);

  const retried = new WeakSet();

  /** 老师插的图片打不开：要登录 Canvas 才看得到的话，换成临时签名的地址再试，一张只试一次 */
  async function retryImage(img) {
    const target = API.needsLogin(img.src) ? internalTarget(img.src, API.canvasOrigin()) : null;
    if (!target || target.kind !== 'file' || retried.has(img)) return;
    retried.add(img);
    const url = linkHref(await API.signedUrl(target.id).catch(() => ''));
    if (url) img.src = url;
  }

  document.addEventListener('submit', (event) => {
    if (event.target.id !== 'setup-form') return;
    event.preventDefault();
    submitSetup();
  });

  // 按下课程链接时就开始拿作业，松手时数据多半已经到了
  document.addEventListener('pointerdown', (event) => {
    const link = event.target.closest('a[href^="#/course/"]');
    const m = link && link.getAttribute('href').match(/#\/course\/(\d+)/);
    if (m && API.isConfigured()) store.prefetch(DATA.assignments(m[1]));
  }, { passive: true });

  scrim.addEventListener('click', panelClose);

  document.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229) return; // 中文输入法选字时的回车、方向键不算
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName) || event.target.isContentEditable;
    const run = (action) => {
      event.preventDefault();
      action();
    };
    if (/^k$/i.test(event.key) && (event.metaKey || event.ctrlKey)) return void run(palette.hidden ? openPalette : closeOverlays);
    if (event.key === '/' && !typing && palette.hidden) return void run(openPalette);
    if (event.key === 'Escape') {
      if (!palette.hidden || !sheet.hidden) run(closeOverlays);
      else if (detail.open) run(panelClose);
      return undefined;
    }
    if (event.target.id !== 'palette-input') return undefined;
    if (event.key === 'ArrowDown') run(() => moveHit(1));
    else if (event.key === 'ArrowUp') run(() => moveHit(-1));
    else if (event.key === 'Enter') run(() => chooseHit(hits.index));
    return undefined;
  });

  if (dockQuery.addEventListener) {
    dockQuery.addEventListener('change', () => {
      if (!detail.open) return;
      root.classList.toggle('panel-dock', dockQuery.matches);
      scrim.hidden = dockQuery.matches;
      updateInert();
    });
  }

  $('.skip-link').addEventListener('click', (event) => {
    event.preventDefault();
    app.focus();
  });

  /* ---------- 前后台、网络、多个标签页 ---------- */

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return void applyUpdate();
    checkUpdate(); // 装到桌面的应用能在后台待好几天，回来时看看有没有新版本
    renewVisible();
  });

  window.addEventListener('online', () => {
    root.classList.remove('is-offline');
    badAvatars.clear();
    toast('网络已恢复', 'ok');
    store.forgiveNetwork();
    renewVisible();
  });
  window.addEventListener('offline', () => {
    root.classList.add('is-offline');
    toast('当前离线，显示上次的数据');
  });

  // 每分钟重画一次，「2 小时后」「24 小时内」这类字样才不会停在打开的那一刻；每 5 分钟顺便更新数据
  let minutes = 0;
  setInterval(() => {
    minutes += 1;
    if (document.hidden || !API.isConfigured()) return;
    if (minutes % 5 === 0) return void renewVisible();
    paintBase();
    if (detail.open) paintDetail();
  }, MIN);

  // 在另一个标签页退出登录或换了账号：这边跟着变，否则这边会把旧令牌又写回去
  window.addEventListener('storage', (event) => {
    if (event.key === SEEN_KEY) { // 那边看过的公告，这边也不再算未读
      state.seen = loadSeen();
      return void paintBase();
    }
    if (event.key !== null && event.key !== API.CONFIG_KEY) return;
    const account = () => `${config.baseUrl}|${config.token}`;
    const before = account();
    API.loadConfig();
    applyTheme();
    if (account() === before) return;
    API.cancelAll();
    store.reset();
    Object.assign(state, { feedIds: null, setupNotice: '' });
    Object.assign(base, { hash: null, view: null });
    render();
  });

  /* ============================ 主题 / 启动 ============================ */

  const darkQuery = media('(prefers-color-scheme: dark)');

  function applyTheme() {
    const dark = config.theme === 'dark' || (config.theme !== 'light' && darkQuery.matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    $('meta[name="theme-color"]').setAttribute('content', dark ? '#0d1017' : '#f4f5f8');
  }

  if (darkQuery.addEventListener) darkQuery.addEventListener('change', applyTheme);

  // 2.4 以前的缓存格式不一样，用不上了，删掉腾地方
  try {
    ['canvas-lite.cache.v3', 'canvas-lite.cache.v2', 'canvas-lite.snapshot.v1'].forEach((key) => localStorage.removeItem(key));
  } catch (e) { /* 忽略 */ }

  /* ---------- 应用更新 ---------- */

  // 应用文件存在本机（sw.js），打开时不等网络。新版本在后台下载好、换上去以后，要刷新一次才用得上：
  // 刚打开还没动过，或者切到后台时悄悄刷新；正用着的时候不打断。
  const update = { ready: false, checkedAt: 0 };

  function applyUpdate() {
    if (!update.ready) return;
    const justOpened = !state.touched && performance.now() < 15000;
    // 登录页填到一半常常要切出去复制令牌，不能趁那时候刷新
    if (!justOpened && !(document.hidden && base.view !== setupView)) return;
    try {
      const last = Number(sessionStorage.getItem(UPDATED_KEY)) || 0;
      if (Date.now() - last < MIN) return; // 万一服务器每次给的都不一样，别没完没了地刷新
      sessionStorage.setItem(UPDATED_KEY, String(Date.now()));
    } catch (e) { return; }
    location.reload();
  }

  async function checkUpdate() {
    if (!navigator.serviceWorker || Date.now() - update.checkedAt < 60 * MIN) return;
    update.checkedAt = Date.now();
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update();
    } catch (e) { /* 没网，下次再说 */ }
  }

  if (navigator.serviceWorker) {
    let controlled = !!navigator.serviceWorker.controller; // 第一次安装不算更新
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      update.ready = controlled;
      controlled = true;
      if (update.ready && base.view === meView) paintBase();
      applyUpdate();
    });
    window.addEventListener('load', () => {
      update.checkedAt = Date.now(); // 注册的时候浏览器自己会检查一遍
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => { /* 离线能力可选 */ });
    });
  }

  applyTheme();
  root.classList.toggle('is-offline', navigator.onLine === false);
  adoptEntry();
  render(scrollMemo.get(state.entry));
})();
