/** 出问题的时候：刷新失败、被限流、令牌快到期、令牌被撤销、退出登录、同时开着两个标签页 */
export async function trouble(t) {
  const site = await t.serve();
  const { mock } = site;
  const context = await t.browser(site);
  const page = await context.newPage();
  const refresh = () => page.click('.page [data-action="refresh"]');
  const dataKeys = () => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('canvas-lite.data.')).length);

  t.step('刷新失败');
  await page.goto(`${site.app}/#/home`);
  await page.waitForSelector('.page-today .agenda');
  mock.failing = (path) => (/planner|todo/.test(path) ? 'server' : undefined);
  await refresh();
  t.ok(await t.appears(page, '.note-warn', 'Canvas 服务器出错了，显示的是'), '没刷新成功时写明显示的是什么时候的数据');
  t.ok((await t.text(page, '.agenda')).includes('Problem Set 4'), '上次的数据还在');
  mock.failing = () => undefined;
  await page.click('.note-warn [data-action="retry"]');
  t.ok(await t.becomes(page, () => !document.querySelector('.note-warn')), '重试成功后提示消失');

  mock.failing = () => 'rate';
  await refresh();
  t.ok(await t.appears(page, '.note-warn', '限流'), '被限流时说清楚');
  mock.failing = () => 'html';
  await refresh();
  t.ok(await t.appears(page, '.note-warn', '没能刷新'), '收到的是校园网登录页时不当成空数据');
  t.ok(await page.locator('#setup-form').count() === 0, '这些情况都不会退出登录');

  t.step('第一次打开就失败');
  await page.goto(`${site.app}/#/course/101?tab=modules`);
  t.ok(await t.appears(page, '#course-body .error-box', '收到的不是 Canvas 数据'), '没有旧数据时给出原因和重试按钮');
  mock.failing = () => undefined;
  await page.click('#course-body [data-action="retry"]');
  t.ok(await t.appears(page, '#course-body .module', 'Week 10'), '重试后正常显示');
  mock.failing = () => 'rate';
  await page.goto(`${site.app}/#/course/102?tab=announcements`);
  t.ok(await t.appears(page, '#course-body .error-box', '等几分钟再刷新'), '被限流的说清楚要等几分钟');
  mock.failing = () => undefined;
  await page.context().setOffline(true);
  await page.goto(`${site.app}/#/course/103?tab=announcements`);
  t.ok(await t.appears(page, '#course-body .error-box', '连上以后会自动重试'), '断网时说连上以后会自动重试');
  await page.context().setOffline(false);
  t.ok(await t.appears(page, '#course-body .empty', '还没有公告'), '连上以后真的自己重试了，不用点');

  t.step('存在本机的数据坏了');
  t.allowed = /Failed to load resource|Cannot convert object to primitive value/; // 画不出来的时候会记一条，方便查原因
  const reopen = async (key, saved) => {
    await page.goto('about:blank');
    await page.goto(`${site.app}/healthz`);
    await page.evaluate(([name, text]) => localStorage.setItem(`canvas-lite.data.${name}`, `${Date.now()}|${text}`), [key, saved]);
    await page.goto(`${site.app}/#/courses`);
  };
  await reopen('courses', '{"不是":"列表"}');
  t.ok(await t.appears(page, '.course-tile', 'Problem Set 4'), '样子不对的当没有，自己重新取');
  await reopen('courses', '[{"id":101,"name":{"toString":null}}]');
  t.ok(await t.appears(page, '.error-box', '这一页没能显示出来') && await page.locator('#tabbar a').count() === 4, '看着没坏、显示不出来的：说清楚，底下的导航还在');
  await page.click('.error-box [data-action="clear-cache"]');
  t.ok(await t.appears(page, '.course-tile', 'Problem Set 4'), '清掉重新取，恢复正常');

  t.step('课程页取不到作业');
  const fresh = await (await t.browser(site)).newPage();
  mock.failing = (path) => (/planner|todo|assignments/.test(path) ? 'server' : undefined);
  await fresh.goto(`${site.app}/#/courses`);
  t.ok(await t.appears(fresh, '.course-tile', '作业没加载出来'), '卡片上照实说没加载出来，不会一直写「正在加载」');
  mock.failing = () => undefined;
  await fresh.click('.note-warn [data-action="retry"]');
  t.ok(await t.appears(fresh, '.course-tile', 'Problem Set 4'), '重试后显示下一项作业');

  t.step('只有成绩数据时点开作业');
  const bare = await (await t.browser(site)).newPage();
  mock.failing = (path) => (/\/assignments/.test(path) ? 'server' : undefined);
  await bare.goto(`${site.app}/#/course/101?tab=grades`);
  await bare.locator('.grade-item', { hasText: 'Problem Set 4' }).click();
  t.ok(await t.appears(bare, '#panel .note-warn', '没能取到作业说明'), '成绩里带的那一份没有作业说明：照实说没取到');
  t.ok(await bare.locator('#panel .detail-desc').count() === 0 && (await t.text(bare, '#panel .chips')).includes('100 分'), '不会说成「老师没有写作业说明」，分值照常显示');
  mock.failing = () => undefined;
  mock.delay = (path) => (/\/assignments\/5001/.test(path) ? 700 : 0);
  await bare.click('#panel .note-warn [data-action="retry"]');
  t.ok(await t.appears(bare, '#panel .detail-desc', '递归'), '重试后说明出来了');
  mock.delay = 0;

  t.step('令牌快到期，换一个');
  const expiresIn = (days) => { mock.data.tokens[0].expires_at = new Date(Date.now() + days * 86400000).toISOString(); };
  await page.goto(`${site.app}/#/me`);
  t.ok(await t.appears(page, '.setting-row', '还有 25 天'), '设置里写明哪天到期');
  expiresIn(3);
  await refresh();
  t.ok(await t.appears(page, '.setting-row .t-danger', '还有 3 天'), '最后几天标红');
  await page.goto(`${site.app}/#/home`);
  t.ok(await t.appears(page, '.note-warn', '令牌 3 天后到期'), '「今天」也会提醒');
  await page.click('.note-warn a');
  await page.waitForSelector('#setup-form');
  t.ok((await page.getAttribute('#token-link:visible', 'href')) === `${site.base}/profile/settings`, '有按钮直达 Canvas 里生成令牌的那一页');
  const savedToken = () => page.evaluate(() => JSON.parse(localStorage.getItem('canvas-lite.config.v1')).token);
  await page.fill('#f-token', 'wrong-token-000000000000');
  await page.click('#setup-submit');
  await page.waitForSelector('#setup-error:not([hidden])');
  await page.click('.setup-cancel');
  await page.waitForSelector('.page-today .agenda-row');
  await refresh();
  t.ok(await t.appears(page, '.toast.show', '已更新') && (await savedToken()) === mock.token, '没换成的话回到刚才那一页，旧令牌接着用');
  await page.goto(`${site.app}/#/me`);
  await page.waitForSelector('.profile-card');
  const kept = await dataKeys();
  await page.click('a[href="#/setup?renew"]');
  await page.waitForSelector('#setup-form');
  mock.token = 'renewed-token-abcdef0123456789';
  expiresIn(30);
  await page.fill('#f-token', mock.token);
  await page.click('#setup-submit');
  t.ok(await t.appears(page, '.toast.show', '新令牌换上了') && await t.appears(page, '.setting-row', '还有 30 天'), '验证通过就换上，回到设置，写着新的到期日');
  t.ok((await savedToken()) === mock.token && await dataKeys() >= kept, '上次的数据都还在，不用重新加载');
  await page.goto(`${site.app}/#/home`);
  await page.waitForSelector('.page-today .agenda-row');
  t.ok(await page.locator('.note-warn').count() === 0, '「今天」的提醒也消失了');

  t.step('令牌被撤销');
  await page.goto(`${site.app}/#/course/101?tab=assignments`);
  await page.waitForSelector('.assignment-row');
  mock.token = 'another-token-abcdef0123456789';
  // 后台的预取可能先碰到，那时已经回到登录页，没有刷新按钮可点了
  await page.evaluate(() => { const button = document.querySelector('[data-action="refresh"]'); if (button) button.click(); });
  t.ok(await t.appears(page, '#setup-form .note', '令牌已失效'), '回到登录页并说明原因');
  t.ok((await page.inputValue('#f-base')) === site.base, '学校地址还在，只用重新粘贴令牌');
  await page.fill('#f-token', mock.token);
  await page.click('#setup-submit');
  await page.waitForSelector('.assignment-row');
  t.ok((await page.evaluate(() => location.hash)) === '#/course/101?tab=assignments', '重新登录后回到刚才那一页');

  t.step('同时开着两个标签页');
  const other = await context.newPage();
  await other.goto(`${site.app}/#/home`);
  await other.waitForSelector('#tabbar a[data-nav="feed"] .badge');
  await page.goto(`${site.app}/#/feed`);
  await page.click('[data-action="mark-all-read"]');
  t.ok(await t.becomes(other, () => !document.querySelector('#tabbar a[data-nav="feed"] .badge')), '一边看过公告，另一边的未读角标也消失');
  await page.goto(`${site.app}/#/me`);
  await page.waitForSelector('.profile-card');
  t.ok(await dataKeys() > 3, '数据存在本机');
  await page.click('[data-action="logout"]');
  await page.waitForSelector('#setup-form');
  t.ok(await other.waitForSelector('#setup-form').then(() => true, () => false), '一边退出登录，另一边也跟着退出');
  await other.waitForTimeout(300);
  t.ok(await dataKeys() === 0, '本机的数据都删干净了');
  t.ok(!(await page.evaluate(() => JSON.stringify(localStorage))).includes(mock.token), '令牌也删掉了');
}
