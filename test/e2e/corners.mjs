/** 平时少碰、坏了也不容易发现的地方。每个函数是一个场景，互不相干 */
import { messyData } from '../mock-data.mjs';

const hashOf = (page) => page.evaluate(() => location.hash);
const allOpen = (open) => Array.from(document.querySelectorAll('details.module')).every((el) => el.open === open);

/** 收藏、分享、刷新都会直接从一个链接进来 */
export async function directLinks(t) {
  const site = await t.serve();
  const page = await (await t.browser(site)).newPage();

  t.step('直接打开详情');
  const cases = [['a/5001', '#/course/101?tab=assignments'], ['a/5001?from=today', '#/home'], ['ann/7001?from=feed', '#/feed'], ['page/recursion', '#/course/101?tab=modules']];
  for (const [detail, under] of cases) {
    await page.goto('about:blank');
    await page.goto(`${site.app}/#/course/101/${detail}`);
    await page.waitForSelector('#panel:not([hidden]) .detail-desc');
    await page.click('#panel [data-action="panel-back"]');
    await t.becomes(page, () => document.getElementById('panel').hidden);
    t.ok((await hashOf(page)) === under, `${detail} 关掉以后，底下是 ${under}`);
  }
  await page.goto(`${site.app}/#/nothing-here`);
  t.ok(await t.appears(page, '.empty', '页面不存在') && await page.locator('.empty a[href="#/home"]').count() === 1, '地址写错了：说明页面不存在，有路回去');

  t.step('点「今天」顶上的数字和日期');
  await page.goto(`${site.app}/#/home`);
  await page.waitForSelector('.page-today .agenda');
  await page.click('.stat-danger');
  t.ok(await t.appears(page, '.toast.show', '没有逾期的'), '逾期是 0，点了会说没有，不是没反应');
  await page.locator('.week-strip .wd.has-items').last().click();
  t.ok(await t.becomes(page, () => window.scrollY > 0) && (await hashOf(page)) === '#/home', '点某一天，滚到那天的事项');
}

export async function searching(t) {
  const site = await t.serve();
  const context = await t.browser(site, { device: 'desktop' });
  await context.route('https://example.com/**', (route) => route.fulfill({ body: '别的网站' })); // 不真的上网
  const page = await context.newPage();
  const chosen = () => page.locator('.pr-item.on').getAttribute('data-index');
  const find = async (word) => {
    await page.keyboard.press('/');
    await page.fill('#palette-input', word);
  };

  t.step('用键盘选');
  await page.goto(`${site.app}/#/home`);
  await page.waitForSelector('.page-today .agenda');
  await page.keyboard.press('/');
  await page.waitForSelector('.pr-item.on');
  await page.keyboard.press('ArrowDown');
  t.ok((await chosen()) === '1' && (await page.getAttribute('#palette-input', 'aria-activedescendant')) === 'pr-1', '按 ↓ 选下一个，读屏软件也知道');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  t.ok(Number(await chosen()) === await page.locator('.pr-item').count() - 1, '在第一个上按 ↑，绕到最后一个');
  await page.keyboard.press('Control+k');
  t.ok(await page.locator('#palette').isHidden(), '再按一次 Ctrl+K 收起来');

  t.step('点结果');
  await find('讲义');
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('.pr-item', { hasText: '讲义 PDF' }).click()]);
  t.ok(file.suggestedFilename() === 'lecture10.pdf', '文件直接下载');
  await find('录播');
  const [tab] = await Promise.all([context.waitForEvent('page'), page.locator('.pr-item', { hasText: '录播' }).click()]);
  t.ok(await tab.waitForURL('https://example.com/video').then(() => true, () => false), '外部链接开新标签页');
  await tab.close();
  await find('没有这种东西');
  await page.keyboard.press('Enter');
  t.ok(await t.appears(page, '#palette-results', '没有找到「没有这种东西」'), '搜不到就说搜不到，按回车也没事');
}

export async function settings(t) {
  const site = await t.serve();
  const context = await t.browser(site, { device: 'desktop' });
  const page = await context.newPage();
  const courses = () => t.becomes(page, () => document.querySelectorAll('#course-links a').length === 4);
  const saved = () => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('canvas-lite.data.')).length);

  t.step('设置页');
  await page.goto(`${site.app}/#/me`);
  t.ok(await courses(), '直接打开设置，侧栏里的课程也会加载');
  await page.click('[data-action="clear-cache"]');
  t.ok(await t.appears(page, '.toast.show', '本地缓存已清除') && await courses(), '清完缓存，侧栏里的课程会自己回来');
  t.ok(await t.appears(page, '#sidebar .badge', ''), '未读角标也会回来');
  await context.setOffline(true);
  const before = await saved();
  await page.click('[data-action="clear-cache"]');
  t.ok(await t.appears(page, '.toast.show', '联网后再清') && await saved() === before, '离线时不让清：清掉就什么都看不到了');
  await page.click('[data-action="hard-reload"]');
  t.ok(await t.appears(page, '.toast.show', '联网后再更新'), '离线时也不让强制更新');
  await context.setOffline(false);
  await page.evaluate(() => { window.old = true; });
  await page.click('[data-action="hard-reload"]');
  t.ok(await t.becomes(page, () => !window.old) && await t.appears(page, '.profile-card', 'Alex'), '强制更新：重新打开，还登录着');

  t.step('侧栏上的外观按钮');
  const themes = [];
  for (let i = 0; i < 3; i += 1) {
    await page.click('[data-action="cycle-theme"]');
    themes.push(await page.evaluate(() => JSON.parse(localStorage.getItem('canvas-lite.config.v1')).theme));
  }
  t.ok(themes.join() === 'dark,auto,light', '点一下换一种：深色、跟随系统、浅色');

  t.step('换令牌换到一半，旧令牌失效了');
  await page.clock.install();
  await page.goto(`${site.app}/#/home`);
  await page.waitForSelector('.page-today .agenda');
  await page.goto(`${site.app}/#/setup?renew`);
  await page.fill('#f-token', '粘贴到一半');
  const { token } = site.mock;
  site.mock.token = 'fresh-token-abcdef0123456789';
  await page.clock.fastForward('11:00');
  await page.clock.runFor(3000);
  await page.waitForTimeout(300);
  t.ok((await page.inputValue('#f-token')) === '粘贴到一半' && await page.locator('.setup-cancel').count() === 1, '填了一半的表单还在');
  t.ok((await page.evaluate(() => JSON.parse(localStorage.getItem('canvas-lite.config.v1')).token)) === token, '这一页不拿旧令牌去取数据，不会突然被当成失效');
  await page.click('[data-action="toggle-token"]');
  t.ok((await page.getAttribute('#f-token', 'type')) === 'text' && (await page.getAttribute('[data-action="toggle-token"]', 'aria-pressed')) === 'true', '点小眼睛看得见令牌');
  await page.fill('#f-token', site.mock.token);
  await page.click('#setup-submit');
  t.ok(await t.appears(page, '.page-today .agenda-row', 'Problem Set 4'), '贴上新的就接着用');
}

export async function moduleLinks(t) {
  const site = await t.serve({ data: messyData() });
  const page = await (await t.browser(site)).newPage();
  const open = async (hash, selector) => {
    await page.goto(`${site.app}/${hash}`);
    await page.waitForSelector(selector);
  };

  t.step('模块里的讨论');
  await open('#/course/201?tab=modules', '.module-item');
  await page.locator('.module-item', { hasText: 'Week 5 Discussion' }).click();
  t.ok(await t.appears(page, '#panel .eyebrow', '讨论') && await t.appears(page, '#panel .panel-cta', '看 12 条回复'), '认得出是讨论，不是公告');
  t.ok(await t.appears(page, '#panel .assignment-row', '5 分') && !(await t.text(page, '#panel .assignment-row')).includes('无截止时间'), '计分的讨论写明截止时间和分值');
  await page.click('#panel .assignment-row');
  t.ok(await t.appears(page, '#panel .facts', '提交方式') && (await hashOf(page)).startsWith('#/course/201/a/8006'), '点进去是这份作业');
  await open('#/course/201/ann/7302?from=modules', '#panel .panel-cta');
  t.ok(await page.locator('#panel .assignment-row').count() === 0 && (await t.text(page, '#panel .panel-cta')).includes('参与讨论'), '不计分的讨论没有这一行');

  t.step('老师贴的指向模块的链接');
  await open('#/course/201/page/outline', '#panel .detail-desc a');
  await page.locator('#panel .detail-desc a', { hasText: '每周讨论' }).click();
  t.ok(await t.appears(page, '#panel h1', 'Week 5 Discussion'), '指向某一项的，直接打开那一项');
  await open('#/course/201/page/outline', '#panel .detail-desc a');
  await page.locator('#panel .detail-desc a', { hasText: '第 11 讲的讲义' }).click();
  t.ok(await t.appears(page, '#module-target', 'Lecture 11 slides') && await page.locator('#module-402').evaluate((el) => el.open), '那一项是文件：展开模块，把它标出来');
  t.ok(await t.becomes(page, () => { const { top, bottom } = document.getElementById('module-target').getBoundingClientRect(); return top > 0 && bottom < innerHeight; }), '并且滚到看得见的地方');
  await page.goto('about:blank');
  await open('#/course/201/page/outline', '#panel .detail-desc a');
  await page.evaluate(() => { localStorage.removeItem('canvas-lite.data.modules:201'); });
  await page.locator('#panel .detail-desc a', { hasText: '全部讲义' }).click();
  t.ok(await t.appears(page, '#module-402.module-focus', 'Lecture 1 slides') && await page.locator('#module-402').evaluate((el) => el.open), '指向整个模块的，展开那个模块');

  t.step('全部展开、收起');
  await page.click('#module-402 summary');
  await page.click('[data-action="modules-toggle"]');
  t.ok(await page.evaluate(allOpen, true), '有没展开的，点一下全部展开');
  await page.click('[data-action="modules-toggle"]');
  t.ok(await page.evaluate(allOpen, false), '再点一下全部收起');
}
