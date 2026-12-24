/** 有的学校关了 Planner 和日历订阅：安静地少显示一点，不能报错 */
import { basicData } from '../mock-data.mjs';

export async function limited(t) {
  const data = basicData();
  data.planner = null;
  delete data.profile.calendar;
  const site = await t.serve({ data });
  const page = await (await t.browser(site)).newPage();

  t.step('没有 Planner');
  await page.goto(`${site.app}/#/home`);
  await page.waitForSelector('.page-today .agenda');
  const body = await t.text(page, '#app');
  t.ok(body.includes('Problem Set 4'), 'Planner 关闭时仍显示待办');
  t.ok(!/没能刷新|出了点问题|可能不全/.test(body), 'Planner 关闭时不显示错误提示');
  await page.click('[data-action="refresh"]');
  t.ok(await t.appears(page, '.toast.show', '已更新'), '点刷新时也不为 Planner 报错');

  t.step('没有日历订阅');
  await page.goto(`${site.app}/#/me`);
  await page.waitForSelector('.profile-card');
  t.ok(await t.appears(page, '.setting-value', '学校没有提供'), '学校没开日历订阅时给出说明');
  t.ok(!(await t.text(page, '#app')).includes('feeds/calendars'), '不显示空的订阅地址');
}
