/** 桌面布局：侧栏、停靠的详情面板、快捷键、前进后退 */
const hashOf = (page) => page.evaluate(() => location.hash);

export async function desktop(t) {
  const site = await t.serve();
  const context = await t.browser(site, { device: 'desktop' });
  const page = await context.newPage();

  t.step('侧栏');
  await page.goto(`${site.app}/#/home`);
  await page.waitForSelector('.page-today .agenda');
  t.ok(await page.locator('#sidebar').isVisible(), '桌面显示侧栏');
  t.ok(await page.locator('#tabbar').isHidden(), '桌面隐藏底部导航');
  t.ok(await page.locator('.today-side').isVisible(), '桌面今天页有右侧栏');
  await t.shot(page, '12-desktop-today.png', false);
  await page.locator('#course-links a[data-course="101"]').click();
  await page.waitForURL('**/#/course/101');
  await page.locator('.tabs a', { hasText: '作业' }).click();
  await page.waitForURL('**/#/course/101?tab=assignments');
  await page.locator('#course-links a[data-course="102"]').click();
  await page.waitForURL('**/#/course/102?tab=assignments');
  t.ok((await page.getAttribute('#course-links a[aria-current="true"]', 'data-course')) === '102', '侧栏切课保留栏目并更新高亮');
  await page.locator('#course-links a[data-course="101"]').click();
  await page.waitForSelector('.assignment-row');

  t.step('停靠的详情面板');
  await page.locator('.assignment-row', { hasText: 'Problem Set 4' }).click();
  await page.waitForSelector('#panel:not([hidden]) .detail-desc');
  t.ok(await page.locator('#panel-scrim').isHidden(), '宽屏详情面板停靠在右侧，不遮挡列表');
  t.ok(await page.locator('.assignment-row.is-active').count() === 1, '列表高亮当前打开的作业');
  await t.shot(page, '13-desktop-panel.png', false);
  await page.locator('.assignment-row', { hasText: 'Lab 3 Report' }).click();
  await page.locator('#panel h1', { hasText: 'Lab 3 Report' }).waitFor();
  t.ok(true, '面板打开时可以直接点列表里的下一项');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('panel').hidden);
  t.ok((await hashOf(page)) === '#/course/101?tab=assignments', 'Esc 关闭面板回到列表');
  await page.goBack();
  await page.waitForURL('**/#/course/101/a/5002?from=assignments');
  await page.waitForSelector('#panel:not([hidden])');
  t.ok(true, '浏览器后退重新打开面板');
  await page.goBack();
  await page.goBack();
  await page.waitForURL('**/#/course/101?tab=assignments');
  t.ok(await page.locator('#panel').isHidden(), '浏览器前进后退与页面同步');

  t.step('快捷键');
  await page.keyboard.press('Control+k');
  await page.waitForSelector('#palette:not([hidden]) #palette-input');
  await page.keyboard.type('linear');
  await page.keyboard.press('Enter');
  await page.waitForURL('**/#/course/102');
  t.ok(true, '快捷键搜索并跳转课程');
  await page.goto(`${site.app}/#/grades`);
  await page.waitForSelector('.grade-hero');
  await t.shot(page, '14-desktop-grades.png', false);
}
