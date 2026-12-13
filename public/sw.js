const CACHE_NAME = 'fso-assistant-v9';

const PRECACHE_URLS = [
  '/',
  '/fbos',
  '/documents',
  '/samples',
  '/cases',
  '/agent',
  '/reports',
  '/manifest.json',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
  '/templates/01_Complaint_Resolution_Letter.docx',
  '/templates/02_Inspection_Report_116_Marks.docx',
  '/templates/03_Form_VA_Sampling_Notice.docx',
  '/templates/04_Notice_Vendor_Disclosure.docx',
  '/templates/05_Cash_Memo.docx',
  '/templates/06_Seizure_Memo_Form_II.docx',
  '/templates/07_Order_of_Seizure_Form_III.docx',
  '/templates/Non_Compliance_Report_Template.docx',
  '/templates/Sec32_Improvement_Notice_Template.docx',
  '/templates/Panchnama_Marathi_English_Template.docx',
  '/templates/Form_VA_Sampling_Notice_Template.docx',
  '/data/fssReference.json',
  '/pdf.worker.min.mjs',
  '/tessdata/worker.min.js',
  '/tessdata/eng.traineddata.gz',
  '/tessdata/mar.traineddata.gz',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => {
        return Promise.allSettled(
          PRECACHE_URLS.map((url) => cache.add(new Request(url, { cache: 'reload' })))
        );
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  const isLocalDev = url.hostname === 'localhost' || url.hostname === '127.0.0.1';

  // Static assets, worker, templates & Next bundles: cache-first in production, network-first on localhost dev
  if (
    (!isLocalDev && url.pathname.startsWith('/_next/static/')) ||
    url.pathname.startsWith('/data/') ||
    url.pathname.startsWith('/templates/') ||
    url.pathname.startsWith('/tessdata/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/pdf.worker.min.mjs' ||
    url.pathname === '/manifest.json'
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const networkFetch = fetch(request)
          .then((response) => {
            if (response && response.ok && !response.redirected) {
              const copy = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
            }
            return response;
          })
          .catch(() => cached);
        return cached || networkFetch;
      })
    );
    return;
  }

  // App pages: network-first with offline cache fallback (never cache /login redirects)
  event.respondWith(
    fetch(request)
      .then((response) => {
        const resPath = new URL(response.url || request.url).pathname;
        if (response && response.ok && !response.redirected && resPath !== '/login') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === 'navigate') {
          return caches.match('/') || Response.error();
        }
        return Response.error();
      })
  );
});

// Native PWA Lock-Screen Push Notification Handler
self.addEventListener('push', (event) => {
  let payload = {
    title: 'Maharashtra FSO Assistant',
    body: 'You have inspection follow-ups or deadlines due today.',
    url: '/',
    tag: 'fso-daily-alert',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: payload.tag || 'fso-daily-alert',
      renotify: true,
      data: { url: payload.url || '/' },
    })
  );
});

// Notification Tap -> Focus Installed App & Open Target Route
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetPath = (event.notification.data && event.notification.data.url) || '/';
  const targetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          if ('navigate' in client && client.url !== targetUrl) {
            return client.navigate(targetUrl).then((c) => (c ? c.focus() : client.focus()));
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
