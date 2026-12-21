// Service Worker: speichert alle App-Dateien, damit die App auch offline startet.
//
// VERSIONSNUMMER – die einzige Stelle in der ganzen App (Hauptversion.Funktionen.Korrekturen):
//   neue Funktion → mittlere Zahl +1 (und letzte auf 0), nur Fehler behoben → letzte Zahl +1.
//   Zusatz „-beta“: Vorabversion (Semantic Versioning) – nutzbar, aber noch in Entwicklung.
// Jede Version hat ihren eigenen, vollständigen Speicher. Die App-Dateien kommen IMMER aus dem
// Speicher der laufenden Version – nie gemischt alt/neu. Eine neue Version wird komplett geladen,
// dann erscheint „Version … ist bereit“, und ein Tipp darauf startet sie.
const APP_VERSION = '11.42.3-beta';
const CACHE = 'orbit-' + APP_VERSION;
// Python (Pyodide) separat speichern – ändert sich nie, bleibt über App-Updates erhalten
const PY_CACHE = 'pyodide-v0.26.4';
const PY_HOST = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/';
// PDF.js (für den PDF-Import) ebenfalls dauerhaft speichern
const PDF_CACHE = 'pdfjs-3.11.174';
const PDF_HOST = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/';
// ogv.js (WebM-Decoder, falls das Gerät WebM nicht selbst abspielt) ebenfalls dauerhaft speichern
const OGV_CACHE = 'ogv-1.8.9';
const OGV_HOST = 'https://cdn.jsdelivr.net/npm/ogv@1.8.9/';
const FILES = [
  './',
  'index.html',
  'style.css',
  'config.js',
  'app.js',
  'debuglog.js',
  'grades.js',
  'notes.js',
  'formen.js',
  'chemie.js',
  'konstellation.js',
  'vergleich.js',
  'goodnotes.js',
  'python.js',
  'py-worker.js',
  'braces.js',
  'settings.js',
  'leiste.js',
  'blatt.js',
  'untis.js',
  'homework.js',
  'exams.js',
  'orbit.js',
  'invite.js',
  'teilen.js',
  'stifte.js',
  'bilder.js',
  'konto.js',
  'cloud.js',
  'sync.js',
  'paket.js',
  'rueckholen.js',
  'live.js',
  'seitenleiste.js',
  'widgets.js',
  'nav.js',
  'inbox.js',
  'erklaer.js',
  'studio.js',
  'handschrift.js',
  'neuigkeiten.js',
  'videoplayer.js',
  'manifest.webmanifest',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  // am HTTP-Cache vorbei laden, damit wirklich die neue Version gespeichert wird
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE && k !== PY_CACHE && k !== PDF_CACHE && k !== OGV_CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;

  // Pyodide-Dateien: einmal laden, danach immer aus dem Speicher (auch offline)
  const cdnCache = req.url.startsWith(PY_HOST) ? PY_CACHE : req.url.startsWith(PDF_HOST) ? PDF_CACHE : req.url.startsWith(OGV_HOST) ? OGV_CACHE : null;
  if (req.method === 'GET' && cdnCache) {
    event.respondWith(
      caches.open(cdnCache).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      })
    );
    return;
  }

  // Nur eigene Dateien, fremde Anfragen gehen direkt ins Netz
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  // sw.js selbst (Versions-Abfrage) immer frisch vom Server
  if (new URL(req.url).pathname.endsWith('/sw.js')) return;

  // Aus dem Speicher DIESER Version – nicht im Hintergrund durch neuere Dateien ersetzen,
  // sonst liefe eine Mischung aus alter und neuer Version
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      if (cached) return cached;
      try {
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      } catch {
        return (req.mode === 'navigate' && (await cache.match('./'))) || Response.error();
      }
    })
  );
});

// Die Seite fragt: welche Version läuft?
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'version' && event.ports[0]) event.ports[0].postMessage({ version: APP_VERSION });
});
