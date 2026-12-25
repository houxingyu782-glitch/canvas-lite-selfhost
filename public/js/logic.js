/* Canvas Lite · 纯逻辑
 * 时间、提交状态、课程标题、「今天」时间线的合并。只算不画：不碰页面、不发请求，
 * 所以能在 Node 里直接测（test/logic.test.mjs），时区和夏令时也测得到。
 * 挂在 window.CanvasLogic（Node 测试里是 globalThis.CanvasLogic）。
 *
 * 需要「现在」的函数都能传 now 进来，不传就用当前时间。
 */
(function (global) {
  'use strict';

  const HOUR = 3600000;
  const DAY = 24 * HOUR;

  /* ---------- 时间 ---------- */

  const DATE_FMT = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' });
  // 用 hourCycle 而不是 hour12:false：后者在一些浏览器上会把零点写成 24:00
  const TIME_FMT = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const WEEK_FMT = new Intl.DateTimeFormat('zh-CN', { weekday: 'short' });

  function parseDate(value) {
    if (!value) return null;
    const d = value instanceof Date ? value : new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  /** 排序用的时间数字；没写时间或者写坏了，就当成 missing */
  function timeOf(value, missing = 0) {
    const d = parseDate(value);
    return d ? d.getTime() : missing;
  }

  /** 某天的零点，再往后数 n 天。夏令时切换那天不是 24 小时，所以按日历加，不能加毫秒 */
  function addDays(d, n) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  }

  function startOfDay(d) {
    return addDays(d, 0);
  }

  function dayDiff(d, from) {
    return Math.round((startOfDay(d) - startOfDay(from || new Date())) / DAY);
  }

  const pad = (n) => String(n).padStart(2, '0');

  /** Canvas 的列表偶尔缺着、混着空值；不管哪种都当成「没有这一项」，别让整页崩掉 */
  const present = (list) => (Array.isArray(list) ? list.filter((x) => x != null) : []);

  function dayKey(d) {
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  }

  /** 今天往后数 offset 天的日期，写成 2026-12-25（给 Canvas 接口用） */
  function isoDay(offset, now) {
    const d = addDays(now || new Date(), offset);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  /** 3/5；不是今年、又离得远的才带上年份 2025/3/5。年底看下个月的事，1/5 不会认错 */
  function fmtDate(value, now) {
    const d = parseDate(value);
    if (!d) return '';
    const ref = now || new Date();
    const near = d.getFullYear() === ref.getFullYear() || Math.abs(dayDiff(d, ref)) < 180;
    return `${near ? '' : `${d.getFullYear()}/`}${DATE_FMT.format(d)}`;
  }

  function fmtTime(value) {
    const d = parseDate(value);
    return d ? TIME_FMT.format(d) : '';
  }

  function fmtWeek(value) {
    const d = parseDate(value);
    return d ? WEEK_FMT.format(d) : '';
  }

  function fmtDateTime(value, now) {
    const d = parseDate(value);
    return d ? `${fmtDate(d, now)} ${WEEK_FMT.format(d)} ${TIME_FMT.format(d)}` : '';
  }

  function fmtRelative(value, now) {
    const d = parseDate(value);
    if (!d) return '';
    const ref = now || new Date();
    const diff = d.getTime() - ref.getTime();
    const mins = Math.round(Math.abs(diff) / 60000);
    if (mins < 1) return '刚刚';
    if (mins < 60) return diff > 0 ? `${mins} 分钟后` : `${mins} 分钟前`;
    const hours = Math.round(mins / 60);
    if (hours < 24) return diff > 0 ? `${hours} 小时后` : `${hours} 小时前`;
    const days = Math.round(hours / 24);
    if (days < 30) return diff > 0 ? `${days} 天后` : `${days} 天前`;
    return fmtDate(d, ref);
  }

  /** 数据是什么时候拿到的：今天只写时间，更早的写清楚是哪天 */
  function fmtStamp(value, now) {
    const d = parseDate(value);
    if (!d) return '';
    const gap = dayDiff(d, now);
    if (gap === 0) return TIME_FMT.format(d);
    if (gap === -1) return `昨天 ${TIME_FMT.format(d)}`;
    return `${fmtDate(d, now)} ${TIME_FMT.format(d)}`;
  }

  function dayTitle(d, now) {
    const gap = dayDiff(d, now);
    const date = fmtDate(d, now);
    const main = { 0: '今天', 1: '明天', 2: '后天' }[gap];
    return main ? { main, sub: `${date} ${WEEK_FMT.format(d)}` } : { main: WEEK_FMT.format(d), sub: date };
  }

  /** 截止时间的紧凑展示 + 颜色语义
   *  done：已经交了；neutral：过期了也不报警（Canvas 不知道交没交）；allDay：全天日程 */
  function dueMeta(value, options) {
    const { done = false, neutral = false, allDay = false, now = new Date() } = options || {};
    const d = parseDate(value);
    if (!d) return { label: '无截止时间', short: '—', tone: 'muted', overdue: false, soon: false, date: null, full: '' };
    const gap = dayDiff(d, now);
    const time = allDay ? '全天' : TIME_FMT.format(d);
    const full = allDay ? `${fmtDate(d, now)} ${WEEK_FMT.format(d)} 全天` : fmtDateTime(d, now);
    if (d < now && !(allDay && gap === 0)) {
      let label;
      if (gap === 0) label = `今天 ${time} 已截止`;
      else if (gap === -1) label = `昨天 ${time} 已截止`;
      else if (gap > -7) label = `已截止 ${-gap} 天`;
      else label = `${fmtDate(d, now)} 已截止`;
      return { label, short: time, tone: done || neutral ? 'muted' : 'danger', overdue: true, soon: false, date: d, full };
    }
    const hours = (d - now) / HOUR;
    const soon = hours < 24;
    const tone = done ? 'muted' : soon ? 'danger' : gap <= 1 ? 'warn' : 'normal';
    const common = { tone, overdue: false, soon, date: d, full };
    if (gap === 0) return { label: `今天 ${time}`, short: time, ...common };
    if (gap === 1) return { label: `明天 ${time}`, short: time, ...common };
    if (gap < 7) return { label: `${WEEK_FMT.format(d)} ${time}`, short: time, ...common };
    return { label: `${fmtDate(d, now)} ${time}`, short: fmtDate(d, now), ...common };
  }

  /** 学校时区的钟点和本机是不是一样。两边夏令时可能不同步，所以半年后也比一次 */
  function sameClock(zone, now) {
    const ref = now || new Date();
    const show = (d, timeZone) => new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', day: 'numeric', hour: 'numeric', minute: 'numeric' }).format(d);
    try {
      return [ref, addDays(ref, 182)].every((d) => show(d, zone) === show(d));
    } catch (e) {
      return true; // 浏览器不认识这个时区名，就不拿它说事
    }
  }

  function greeting(now) {
    const hour = (now || new Date()).getHours();
    if (hour < 6) return '夜深了';
    if (hour < 11) return '早上好';
    if (hour < 13) return '中午好';
    if (hour < 18) return '下午好';
    return '晚上好';
  }

  /* ---------- 提交状态 ---------- */

  function submissionState(sub) {
    if (!sub) return { label: '未提交', tone: 'muted', done: false };
    if (sub.excused) return { label: '已免交', tone: 'muted', done: true };
    if (sub.redo_request) return { label: '需重交', tone: 'warn', done: false, redo: true };
    const handedIn = sub.submitted === true || !!sub.submitted_at || sub.workflow_state === 'submitted' || sub.workflow_state === 'pending_review';
    // 学校开了「缺交自动记 0 分」时，没交的作业也会是「已评分」，要先认出缺交
    if (sub.missing && !handedIn && !(Number(sub.score) > 0)) return { label: '缺交', tone: 'danger', done: false, missing: true };
    if (sub.graded === true || sub.workflow_state === 'graded' || sub.score != null) return { label: '已评分', tone: 'ok', done: true };
    if (handedIn) return { label: '已提交', tone: 'info', done: true };
    return { label: '未提交', tone: 'muted', done: false };
  }

  /** 不看分数的成绩：「通过」「A−」「85%」；按分数打分的作业返回空 */
  function gradeLabel(a) {
    const grade = a && a.submission && a.submission.grade;
    if (grade == null || grade === '' || !a.grading_type || a.grading_type === 'points') return '';
    return { complete: '通过', incomplete: '未通过' }[grade] || String(grade);
  }

  const NO_ONLINE = new Set(['none', 'not_graded', 'on_paper', 'wiki_page']);

  /** 完全不用在线交的（纸质、无需提交）：过了截止时间就没有可做的事了 */
  function needsNothingOnline(types) {
    return Array.isArray(types) && types.length > 0 && types.every((t) => NO_ONLINE.has(t));
  }

  function isQuiz(a) {
    return !!(a && (a.is_quiz_assignment || a.is_quiz_lti_assignment || (a.submission_types || []).includes('online_quiz')));
  }

  /** 过了截止时间还没交，要不要报警（「逾期」），还是只提示一句「已截止」 */
  function isOverdue(sub, types) {
    if (sub && sub.redo_request) return true; // 老师退回要求重交，原截止时间过了也得处理
    if (sub && typeof sub.missing === 'boolean') return sub.missing; // Canvas 自己判断过了
    // 没判断的，看提交方式。纸质、无需提交、外部工具：交没交 Canvas 不一定知道，不报警
    const known = present(types);
    return !known.length || known.some((t) => !NO_ONLINE.has(t) && t !== 'external_tool');
  }

  /** 一份作业现在算什么状态：提交记录 + 截止时间 + 提交方式一起看 */
  function assignmentStatus(a, now) {
    const sub = a && a.submission;
    const st = submissionState(sub);
    if (st.missing) return { ...st, overdue: true, closed: false };
    const due = parseDate(a && a.due_at);
    const past = !!due && due < (now || new Date());
    // 学生的作业一定带着提交记录（没交也有一条「未提交」）。没有就是助教、旁听，自己不用交，别说「未提交」「逾期」
    if (!sub) return { label: past ? '已截止' : '', tone: 'muted', done: false, overdue: false, closed: past };
    if (st.done || st.redo || !past) return { ...st, overdue: false, closed: false };
    if (isOverdue(sub, a.submission_types)) return { label: '逾期', tone: 'danger', done: false, overdue: true, closed: false };
    return { label: '已截止', tone: 'muted', done: false, overdue: false, closed: true, offline: needsNothingOnline(a.submission_types) };
  }

  /* ---------- 课程 ---------- */

  function splitCourseTitle(course) {
    const { name: rawName, course_code: rawCode } = course || {};
    const name = String(rawName || '').trim() || '未命名课程';
    const code = String(rawCode || '').trim();
    if (code && name.startsWith(code)) {
      const rest = name.slice(code.length).replace(/^[\s:：·\-–—]+/, '');
      return { code, name: rest || name };
    }
    const m = name.match(/^([A-Z]{2,}[A-Z0-9 ]{0,8}\d{2,4}[A-Z]?)\s*[:：·\-–—]\s*(.+)$/);
    if (m) return { code: m[1], name: m[2] };

    // 形如 "AMME2262 AMME9262 Introduction to Thermal Engineering"
    const prefix = name.match(/^((?:[A-Z]{2,}\d{3,4}[A-Z]?)(?:\s+[A-Z]{2,}\d{3,4}[A-Z]?)*)\s+/);
    if (prefix && name.length - prefix[0].length > 4) {
      return { code: code || prefix[1], name: name.slice(prefix[0].length) };
    }
    return { code, name };
  }

  /** 前 n 个字。直接用 slice 会把表情、生僻字切成半个，变成乱码 */
  function firstChars(text, n) {
    return Array.from(String(text || '')).slice(0, n).join('');
  }

  /** 简短课程代码：「CS 101」「AMME2262」 */
  function courseCode(course) {
    if (!course) return '';
    const { code, name } = splitCourseTitle(course);
    if (code) {
      const first = code.split(/_|\s{2,}|\s(?=[A-Z]{2,}\d)/)[0];
      return firstChars(first || code, 14);
    }
    const m = name.match(/^[A-Z]{2,}\s?\d{3,4}[A-Z]?/);
    return m ? m[0] : firstChars(name, 10);
  }

  function courseGrade(course) {
    const enrollments = present(course && course.enrollments);
    const e = enrollments.find((x) => x.type === 'student' || x.role === 'StudentEnrollment') || enrollments[0] || {};
    const { current_score: score, current_grade: grade } = e.grades || {}; // 两种写法：平铺在选课记录上，或者收在 grades 里
    const num = parseFloat(e.computed_current_score != null ? e.computed_current_score : score);
    return { score: Number.isFinite(num) ? num : null, grade: e.computed_current_grade || grade || null };
  }

  /** 收藏在前，其余按名字排。被日期限制的课 Canvas 只给一个 id，点进去全是「没有权限」，直接不列 */
  function sortCourses(courses) {
    return present(courses)
      .filter((c) => c.id != null && !c.access_restricted_by_date)
      .sort((a, b) => !!b.is_favorite - !!a.is_favorite || String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'));
  }

  /** 每门课一个颜色编号：按课程编号挑，撞了就顺延到下一个没用过的。
   *  从小编号排起，以后新加的课不会让原来的课变色 */
  function courseColorIndex(courses, count) {
    const pick = (id) => {
      let hash = 0;
      for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) % 997;
      return hash % count;
    };
    const out = new Map();
    const used = new Set();
    const ids = present(courses).map((c) => String(c.id)).sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
    ids.forEach((id) => {
      let index = pick(id);
      for (let n = 1; n < count && used.has(index); n += 1) index = (index + 1) % count;
      used.add(index);
      out.set(id, index);
    });
    return out;
  }

  /** 页头写哪个学期：多数课所在的那个。没分学期的课 Canvas 会放进 Default Term，不算 */
  function currentTerm(courses) {
    const count = new Map();
    present(courses).forEach((c) => {
      const name = String((c.term && c.term.name) || '').trim();
      if (name && !/^default term$/i.test(name)) count.set(name, (count.get(name) || 0) + 1);
    });
    const [top] = Array.from(count).sort((a, b) => b[1] - a[1]);
    return top ? top[0] : '';
  }

  /** 一门课接下来要交的，按截止时间排。作业列表和时间线两边都看：
   *  列表最全，但可能是几分钟前的；只要有一边说交了就算交了 */
  function upcomingWork(courseId, assignments, agenda, now) {
    const ref = now || new Date();
    const map = new Map();
    present(assignments).forEach((a) => {
      if (parseDate(a.due_at) > ref) map.set(String(a.id), { title: a.name, dueAt: a.due_at, done: submissionState(a.submission).done });
    });
    present(agenda).forEach((item) => {
      if (String(item.courseId) !== String(courseId) || !item.actionable || !(parseDate(item.dueAt) > ref)) return;
      const key = item.assignmentId != null ? String(item.assignmentId) : `${item.type}:${item.title}:${item.dueAt}`;
      const known = map.get(key);
      if (known) known.done = known.done || item.done;
      else map.set(key, { title: item.title, dueAt: item.dueAt, done: item.done });
    });
    return Array.from(map.values()).filter((x) => !x.done).sort((a, b) => timeOf(a.dueAt) - timeOf(b.dueAt));
  }

  /* ---------- 「今天」时间线 ---------- */

  const TYPE_LABEL = {
    assignment: '作业',
    quiz: '测验',
    discussion_topic: '讨论',
    sub_assignment: '讨论',
    calendar_event: '日程',
    wiki_page: '页面',
    planner_note: '备忘',
    assessment_request: '互评',
  };

  /** 过期超过这么久的就不再提醒 */
  const PAST_WINDOW = 14 * DAY;
  /** 没有日期的排在最后 */
  const NO_DATE = Number.MAX_SAFE_INTEGER;

  /** 某个时刻在另一个时区是几月几号；返回本机时区里那一天的零点。认不出时区就返回空 */
  function dayInZone(d, timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(d);
      const [year, month, day] = ['year', 'month', 'day'].map((type) => Number(parts.find((p) => p.type === type).value));
      return new Date(year, month - 1, day);
    } catch (e) {
      return null;
    }
  }

  /** 全天日程按「日期」算，不按时刻：人在国外时，学校的零点可能落在本地的前一天 */
  function eventStart(p, zone) {
    const start = parseDate(p.start_at);
    if (!p.all_day) return start;
    const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(p.all_day_date || '');
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return (start && zone && dayInZone(start, zone)) || start; // Planner 不给日期，按学校时区算
  }

  const MEETING_HOST = /(^|\.)(zoom\.us|zoom\.com|zoom\.com\.cn|teams\.microsoft\.com|teams\.live\.com|meet\.google\.com|webex\.com)$/i;

  /** 网课常把会议网址写在「地点」里：把网址拿出来做成按钮，剩下的（会议密码之类）照常显示 */
  function splitLocation(value) {
    const text = String(value || '').trim();
    const [found] = text.match(/https?:\/\/[^\s<>"'\u0080-\uffff]+/i) || [];
    if (!found) return { text, url: '', meeting: false };
    const url = found.replace(/[).,;:!?]+$/, '');
    const at = text.indexOf(url);
    const before = text.slice(0, at).replace(/[\s:：,，;；|([（【<\-–—]+$/, '');
    const after = text.slice(at + url.length).replace(/^[\s.,，。;；|)\]）】>\-–—]+/, '');
    let host = '';
    try { host = new URL(url).hostname; } catch (e) { /* 写坏了的网址，界面上会当成没有 */ }
    return { text: `${before} ${after}`.trim(), url, meeting: MEETING_HOST.test(host) };
  }

  /** 进会议的链接长这样。邀请信里还有「拨入号码」「会议选项」「下载日历」之类的网址，不能当成入口 */
  const JOIN_LINK = /https:\/\/(?:[\w-]+\.)*(?:zoom\.(?:us|com|com\.cn)\/(?:j|w|my|s)\/|teams\.(?:microsoft|live)\.com\/(?:l\/meetup-join|meet)\/|meet\.google\.com\/[a-z]{3}-|webex\.com\/(?:meet\/|join\/|[\w-]+\/j\.php))[^\s<>"'\u0080-\uffff]*/i;

  /** 日程在哪儿：地点，加上网课的入口。从 Canvas 里排的 Zoom 课，入口不在地点里，写在说明（一段 HTML）里 */
  function eventPlace(p) {
    const place = splitLocation(p.location_name);
    if (place.meeting) return place;
    const [found] = String(p.online_meeting_url || p.description).match(JOIN_LINK) || [];
    if (!found) return place;
    // 说明是 HTML：网址里的 & 写成 &amp;，后面还可能紧跟着 &nbsp; 之类的
    const url = found.replace(/&(?:nbsp|lt|gt|quot|#\d+);.*$/i, '').replace(/&amp;/g, '&').replace(/[).,;]+$/, '');
    return { ...place, url, meeting: true };
  }

  /** 把 Planner + To-do 合成一条时间线。
   *  lookup(courseId, assignmentId)：可选，返回已缓存的作业对象，用来补上提交方式等 Planner 不给的信息；
   *  zone：可选，学校的时区，用来判断全天日程是哪一天 */
  function buildAgenda(planner, todo, { now = new Date(), lookup = () => null, zone = '' } = {}) {
    const map = new Map();
    // 作业用作业编号去重（Planner 和 To-do 会重复）；其他事项用自己的编号，
    // 不能用标题：每周同名的辅导课、实验课会被合并成一条
    const add = (key, item) => {
      if (!map.has(key)) map.set(key, item);
    };
    const link = (courseId, assignmentId) => (courseId && assignmentId ? `#/course/${courseId}/a/${assignmentId}` : null);

    present(planner).forEach((entry) => {
      const { plannable_type: type, plannable_id: id } = entry;
      if (type === 'announcement') return; // 公告单独在「公告」里看
      const p = entry.plannable || {};
      const courseId = entry.course_id != null ? entry.course_id : p.course_id;
      const assignmentId = type === 'assignment' ? id : p.assignment_id;
      const cached = lookup(courseId, assignmentId) || {};
      const types = p.submission_types || cached.submission_types;
      const isEvent = type === 'calendar_event';
      const actionable = !isEvent && type !== 'wiki_page';
      const sub = entry.submissions || null; // 没有提交记录时 Canvas 给的是 false
      let state = actionable ? submissionState(sub) : null;
      if (!(state && state.done) && entry.planner_override && entry.planner_override.marked_complete) {
        state = { label: '已标记完成', tone: 'ok', done: true };
      }
      add(assignmentId != null ? `a:${assignmentId}` : `${type}:${id}`, {
        title: p.title || p.name || '未命名事项',
        courseId,
        assignmentId,
        dueAt: (isEvent ? eventStart(p, zone) : p.due_at || p.todo_date) || entry.plannable_date || null,
        endAt: isEvent ? p.end_at : null,
        allDay: isEvent && !!p.all_day,
        location: isEvent ? eventPlace(p) : splitLocation(''),
        type,
        typeLabel: type === 'assignment' && (isQuiz(p) || isQuiz(cached)) ? '测验' : TYPE_LABEL[type] || '事项',
        points: p.points_possible,
        actionable,
        done: !!(state && state.done),
        state,
        // 自己写的备忘、没有提交记录的讨论和测验：过了日期不算逾期
        alarms: type !== 'planner_note' && (!!sub || assignmentId != null) && isOverdue(sub, types),
        offline: needsNothingOnline(types),
        href: link(courseId, assignmentId),
        // 备忘的 html_url 是接口地址，点开是一页 JSON，不给链接
        external: type === 'planner_note' ? null : entry.html_url || null,
      });
    });

    present(todo).forEach((entry) => {
      const a = entry.assignment || {};
      if (!a.name || entry.type === 'grading') return; // grading 是助教要改的，不是自己要交的
      const courseId = entry.course_id || a.course_id;
      const cached = lookup(courseId, a.id) || {};
      const types = a.submission_types || cached.submission_types;
      add(`a:${a.id}`, {
        title: a.name,
        courseId,
        assignmentId: a.id,
        dueAt: a.due_at || null,
        endAt: null,
        allDay: false,
        location: splitLocation(''),
        type: 'assignment',
        typeLabel: isQuiz(a) || isQuiz(cached) ? '测验' : '作业',
        points: a.points_possible,
        actionable: true,
        done: false,
        state: { label: '待提交', tone: 'muted', done: false },
        alarms: isOverdue(a.submission, types),
        offline: needsNothingOnline(types),
        href: link(courseId, a.id),
        external: entry.html_url || null,
      });
    });

    const list = [];
    map.forEach((item) => {
      const start = parseDate(item.dueAt);
      const started = !!start && start < now;
      const late = started && item.actionable;
      const overdue = late && item.alarms;
      const closed = late && !overdue;
      // 正在上的课、当天的全天日程还留着，结束了才消失
      const ongoing = started && !late && (parseDate(item.endAt) > now || (item.allDay && dayDiff(start, now) === 0));
      if (started && !late && !ongoing) return;
      if (item.done && (late || !start)) return;
      if (late && now - start >= PAST_WINDOW) return;
      if (closed && item.offline) return;
      list.push({
        ...item,
        overdue,
        closed,
        ongoing,
        due: dueMeta(item.dueAt, { done: item.done, neutral: closed || ongoing, allDay: item.allDay, now }),
        // 排在哪一天下面：跨天的日程只要还没结束就算在今天
        day: start ? startOfDay(ongoing ? now : start) : null,
      });
    });
    return list.sort((a, b) => timeOf(a.dueAt, NO_DATE) - timeOf(b.dueAt, NO_DATE));
  }

  /* ---------- 公告 ---------- */

  function normalizeAnnouncement(a, courseId) {
    const cid = courseId || a.course_id || String(a.context_code || '').replace(/^course_/, '');
    return {
      id: a.id,
      courseId: cid,
      title: a.title || '无标题',
      message: a.message || '',
      postedAt: a.posted_at || a.delayed_post_at || a.created_at,
      author: (a.author && a.author.display_name) || a.user_name || '',
      readState: a.read_state,
      htmlUrl: a.html_url,
      raw: a,
    };
  }

  function newestFirst(list) {
    return list.slice().sort((a, b) => timeOf(b.postedAt) - timeOf(a.postedAt));
  }

  /* ---------- 数字与文件 ---------- */

  /** 分数最多写两位小数，和 Canvas 一样。只写一位的话 84.96 会变成 85.0，看着像过了线 */
  function formatScore(score) {
    const n = score == null || score === '' ? NaN : Number(score);
    return Number.isFinite(n) ? String(Math.round(n * 100) / 100) : '—';
  }

  /** 满分多少。0 不写成「0 分」：和得分放在一起，看着像得了 0 分 */
  function pointsText(points) {
    if (points == null) return '不计分';
    return Number(points) === 0 ? '没有分值' : `${formatScore(points)} 分`;
  }

  /** 占比、得分率：看个大概，10 以上写一位小数。能决定过没过线的分数用 formatScore */
  function fmtPct(value) {
    if (!Number.isFinite(value)) return '—';
    const unit = Math.abs(value) >= 10 ? 10 : 100;
    return String(Math.round(value * unit) / unit);
  }

  /** 文件是什么：先看 Canvas 给的类型，再看扩展名 */
  const FILE_KINDS = [
    ['PDF 文档', /^application\/pdf$/, /^pdf$/],
    ['压缩包', /zip|compressed/, /^(zip|rar|7z|tar|gz)$/],
    ['Word 文档', /wordprocessingml|msword/, /^docx?$/],
    ['PPT 演示文稿', /presentationml|powerpoint/, /^pptx?$/],
    ['表格文件', /spreadsheetml|excel/, /^(xlsx?|csv)$/],
    ['图片', /^image\//, /^(png|jpe?g|gif|webp|svg)$/],
    ['视频', /^video\//, /^(mp4|mov|webm)$/],
    ['音频', /^audio\//, /^(mp3|m4a|wav)$/],
  ];

  function formatFileMeta(file) {
    if (!file) return '';
    const mime = String(file.content_type || file['content-type'] || '').toLowerCase();
    const name = String(file.filename || file.display_name || '').toLowerCase();
    const ext = (name.match(/\.([a-z0-9]{1,8})$/) || [])[1] || '';
    const [known] = FILE_KINDS.find(([, byMime, byExt]) => byMime.test(mime) || byExt.test(ext)) || [];
    const kind = known || (ext ? `${ext.toUpperCase()} 文件` : mime.startsWith('text/') ? '文本文件' : mime);
    const size = Number(file.size) || 0;
    const kb = size / 1024;
    const sizeText = kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : kb >= 1 ? `${Math.round(kb)} KB` : size > 0 ? `${size} B` : '';
    return [kind, sizeText].filter(Boolean).join(' · ');
  }

  /** 令牌还有几天到期（api.js 的 tokenExpiry 问来的）：Infinity 是不会过期，null 是不知道 */
  function tokenDaysLeft(info, now = new Date()) {
    if (!info || !info.known) return null;
    if (!info.at) return Infinity;
    const end = parseDate(info.at);
    return end ? Math.max(0, dayDiff(end, now)) : null;
  }

  global.CanvasLogic = {
    DAY,
    present,
    parseDate,
    timeOf,
    addDays,
    dayDiff,
    dayKey,
    isoDay,
    fmtDate,
    fmtTime,
    fmtWeek,
    fmtDateTime,
    fmtRelative,
    fmtStamp,
    dayTitle,
    dueMeta,
    sameClock,
    greeting,
    submissionState,
    gradeLabel,
    assignmentStatus,
    isQuiz,
    splitCourseTitle,
    firstChars,
    courseCode,
    courseGrade,
    sortCourses,
    courseColorIndex,
    currentTerm,
    upcomingWork,
    splitLocation,
    buildAgenda,
    normalizeAnnouncement,
    newestFirst,
    formatScore,
    pointsText,
    fmtPct,
    formatFileMeta,
    tokenDaysLeft,
  };
})(typeof window !== 'undefined' ? window : globalThis);
