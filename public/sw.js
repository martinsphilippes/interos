/*
 * Service worker do INTEROS e dos apps que os escritórios dão aos clientes deles (/app/<endereço>), que têm outra marca:
 * nada do INTEROS aparece neles. Altere CACHE_VERSION para invalidar caches antigos.
 */
const CACHE_VERSION = "interos-v3";
const PRECACHE = [
  "/offline",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
  "/icons/favicon.svg",
  "/icons/logo.svg",
];

/** App do escritório a que o endereço pertence ("/app/alfa"), ou "" no INTEROS. */
const appOf = (url) => (/^\/app\/[^/]+/.exec(new URL(url, self.location.origin).pathname) || [""])[0];

/** Sem internet no app de um escritório. Vai embutida: é a única página dele que precisa abrir sem rede. */
const APP_OFFLINE = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sem internet</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f6f7f9;color:#0f172a;font:16px/1.5 system-ui,sans-serif}main{max-width:22rem;padding:1.5rem;text-align:center}h1{font-size:1.375rem;margin:0 0 .5rem}p{margin:0 0 1.5rem;color:#475569}a{display:block;padding:.875rem 1.25rem;border-radius:.875rem;background:#0f172a;color:#fff;font-weight:600;text-decoration:none}</style></head><body><main><h1>Sem internet</h1><p>Verifique a conexão do aparelho. Os seus documentos continuam guardados.</p><a href="">Tentar de novo</a></main></body></html>`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => Promise.allSettled(PRECACHE.map((url) => cache.add(url))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

function isStaticAsset(url) {
  return url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/");
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Navegações: rede primeiro, fallback para a página offline.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        if (appOf(url)) return new Response(APP_OFFLINE, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } });
        const cache = await caches.open(CACHE_VERSION);
        const offline = await cache.match("/offline");
        return offline || new Response("Você está offline.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
      }),
    );
    return;
  }

  // Assets estáticos com hash: cache primeiro.
  if (isStaticAsset(url)) {
    event.respondWith(
      caches.open(CACHE_VERSION).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        return response;
      }),
    );
  }
});

// Push: payload JSON { title, body, url, icon?, tag? }. Um aviso com a mesma etiqueta toma o lugar do anterior.
self.addEventListener("push", (event) => {
  let data = { title: "INTEROS", body: "", url: "/meu-dia" };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch {
    if (event.data) data.body = event.data.text();
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "INTEROS", {
      body: data.body || "",
      icon: data.icon || "/icons/icon-192.png",
      ...(appOf(data.url || "/") ? {} : { badge: "/icons/icon-192.png" }),
      ...(data.tag ? { tag: data.tag, renotify: true } : {}),
      data: { url: data.url || "/meu-dia" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/meu-dia", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (clients) => {
      // Janela do mesmo lugar: o aviso de um escritório não abre por cima do outro nem do INTEROS.
      const client = clients.find((c) => "focus" in c && appOf(c.url) === appOf(target));
      if (!client) return self.clients.openWindow(target);
      await client.focus();
      // Janela aberta antes do service worker não aceita ser levada a outro endereço.
      return client.navigate(target).catch(() => self.clients.openWindow(target));
    }),
  );
});
