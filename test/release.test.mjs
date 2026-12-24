/** 发版前最容易忘的几件事：版本号没改齐、改了文件没盖章、新文件没放进离线清单、样式在手机上的老毛病 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { fingerprint, shellFiles, stamps } from '../scripts/stamp.mjs';

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const index = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');

test('所有地方的版本号一致', () => {
  const { versions } = stamps();
  assert.equal(new Set(Object.values(versions)).size, 1, `版本号不一致，跑一下 npm run stamp -- 版本号：${JSON.stringify(versions, null, 2)}`);
});

test('sw.js 里的内容摘要是最新的', () => {
  assert.equal(stamps().fingerprint, fingerprint(), '改过 public/ 里的文件，跑一下 npm run stamp，不然用户一直看到旧版');
});

test('换行写法不影响内容摘要（Windows 上 Git 可能把 LF 换成 CRLF）', () => {
  const crlf = (file) => {
    const raw = fs.readFileSync(path.join(PUBLIC, file));
    return file.endsWith('.png') ? raw : Buffer.from(raw.toString('utf8').replace(/\r?\n/g, '\r\n'));
  };
  assert.equal(fingerprint(crlf), fingerprint());
});

test('首页用到的文件都在离线清单里，清单里的文件都存在', () => {
  const shell = shellFiles();
  const used = Array.from(index.matchAll(/(?:src|href)="((?!https?:|#)[^"]+)"/g), (m) => m[1]);
  assert.ok(used.length > 8);
  assert.deepEqual(used.filter((file) => !shell.includes(file)), []);
  assert.deepEqual(shell.filter((file) => !fs.existsSync(path.join(PUBLIC, file))), []);
});

test('首页没有内联脚本（安全策略不让跑，写了也没用）', () => {
  assert.doesNotMatch(index, /<script(?![^>]*\bsrc=)[^>]*>|\son\w+=/i);
});

test('悬停样式只给有鼠标的设备：手机上点过之后 :hover 会一直粘在那里', () => {
  const css = fs.readFileSync(path.join(PUBLIC, 'css/style.css'), 'utf8').replace(/\/\*[^]*?\*\//g, '');
  const loose = css.split('\n').filter((line) => line.includes(':hover') && !line.startsWith('@media (hover: hover) {'));
  assert.deepEqual(loose, [], '写成一行：@media (hover: hover) { .x:hover { … } }；手指按住的样式加在 @media (hover: none) 那一段');
});
