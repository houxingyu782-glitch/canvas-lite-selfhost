/** 平时很少走到的画面：每一种都造出那样的数据或那样的环境，看显示得对不对 */
import { basicData } from '../mock-data.mjs';

const many = (count, make) => Array.from({ length: count }, (_, i) => make(i + 1));
const later = (seconds) => new Date(Date.now() + seconds * 1000).toISOString();

/** 作业反馈和成绩里少见的几种 */
export async function rareFeedback(t) {
  const data = basicData();
  const find = (name) => data.assignments[101].find((a) => a.name.includes(name));
  // 老师设了「不给学生看分数」，又临时加了一项细则里没有的
  Object.assign(find('Reading Response'), { rubric_settings: { hide_points: true } });
  find('Reading Response').submission.rubric_assessment.extra = { description: '课堂表现', points: 3, comments: '发言很积极' };
  // 设了「不给看总分」；评语有录音、录像，还有自己的留言
  const lab = find('Lab 3 Report');
  Object.assign(lab, {
    rubric: [{ id: 'k1', description: '数据处理', points: 50, ratings: [] }],
    rubric_settings: { hide_score_total: true },
  });
  Object.assign(lab.submission, {
    rubric_assessment: { k1: { points: 42 } },
    submission_comments: [
      { id: 1, author_id: data.profile.id, author_name: data.profile.name, comment: '老师，图 2 我重新画了', created_at: lab.submission.submitted_at },
      { id: 2, author_id: 5, author_name: 'TA Grace', comment: 'This is a media comment.', media_comment: { media_type: 'audio', url: '{BASE}/media/voice' }, created_at: lab.submission.graded_at },
      { id: 3, author_id: 5, author_name: 'TA Grace', comment: 'This is a media comment.', media_comment: { media_type: 'video', url: '{BASE}/media/clip' }, created_at: lab.submission.graded_at },
      { id: 4, author_id: 5, author_name: 'TA Grace', comment: '  ', created_at: lab.submission.graded_at },
    ],
  });
  // 三组：60% 全拿到；30% 只拿到 10%（最高的一次按规则不算）；10% 还没评。现在有 63，最多还能到 73
  const scored = (id, name, score) => ({ ...lab, id, name, course_id: 104, submission: { ...lab.submission, score, grade: String(score) }, points_possible: 100 });
  data.groups[104] = [
    { id: 811, name: 'Exams', group_weight: 60, rules: {}, assignments: [scored(5101, 'Midterm', 100)] },
    { id: 812, name: 'Homework', group_weight: 30, rules: { drop_highest: 1 }, assignments: [scored(5102, 'HW 1', 95), scored(5103, 'HW 2', 10)] },
    { id: 813, name: 'Final', group_weight: 10, rules: {}, assignments: [{ ...scored(5104, 'Final', null), submission: { workflow_state: 'unsubmitted', score: null } }] },
    { id: 814, name: '还没有作业的组', group_weight: 0, rules: {}, assignments: [] },
  ];
  data.courses.find((c) => c.id === 104).apply_assignment_group_weights = true;
  // Canvas 没给分数的课：按已经评分的作业估一个。这一份交过两次、迟交扣了分，又重交了一次还没评；另一份关闭了
  const essay = { ...scored(5201, 'Essay', 80), course_id: 103, allowed_attempts: 3 };
  Object.assign(essay.submission, { attempt: 2, late: true, points_deducted: 5, grade_matches_current_submission: false });
  const closedAt = later(-86400 * 3);
  const quiz = { ...scored(5202, 'Quiz 1', null), course_id: 103, allowed_attempts: -1, lock_at: closedAt, locked_for_user: true, submission: { workflow_state: 'unsubmitted', score: null, attempt: null } };
  data.assignments[103] = [essay, quiz];
  data.groups[103] = [{ id: 821, name: 'All', group_weight: 0, rules: {}, assignments: [essay, quiz] }];
  const site = await t.serve({ data });
  const page = await (await t.browser(site)).newPage();

  t.step('评分细则');
  // 先出来的是「评分标准」，老师打的分到了才变成「评分细则」
  await page.goto(`${site.app}/#/course/101/a/5003`);
  await t.appears(page, '#panel [data-key="rubric"] h2', '评分细则');
  const rubric = await t.text(page, '#panel [data-key="rubric"]');
  t.ok(rubric.includes('基本到位') && rubric.includes('可以再展开对比一下命名规范') && !/\d+ \/ \d+|满分/.test(rubric) && await page.locator('#panel .rubric-bar').count() === 0,
    '老师不给看分数时，只写评价和评语，不写分数');
  t.ok(rubric.includes('课堂表现') && rubric.includes('发言很积极'), '老师临时加的一项也列出来');
  await page.goto(`${site.app}/#/course/101/a/5002`);
  await t.appears(page, '#panel .rubric-score', '42 / 50');
  t.ok(await page.locator('#panel [data-key="rubric"] .detail-section-meta').count() === 0 && (await t.text(page, '#panel .rubric-score')) === '42 / 50', '老师不给看总分时，只写每一项的');

  t.step('评语');
  const comments = page.locator('#panel .comment-item');
  t.ok(await t.appears(page, '#panel [data-key="comments"] h2', '评语与留言') && (await comments.first().innerText()).includes('（我）'), '自己的留言标出「我」');
  t.ok(await comments.count() === 3 && !(await t.text(page, '#panel .comment-list')).includes('media comment'), '空评语不列；录音录像那句固定的英文不显示');
  t.ok((await comments.nth(1).locator('a.comment-att').innerText()).includes('录音评语') && (await comments.nth(2).locator('a.comment-att').innerText()).includes('录像评语')
    && await comments.nth(1).locator('a.comment-att').getAttribute('href') === `${site.base}/media/voice`, '录音、录像给出能点的链接');

  t.step('提交次数、扣分、关闭了的作业');
  const facts = () => t.texts(page, '#panel .facts dt').then(async (names) => {
    const values = (await t.texts(page, '#panel .facts dd')).split('｜');
    return Object.fromEntries(names.split('｜').map((name, i) => [name, values[i]]));
  });
  await page.goto(`${site.app}/#/course/103/a/5201`);
  await page.waitForSelector('#panel .facts');
  t.ok((await facts()).提交次数 === '最多 3 次，已交 2 次' && (await t.text(page, '#panel .chips')).includes('迟交'), '能交几次、交了几次，迟交也标出来');
  t.ok((await facts()).得分 === '80 / 100 80% · 迟交扣了 5 分 · 是上一次提交的分数，新交的还没评', '扣了多少分、是不是新交的那一份的分数，都说清楚');
  await page.goto(`${site.app}/#/course/103/a/5202`);
  await page.waitForSelector('#panel h1:has-text("Quiz 1")');
  t.ok((await t.text(page, '#panel .note')).includes('关闭，不能再提交了') && !('提交次数' in await facts()) && !('得分' in await facts()), '关闭了的说清楚；次数不限、没评分的不写');

  t.step('Canvas 没给分数的课');
  await page.goto(`${site.app}/#/grades`);
  t.ok(await t.appears(page, '.grade-courses .grade-row', '按构成估算') && (await t.text(page, '.grade-courses .grade-row[href*="/103?"]')) === 'Ethics of Technology and Society PHIL 110 Canvas 暂无分数 · 按构成估算 估算80%', '按已经评分的作业估一个，标明是估算');
  // (87.5 + 74.2 + 80 + 91.1) / 4
  t.ok((await t.text(page, '.grade-overview .grade-hero')).startsWith('平均分（含构成估算）83.2%'), '平均分里算了它，也写明含估算');

  t.step('总评要达到多少分');
  await page.goto(`${site.app}/#/course/104?tab=grades`);
  await page.waitForSelector('#course-body .targets');
  t.ok((await page.locator('#course-body .target').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim()).join('｜') === '50 已稳拿｜65 剩余平均需 20%｜75 已无法达到｜85 已无法达到', '已经稳拿的、已经达不到的都直说');
  const homework = page.locator('#course-body .grade-group', { hasText: 'Homework' });
  t.ok((await homework.innerText()).includes('去掉最高 1 次') && (await homework.locator('.grade-item', { hasText: 'HW 1' }).innerText()).includes('已丢弃'), '去掉最高分的规则写出来，标出是哪一次');
  t.ok(await page.locator('#course-body .grade-group').count() === 3, '还没有作业的组不列');

  t.step('学校不让看作业分组');
  site.mock.failing = (path) => (/assignment_groups/.test(path) ? 'forbidden' : undefined);
  const plain = await (await t.browser(site)).newPage();
  await plain.goto(`${site.app}/#/course/101?tab=grades`);
  t.ok(await t.appears(plain, '#course-body .grade-hero', '2 次已评分') && (await t.text(plain, '#course-body .grade-hero')).includes('作业平均 87%'), '算不了构成时，列出已评分的作业和平均分');
  t.ok((await plain.locator('#course-body .grade-row').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim()).join('｜') === 'Lab 3 Report 42/ 50 84%｜Reading Response: Clean Code 18/ 20 90%', '最近评分的排在前面');
  await plain.locator('#course-body .grade-row').first().click();
  t.ok(await t.appears(plain, '#panel h1', 'Lab 3 Report'), '点进去是那份作业');
  await plain.goto(`${site.app}/#/course/104?tab=grades`);
  t.ok(await t.appears(plain, '#course-body .empty', '还没有已评分的作业明细'), '一项都没评分时说清楚');
}

/** 东西特别多的账号：Canvas 分很多页给，只取前几页，但要说明没有全列出来 */
export async function manyItems(t) {
  const data = basicData();
  const [course] = data.courses;
  const [assignment] = data.assignments[101];
  const [announcement] = data.announcements[101];
  data.smallPages = /\/(courses|assignments|modules|announcements)$/; // 每页两条，最多取 8 页；公告汇总最多 4 页，一门课的公告只取 15 条
  data.courses = many(17, (i) => ({ ...course, id: 500 + i, name: `Course ${i}`, course_code: `TEST${1000 + i}` }));
  data.assignments = { 501: many(17, (i) => ({ ...assignment, id: 9000 + i, course_id: 501, name: `Exercise ${i}` })) };
  data.modules = { 501: many(17, (i) => ({ id: 600 + i, name: `Week ${i}`, position: i, state: 'unlocked', items: [] })) };
  data.announcements = { 501: many(17, (i) => ({ ...announcement, id: 700 + i, title: `Notice ${i}` })) };
  const site = await t.serve({ data });
  const page = await (await t.browser(site)).newPage();
  const last = async (selector) => (await page.locator(selector).last().innerText()).replace(/\s+/g, ' ');

  t.step('列表太长');
  await page.goto(`${site.app}/#/courses`);
  t.ok(await t.appears(page, '#app', '课程较多，只显示了前一部分') && await page.locator('.course-tile').count() === 16, '课程');
  await page.fill('#course-search', '没有这门课');
  t.ok(await t.appears(page, '#course-list', '没有匹配的课程') && await page.locator('.course-tile').count() === 0, '筛选不到课程时说一声');
  await page.fill('#course-search', 'test1003');
  t.ok(await t.becomes(page, () => document.querySelectorAll('.course-tile').length === 1), '也能按课程代码筛');
  await page.goto(`${site.app}/#/course/501?tab=assignments`);
  t.ok(await t.appears(page, '#course-body', '作业较多，只显示了前一部分') && await page.locator('.assignment-row').count() === 16, '作业');
  await page.goto(`${site.app}/#/course/501?tab=modules`);
  t.ok(await t.appears(page, '#course-body', '模块较多，只显示了前一部分') && await page.locator('.module').count() === 16, '模块');
  t.ok((await t.text(page, '.module .module-items')).includes('这个模块还没有内容'), '空的模块写明没有内容');
  await page.goto(`${site.app}/#/course/501?tab=announcements`);
  t.ok(await t.appears(page, '#course-body .page-foot a', '在 Canvas 里看') && (await last('#course-body .page-foot')).includes('这里只列最近 15 条'), '一门课的公告：更早的可以去 Canvas 里看');
  await page.goto(`${site.app}/#/feed`);
  t.ok(await t.appears(page, '.page-foot', '公告太多，只列了最近的 8 条'), '公告汇总');
}

/** 窗口大小、时间、复制、键盘：和数据无关，和用的人当时在做什么有关 */
export async function rareMoments(t) {
  const data = basicData();
  const planned = data.planner.find((item) => item.plannable_id === 5001);
  const soon = data.assignments[101].find((a) => a.id === 5001);
  // 昨天收的纸质作业：Planner 不说要怎么交，作业列表到了才知道不是在网上交
  const paper = { due_at: later(-86400), points_possible: 10 };
  data.planner.push({ ...planned, plannable_id: 5010, plannable_date: paper.due_at, plannable: { id: 5010, title: '课堂练习', ...paper }, html_url: '/courses/101/assignments/5010' });
  data.assignments[101].push({ ...soon, id: 5010, name: '课堂练习', submission_types: ['on_paper'], ...paper });
  // 还有 40 秒截止的，说明很长
  soon.due_at = later(40);
  soon.description += many(60, (i) => `<p>第 ${i} 条要求</p>`).join('');
  Object.assign(planned, { plannable_date: soon.due_at, plannable: { ...planned.plannable, due_at: soon.due_at } });
  const site = await t.serve({ data });
  const context = await t.browser(site, { device: 'desktop' });
  const page = await context.newPage();
  const inert = () => page.evaluate(() => [document.getElementById('shell').inert, document.getElementById('panel-scrim').hidden]);

  t.step('数据陆续到');
  await page.goto(`${site.app}/#/courses`);
  t.ok(await t.appears(page, '.sb-user', 'Alex'), '不管先打开哪一页，侧栏上都有名字');
  site.mock.delay = (path) => (/\/assignments$/.test(path) ? 700 : 0);
  await page.evaluate(() => localStorage.removeItem('canvas-lite.data.assignments:101'));
  await page.goto('about:blank');
  await page.goto(`${site.app}/#/home`);
  t.ok(await t.appears(page, '#agenda-closed', '课堂练习') && await t.becomes(page, () => !document.getElementById('agenda').textContent.includes('课堂练习')), '作业列表一到，「今天」马上跟着变，不用等下一次重画');
  site.mock.delay = 0;

  t.step('只用键盘');
  await page.goto('about:blank');
  await page.goto(`${site.app}/#/home`);
  await page.waitForSelector('.page-today .agenda');
  await page.keyboard.press('Tab');
  t.ok(await t.becomes(page, () => document.activeElement.className === 'skip-link' && document.activeElement.getBoundingClientRect().top >= 0), '第一下 Tab 露出「跳到主要内容」');
  await page.keyboard.press('Enter');
  t.ok(await page.evaluate(() => document.activeElement.id === 'app' && location.hash === '#/home'), '回车跳过侧栏，还在原来的页面');

  t.step('看着详情时改窗口大小');
  await page.goto(`${site.app}/#/course/101/a/5001`);
  await page.waitForSelector('#panel .detail-desc');
  t.ok((await inert()).join() === 'false,true', '宽窗口：列表和详情并排，都能点');
  await page.setViewportSize({ width: 1000, height: 800 });
  t.ok(await t.becomes(page, () => document.getElementById('shell').inert && !document.getElementById('panel-scrim').hidden), '拖窄以后：详情盖在上面，底下的点不到');
  await page.setViewportSize({ width: 1440, height: 900 });
  t.ok(await t.becomes(page, () => !document.getElementById('shell').inert && document.getElementById('panel-scrim').hidden), '拖宽又变回并排');

  t.step('打印');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.emulateMedia({ media: 'print' });
  const printed = () => page.evaluate(() => {
    const shown = (selector) => document.querySelector(selector).getClientRects().length > 0;
    const body = document.getElementById('panel-body');
    return { list: shown('#app'), chrome: shown('#sidebar') || shown('#panel .icon-btn'), detail: shown('#panel h1'), whole: body.scrollHeight === body.clientHeight, ink: getComputedStyle(document.body).color };
  });
  t.ok(JSON.stringify(await printed()) === '{"list":false,"chrome":false,"detail":true,"whole":true,"ink":"rgb(21, 23, 28)"}', '开着详情时印整篇详情，不印列表和按钮；深色模式也印成白纸黑字');
  await page.keyboard.press('Escape');
  await t.becomes(page, () => document.getElementById('panel').hidden);
  t.ok(await page.evaluate(() => document.getElementById('app').getClientRects().length > 0 && getComputedStyle(document.getElementById('app')).marginLeft === '0px'), '没开详情时印当前这一页，左边不留侧栏的空');
  await page.emulateMedia({ media: null });

  t.step('页面一直开着');
  const other = await context.newPage();
  await other.clock.install();
  await other.goto(`${site.app}/#/course/101/a/5001?from=today`);
  await other.waitForSelector('.page-today .agenda');
  await other.waitForSelector('#panel .detail-desc');
  t.ok(!(await t.text(other, '#agenda')).includes('已截止') && !(await t.text(other, '#panel')).includes('已截止'), '还没到截止时间');
  const asked = site.mock.requests.length;
  const askedAgain = () => site.mock.requests.slice(asked).some((url) => url.includes('/planner/items'));
  await other.clock.runFor(61000);
  t.ok(await t.appears(other, '#agenda-overdue, #agenda-closed', 'Problem Set 4') && await t.appears(other, '#panel .chips', '已截止'), '到点以后，列表和开着的详情都自己变成已截止，不用刷新');
  t.ok(!askedAgain(), '每分钟重画，不重新取数据');
  const answered = (url) => other.waitForResponse(url).then(() => true, () => false);
  const fetched = await Promise.all([answered(/planner\/items/), answered(/assignments\/5001/), other.clock.runFor(4 * 60000)]);
  t.ok(fetched[0] && fetched[1], '开着超过 5 分钟，顺便取新数据，开着的详情也取');

  t.step('复制不了的时候');
  const old = await context.newPage();
  await old.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: undefined }); });
  await old.goto(`${site.app}/#/me`);
  await old.waitForSelector('[data-action="copy-ics"]');
  await old.evaluate(() => document.addEventListener('copy', () => { window.copied = String(document.getSelection()) || document.activeElement.value; }));
  await old.click('[data-action="copy-ics"]');
  t.ok(await t.appears(old, '.toast.show', '订阅链接已复制') && (await old.evaluate(() => window.copied)).endsWith('.ics'), '浏览器没有剪贴板接口时换老办法');
  await old.evaluate(() => { document.execCommand = () => false; });
  await old.click('[data-action="copy-ics"]');
  t.ok(await t.appears(old, '.toast.show', '复制失败，长按上面的地址手动复制'), '实在不行就说怎么手动复制');
}
