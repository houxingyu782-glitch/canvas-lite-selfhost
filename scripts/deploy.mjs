/**
 * 在 GitHub Actions 里部署到 Cloudflare Pages，再到网站上核对是不是真的换成了新版。
 * .github/workflows/deploy.yml 测试全过以后运行它。在自己电脑上部署不用它，见 维护说明.md 第 5 节。
 *
 * 要用的都存在仓库的 Secrets 里，从环境变量读：
 *   CLOUDFLARE_API_TOKEN      没存就跳过，不算失败
 *   CLOUDFLARE_ACCOUNT_ID
 *   CLOUDFLARE_PAGES_PROJECT  账户里有好几个 Pages 项目时才要，写明是哪一个
 *
 * 公开仓库的运行记录谁都看得到，所以网址、项目名、账户 ID 一个都不能写出去。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 运行 wrangler。它会把网址打出来，所以输出先收着 */
function wrangler(args, env) {
  return new Promise((resolve) => {
    const child = spawn('npx', ['wrangler', ...args], { cwd: ROOT, env: { ...process.env, ...env, WRANGLER_SEND_METRICS: 'false' } });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('error', (err) => resolve({ ok: false, output: err.message }));
    child.on('close', (code) => resolve({ ok: code === 0, output }));
  });
}

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const timeout = () => ({ signal: AbortSignal.timeout(20000) });

/** 参数只有测试时才传 */
export async function deploy({ env = process.env, fetch = globalThis.fetch, run = wrangler, log = console.log, wait = pause } = {}) {
  const [token, account, wanted] = ['API_TOKEN', 'ACCOUNT_ID', 'PAGES_PROJECT'].map((name) => (env[`CLOUDFLARE_${name}`] || '').trim());
  if (!token) return void log('::notice::仓库里没有存 CLOUDFLARE_API_TOKEN，只跑测试，不部署。');
  // 都是复制粘贴来的，先看样子对不对，不然后面的报错看不懂
  if (/[^\w-]/.test(token)) throw new Error('CLOUDFLARE_API_TOKEN 存得不对：只要令牌那一串，前后不要带别的字。');
  if (!/^[0-9a-f]{32}$/i.test(account)) throw new Error(`CLOUDFLARE_ACCOUNT_ID ${account ? '存得不对' : '还没存'}：要的是 Cloudflare 账户 ID，32 位字母和数字。`);

  const api = env.CLOUDFLARE_API_BASE_URL || 'https://api.cloudflare.com/client/v4';
  const cloudflare = async (what) => {
    const res = await fetch(`${api}/accounts/${account}/pages/${what}`, { headers: { Authorization: `Bearer ${token}` }, ...timeout() }).catch(() => null);
    if (!res || res.status >= 500) throw new Error(`Cloudflare 现在${res ? `出错了（${res.status}）` : '连不上'}，过一会儿再跑一次。`);
    const body = await res.json().catch(() => ({}));
    if (res.ok && body.success) return body.result;
    const codes = (body.errors || []).map((e) => e.code).join('、');
    throw new Error(`在 Cloudflare 查不到项目（${res.status}${codes ? `，代码 ${codes}` : ''}）。检查 Secrets 里的几样：CLOUDFLARE_API_TOKEN 有没有复制完整、过期没有，权限要有 Account → Cloudflare Pages → Edit；CLOUDFLARE_ACCOUNT_ID 对不对${wanted ? '；CLOUDFLARE_PAGES_PROJECT 有没有写错' : ''}。`);
  };
  let project;
  if (wanted) {
    project = await cloudflare(`projects/${encodeURIComponent(wanted)}`);
  } else {
    const all = await cloudflare('projects');
    if (!all.length) throw new Error('这个账户里还没有 Pages 项目，先照 README「部署到自己的 Cloudflare Pages」建一个。');
    if (all.length > 1) throw new Error('账户里不止一个 Pages 项目，在仓库的 Secrets 里存上 CLOUDFLARE_PAGES_PROJECT，写明是哪一个。');
    [project] = all;
  }

  const { ok, output } = await run(['pages', 'deploy', 'public', '--project-name', project.name, '--branch', project.production_branch], { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account });
  if (!ok) {
    log(output
      .replace(/(https?:\/\/)?[\w.-]*pages\.dev[^\s\x1b]*/g, '***')
      .replaceAll(token, '***')
      .replaceAll(account, '***')
      .replace(new RegExp(`(?<![\\w-])${project.name}(?![\\w-])`, 'g'), '***'));
    throw new Error('没有部署成功，原因在上面。');
  }

  // 「部署成功」只说明文件传上去了。到网站上看一眼，确实换成了这一版、代理也在工作才算数
  const site = `https://${project.subdomain}`;
  const wantedFile = fs.readFileSync(path.join(ROOT, 'public', 'sw.js'), 'utf8'); // 版本号和全部文件的摘要都在里面
  let live = '';
  for (let tries = 0; tries < 24 && live !== wantedFile; tries += 1) {
    if (tries) await wait(5000);
    live = await fetch(`${site}/sw.js?${tries}`, timeout()).then((res) => (res.ok ? res.text() : ''), () => '');
  }
  if (live !== wantedFile) {
    if (/const CACHE = /.test(live)) throw new Error('文件传上去了，但等了两分钟，网站上还是旧版。到 Cloudflare 的 Deployments 里看一眼。');
    return void log('::warning::文件传上去了，但打不开网站核对（可能设了访问限制）。自己打开「设置」看一眼版本号。');
  }
  const { canvas } = await fetch(`${site}/api/canvas-lite`, timeout()).then((res) => res.json()).catch(() => ({}));
  if (!canvas) throw new Error('网页换好了，但代理没有给出学校地址。检查 Pages 项目里的 CANVAS_ORIGIN，改完要重新部署。');
  return void log(`::notice::部署好了，网站上已经是 v${wantedFile.match(/const VERSION = '([^']*)'/)[1]}。`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  deploy().catch((err) => {
    console.log(`::error::${err.message}`);
    process.exitCode = 1;
  });
}
