/** 前进后退：回到原来的滚动位置，页面和详情面板各记各的 */
export async function history(t) {
  const site = await t.serve();
  const context = await t.browser(site, { viewport: { width: 390, height: 420 } });
  const page = await context.newPage();
  const scrollY = () => page.evaluate(() => Math.round(window.scrollY));
  const near = (a, b) => Math.abs(a - b) < 6;

  t.step('页面');
  await page.goto(`${site.app}/#/course/101?tab=assignments`);
  await page.waitForSelector('.assignment-row');
  await page.evaluate(() => window.scrollTo(0, 320));
  await page.click('#tabbar a[data-nav="feed"]');
  await page.waitForSelector('.feed-list');
  t.ok(await scrollY() === 0, '打开新页面从顶上开始');
  await page.goBack();
  await page.waitForSelector('.assignment-row');
  t.ok(near(await scrollY(), 320), '后退回到原来的位置');
  await page.reload();
  await page.waitForSelector('.assignment-row');
  t.ok(near(await scrollY(), 320), '刷新网页也留在原来的位置');

  t.step('详情面板');
  const panelTop = () => page.evaluate(() => Math.round(document.getElementById('panel-body').scrollTop));
  await page.setViewportSize({ width: 390, height: 240 }); // 矮一点，内容才需要滚动
  await page.goto(`${site.app}/#/course/101/front`);
  await page.waitForSelector('#panel .detail-desc a');
  await page.evaluate(() => { document.getElementById('panel-body').scrollTop = 60; });
  // 直接触发点击：Playwright 的 click() 会先把链接滚到眼前，位置就变了
  await page.locator('#panel .detail-desc a', { hasText: '补充阅读' }).evaluate((a) => a.click());
  await page.locator('#panel h1', { hasText: '递归与栈' }).waitFor();
  t.ok(await panelTop() === 0, '面板里打开新内容从顶上开始');
  await page.goBack();
  await page.locator('#panel h1', { hasText: '课程主页' }).waitFor();
  t.ok(near(await panelTop(), 60), '面板后退也回到原来的位置');

  t.step('后台更新不打断阅读');
  await page.setViewportSize({ width: 390, height: 420 });
  await page.goto(`${site.app}/#/course/101?tab=modules`);
  await page.waitForSelector('.module');
  await page.click('#module-302 summary');
  await page.evaluate(() => window.scrollTo(0, 200));
  const before = await scrollY();
  site.mock.data.modules[101][0].name = 'Week 10 · 递归（已更新）';
  await page.evaluate(() => document.querySelector('[data-action="refresh"]').click());
  t.ok(await t.appears(page, '.module-name', '已更新'), '新数据显示出来了');
  t.ok(near(await scrollY(), before), '滚动位置没动');
  t.ok(await page.locator('#module-302').evaluate((el) => el.open), '展开的模块还是展开的');
  await page.click('#tabbar a[data-nav="feed"]');
  await page.waitForSelector('.feed-list');
  await page.goBack();
  await page.waitForSelector('.module');
  t.ok(await page.locator('#module-302').evaluate((el) => el.open) && near(await scrollY(), before), '去别的页面再回来，展开的模块和滚动位置都还在');
  await page.reload();
  await page.waitForSelector('.module');
  t.ok(await page.locator('#module-302').evaluate((el) => el.open) && near(await scrollY(), before), '刷新网页也一样');

  t.step('打开详情又关掉');
  await page.click('#tabbar a[data-nav="feed"]');
  await page.locator('.ann-row').first().click();
  await page.waitForSelector('#panel .detail-desc');
  await page.keyboard.press('Escape');
  await t.becomes(page, () => document.getElementById('panel').hidden);
  await page.goBack();
  t.ok(await t.becomes(page, () => location.hash === '#/course/101?tab=modules'), '再按后退是回上一页，不是又把它打开');

  t.step('换筛选');
  await page.goto(`${site.app}/#/course/101?tab=assignments`);
  await page.waitForSelector('.assignment-row');
  await page.evaluate(() => window.scrollTo(0, 100));
  await page.locator('.filter', { hasText: '待完成' }).click();
  await page.waitForURL('**filter=todo');
  t.ok(near(await scrollY(), 100), '换筛选时页面不跳');
  t.ok((await page.evaluate(() => document.activeElement.textContent)).includes('待完成'), '焦点还在刚点的按钮上');
}
