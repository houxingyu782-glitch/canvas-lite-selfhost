/** GitHub Actions 里的部署脚本：部署到哪、怎么核对、出错时怎么说，以及不在公开的运行记录里露出网址 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { deploy } from '../scripts/deploy.mjs';
import { stamps } from '../scripts/stamp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NEW = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
const OLD = "const CACHE = 'canvas-lite-v2.4.1';";
const ACCOUNT = '0123456789abcdef'.repeat(2);
const secrets = { CLOUDFLARE_API_TOKEN: 'token-for-test\n', CLOUDFLARE_ACCOUNT_ID: ACCOUNT };
const site = { name: 'some-site', subdomain: 'some-site-x1y.pages.dev', production_branch: 'main' };

/** pages：每次去网站上看 sw.js 看到什么，null 是打不开；最后一个一直重复 */
async function attempt({ env = secrets, projects = [site], status = 200, wrangler = { ok: true, output: '' }, pages = [NEW], canvas = 'https://canvas.example.edu' } = {}) {
  const lines = [];
  const runs = [];
  let looked = 0;
  const fetch = async (address, options) => {
    const url = new URL(address);
    if (url.host === 'api.cloudflare.com') {
      if (status === null) throw new TypeError('fetch failed');
      assert.equal(url.pathname.split('/')[4], ACCOUNT);
      assert.equal(options.headers.Authorization, 'Bearer token-for-test');
      const name = url.pathname.split('/projects/')[1];
      return Response.json({ success: status === 200, errors: status === 200 ? [] : [{ code: 10000, message: 'some-site' }], result: name ? projects.find((p) => p.name === name) : projects }, { status });
    }
    assert.equal(url.host, site.subdomain);
    if (url.pathname === '/api/canvas-lite') return Response.json({ canvas });
    const page = pages[Math.min(looked, pages.length - 1)];
    looked += 1;
    if (page === null) throw new TypeError('fetch failed');
    return new Response(page);
  };
  const run = async (args, env) => { runs.push({ args: args.join(' '), env }); return wrangler; };
  let error = '';
  await deploy({ env, fetch, run, log: (line) => lines.push(line), wait: async () => {} }).catch((err) => { error = err.message; });
  const said = [...lines, error].join('\n');
  assert.doesNotMatch(said, /token-for-test|0123456789abcdef|some-site(?!-selfhost)|pages\.dev/, '运行记录谁都看得到，这些不能露出来');
  return { said, error, runs, looked };
}

test('部署：发到生产分支，等网站上真的换成这一版才算成功', async () => {
  const { said, error, runs, looked } = await attempt({ pages: [OLD, null, NEW] });
  assert.equal(error, '');
  assert.deepEqual(runs, [{ args: 'pages deploy public --project-name some-site --branch main', env: { CLOUDFLARE_API_TOKEN: 'token-for-test', CLOUDFLARE_ACCOUNT_ID: ACCOUNT } }]);
  assert.equal(looked, 3);
  assert.match(said, new RegExp(`已经是 v${stamps().versions['package.json'].replaceAll('.', '\\.')}`));
});

test('部署：没存钥匙就跳过，不算失败；没存全、存错了，说清楚是哪一样', async () => {
  const none = await attempt({ env: {} });
  assert.equal(none.error, '');
  assert.match(none.said, /不部署/);
  assert.match((await attempt({ env: { CLOUDFLARE_API_TOKEN: 'token-for-test' } })).error, /ACCOUNT_ID 还没存/);
  assert.match((await attempt({ env: { ...secrets, CLOUDFLARE_ACCOUNT_ID: `https://dash.example.com/${ACCOUNT}` } })).error, /ACCOUNT_ID 存得不对/);
  assert.match((await attempt({ env: { ...secrets, CLOUDFLARE_API_TOKEN: 'curl -H "Authorization: Bearer token-for-test"' } })).error, /API_TOKEN 存得不对/);
});

test('部署：有好几个项目时要写明是哪一个', async () => {
  const projects = [{ ...site, name: 'another', subdomain: 'another.pages.dev' }, site];
  const unclear = await attempt({ projects });
  assert.match(unclear.error, /不止一个 Pages 项目/);
  assert.equal(unclear.runs.length, 0);
  assert.match((await attempt({ projects: [] })).error, /还没有 Pages 项目/);
  assert.match((await attempt({ projects, env: { ...secrets, CLOUDFLARE_PAGES_PROJECT: 'some-site' } })).runs[0].args, /--project-name some-site /);
});

test('部署：出错时说得出原因', async () => {
  assert.match((await attempt({ status: 403 })).error, /403，代码 10000.*权限要有/);
  assert.match((await attempt({ status: 503 })).error, /出错了（503）/);
  assert.match((await attempt({ status: null })).error, /连不上/);
  const refused = await attempt({ wrangler: { ok: false, output: `/work/some-site-selfhost token-for-test some-site-x1y.pages.dev \x1b[4mhttps://ab12.some-site-x1y.pages.dev/x\x1b[0m /${ACCOUNT}/some-site/：空间满了` } });
  assert.match(refused.said, /^\/work\/some-site-selfhost \*{3} \*{3} \x1b\[4m\*{3}\x1b\[0m \/\*{3}\/\*{3}\/：空间满了\n没有部署成功/);
  assert.match((await attempt({ pages: [OLD] })).error, /还是旧版/);
  assert.match((await attempt({ canvas: null })).error, /CANVAS_ORIGIN/);
});

test('部署：网站打不开时只提醒，不算失败', async () => {
  const { said, error } = await attempt({ pages: [null] });
  assert.equal(error, '');
  assert.match(said, /::warning::/);
});

test('自动任务：测试在部署前面，只有 main 会部署，钥匙只给部署那一步', () => {
  const steps = fs.readFileSync(path.join(ROOT, '.github/workflows/deploy.yml'), 'utf8').split(/\n {6}- /);
  const last = steps.pop();
  assert.ok(steps.some((step) => step === 'run: npm test'));
  assert.match(last, /if: github\.ref == 'refs\/heads\/main'\n {8}run: node scripts\/deploy\.mjs/);
  assert.equal(last.match(/secrets\./g).length, 3);
  assert.doesNotMatch(steps.join(), /secrets\./);
});
