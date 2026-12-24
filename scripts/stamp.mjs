/**
 * 给应用盖章：版本号写到所有该写的地方，重新计算 sw.js 里的内容摘要。
 *
 *   npm run stamp             改了 public/ 里的文件之后跑一次
 *   npm run stamp -- 2.5.1    发新版本：顺便改版本号
 *
 * 应用文件整套存在用户的浏览器里，只有 sw.js 变了才会重新下载。忘了盖章，
 * 用户就永远看到旧版，所以 test/release.test.mjs 会检查摘要对不对、版本号齐不齐。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const JS_VERSION = /(const VERSION = ')([^']*)(')/;
const FINGERPRINT = /(const FINGERPRINT = ')([^']*)(')/;

/** sw.js 里列的应用文件；「./」就是首页 */
export function shellFiles() {
  const list = read('public/sw.js').match(/const SHELL = \[([^\]]*)\]/)[1];
  return Array.from(list.matchAll(/'\.\/([^']*)'/g), (m) => m[1] || 'index.html');
}

export function fingerprint(load = (file) => fs.readFileSync(path.join(ROOT, 'public', file))) {
  const hash = createHash('sha256');
  // _headers 也算：安全策略是跟着文件一起存下来的
  for (const file of [...shellFiles(), '_headers']) {
    const raw = load(file);
    // 换行写法不算内容：老的 Windows 检出里可能还是 CRLF，不抹平的话两台电脑算出来不一样
    hash.update(file).update(/\.(png|ico|woff2)$/.test(file) ? raw : raw.toString('utf8').replace(/\r\n/g, '\n'));
  }
  return hash.digest('hex').slice(0, 12);
}

/** 每个地方现在写的是什么 */
export function stamps() {
  const lock = JSON.parse(read('package-lock.json'));
  return {
    versions: {
      'public/js/app.js': read('public/js/app.js').match(JS_VERSION)[2],
      'public/sw.js': read('public/sw.js').match(JS_VERSION)[2],
      'package.json': JSON.parse(read('package.json')).version,
      'package-lock.json': lock.version,
      'package-lock.json › packages': lock.packages[''].version,
    },
    fingerprint: read('public/sw.js').match(FINGERPRINT)[2],
  };
}

function edit(file, change) {
  fs.writeFileSync(path.join(ROOT, file), change(read(file)));
}

function stamp(version) {
  if (version) {
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`版本号要写成 2.5.1 这样，收到的是「${version}」`);
    edit('public/js/app.js', (text) => text.replace(JS_VERSION, `$1${version}$3`));
    edit('public/sw.js', (text) => text.replace(JS_VERSION, `$1${version}$3`));
    // 直接改文字，不用 npm install 重新生成：它会把锁文件里的依赖也动了
    const top = /("name": "canvas-lite",\s+"version": ")([^"]*)(")/g;
    edit('package.json', (text) => text.replace(top, `$1${version}$3`));
    edit('package-lock.json', (text) => text.replace(top, `$1${version}$3`));
  }
  const mark = fingerprint();
  edit('public/sw.js', (text) => text.replace(FINGERPRINT, `$1${mark}$3`));
  console.log(`版本 ${stamps().versions['public/js/app.js']}，内容摘要 ${mark}`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) stamp(process.argv[2]);
