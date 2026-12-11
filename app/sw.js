/* 健康档案 · Service Worker
   ★ 2026-12-04 改：旧版是 cache-first 且 CACHE 名写死 'ha-v2'，
     重新部署后首次打开仍是旧页面（旧内嵌数据 + 旧 JS），必须手动清缓存。
     现在：页面与代码走 network-first（部署即生效），字体/图标走 cache-first，
     /api/ 永远走网络（数据不能缓存旧值）。
   ★ 改这个文件里的 CACHE 名 = 强制所有设备丢弃旧缓存。 */
const CACHE = 'ha-v3-20261204';

self.addEventListener('install', e => { self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
  ).then(() => self.clients.claim()));
});

const put = (req, res) => {
  if (res && res.status === 200 && res.type === 'basic') {
    const copy = res.clone();
    caches.open(CACHE).then(c => c.put(req, copy));
  }
  return res;
};

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.pathname.includes('/api/')) return;          // 数据接口不缓存
  /* ★ 2026-12-12：自定义后端地址可能不含 /api/（如 /mydata）——带数据查询参数的一律不缓存，
     否则 GET 拉取落进 cache-first，永远命中旧缓存（409→合并旧档→再 409 死循环）。 */
  if (url.searchParams.has('health') || url.searchParams.has('token') || url.searchParams.has('ai_report')) return;
  const isDoc = e.request.mode === 'navigate' || url.pathname === '/' || /\.html?$/.test(url.pathname);
  const isCode = /\.(js|css|webmanifest)$/.test(url.pathname);
  if (isDoc || isCode) {
    /* network-first：拿最新的，断网才用缓存。
       ★ 2026-12-10：match 带 ignoreSearch —— 首次是带 ?token= 打开的，
       缓存键带着查询串，之后离线访问干净的地址就匹配不上、落成白屏。 */
    e.respondWith(fetch(e.request).then(res => put(e.request, res))
      .catch(() => caches.match(e.request, { ignoreSearch: true })));
    return;
  }
  /* 字体 / 图标等静态资源：cache-first */
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(res => put(e.request, res))));
});
