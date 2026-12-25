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
  await page.click('.sb-search');
  await page.keyboard.press('Escape');
  t.ok(await page.locator('#palette').isHidden() && await page.evaluate(() => document.activeElement.className === 'sb-search'), '按 Esc 收起来，焦点回到搜索按钮上');
  await page.keyboard.press('k');
  t.ok(await page.locator('#palette').isHidden(), '单按一个 k 不会打开');
  await find('今天');
  await page.keyboard.press('Enter');
  t.ok(await t.becomes(page, () => document.getElementById('palette').hidden) && (await hashOf(page)) === '#/home', '选的就是现在这一页：收起来就行');
  await page.goto(`${site.app}/#/courses`);
  await page.click('#course-search');
  await page.keyboard.type('and/or');
  t.ok((await page.inputValue('#course-search')) === 'and/or' && await page.locator('#palette').isHidden(), '在输入框里打斜杠，就是打斜杠');
  await page.goto(`${site.app}/#/home`);
  await page.waitForSelector('.page-today .agenda');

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

/** 点了文件，但是下载不了 */
export async function downloads(t) {
  const site = await t.serve();
  const { mock } = site;
  const context = await t.browser(site);
  const page = await context.newPage();
  const pdf = mock.data.files[701];
  const url = pdf.url;
  const click = () => page.locator('.module-item', { hasText: '讲义 PDF' }).click();

  t.step('文件下载不了');
  await page.goto(`${site.app}/#/course/101?tab=modules`);
  await page.waitForSelector('.module-item');
  Object.assign(pdf, { url: '', locked_for_user: true });
  await click();
  t.ok(await t.appears(page, '.toast.show', '这个文件还没开放下载'), '老师还没开放的，说还没开放');
  pdf.locked_for_user = false;
  await click();
  t.ok(await t.appears(page, '.toast.show', '这个文件没有下载地址'), '没有下载地址的，也说一声');
  pdf.url = url;
  mock.failing = (path) => (/\/files\//.test(path) ? 'forbidden' : undefined);
  const [tab] = await Promise.all([context.waitForEvent('page'), click()]);
  t.ok(await t.appears(page, '.toast.show', '正在用 Canvas 打开') && await tab.waitForURL(`${site.base}/courses/101/modules/items/1`).then(() => true, () => false), '学校不让这样下载的，改用 Canvas 打开');
  await tab.close();
  mock.failing = () => undefined;
  await site.stop();
  await click();
  t.ok(await t.appears(page, '.toast.show.toast-danger', '网络') && context.pages().length === 1, '断网时只说连不上，不打开一个空白页');
  await site.start();
  // 只让这一个请求碰到：真把令牌换掉的话，后台的预取可能抢先发现，还没点就回登录页了
  mock.failing = (path) => (/\/files\//.test(path) ? 'expired' : undefined);
  await click();
  t.ok(await t.appears(page, '#setup-form .note', '令牌已失效'), '点下载时才发现令牌失效：回到登录页');
}

export async function settings(t) {
  const site = await t.serve();
  const context = await t.browser(site, { device: 'desktop' });
  const page = await context.newPage();
  const courses = () => t.becomes(page, () => document.querySelectorAll('#course-links a').length === 4);
  const saved = () => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('canvas-lite.data.')));

  t.step('设置页');
  await page.goto(`${site.app}/#/me`);
  t.ok(await courses(), '直接打开设置，侧栏里的课程也会加载');
  await page.click('[data-action="clear-cache"]');
  t.ok(await t.appears(page, '.toast.show', '本地缓存已清除') && await courses(), '清完缓存，侧栏里的课程会自己回来');
  t.ok(await t.appears(page, '#sidebar .badge', ''), '未读角标也会回来');
  await context.setOffline(true);
  const before = await saved();
  await page.click('[data-action="clear-cache"]');
  const told = await t.appears(page, '.toast.show', '联网后再清');
  const left = await saved(); // 断网前发出去的预取可能刚好这时存进来，只会多不会少
  t.ok(told && before.length && before.every((key) => left.includes(key)), '离线时不让清：清掉就什么都看不到了');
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
  t.ok((await t.texts(page, '.seg-btn[aria-pressed="true"]')) === '浅色', '设置里标出现在用的是哪一种');
  await page.locator('.setting-row [data-action="toggle-done"]').check();
  await page.goto(`${site.app}/#/home`);
  await page.waitForSelector('.page-today .agenda');
  t.ok(await page.locator('#agenda .switch input').isChecked() && !(await t.text(page, '#agenda')).includes('Homework 8'), '设置里也能隐藏已完成的，和「今天」上的是同一个开关');
  await page.goto(`${site.app}/#/me`);
  t.ok(await page.locator('.setting-row [data-action="toggle-done"]').isChecked(), '回到设置，开关还是开着的');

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
  const data = messyData();
  data.modules[201][0].items.push(
    { id: 61, title: '贴成链接的讲义', type: 'ExternalUrl', external_url: '{BASE}/courses/201/files/599', html_url: '{BASE}/courses/201/modules/items/61' },
    { id: 62, title: '贴成链接的第 11 讲', type: 'ExternalUrl', external_url: '{BASE}/courses/201/modules/items/510', html_url: '{BASE}/courses/201/modules/items/62' },
    { id: 63, title: 'Pearson 平台', type: 'ExternalTool', external_url: 'https://lti.example.com/launch', html_url: '{BASE}/courses/201/modules/items/63' },
  );
  data.pages[201].reading = { title: '阅读清单', url: 'reading', html_url: '{BASE}/courses/201/pages/reading', locked_for_user: true, lock_explanation: '<p>先完成「Unit outline」。</p>' };
  const site = await t.serve({ data });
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

  t.step('模块里的测验、工具、贴成链接的资料');
  const item = (name) => page.locator('#module-401 .module-item', { hasText: name });
  await open('#/course/201?tab=modules', '.module-item');
  const [file] = await Promise.all([page.waitForEvent('download'), item('贴成链接的讲义').click()]);
  t.ok(file.suggestedFilename() === 'outline.pdf', '链接指向课程里的文件：直接下载');
  t.ok((await item('Pearson 平台').getAttribute('href')) === `${site.base}/courses/201/modules/items/63` && (await item('Pearson 平台').getAttribute('target')) === '_blank', '外部工具从 Canvas 里进，不直接打开它的启动地址');
  await item('Safety Induction').click();
  t.ok(await t.appears(page, '#panel h1', 'Safety Induction') && (await hashOf(page)).startsWith('#/course/201/a/8005'), '测验打开的是它对应的那份作业');
  await open('#/course/201?tab=modules', '.module-item');
  await item('贴成链接的第 11 讲').click();
  t.ok(await t.appears(page, '#module-target', 'Lecture 11 slides'), '链接指向模块里的另一项：指过去');
  await open('#/course/201/page/reading', '#panel .note');
  const locked = await t.text(page, '#panel .detail');
  t.ok(locked.includes('这一项现在是锁定的。先完成「Unit outline」。') && !locked.includes('还没有内容'), '锁着的页面说为什么，不说成「没有内容」');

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
