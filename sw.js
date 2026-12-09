// selfdeneme service worker: uygulama dosyalarını önbelleğe alır, çevrimdışı açılmayı sağlar.
// Strateji: önce ağ (her zaman en güncel sürüm), ağ yoksa ya da yavaşsa önbellek.
const SURUM = '0862208c72a9';
const ONBELLEK = 'selfdeneme-' + SURUM;
const DOSYALAR = ["./","gizlilik.html","index.html","manifest.webmanifest","coz/index.html","css/app.css","css/coz.css","icons/apple-touch-icon.png","icons/icon-192.png","icons/icon-48.png","icons/icon-512.png","icons/maskable-192.png","icons/maskable-512.png","js/app.js","js/autocrop.js","js/config.js","js/coz.js","js/db.js","js/generate.js","js/importers.js","js/keymodel.js","js/keyocr.js","js/keyocrui.js","js/layout.js","js/license.js","js/main.js","js/olcum.js","js/omr.js","js/online.js","js/onlinepkg.js","js/pdfdoc.js","js/photoproc.js","js/pngenc.js","js/reports.js","js/sample.js","js/scanlayout.js","js/scoring.js","js/sinavlar.js","js/sync.js","js/ui.js","js/util.js","js/pages/analysis.js","js/pages/bank.js","js/pages/crop.js","js/pages/evaluate.js","js/pages/exams.js","js/pages/guide.js","js/pages/homework.js","js/pages/license.js","js/pages/panel.js","js/pages/photo.js","js/pages/settings.js","js/pages/students.js","js/pages/syncui.js","vendor/jszip.min.js","vendor/pdf-lib.min.js","vendor/qrcode.mjs","vendor/pdfjs/pdf.min.mjs","vendor/pdfjs/pdf.worker.min.mjs"];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(ONBELLEK);
    // Tek tek ekle: biri başarısız olsa da kurulum sürsün
    await Promise.all(DOSYALAR.map(f => c.add(new Request(f, { cache: 'reload' })).catch(() => { })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('selfdeneme-') && k !== ONBELLEK && k !== 'selfdeneme-paylasilan') await caches.delete(k);
    await self.clients.claim();
  })());
});

const zamanAsimi = (p, ms) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('zaman aşımı')), ms); p.then(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); }); });

// Android paylaş menüsünden gelen fotoğraflar (Web Share Target): önbelleğe koy, fotoğraf sayfasını aç
self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.origin === self.location.origin && url.pathname.endsWith('/paylas')) {
    e.respondWith((async () => {
      try {
        const fd = await req.formData();
        const files = fd.getAll('foto').filter(f => f && f.size);
        const c = await caches.open('selfdeneme-paylasilan');
        for (const k of await c.keys()) await c.delete(k);
        let i = 0;
        for (const f of files) await c.put(new Request(`paylasilan/${i++}`), new Response(f, { headers: { 'Content-Type': f.type || 'image/jpeg', 'X-Ad': encodeURIComponent(f.name || 'foto.jpg') } }));
      } catch { /* */ }
      return Response.redirect(new URL('./#foto?paylasim=1', self.registration.scope).href, 303);
    })());
  }
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Yazı tipleri: önbellekten
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith((async () => {
      const c = await caches.open(ONBELLEK);
      const hit = await c.match(req);
      if (hit) return hit;
      try { const r = await fetch(req); if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r; }
      catch { return new Response('', { status: 504 }); }
    })());
    return;
  }
  if (url.origin !== self.location.origin) return; // sunucu (api) istekleri doğrudan
  if (url.pathname.endsWith('/sw.js') || url.pathname.includes('/media/') || url.pathname.includes('/.well-known/')) return;
  e.respondWith((async () => {
    const c = await caches.open(ONBELLEK);
    const ag = fetch(req).then(r => { if (r.ok && r.type === 'basic') c.put(req, r.clone()); return r; });
    try {
      return await zamanAsimi(ag, req.mode === 'navigate' ? 5000 : 7000);
    } catch {
      const hit = await c.match(req, { ignoreSearch: req.mode === 'navigate' });
      if (hit) return hit;
      if (req.mode === 'navigate') {
        const idx = await c.match(new URL('index.html', self.registration.scope).href);
        if (idx) return idx;
      }
      try { return await ag; } catch { return new Response('Çevrimdışısınız ve bu dosya henüz önbellekte değil.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }); }
    }
  })());
});
