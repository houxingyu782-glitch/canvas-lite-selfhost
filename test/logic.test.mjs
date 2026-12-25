/**
 * 纯逻辑单元测试：时间、提交状态、「今天」时间线。
 * 固定用悉尼时区（有夏令时），期望值都是手算的；「现在」由每条测试自己传入，不看电脑时钟。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

process.env.TZ = 'Australia/Sydney';
await import('../public/js/logic.js');
const L = globalThis.CanvasLogic;

const at = (text) => new Date(text); // 不带时区的写法按本地（悉尼）时间解释
const NOW = at('2026-08-19T14:00:00'); // 周三下午 2 点

test('夏令时切换那天，日期不会算错', () => {
  // 2026-10-04 凌晨 2 点拨快一小时，这一天只有 23 小时
  const night = at('2026-10-03T23:30:00');
  assert.equal(L.isoDay(1, night), '2026-10-04');
  assert.equal(L.isoDay(28, night), '2026-10-31');
  assert.equal(L.dayDiff(at('2026-10-05T00:10:00'), night), 2);
  // 2027-04-04 拨慢一小时，这一天有 25 小时
  const early = at('2027-04-04T00:10:00');
  assert.equal(L.isoDay(1, early), '2027-04-05');
  assert.equal(L.isoDay(-14, early), '2027-03-21');
  const week = Array.from({ length: 7 }, (_, i) => L.dayKey(L.addDays(night, i)));
  assert.deepEqual(week, ['20261003', '20261004', '20261005', '20261006', '20261007', '20261008', '20261009']);
});

test('零点写成 00:00，不写 24:00', () => {
  assert.equal(L.fmtTime(at('2026-08-20T00:00:00')), '00:00');
  assert.equal(L.dueMeta(at('2026-08-20T00:00:00'), { now: NOW }).label, '明天 00:00');
});

test('日期：今年不写年份，往年写清楚；年底看下个月不用写', () => {
  assert.deepEqual([L.fmtDate(at('2026-03-05T10:00:00'), NOW), L.fmtDate(at('2026-01-05T10:00:00'), NOW)], ['3/5', '1/5']);
  assert.equal(L.fmtDate(at('2025-03-05T10:00:00'), NOW), '2025/3/5');
  assert.equal(L.fmtDate(at('2027-01-05T10:00:00'), at('2026-12-20T10:00:00')), '1/5');
  assert.equal(L.fmtDate(at('2026-12-20T10:00:00'), at('2027-01-05T10:00:00')), '12/20');
  assert.equal(L.fmtDate(at('2027-08-05T10:00:00'), at('2026-12-20T10:00:00')), '2027/8/5');
  assert.equal(L.fmtRelative(at('2025-03-05T10:00:00'), NOW), '2025/3/5');
  assert.equal(L.fmtRelative(at('2026-08-19T13:20:00'), NOW), '40 分钟前');
  assert.equal(L.fmtRelative(at('2026-08-22T14:00:00'), NOW), '3 天后');
  assert.equal(L.fmtDateTime('不是日期', NOW), '');
});

test('多久以前、多久以后：分钟、小时、天，满 30 天改写日期', () => {
  const MIN = 60000;
  const text = (ms) => L.fmtRelative(new Date(NOW.getTime() + ms), NOW);
  assert.deepEqual([0, 29000, -29000].map(text), ['刚刚', '刚刚', '刚刚']);
  assert.deepEqual([MIN, -MIN, 59 * MIN, -59 * MIN].map(text), ['1 分钟后', '1 分钟前', '59 分钟后', '59 分钟前']);
  assert.deepEqual([60 * MIN, -60 * MIN, 90 * MIN, 23 * 60 * MIN, -23 * 60 * MIN].map(text), ['1 小时后', '1 小时前', '2 小时后', '23 小时后', '23 小时前']);
  assert.deepEqual([L.DAY, -L.DAY, 36 * 60 * MIN, 29 * L.DAY, -29 * L.DAY].map(text), ['1 天后', '1 天前', '2 天后', '29 天后', '29 天前']);
  assert.deepEqual([30 * L.DAY, -30 * L.DAY].map(text), ['9/18', '7/20']);
});

test('没有日期、日期写坏了：都写空，不写 Invalid Date', () => {
  for (const f of ['fmtDate', 'fmtTime', 'fmtWeek', 'fmtDateTime', 'fmtRelative', 'fmtStamp']) assert.deepEqual([L[f](null, NOW), L[f]('不是日期', NOW)], ['', ''], f);
  assert.equal(L.parseDate(''), null);
  assert.equal(L.fmtWeek(NOW), '周三');
  assert.equal(L.fmtDateTime(at('2026-08-20T09:05:00'), NOW), '8/20 周四 09:05');
});

test('不传「现在」就按电脑的时间算', () => {
  const today = new Date();
  assert.equal(L.isoDay(0), L.isoDay(0, today));
  assert.equal(L.dayDiff(L.addDays(today, 3)), 3);
  assert.deepEqual([L.fmtRelative(today), L.dayTitle(today).main, L.fmtStamp(today), L.fmtDate(today)], ['刚刚', '今天', L.fmtTime(today), L.fmtDate(today, today)]);
  assert.equal(L.dueMeta(L.addDays(today, 1)).soon, true);
  assert.equal(L.assignmentStatus({ due_at: L.addDays(today, -1), submission: {} }).overdue, true);
  assert.equal(L.upcomingWork(1, [{ id: 1, name: '明天交', due_at: L.addDays(today, 1) }], null).length, 1);
  assert.equal(L.sameClock('Australia/Sydney'), true);
  assert.equal(L.greeting(), L.greeting(today));
});

test('问候语按钟点换', () => {
  const at24 = (hour) => L.greeting(new Date(2026, 7, 19, hour));
  assert.deepEqual([0, 5, 6, 10, 11, 12, 13, 17, 18, 23].map(at24), ['夜深了', '夜深了', '早上好', '早上好', '中午好', '中午好', '下午好', '下午好', '晚上好', '晚上好']);
});

test('时间线每天的标题：三天以内说今天明天后天，别的说周几', () => {
  const title = (text) => { const { main, sub } = L.dayTitle(at(text), NOW); return `${main}|${sub}`; };
  assert.deepEqual(['2026-08-19', '2026-08-20', '2026-08-21', '2026-08-22', '2026-08-18'].map((d) => title(`${d}T09:00:00`)), ['今天|8/19 周三', '明天|8/20 周四', '后天|8/21 周五', '周六|8/22', '周二|8/18']);
});

test('数据时间：今天只写时刻，更早的写清楚哪天', () => {
  assert.equal(L.fmtStamp(at('2026-08-19T09:05:00'), NOW), '09:05');
  assert.equal(L.fmtStamp(at('2026-08-18T23:10:00'), NOW), '昨天 23:10');
  assert.equal(L.fmtStamp(at('2026-08-12T23:10:00'), NOW), '8/12 23:10');
});

test('截止时间：标签、颜色和「24 小时内」', () => {
  const due = (text, options) => L.dueMeta(at(text), { now: NOW, ...options });
  assert.deepEqual([due('2026-08-19T23:59:00').label, due('2026-08-19T23:59:00').tone, due('2026-08-19T23:59:00').soon], ['今天 23:59', 'danger', true]);
  // 明天上午也在 24 小时内
  assert.deepEqual([due('2026-08-20T09:00:00').label, due('2026-08-20T09:00:00').tone, due('2026-08-20T09:00:00').soon], ['明天 09:00', 'danger', true]);
  assert.deepEqual([due('2026-08-20T23:59:00').tone, due('2026-08-20T23:59:00').soon], ['warn', false]);
  assert.equal(due('2026-08-23T23:59:00').label, '周日 23:59');
  assert.equal(due('2026-08-26T23:59:00').label, '8/26 23:59');
  assert.equal(due('2026-08-19T09:00:00').label, '今天 09:00 已截止');
  assert.equal(due('2026-08-18T23:59:00').label, '昨天 23:59 已截止');
  assert.equal(due('2026-08-15T23:59:00').label, '已截止 4 天');
  assert.equal(due('2026-08-01T23:59:00').label, '8/1 已截止');
  assert.equal(due('2026-08-15T23:59:00').tone, 'danger');
  assert.equal(due('2026-08-15T23:59:00', { neutral: true }).tone, 'muted');
  assert.equal(due('2026-08-15T23:59:00', { done: true }).tone, 'muted');
  assert.deepEqual(L.dueMeta(null), { label: '无截止时间', short: '—', tone: 'muted', overdue: false, soon: false, date: null, full: '' });
  assert.equal(due('2026-08-20T13:30:00').soon, true);
  // 正好 24 小时不算「24 小时内」；后天起不着急；交了的都不着急
  assert.deepEqual([due('2026-08-20T14:00:00').soon, due('2026-08-20T14:00:00').tone], [false, 'warn']);
  assert.deepEqual([due('2026-08-21T00:00:00').tone, due('2026-08-21T00:00:00', { done: true }).tone, due('2026-08-19T18:00:00', { done: true }).tone], ['normal', 'muted', 'muted']);
  // 一周以内写周几，满一周写日期
  assert.deepEqual([due('2026-08-25T23:59:00').label, due('2026-08-25T23:59:00').short, due('2026-08-26T00:00:00').short], ['周二 23:59', '23:59', '8/26']);
  assert.deepEqual([due('2026-08-13T23:59:00').label, due('2026-08-12T23:59:00').label], ['已截止 6 天', '8/12 已截止']);
  // 刚好到点那一刻还没过
  assert.deepEqual([L.dueMeta(NOW, { now: NOW }).label, L.dueMeta(NOW, { now: NOW }).overdue, L.dueMeta(NOW, { now: NOW }).soon], ['今天 14:00', false, true]);
  assert.equal(L.assignmentStatus({ due_at: NOW, submission: {} }, NOW).label, '未提交');
  const past = due('2026-08-18T23:59:00');
  assert.deepEqual([past.overdue, past.soon, past.short, past.full], [true, false, '23:59', '8/18 周二 23:59']);
});

test('全天日程：写「全天」，当天一整天都不算过去', () => {
  const day = (text) => L.dueMeta(at(`${text}T00:00:00`), { now: NOW, allDay: true });
  assert.deepEqual([day('2026-08-19').label, day('2026-08-19').overdue, day('2026-08-19').short, day('2026-08-19').full], ['今天 全天', false, '全天', '8/19 周三 全天']);
  assert.deepEqual([day('2026-08-20').label, day('2026-08-18').label, day('2026-08-18').overdue], ['明天 全天', '昨天 全天 已截止', true]);
});

test('提交状态：缺交自动记 0 分仍算缺交，老师退回算需重交', () => {
  const label = (sub) => L.submissionState(sub).label;
  assert.equal(label(null), '未提交');
  assert.equal(label({ workflow_state: 'unsubmitted' }), '未提交');
  assert.equal(label({ workflow_state: 'submitted' }), '已提交');
  assert.equal(label({ workflow_state: 'pending_review' }), '已提交');
  assert.equal(label({ workflow_state: 'graded', score: 8, submitted_at: '2026-08-01T00:00:00Z' }), '已评分');
  assert.equal(label({ excused: true, missing: true }), '已免交');
  assert.equal(label({ missing: true, workflow_state: 'unsubmitted' }), '缺交');
  assert.equal(label({ missing: true, workflow_state: 'graded', score: 0 }), '缺交');
  // 没在 Canvas 提交、但老师给了分（比如当面交的）：以分数为准
  assert.equal(label({ missing: true, workflow_state: 'graded', score: 7 }), '已评分');
  assert.equal(label({ workflow_state: 'graded', score: 5, submitted_at: '2026-08-01T00:00:00Z', redo_request: true }), '需重交');
  // Planner 的写法（全是布尔值）
  assert.equal(label({ submitted: true, graded: false, missing: false }), '已提交');
  assert.equal(label({ submitted: false, graded: true, missing: false }), '已评分');
  assert.equal(label({ missing: true, workflow_state: 'graded', score: 0.5 }), '已评分');
  // 只有分数、没写状态的；迟交又被标成缺交的，交了就是交了
  assert.equal(label({ score: 0 }), '已评分');
  assert.equal(label({ missing: true, submitted_at: '2026-08-01T00:00:00Z', workflow_state: 'submitted' }), '已提交');
});

test('提交状态：颜色，算不算做完', () => {
  const full = (sub) => { const { tone, done, missing = false, redo = false } = L.submissionState(sub); return [tone, done, missing, redo]; };
  assert.deepEqual(full(null), ['muted', false, false, false]);
  assert.deepEqual(full({ workflow_state: 'unsubmitted' }), ['muted', false, false, false]);
  assert.deepEqual(full({ excused: true }), ['muted', true, false, false]);
  assert.deepEqual(full({ redo_request: true, workflow_state: 'graded' }), ['warn', false, false, true]);
  assert.deepEqual(full({ missing: true }), ['danger', false, true, false]);
  assert.deepEqual(full({ workflow_state: 'graded' }), ['ok', true, false, false]);
  assert.deepEqual(full({ submitted: true }), ['info', true, false, false]);
});

test('过期没交：在线作业报警，纸质和外部工具只提示', () => {
  const past = '2026-08-17T23:59:00';
  const status = (extra) => L.assignmentStatus({ due_at: at(past).toISOString(), submission: { workflow_state: 'unsubmitted' }, ...extra }, NOW);
  assert.deepEqual([status({ submission_types: ['online_upload'] }).label, status({ submission_types: ['online_upload'] }).overdue], ['逾期', true]);
  assert.deepEqual([status({ submission_types: ['on_paper'] }).label, status({ submission_types: ['on_paper'] }).overdue], ['已截止', false]);
  assert.equal(status({ submission_types: ['on_paper'] }).offline, true);
  assert.equal(status({ submission_types: ['external_tool'] }).overdue, false);
  assert.equal(status({ submission_types: ['external_tool'] }).offline, false);
  // Canvas 给了明确判断就听 Canvas 的
  assert.equal(status({ submission_types: ['online_upload'], submission: { workflow_state: 'unsubmitted', missing: false } }).overdue, false);
  assert.equal(status({ submission_types: ['online_upload'], submission: { workflow_state: 'unsubmitted', missing: true } }).label, '缺交');
  // 没到截止时间、已经交了的都不受影响
  const soon = at('2026-08-21T23:59:00').toISOString();
  assert.equal(status({ due_at: soon, submission_types: ['on_paper'] }).label, '未提交');
  assert.equal(status({ submission_types: ['online_upload'], submission: { workflow_state: 'submitted', submitted_at: past } }).done, true);
  // 完整的一份：颜色、标记都对
  const summary = (extra) => { const { label, tone, done, overdue, closed } = status(extra); return [label, tone, done, overdue, closed]; };
  assert.deepEqual(summary({ submission_types: ['online_upload'] }), ['逾期', 'danger', false, true, false]);
  assert.deepEqual(summary({ submission_types: ['external_tool'] }), ['已截止', 'muted', false, false, true]);
  assert.deepEqual(summary({ submission: { missing: true } }), ['缺交', 'danger', false, true, false]);
  assert.deepEqual(summary({ submission: { score: 5 } }), ['已评分', 'ok', true, false, false]);
  assert.deepEqual(summary({ submission: { redo_request: true } }), ['需重交', 'warn', false, false, false]);
  assert.deepEqual(summary({ due_at: null }), ['未提交', 'muted', false, false, false]);
  // 提交方式：好几种里有一种能在线交就算在线；没写的当在线；没一种要在网上交的，过期就没事可做了
  const overdue = (types) => status({ submission_types: types }).overdue;
  assert.deepEqual([['on_paper', 'online_url'], ['external_tool', 'online_upload'], [], null, ['online_quiz']].map(overdue), [true, true, true, true, true]);
  assert.deepEqual([['none'], ['not_graded'], ['wiki_page'], ['on_paper']].map((types) => status({ submission_types: types }).offline), [true, true, true, true]);
  assert.deepEqual([status({ submission_types: [], submission: { missing: false } }).offline, status({ submission_types: null, submission: { missing: false } }).offline], [false, false]);
  // 连提交记录都没有：助教、旁听的课，自己不用交
  const mine = (due) => summary({ due_at: due, submission_types: ['online_upload'], submission: undefined });
  assert.deepEqual([mine(at(past).toISOString()), mine(soon), mine(null)], [['已截止', 'muted', false, false, true], ['', 'muted', false, false, false], ['', 'muted', false, false, false]]);
});

const planned = (type, id, when, plannable = {}, extra = {}) => ({
  plannable_type: type,
  plannable_id: id,
  course_id: 1,
  plannable_date: at(when).toISOString(),
  plannable: { id, title: `事项 ${id}`, ...plannable },
  submissions: false,
  ...extra,
});

test('时间线：同名的每周日程都保留，Planner 和待办里的同一份作业只出现一次', () => {
  const lab = (id, when) => planned('calendar_event', id, when, { title: 'Tutorial', start_at: at(when).toISOString() });
  const agenda = L.buildAgenda(
    [
      lab(1, '2026-08-20T10:00:00'),
      lab(2, '2026-08-27T10:00:00'),
      planned('assignment', 50, '2026-08-21T23:59:00', { title: 'Essay', due_at: at('2026-08-21T23:59:00').toISOString() }, { submissions: { submitted: false, missing: false } }),
      // 计分测验：Planner 里是 quiz，带着作业编号
      planned('quiz', 900, '2026-08-22T23:59:00', { title: 'Quiz 3', assignment_id: 51, due_at: at('2026-08-22T23:59:00').toISOString() }, { submissions: { submitted: false, missing: false } }),
    ],
    [
      { type: 'submitting', course_id: 1, assignment: { id: 50, name: 'Essay', due_at: at('2026-08-21T23:59:00').toISOString() } },
      { type: 'submitting', course_id: 1, assignment: { id: 51, name: 'Quiz 3', due_at: at('2026-08-22T23:59:00').toISOString(), submission_types: ['online_quiz'] } },
      { type: 'grading', course_id: 1, assignment: { id: 52, name: '别人的作业' } },
    ],
    { now: NOW },
  );
  assert.deepEqual(agenda.map((i) => `${i.typeLabel}:${i.title}`), ['日程:Tutorial', '作业:Essay', '测验:Quiz 3', '日程:Tutorial']);
  assert.equal(agenda[1].state.label, '未提交', '两边都有时用 Planner 的，它知道交没交');
});

test('时间线：逾期、已截止、已完成分得清', () => {
  const past = '2026-08-18T23:59:00';
  const work = (id, submissions, plannable = {}) => planned('assignment', id, past, { due_at: at(past).toISOString(), ...plannable }, { submissions });
  const types = { 13: ['on_paper'], 14: ['external_tool'] };
  const agenda = L.buildAgenda([
    work(10, { submitted: false, missing: true }),
    work(11, { submitted: true, missing: false }),
    work(12, { submitted: false, missing: false }), // 不知道提交方式
    work(13, { submitted: false, missing: false }), // 纸质：没什么可做的，不列
    work(14, { submitted: false, missing: false }), // 外部工具
    work(15, { submitted: true, graded: true, missing: false, redo_request: true }),
    planned('planner_note', 16, past, { todo_date: at(past).toISOString() }),
    { ...work(17, { submitted: false, missing: true }), planner_override: { marked_complete: true } },
  ], [], { now: NOW, lookup: (courseId, id) => (types[id] ? { id, submission_types: types[id] } : null) });
  const summary = Object.fromEntries(agenda.map((i) => [i.assignmentId || i.type, i.overdue ? '逾期' : i.closed ? '已截止' : '其他']));
  assert.deepEqual(summary, { 10: '逾期', 12: '已截止', 14: '已截止', 15: '逾期', planner_note: '已截止' });
  assert.equal(agenda.find((i) => i.assignmentId === 15).state.label, '需重交');
});

test('时间线：标记完成、过期太久、备忘链接、进行中的日程', () => {
  const agenda = L.buildAgenda([
    { ...planned('assignment', 20, '2026-08-21T23:59:00', { due_at: at('2026-08-21T23:59:00').toISOString() }, { submissions: { submitted: false, missing: false } }), planner_override: { marked_complete: true } },
    planned('assignment', 21, '2026-08-01T23:59:00', { due_at: at('2026-08-01T23:59:00').toISOString() }, { submissions: { submitted: false, missing: true } }),
    planned('planner_note', 22, '2026-08-20T09:00:00', { todo_date: at('2026-08-20T09:00:00').toISOString() }, { html_url: 'https://canvas.example.edu/api/v1/planner_notes/22' }),
    planned('calendar_event', 23, '2026-08-19T13:00:00', { start_at: at('2026-08-19T13:00:00').toISOString(), end_at: at('2026-08-19T15:00:00').toISOString(), location_name: 'Lab 3' }),
    planned('calendar_event', 24, '2026-08-19T09:00:00', { start_at: at('2026-08-19T09:00:00').toISOString(), end_at: at('2026-08-19T10:00:00').toISOString() }),
    planned('calendar_event', 25, '2026-08-17T00:00:00', { start_at: at('2026-08-17T00:00:00').toISOString(), end_at: at('2026-08-25T00:00:00').toISOString(), title: '考试周' }),
    planned('calendar_event', 26, '2026-08-18T21:00:00', { all_day: true, all_day_date: '2026-08-19', start_at: at('2026-08-18T21:00:00').toISOString(), end_at: at('2026-08-18T21:00:00').toISOString() }),
  ], [], { now: NOW });
  const byId = (id) => agenda.find((i) => i.assignmentId === id || (i.title === `事项 ${id}`));
  assert.deepEqual([byId(20).done, byId(20).state.label], [true, '已标记完成']);
  assert.equal(byId(21), undefined, '过期 18 天的不再提醒');
  assert.equal(byId(22).external, null, '备忘不给接口地址');
  assert.deepEqual([byId(23).ongoing, byId(23).location.text, L.dayKey(byId(23).day)], [true, 'Lab 3', '20260819']);
  assert.equal(byId(24), undefined, '已经结束的日程不显示');
  assert.equal(L.dayKey(agenda.find((i) => i.title === '考试周').day), '20260819', '跨天日程归在今天');
  assert.deepEqual([byId(26).due.label, byId(26).ongoing], ['今天 全天', true]);
});

test('时间线：标记过完成的、纸质的作业', () => {
  const when = '2026-08-21T10:00:00';
  const label = (submissions, planner_override) => { const [x] = L.buildAgenda([planned('assignment', 1, when, {}, { submissions, planner_override })], [], { now: NOW }); return [x.state.label, x.state.tone, x.done]; };
  assert.deepEqual(label({ graded: true }, { marked_complete: true }), ['已评分', 'ok', true], '本来就交了的，写交了');
  assert.deepEqual(label({ missing: false }, { marked_complete: true }), ['已标记完成', 'ok', true]);
  assert.deepEqual(label({ missing: false }, { marked_complete: false, dismissed: true }), ['未提交', 'muted', false], '取消了标记的');
  const [exam] = L.buildAgenda([planned('assignment', 1, when, { submission_types: ['on_paper'] })], [], { now: NOW });
  assert.deepEqual([exam.offline, exam.overdue, exam.due.label], [true, false, '周五 10:00'], '没到日子的纸质考试要列出来');
});

test('时间线：全天日程按学校的日期算', () => {
  // 奥克兰的 8/21 零点，在悉尼是 8/20 晚上 10 点
  const midnight = '2026-08-20T12:00:00Z';
  const holiday = [planned('calendar_event', 30, '2026-08-20T22:00:00', { all_day: true, start_at: midnight, end_at: midnight })];
  const day = (options) => L.dayKey(L.buildAgenda(holiday, [], { now: NOW, ...options })[0].day);
  assert.equal(day({ zone: 'Pacific/Auckland' }), '20260821');
  assert.equal(day({}), '20260820', '不知道学校时区时按本机的日期');
  assert.equal(day({ zone: '乱写的时区' }), '20260820');
  // 有几点几分的日程就按那个时刻，不管学校在哪个时区
  const [lab] = L.buildAgenda([planned('calendar_event', 31, '2026-08-20T22:00:00', { start_at: midnight })], [], { now: NOW, zone: 'Pacific/Auckland' });
  assert.equal(lab.due.label, '明天 22:00');
  // 昨天的全天日程已经过去了
  assert.deepEqual(L.buildAgenda([planned('calendar_event', 32, '2026-08-18T00:00:00', { all_day: true, all_day_date: '2026-08-18' })], [], { now: NOW }), []);
});

test('测验认得出来：经典测验、新测验、按提交方式认', () => {
  const quiz = [{ is_quiz_assignment: true }, { is_quiz_lti_assignment: true }, { submission_types: ['online_quiz'] }];
  assert.deepEqual(quiz.map(L.isQuiz), [true, true, true]);
  assert.deepEqual([{ submission_types: ['online_upload'] }, {}, null].map(L.isQuiz), [false, false, false]);
});

test('时间线：每种事项叫什么；公告不列，页面和日程不算要做的', () => {
  const kinds = ['assignment', 'quiz', 'discussion_topic', 'sub_assignment', 'calendar_event', 'wiki_page', 'planner_note', 'assessment_request', 'announcement', '以后新出的'];
  const when = '2026-08-21T10:00:00';
  const agenda = L.buildAgenda(kinds.map((type, i) => planned(type, i + 1, when, { start_at: at(when).toISOString(), todo_date: at(when).toISOString() })), [], { now: NOW });
  assert.deepEqual(agenda.map((x) => x.typeLabel), ['作业', '测验', '讨论', '讨论', '日程', '页面', '备忘', '互评', '事项']);
  assert.deepEqual(agenda.filter((x) => !x.actionable).map((x) => x.typeLabel), ['日程', '页面']);
  assert.deepEqual(agenda.map((x) => x.state && x.state.label), ['未提交', '未提交', '未提交', '未提交', null, null, '未提交', '未提交', '未提交']);
  // 作业其实是测验：Planner 自己写了，或者从作业列表里知道
  const quiz = (plannable, cached) => L.buildAgenda([planned('assignment', 1, when, plannable)], [], { now: NOW, lookup: () => cached })[0].typeLabel;
  assert.deepEqual([quiz({ is_quiz_assignment: true }, null), quiz({}, { is_quiz_lti_assignment: true }), quiz({}, {})], ['测验', '测验', '作业']);
});

test('时间线：只在待办里有的作业也列出来，信息补齐', () => {
  const entry = (assignment, extra) => ({ type: 'submitting', course_id: 7, html_url: 'https://canvas.example.edu/courses/7/assignments/70', assignment: { id: 70, name: 'Report', due_at: at('2026-08-20T09:00:00').toISOString(), points_possible: 15, submission_types: ['online_upload'], ...assignment }, ...extra });
  const [item] = L.buildAgenda([], [entry()], { now: NOW });
  const { due, day, dueAt, location, ...rest } = item;
  assert.deepEqual(rest, {
    title: 'Report', courseId: 7, assignmentId: 70, endAt: null, allDay: false, type: 'assignment', typeLabel: '作业', points: 15,
    actionable: true, done: false, state: { label: '待提交', tone: 'muted', done: false }, alarms: true, offline: false,
    href: '#/course/7/a/70', external: 'https://canvas.example.edu/courses/7/assignments/70', overdue: false, closed: false, ongoing: false,
  });
  assert.deepEqual([due.label, L.dayKey(day), location.text], ['明天 09:00', '20260820', '']);
  // 过了截止时间：在线作业报警；外部工具只提示；提交方式待办里没写，就看作业列表
  const past = { due_at: at('2026-08-18T09:00:00').toISOString() };
  const state = (assignment, lookup) => { const [x] = L.buildAgenda([], [entry({ ...past, ...assignment })], { now: NOW, lookup }); return x && [x.overdue, x.closed, x.typeLabel]; };
  assert.deepEqual(state({}), [true, false, '作业']);
  assert.deepEqual(state({ submission_types: ['external_tool'] }), [false, true, '作业']);
  assert.deepEqual(state({ submission_types: ['online_quiz'] }), [true, false, '测验']);
  assert.deepEqual(state({ submission_types: undefined }, () => ({ submission_types: ['external_tool'] })), [false, true, '作业']);
  assert.deepEqual(state({ submission_types: undefined }, () => ({ submission_types: ['online_quiz'] })), [true, false, '测验']);
  assert.deepEqual(state({ submission: { missing: false } }), [false, true, '作业'], '带着提交记录就听它的');
  assert.equal(state({ submission_types: ['on_paper'] }), undefined, '纸质的过了就没事可做');
  // 课程编号写在作业里的、没有截止时间的、没有名字的、空的
  const odd = L.buildAgenda([], [entry({ course_id: 9, due_at: null }, { course_id: undefined, html_url: undefined }), entry({ id: 71, name: '' }), { type: 'submitting' }, null], { now: NOW });
  assert.deepEqual(odd.map((x) => [x.courseId, x.href, x.external, x.dueAt, x.day]), [[9, '#/course/9/a/70', null, null, null]]);
});

test('时间线：Planner 缺东西时用别处补', () => {
  const when = at('2026-08-21T10:00:00').toISOString();
  const one = (entry) => { const [x] = L.buildAgenda([entry], [], { now: NOW }); return [x.title, x.courseId, x.dueAt, x.href, x.external]; };
  // 课程编号在里层、名字叫 name、日期只有 plannable_date、没有链接
  assert.deepEqual(one({ plannable_type: 'assignment', plannable_id: 5, plannable_date: when, plannable: { id: 5, name: 'Lab', course_id: 3 } }), ['Lab', 3, when, '#/course/3/a/5', null]);
  // 外层和里层都有：以外层为准；截止时间比 plannable_date 准
  assert.deepEqual(one({ plannable_type: 'assignment', plannable_id: 5, course_id: 1, plannable_date: '2026-08-01T00:00:00Z', html_url: '/x', plannable: { id: 5, title: 'A', name: 'B', course_id: 3, due_at: when } }), ['A', 1, when, '#/course/1/a/5', '/x']);
  assert.deepEqual(one({ plannable_type: 'discussion_topic', plannable_id: 5, course_id: 1 }), ['未命名事项', 1, null, null, null]);
  assert.equal(one({ plannable_type: 'planner_note', plannable_id: 5, plannable: { title: 'A', todo_date: when } })[2], when);
  assert.deepEqual(L.buildAgenda(null, null, { now: NOW }), []);
  assert.deepEqual(L.buildAgenda([null], [null]), []);
  // 没有课程的作业（个人日历）没法在站内打开
  assert.equal(one({ plannable_type: 'assignment', plannable_id: 5, plannable: { title: 'A' } })[3], null);
});

test('时间线：讨论和测验没有提交记录时不报警；带作业编号的按作业算', () => {
  const past = '2026-08-18T10:00:00';
  const date = { due_at: at(past).toISOString() };
  const agenda = L.buildAgenda([
    planned('discussion_topic', 1, past, { ...date, title: '不计分的讨论' }),
    planned('discussion_topic', 2, past, { ...date, title: '计分的讨论', assignment_id: 90 }, { submissions: { submitted: false, missing: true } }),
    planned('quiz', 3, past, { ...date, title: '计分的测验', assignment_id: 91 }),
    planned('planner_note', 4, past, { todo_date: at(past).toISOString(), title: '备忘' }, { submissions: { missing: true } }),
    planned('quiz', 5, past, { ...date, title: '缺交的测验' }, { submissions: { missing: true } }),
  ], [], { now: NOW });
  assert.deepEqual(Object.fromEntries(agenda.map((x) => [x.title, x.overdue ? '逾期' : '已截止'])), { 不计分的讨论: '已截止', 计分的讨论: '逾期', 计分的测验: '逾期', 备忘: '已截止', 缺交的测验: '逾期' });
  assert.deepEqual(agenda.map((x) => x.due.tone), ['muted', 'danger', 'danger', 'muted', 'danger']);
});

test('时间线：过期 14 天以内才提醒；没有日期的，做完就不列', () => {
  const hoursAgo = (id, hours) => { const time = new Date(NOW.getTime() - hours * 3600000).toISOString(); return { plannable_type: 'assignment', plannable_id: id, course_id: 1, plannable: { title: `作业${id}`, due_at: time }, submissions: { missing: true } }; };
  const undated = (id, submitted) => ({ plannable_type: 'assignment', plannable_id: id, course_id: 1, plannable: { title: `没日期${id}` }, submissions: { submitted } });
  const agenda = L.buildAgenda([hoursAgo(1, 14 * 24 - 1), hoursAgo(2, 14 * 24), undated(3, false), undated(4, true)], [], { now: NOW });
  assert.deepEqual(agenda.map((x) => x.title), ['作业1', '没日期3']);
  assert.deepEqual([agenda[1].overdue, agenda[1].closed, agenda[1].day], [false, false, null]);
});

test('时间线：日程的开始、结束和正在进行', () => {
  const event = (id, start, end, extra) => planned('calendar_event', id, start, { start_at: at(start).toISOString(), end_at: end && at(end).toISOString(), title: `课${id}`, ...extra });
  const agenda = L.buildAgenda([
    event(1, '2026-08-19T13:00:00', '2026-08-19T14:00:00'), // 刚好下课
    event(2, '2026-08-19T13:00:00', '2026-08-19T14:01:00'),
    event(3, '2026-08-19T14:00:00', '2026-08-19T15:00:00'), // 刚好上课
    event(4, '2026-08-19T13:00:00', null), // 没写几点结束
    event(5, '2026-08-20T00:00:00', null, { all_day: true, all_day_date: '2026-08-20' }),
    { ...event(6, '2026-08-21T10:00:00', null), plannable_date: '2026-01-01T00:00:00Z' },
  ], [], { now: NOW });
  assert.deepEqual(agenda.map((x) => [x.title, x.ongoing, x.due.label, x.due.tone]), [['课2', true, '今天 13:00 已截止', 'muted'], ['课3', false, '今天 14:00', 'danger'], ['课5', false, '明天 全天', 'danger'], ['课6', false, '周五 10:00', 'normal']]);
  assert.equal(agenda[0].endAt, at('2026-08-19T14:01:00').toISOString());
  // 作业就算带着这些字段也不当成日程
  const [work] = L.buildAgenda([planned('assignment', 7, '2026-08-21T10:00:00', { all_day: true, end_at: '2026-08-22T00:00:00Z', location_name: 'Room 1', start_at: '2026-08-20T00:00:00Z' })], [], { now: NOW });
  assert.deepEqual([work.allDay, work.endAt, work.location.text, work.due.label], [false, null, '', '周五 10:00']);
});

test('网课入口写在日程说明里也找得到，不会点进「拨入号码」「会议选项」', () => {
  const place = (extra) => { const [x] = L.buildAgenda([planned('calendar_event', 1, '2026-08-20T10:00:00', { start_at: at('2026-08-20T10:00:00').toISOString(), ...extra })], [], { now: NOW }); return [x.location.text, x.location.url, x.location.meeting]; };
  const invite = '<p>Lecturer is inviting you.<br>Info: <a href="https://support.zoom.us/hc/">help</a> <a href="https://uni.zoom.us/u/abc">Find your local number</a></p><p>Join: <a href="https://uni.zoom.us/j/812?pwd=Ab&amp;from=addon">https://uni.zoom.us/j/812?pwd=Ab&amp;from=addon</a></p>';
  assert.deepEqual(place({ description: invite, location_name: 'Online' }), ['Online', 'https://uni.zoom.us/j/812?pwd=Ab&from=addon', true]);
  const teams = 'https://teams.microsoft.com/l/meetup-join/19%3ameeting%40thread.v2/0?context=%7b%7d';
  assert.deepEqual(place({ description: `<a href="https://teams.microsoft.com/meetingOptions/?x=1">Meeting options</a> ${teams}&nbsp;| 会议` }), ['', teams, true]);
  for (const url of ['https://teams.microsoft.com/meet/4321?p=x', 'https://teams.live.com/meet/99', 'https://meet.google.com/abc-defg-hij', 'https://uni.webex.com/meet/lee', 'https://uni.webex.com/uni/j.php?MTID=m1', 'https://uni.webex.com/join/lee', 'https://zoom.us/my/lee', 'https://zoom.us/w/77', 'https://uni.zoom.com.cn/j/5']) assert.deepEqual(place({ description: `来：${url}。` }), ['', url, true]);
  // 地点里已经有会议网址就用它；地点里是别的网址（地图），说明里有会议，也要给入口
  assert.deepEqual(place({ location_name: 'https://uni.zoom.us/j/1', description: invite }), ['', 'https://uni.zoom.us/j/1', true]);
  assert.deepEqual(place({ location_name: 'Library https://maps.example.edu/b/12', description: invite })[1], 'https://uni.zoom.us/j/812?pwd=Ab&from=addon');
  assert.deepEqual(place({ location_name: 'Library https://maps.example.edu/b/12' }), ['Library', 'https://maps.example.edu/b/12', false]);
  assert.deepEqual(place({ online_meeting_url: 'https://uni.zoom.us/j/3', description: invite }), ['', 'https://uni.zoom.us/j/3', true], 'Canvas 自己认出来的优先');
  // 说明里别的网址不算；冒充的不算
  assert.deepEqual(place({ location_name: 'Room 1', description: '<a href="https://example.com/j/1">阅读材料</a> https://zoom.us.evil.example/j/1 https://evilzoom.us/j/1' }), ['Room 1', '', false]);
});

test('公告：从哪种写法里都能取到课程、时间和作者', () => {
  const full = { id: 1, course_id: 5, title: 'T', message: '<p>x</p>', posted_at: 'P', delayed_post_at: 'D', created_at: 'C', author: { display_name: 'Lee' }, user_name: 'U', read_state: 'unread', html_url: '/h', context_code: 'course_9' };
  assert.deepEqual(L.normalizeAnnouncement(full, 7), { id: 1, courseId: 7, title: 'T', message: '<p>x</p>', postedAt: 'P', author: 'Lee', readState: 'unread', htmlUrl: '/h', raw: full });
  const part = (extra) => { const a = L.normalizeAnnouncement({ ...full, ...extra }); return [a.courseId, a.postedAt, a.author]; };
  assert.deepEqual(part({}), [5, 'P', 'Lee']);
  assert.deepEqual(part({ course_id: undefined, posted_at: null, author: {} }), ['9', 'D', 'U']);
  assert.deepEqual(part({ course_id: undefined, context_code: undefined, posted_at: null, delayed_post_at: null, author: null, user_name: null }), ['', 'C', '']);
  const empty = L.normalizeAnnouncement({ id: 2 });
  assert.deepEqual([empty.title, empty.message], ['无标题', '']);
});

test('排公告不改动原来的列表', () => {
  const list = [{ id: 1, postedAt: '2026-08-01T00:00:00Z' }, { id: 2, postedAt: '2026-08-02T00:00:00Z' }];
  assert.deepEqual([L.newestFirst(list).map((a) => a.id), list.map((a) => a.id)], [[2, 1], [1, 2]]);
});

test('课程名和课程代码：各种写法', () => {
  const split = (name, course_code) => { const t = L.splitCourseTitle({ name, course_code }); return `${t.code}|${t.name}`; };
  assert.equal(split('AMME2262', 'AMME2262'), 'AMME2262|AMME2262', '名字就是代码');
  assert.equal(split('BIOL1001 - Cells', 'BIOL1001'), 'BIOL1001|Cells');
  assert.equal(split('BIOL1001 – Cells: Part 2'), 'BIOL1001|Cells: Part 2', '没给代码，从名字里拆');
  assert.equal(split('MATH 1002：线性代数'), 'MATH 1002|线性代数');
  assert.equal(split('PHYS1001 PHYS1901 Physics 1', 'PHYS1001_SEM1'), 'PHYS1001_SEM1|Physics 1');
  assert.equal(split('PHYS1001 Physics', ''), 'PHYS1001|Physics');
  assert.equal(split('Design Studio: Basics', 'Design Studio'), 'Design Studio|Basics');
  assert.equal(split(' BIOL1001:  Cells ', ' '), 'BIOL1001|Cells', '多余的空格去掉');
  assert.equal(split('PHYS1001 Notes', ''), 'PHYS1001|Notes');
  assert.equal(split('PHYS1001 Labs', ''), '|PHYS1001 Labs', '去掉代码就剩一个短词，整个留着');
  assert.equal(split('迎新周', 'O-WEEK'), 'O-WEEK|迎新周');
  assert.equal(split('迎新周'), '|迎新周');
  assert.equal(split(undefined, 'X1'), 'X1|未命名课程');
  assert.deepEqual(L.splitCourseTitle(null), { code: '', name: '未命名课程' });

  const code = (name, course_code) => L.courseCode({ name, course_code });
  assert.equal(code('Thermal', 'AMME2262_SEM2'), 'AMME2262');
  assert.equal(code('Thermal', 'AMME2262 AMME9262'), 'AMME2262');
  assert.equal(code('Intro', ' CS 101 '), 'CS 101');
  assert.equal(code('Intro', 'ABCDEFGHIJKLMNOP'), 'ABCDEFGHIJKLMN', '最多 14 个字');
  assert.equal(code('Intro', '_X'), '_X');
  assert.equal(code('PHYS1001 Labs'), 'PHYS1001');
  assert.equal(code('一二三四五六七八九十十一'), '一二三四五六七八九十');
  assert.deepEqual([L.courseCode(null), L.courseCode({})], ['', '未命名课程']);
});

test('课程成绩：平铺的、收在 grades 里的、只有等级的', () => {
  const grade = (...enrollments) => { const g = L.courseGrade({ enrollments }); return [g.score, g.grade]; };
  assert.deepEqual(grade({ type: 'student', computed_current_score: 88.5, computed_current_grade: 'A' }), [88.5, 'A']);
  assert.deepEqual(grade({ type: 'student', computed_current_score: 0 }), [0, null], '0 分不是没有成绩');
  assert.deepEqual(grade({ type: 'student', grades: { current_score: 71, current_grade: 'B' } }), [71, 'B']);
  assert.deepEqual(grade({ type: 'student', computed_current_score: 88, computed_current_grade: 'A', grades: { current_score: 71, current_grade: 'B' } }), [88, 'A']);
  assert.deepEqual(grade({ type: 'student', computed_current_grade: 'HD' }), [null, 'HD']);
  assert.deepEqual(grade({ type: 'ta' }, { type: 'student', computed_current_score: 60 }), [60, null], '又是助教又是学生，看学生那条');
  assert.deepEqual(grade({ type: 'x', role: 'TaEnrollment', computed_current_score: 1 }, { role: 'StudentEnrollment', computed_current_score: 60 }), [60, null]);
  assert.deepEqual(grade({ type: 'observer', computed_current_score: 50 }), [50, null], '没有学生那条就看第一条');
  assert.deepEqual([L.courseGrade({}), L.courseGrade(null)], [{ score: null, grade: null }, { score: null, grade: null }]);
});

test('课程：被日期限制的不列，标题和代码能拆开', () => {
  const list = L.sortCourses([{ id: 2, name: 'B' }, { id: 3, access_restricted_by_date: true }, null, { id: 1, name: 'C', is_favorite: true }]);
  assert.deepEqual(list.map((c) => c.id), [1, 2]);
  const order = (...courses) => L.sortCourses(courses.map(([name, fav], i) => ({ id: i + 1, name, is_favorite: fav }))).map((c) => c.name);
  assert.deepEqual(order(['b'], ['数学'], ['a'], ['z', true], ['物理'], ['y', true]), ['y', 'z', '数学', '物理', 'a', 'b'], '收藏的在前，其余按名字（中文按拼音）');
  assert.deepEqual(order([undefined], ['a'], [undefined]).length, 3);
  assert.deepEqual(L.sortCourses([{ name: '没有编号' }]), []);
  assert.deepEqual(L.sortCourses(null), []);
  assert.equal(L.courseCode({ name: 'AMME2262 AMME9262 Introduction to Thermal Engineering' }), 'AMME2262');
  assert.deepEqual(L.splitCourseTitle({ name: 'CS 101: Intro', course_code: 'CS 101' }), { code: 'CS 101', name: 'Intro' });
});

test('分数写到两位小数，和 Canvas 一样，不会凑成整数', () => {
  assert.deepEqual([84.96, 8.25, 87.5, 90, 0, '12', 71.346, null, '', 'x'].map(L.formatScore), ['84.96', '8.25', '87.5', '90', '0', '12', '71.35', '—', '—', '—']);
  assert.deepEqual([12.75, 100, 0, null].map(L.pointsText), ['12.75 分', '100 分', '没有分值', '不计分']);
});

test('列表里混进空值，不影响别的', () => {
  assert.deepEqual(L.courseGrade({ enrollments: [null, { type: 'student', computed_current_score: 80 }] }), { score: 80, grade: null });
  assert.deepEqual([L.present(null), L.present([1, null, 2, undefined])], [[], [1, 2]]);
});

test('百分比和文件说明', () => {
  assert.deepEqual([100, 86, 23.25, 0, 9.256, null].map(L.fmtPct), ['100', '86', '23.3', '0', '9.26', '—']);
  assert.deepEqual([10.04, 10.06, 9.994, -12.34, undefined, NaN, Infinity].map(L.fmtPct), ['10', '10.1', '9.99', '-12.3', '—', '—', '—']);
  assert.equal(L.formatFileMeta({ filename: 'a.pdf', size: 2.5 * 1024 * 1024 }), 'PDF 文档 · 2.5 MB');
  assert.equal(L.formatFileMeta({ 'content-type': 'application/pdf', display_name: 'week1' }), 'PDF 文档');
  const size = (bytes) => L.formatFileMeta({ size: bytes });
  assert.deepEqual([1, 1023, 1024, 1536, 1024 * 1024 - 1024, 1024 * 1024, 0, 'x', undefined].map(size), ['1 B', '1023 B', '1 KB', '2 KB', '1023 KB', '1.0 MB', '', '', '']);
  // 看类型，看扩展名，两边都要认得
  const kinds = {
    'PDF 文档': [['application/pdf', 'x'], ['', 'A.PDF']],
    压缩包: [['application/zip', 'x'], ['application/x-compressed', 'x'], ['', 'a.zip'], ['', 'a.rar'], ['', 'a.7z'], ['', 'a.tar'], ['', 'a.tar.gz']],
    'Word 文档': [['application/msword', 'x'], ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'x'], ['', 'a.doc'], ['', 'a.docx']],
    'PPT 演示文稿': [['application/vnd.ms-powerpoint', 'x'], ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'x'], ['', 'a.ppt'], ['', 'a.pptx']],
    表格文件: [['application/vnd.ms-excel', 'x'], ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'x'], ['', 'a.xls'], ['', 'a.xlsx'], ['', 'a.csv']],
    图片: [['image/heic', 'x'], ['', 'a.png'], ['', 'a.jpg'], ['', 'a.jpeg'], ['', 'a.gif'], ['', 'a.webp'], ['', 'a.svg']],
    视频: [['video/x', 'x'], ['', 'a.mp4'], ['', 'a.mov'], ['', 'a.webm']],
    音频: [['audio/x', 'x'], ['', 'a.mp3'], ['', 'a.m4a'], ['', 'a.wav']],
    'PY 文件': [['text/x-python', 'a.py'], ['', 'hw1.py']],
    文本文件: [['text/plain', 'notes']],
    'application/x-foo': [['application/x-foo', 'x']],
  };
  Object.entries(kinds).forEach(([kind, files]) => files.forEach(([content_type, filename]) => assert.equal(L.formatFileMeta({ content_type, filename }), kind, `${content_type} ${filename}`)));
  assert.equal(L.formatFileMeta({ display_name: 'week1.pdf', content_type: 'Application/PDF' }), 'PDF 文档');
  assert.equal(L.formatFileMeta({ display_name: 'week1.docx' }), 'Word 文档');
  assert.deepEqual([L.formatFileMeta(null), L.formatFileMeta({}), L.formatFileMeta({ filename: 'x', display_name: 'a.pdf' })], ['', '', '']);
});

test('课程颜色：10 门以内不撞色；新加的课不会让原来的课变色', () => {
  const courses = [70101, 70112, 70123, 70134, 70145, 70156].map((id) => ({ id }));
  const colors = L.courseColorIndex(courses, 10);
  assert.equal(new Set(colors.values()).size, courses.length);
  const later = L.courseColorIndex([{ id: 80001 }, ...courses], 10);
  courses.forEach(({ id }) => assert.equal(later.get(String(id)), colors.get(String(id))));
  assert.equal(L.courseColorIndex(Array.from({ length: 13 }, (_, i) => ({ id: i })), 10).size, 13);
  // 算法不能变：变了的话，升级以后每门课都会换颜色。编号逐位 ×31 加字符码、除 997 取余，再除 10 取余：
  // 1 → 49 → 9；2 → 50 → 0；7 → 55 → 5；12 → 49×31+50=1569 → 572 → 2；
  // 19 → 1576 → 579 → 9 被占了，绕回 0、1；21 → 1599 → 602 → 2 被占了，顺延到 3；
  // 101 → 570×31+49=17719 → 770 → 0 也被占了，顺延到 4
  const index = L.courseColorIndex([101, 21, 19, 7, 12, 2, 1].map((id) => ({ id })), 10);
  assert.deepEqual(Object.fromEntries(index), { 1: 9, 2: 0, 7: 5, 12: 2, 19: 1, 21: 3, 101: 4 });
  assert.equal(L.courseColorIndex(null, 10).size, 0);
});

test('页头的学期取多数课所在的那个，不写 Default Term', () => {
  const course = (name) => ({ term: name ? { name } : null });
  assert.equal(L.currentTerm([course('Default Term'), course('Default Term'), course('2026 S1'), course('2026 S2'), course('2026 S2'), course()]), '2026 S2');
  assert.equal(L.currentTerm([course('Default Term')]), '');
  assert.equal(L.currentTerm(undefined), '');
  assert.equal(L.currentTerm([course(' 2026 S1 '), course('2026 S1'), course('2026 S2'), course(' ')]), '2026 S1');
  assert.equal(L.currentTerm([null, {}, course('S9')]), 'S9');
});

test('接下来要交的：作业列表和时间线合并，有一边说交了就算交了', () => {
  const assignments = [
    { id: 1, name: '还没交', due_at: '2026-08-25T00:00:00Z', submission: {} },
    { id: 2, name: '列表里没交、其实刚交', due_at: '2026-08-21T00:00:00Z', submission: { workflow_state: 'unsubmitted' } },
    { id: 3, name: '过期了', due_at: '2026-08-01T00:00:00Z', submission: {} },
    { id: 4, name: '没有截止时间', due_at: null },
  ];
  const item = (over) => ({ courseId: 7, actionable: true, done: false, type: 'assignment', dueAt: '2026-08-22T00:00:00Z', ...over });
  const agenda = [
    item({ assignmentId: 2, title: '列表里没交、其实刚交', dueAt: '2026-08-21T00:00:00Z', done: true }),
    item({ title: '讨论', type: 'discussion_topic' }),
    item({ title: '别的课', courseId: 8 }),
    item({ title: '上课', actionable: false }),
  ];
  assert.deepEqual(L.upcomingWork('7', assignments, agenda, NOW).map((x) => x.title), ['讨论', '还没交']);
  assert.deepEqual(L.upcomingWork(7, null, null, NOW), []);
  // 时间线里才有的也算；同一份作业只写一次，列表说交了、时间线还没更新也算交了
  const more = [
    item({ assignmentId: 1, title: '还没交' }), item({ assignmentId: 5, title: '交了' }), item({ assignmentId: 6, title: '只在时间线里' }),
    item({ title: '讨论', type: 'discussion_topic' }), item({ title: '讨论', type: 'discussion_topic', dueAt: '2026-08-29T00:00:00Z' }), item({ title: '过期的', dueAt: '2026-08-01T00:00:00Z' }), item({ title: '刚好到点', dueAt: NOW }),
  ];
  const listed = [...assignments, { id: 5, name: '交了', due_at: '2026-08-22T00:00:00Z', submission: { submitted_at: '2026-08-10T00:00:00Z' } }, { id: 8, name: '刚好到点', due_at: NOW }, null];
  assert.deepEqual(L.upcomingWork(7, listed, more, NOW).map((x) => x.title), ['列表里没交、其实刚交', '只在时间线里', '讨论', '还没交', '讨论']);
});

test('学校时区和本机一样时不提示，不一样才提示', () => {
  assert.equal(L.sameClock('Australia/Sydney', NOW), true);
  assert.equal(L.sameClock('Australia/Melbourne', NOW), true);
  assert.equal(L.sameClock('Australia/Brisbane', NOW), false); // 冬天一样，夏令时差一小时
  assert.equal(L.sameClock('Asia/Shanghai', NOW), false);
  assert.equal(L.sameClock('不存在的时区', NOW), true);
});

test('不看分数的成绩：通过 / 未通过、等级；按分数打分的不重复显示', () => {
  const graded = (grading_type, grade) => L.gradeLabel({ grading_type, submission: { grade } });
  assert.deepEqual([graded('pass_fail', 'complete'), graded('pass_fail', 'incomplete'), graded('letter_grade', 'A-'), graded('percent', '85%')], ['通过', '未通过', 'A-', '85%']);
  assert.deepEqual([graded('points', '42'), graded(undefined, '42'), graded('letter_grade', null), L.gradeLabel({}), L.gradeLabel(null)], ['', '', '', '', '']);
});

test('取前几个字：表情、生僻字不会被切成半个', () => {
  assert.equal(L.firstChars('🙂 Sam', 1), '🙂');
  assert.equal(L.firstChars('𠮷田', 1), '𠮷');
  assert.equal(L.firstChars(null, 1), '');
  assert.equal(L.courseCode({ name: '迎新周🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉' }), '迎新周🎉🎉🎉🎉🎉🎉🎉');
});

test('有一条日期写坏了，别的顺序照样对', () => {
  const note = (id, date) => ({ plannable_type: 'planner_note', plannable_id: id, plannable_date: date, plannable: { id, title: `备忘${id}`, todo_date: date } });
  const day = (n) => new Date(NOW.getTime() + n * L.DAY).toISOString();
  const agenda = L.buildAgenda([note(3, day(3)), note(9, '不是日期'), note(1, day(1)), note(2, day(2))], [], { now: NOW });
  assert.deepEqual(agenda.map((x) => x.title), ['备忘1', '备忘2', '备忘3', '备忘9']);
  const posted = [['旧', day(-3)], ['坏', '不是日期'], ['新', day(-1)], ['中', day(-2)]].map(([id, postedAt]) => ({ id, postedAt }));
  assert.deepEqual(L.newestFirst(posted).map((a) => a.id), ['新', '中', '旧', '坏']);
});

test('地点里的会议网址单独拿出来，剩下的文字留着', () => {
  const cases = [
    ['Room 305', 'Room 305', '', false],
    ['https://uni.zoom.us/j/812?pwd=Ab', '', 'https://uni.zoom.us/j/812?pwd=Ab', true],
    ['Zoom：https://uni.zoom.us/j/812，密码 246810', 'Zoom 密码 246810', 'https://uni.zoom.us/j/812', true],
    ['Online (https://teams.microsoft.com/l/meetup-join/19%3a).', 'Online', 'https://teams.microsoft.com/l/meetup-join/19%3a', true],
    ['Library, map: https://maps.example.edu/b/12', 'Library, map', 'https://maps.example.edu/b/12', false],
    ['https://zoom.us.evil.example/j/1', '', 'https://zoom.us.evil.example/j/1', false],
    [null, '', '', false],
  ];
  cases.forEach(([value, text, url, meeting]) => assert.deepEqual(L.splitLocation(value), { text, url, meeting }, String(value)));
});

test('令牌还有几天到期', () => {
  const left = (expiresAt) => L.tokenDaysLeft({ known: true, at: expiresAt }, NOW);
  assert.equal(left('2026-08-26T13:59:59Z'), 7); // 悉尼时间 8 月 26 日 23:59
  assert.equal(left('2026-08-19T13:59:59Z'), 0, '今天到期');
  assert.equal(left('2026-08-01T00:00:00Z'), 0, '本机时钟不准时不会出现负数');
  assert.equal(left(null), Infinity, '不会过期');
  assert.equal(left('乱写的'), null);
  assert.equal(L.tokenDaysLeft({ known: false }), null);
  assert.equal(L.tokenDaysLeft(undefined), null, '还没查过');
});
