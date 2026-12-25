/** 能看到的东西比平时少：学校关了 Planner 和日历订阅、不让查令牌、放假了一门课都没有。安静地少显示一点，不能报错 */
import { basicData, holidayData } from '../mock-data.mjs';

export async function limited(t) {
  const data = basicData();
  data.planner = null;
  delete data.profile.calendar;
  delete data.tokens;
  const site = await t.serve({ data });
  const page = await (await t.browser(site)).newPage();

  t.step('没有 Planner');
  await page.goto(`${site.app}/#/home`);
  await page.waitForSelector('.page-today .agenda');
  const body = await t.text(page, '#app');
  t.ok(body.includes('Problem Set 4'), 'Planner 关闭时仍显示待办');
  t.ok(!/没能刷新|出了点问题|可能不全/.test(body), 'Planner 关闭时不显示错误提示');
  t.ok(body.includes('这里只列得出 Canvas 待办里要交的作业'), '写明为什么没有上课安排');
  await page.click('[data-action="refresh"]');
  t.ok(await t.appears(page, '.toast.show', '已更新'), '点刷新时也不为 Planner 报错');

  t.step('没有日历订阅');
  await page.goto(`${site.app}/#/me`);
  await page.waitForSelector('.profile-card');
  t.ok(await t.appears(page, '.setting-value', '学校没有提供'), '学校没开日历订阅时给出说明');
  t.ok(!(await t.text(page, '#app')).includes('feeds/calendars'), '不显示空的订阅地址');

  t.step('学校不让查令牌');
  t.ok(await t.becomes(page, () => /"known":false/.test(localStorage.getItem('canvas-lite.data.expiry'))), '查过了，学校说不行');
  t.ok(await page.locator('#setup-form').count() === 0 && !(await t.text(page, '#app')).includes('令牌到期'), '不会当成令牌失效踢回登录页，也不显示到期日');

  t.step('一门什么都还没放的课');
  const empty = [];
  for (const [hash, said] of [
    ['', '这门课近期没有要交的'],
    ['?tab=assignments', '这门课还没有作业'],
    ['?tab=announcements', '还没有公告'],
    ['?tab=modules', '还没有课程模块'],
    ['?tab=grades', '这门课还没有计分的作业'],
  ]) {
    await page.goto(`${site.app}/#/course/104${hash}`);
    if (!(await t.appears(page, '#course-body .empty, #course-body .empty-inline', said))) empty.push(said);
  }
  t.ok(!empty.length, `每个标签页都说清楚是空的${empty.length ? `：缺「${empty.join('」「')}」` : ''}`);
  t.ok(/Canvas 当前成绩\s*91\.1/.test(await t.text(page, '#course-body .grade-hero')), '还算不了构成时，照样显示 Canvas 给的成绩');
  await page.goto(`${site.app}/#/course/104/front`);
  t.ok(await t.appears(page, '#panel .empty', '这门课没有主页内容'), '没有课程主页时，指去看模块');

  t.step('放假了，一门进行中的课都没有');
  const quiet = await t.serve({ data: holidayData() });
  const holiday = await (await t.browser(quiet)).newPage();
  await holiday.goto(`${quiet.app}/#/home`);
  t.ok(await t.appears(holiday, '.page-today', '接下来没有要交的东西') && await t.appears(holiday, '.today-side', '现在没有进行中的课程'), '「今天」照常打开');
  for (const hash of ['#/courses', '#/grades']) {
    await holiday.goto(`${quiet.app}/${hash}`);
    t.ok(await t.appears(holiday, '.empty', '以前的课和成绩可以到 Canvas 里看')
      && (await holiday.getAttribute('.empty a.btn', 'href')) === `${quiet.base}/courses`, `${hash} 说明为什么空着，并指到 Canvas 的全部课程`);
  }
  await holiday.goto(`${quiet.app}/#/feed`);
  t.ok(await t.appears(holiday, '.empty', '现在没有进行中的课程'), '公告页也说得清');
  await holiday.goto(`${quiet.app}/#/course/101`);
  t.ok(await t.appears(holiday, '.empty', '可能已经结课')
    && (await holiday.locator('.empty a.btn[target="_blank"]').getAttribute('href')) === `${quiet.base}/courses/101`, '打开结课了的课：可以去 Canvas 里看');
}
