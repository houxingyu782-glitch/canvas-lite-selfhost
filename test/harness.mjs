/**
 * 端到端测试的公共部分：起假 Canvas 和本地服务、开浏览器、登录、记结果。
 *
 * 一个场景 = 一个 async (t) => {} 函数，自己起服务、自己开页面，互不影响，所以能同时跑。
 * 端口都是随机的空闲端口，不会和正在运行的 npm start 冲突。
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLocalServer } from '../server/server.mjs';
import { launchChromium } from './browser.mjs';
import { createMock, TOKEN } from './mock-canvas.mjs';

export { TOKEN };
export const SHOTS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'screenshots');

const DEVICES = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1440, height: 900 } },
};

const tidy = (text) => (text || '').replace(/\s+/g, ' ').trim();

function createTest(browser) {
  const lines = [];
  const results = [];
  const errors = [];
  const cleanups = [];
  const pages = [];

  const t = {
    lines,
    results,
    allowed: /favicon|Failed to load resource/i, // 控制台里这些不算报错：接口故意返回错误时浏览器会自己记一条

    step(title) {
      lines.push(`  [${title}]`);
    },

    /** 记一项检查；失败了也接着往下跑，一次看到全部问题 */
    ok(condition, label) {
      results.push({ ok: !!condition, label });
      lines.push(`    ${condition ? '✓' : '✗'} ${label}`);
    },

    /** 起一套：假 Canvas + 本地服务。返回 { app, base, mock, stop, start }，后两个用来演示断网和恢复 */
    async serve({ data, ...options } = {}) {
      const mock = await createMock({ data });
      const slow = Number(process.env.SLOW); // SLOW=300：每个接口随机慢 0～300 毫秒，看检查有没有抢在数据前面
      if (slow) mock.delay = () => Math.random() * slow;
      const site = { mock, base: mock.url, app: '', server: null };
      let port = 0;
      site.start = async () => {
        site.server = createLocalServer({ allowInsecureLocal: true, ...options });
        await new Promise((resolve, reject) => {
          site.server.once('error', reject);
          site.server.listen(port, '127.0.0.1', resolve);
        });
        port = site.server.address().port;
        site.app = `http://127.0.0.1:${port}`;
      };
      site.stop = () => new Promise((resolve) => {
        site.server.closeAllConnections();
        site.server.close(resolve);
      });
      await site.start();
      cleanups.push(() => site.stop().catch(() => {}), () => mock.close());
      return site;
    },

    /** 开一个浏览器环境（互相不共享登录状态）。signedIn：直接带着令牌，省掉登录这一步 */
    async browser(site, { device = 'phone', signedIn = true, ...options } = {}) {
      const saved = { baseUrl: site.base, token: TOKEN, proxyUrl: '', theme: 'light' };
      const context = await browser.newContext({
        ...DEVICES[device],
        locale: 'zh-CN',
        serviceWorkers: 'block',
        reducedMotion: 'reduce',
        ...(signedIn ? { storageState: { cookies: [], origins: [{ origin: site.app, localStorage: [{ name: 'canvas-lite.config.v1', value: JSON.stringify(saved) }] }] } } : {}),
        ...options,
      });
      context.setDefaultTimeout(10000);
      context.on('page', (page) => {
        pages.push(page);
        page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
        page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
      });
      cleanups.push(() => context.close());
      return context;
    },

    async signIn(page, site, token = TOKEN) {
      await page.waitForSelector('#setup-form');
      await page.fill('#f-base', site.base);
      await page.fill('#f-token', token);
      await page.click('#setup-submit');
    },

    /** 数据是陆续到的，页面边到边画：等某块内容出现，等不到就算失败 */
    appears: (page, selector, hasText) => page.locator(selector, { hasText }).first().waitFor().then(() => true, () => false),

    /** 等某个条件成立（在浏览器里判断），等不到就算失败。不能用 async 函数：没等出结果就会当成已经成立 */
    becomes(page, check, arg) {
      if (check.constructor.name === 'AsyncFunction') throw new Error('becomes 的条件不能是 async 函数');
      return page.waitForFunction(check, arg).then(() => true, () => false);
    },

    text: async (page, selector) => tidy(await page.textContent(selector)),

    /** 每一个的文字，用 ｜ 连起来 */
    texts: async (page, selector) => (await page.locator(selector).allTextContents()).map(tidy).join('｜'),

    async shot(page, file, fullPage = true) {
      const style = await page.addStyleTag({ content: '.tabbar,.toast{visibility:hidden!important}' });
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(SHOTS, file), fullPage });
      await style.evaluate((node) => node.remove());
    },

    /** 收尾：浏览器里有没有报过错，关掉所有东西 */
    async finish(name, crash) {
      if (crash) {
        t.ok(false, `跑到一半出错：${String(crash.message).split('\n')[0]}`);
        if (crash.stack) lines.push(...String(crash.stack).split('\n').filter((line) => line.includes('/test/')).map((line) => `      ${line.trim()}`));
        await Promise.all(pages.map(async (page, i) => {
          if (page.isClosed()) return;
          await page.screenshot({ path: path.join(SHOTS, `出错-${name}-${i + 1}.png`) }).catch(() => {});
          lines.push(`      当时停在 ${page.url()}`);
        }));
      }
      const real = errors.filter((text) => !t.allowed.test(text));
      t.ok(!real.length, `控制台无报错${real.length ? `：${real.slice(0, 3).join(' | ')}` : ''}`);
      for (const cleanup of cleanups) await cleanup().catch(() => {});
    },
  };
  return t;
}

/** scenarios：{ 名字: 函数 }。同时跑几个看机器有几个核 */
export async function runScenarios(scenarios, options = {}) {
  await fs.mkdir(SHOTS, { recursive: true });
  // 上次出错时拍的已经过时了，留着会误导人
  for (const file of await fs.readdir(SHOTS)) if (file.startsWith('出错-')) await fs.rm(path.join(SHOTS, file));
  // 测试只和本机说话。不走系统代理：点外部链接时浏览器会提前去连，别让它真的连出去
  const browser = await launchChromium({ ...options, args: ['--no-proxy-server'] });
  const queue = Object.entries(scenarios);
  const all = [];
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [name, run] = next;
      const t = createTest(browser);
      const started = Date.now();
      let crash = null;
      try { await run(t); } catch (err) { crash = err; }
      await t.finish(name, crash);
      console.log(`\n${name}（${((Date.now() - started) / 1000).toFixed(1)} 秒）\n${t.lines.join('\n')}`);
      all.push(...t.results.map((r) => ({ ...r, scenario: name })));
    }
  };
  await Promise.all(Array.from({ length: Math.max(2, os.availableParallelism()) }, worker));
  await browser.close();
  return all;
}
