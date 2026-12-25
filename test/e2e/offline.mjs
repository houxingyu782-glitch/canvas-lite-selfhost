/** 断网也能打开；发了新版本以后自己换上，但不打断正在用的人 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seal } from '../../scripts/stamp.mjs';

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'public');

export async function offline(t) {
  // 用一份复制出来的网页文件，后面好假装发新版本
  const publicDir = await fs.mkdtemp(path.join(os.tmpdir(), 'canvas-lite-'));
  await fs.cp(PUBLIC, publicDir, { recursive: true });
  const app = path.join(publicDir, 'js', 'app.js');
  const release = async (version) => {
    await fs.writeFile(app, (await fs.readFile(app, 'utf8')).replace(/(const VERSION = ')[^']*'/, `$1${version}'`));
    seal(publicDir);
  };
  await release('1.0.1');

  try {
    const site = await t.serve({ publicDir });
    const context = await t.browser(site, { serviceWorkers: 'allow' });
    const page = await context.newPage();
    const version = () => t.text(page, '.page-foot');
    const settings = async () => {
      await page.goto(`${site.app}/#/me`);
      await page.waitForSelector('.profile-card');
    };

    t.step('断网打开');
    await page.goto(`${site.app}/#/home`);
    await page.waitForSelector('.page-today .agenda');
    t.ok(await t.becomes(page, () => !!navigator.serviceWorker.controller), '应用文件存到本机');
    await t.becomes(page, () => localStorage.getItem('canvas-lite.data.modules:101'));
    // 把存下来的数据改成 10 分钟前的：刚取的数据不会马上又去刷新
    await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('canvas-lite.data.')).forEach((key) => {
      const raw = localStorage.getItem(key);
      localStorage.setItem(key, String(Number.parseInt(raw, 10) - 600000) + raw.slice(raw.indexOf('|')));
    }));
    await site.stop();
    await context.setOffline(true);
    await page.reload();
    t.ok(await t.appears(page, '.agenda-row', 'Problem Set 4'), '断网时照样打开，显示上次的数据');
    t.ok(await t.appears(page, '.note-warn', '当前离线，显示的是'), '写明是离线，以及数据是什么时候的');
    t.ok(await page.evaluate(() => getComputedStyle(document.querySelector('.page-header h1'), '::after').content.includes('离线')), '标题旁边有「离线」标记');
    await page.goto(`${site.app}/#/course/101?tab=modules`);
    t.ok(await t.appears(page, '.module', 'Week 10'), '之前加载过的课程内容也能看');
    await t.shot(page, '16-offline.png', false);

    t.step('恢复网络');
    await site.start();
    await context.setOffline(false);
    t.ok(await t.becomes(page, () => !document.querySelector('.note-warn') && !document.documentElement.classList.contains('is-offline')), '联网后自动更新，提示消失');

    t.step('发了新版本');
    await settings();
    t.ok((await version()).includes('v1.0.1'), '现在是 1.0.1');
    const before = await fs.readFile(app);
    await release('1.0.2');
    const after = await fs.readFile(app);
    await fs.writeFile(app, before); // 正在部署：sw.js 已经是新的，别的文件还有旧的
    const installed = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      const worker = new Promise((resolve) => { reg.addEventListener('updatefound', () => resolve(reg.installing)); });
      await reg.update();
      const next = await worker;
      return new Promise((resolve) => {
        const done = () => /redundant|activated/.test(next.state) && resolve(next.state);
        next.addEventListener('statechange', done);
        done();
      });
    });
    t.ok(installed === 'redundant' && (await page.evaluate(() => caches.keys())).length === 1, '新旧文件混在一起时不装，继续用旧的一整套');
    await fs.writeFile(app, after);
    await page.reload(); // 重新打开应用：先出来的是旧版，后台发现有新版，马上换上
    t.ok(await t.appears(page, '.page-foot', 'v1.0.2'), '重新打开后自己换成 1.0.2');
    t.ok((await page.evaluate(() => caches.keys())).length === 1, '旧版本的文件已删掉');

    t.step('正在用的时候发了新版本');
    await release('1.0.3');
    await page.evaluate(() => sessionStorage.removeItem('canvas-lite.updated')); // 同一分钟内只自动刷新一次，这里连着测，先放行
    await page.mouse.click(5, 5);
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    t.ok(await t.appears(page, '.setting-label', '新版本下载好了'), '设置页提示可以换上新版本');
    t.ok((await version()).includes('v1.0.2'), '不会在用到一半时自己刷新');
    const other = await context.newPage(); // 切到别的标签页，这一页就到了后台
    await other.bringToFront();
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { get: () => true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    t.ok(await t.appears(page, '.page-foot', 'v1.0.3'), '切到后台时悄悄换上');

    t.step('一直没关，过了很久再切回来');
    await release('1.0.4');
    await page.evaluate(() => {
      sessionStorage.removeItem('canvas-lite.updated');
      const later = Date.now() + 2 * 3600000;
      Date.now = () => later;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    t.ok(await t.appears(page, '.page-foot', 'v1.0.4'), '自己去看有没有新版本');
  } finally {
    await fs.rm(publicDir, { recursive: true, force: true });
  }
}
