/* Canvas Lite · Service Worker
 * 应用本身（HTML / CSS / JS / 图标）整套存在本机：打开时不等网络，断网也能开。
 * Canvas 数据不经过这里，永远走网络；取不到时由页面拿上次的数据顶着，并写明是什么时候的。
 *
 * 更新：这个文件一变，浏览器就在后台把新的一整套下载好，齐了才换上去，所以不会新旧文件混用。
 * 页面收到「换好了」的通知后，找不打扰人的时候刷新（app.js 的「应用更新」）。
 *
 * VERSION 和 FINGERPRINT 由 npm run stamp 写入，不要手改。FINGERPRINT 是下面这些文件的内容摘要：
 * 文件改了却没更新它，浏览器会一直用旧的，或者怎么都装不上，所以 npm test 会检查。
 */
const VERSION = '2.5.1';
const FINGERPRINT = '6cb4c364b738-23f0bf279901';
const CACHE = `canvas-lite-v${VERSION}-${FINGERPRINT}`;

const SHELL = [
  './',
  './css/style.css',
  './js/boot.js',
  './js/logic.js',
  './js/grades.js',
  './js/api.js',
  './js/store.js',
  './js/richtext.js',
  './js/dom.js',
  './js/app.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-32.png',
  './icons/icon-192.png',
  './icons/apple-touch-icon.png',
];

/** 下载到的脚本和样式是不是同一版。正在部署的那一两秒，可能拿到一半新一半旧，存下来就会一直坏着。
 *  算法和 scripts/stamp.mjs 的 digest 一样。首页不核对：有的平台会往里面加统计代码 */
async function intact(cache) {
  let all = '';
  for (const url of SHELL.filter((x) => /\.(js|css)$/.test(x))) {
    all += url.slice(2) + (await (await cache.match(url)).text()).replace(/\r\n/g, '\n');
  }
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(all)));
  const hex = Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return FINGERPRINT.startsWith(hex.slice(0, 12));
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // reload：绕过浏览器自己的缓存。有一个没下载成，或者新旧混在一起，就整套不装，继续用旧的，下次再来
    await cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' })));
    if (!(await intact(cache))) {
      await caches.delete(CACHE);
      throw new Error('下载到的文件不是同一版，下次再装');
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith('canvas-lite-') && name !== CACHE).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // 只有一个页面，打开哪个地址都是它
    return (await cache.match(request.mode === 'navigate' ? './' : request)) || fetch(request);
  })());
});
