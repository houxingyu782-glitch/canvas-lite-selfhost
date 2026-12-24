/**
 * 启动测试用的 Chromium（e2e、真实账号巡检、生成图标共用）
 *
 * 默认用 Playwright 自己下载的浏览器；没下载过，或者容器里预装的是别的版本时，
 * 依次尝试环境变量 CHROMIUM_PATH 和常见的预装路径，不用再跑 npx playwright install。
 */
import fs from 'node:fs';
import { chromium } from 'playwright';

const PREINSTALLED = ['/opt/pw-browsers/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'];

export async function launchChromium(options = {}) {
  const launch = (executablePath) => chromium.launch({
    ...options,
    args: ['--no-sandbox', ...(options.args || [])],
    ...(executablePath ? { executablePath } : {}),
  });
  if (process.env.CHROMIUM_PATH) return launch(process.env.CHROMIUM_PATH);
  try {
    return await launch();
  } catch (err) {
    const found = /Executable doesn't exist/i.test(String(err && err.message)) && PREINSTALLED.find((file) => fs.existsSync(file));
    if (!found) throw err;
    return launch(found);
  }
}
