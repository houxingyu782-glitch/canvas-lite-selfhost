/** 手机上从登录开始，把四个主页面走一遍。说明文档的截图也在这里拍（test/screenshots/） */
import { TOKEN } from '../harness.mjs';

const hashOf = (page) => page.evaluate(() => location.hash);

export async function phone(t) {
  const site = await t.serve();
  const context = await t.browser(site, { signedIn: false });
  const page = await context.newPage();

  t.step('首次打开应进入登录页');
  await page.goto(`${site.app}/`);
  await page.waitForSelector('#setup-form');
  t.ok((await hashOf(page)) === '#/setup', '未登录时跳到 #/setup');
  t.ok(await page.locator('#tabbar').isHidden(), '登录页不显示底部导航');
  t.ok(await page.evaluate(() => Array.from(document.querySelectorAll('#setup-form input')).every((el) => parseFloat(getComputedStyle(el).fontSize) >= 16)), '输入框的字不小于 16px，iPhone 点进去不会放大整页');
  await page.fill('#f-base', 'https://canvas.example.edu');
  t.ok(await page.locator('#token-link').isVisible(), '填好学校地址，就有按钮直达生成令牌的那一页');
  await t.shot(page, '01-setup.png');

  t.step('登录后进入「今天」');
  await page.fill('#f-base', site.base);
  await page.fill('#f-token', TOKEN);
  await page.click('#setup-submit');
  await page.waitForSelector('.page-today .agenda', { timeout: 10000 });
  let body = await page.textContent('#app');
  t.ok(body.includes('Alex'), '显示用户名');
  t.ok(body.includes('Problem Set 4: Recursion') && body.includes('Response Paper 2'), '时间线合并了 Planner 和待办');
  t.ok(body.includes('Lab Session'), '时间线包含日程');
  t.ok(await page.locator('.week-strip .wd').count() === 7, '显示未来 7 天');
  t.ok(await t.appears(page, '.today-side .mini-row', '周四的课改到线上'), '侧栏显示最新公告');
  t.ok(await page.locator('#tabbar a[data-nav="home"].active').count() === 1, '底部导航高亮「今天」');
  await page.waitForSelector('#tabbar a[data-nav="feed"] .badge');
  t.ok((await page.textContent('#tabbar a[data-nav="feed"] .badge')).trim() === '2', '公告标签显示 2 条未读');
  await t.shot(page, '02-today.png');

  t.step('隐藏已完成');
  t.ok((await page.locator('.agenda-row.is-done').count()) >= 1, '已提交的事项标为已完成');
  await page.locator('#agenda .switch input').check();
  await page.waitForFunction(() => !document.querySelector('.agenda-row.is-done'));
  t.ok(!(await page.textContent('#agenda')).includes('Homework 8'), '打开开关后隐藏已完成');
  await page.reload();
  await page.waitForSelector('.page-today .agenda');
  t.ok(await page.locator('#agenda .switch input').isChecked(), '开关状态刷新后保留');
  await page.locator('#agenda .switch input').uncheck();
  await page.waitForSelector('.agenda-row.is-done');

  t.step('公告');
  await page.click('#tabbar a[data-nav="feed"]');
  await page.waitForSelector('.feed-list');
  t.ok(await page.locator('.feed-list .ann-row').count() === 3, '汇总所有课程的 3 条公告');
  t.ok(await page.locator('.feed-list .mini-dot.unread').count() === 2, '2 条未读');
  await page.locator('.chip-scroll a', { hasText: 'MATH 201' }).click();
  await page.waitForURL('**/#/feed?course=102');
  t.ok(await page.locator('.feed-list .ann-row').count() === 1, '按课程筛选');
  await page.locator('.chip-scroll a', { hasText: '全部' }).click();
  await page.waitForURL('**/#/feed');
  await t.shot(page, '03-feed.png');
  await page.locator('.ann-row', { hasText: '周四的课改到线上' }).click();
  await page.waitForSelector('#panel:not([hidden]) .detail-desc');
  t.ok((await page.textContent('#panel .detail-desc')).includes('Zoom'), '公告在详情面板打开');
  await t.shot(page, '04-announcement.png', false);
  await page.click('#panel [data-action="panel-back"]');
  await page.waitForURL('**/#/feed');
  t.ok(await page.locator('#panel').isHidden(), '返回后关闭面板');
  t.ok(await page.locator('.feed-list .mini-dot.unread').count() === 1, '看过的公告变为已读');
  await page.click('[data-action="mark-all-read"]');
  await page.waitForFunction(() => !document.querySelector('.feed-list .mini-dot.unread'));
  t.ok(await page.locator('#tabbar a[data-nav="feed"] .badge').count() === 0, '全部标为已读后角标消失');

  t.step('课程列表');
  await page.click('#tabbar a[data-nav="courses"]');
  await page.waitForSelector('.course-tile');
  t.ok(await page.locator('.course-tile').count() === 4, '显示 4 门课程');
  t.ok((await page.locator('.course-tile').first().textContent()).includes('Problem Set 4'), '课程卡片显示下一项作业');
  await t.shot(page, '05-courses.png');
  await page.fill('#course-search', 'linear');
  await page.waitForTimeout(150);
  t.ok(await page.locator('.course-tile').count() === 1, '课程筛选正常');
  await page.fill('#course-search', '');

  t.step('成绩');
  await page.click('#tabbar a[data-nav="grades"]');
  const recent = await t.appears(page, '#app .row', 'Reading Response: Clean Code');
  body = await page.textContent('#app');
  t.ok(body.includes('84.27'), '已出分课程平均分 84.27');
  t.ok(body.includes('构成估算'), '成绩页显示构成估算');
  t.ok(recent, '最近出分列出已评分作业');
  await t.shot(page, '06-grades.png');
  await page.locator('.grade-courses .grade-row', { hasText: 'Introduction to Programming' }).click();
  await page.waitForURL('**/#/course/101?tab=grades');
  await page.waitForSelector('#course-body .grade-calc');
  const calc = (await page.textContent('#course-body .grade-calc')).replace(/\s+/g, ' ');
  t.ok(calc.includes('86%') && calc.includes('按分组加权'), '按分组权重算出当前得分 86%');
  t.ok(calc.includes('已拿到 23.2%') && calc.includes('未评分 73.3%'), '显示已拿到 / 未评分占比');
  t.ok(calc.includes('剩余平均需 57%'), '算出达到 65 分需要的剩余平均分');
  const lab = (await page.locator('.grade-item', { hasText: 'Lab 3 Report' }).textContent()).replace(/\s+/g, ' ');
  t.ok(lab.includes('占总评 13.3%') && lab.includes('已得 11.2%'), '每项作业显示占比和已得分');
  t.ok((await page.textContent('#course-body')).includes('去掉最低 1 次'), '显示分组去分规则');
  await t.shot(page, '06b-course-grades.png');
}
