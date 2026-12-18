// ---------- Debug-Log (Einstellungen → Fehlersuche) ----------
// Schreibt – nur wenn eingeschaltet – sehr genau mit, was in der App passiert: Fehler, Konsole,
// Netz-Anfragen, jede Berührung (Stift/Finger/Gesten, gesperrt oder nicht), Handballen-Entscheidungen,
// Zoom, Scrollen, Striche, Textfelder, Notizen, Live-Abgleich, Cloud, Werkzeugleiste und Ruckler.
// Das Log bleibt über Neustarts erhalten (IndexedDB „orbit-debug“), kann angesehen, gefiltert,
// geteilt (Textdatei) und geleert werden. Ein ⚑-Knopf setzt eine Markierung „hier war der Fehler“.
//
// Datenschutz: keine Passwörter, Schlüssel, Link-Tokens, keine Notiz-Texte und keine getippten
// Zeichen. URLs ohne Werte, lange Kennungen werden gekürzt.

const DBG_MAX = 30000;                    // so viele Einträge werden höchstens aufgehoben
const DBG_CATS = {
  APP: ['App', '#8e8e93'], FEHL: ['Fehler', '#ff453a'], KONS: ['Konsole', '#a1a1aa'], NETZ: ['Netz', '#64d2ff'],
  EING: ['Eingabe', '#30d158'], BALL: ['Handballen', '#ffd60a'], ZOOM: ['Zoom', '#bf5af2'], SCROLL: ['Scrollen', '#5e5ce6'],
  STIFT: ['Striche', '#0a84ff'], TEXT: ['Text', '#ff9f0a'], NOTIZ: ['Notizen', '#ff375f'], LIVE: ['Live', '#32d74b'],
  CLOUD: ['Cloud', '#40c8e0'], LEISTE: ['Leiste', '#ac8e68'], PERF: ['Ruckler', '#ff6b35'], MARK: ['Markierung', '#ff2d55'], ZUST: ['Zustand', '#98989d']
};
var dbgView = null, dbgViewDirty = false, dbgFilter = new Set(), dbgQ = '';
const dbg = {
  on: store.get('dbgOn', false),
  detail: store.get('dbgDetail', 'normal'),        // 'normal' | 'full'
  marker: store.get('dbgMarker', true),
  lines: [],          // [zeit (ms), kategorie, text]
  pending: [],
  loaded: false,
  wrapped: false,
  listening: false
};

// ---- Schutz sensibler Daten ----
function dbgRed(s) {
  return String(s == null ? '' : s)
    .replace(/(https?:\/\/[^\s?#"']+)\?[^\s#"']*/g, (m, base) => base + '?' + (m.slice(base.length + 1).split('&').map((kv) => kv.split('=')[0]).join('&')))
    .replace(/\b[A-Za-z0-9_\-+/=]{24,}\b/g, '‹…›')
    .slice(0, 600);
}
function dbgUrl(u) {
  try {
    const x = new URL(u, location.href);
    const path = x.pathname.split('/').map((seg) => (/^[A-Za-z0-9_\-]{16,}$/.test(seg) ? '‹id›' : seg)).join('/');
    const keys = [...x.searchParams.keys()];
    return (x.origin === location.origin ? '' : x.host) + path + (keys.length ? '?' + keys.join('&') : '');
  } catch { return dbgRed(u); }
}
const dbgShort = (id) => (id ? String(id).slice(-5) : '–');
const r0 = (v) => Math.round(v);
const r1 = (v) => Math.round(v * 10) / 10;

// ---- Schreiben ----
function dbgLog(cat, msg) {
  if (!dbg.on) return;
  try {
    const line = [Date.now(), cat, typeof msg === 'string' ? msg : JSON.stringify(msg)];
    dbg.lines.push(line);
    dbg.pending.push(line);
    if (dbg.lines.length > DBG_MAX + 2000) dbg.lines.splice(0, dbg.lines.length - DBG_MAX);
    if (dbgView && dbgView.open) dbgViewDirty = true;
  } catch {}
}
window.dbgLog = dbgLog;

// ---- Speichern (IndexedDB, in Stücken) ----
let dbgDbP = null;
function dbgDb() {
  return dbgDbP || (dbgDbP = new Promise((res, rej) => {
    const r = indexedDB.open('orbit-debug', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('chunks', { autoIncrement: true });
    r.onsuccess = () => { const db = r.result; db.onclose = () => { dbgDbP = null; }; res(db); };
    r.onerror = () => { dbgDbP = null; rej(r.error); };
  }));
}
function dbgTx(mode, fn) {
  return dbgDb().then((db) => new Promise((res, rej) => {
    const t = db.transaction('chunks', mode), st = t.objectStore('chunks');
    const out = fn(st);
    t.oncomplete = () => res(out && out.result !== undefined ? out.result : out);
    t.onerror = () => rej(t.error);
  }));
}
let dbgStored = 0;
async function dbgFlush() {
  if (!dbg.pending.length) return;
  const chunk = dbg.pending.splice(0);
  try {
    await dbgTx('readwrite', (st) => st.add({ t: Date.now(), lines: chunk }));
    dbgStored += chunk.length;
    if (dbgStored > DBG_MAX + 3000) await dbgTrim();
  } catch {}
}
async function dbgTrim() {
  // älteste Stücke löschen, bis höchstens DBG_MAX Einträge übrig sind
  const all = await dbgTx('readonly', (st) => st.getAll());
  const keys = await dbgTx('readonly', (st) => st.getAllKeys());
  let total = all.reduce((s, c) => s + c.lines.length, 0);
  const drop = [];
  for (let i = 0; i < all.length && total > DBG_MAX; i++) { drop.push(keys[i]); total -= all[i].lines.length; }
  if (drop.length) await dbgTx('readwrite', (st) => drop.forEach((k) => st.delete(k)));
  dbgStored = total;
}
async function dbgLoad() {
  if (dbg.loaded) return;
  dbg.loaded = true;
  try {
    const all = await dbgTx('readonly', (st) => st.getAll());
    const old = all.flatMap((c) => c.lines || []);
    dbgStored = old.length;
    // gespeicherte (frühere Sitzungen) vorne, was jetzt schon mitgeschrieben wurde hinten – nichts doppelt
    dbg.lines = old.concat(dbg.lines).slice(-DBG_MAX);
    const seen = new Set();
    dbg.lines = dbg.lines.filter((l) => { const k = l[0] + l[1] + l[2]; if (seen.has(k)) return false; seen.add(k); return true; });
  } catch {}
}
async function dbgClear() {
  dbg.lines = [];
  dbg.pending = [];
  dbgStored = 0;
  try { await dbgTx('readwrite', (st) => st.clear()); } catch {}
  dbgLog('APP', 'Log geleert');
  dbgSession();
}
setInterval(() => { if (dbg.on) dbgFlush(); }, 2000);
document.addEventListener('visibilitychange', () => { if (document.hidden && dbg.on) dbgFlush(); });
window.addEventListener('pagehide', () => { if (dbg.on) dbgFlush(); });

// ---- Gerät & Zustand ----
function dbgDevice() {
  const n = navigator;
  return [
    `App ${typeof CHANGELOG !== 'undefined' ? CHANGELOG[0].v : '(lädt)'}`,
    `Browser ${n.userAgent}`,
    `Plattform ${n.platform} · Touchpunkte ${n.maxTouchPoints} · iPad-Modus ${typeof IS_IOS !== 'undefined' ? IS_IOS : '?'} · Pencil-Hover ${matchMedia('(hover: hover) and (pointer: fine)').matches ? 'ja' : 'nein'}`,
    `Bildschirm ${screen.width}×${screen.height} @${devicePixelRatio} · Fenster ${innerWidth}×${innerHeight} · ${matchMedia('(display-mode: standalone)').matches || n.standalone ? 'als App (Home-Bildschirm)' : 'im Browser'}`,
    `Sprache ${n.language} · online ${n.onLine} · Speicher ${n.deviceMemory ? n.deviceMemory + ' GB' : '?'}`
  ].join(' | ');
}
function dbgSettings() {
  const keys = ['theme', 'palette', 'startView', 'penPressure', 'penSmooth', 'fingerDraw', 'palm', 'shapeRecog', 'holdMs', 'eraserMode', 'notePaper', 'textLines', 'textChem', 'textSpell', 'textReplace', 'noteTool', 'ballDefault', 'markerStraight', 'snColumn2', 'snAllHidden', 'devTools', 'inputDiag', 'dbgDetail'];
  const out = keys.filter((k) => localStorage.getItem(k) !== null).map((k) => `${k}=${localStorage.getItem(k)}`);
  try { const tb = store.get('tbLayout', null); if (tb) out.push(`leiste=${tb.size || 'normal'}/${tb.align || 'center'}/farben:${tb.colors || 'auto'}/${(tb.tools || []).length} Werkzeuge`); } catch {}
  try { out.push(`ausgeblendet=${store.get('hiddenTools', []).join(',') || '–'}`); } catch {}
  return out.join(' · ');
}
function dbgState(why) {
  const g = (f) => { try { return f(); } catch { return '?'; } };
  const parts = [
    `Ansicht ${document.body.dataset.view || '?'}`,
    g(() => `Werkzeug ${tool}`),
    g(() => `Zoom ${r0(zoom * 100)}%${zoomPrev ? ' (Vorschau)' : ''}`),
    g(() => `Scroll ${r0(pagesBox.scrollTop)}/${pagesBox.scrollHeight - pagesBox.clientHeight} x ${r0(pagesBox.scrollLeft)}/${pagesBox.scrollWidth - pagesBox.clientWidth}`),
    g(() => `Finger ${fingerDraw ? 'zeichnet' : 'scrollt'} · Ballen ${store.get('palm', 'normal')} (${PALM_MS} ms, ${PALM_SIZE} px)`),
    g(() => `gemerkte Finger ${touches.size} · Strich ${active ? active.pointerType + '/' + active.tool : '–'} · Text-Werkzeug ${textAction ? 'aktiv' : '–'} · Editor ${editor ? 'offen' : '–'}`),
    g(() => `Stift vor ${lastPenTime ? r0(performance.now() - lastPenTime) + ' ms' : '–'} · schwebt vor ${lastPenHover ? r0(performance.now() - lastPenHover) + ' ms' : '–'}`),
    g(() => note ? `Notiz ${dbgShort(note.id)}: ${note.pages.length} S.${note.board ? ' Whiteboard' : ''}${note.kind ? ' ' + note.kind : ''}${note.live ? ' live/' + note.live.role : ''}${note.shared ? ' geteilt/' + note.shared.role : ''} · Papier ${note.paper}` : 'keine Notiz'),
    g(() => `Leiste ${typeof tbComboOn !== 'undefined' && tbComboOn ? 'Farbe+Stärke zusammen' : 'einzeln'}`),
    `Fenster ${innerWidth}×${innerHeight} · ${document.hidden ? 'verborgen' : 'sichtbar'} · online ${navigator.onLine}`
  ];
  if (performance.memory) parts.push(`JS-Speicher ${r0(performance.memory.usedJSHeapSize / 1048576)} MB`);
  dbgLog('ZUST', (why ? why + ': ' : '') + parts.join(' · '));
}
function dbgSession() {
  dbgLog('APP', '══════ Sitzung ' + new Date().toLocaleString('de-DE') + ' ══════');
  dbgLog('APP', dbgDevice());
  dbgLog('APP', 'Einstellungen: ' + dbgSettings());
  if (navigator.storage && navigator.storage.estimate) navigator.storage.estimate().then((e) => dbgLog('APP', `Speicherplatz belegt ${r0(e.usage / 1048576)} MB von ${r0(e.quota / 1048576)} MB`)).catch(() => {});
  if (navigator.serviceWorker && navigator.serviceWorker.controller) dbgLog('APP', 'Service Worker aktiv');
}

// ---- Fehler & Konsole (sofort, auch vor dem Rest der App) ----
window.addEventListener('error', (e) => {
  if (!dbg.on) return;
  if (e.target && e.target !== window && (e.target.src || e.target.href)) dbgLog('FEHL', `Laden fehlgeschlagen: <${e.target.tagName.toLowerCase()}> ${dbgUrl(e.target.src || e.target.href)}`);
  else dbgLog('FEHL', `${dbgRed(e.message)} @ ${dbgUrl(e.filename || '')}:${e.lineno}:${e.colno}${e.error && e.error.stack ? ' | ' + dbgRed(e.error.stack.split('\n').slice(0, 4).join(' ← ')) : ''}`);
}, true);
window.addEventListener('unhandledrejection', (e) => {
  if (!dbg.on) return;
  const r = e.reason;
  dbgLog('FEHL', `Unbehandelt (Promise): ${dbgRed(r && r.message ? r.message : r)}${r && r.stack ? ' | ' + dbgRed(r.stack.split('\n').slice(0, 3).join(' ← ')) : ''}`);
});
for (const [m, cat] of [['error', 'FEHL'], ['warn', 'FEHL'], ['log', 'KONS'], ['info', 'KONS']]) {
  const orig = console[m];
  console[m] = function (...a) {
    if (dbg.on) dbgLog(cat, (m === 'warn' ? 'Warnung: ' : m === 'error' ? 'console.error: ' : '') + dbgRed(a.map((x) => (x instanceof Error ? x.message : typeof x === 'object' ? (() => { try { return JSON.stringify(x); } catch { return String(x); } })() : String(x))).join(' ')));
    return orig.apply(this, a);
  };
}
// Netz: Methode, Adresse (ohne Werte), Status, Dauer – nie Inhalte
{
  const of = window.fetch;
  window.fetch = function (input, init) {
    if (!dbg.on) return of.apply(this, arguments);
    const t0 = performance.now(), method = (init && init.method) || (input && input.method) || 'GET';
    const url = dbgUrl(typeof input === 'string' ? input : input && input.url);
    return of.apply(this, arguments).then((r) => {
      const ms = r0(performance.now() - t0);
      dbgLog(r.ok ? 'NETZ' : 'FEHL', `${method} ${url} → ${r.status} (${ms} ms)`);
      return r;
    }, (err) => {
      dbgLog(err && err.name === 'AbortError' ? 'NETZ' : 'FEHL', `${method} ${url} ✗ ${err && err.name === 'AbortError' ? 'abgebrochen' : dbgRed(err && err.message)} (${r0(performance.now() - t0)} ms)`);
      throw err;
    });
  };
}

// ---- Eingaben ----
function dbgTarget(el) {
  if (!el || !el.tagName) return el === window ? 'window' : el === document ? 'document' : '?';
  const cls = (el.getAttribute && el.getAttribute('class') || '').split(/\s+/).filter(Boolean)[0];
  return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (cls ? '.' + cls : '') + (el.dataset && el.dataset.page ? '[S' + el.dataset.page + ']' : '') + (el.isConnected === false ? ' (entfernt!)' : '');
}
const dbgPtr = new Map();   // pointerId → { n, dist, lx, ly, t0, lt }
const dbgPid = (id) => String(id).slice(-3);
function dbgPointer(e) { try { dbgPointer_(e); } catch {} }
function dbgPointer_(e) {
  if (!dbg.on) return;
  const full = dbg.detail === 'full';
  const base = () => `${e.pointerType}#${dbgPid(e.pointerId)} ${r0(e.clientX)},${r0(e.clientY)}`;
  if (e.type === 'pointerdown') {
    dbgPtr.set(e.pointerId, { n: 0, dist: 0, lx: e.clientX, ly: e.clientY, t0: performance.now(), lt: 0 });
    dbgLog('EING', `↓ ${base()} ${e.pointerType === 'pen' ? 'Druck ' + r1(e.pressure) + ' ' : ''}${e.pointerType === 'touch' ? r0(e.width) + '×' + r0(e.height) + ' px ' : ''}Tasten ${e.buttons}${e.isPrimary ? '' : ' (weiterer)'} → ${dbgTarget(e.target)}`);
  } else if (e.type === 'pointermove') {
    const p = dbgPtr.get(e.pointerId);
    if (!p) {
      // Stift schwebt (Hover): nur ausführlich, gedrosselt
      if (full && e.pointerType === 'pen') { const now = performance.now(); if (now - (dbgPtr.hov || 0) > 120) { dbgPtr.hov = now; dbgLog('EING', `~ Stift schwebt ${r0(e.clientX)},${r0(e.clientY)}`); } }
      return;
    }
    p.n++; p.dist += Math.hypot(e.clientX - p.lx, e.clientY - p.ly); p.lx = e.clientX; p.ly = e.clientY;
    if (full) { const now = performance.now(); if (now - p.lt > 30) { p.lt = now; dbgLog('EING', `→ ${base()}${e.pointerType === 'pen' ? ' Druck ' + r1(e.pressure) : ''}${e.defaultPrevented ? ' ⛔' : ''}`); } }
  } else {
    const p = dbgPtr.get(e.pointerId);
    dbgPtr.delete(e.pointerId);
    dbgLog('EING', `${e.type === 'pointercancel' ? '✕ ABBRUCH' : '↑'} ${base()}${p ? ` · ${p.n} Bewegungen, ${r0(p.dist)} px, ${r0(performance.now() - p.t0)} ms` : ' (ohne ↓)'} → ${dbgTarget(e.target)}`);
  }
}
// Touch-Ereignisse NACH den App-Handlern ansehen: ⛔ = die App hat das Scrollen gesperrt
const dbgTouchSeq = new Set();
function dbgTouch(e) {
  if (!dbg.on) return;
  try { dbgTouchLog(e); } catch {}
}
function dbgTouchLog(e) {
  const ch = e.changedTouches ? [...e.changedTouches] : [], cnt = e.touches ? e.touches.length : 0;
  const desc = (t) => `${t.touchType === 'stylus' ? 'Stift' : 'Finger'} ${r0((t.radiusX || 0) * 2)}×${r0((t.radiusY || 0) * 2)}${t.force ? ' f' + r1(t.force) : ''}`;
  if (e.type === 'touchmove') {
    // normal: nur die erste Bewegung je Berührung (entscheidet, ob Safari scrollt)
    const ids = ch.map((t) => t.identifier).filter((id) => !dbgTouchSeq.has(id));
    if (dbg.detail !== 'full' && !ids.length) return;
    ids.forEach((id) => dbgTouchSeq.add(id));
    dbgLog('EING', `touchmove ×${cnt}${ids.length ? ' (erste)' : ''} ${e.cancelable ? 'abbrechbar' : 'NICHT abbrechbar (Safari scrollt schon)'}${e.defaultPrevented ? ' ⛔ gesperrt' : ''}`);
    return;
  }
  if (e.type !== 'touchstart') ch.forEach((t) => dbgTouchSeq.delete(t.identifier));
  dbgLog('EING', `${e.type} ×${cnt} [${ch.map(desc).join(', ')}]${e.defaultPrevented ? ' ⛔ Scrollen gesperrt' : ''} → ${dbgTarget(e.target)}`);
}
let dbgGestLast = 0;
function dbgGesture(e) { try { dbgGesture_(e); } catch {} }
function dbgGesture_(e) {
  if (!dbg.on) return;
  const now = performance.now();
  if (e.type === 'gesturechange' && now - dbgGestLast < (dbg.detail === 'full' ? 40 : 200)) return;
  dbgGestLast = now;
  dbgLog('EING', `${e.type} Faktor ${r1(e.scale * 100) / 100} @${r0(e.clientX)},${r0(e.clientY)}${e.defaultPrevented ? ' (abgefangen)' : ''}`);
}
let dbgWheelLast = 0;
function dbgWheel(e) { try { dbgWheel_(e); } catch {} }
function dbgWheel_(e) {
  if (!dbg.on || !e.ctrlKey) return;
  const now = performance.now();
  if (now - dbgWheelLast < 150) return;
  dbgWheelLast = now;
  dbgLog('ZOOM', `Strg+Rad ${r1(e.deltaY)} @${r0(e.clientX)},${r0(e.clientY)}`);
}
function dbgKey(e) { try { dbgKey_(e); } catch {} }
function dbgKey_(e) {
  if (!dbg.on) return;
  // keine Buchstaben/Zahlen (Datenschutz) – nur Steuertasten und Tastenkürzel
  const mod = (e.metaKey ? '⌘' : '') + (e.ctrlKey ? 'Strg+' : '') + (e.altKey ? '⌥' : '');
  if (e.key.length === 1 && !mod) return;
  dbgLog('EING', `Taste ${mod}${e.key.length === 1 ? e.key.toUpperCase() : e.key}${e.target && e.target.isContentEditable ? ' (im Textfeld)' : ''}`);
}
function dbgClick(e) { try { dbgClick_(e); } catch {} }
function dbgClick_(e) {
  if (!dbg.on) return;
  const b = e.target.closest && e.target.closest('button, [role="button"], a, label.switch, input[type="checkbox"]');
  if (!b) return;
  const name = b.dataset.tool ? 'Werkzeug ' + b.dataset.tool : b.getAttribute('aria-label') || b.title || b.id || (b.dataset && Object.keys(b.dataset).map((k) => k + '=' + b.dataset[k]).join(' ')) || dbgTarget(b);
  dbgLog(b.dataset.tool ? 'LEISTE' : 'EING', `Klick: ${dbgRed(name).slice(0, 80)}`);
}
let dbgScrollLast = 0, dbgScrollPend = 0;
function dbgScroll() {
  if (!dbg.on) return;
  const now = performance.now();
  const gap = dbg.detail === 'full' ? 100 : 400;
  if (now - dbgScrollLast < gap) { if (!dbgScrollPend) dbgScrollPend = setTimeout(() => { dbgScrollPend = 0; dbgScroll(); }, gap); return; }
  dbgScrollLast = now;
  try { dbgLog('SCROLL', `${r0(pagesBox.scrollTop)} / ${pagesBox.scrollHeight - pagesBox.clientHeight} · x ${r0(pagesBox.scrollLeft)} / ${pagesBox.scrollWidth - pagesBox.clientWidth}${zoomPrev ? ' (während Zoom-Vorschau)' : ''}`); } catch {}
}
// Ruckler: Bild länger als 120 ms nicht erneuert (nur sichtbar)
let dbgRafT = 0, dbgRafOn = false;
function dbgFrames(t) {
  if (!dbg.on || document.hidden) { dbgRafOn = false; dbgRafT = 0; return; }
  if (dbgRafT && t - dbgRafT > 120) { let w = ''; try { w = ` (Ansicht ${document.body.dataset.view}, Werkzeug ${tool}${zoomPrev ? ', Zoom-Vorschau' : ''}${active ? ', Strich läuft' : ''})`; } catch {} dbgLog('PERF', `Bild hing ${r0(t - dbgRafT)} ms${w}`); }
  dbgRafT = t;
  requestAnimationFrame(dbgFrames);
}
function dbgStartFrames() { if (!dbgRafOn && dbg.on && !document.hidden) { dbgRafOn = true; dbgRafT = 0; requestAnimationFrame(dbgFrames); } }

let dbgResizeT = 0;
function dbgListen() {
  if (dbg.listening) return;
  dbg.listening = true;
  for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) window.addEventListener(t, dbgPointer, { capture: true, passive: true });
  for (const t of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) window.addEventListener(t, dbgTouch, { passive: true });   // Blase: nach den App-Handlern
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) window.addEventListener(t, dbgGesture, { passive: true });
  window.addEventListener('wheel', dbgWheel, { passive: true });
  window.addEventListener('keydown', dbgKey, true);
  document.addEventListener('click', dbgClick, true);
  const pb = document.getElementById('pages');
  if (pb) pb.addEventListener('scroll', dbgScroll, { passive: true });
  window.addEventListener('resize', () => { clearTimeout(dbgResizeT); dbgResizeT = setTimeout(() => dbgLog('APP', `Fenstergröße ${innerWidth}×${innerHeight}${screen.orientation ? ' · ' + screen.orientation.type : ''}`), 200); });
  document.addEventListener('visibilitychange', () => { dbgLog('APP', document.hidden ? 'App im Hintergrund' : 'App wieder sichtbar'); dbgStartFrames(); });
  window.addEventListener('pageshow', (e) => dbgLog('APP', `Seite angezeigt${e.persisted ? ' (aus dem Zwischenspeicher)' : ''}`));
  window.addEventListener('online', () => dbgLog('NETZ', 'online'));
  window.addEventListener('offline', () => dbgLog('NETZ', 'OFFLINE'));
  window.addEventListener('viewchange', (e) => dbgLog('APP', `Ansicht → ${e.detail}`));
  window.addEventListener('noteopen', () => { try { dbgLog('NOTIZ', `Notiz offen ${dbgShort(note.id)}: ${note.pages.length} Seiten${note.board ? ', Whiteboard' : ''}${note.live ? ', live (' + note.live.role + ')' : ''}${note.kind ? ', ' + note.kind : ''}`); } catch {} });
  if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('controllerchange', () => dbgLog('APP', 'Neue App-Version übernommen (Service Worker)'));
  if ('PerformanceObserver' in window) { try { new PerformanceObserver((l) => l.getEntries().forEach((x) => { if (x.duration > 150) dbgLog('PERF', `Lange Aufgabe ${r0(x.duration)} ms`); })).observe({ type: 'longtask', buffered: false }); } catch {} }
  dbgStartFrames();
}

// ---- App-Funktionen mitschreiben (nach dem Laden aller Teile) ----
function dbgHook(name, fn) {
  const orig = window[name];
  if (typeof orig !== 'function' || orig.__dbg) return;
  const w = function (...args) {
    if (!dbg.on) return orig.apply(this, args);
    return fn.call(this, orig, args);
  };
  w.__dbg = true;
  try { window[name] = w; } catch {}
}
const dbgCall = (self, orig, args) => orig.apply(self, args);
// misst die Dauer (auch bei async) und schreibt Fehler mit
function dbgTimed(cat, label, self, orig, args, after) {
  const t0 = performance.now();
  let r;
  try { r = orig.apply(self, args); } catch (err) { dbgLog('FEHL', `${label}: ${dbgRed(err && err.message)}`); throw err; }
  const done = (v) => { try { dbgLog(cat, `${label}${after ? ' ' + after(v) : ''} (${r0(performance.now() - t0)} ms)`); } catch {} return v; };
  if (r && typeof r.then === 'function') return r.then(done, (err) => { dbgLog('FEHL', `${label}: ${dbgRed(err && err.message)} (${r0(performance.now() - t0)} ms)`); throw err; });
  return done(r);
}
let dbgSaveN = 0, dbgSaveT = 0, dbgPalmKey = '', dbgPalmT = 0, dbgPrevZ = 0;
function dbgWrapAll() {
  if (dbg.wrapped) return;
  dbg.wrapped = true;
  dbgHook('openNote', function (o, a) { return dbgTimed('NOTIZ', `Notiz öffnen ${dbgShort(a[0] && a[0].id)}`, this, o, a); });
  dbgHook('createNote', function (o, a) { return dbgTimed('NOTIZ', 'Neue Notiz', this, o, a); });
  dbgHook('saveNote', function (o, a) {
    dbgSaveN++;
    const now = performance.now();
    if (now - dbgSaveT > 3000) { dbgLog('NOTIZ', `gespeichert${dbgSaveN > 1 ? ` (${dbgSaveN}× seit letzter Meldung)` : ''}`); dbgSaveT = now; dbgSaveN = 0; }
    return o.apply(this, a);
  });
  dbgHook('pushHistory', function (o, a) { try { const ch = a[0] || []; dbgLog('NOTIZ', `Schritt gemerkt: ${ch.map((c) => (c.pages ? 'alle Seiten' : `S${c.page + 1} ${c.before ? c.before.length : '?'}→${c.after ? c.after.length : '?'} Elemente`)).join(', ')}`); } catch {} return o.apply(this, a); });
  dbgHook('applyHistory', function (o, a) { const undo = a[2] === 'before'; return dbgTimed('NOTIZ', undo ? `Rückgängig (noch ${a[0].length})` : `Wiederholen (noch ${a[0].length})`, this, o, a); });
  dbgHook('buildPages', function (o, a) { return dbgTimed('NOTIZ', `Seiten neu aufgebaut (${note ? note.pages.length : '?'})`, this, o, a); });
  dbgHook('pagesChange', function (o, a) { return dbgTimed('NOTIZ', 'Seiten geändert', this, o, a, () => `→ ${note.pages.length} Seiten`); });
  dbgHook('boardResize', function (o, a) { return dbgTimed('NOTIZ', `Whiteboard wächst links ${a[0]} oben ${a[1]} rechts ${a[2]} unten ${a[3]}`, this, o, a); });
  dbgHook('openEditor', function (o, a) { dbgLog('TEXT', `Textfeld öffnen S${a[0] + 1} ${a[1] >= 0 ? 'Feld ' + a[1] : 'neu'}${a[2] != null ? ` @${r0(a[2])},${r0(a[3])}` : ''}`); return o.apply(this, a); });
  dbgHook('commitEditor', function (o, a) { if (editor) { const t = editor.t; dbgLog('TEXT', `Textfeld schließen (${editor.existing ? 'vorhanden' : 'neu'}, Lage ${r0(t.x)},${r0(t.y)}${t.ln ? ', auf Linien' : ''})`); } return o.apply(this, a); });
  dbgHook('cancelEditor', function (o, a) { if (editor) dbgLog('TEXT', 'Textfeld verworfen'); return o.apply(this, a); });
  dbgHook('deleteEditor', function (o, a) { if (editor) dbgLog('TEXT', 'Textfeld gelöscht'); return o.apply(this, a); });
  dbgHook('textDown', function (o, a) { const r = o.apply(this, a); try { dbgLog('TEXT', `Text-Werkzeug ↓ ${a[0].pointerType} ${textAction && textAction.k >= 0 ? 'auf Feld ' + textAction.k : 'auf Leer'}`); } catch {} return r; });
  dbgHook('textUp', function (o, a) { const ta = textAction; const r = o.apply(this, a); try { dbgLog('TEXT', `Text-Werkzeug ↑ ${a[0].type === 'pointercancel' ? '(Abbruch) ' : ''}${ta && ta.moved ? 'gezogen → nichts öffnen' : 'Tipp'}${editor ? ' → Editor offen' : ''}`); } catch {} return r; });
  dbgHook('setZoom', function (o, a) { dbgPrevZ = zoom; return dbgTimed('ZOOM', `setZoom ${r0(dbgPrevZ * 100)}→${r0(a[0] * 100)}%${a[1] != null ? ` @${r0(a[1])},${r0(a[2])}` : ''}`, this, o, a); });
  dbgHook('zoomTo', function (o, a) {
    const z0 = zoom, s0 = [pagesBox.scrollLeft, pagesBox.scrollTop];
    const r = o.apply(this, a);
    dbgLog('ZOOM', `Zoom ${r0(z0 * 100)}→${r0(zoom * 100)}% · Punkt ${r0(a[1])},${r0(a[2])} → Bildschirm ${r0(a[3])},${r0(a[4])} · Scroll ${r0(s0[0])},${r0(s0[1])} → ${r0(pagesBox.scrollLeft)},${r0(pagesBox.scrollTop)}`);
    return r;
  });
  let prevLast = 0;
  dbgHook('zoomPreview', function (o, a) {
    const first = !zoomPrev;
    const r = o.apply(this, a);
    const now = performance.now();
    if (first || now - prevLast > (dbg.detail === 'full' ? 50 : 250)) {
      prevLast = now;
      try { dbgLog('ZOOM', `${first ? 'Vorschau START' : 'Vorschau'} ${r0(zoomPrev.z * 100)}% (von ${r0(zoom * 100)}%)${first ? ` Ursprung ${r0(zoomPrev.ox)},${r0(zoomPrev.oy)}` : ''} · Randausgleich ${r0(zoomPrev.dx || 0)},${r0(zoomPrev.dy || 0)} · Scroll ${r0(pagesBox.scrollLeft)},${r0(pagesBox.scrollTop)}`); } catch {}
    }
    return r;
  });
  dbgHook('endZoomPreview', function (o, a) {
    const p = zoomPrev;
    const r = o.apply(this, a);
    if (p) dbgLog('ZOOM', `Vorschau ENDE ${a[0] === false ? '(verworfen)' : '→ übernommen'} ${p.z ? r0(p.z * 100) + '%' : ''} · jetzt ${r0(zoom * 100)}% · Scroll ${r0(pagesBox.scrollLeft)},${r0(pagesBox.scrollTop)}`);
    return r;
  });
  dbgHook('setFingerDraw', function (o, a) { dbgLog('EING', `Finger ${a[0] ? 'zeichnet' : 'scrollt'}${a[1] ? ' (automatisch: Stift erkannt)' : ''}`); return o.apply(this, a); });
  dbgHook('touchIsPalm', function (o, a) {
    const r = o.apply(this, a);
    try {
      const key = `${r0(a[0])}|${r0(a[1])}|${r}`, now = performance.now();
      if (key !== dbgPalmKey || now - dbgPalmT > 120) {
        dbgPalmKey = key; dbgPalmT = now;
        const since = lastPenTime ? r0(now - lastPenTime) : null;
        const why = active && active.pointerType === 'pen' ? 'Stift schreibt' : !PALM_MS ? 'Erkennung aus' : since != null && since < PEN_LIFT_MS ? `Stift erst vor ${since} ms` : r ? `groß (≥${PALM_SIZE} px), Stift vor ${since} ms` : since != null && since < PALM_MS ? `klein genug, Stift vor ${since} ms` : 'kein Stift in der Nähe';
        dbgLog('BALL', `${r0(a[0])}×${r0(a[1])} px → ${r ? 'BALLEN (gesperrt)' : 'Finger'} · ${why}`);
      }
    } catch {}
    return r;
  });
  dbgHook('finishActive', function (o, a) {
    try { if (active) { const s = active.stroke; dbgLog('STIFT', `${active.tool === 'eraser' ? 'Radieren' : 'Strich'} fertig: ${active.pointerType}, ${active.tool}${s ? ', ' + r0(s.pts.length / 3) + ' Punkte' : ''}${active.shaped ? ', als Form' : ''}, S${active.page + 1}, ${r0(performance.now() - (active.t0 || 0))} ms${a[0] ? ' (vom System beendet)' : ''}`); } } catch {}
    return o.apply(this, a);
  });
  dbgHook('cancelActive', function (o, a) { try { if (active) dbgLog('STIFT', `Strich verworfen (${active.pointerType}, ${active.stroke ? r0(active.stroke.pts.length / 3) : 0} Punkte)`); } catch {} return o.apply(this, a); });
  dbgHook('recognizeShape', function (o, a) { const r = o.apply(this, a); try { dbgLog('STIFT', `Formerkennung → ${active && active.shaped ? 'Form erkannt' : 'keine Form'}`); } catch {} return r; });
  dbgHook('shapeToolUp', function (o, a) { try { if (window.shapeAct) dbgLog('STIFT', `Form-Werkzeug: ${window.shapeAct.kind} ${r0(Math.hypot(window.shapeAct.x1 - window.shapeAct.x0, window.shapeAct.y1 - window.shapeAct.y0))} Einh.`); } catch {} return o.apply(this, a); });
  dbgHook('lassoUp', function (o, a) { const r = o.apply(this, a); try { dbgLog('STIFT', `Lasso fertig → ${typeof sel !== 'undefined' && sel && sel.items ? sel.items.length + ' ausgewählt' : 'nichts ausgewählt'}`); } catch {} return r; });
  dbgHook('selectItems', function (o, a) { dbgLog('STIFT', `Auswahl: ${a[1] ? a[1].length : 0} Elemente auf S${a[0] + 1}`); return o.apply(this, a); });
  dbgHook('lvDiff', function (o, a) { const r = o.apply(this, a); try { if (r && r.length) dbgLog('LIVE', `Senden: ${r.length} Änderungen (${[...new Set(r.map((x) => x.o))].join(', ')})`); } catch {} return r; });
  dbgHook('lvApply', function (o, a) {
    const r = o.apply(this, a);
    try { const x = a[1] || {}; const n = (x.strokes || []).length, p = (x.pages || []).length; if (n || p || r === false) dbgLog('LIVE', `Empfangen: ${n} Striche, ${p} Seiten, Stand ${x.seq}${r === false ? ' → später (hier wird gerade geschrieben)' : ''}${x.by ? '' : ''}`); } catch {}
    return r;
  });
  dbgHook('cloudSync', function (o, a) { return dbgTimed('CLOUD', `Sicherung${a[0] ? ' (von Hand)' : ''}${a[1] ? ' erzwungen' : ''}`, this, o, a, () => { try { return cloud && cloud.err ? 'Fehler: ' + dbgRed(cloud.err) : 'fertig'; } catch { return ''; } }); });
  dbgHook('cloudRestore', function (o, a) { return dbgTimed('CLOUD', 'Cloud-Version laden (alles)', this, o, a); });
  dbgHook('rpRestore', function (o, a) { try { dbgLog('APP', `Wiederherstellen: ${rp ? rp.sel.size + ' Notizen, ' + rp.cats.size + ' Bereiche, ' + rp.mode : ''}`); } catch {} return o.apply(this, a); });
  dbgHook('backupRestoreAll', function (o, a) { dbgLog('APP', 'Sicherung laden (alles)'); return o.apply(this, a); });
  dbgHook('tbFit', function (o, a) { const b = typeof tbComboOn !== 'undefined' ? tbComboOn : null; const r = o.apply(this, a); try { if (tbComboOn !== b) dbgLog('LEISTE', `Farbe & Stärke ${tbComboOn ? 'zusammengelegt' : 'einzeln'} (Leiste ${r0($('#toolbar').clientWidth)} px)`); } catch {} return r; });
  dbgHook('settingsSet', function (o, a) { try { dbgLog('APP', `Einstellung „${a[0].label}“ → ${JSON.stringify(a[1])}`); } catch {} return o.apply(this, a); });
  dbgHook('untisFetchWeek', function (o, a) { return dbgTimed('NETZ', 'Untis-Woche laden', this, o, a); });
}

// ---- Ein-/Ausschalten ----
async function dbgSetOn(v) {
  dbg.on = !!v;
  store.set('dbgOn', dbg.on);
  if (dbg.on) {
    await dbgLoad();
    dbgListen();
    if (document.readyState !== 'loading') dbgWrapAll();
    dbgSession();
    dbgState('Aufzeichnung gestartet');
  } else {
    await dbgFlush();
  }
  dbgMarkBtn();
}
if (dbg.on) {
  dbgLoad().then(() => {});
  dbgListen();
  dbgSession();
}
document.addEventListener('DOMContentLoaded', () => {
  if (dbg.on) { dbgWrapAll(); dbgLog('APP', `App geladen – Version ${typeof CHANGELOG !== 'undefined' ? CHANGELOG[0].v : '?'}`); dbgState('App geladen'); }
  dbgMarkBtn();
});

// ---- Markier-Knopf ⚑ ----
function dbgMarkBtn() {
  let b = document.getElementById('dbg-mark');
  const show = dbg.on && dbg.marker;
  if (!show) { if (b) b.remove(); return; }
  if (b) return;
  b = document.createElement('button');
  b.id = 'dbg-mark';
  b.type = 'button';
  b.title = 'Debug-Log: hier ist etwas schiefgegangen (Markierung setzen)';
  b.setAttribute('aria-label', 'Debug-Markierung setzen');
  b.textContent = '⚑';
  b.addEventListener('click', () => {
    const t = prompt('Markierung im Debug-Log – was ist gerade passiert? (optional)', '');
    if (t === null) return;
    dbgLog('MARK', '⚑ MARKIERUNG' + (t.trim() ? ': ' + t.trim().slice(0, 300) : ''));
    dbgState('bei Markierung');
    dbgFlush();
    if (typeof toast === 'function') toast('Markierung im Debug-Log gesetzt');
  });
  document.body.append(b);
}

// ---- Text für Export ----
const dbgPad = (n, l = 2) => String(n).padStart(l, '0');
function dbgTime(t, withDate) {
  const d = new Date(t);
  return (withDate ? `${d.getFullYear()}-${dbgPad(d.getMonth() + 1)}-${dbgPad(d.getDate())} ` : '') + `${dbgPad(d.getHours())}:${dbgPad(d.getMinutes())}:${dbgPad(d.getSeconds())}.${dbgPad(d.getMilliseconds(), 3)}`;
}
function dbgText(lines = dbg.lines) {
  const head = [
    'Orbit – Debug-Log',
    `Erstellt ${new Date().toLocaleString('de-DE')}`,
    dbgDevice(),
    'Einstellungen: ' + dbgSettings(),
    `${lines.length} Einträge`,
    'Enthält keine Passwörter, Schlüssel, Link-Tokens, Notiz-Texte oder getippten Zeichen.',
    '─'.repeat(60)
  ];
  let prev = 0;
  const body = lines.map((l) => {
    const d = prev && l[0] - prev < 864e5 && new Date(l[0]).getDate() === new Date(prev).getDate() ? dbgTime(l[0]) : dbgTime(l[0], true);
    const gap = prev ? l[0] - prev : 0;
    prev = l[0];
    return `${d} ${gap > 0 && gap < 1e5 ? ('+' + gap).padStart(6) : '      '} [${(l[1] + '    ').slice(0, 6)}] ${l[2]}`;
  });
  return head.concat(body).join('\n');
}
async function dbgShare() {
  await dbgFlush();
  const d = new Date();
  const name = `Orbit-Debug-Log-${d.getFullYear()}-${dbgPad(d.getMonth() + 1)}-${dbgPad(d.getDate())}-${dbgPad(d.getHours())}${dbgPad(d.getMinutes())}.txt`;
  const f = new File([dbgText()], name, { type: 'text/plain' });
  if (typeof shareFiles === 'function') return shareFiles([f]);   // ohne Titel – iPadOS legt sonst eine zusätzliche „Text.txt“ an
  const a = document.createElement('a');
  a.href = URL.createObjectURL(f); a.download = name; a.click();
}
async function dbgCopy() {
  try { await navigator.clipboard.writeText(dbgText()); toast('Debug-Log kopiert'); } catch { toast('Kopieren ging nicht – „Als Datei teilen“ nehmen'); }
}

// ---- Einstellungen → Fehlersuche ----
function renderDebugSettings() {
  const box = document.getElementById('debug-settings');
  if (!box) return;
  const n = dbg.lines.length, first = dbg.lines[0];
  const kb = r0(dbg.lines.reduce((s, l) => s + l[2].length + 30, 0) / 1024);
  box.innerHTML =
    '<div class="list-group">' +
    '<div class="row set-row"><div class="set-label"><span>Debug-Log aufzeichnen</span><span class="muted small-text">Schreibt sehr genau mit, was in der App passiert – zum Finden von Fehlern. Bleibt auch nach einem Neustart erhalten.</span></div><label class="switch"><input type="checkbox" id="dbg-on"' + (dbg.on ? ' checked' : '') + '><span></span></label></div>' +
    '<div class="row set-row"><div class="set-label"><span>Genauigkeit</span><span class="muted small-text">Ausführlich: auch jede einzelne Bewegung von Stift und Finger, schwebender Stift, jedes Scrollen</span></div><div class="segmented small-seg" id="dbg-detail"><button type="button" data-v="normal"' + (dbg.detail === 'normal' ? ' class="active"' : '') + '>Normal</button><button type="button" data-v="full"' + (dbg.detail === 'full' ? ' class="active"' : '') + '>Ausführlich</button></div></div>' +
    '<div class="row set-row"><div class="set-label"><span>Markier-Knopf ⚑ anzeigen</span><span class="muted small-text">Unten rechts: antippen, wenn gerade etwas schiefgeht – dann findet man die Stelle im Log sofort</span></div><label class="switch"><input type="checkbox" id="dbg-marker"' + (dbg.marker ? ' checked' : '') + '><span></span></label></div>' +
    '</div>' +
    `<p class="muted small-text dbg-stat">${n ? `${n.toLocaleString('de-DE')} Einträge · seit ${first ? new Date(first[0]).toLocaleString('de-DE', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–'} · etwa ${kb.toLocaleString('de-DE')} KB` : 'Noch keine Einträge'}</p>` +
    '<div class="dbg-actions"><button type="button" class="btn" id="dbg-view">Log ansehen</button><button type="button" class="btn" id="dbg-share">Als Datei teilen</button><button type="button" class="btn" id="dbg-copy">Kopieren</button><button type="button" class="btn danger-text" id="dbg-clear">Leeren</button></div>' +
    '<p class="muted small-text">Das Log enthält Gerät, Einstellungen, Bedienung (wo getippt/geschrieben wurde), Fehler und Netz-Anfragen – aber keine Passwörter, Schlüssel, Link-Tokens, keine Texte aus Notizen und keine getippten Buchstaben. Höchstens 30 000 Einträge, ältere fallen raus.</p>';
  box.querySelector('#dbg-on').addEventListener('change', async (e) => { await dbgSetOn(e.target.checked); renderDebugSettings(); toast(dbg.on ? 'Debug-Log läuft' : 'Debug-Log aus (Einträge bleiben)'); });
  box.querySelectorAll('#dbg-detail button').forEach((b) => b.addEventListener('click', () => { dbg.detail = b.dataset.v; store.set('dbgDetail', dbg.detail); dbgLog('APP', 'Genauigkeit: ' + dbg.detail); renderDebugSettings(); }));
  box.querySelector('#dbg-marker').addEventListener('change', (e) => { dbg.marker = e.target.checked; store.set('dbgMarker', dbg.marker); dbgMarkBtn(); });
  box.querySelector('#dbg-view').addEventListener('click', async () => { await dbgLoad(); dbgOpenView(); });
  box.querySelector('#dbg-share').addEventListener('click', async () => { await dbgLoad(); dbgShare(); });
  box.querySelector('#dbg-copy').addEventListener('click', async () => { await dbgLoad(); dbgCopy(); });
  box.querySelector('#dbg-clear').addEventListener('click', async () => { if (!confirm('Debug-Log leeren?')) return; await dbgClear(); renderDebugSettings(); });
}
window.renderDebugSettings = renderDebugSettings;

// ---- Ansehen ----
function dbgOpenView() {
  if (!dbgView) {
    dbgView = document.createElement('dialog');
    dbgView.className = 'dbg-dlg';
    dbgView.innerHTML =
      '<header class="dbg-head"><b>Debug-Log</b><span class="muted small-text dbg-count"></span><span class="spacer"></span>' +
      '<button type="button" class="btn small" data-a="state">Zustand jetzt</button><button type="button" class="btn small" data-a="share">Teilen</button><button type="button" class="btn small" data-a="copy">Kopieren</button><button type="button" class="btn small primary" data-a="close">Schließen</button></header>' +
      '<div class="dbg-filters"><input type="search" class="dbg-q" placeholder="Suchen (z. B. ⛔, BALLEN, Fehler)"><div class="dbg-chips"></div></div>' +
      '<div class="dbg-list" tabindex="0"></div>';
    document.body.append(dbgView);
    dbgView.addEventListener('click', (e) => {
      const b = e.target.closest('[data-a]');
      if (b) {
        const a = b.dataset.a;
        if (a === 'close') dbgView.close();
        else if (a === 'share') dbgShare();
        else if (a === 'copy') dbgCopy();
        else if (a === 'state') { dbgState('von Hand'); dbgViewRender(true); }
        return;
      }
      const c = e.target.closest('[data-cat]');
      if (c) {
        const k = c.dataset.cat;
        if (k === '*') dbgFilter.clear(); else if (dbgFilter.has(k)) dbgFilter.delete(k); else dbgFilter.add(k);
        dbgViewRender(true);
      }
    });
    dbgView.querySelector('.dbg-q').addEventListener('input', (e) => { dbgQ = e.target.value.trim().toLowerCase(); dbgViewRender(true); });
    setInterval(() => { if (dbgView.open && dbgViewDirty) { dbgViewDirty = false; dbgViewRender(false); } }, 1000);
  }
  dbgViewRender(true);
  dbgView.showModal();
}
function dbgViewRender(force) {
  const list = dbgView.querySelector('.dbg-list');
  const atEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 30;
  const counts = {};
  dbg.lines.forEach((l) => { counts[l[1]] = (counts[l[1]] || 0) + 1; });
  dbgView.querySelector('.dbg-chips').innerHTML = `<button type="button" class="dbg-chip${dbgFilter.size ? '' : ' on'}" data-cat="*">Alle</button>` +
    Object.entries(DBG_CATS).filter(([k]) => counts[k]).map(([k, [name, col]]) => `<button type="button" class="dbg-chip${dbgFilter.has(k) ? ' on' : ''}" data-cat="${k}" style="--c:${col}">${name} <small>${counts[k]}</small></button>`).join('');
  let rows = dbg.lines;
  if (dbgFilter.size) rows = rows.filter((l) => dbgFilter.has(l[1]));
  if (dbgQ) rows = rows.filter((l) => (l[1] + ' ' + l[2]).toLowerCase().includes(dbgQ));
  const SHOW = 2500, hidden = Math.max(0, rows.length - SHOW);
  rows = rows.slice(-SHOW);
  dbgView.querySelector('.dbg-count').textContent = `${dbg.lines.length.toLocaleString('de-DE')} Einträge${dbg.on ? ' · läuft' : ' · aus'}`;
  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  list.innerHTML = (hidden ? `<div class="dbg-more muted">… ${hidden.toLocaleString('de-DE')} ältere Einträge ausgeblendet („Teilen“ enthält alle)</div>` : '') +
    rows.map((l) => { const c = DBG_CATS[l[1]] || ['?', '#888']; return `<div class="dbg-l${l[1] === 'FEHL' ? ' err' : l[1] === 'MARK' ? ' mark' : ''}"><span class="dbg-t">${dbgTime(l[0])}</span><span class="dbg-c" style="color:${c[1]}">${c[0]}</span><span class="dbg-m">${esc(l[2])}</span></div>`; }).join('') || '<div class="muted dbg-more">Keine Einträge</div>';
  if (force || atEnd) list.scrollTop = list.scrollHeight;
}
