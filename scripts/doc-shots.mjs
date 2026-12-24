/**
 * 更新说明文档里的截图：先跑 npm run test:e2e（截图是它顺手拍的，全是模拟数据），再跑 npm run docs:shots。
 * 换之前先看一眼 test/screenshots/ 里的图对不对。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 文档里的名字 ← 测试拍的那张 */
const SHOTS = {
  setup: '01-setup',
  home: '02-today',
  feed: '03-feed',
  courses: '05-courses',
  grades: '06-grades',
  'course-grades': '06b-course-grades',
  course: '07-course',
  assignment: '08-assignment',
  search: '10-search',
  'home-dark': '11-today-dark',
  desktop: '13-desktop-panel',
};

for (const [name, shot] of Object.entries(SHOTS)) {
  fs.copyFileSync(path.join(ROOT, 'test', 'screenshots', `${shot}.png`), path.join(ROOT, 'docs', 'screenshots', `${name}.png`));
}
console.log(`换好了 ${Object.keys(SHOTS).length} 张`);
