/* Canvas Lite · 画第一帧之前要做的事
 * 单独一个小文件、不延迟加载：先把外观定下来，深色模式打开时才不会闪一下白。
 * 不能写成页面里的内联脚本，安全策略（_headers）只允许运行站里的文件。
 */
(function () {
  'use strict';

  let theme = '';
  try { theme = JSON.parse(localStorage.getItem('canvas-lite.config.v1') || '{}').theme; } catch (e) { /* 读不了就跟随系统 */ }
  const dark = theme === 'dark' || (theme !== 'light' && !!window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]').content = dark ? '#0d1017' : '#f4f5f8';
}());
