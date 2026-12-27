// The service worker: opens the app without internet, and shows the wicket alerts.
// The build fills in the two values below (see vite.config.ts).
const VERSION = "__VERSION__";
const FILES = ["__FILES__"];

const CACHE = `app-${VERSION}`;
/** After this long, a sleeping server is treated like no internet. */
const PAGE_WAIT_MS = 4000;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

/** The newest page if the server answers in time, or the saved one. */
async function openPage(request) {
  const saved = await caches.match("/");
  try {
    const page = await fetch(request, saved && { signal: AbortSignal.timeout(PAGE_WAIT_MS) });
    if (page.ok || !saved) return page;
  } catch (error) {
    if (!saved) throw error;
  }
  return saved;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // The app keeps the match data itself, so nothing from the API is saved here.
  if (request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api")) return;
  if (request.mode === "navigate") {
    event.respondWith(openPage(request));
  } else {
    event.respondWith(caches.match(request).then((saved) => saved ?? fetch(request)));
  }
});

self.addEventListener("push", (event) => {
  const { title, body, url } = event.data.json();
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/icon-192.png",
      badge: "/badge.png",
      tag: "wicket", // A new wicket takes the place of the last one.
      renotify: true,
      data: { url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data.url, location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => w.url.split("#")[0] === url);
      return open ? open.focus() : self.clients.openWindow(url);
    }),
  );
});