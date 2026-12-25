/** 登录页：链接预填、令牌验证过才存下来、站点配好的学校地址 */
import { TOKEN } from '../harness.mjs';

export async function login(t) {
  const site = await t.serve();
  const context = await t.browser(site, { signedIn: false });
  const page = await context.newPage();
  const saved = () => page.evaluate(() => JSON.stringify(localStorage));

  t.step('登录链接');
  await page.goto(`${site.app}/?base=${encodeURIComponent(site.base)}`);
  await page.waitForSelector('#setup-form');
  t.ok((await page.inputValue('#f-base')) === site.base, '登录链接可以预填学校地址');
  t.ok(await page.locator('#token-link').isHidden(), '链接带来的地址不给直达按钮：可能是假冒的学校');
  t.ok(await page.locator('.advanced[open]').count() === 0, '平时代理地址收着');
  await page.goto(`${site.app}/?base=${encodeURIComponent(site.base)}&proxy=https://proxy.example.com/`);
  await page.waitForSelector('#setup-form');
  t.ok((await page.inputValue('#f-proxy')) === 'https://proxy.example.com', '也可以预填代理地址');
  t.ok(await page.locator('.advanced .note-warn', { hasText: '令牌会经过它' }).isVisible(), '链接带来的代理会摊开提醒：令牌会经过它');
  t.ok((await page.evaluate(() => location.search + location.hash)) === '#/setup', '填好以后从网址里去掉');

  t.step('没填对');
  await page.fill('#f-proxy', '');
  const wrong = [];
  for (const [base, token, box, message] of [
    ['', '', 'f-base', '请填写学校 Canvas 地址'],
    ['canvas', '', 'f-base', '地址看起来不对'],
    [site.base, '', 'f-token', '请粘贴 API 令牌'],
    [site.base, TOKEN.slice(0, 12), 'f-token', '令牌好像太短了'],
    [site.base, `${TOKEN} 复制`, 'f-token', '令牌里混进了空格或中文字符'],
  ]) {
    await page.fill('#f-base', base);
    await page.fill('#f-token', token);
    await page.click('#setup-submit');
    const said = await t.text(page, '#setup-error:visible');
    if (!said.includes(message) || (await page.evaluate(() => document.activeElement.id)) !== box) wrong.push(said);
  }
  t.ok(!wrong.length && !site.mock.requests.length, '说清楚哪一格不对，光标停在那一格，不会拿去试');

  t.step('令牌验证过才存下来');
  await page.fill('#f-token', 'wrong-token-000000000000');
  await page.click('#setup-submit');
  await page.waitForSelector('#setup-error:not([hidden])');
  const message = (await page.textContent('#setup-error')).trim();
  t.ok(/令牌|401|无效/i.test(message), `令牌不对会提示：${message.slice(0, 40)}`);
  t.ok(!(await saved()).includes('wrong-token'), '不对的令牌不会存下来');
  site.mock.delay = 500;
  await page.fill('#f-token', TOKEN);
  await page.click('#setup-submit');
  await page.waitForSelector('#setup-submit:disabled');
  t.ok(!(await saved()).includes(TOKEN), '还在验证的时候也没有存');
  site.mock.delay = 0;
  await page.waitForSelector('.page-today .agenda');
  t.ok((await saved()).includes(TOKEN), '验证通过才存到这台设备上');

  t.step('站点配好了学校地址');
  const own = await t.serve({ canvasHost: 'canvas.example.edu' });
  const visitor = await (await t.browser(own, { signedIn: false })).newPage();
  await visitor.goto(`${own.app}/`);
  t.ok(await t.becomes(visitor, () => document.querySelector('#f-base')?.value === 'https://canvas.example.edu'), '登录页自动填好学校地址');
  t.ok(await t.becomes(visitor, () => document.activeElement?.id === 'f-token'), '光标直接停在令牌框里');
  const tokenLink = () => visitor.locator('#token-link:visible').getAttribute('href', { timeout: 1000 }).catch(() => null);
  t.ok((await tokenLink()) === 'https://canvas.example.edu/profile/settings', '有按钮直达 Canvas 里生成令牌的那一页');
  await visitor.fill('#f-base', 'canvas');
  t.ok((await tokenLink()) === null, '地址没填完整就先不给');
  await visitor.fill('#f-base', 'other.example.edu/courses/1?x=2');
  t.ok((await tokenLink()) === 'https://other.example.edu/profile/settings', '改了地址，按钮跟着变');
}
