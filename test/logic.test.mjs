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
  assert.equal(L.fmtDate(at('2026-03-05T10:00:00'), NOW), '3/5');
  assert.equal(L.fmtDate(at('2025-03-05T10:00:00'), NOW), '2025/3/5');
  assert.equal(L.fmtDate(at('2027-01-05T10:00:00'), at('2026-12-20T10:00:00')), '1/5');
  assert.equal(L.fmtDate(at('2026-12-20T10:00:00'), at('2027-01-05T10:00:00')), '12/20');
  assert.equal(L.fmtDate(at('2027-08-05T10:00:00'), at('2026-12-20T10:00:00')), '2027/8/5');
  assert.equal(L.fmtRelative(at('2025-03-05T10:00:00'), NOW), '2025/3/5');
  assert.equal(L.fmtRelative(at('2026-08-19T13:20:00'), NOW), '40 分钟前');
  assert.equal(L.fmtRelative(at('2026-08-22T14:00:00'), NOW), '3 天后');
  assert.equal(L.fmtDateTime('不是日期', NOW), '');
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
  assert.equal(L.dueMeta(null).label, '无截止时间');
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
  // 连提交记录都没有：助教、旁听的课，自己不用交
  const mine = (due) => { const { label, overdue, closed } = status({ due_at: due, submission_types: ['online_upload'], submission: undefined }); return [label, overdue, closed]; };
  assert.deepEqual([mine(at(past).toISOString()), mine(soon), mine(null)], [['已截止', false, true], ['', false, false], ['', false, false]]);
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
    planned('calendar_event', 26, '2026-08-19T00:00:00', { all_day: true, all_day_date: '2026-08-19', start_at: at('2026-08-18T21:00:00').toISOString(), end_at: at('2026-08-18T21:00:00').toISOString() }),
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

test('时间线：全天日程按学校的日期算', () => {
  // 奥克兰的 8/21 零点，在悉尼是 8/20 晚上 10 点
  const midnight = '2026-08-20T12:00:00Z';
  const holiday = [planned('calendar_event', 30, '2026-08-20T22:00:00', { all_day: true, start_at: midnight, end_at: midnight })];
  const day = (options) => L.dayKey(L.buildAgenda(holiday, [], { now: NOW, ...options })[0].day);
  assert.equal(day({ zone: 'Pacific/Auckland' }), '20260821');
  assert.equal(day({}), '20260820', '不知道学校时区时按本机的日期');
  assert.equal(day({ zone: '乱写的时区' }), '20260820');
});

test('课程：被日期限制的不列，标题和代码能拆开', () => {
  const list = L.sortCourses([{ id: 2, name: 'B' }, { id: 3, access_restricted_by_date: true }, null, { id: 1, name: 'C', is_favorite: true }]);
  assert.deepEqual(list.map((c) => c.id), [1, 2]);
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
  assert.equal(L.formatFileMeta({ filename: 'a.pdf', size: 2.5 * 1024 * 1024 }), 'PDF 文档 · 2.5 MB');
  assert.equal(L.formatFileMeta({ 'content-type': 'application/pdf', display_name: 'week1' }), 'PDF 文档');
});

test('课程颜色：10 门以内不撞色；新加的课不会让原来的课变色', () => {
  const courses = [70101, 70112, 70123, 70134, 70145, 70156].map((id) => ({ id }));
  const colors = L.courseColorIndex(courses, 10);
  assert.equal(new Set(colors.values()).size, courses.length);
  const later = L.courseColorIndex([{ id: 80001 }, ...courses], 10);
  courses.forEach(({ id }) => assert.equal(later.get(String(id)), colors.get(String(id))));
  assert.equal(L.courseColorIndex(Array.from({ length: 13 }, (_, i) => ({ id: i })), 10).size, 13);
});

test('页头的学期取多数课所在的那个，不写 Default Term', () => {
  const course = (name) => ({ term: name ? { name } : null });
  assert.equal(L.currentTerm([course('Default Term'), course('Default Term'), course('2026 S1'), course('2026 S2'), course('2026 S2'), course()]), '2026 S2');
  assert.equal(L.currentTerm([course('Default Term')]), '');
  assert.equal(L.currentTerm(undefined), '');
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
