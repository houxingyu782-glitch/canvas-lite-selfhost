/**
 * 端到端测试：真浏览器 + 假 Canvas + 本地服务
 *
 *   node test/e2e.mjs            全部场景（同时跑，十来秒）
 *   node test/e2e.mjs 离线       只跑名字里带这几个字的
 *   node test/e2e.mjs --headed   看得见浏览器
 */
import { runScenarios } from './harness.mjs';
import { directLinks, downloads, moduleLinks, searching, settings } from './e2e/corners.mjs';
import { course } from './e2e/course.mjs';
import { desktop } from './e2e/desktop.mjs';
import { history } from './e2e/history.mjs';
import { login } from './e2e/login.mjs';
import { messy } from './e2e/messy.mjs';
import { offline } from './e2e/offline.mjs';
import { phone } from './e2e/phone.mjs';
import { limited } from './e2e/limited.mjs';
import { manyItems, rareFeedback, rareMoments } from './e2e/rare.mjs';
import { trouble } from './e2e/trouble.mjs';

const SCENARIOS = {
  离线打开和应用更新: offline,
  '手机：登录和主页面': phone,
  '手机：看一门课': course,
  登录: login,
  桌面布局: desktop,
  '学校关了 Planner 和日历、放假没有课': limited,
  真实但不规整的数据: messy,
  '刷新失败、令牌失效、退出登录': trouble,
  后退回到原来的位置: history,
  '直接打开链接、点数字和日期': directLinks,
  '搜索：键盘和各种结果': searching,
  文件下载不了: downloads,
  '设置里的按钮、换令牌换到一半': settings,
  '模块：讨论和老师贴的链接': moduleLinks,
  '少见的评语、评分表和成绩页': rareFeedback,
  '东西太多，没有全列出来': manyItems,
  '只用键盘、改窗口大小、页面一直开着': rareMoments,
};

const words = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const picked = Object.entries(SCENARIOS).filter(([name]) => !words.length || words.some((word) => name.includes(word)));
const started = Date.now();
const results = await runScenarios(Object.fromEntries(picked), { headless: !process.argv.includes('--headed') });
const failed = results.filter((r) => !r.ok);

console.log(`\n通过 ${results.length - failed.length} 项，失败 ${failed.length} 项（${((Date.now() - started) / 1000).toFixed(1)} 秒）`);
if (failed.length) {
  console.log(`失败项：\n${failed.map((r) => ` - ${r.scenario}：${r.label}`).join('\n')}`);
  process.exitCode = 1;
}
