// 企業縁占 Service Worker
// 画面(HTML)：最新を優先し、遅い・圏外の時は保存済みを表示 ／ 画像・フォント：保存済みを優先
const CACHE = "enishi-v17";
const FONTS = "enishi-fonts-v1"; // アプリ更新でも消さない（再ダウンロードを防ぐ）
const SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./icon-192.png?v=2",
  "./icon-512.png?v=2",
  "./maskable-512.png?v=2",
  "./apple-touch-icon.png?v=2",
  "./favicon-64.png?v=2",
];
const FONT_HOSTS = ["fonts.googleapis.com", "fonts.gstatic.com"];
const NAV_TIMEOUT = 2500;

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith("enishi-") && k !== CACHE && k !== FONTS).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function cacheFirst(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) await cache.put(req, res.clone());
  return res;
}

async function freshPage(e) {
  const cache = await caches.open(CACHE);
  const net = fetch(e.request).then(async res => {
    if (res.ok) await cache.put("./index.html", res.clone());
    return res;
  });
  e.waitUntil(net.catch(() => {}));
  const saved = () => cache.match("./index.html");
  const slow = new Promise(r => setTimeout(r, NAV_TIMEOUT)).then(saved);
  try {
    return (await Promise.race([net, slow])) || (await net);
  } catch (err) {
    return (await saved()) || Response.error();
  }
}

self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  if (FONT_HOSTS.includes(url.hostname)) return e.respondWith(cacheFirst(e.request, FONTS));
  if (url.origin !== location.origin) return; // Gemini などの外部通信には関与しない
  if (e.request.mode === "navigate") return e.respondWith(freshPage(e));
  e.respondWith(cacheFirst(e.request, CACHE));
});
