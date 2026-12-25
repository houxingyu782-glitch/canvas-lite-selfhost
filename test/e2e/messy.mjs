/** 真实账号里见得到的麻烦：有的课没权限、有的课没开放、同名的活动、Canvas 说不清交没交的作业 */
import { messyData } from '../mock-data.mjs';

export async function messy(t) {
  const site = await t.serve({ data: messyData() });
  const context = await t.browser(site, { signedIn: false, timezoneId: 'Asia/Shanghai' });
  const page = await context.newPage();
  const open = async (hash, selector) => {
    await page.goto(`${site.app}/${hash}`);
    await page.waitForSelector(selector);
  };

  t.step('登录和「今天」');
  await page.goto(`${site.app}/`);
  await t.signIn(page, site);
  await page.waitForSelector('.page-today .agenda');
  t.ok(await page.locator('.agenda-row', { hasText: 'Tutorial' }).count() === 2, '每周同名的辅导课都列出来，没有合并成一条');
  t.ok((await t.text(page, '#agenda-overdue')).includes('Design Report 1'), 'Canvas 标成缺交的算逾期');
  t.ok((await page.textContent('.stat-danger b')).trim() === '1', '逾期只数真正缺交的那 1 项');
  t.ok((await t.text(page, '#agenda-closed')).includes('Weekly Problems 5'), '外部工具交的作业过了时间只写「已截止」');
  t.ok((await t.text(page, '.agenda-row:has-text("停课复习周") .ar-time')) === '全天', '全天的日程不写 00:00');
  t.ok(/^\d+\/\d+\s*\d\d:\d\d$/.test(await page.locator('.agenda-row', { hasText: '密码 246810' }).locator('.ar-time').innerText()), '一周以后的，日期下面写着几点');
  t.ok(await page.locator('.agenda-row', { hasText: 'Tutorial' }).locator('.chip').count() === 0, '上课这类日程不标「24 小时内」，那是给要交的东西用的');
  const online = page.locator('.agenda-row', { hasText: '密码 246810' });
  t.ok(/^https:\/\/uni-example\.zoom\.us\/j\/81234567890\?pwd=/.test(await online.locator('a.row-join', { hasText: '加入会议' }).getAttribute('href') || '')
    && !(await online.innerText()).includes('zoom.us'), '地点写成会议网址的课：有「加入会议」按钮，不铺一长串网址，密码留着');
  t.ok(await page.locator('.agenda-row', { hasText: 'Consultation' }).locator('a.row-join').getAttribute('href') === 'https://uni-example.zoom.us/j/99887766554?pwd=abc.1&from=addon',
    '入口只写在日程说明里的（从 Canvas 里排的 Zoom 课）也找得出来');
  const hit = (el) => { const box = el.getBoundingClientRect(); return document.elementFromPoint(box.left + 6, box.top + 6).closest('a').className; };
  await online.scrollIntoViewIfNeeded();
  t.ok((await online.evaluate(hit)) === 'row-cover', '点这一行的别处还是打开日程');
  t.ok(await page.locator('div.agenda-row', { hasText: '还图书馆的书' }).count() === 1, '自己写的备忘不带链接（Canvas 给的是接口地址）');
  t.ok(await t.appears(page, '.today-side .mini-row', '实验室搬到 3 楼'), '有一门课不让看公告，不影响别的课');
  t.ok(await t.appears(page, '.page-header .avatar-fallback', 'S'), '头像取不到时用名字的首字母');
  await t.shot(page, '15-messy-today.png');

  t.step('公告');
  await open('#/feed', '.feed-list');
  t.ok(await page.locator('.feed-list .ann-row').count() === 3, '能看的课的公告都在');
  t.ok((await t.text(page, '.feed-list')).includes('欢迎选修'), '40 天前的公告也在（Canvas 默认只给 28 天）');
  await open('#/course/202?tab=announcements', '#course-body .error-box');
  t.ok((await t.text(page, '#course-body')).includes('没有权限看这一项'), '没权限的栏目说明原因');
  t.ok(await page.locator('#setup-form').count() === 0, '某一项没权限不会被当成令牌失效踢出去');

  t.step('课程');
  await open('#/courses', '.course-tile');
  t.ok(await page.locator('.course-tile').count() === 3, '还没开放的课不列出来');
  t.ok((await t.text(page, '#app')).includes('另有 1 门课'), '但会说明还有 1 门');
  t.ok((await t.text(page, '.course-tile[href="#/course/201"]')).includes('Introduction to Thermal Engineering'), '课程名里连着两个代码也能拆对');
  t.ok((await t.text(page, '.course-tile[href="#/course/201"] .ct-grade')) === '84.96%', '84.96 分照实写，不凑成 85');
  t.ok((await t.text(page, '.course-tile[href="#/course/202"] .ct-grade')) === 'High Distinction', '只给等级的课写等级，不说「暂无成绩」');

  t.step('模块');
  await open('#/course/201?tab=modules', '.module');
  t.ok((await t.text(page, '#module-402 .module-count')) === '24 项', '条目多的模块数目正确');
  await page.click('#module-402 summary');
  t.ok(await page.locator('#module-402 .module-item').count() === 24, '条目多的模块单独取回来了');
  const item = (name) => t.text(page, `#module-401 .module-item:has-text("${name}")`);
  t.ok(await t.appears(page, '#module-401 .module-item', '截止'), '作业、测验、计分讨论写着什么时候截止');
  t.ok(/^Design Report 1\s*缺交\s*(昨天 \d\d:\d\d 已截止|已截止 \d 天)\s*要提交\s*作业$/.test(await item('Design Report 1')), '缺交的标红，写着截止几天了、老师要求提交');
  t.ok(/^Week 5 Discussion\s*\S+ \d\d:\d\d 截止\s*要发言\s*讨论$/.test(await item('Week 5 Discussion')), '计分讨论写着截止时间和要求');
  t.ok(/^课程大纲\s*要在 Canvas 里看过\s*页面$/.test(await item('课程大纲')) && /REVISED\.pdf\s*已完成\s*文件$/.test(await item('Unit_of_Study')), '页面和文件写着完成要求做到没有');
  t.ok((await item('阅读清单')).includes('要在 Canvas 里标记完成') && (await item('自测 1')).includes('要拿到 80%') && (await item('自测 2')).includes('要拿到 7.5 分'), '别的几种完成要求也写明白');
  t.ok(/^Safety Induction\s*通过\s*测验$/.test(await item('Safety Induction')), '交过的只写结果，不再重复「已完成」');
  t.ok(/^自我介绍\s*讨论$/.test(await item('自我介绍')), '没有截止日期也没有要求的，不多写');
  t.ok((await t.text(page, '#module-402')).includes('要先完成「Unit outline」'), '没开放的模块说清楚要先做什么');
  site.mock.data.modules[201][0].state = 'completed';
  site.mock.data.modules[201][0].items.forEach((i) => { if (i.completion_requirement) i.completion_requirement.completed = true; });
  site.mock.data.modules[201][1].state = 'unlocked';
  await page.click('[data-action="refresh"]');
  t.ok(await t.appears(page, '#module-401 summary .chip-ok', '已完成') && !(await t.text(page, '#module-402')).includes('要先完成'), '都做完了：标「已完成」，后面的模块开放');
  const download = async (locator) => (await Promise.all([page.waitForEvent('download'), locator.click()]))[0].suggestedFilename();
  t.ok((await download(page.locator('#module-401 .module-item', { hasText: 'Unit_of_Study' }))) === 'outline.pdf', '下载地址不带钥匙时，换成临时签名的地址下载');

  t.step('作业的几种特殊情况');
  await open('#/course/201?tab=assignments', '.assignment-row');
  const row = (name) => t.text(page, `.assignment-row:has-text("${name}")`);
  t.ok((await row('Weekly Problems 5')).includes('已截止') && !(await row('Weekly Problems 5')).includes('逾期'), '外部工具：已截止，不是逾期');
  t.ok((await row('In-class Worksheet')).includes('已截止'), '纸质作业：已截止');
  t.ok((await row('Design Report 1')).includes('缺交'), '真的没交：缺交');
  t.ok((await row('Safety Induction')).includes('通过'), '通过制的作业写「通过」，不写 0 分');
  await open('#/course/201/a/8004', '#panel:not([hidden]) .note');
  t.ok((await t.text(page, '#panel')).includes('才开放'), '还没开放的作业说明什么时候开放');
  t.ok(!(await t.text(page, '#panel')).includes('老师没有写作业说明'), '不会说成老师没写说明');
  await open('#/course/201/a/8002', '#panel .rubric-list');
  t.ok(await page.evaluate(() => !!(document.querySelector('#panel .detail-desc').compareDocumentPosition(document.querySelector('#panel .rubric-list')) & Node.DOCUMENT_POSITION_FOLLOWING)), '没评分的作业先写要求，再列评分标准');
  t.ok(await t.becomes(page, () => /\/signed\/598\?/.test(document.querySelector('#panel .detail-desc img').src) && document.querySelector('#panel .detail-desc img').naturalWidth === 40), '老师插的图片要登录才看得到时，也换成临时签名的地址');
  t.ok((await download(page.locator('#panel a.comment-att'))) === 'outline.pdf', '评语里的附件也一样');
  t.ok(await page.locator('#panel .detail-desc :is(script, [onclick])').count() === 0, '作业说明里的脚本和 onclick 都去掉了');
  t.ok((await t.text(page, '#panel .comment-list')).includes('<img src=x') && await page.locator('#panel .comment-list img').count() === 0, '评语按纯文字显示，里面的 HTML 不生效');

  t.step('成绩');
  await open('#/grades', '.grade-courses');
  t.ok((await t.text(page, '.page-header')).includes('2 / 3 门已出成绩'), '只有等级的课也算出了成绩');
  t.ok(await page.locator('.grade-courses .grade-row', { hasText: 'Data Structures' }).locator('.bar').count() === 0, '没有分数的课不画空的进度条');
  t.ok(await t.appears(page, '[data-key="recent"] .row:has-text("Safety Induction") .chip', '通过'), '最近出分里，满分是 0 的写「通过」，不写「0/0」');
  await open('#/course/201?tab=grades', '.grade-item');
  t.ok((await t.text(page, '.grade-item:has-text("Safety Induction") .gr-num')) === '通过', '成绩构成里也一样');

  t.step('没有空格的长网址、长文件名');
  for (const [hash, selector] of [['#/home', '.page-today .agenda'], ['#/course/201?tab=modules', '.module'], ['#/course/201?tab=grades', '.grade-item'], ['#/course/202?tab=overview', '.ov-stats'], ['#/grades', '.grade-courses']]) {
    await open(hash, selector);
    t.ok(await page.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth), `${hash} 没有被撑宽`);
  }

  t.step('设置');
  await open('#/me', '.profile-card');
  t.ok(await t.appears(page, '.setting-hint', 'Australia/Sydney'), '设备和学校时区不同时提醒一句');
}
