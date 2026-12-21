// ================= Notizen mit Stift =================
// Striche werden als Vektordaten gespeichert (x, y, Druck) in "Seiten-Einheiten":
// Eine Seite ist immer 1000 breit und 1414 hoch (A4), egal wie groß der Bildschirm ist.
const PAGE_W = 1000;
const PAGE_H = 1414;
// Seiten sind immer 1000 Einheiten breit; die Höhe ist A4 (1414) oder – z. B. bei Büchern aus einer
// PDF – so hoch wie die PDF-Seite (page.h).
const pgH = (p) => (p && p.h) || PAGE_H;
const pageHi = (i) => pgH(note && note.pages[i]);
// Breite: normal PAGE_W; das Whiteboard kann breiter sein (page.w)
const pgW = (p) => (p && p.w) || PAGE_W;
const pageWi = (i) => pgW(note && note.pages[i]);
// leere Seite im Format einer anderen (im Buch also nicht plötzlich A4)
const blankPage = (ref) => ({ strokes: [], ...(ref && ref.h ? { h: ref.h } : {}), ...(ref && ref.tpl ? { tpl: ref.tpl } : {}) });
const MAX_PAGES = 300;          // reicht für Bücher
const PEN_COLORS = ['#1c1c1e', '#2563eb', '#dc2626', '#16a34a', '#9333ea'];
const MARKER_COLORS = ['#fde047', '#86efac', '#93c5fd', '#f9a8d4', '#fdba74'];
const BASE_WIDTH = { pen: 1.25, marker: 16 }; // Stift: mittel ≈ 0,5 mm auf A4
const ERASER_RADIUS = 8;

// ---------- Speicher (IndexedDB) ----------
// Seitenbilder (importierte PDF-Seiten, page.bg.data) liegen in einem eigenen Speicher „blobs“ und
// werden nur EINMAL geschrieben; die Notiz selbst enthält nur einen Verweis (bg.ref). Sonst würde
// ein Buch mit 300 PDF-Seiten bei jedem Speichern (≈ 1 s nach jedem Strich) komplett neu geschrieben.
const blobSaved = new Set();    // Verweise, die sicher im Speicher liegen
let blobSeq = 0;
const newBlobId = () => 'b' + Date.now().toString(36) + (blobSeq++).toString(36) + Math.random().toString(36).slice(2, 7);
function slimNote(n, pending) {
  if (!n || !Array.isArray(n.pages)) return n;
  let changed = false;
  const pages = n.pages.map((p) => {
    if (!p || !p.bg || !p.bg.data) return p;
    if (!p.bg.ref) p.bg.ref = newBlobId();
    if (!blobSaved.has(p.bg.ref)) pending.push({ id: p.bg.ref, data: p.bg.data });
    changed = true;
    const { data: _d, ...bg } = p.bg;
    return { ...p, bg };
  });
  return changed ? { ...n, pages } : n;
}
const noteDb = {
  open() {
    return this._p || (this._p = new Promise((resolve, reject) => {
      const r = indexedDB.open('test-app', 3);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (db.objectStoreNames.contains('sounds')) db.deleteObjectStore('sounds');
        if (!db.objectStoreNames.contains('notes')) db.createObjectStore('notes', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs', { keyPath: 'id' });
      };
      r.onsuccess = () => {
        const db = r.result;
        // Verbindung verloren (iPad nach dem Hintergrund) / Versionswechsel: beim nächsten Mal neu öffnen
        db.onclose = () => { this._p = null; };
        db.onversionchange = () => { db.close(); this._p = null; };
        resolve(db);
      };
      r.onerror = () => { this._p = null; reject(r.error); };
      r.onblocked = () => { this._p = null; reject(new Error('Datenbank ist blockiert – App einmal schließen und neu öffnen')); };
    }));
  },
  // Safari verliert manchmal die Verbindung zur Datenbank („Connection to Indexed Database server
  // lost“). Dann einmal neu verbinden und es nochmal versuchen – nie stillschweigend aufgeben.
  async tx(mode, fn, stores = 'notes') {
    try { return await this._tx(mode, fn, stores); } catch (err) {
      this._p = null;
      return this._tx(mode, fn, stores);
    }
  },
  async _tx(mode, fn, stores) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(stores, mode);
      const req = fn(Array.isArray(stores) ? Object.fromEntries(stores.map((n) => [n, t.objectStore(n)])) : t.objectStore(stores));
      t.oncomplete = () => resolve(req && req.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('abgebrochen'));
    });
  },
  // Notizen ohne Seitenbilder (leicht) – openNote() holt die Bilder bei Bedarf dazu
  all() { return this.tx('readonly', (s) => s.getAll()); },
  async put(note) {
    const pending = [];
    const slim = slimNote(note, pending);
    await this.tx('readwrite', (st) => { pending.forEach((b) => st.blobs.put(b)); return st.notes.put(slim); }, ['notes', 'blobs']);
    pending.forEach((b) => blobSaved.add(b.id));
  },
  async del(id) {
    await this.tx('readwrite', (s) => s.delete(id));
    this.gc().catch(() => {});
  },
  blob(id) { return this.tx('readonly', (s) => s.get(id), 'blobs').then((r) => r && r.data); },
  // Seitenbilder einer Notiz aus dem Speicher holen (bg.data ergänzen)
  async hydrate(n) {
    if (!n || !Array.isArray(n.pages)) return n;
    const need = n.pages.filter((p) => p && p.bg && p.bg.ref && !p.bg.data);
    if (!need.length) return n;
    const got = await this.tx('readonly', (s) => {
      const out = {};
      need.forEach((p) => { const r = s.get(p.bg.ref); r.onsuccess = () => { if (r.result) out[p.bg.ref] = r.result.data; }; });
      return { result: out };
    }, 'blobs');
    need.forEach((p) => {
      const d = got[p.bg.ref];
      if (d) { p.bg = { ...p.bg, data: d }; blobSaved.add(p.bg.ref); }
    });
    return n;
  },
  // nicht mehr benutzte Seitenbilder löschen
  async gc() {
    if (window.appRestoring) return;     // während eine Sicherung geladen wird, nichts aufräumen
    const keep = new Set();
    const mark = (n) => (n && Array.isArray(n.pages) ? n.pages : []).forEach((p) => p && p.bg && p.bg.ref && keep.add(p.bg.ref));
    (await this.all()).forEach(mark);
    if (typeof note !== 'undefined' && note) mark(note);
    const keys = await this.tx('readonly', (s) => s.getAllKeys(), 'blobs');
    // ganz neue Bilder (letzte 10 Minuten) nie löschen – sie könnten gerade erst gespeichert werden
    const recent = Date.now() - 10 * 60 * 1000;
    const drop = keys.filter((k) => !keep.has(k) && !(parseInt(String(k).slice(1, 9), 36) > recent));
    if (!drop.length) return;
    await this.tx('readwrite', (s) => { drop.forEach((k) => s.delete(k)); }, 'blobs');
    drop.forEach((k) => blobSaved.delete(k));
  }
};

// ---------- Plattform ----------
// iPad/iPhone: Finger scrollen nativ, der Apple Pencil wird per Touch-Event am Scrollen gehindert.
// Windows (Surface) & Co.: Dort würde der Browser auch mit dem Stift scrollen. Deshalb übernimmt
// die App Scrollen und Zoomen mit den Fingern selbst.
const IS_IOS = /iP(ad|hone|od)/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (!IS_IOS) document.body.classList.add('manual-touch');

// ---------- Zustand ----------
let note = null;
// Standard-Stift ist der Kugelschreiber (einmalig auch für alle, die bisher beim Füller waren)
if (!store.get('ballDefault', false)) { if (store.get('noteTool', 'pen') === 'pen') store.set('noteTool', 'ball'); store.set('ballDefault', true); }
let tool = store.get('noteTool', 'ball');
if (!['pen', 'ball', 'brush', 'marker', 'eraser', 'text'].includes(tool)) tool = 'pen';
Object.defineProperty(window, 'noteTool', { get: () => tool });
const colorSel = store.get('noteColors', { pen: 0, marker: 0 });
// Eigene Farben: die 5 Farbfelder lassen sich ändern (Farbfeld-Panel, stifte.js)
{
  const pp = store.get('penPalette', null), mp = store.get('markerPalette', null);
  if (Array.isArray(pp) && pp.length === PEN_COLORS.length) PEN_COLORS.splice(0, pp.length, ...pp);
  if (Array.isArray(mp) && mp.length === MARKER_COLORS.length) MARKER_COLORS.splice(0, mp.length, ...mp);
}
// Stärken je Werkzeug (wie Goodnotes): Stift (Füller, Kugelschreiber, Pinsel, Text), Textmarker und
// Radierer haben je drei eigene, frei einstellbare Plätze und merken sich den gewählten.
const szKey = (t = tool) => (t === 'marker' ? 'marker' : t === 'eraser' ? 'eraser' : 'pen');
const toolSizes = store.get('toolSizes', null) || (() => {
  const slots = store.get('sizeSlots', [1, 2, 4]), old = store.get('noteSize', 2);       // bisherige Einstellung übernehmen
  return { pen: { slots, sel: Math.max(0, slots.indexOf(old)) }, marker: { slots: [0.6, 1, 1.6], sel: 1 }, eraser: { slots: [1, 2.5, 5], sel: 1 } };
})();
let sizeSlots, sizeSel, size;
function loadToolSize() {
  const t = toolSizes[szKey()];
  sizeSlots = t.slots;
  sizeSel = Math.max(0, Math.min(sizeSlots.length - 1, t.sel | 0));
  size = sizeSlots[sizeSel];
}
loadToolSize();
const saveToolSizes = () => store.set('toolSizes', toolSizes);
// Radius des Radierers – auch beim Radieren mit der Stifttaste gilt die Radierer-Stärke
const eraserR = () => { const t = toolSizes.eraser; return ERASER_RADIUS * Math.max(0.6, Math.min(t.slots[t.sel] || 2.5, 6)); };
let markerStraight = store.get('markerStraight', false);
const lassoKinds = { ink: true, img: true, txt: true, ...store.get('lassoKinds', {}) };   // was das Lasso erfasst
let laserMode = store.get('laserMode', 'trail');           // Laserpointer: 'trail' Spur, 'dot' Punkt     // Textmarker zieht gerade Linien
let eraseMarkerOnly = store.get('eraseMarkerOnly', false);   // Radierer löscht nur Textmarker
const textFs = (sz) => TEXT_SIZES[sz] || Math.max(10, Math.min(90, Math.round(18 * Math.sqrt(sz))));
let fingerDraw = store.get('fingerDraw', true);
let undoStack = [];
let redoStack = [];
let pageEls = [];
let active = null;     // aktueller Strich / Radiervorgang
let saveTimer = null;

const isEmpty = (n) => !n.title && (n.kind === 'kmap' ? !(n.kmap && n.kmap.persons.length)
  : n.kind === 'cmp' ? !(n.cmp && n.cmp.rows.some((r) => Object.values(r.cells || {}).some((v) => (v || '').trim())))
  : n.pages.every((p) => p.strokes.length === 0 && !p.bg));

// Gespeichert wird spätestens 1 s nach einer Änderung – auch beim Dauerschreiben.
// (Nicht bei jedem Strich sofort, weil das Speichern die ganze Notiz kopiert.)
let saveTarget = null;

function writeNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  const n = saveTarget;
  saveTarget = null;
  if (n) return noteDb.put(n).catch(() => toast('Speichern fehlgeschlagen'));
}

function cancelSave() {
  clearTimeout(saveTimer);
  saveTimer = null;
  saveTarget = null;
}

function saveNote() {
  if (!note) return;
  note.updated = Date.now();
  if (saveTarget && saveTarget !== note) writeNow();
  saveTarget = note;
  if (!saveTimer) saveTimer = setTimeout(writeNow, 1000);
}

// ---------- Zeichnen (als Vektorgrafik) ----------
// Jeder Strich wird einmal als Pfad aus Befehlen berechnet (M, L, Q, C, Z). Daraus entsteht
// SVG für den Bildschirm (immer gestochen scharf), Canvas für den Bild-Export und PDF für den
// Vektor-Export – alle drei sehen dadurch exakt gleich aus.
const SVG_NS = 'http://www.w3.org/2000/svg';
const strokeWidth = (s) => s.size * BASE_WIDTH[s.tool];
// Radius je Punkt: Füller reagiert auf Druck, Kugelschreiber bleibt fast gleich dick
// Einstellungen: Druckempfindlichkeit (0 aus … 3 stark) und Glättung (Durchgänge)
let penPressure = store.get('penPressure', 2);
let penSmooth = store.get('penSmooth', 2);
function pointRadius(s, p) {
  const w = strokeWidth(s) / 2;
  if (s.style === 'ball') return w * (0.9 + 0.2 * p);
  if (s.style === 'brush') return w * (0.12 + 1.9 * Math.pow(p, 1.3));      // Pinsel: sehr druckempfindlich
  if (penPressure === 0) return w * 1.15;
  if (penPressure === 1) return w * (0.8 + 0.65 * Math.pow(p, 0.8));
  if (penPressure === 3) return w * (0.25 + 1.8 * Math.pow(p, 0.9));
  return w * (0.5 + 1.2 * Math.pow(p, 0.8));
}

// Punkt auf der zentripetalen Catmull-Rom-Kurve zwischen p1 und p2 (k = 0 … 1); Druck linear
function catmull(p0, p1, p2, p3, k) {
  const d = (a, b) => Math.max(1e-6, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
  const t0 = 0, t1 = t0 + d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
  const t = t1 + (t2 - t1) * k;
  const lerp = (a, b, ta, tb) => { const u = (t - ta) / (tb - ta); return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]; };
  const A1 = p0 === p1 ? p1 : lerp(p0, p1, t0, t1), A2 = lerp(p1, p2, t1, t2), A3 = p2 === p3 ? p2 : lerp(p2, p3, t2, t3);
  const B1 = p0 === p1 ? A2 : lerp(A1, A2, t0, t2), B2 = p2 === p3 ? A2 : lerp(A2, A3, t1, t3);
  const C = lerp(B1, B2, t1, t2);
  return [C[0], C[1], p1[2] + (p2[2] - p1[2]) * k];
}

// Berechnet den Umriss eines Strichs (wie bei Goodnotes):
// 1. Zittern herausfiltern  2. Punkte in gleichmäßigem Abstand neu verteilen
// 3. Linie sanft glätten    4. links/rechts im Abstand des Radius den Rand bilden
const RESAMPLE_STEP = 1.5; // Abstand der Punkte in Seiten-Einheiten (≈ 0,3 mm)

function strokeOutline(s) {
  const p = s.pts, n = p.length / 3;
  const zk = 1 / Math.max(0.3, s.z || 1), STEP = RESAMPLE_STEP * zk, NEAR = 2 * zk;
  // Fenster und Glätt-Durchgänge in Punkten: bei feinerem Raster mehr Punkte bzw. Durchgänge,
  // damit dieselbe Strecke auf dem Papier geglättet wird (Diffusion ~ Durchgänge × Schritt²)
  const zf = 1 / zk, WIN = Math.max(1, Math.round(2 * zf));

  // 1. Rohpunkte übernehmen, der Druck wird leicht geglättet
  const raw = [];
  let pr = p[2];
  for (let i = 0; i < n; i++) {
    pr += (p[i * 3 + 2] - pr) * 0.5;
    raw.push([p[i * 3], p[i * 3 + 1], pr]);
  }

  // Wendepunkte im Rohstrich finden (Richtung ändert sich stark). Die bleiben beim Verteilen
  // exakt erhalten – sonst liegt die Spitze erst genau auf dem Wendepunkt und wird beim nächsten
  // Punkt abgeschnitten: der Strich "zuckt" bei schnellen Richtungswechseln zurück.
  const sharp = new Uint8Array(raw.length);
  for (let i = 1, j = 0, k = 1; i < raw.length - 1; i++) {
    while (j < i - 1 && Math.hypot(raw[i][0] - raw[j + 1][0], raw[i][1] - raw[j + 1][1]) >= NEAR) j++;
    if (k <= i) k = i + 1;
    while (k < raw.length - 1 && Math.hypot(raw[k][0] - raw[i][0], raw[k][1] - raw[i][1]) < NEAR) k++;
    const ax = raw[i][0] - raw[j][0], ay = raw[i][1] - raw[j][1];
    const bx = raw[k][0] - raw[i][0], by = raw[k][1] - raw[i][1];
    if ((ax * bx + ay * by) / ((Math.hypot(ax, ay) * Math.hypot(bx, by)) || 1) < 0.3) sharp[i] = 1;
  }

  // 2. Gleichmäßig verteilen – ZUERST, damit die Glättung danach unabhängig von der
  //    Schreibgeschwindigkeit ist (schnell = wenige, weit entfernte Punkte, langsam = viele dichte).
  //    Zwischen den Stiftpunkten wird eine runde Kurve gelegt (Catmull-Rom, zentripetal) statt einer
  //    Geraden: Das iPad liefert bei schneller Schrift nur ~60 Punkte/s, gerade Verbindungen ergeben
  //    sonst sichtbare Ecken („Vieleck“). An echten Spitzen (sharp) bleibt es gerade.
  const pts = [raw[0].slice()];
  const smoothSeg = !s.shape && raw.length > 2;
  let carry = 0;
  for (let i = 1; i < raw.length; i++) {
    const a = raw[i - 1], b = raw[i];
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!seg) continue;
    const curve = smoothSeg && seg > STEP && !sharp[i - 1] && !sharp[i];
    const p0 = raw[Math.max(0, i - 2)], p3 = raw[Math.min(raw.length - 1, i + 1)];
    let t = STEP - carry;
    while (t <= seg) {
      const k = t / seg;
      pts.push(curve ? catmull(p0, a, b, p3, k) : [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]);
      t += STEP;
    }
    carry = seg - (t - STEP);
    if (sharp[i] && carry > STEP * 0.2) { pts.push(b.slice()); carry = 0; }
  }
  const end = raw[raw.length - 1], lastP = pts[pts.length - 1];
  if (Math.hypot(end[0] - lastP[0], end[1] - lastP[1]) > STEP * 0.3) pts.push(end.slice());

  // 3. Scharfe Kehren finden (m, n, u, h …) – die werden NICHT geglättet, sonst verschmelzen
  //    Auf- und Abstrich. Erkannte Formen (Linie, Rechteck …) werden gar nicht geglättet.
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const W = Math.max(3, Math.round(3 * zf));
  for (let i = W; i < pts.length - W; i++) {
    const ax = pts[i][0] - pts[i - W][0], ay = pts[i][1] - pts[i - W][1];
    const bx = pts[i + W][0] - pts[i][0], by = pts[i + W][1] - pts[i][1];
    const cos = (ax * bx + ay * by) / ((Math.hypot(ax, ay) * Math.hypot(bx, by)) || 1);
    if (cos < 0.2) keep[i] = 1;   // Richtungswechsel über ~80°
  }

  // 4. Sanft glätten (nur das Zittern, gleich stark bei jeder Geschwindigkeit)
  const passes = s.shape ? 0 : Math.min(40, Math.round(penSmooth * zf * zf));
  for (let pass = 0; pass < passes; pass++) {
    for (let i = pts.length - 2; i >= 1; i--) {
      if (keep[i]) continue;
      pts[i][0] = pts[i - 1][0] * 0.25 + pts[i][0] * 0.5 + pts[i + 1][0] * 0.25;
      pts[i][1] = pts[i - 1][1] * 0.25 + pts[i][1] * 0.5 + pts[i + 1][1] * 0.25;
    }
  }

  // Radien berechnen und glätten, damit die Dicke weich verläuft
  const r = pts.map((q) => pointRadius(s, q[2]));
  for (let pass = 0; pass < Math.min(40, Math.round(3 * zf * zf)); pass++) {
    for (let i = 1; i < r.length - 1; i++) r[i] = r[i - 1] * 0.25 + r[i] * 0.5 + r[i + 1] * 0.25;
  }

  // 4. Rand bilden. Die Richtung wird über mehrere Punkte bestimmt (ruhiger).
  const left = [], right = [], angles = [], corners = [], dirs = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - WIN)], b = pts[Math.min(pts.length - 1, i + WIN)];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    dx /= len; dy /= len;
    dirs.push([dx, dy]);
    const nx = -dy, ny = dx;
    left.push([pts[i][0] + nx * r[i], pts[i][1] + ny * r[i]]);
    right.push([pts[i][0] - nx * r[i], pts[i][1] - ny * r[i]]);
    angles.push(Math.atan2(ny, nx));
    // scharfe Kehren (z. B. bei m, n, u) bekommen einen runden Punkt, sonst entstehen Kerben
    if (i >= WIN && i < pts.length - WIN) {
      const ax = pts[i][0] - pts[i - WIN][0], ay = pts[i][1] - pts[i - WIN][1];
      const bx = pts[i + WIN][0] - pts[i][0], by = pts[i + WIN][1] - pts[i][1];
      const dot = (ax * bx + ay * by) / ((Math.hypot(ax, ay) * Math.hypot(bx, by)) || 1);
      if (dot < 0.2) corners.push(i);
    }
  }
  // An engen Kurven läuft der innere Rand ein Stück rückwärts und bildet winzige Schleifen –
  // die sieht man als Zacken oder helle Striche. Solche Randpunkte werden weggelassen.
  const clean = (side) => {
    const out = [side[0]];
    for (let i = 1; i < side.length - 1; i++) {
      const prev = out[out.length - 1];
      if ((side[i][0] - prev[0]) * dirs[i][0] + (side[i][1] - prev[1]) * dirs[i][1] > 0) out.push(side[i]);
    }
    out.push(side[side.length - 1]);
    return out;
  };
  return { pts, r, left: clean(left), right: clean(right), angles, corners };
}

// Kreisbogen als kubische Bézierkurven – so funktioniert er in SVG, Canvas und PDF gleich
function arcTo(cmds, cx, cy, r, a0, a1) {
  const segs = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 2) - 1e-9));
  const d = (a1 - a0) / segs;
  const k = (4 / 3) * Math.tan(d / 4);
  for (let i = 0; i < segs; i++) {
    const t1 = a0 + i * d, t2 = t1 + d;
    const c1 = Math.cos(t1), s1 = Math.sin(t1), c2 = Math.cos(t2), s2 = Math.sin(t2);
    cmds.push(['C', cx + r * (c1 - k * s1), cy + r * (s1 + k * c1), cx + r * (c2 + k * s2), cy + r * (s2 - k * c2), cx + r * c2, cy + r * s2]);
  }
}

function circleCmds(cmds, cx, cy, r) {
  cmds.push(['M', cx + r, cy]);
  arcTo(cmds, cx, cy, r, 0, Math.PI * 2);
  cmds.push(['Z']);
}

function smoothCmds(cmds, list) {
  if (list.length < 3) { list.forEach((q) => cmds.push(['L', q[0], q[1]])); return; }
  cmds.push(['L', list[0][0], list[0][1]]);
  for (let i = 1; i < list.length - 1; i++) {
    cmds.push(['Q', list[i][0], list[i][1], (list[i][0] + list[i + 1][0]) / 2, (list[i][1] + list[i + 1][1]) / 2]);
  }
  const last = list[list.length - 1];
  cmds.push(['L', last[0], last[1]]);
}

// Stift: gefüllter Umriss mit runden Kappen. Die runden Punkte an scharfen Kehren kommen in
// einen EIGENEN Pfad: im selben Pfad heben sie sich je nach Laufrichtung mit dem Umriss auf,
// und es entstehen weiße Löcher.
function penCmds(s) {
  const o = strokeOutline(s), cmds = [], dots = [], k = o.pts.length;
  if (k === 1) { circleCmds(cmds, o.pts[0][0], o.pts[0][1], o.r[0]); return { outline: cmds, dots }; }
  const e = k - 1;
  cmds.push(['M', o.left[0][0], o.left[0][1]]);
  smoothCmds(cmds, o.left);
  arcTo(cmds, o.pts[e][0], o.pts[e][1], o.r[e], o.angles[e], o.angles[e] - Math.PI);   // Ende
  smoothCmds(cmds, o.right.slice().reverse());
  arcTo(cmds, o.pts[0][0], o.pts[0][1], o.r[0], o.angles[0] + Math.PI, o.angles[0]);   // Anfang
  cmds.push(['Z']);
  o.corners.forEach((i) => circleCmds(dots, o.pts[i][0], o.pts[i][1], o.r[i]));
  return { outline: cmds, dots };
}

// Textmarker: Mittellinie, die mit fester Breite nachgezogen wird
function markerCmds(s) {
  const p = s.pts, n = p.length / 3, cmds = [['M', p[0], p[1]]];
  if (n === 1) cmds.push(['L', p[0] + 0.01, p[1]]);
  for (let i = 1; i < n - 1; i++) {
    cmds.push(['Q', p[i * 3], p[i * 3 + 1], (p[i * 3] + p[i * 3 + 3]) / 2, (p[i * 3 + 1] + p[i * 3 + 4]) / 2]);
  }
  if (n > 1) cmds.push(['L', p[(n - 1) * 3], p[(n - 1) * 3 + 1]]);
  return cmds;
}

const num = (v) => String(Math.round(v * 100) / 100);

function cmdsToSvg(cmds) {
  let d = '';
  for (const c of cmds) {
    d += c[0];
    for (let i = 1; i < c.length; i++) d += (i > 1 ? ' ' : '') + num(c[i]);
  }
  return d;
}

function cmdsToCanvas(ctx, cmds) {
  ctx.beginPath();
  for (const c of cmds) {
    if (c[0] === 'M') ctx.moveTo(c[1], c[2]);
    else if (c[0] === 'L') ctx.lineTo(c[1], c[2]);
    else if (c[0] === 'Q') ctx.quadraticCurveTo(c[1], c[2], c[3], c[4]);
    else if (c[0] === 'C') ctx.bezierCurveTo(c[1], c[2], c[3], c[4], c[5], c[6]);
    else ctx.closePath();
  }
}

// SVG-Code eines Strichs – wird pro Strich gemerkt, damit Neuzeichnen schnell geht
let svgCache = new WeakMap();
// Nach geänderten Stift-Einstellungen alle Striche neu berechnen
function resetInkCache() {
  svgCache = new WeakMap();
  if (note) pageEls.forEach((_, i) => drawPage(i));
}
function markerAttrs(color, width) {
  return `fill="none" stroke="${color}" stroke-width="${num(width)}" stroke-linecap="round" stroke-linejoin="round" style="mix-blend-mode:multiply"`;
}
// ---------- Bilder als Elemente ----------
// Ein eingefügtes Bild liegt wie ein Strich in page.strokes:
// { tool: 'image', x, y, w, h, data (JPEG-Bytes), pw, ph (Pixelgröße), crop? }
// crop = { x, y, w, h } als Anteil (0…1) am Originalbild: zugeschnitten wird nur die Anzeige,
// das Original bleibt erhalten – der Ausschnitt lässt sich später wieder vergrößern.
// x/y/w/h des Elements beschreiben immer den sichtbaren Ausschnitt auf der Seite.
const elUrls = new WeakMap();
const elImgs = new WeakMap();

// Bilder sind JPEG, aus Goodnotes übernommene auch PNG (mit Durchsichtigkeit)
const imgType = (d) => (d && d[0] === 0x89 && d[1] === 0x50 ? 'image/png' : 'image/jpeg');
function imageUrl(data) {
  let u = elUrls.get(data);
  if (!u) {
    u = URL.createObjectURL(new Blob([data], { type: imgType(data) }));
    elUrls.set(data, u);
    const img = new Image();       // für den Bild-Export schon mal laden
    img.src = u;
    elImgs.set(data, img);
  }
  return u;
}

// Zugeschnittene Bilder: Der Ausschnitt liegt zusätzlich als eigenes Bild vor (cdata, cpw, cph) und
// wird ganz normal angezeigt – Safari auf dem iPad stellt verschachtelte SVG-Ausschnitte nicht
// zuverlässig dar. Fehlt er (z. B. Bilder aus Version 10.5), wird er einmal nachträglich erzeugt.
const cropPending = new WeakSet();
let clipSeq = 0;
// mit Zeitlimit, damit nichts hängen bleibt (Safari meldet Fehler hier manchmal gar nicht)
const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
function loadJpeg(data) {
  return withTimeout(new Promise((res, rej) => {
    const u = URL.createObjectURL(new Blob([data], { type: imgType(data) }));
    const im = new Image();
    im.onload = () => { res(im); setTimeout(() => URL.revokeObjectURL(u), 2000); };
    im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('Bild nicht lesbar')); };
    im.src = u;
  }), 6000, 'Bild lädt nicht');
}
async function canvasJpeg(cv) {
  const blob = await withTimeout(new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.92)), 6000, 'Speichern dauert zu lange').catch(() => null);
  if (blob) return new Uint8Array(await blob.arrayBuffer());
  // Ersatz: über eine Daten-URL
  const b64 = cv.toDataURL('image/jpeg', 0.92).split(',')[1], bin = atob(b64), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function makeCropData(s) {
  const img = await loadJpeg(s.data);
  const c = s.crop, nw = img.naturalWidth, nh = img.naturalHeight;
  if (!nw || !nh) throw new Error('Bild ohne Größe');
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(c.w * nw));
  cv.height = Math.max(1, Math.round(c.h * nh));
  cv.getContext('2d').drawImage(img, c.x * nw, c.y * nh, c.w * nw, c.h * nh, 0, 0, cv.width, cv.height);
  return { cdata: await canvasJpeg(cv), cpw: cv.width, cph: cv.height };
}
function ensureCropData(s) {
  if (!s.crop || s.cdata || cropPending.has(s)) return;
  cropPending.add(s);
  makeCropData(s).then((d) => {
    Object.assign(s, d);
    svgCache.delete(s);
    if (!note) return;
    const i = note.pages.findIndex((pg) => pg.strokes.includes(s));
    if (i >= 0) { drawPage(i); saveNote(); }
  }).catch((e) => toast('Zuschneiden: ' + (e && e.message ? e.message : 'Fehler')));
}
function imageSvg(s) {
  const c = s.crop;
  if (c && s.cdata) return `<image href="${imageUrl(s.cdata)}" x="${num(s.x)}" y="${num(s.y)}" width="${num(s.w)}" height="${num(s.h)}" preserveAspectRatio="none"/>`;
  if (c) {
    ensureCropData(s);
    // bis der Ausschnitt fertig ist: ganzes Bild, auf den Ausschnitt begrenzt (geht auch in Safari)
    const f = imageFull(s), id = 'icp' + (++clipSeq);
    return `<clipPath id="${id}"><rect x="${num(s.x)}" y="${num(s.y)}" width="${num(s.w)}" height="${num(s.h)}"/></clipPath>` +
      `<image href="${imageUrl(s.data)}" x="${num(f.x)}" y="${num(f.y)}" width="${num(f.w)}" height="${num(f.h)}" preserveAspectRatio="none" clip-path="url(#${id})"/>`;
  }
  return `<image href="${imageUrl(s.data)}" x="${num(s.x)}" y="${num(s.y)}" width="${num(s.w)}" height="${num(s.h)}" preserveAspectRatio="none"/>`;
}
// Ganze (ungeschnittene) Bildfläche auf der Seite
function imageFull(s) {
  const c = s.crop || { x: 0, y: 0, w: 1, h: 1 }, W = s.w / c.w, H = s.h / c.h;
  return { x: s.x - c.x * W, y: s.y - c.y * H, w: W, h: H };
}

// ---------- Textfelder ----------
// Ein Textfeld liegt wie ein Strich in page.strokes: { tool: 'text', x, y, w, size, color, text }
// (x/y = linke obere Ecke, w = Breite, alles in Seiten-Einheiten). Die Zeilenumbrüche werden
// einmal berechnet und für Bildschirm, Bild- und PDF-Export gleich benutzt.
const TEXT_FONT = 'Helvetica, Arial, sans-serif';
const TEXT_SIZES = { 1: 18, 2: 24, 4: 36 };   // Schriftgröße je Stärke-Knopf (24 ≈ 14 pt auf A4)
const TEXT_LH = 1.3;                          // Zeilenabstand (Textfelder aus Goodnotes: t.lh = 1,2)
const textLh = (t) => (typeof t.lh === 'number' && t.lh >= 0.8 && t.lh <= 3 ? t.lh : TEXT_LH);
const measureCtx = document.createElement('canvas').getContext('2d');
const layoutCache = new WeakMap();
const TEXT_PAD = 6;                            // Innenabstand bei Hintergrund/Rahmen

// Absätze eines Textfelds. Neu: t.paras = [{ align, list: 'bullet'|'number', h, spans: [{ t, b, i, u, c, o }] }].
// o = Oxidationszahl, steht klein über dem Text des Abschnitts (Chemie-Modus).
const OZ_OK = /^(?:[+\-−±]?(?:\d{1,2}|[IVX]{1,4})|0)$/;
// eigene Schriftgröße eines Abschnitts (sp.s, in Seiten-Einheiten wie t.size) – nur gültige Zahlen
const spanFs = (sp) => (sp && typeof sp.s === 'number' && sp.s >= 1 && sp.s <= 200 ? sp.s : 0);
const ozOf = (sp) => (sp && typeof sp.o === 'string' && OZ_OK.test(sp.o) ? sp.o : undefined);
const OZ_K = 0.55;                              // Schriftgröße der Oxidationszahl (Anteil)
// Alte Textfelder haben nur t.text – daraus wird ein einfacher Absatz je Zeile.
function textParas(t) {
  return t.paras || t.text.split('\n').map((line) => ({ spans: [{ t: line }] }));
}

// ---------- Textfeld auf den Linien ----------
// t.ln = [Abstand, Lage einer Linie, Linien je Zeile (0 = passend zur Schriftgröße)] – vom Papier der Notiz.
// Jede Grundlinie liegt dann genau auf einer Linie. Der Editor (HTML) rechnet mit denselben Zahlen.
function textRule(t) {
  const r = t.ln;
  if (!Array.isArray(r)) return null;
  const [s, o, k] = r;
  if (!(typeof s === 'number' && s >= 10 && s <= 200 && typeof o === 'number' && Number.isFinite(o))) return null;
  return { s, o, k: Number.isInteger(k) && k >= 1 && k <= 4 ? k : 0 };
}
// Ober-/Unterlänge der Schrift als Anteil der Größe – so, wie der Browser die Zeile aufbaut
let fontMet = null;
function textMetrics() {
  if (fontMet) return fontMet;
  measureCtx.font = `100px ${TEXT_FONT}`;
  const m = measureCtx.measureText('Hg');
  const A = m.fontBoundingBoxAscent, D = m.fontBoundingBoxDescent;
  fontMet = A > 0 && D > 0 ? { A: A / 100, D: D / 100 } : { A: 0.77, D: 0.23 };
  return fontMet;
}
// Zeilenmaße: Zeilenhöhe (n = normal, h = Überschrift) und wo die Grundlinie in der Zeile liegt
function textLines(t) {
  const r = textRule(t);
  if (!r) return null;
  const { A, D } = textMetrics();
  const rows = (fs) => Math.max(r.k || 1, Math.ceil((fs * 1.12) / r.s - 0.001));
  const g = (fs) => { const lh = rows(fs) * r.s; return { lh, base: (lh - (A + D) * fs) / 2 + A * fs }; };
  const n = g(t.size), h = g(t.size * 1.35);
  // Überschrift: Grundlinie auf die nächste Linie schieben (im Editor per position: relative)
  const want = n.base + Math.round((h.base - n.base) / r.s) * r.s;
  return { s: r.s, o: r.o, n, h, hShift: want - h.base };
}
// Oberkante so, dass die erste Grundlinie auf einer Linie liegt (nächste Linie zu t.y)
function textTopOn(t, L = textLines(t)) {
  if (!L) return t.y;
  return L.o + Math.round((t.y + L.n.base - L.o) / L.s) * L.s - L.n.base;
}
const textTop = (t) => layoutText(t).top;

const TEXT_TAB_EM = 3;        // Tab-Stopps alle 3 Schriftgrößen (im Editor: CSS tab-size: 3em) – ähnlich wie Word
const fontOf = (st, fs) => `${st.i ? 'italic ' : ''}${st.b ? 'bold ' : ''}${fs}px ${TEXT_FONT}`;
function measure(text, font) {
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

// Zeilen berechnen – einmal für Bildschirm, Bild- und PDF-Export gleich.
// Ergebnis: { h, lines: [{ y (Grundlinie), runs: [{ text, x, fs, b, i, u, c }] }] } in Seiten-Einheiten
function layoutText(t) {
  let L = layoutCache.get(t);
  if (L) return L;
  const lines = [], R = textLines(t), top = R ? textTopOn(t, R) : t.y;
  let y = top, listNo = 0;
  for (const p of textParas(t)) {
    const fs = t.size * (p.h ? 1.35 : 1), lh = R ? (p.h ? R.h : R.n).lh : fs * textLh(t);
    listNo = p.list === 'number' ? listNo + 1 : 0;
    const prefix = p.list === 'bullet' ? '•' : p.list === 'number' ? listNo + '.' : '';
    const indent = prefix ? fs * (p.list === 'number' ? 1.6 : 1.1) : 0;
    const avail = Math.max(fs, t.w - indent);
    // Wörter (mit Stil) sammeln
    const tokens = [];
    for (const sp of p.spans) {
      const st = { b: sp.b || p.h, i: sp.i, u: sp.u, c: sp.c || t.color, o: ozOf(sp), fs: spanFs(sp) || fs };
      for (const word of sp.t.split(/(\t|[^\S\t]+)/)) if (word) tokens.push({ text: word, st, space: /^\s+$/.test(word), tab: word === '\t' });
    }
    const rows = [[]];
    let width = 0;
    for (const tok of tokens) {
      const font = fontOf(tok.st, tok.st.fs);
      let w = measure(tok.text, font);
      if (tok.tab) {
        // nächster Tab-Stopp ab Zeilenanfang (wie im Editor: CSS tab-size); ist er näher als ein halbes Leerzeichen, der übernächste
        const T = TEXT_TAB_EM * t.size;
        let next = (Math.floor(width / T) + 1) * T;
        if (next - width < measure(' ', font) / 2) next += T;
        w = Math.max(0, Math.min(next, avail) - width);
      }
      if (!tok.space && width + w > avail && rows[rows.length - 1].length) {
        // trailing spaces der Zeile vorher zählen nicht
        rows.push([]);
        width = 0;
      }
      if (tok.space && !rows[rows.length - 1].length && rows.length > 1) continue;   // kein Leerzeichen am Zeilenanfang
      if (tok.st.o) { rows[rows.length - 1].push({ ...tok, w }); width += w; continue; }   // mit Oxidationszahl: nie trennen
      // sehr lange Wörter hart umbrechen
      let text = tok.text;
      while (!tok.space && w > avail && text.length > 1) {
        let k = text.length - 1;
        while (k > 1 && measure(text.slice(0, k), font) > avail - width) k--;
        rows[rows.length - 1].push({ ...tok, text: text.slice(0, k), w: measure(text.slice(0, k), font) });
        rows.push([]);
        width = 0;
        text = text.slice(k);
        w = measure(text, font);
      }
      rows[rows.length - 1].push({ ...tok, text, w });
      width += w;
    }
    rows.forEach((row, ri) => {
      while (row.length && row[row.length - 1].space) row.pop();
      const rowW = row.reduce((sum, r) => sum + r.w, 0);
      let x = t.x + indent + (p.align === 'center' ? (avail - rowW) / 2 : p.align === 'right' ? avail - rowW : 0);
      // größter Text der Zeile (eigene Größen für Abschnitte): die Zeile wird so hoch wie nötig – nie kleiner als normal
      const maxFs = row.reduce((m, r) => Math.max(m, r.st.fs), fs);
      const oz = !R && row.some((r) => r.st.o) ? maxFs * 0.5 : 0;   // Platz für Oxidationszahlen darüber (auf Linien: passt in den Abstand)
      let extra = 0, rowLh = lh;
      if (maxFs > fs + 0.01) {
        if (R) { const need = Math.max(R.k || 1, Math.ceil((maxFs * 1.12) / R.s - 0.001)) * R.s; extra = Math.max(0, need - lh); rowLh = lh + extra; }
        else rowLh = maxFs * textLh(t);
      }
      // auf Linien: Grundlinie in der untersten Linie der (höheren) Zeile; frei: wie gewohnt unter dem größten Text
      const base = R ? y + extra + (p.h ? R.h.base + R.hShift : R.n.base) : y + oz + maxFs;
      const runs = [];
      if (ri === 0 && prefix) {
        const pw = measure(prefix, fontOf({ b: p.h }, fs));
        runs.push({ text: prefix, x: t.x + indent - pw - fs * 0.35, w: pw, fs, b: p.h, c: t.color, prefix: true });
      }
      let afterTab = false;
      for (const r of row) {
        if (r.tab) { x += r.w; afterTab = true; continue; }       // Tab: kein Text, nur Abstand – danach neuer Abschnitt
        const last = afterTab ? null : runs[runs.length - 1];
        afterTab = false;
        if (last && !last.prefix && !last.o && !r.st.o && last.b === r.st.b && last.i === r.st.i && last.u === r.st.u && last.c === r.st.c && last.fs === r.st.fs) {
          last.text += r.text;
          last.w += r.w;
        } else {
          runs.push({ text: r.text, x, w: r.w, fs: r.st.fs, b: r.st.b, i: r.st.i, u: r.st.u, c: r.st.c, ...(r.st.o ? { o: r.st.o } : {}) });
        }
        x += r.w;
      }
      lines.push({ y: base, runs });
      y += rowLh + oz;
    });
  }
  L = { lines, top, h: R ? Math.max(R.n.lh, y - top) : Math.max(t.size * textLh(t), y - t.y) };
  layoutCache.set(t, L);
  return L;
}

const textHeight = (t) => layoutText(t).h;
const escXml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const TEXT_BGS = [null, '#fef3c7', '#dcfce7', '#dbeafe', '#fee2e2'];   // Hintergründe: gelb, grün, blau, rot (hell)

function textBox(t) {
  const L = layoutText(t);
  return { x: t.x - TEXT_PAD, y: L.top - TEXT_PAD, w: t.w + 2 * TEXT_PAD, h: L.h + 2 * TEXT_PAD };
}

function textSvg(t) {
  const L = layoutText(t);
  let out = '';
  if (t.bg || t.border) {
    const b = textBox(t);
    out += `<rect x="${num(b.x)}" y="${num(b.y)}" width="${num(b.w)}" height="${num(b.h)}" rx="4" fill="${t.bg || 'none'}"${t.border ? ` stroke="${t.color}" stroke-width="1.5"` : ''}/>`;
  }
  let spans = '', lines = '';
  for (const line of L.lines) {
    for (const r of line.runs) {
      spans += `<tspan x="${num(r.x)}" y="${num(line.y)}" font-size="${num(r.fs)}" fill="${r.c}"${r.b ? ' font-weight="bold"' : ''}${r.i ? ' font-style="italic"' : ''}>${escXml(r.text)}</tspan>`;
      if (r.u) lines += `<rect x="${num(r.x)}" y="${num(line.y + r.fs * 0.12)}" width="${num(r.w)}" height="${num(r.fs * 0.06)}" fill="${r.c}"/>`;
      if (r.o) lines += `<text x="${num(r.x + r.w / 2)}" y="${num(line.y - r.fs * 0.95)}" font-family="${TEXT_FONT}" font-size="${num(r.fs * OZ_K)}" text-anchor="middle" fill="${r.c}">${escXml(r.o)}</text>`;
    }
  }
  return out + `<text font-family="${TEXT_FONT}" xml:space="preserve">${spans}</text>` + lines;
}

function drawText(ctx, t) {
  const L = layoutText(t);
  if (t.bg || t.border) {
    const b = textBox(t);
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(b.x, b.y, b.w, b.h, 4) : ctx.rect(b.x, b.y, b.w, b.h);
    if (t.bg) { ctx.fillStyle = t.bg; ctx.fill(); }
    if (t.border) { ctx.strokeStyle = t.color; ctx.lineWidth = 1.5; ctx.stroke(); }
  }
  for (const line of L.lines) {
    for (const r of line.runs) {
      ctx.font = fontOf(r, r.fs);
      ctx.fillStyle = r.c;
      ctx.fillText(r.text, r.x, line.y);
      if (r.u) ctx.fillRect(r.x, line.y + r.fs * 0.12, r.w, r.fs * 0.06);
      if (r.o) {
        ctx.font = `${r.fs * OZ_K}px ${TEXT_FONT}`;
        ctx.textAlign = 'center';
        ctx.fillText(r.o, r.x + r.w / 2, line.y - r.fs * 0.95);
        ctx.textAlign = 'start';
      }
    }
  }
}

function strokeSvg(s) {
  let out = svgCache.get(s);
  if (!out) {
    out = s.tool === 'text' ? textSvg(s)
      : s.tool === 'image' ? imageSvg(s)
      : s.tool === 'math' ? mathSvg(s)
      : s.tool === 'marker'
      ? `<path ${markerAttrs(s.color, strokeWidth(s))} d="${cmdsToSvg(markerCmds(s))}"/>`
      : penSvg(s);
    svgCache.set(s, out);
  }
  return out;
}

function penSvg(s) {
  const { outline, dots } = penCmds(s);
  let out = `<path fill="${s.color}" d="${cmdsToSvg(outline)}"/>`;
  if (dots.length) out += `<path fill="${s.color}" d="${cmdsToSvg(dots)}"/>`;
  return out;
}

// Canvas-Version (für den Bild-Export)
function drawStroke(ctx, s) {
  ctx.save();
  if (s.tool === 'image') {
    imageUrl(s.data);
    const img = elImgs.get(s.data);
    const ci = s.crop && s.cdata ? (imageUrl(s.cdata), elImgs.get(s.cdata)) : null;
    if (ci && ci.complete && ci.naturalWidth) ctx.drawImage(ci, s.x, s.y, s.w, s.h);
    else if (img.complete && img.naturalWidth) {
      const c = s.crop;
      if (c) ctx.drawImage(img, c.x * img.naturalWidth, c.y * img.naturalHeight, c.w * img.naturalWidth, c.h * img.naturalHeight, s.x, s.y, s.w, s.h);
      else ctx.drawImage(img, s.x, s.y, s.w, s.h);
    }
  } else if (s.tool === 'text') {
    drawText(ctx, s);
  } else if (s.tool === 'math') {
    drawMath(ctx, s);
  } else if (s.tool === 'marker') {
    ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = s.color;
    ctx.lineWidth = strokeWidth(s);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    cmdsToCanvas(ctx, markerCmds(s));
    ctx.stroke();
  } else {
    ctx.fillStyle = s.color;
    const { outline, dots } = penCmds(s);
    cmdsToCanvas(ctx, outline);
    ctx.fill();
    if (dots.length) { cmdsToCanvas(ctx, dots); ctx.fill(); }
  }
  ctx.restore();
}

// ---------- Papier ----------
const GRID_STEP = 23.8; // ≈ 5 mm auf A4
const MM = PAGE_W / 210;   // 1 mm auf A4 in Seiten-Einheiten
// Linienabstand je Papier (Seiten-Einheiten). Eigener Abstand: note.sp = { lines, grid, dots }.
const PAPER_SP = { lines: { def: 42, min: 5 * MM, max: 20 * MM }, grid: { def: GRID_STEP, min: 3 * MM, max: 15 * MM }, dots: { def: 30, min: 3 * MM, max: 15 * MM } };
const LINES_TOP = 130;     // erste Linie auf liniertem Papier
function paperSp(paper, n = note) {
  const d = PAPER_SP[paper === 'blank' ? 'lines' : paper] || PAPER_SP.lines;
  const v = n && n.sp && n.sp[paper === 'blank' ? 'lines' : paper];
  return typeof v === "number" && Number.isFinite(v) ? Math.max(d.min, Math.min(d.max, v)) : d.def;
}
// Wo liegen die Linien? { s: Abstand, o: eine Linie } – für Textfelder „auf den Linien“
function paperRule(paper, n = note) {
  const s = paperSp(paper, n);
  return { s, o: paper === 'grid' || paper === 'dots' ? 0 : LINES_TOP };
}
const gridStep = () => (note && note.paper === 'grid' ? paperSp('grid') : GRID_STEP);

function paperLines(paper, H = H, W = PAGE_W, sp) {
  // Liefert die Linien des Papiers als Liste [Farbe, Breite, Pfad-Befehle]
  const out = [];
  if (paper === 'lines') {
    const cmds = [], st = sp || PAPER_SP.lines.def;
    for (let y = LINES_TOP; y < H - 40; y += st) cmds.push(['M', 0, y], ['L', W, y]);
    out.push(['#c7d2fe', 1.2, cmds], ['#fca5a5', 1.2, [['M', 90, 0], ['L', 90, H]]]);
  } else if (paper === 'grid') {
    const cmds = [], st = sp || GRID_STEP;
    for (let x = st; x < W; x += st) cmds.push(['M', x, 0], ['L', x, H]);
    for (let y = st; y < H; y += st) cmds.push(['M', 0, y], ['L', W, y]);
    out.push(['#dcdce1', 0.9, cmds]);
  }
  return out;
}

function forEachDot(fn, H = H, W = PAGE_W, sp) {
  const st = sp || PAPER_SP.dots.def;
  for (let x = st; x < W; x += st) for (let y = st; y < H; y += st) fn(x, y);
}

// ---------- Vorlage einer Seite als Vektor (z. B. aus Goodnotes) ----------
// page.tpl = [{ fill, eo } oder { stroke, w, cap, join, dash } + d: Pfad-Befehle in Seiten-Einheiten].
// Kommt sie aus einer geteilten Notiz, ist sie fremd: Farben, Befehle und Zahlen werden geprüft.
const TPL_HEX = /^#[0-9a-fA-F]{6}$/, TPL_N = { M: 2, L: 2, C: 6, Z: 0 };
const TPL_CAPS = ['butt', 'round', 'square'], TPL_JOINS = ['miter', 'round', 'bevel'];
const tplCache = new WeakMap();
const tplNum = (v, lo, hi, def) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : def);
function tplList(tpl) {
  if (!Array.isArray(tpl)) return null;
  let out = tplCache.get(tpl);
  if (out) return out;
  out = [];
  for (const it of tpl) {
    if (!it || typeof it !== 'object' || !Array.isArray(it.d)) continue;
    const fill = TPL_HEX.test(it.fill) ? it.fill : null, stroke = TPL_HEX.test(it.stroke) ? it.stroke : null;
    if (!fill && !stroke) continue;
    const d = it.d.filter((c) => Array.isArray(c) && TPL_N[c[0]] !== undefined && c.length === TPL_N[c[0]] + 1 && c.slice(1).every((v) => typeof v === 'number' && Number.isFinite(v)));
    if (!d.length) continue;
    out.push({
      fill, stroke, d, eo: !!it.eo,
      w: tplNum(it.w, 0.1, 100, 1), cap: TPL_CAPS[it.cap] ? it.cap : 0, join: TPL_JOINS[it.join] ? it.join : 0,
      dash: Array.isArray(it.dash) ? it.dash.filter((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0).slice(0, 8) : []
    });
  }
  tplCache.set(tpl, out);
  return out;
}
function tplSvg(tpl, H) {
  let s = `<rect width="${PAGE_W}" height="${H}" fill="#fff"/>`;
  for (const it of tplList(tpl) || []) {
    const d = cmdsToSvg(it.d);
    if (it.fill) s += `<path fill="${it.fill}"${it.eo ? ' fill-rule="evenodd"' : ''} d="${d}"/>`;
    if (it.stroke) s += `<path fill="none" stroke="${it.stroke}" stroke-width="${num(it.w)}" stroke-linecap="${TPL_CAPS[it.cap]}" stroke-linejoin="${TPL_JOINS[it.join]}"${it.dash.some((v) => v > 0) ? ` stroke-dasharray="${it.dash.map(num).join(' ')}"` : ''} d="${d}"/>`;
  }
  return s;
}
function tplCanvas(ctx, tpl, H) {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, PAGE_W, H);
  for (const it of tplList(tpl) || []) {
    cmdsToCanvas(ctx, it.d);
    if (it.fill) { ctx.fillStyle = it.fill; ctx.fill(it.eo ? 'evenodd' : 'nonzero'); }
    if (it.stroke) {
      ctx.save();
      ctx.strokeStyle = it.stroke; ctx.lineWidth = it.w;
      ctx.lineCap = TPL_CAPS[it.cap]; ctx.lineJoin = TPL_JOINS[it.join];
      if (it.dash.some((v) => v > 0)) ctx.setLineDash(it.dash);
      ctx.stroke();
      ctx.restore();
    }
  }
}
function tplPdf(tpl) {
  let c = '';
  for (const it of tplList(tpl) || []) {
    const d = cmdsToPdf(it.d);
    if (it.fill) c += `${pdfColor(it.fill)} rg\n${d}${it.eo ? 'f*' : 'f'}\n`;
    if (it.stroke) c += `q ${pdfColor(it.stroke)} RG ${num(it.w)} w ${it.cap} J ${it.join} j [${it.dash.some((v) => v > 0) ? it.dash.map(num).join(' ') : ''}] 0 d\n${d}S Q\n`;
  }
  return c;
}

function paperSvg(paper, H = H, tpl, W = PAGE_W, sp) {
  if (tplList(tpl)) return tplSvg(tpl, H);
  let s = `<rect width="${W}" height="${H}" fill="#fff"/>`;
  paperLines(paper, H, W, sp).forEach(([color, w, cmds]) => {
    s += `<path fill="none" stroke="${color}" stroke-width="${w}" d="${cmdsToSvg(cmds)}"/>`;
  });
  if (paper === 'dots') s += `<rect width="${W}" height="${H}" fill="url(#${dotPattern(sp)})"/>`;
  return s;
}

function drawPaper(ctx, paper, H = H, tpl, W = PAGE_W, sp) {
  if (tplList(tpl)) return tplCanvas(ctx, tpl, H);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  paperLines(paper, H, W, sp).forEach(([color, w, cmds]) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    cmdsToCanvas(ctx, cmds);
    ctx.stroke();
  });
  if (paper === 'dots') {
    ctx.fillStyle = '#b4b4bb';
    forEachDot((x, y) => { ctx.beginPath(); ctx.arc(x, y, 1.4, 0, Math.PI * 2); ctx.fill(); }, H, W, sp);
  }
}

function renderPageTo(ctx, page, scale) {
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  drawPaper(ctx, note.paper, pgH(page), page.tpl, pgW(page), paperSp(note.paper));
  if (page.bg) {
    bgUrl(page.bg);
    const img = bgImgs.get(page.bg);
    if (img && img.complete && img.naturalWidth) ctx.drawImage(img, page.bg.x, page.bg.y, page.bg.width, page.bg.height);
  }
  page.strokes.forEach((s) => drawStroke(ctx, s));
}

// Punkt-Muster: eins je Abstand, für alle Seiten gemeinsam
const dotDefs = (() => {
  const defs = document.createElementNS(SVG_NS, 'svg');
  defs.setAttribute('width', '0');
  defs.setAttribute('height', '0');
  defs.style.position = 'absolute';
  defs.innerHTML = '<defs><pattern id="paper-dots" x="15" y="15" width="30" height="30" patternUnits="userSpaceOnUse"><circle cx="15" cy="15" r="1.4" fill="#b4b4bb"/></pattern></defs>';
  document.body.append(defs);
  return defs.firstChild;
})();
function dotPattern(sp) {
  if (!sp || Math.abs(sp - 30) < 0.01) return 'paper-dots';
  const id = 'paper-dots-' + Math.round(sp * 100);
  if (!document.getElementById(id)) {
    const h = num(sp / 2), w = num(sp);
    dotDefs.insertAdjacentHTML('beforeend', `<pattern id="${id}" x="${h}" y="${h}" width="${w}" height="${w}" patternUnits="userSpaceOnUse"><circle cx="${h}" cy="${h}" r="1.4" fill="#b4b4bb"/></pattern>`);
  }
  return id;
}

// ---------- Seiten aufbauen ----------
function svgEl(name, attrs = {}) {
  const el = document.createElementNS(SVG_NS, name);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  return el;
}

function buildPages() {
  if (sel) deselectImage();
  const box = $('#pages-inner');
  box.innerHTML = '';
  pageEls = note.pages.map((_, i) => {
    const wrap = document.createElement('div');
    wrap.className = 'page';
    const H = pageHi(i), W = pageWi(i);
    if (H !== PAGE_H || W !== PAGE_W) wrap.style.aspectRatio = `${W} / ${H}`;
    if (W !== PAGE_W) wrap.style.width = (W / PAGE_W) * 100 + '%';      // breiter als eine Seite: seitlich scrollen
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'page-live', 'data-page': i });
    const paper = svgEl('g');
    const ink = svgEl('g', { class: 'ink' });    // Berührungen gehen durch die Striche aufs Blatt (Radieren löscht sie sonst unterm Finger weg)
    const notes = svgEl('g');                   // Side-Notes-Markierungen
    const live = svgEl('path');                 // der Strich, der gerade geschrieben wird
    const liveDots = svgEl('path');             // seine runden Punkte an Kehren
    const eraser = svgEl('circle', { fill: 'none', stroke: '#8e8e93', 'stroke-width': 1.5, r: 0 });
    svg.append(paper, ink, notes, live, liveDots, eraser);
    wrap.dataset.i = i;
    const numEl = document.createElement('span');
    numEl.className = 'page-num';
    numEl.textContent = i + 1;
    wrap.append(svg, numEl);
    const row = document.createElement('div');
    row.className = 'page-row';
    const col = document.createElement('div');
    col.className = 'sn-col';
    row.append(wrap, col);
    box.append(row);
    return { wrap, svg, paper, ink, notes, col, live, liveDots, eraser };
  });
  snClosePop();
  if (pageObs) pageObs.disconnect();
  if (note.pages.length > VIRT_MIN && 'IntersectionObserver' in window) {
    // Viele Seiten (Buch): nur die Seiten in der Nähe des Sichtbereichs zeichnen
    pageEls.forEach((pe) => { pe.far = true; pe.unloaded = true; });
    pageObs = new IntersectionObserver((es) => es.forEach((e) => {
      const i = Number(e.target.dataset.i), pe = pageEls[i];
      if (!pe || pe.wrap !== e.target) return;
      pe.far = !e.isIntersecting;
      if (!pe.far) { if (pe.unloaded) drawPage(i); } else unloadPage(i);
    }), { root: pagesBox, rootMargin: '1600px 0px' });
    pageEls.forEach((pe) => pageObs.observe(pe.wrap));
  } else {
    pageEls.forEach((_, i) => drawPage(i));
  }
  $('#add-page').hidden = note.pages.length >= MAX_PAGES;
}

// ---------- Viele Seiten: entfernte Seiten auslagern ----------
const VIRT_MIN = 8;
let pageObs = null;
const pageBusy = (i) => (active && active.page === i) || (sel && sel.page === i) || (editor && editor.page === i) ||
  (typeof cropSt !== 'undefined' && cropSt && cropSt.page === i) || (lasso && lasso.page === i);
function unloadPage(i) {
  const pe = pageEls[i];
  if (!pe || pe.unloaded || pageBusy(i)) return;
  pe.paper.innerHTML = '';
  pe.ink.innerHTML = '';
  pe.notes.innerHTML = '';
  pe.unloaded = true;
  // das große Seitenbild wieder freigeben (wird beim Hinscrollen neu erzeugt)
  const bg = note.pages[i] && note.pages[i].bg;
  if (bg) {
    const u = bgUrls.get(bg);
    if (u) URL.revokeObjectURL(u);
    bgUrls.delete(bg);
    bgImgs.delete(bg);
  }
}

// ---------- Hintergrundbilder (importierte PDF-Seiten und Bilder) ----------
// Gespeichert als JPEG-Bytes auf der Seite: page.bg = { data, w, h, x, y, width, height }
// (w/h = Pixel, x/y/width/height = Position auf der Seite in Seiten-Einheiten)
const bgUrls = new WeakMap();
const bgImgs = new WeakMap();

function bgUrl(bg) {
  let u = bgUrls.get(bg);
  if (!u) {
    u = URL.createObjectURL(new Blob([bg.data], { type: 'image/jpeg' }));
    bgUrls.set(bg, u);
    const img = new Image();       // für den Bild-Export schon mal laden
    img.src = u;
    bgImgs.set(bg, img);
  }
  return u;
}

function bgSvg(bg) {
  return bg && bg.data ? `<image href="${bgUrl(bg)}" x="${num(bg.x)}" y="${num(bg.y)}" width="${num(bg.width)}" height="${num(bg.height)}" preserveAspectRatio="none"/>` : '';
}

let snColTimer = 0;
function drawPage(i) {
  const pe = pageEls[i];
  if (!pe) return;
  if (pe.far && note.pages.length > VIRT_MIN && !pageBusy(i)) { pe.unloaded = false; return unloadPage(i); }   // weit weg: erst beim Hinscrollen
  pe.unloaded = false;
  pe.paper.innerHTML = paperSvg(note.paper, pageHi(i), note.pages[i].tpl, pageWi(i), paperSp(note.paper)) + bgSvg(note.pages[i].bg);
  pe.ink.innerHTML = note.pages[i].strokes.map(strokeSvg).join('');
  pe.notes.innerHTML = snMarksSvg(i);
  clearTimeout(snColTimer);
  snColTimer = setTimeout(snRenderColumns, 30);
  if (sel && sel.page === i) {
    if (sel.items.every((s) => note.pages[i].strokes.includes(s))) placeSelection();
    else deselectImage();      // z. B. nach Rückgängig
  }
}

// Live-Vorschau: nur der Pfad des aktuellen Strichs wird neu berechnet
// ---------- Schnelle Vorschau (Surface, Android, PC) ----------
// Chrome kann eine Zeichenfläche "desynchronized" direkt auf den Bildschirm bringen – ohne
// den üblichen Umweg über den Seitenaufbau. Der Strich, der gerade geschrieben wird, landet
// deshalb dort; erst beim Absetzen wird er als Vektor (SVG) in die Seite übernommen.
// Auf dem iPad bleibt es beim SVG – dort ist es schon schnell genug.
const FAST_INK = !IS_IOS;
let fastInk = null;

function setupFastInk() {
  if (!FAST_INK || fastInk) return;
  const c = document.createElement('canvas');
  c.className = 'fast-ink';
  document.body.append(c);
  let ctx = null;
  try { ctx = c.getContext('2d', { desynchronized: true }); } catch {}
  if (!ctx) ctx = c.getContext('2d');
  fastInk = { c, ctx, left: 0, top: 0, w: 0, h: 0, dpr: 1 };
  sizeFastInk();
  window.addEventListener('resize', sizeFastInk);
  window.addEventListener('viewchange', () => requestAnimationFrame(sizeFastInk));
}

function sizeFastInk() {
  if (!fastInk) return;
  const r = pagesBox.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  if (r.left === fastInk.left && r.top === fastInk.top && r.width === fastInk.w && r.height === fastInk.h && dpr === fastInk.dpr) return;
  Object.assign(fastInk, { left: r.left, top: r.top, w: r.width, h: r.height, dpr });
  const st = fastInk.c.style;
  st.left = r.left + 'px'; st.top = r.top + 'px'; st.width = r.width + 'px'; st.height = r.height + 'px';
  fastInk.c.width = Math.max(1, Math.round(r.width * dpr));
  fastInk.c.height = Math.max(1, Math.round(r.height * dpr));
}

function clearFastInk() {
  if (!fastInk) return;
  fastInk.ctx.setTransform(1, 0, 0, 1, 0, 0);
  fastInk.ctx.clearRect(0, 0, fastInk.c.width, fastInk.c.height);
}

function drawActiveStroke(predicted) {
  const s = active.stroke;
  if (fastInk) {
    // vorhergesagte Punkte nur anzeigen, nicht speichern
    const st = predicted && predicted.length ? { ...s, pts: s.pts.concat(predicted) } : s;
    const { ctx, dpr } = fastInk, r = active.rect, k = r.width / pageWi(active.page);
    clearFastInk();
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * (r.left - fastInk.left), dpr * (r.top - fastInk.top));
    drawStroke(ctx, st);
    fastInk.c.classList.toggle('blend', s.tool === 'marker');
    return;
  }
  if (s.tool === 'marker') {
    active.live.setAttribute('d', cmdsToSvg(markerCmds(s)));
  } else {
    const { outline, dots } = penCmds(s);
    active.live.setAttribute('d', cmdsToSvg(outline));
    active.liveDots.setAttribute('d', cmdsToSvg(dots));
  }
}

function clearLive(pe) {
  if (fastInk) {
    requestAnimationFrame(() => requestAnimationFrame(() => { if (!active) clearFastInk(); }));
  }
  pe.live.removeAttribute('d');
  pe.liveDots.removeAttribute('d');
  pe.eraser.setAttribute('r', 0);
}

// ---------- Rückgängig / Wiederholen ----------
function pushHistory(changes) {
  if (!changes.some((c) => c.after.length > c.before.length)) lastEnd = null;
  undoStack.push(changes);
  if (undoStack.length > 100) undoStack.shift();
  redoStack = [];
  updateUndoButtons();
}

// Verlauf: Einträge sind Listen von Änderungen
//   { page, before, after }                 – Striche einer Seite
//   { page, before, after, nbefore, nafter } – dazu die Side Notes der Seite
//   { pages: true, before, after }          – ganze Seiten (Einfügen, Verschieben, Löschen …)
const copyPages = (pages) => pages.map((p) => ({ ...p, strokes: p.strokes.slice(), notes: p.notes ? p.notes.slice() : undefined }));
const snapPages = () => copyPages(note.pages);

// Seiten-Aktion als ein Rückgängig-Schritt
function pagesChange(fn) {
  const before = snapPages();
  fn();
  pushHistory([{ pages: true, before, after: snapPages() }]);
  buildPages();
  saveNote();
}

// Seite um 90° drehen (dir 1 = im Uhrzeigersinn, -1 = gegen): das eingefügte PDF/Bild wird gedreht und
// wieder passend auf die Seite gelegt; Geschriebenes dreht sich mit, damit es auf dem PDF bleibt.
async function rotatePage(i, dir = 1) {
  const page = note.pages[i];
  if (!page) return;
  const old = page.bg ? { x: page.bg.x, y: page.bg.y, w: page.bg.width, h: page.bg.height } : { x: 0, y: 0, w: PAGE_W, h: pgH(page) };
  // Seite im eigenen Format (z. B. Buch-PDF): das Format dreht mit, das Bild füllt wieder die ganze Seite
  const newH = page.h ? Math.round((PAGE_W * PAGE_W) / page.h) : null;
  let nbg = null, rect;
  if (page.bg) {
    const img = new Image();
    img.src = bgUrl(page.bg);
    try { await img.decode(); } catch { return toast('Bild konnte nicht gedreht werden'); }
    const c = document.createElement('canvas');
    c.width = img.naturalHeight; c.height = img.naturalWidth;
    const ctx = c.getContext('2d');
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate((dir * Math.PI) / 2);
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    nbg = await canvasToBg(c);
    if (newH) Object.assign(nbg, { x: 0, y: 0, width: PAGE_W, height: newH });
    rect = { x: nbg.x, y: nbg.y, w: nbg.width, h: nbg.height };
  } else if (newH) {
    rect = { x: 0, y: 0, w: PAGE_W, h: newH };
  } else {
    const p = placeOnPage(PAGE_H, PAGE_W);
    rect = { x: p.x, y: p.y, w: p.width, h: p.height };
  }
  // Punkt auf dem alten Bild → gleiche Stelle auf dem gedrehten Bild
  const map = (x, y) => {
    const u = (x - old.x) / old.w, v = (y - old.y) / old.h;
    const [u2, v2] = dir > 0 ? [1 - v, u] : [v, 1 - u];
    return [rect.x + u2 * rect.w, rect.y + v2 * rect.h];
  };
  const k = rect.w / old.h, r2 = (v) => Math.round(v * 100) / 100;
  pagesChange(() => {
    if (nbg) page.bg = nbg;
    if (newH) page.h = newH;
    page.strokes = page.strokes.map((s) => {
      if (s.pts) {
        const pts = s.pts.slice();
        for (let j = 0; j < pts.length; j += 3) { const [x, y] = map(pts[j], pts[j + 1]); pts[j] = r2(x); pts[j + 1] = r2(y); }
        return { ...s, pts };
      }
      if (s.tool === 'image') { const [cx, cy] = map(s.x + s.w / 2, s.y + s.h / 2), w = s.w * k, h = s.h * k; return { ...s, x: cx - w / 2, y: cy - h / 2, w, h }; }
      if (s.x != null && s.y != null) { const [x, y] = map(s.x, s.y); return { ...s, x, y }; }
      return s;
    });
  });
}

function applyHistory(from, to, key) {
  lastEnd = null;
  const changes = from.pop();
  if (!changes) return;
  if (typeof snOpen !== 'undefined' && snOpen) { snSession = null; closeSnPanel(); }
  let rebuild = false;
  changes.forEach((c) => {
    if (c.pages) { note.pages = copyPages(c[key]); rebuild = true; return; }
    note.pages[c.page].strokes = c[key].slice();
    if (c.nbefore) note.pages[c.page].notes = (key === 'before' ? c.nbefore : c.nafter).slice();
    if (!rebuild) drawPage(c.page);
  });
  if (rebuild) buildPages();
  to.push(changes);
  updateUndoButtons();
  saveNote();
}

function updateUndoButtons() {
  $('#undo').disabled = undoStack.length === 0;
  $('#redo').disabled = redoStack.length === 0;
}

$('#undo').addEventListener('click', () => !active && applyHistory(undoStack, redoStack, 'before'));
$('#redo').addEventListener('click', () => !active && applyHistory(redoStack, undoStack, 'after'));

// ---------- Radierer ----------
function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len = dx * dx + dy * dy;
  let t = len ? ((px - ax) * dx + (py - ay) * dy) / len : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(ax + t * dx - px, ay + t * dy - py);
}

function textHit(t, x, y, pad = 0) {
  const L = layoutText(t);
  return x >= t.x - pad && x <= t.x + t.w + pad && y >= L.top - pad && y <= L.top + L.h + pad;
}

function strokeHit(s, x, y, r) {
  if (s.tool === 'image') return false;   // Bilder radiert man nicht weg, man löscht sie (Auswählen)
  if (s.tool === 'text') return textHit(s, x, y, r);
  if (s.tool === 'math') { const b = mathBounds(s); return x >= b[0] - r && x <= b[2] + r && y >= b[1] - r && y <= b[3] + r; }
  const p = s.pts, reach = strokeWidth(s) / 2 + r;
  if (p.length === 3) return Math.hypot(p[0] - x, p[1] - y) <= reach;
  for (let i = 3; i < p.length; i += 3) {
    if (distToSegment(x, y, p[i - 3], p[i - 2], p[i], p[i + 1]) <= reach) return true;
  }
  return false;
}

function eraseAt(x, y) {
  const page = note.pages[active.page];
  const r = eraserR();
  // Zwischenpunkte prüfen, damit schnelle Bewegungen nichts überspringen
  const steps = Math.max(1, Math.ceil(Math.hypot(x - active.lx, y - active.ly) / r));
  let changed = false;
  for (let k = 1; k <= steps; k++) {
    const cx = active.lx + ((x - active.lx) * k) / steps;
    const cy = active.ly + ((y - active.ly) * k) / steps;
    if (eraserMode === 'part') {
      if (erasePart(page, cx, cy, r)) changed = true;
      continue;
    }
    // Textfelder radiert man nicht weg – die löscht man über den Papierkorb (Finger antippen) oder das Lasso
    const keep = page.strokes.filter((s) => s.tool === 'text' || !(strokeHit(s, cx, cy, r) && (!eraseMarkerOnly || s.tool === 'marker')));
    if (keep.length !== page.strokes.length) { page.strokes = keep; changed = true; }
  }
  active.lx = x;
  active.ly = y;
  // beim Radieren nur die Striche neu zeichnen – Papier und Side-Note-Spalte erst beim Absetzen
  // (deren Neuaufbau hat die Seite kurz kürzer gemacht → das Blatt ist gesprungen)
  if (changed) { pageEls[active.page].ink.innerHTML = note.pages[active.page].strokes.map(strokeSvg).join(''); active.erased = true; }

  const c = pageEls[active.page].eraser;
  c.setAttribute('cx', num(x));
  c.setAttribute('cy', num(y));
  c.setAttribute('r', r);
}

// ---------- Teil-Radierer ----------
// Löscht nur das Stück eines Strichs, das unter dem Radierer liegt – der Rest bleibt als
// eigene Striche stehen. Textfelder, Bilder und Formeln lässt er in Ruhe.
let eraserMode = store.get('eraserMode', 'stroke');   // 'stroke' = ganzer Strich, 'part' = Teil

function splitStroke(s, cx, cy, r) {
  const p = s.pts, pts = [];
  for (let i = 0; i < p.length; i += 3) {
    if (i) {
      // Abschnitte nahe am Radierer fein unterteilen, damit der Schnitt sauber sitzt
      const ax = p[i - 3], ay = p[i - 2], bx = p[i], by = p[i + 1];
      if (distToSegment(cx, cy, ax, ay, bx, by) <= r * 1.5) {
        const n = Math.floor(Math.hypot(bx - ax, by - ay) / (r / 4));
        for (let k = 1; k < n; k++) {
          const f = k / n;
          pts.push([ax + (bx - ax) * f, ay + (by - ay) * f, p[i - 1] + (p[i + 2] - p[i - 1]) * f]);
        }
      }
    }
    pts.push([p[i], p[i + 1], p[i + 2]]);
  }
  const pieces = [];
  let cur = [], cut = false;
  for (const q of pts) {
    if (Math.hypot(q[0] - cx, q[1] - cy) <= r) {
      cut = true;
      if (cur.length) pieces.push(cur);
      cur = [];
    } else cur.push(q);
  }
  if (cur.length) pieces.push(cur);
  if (!cut) return null;
  return pieces
    .filter((pc) => pc.length >= 2 && Math.hypot(pc[0][0] - pc[pc.length - 1][0], pc[0][1] - pc[pc.length - 1][1]) + pc.length > 3)
    .map((pc) => ({ ...s, pts: pc.flatMap((q) => [Math.round(q[0] * 10) / 10, Math.round(q[1] * 10) / 10, q[2]]) }));
}

function erasePart(page, cx, cy, r) {
  let changed = false;
  const next = [];
  for (const s of page.strokes) {
    if (((s.tool === 'pen' && !eraseMarkerOnly) || s.tool === 'marker') && strokeHit(s, cx, cy, r)) {
      const parts = splitStroke(s, cx, cy, r + strokeWidth(s) / 2);
      if (parts) { next.push(...parts); changed = true; continue; }
    }
    next.push(s);
  }
  if (changed) page.strokes = next;
  return changed;
}

// ---------- Formen erkennen (wie in Goodnotes: am Ende kurz stillhalten) ----------
let HOLD_MS = store.get('holdMs', 450);
{ const old = { 400: 300, 550: 450, 800: 700 }[HOLD_MS]; if (old) { HOLD_MS = old; store.set('holdMs', old); } }   // frühere Stufen
let shapeRecog = store.get('shapeRecog', true);
// Wie weit der Stift beim Halten zittern/wandern darf: ≈ 10 Bildschirmpunkte, unabhängig vom Zoom
const holdTol = () => 10 * (active ? pageWi(active.page) : PAGE_W) / ((active && active.rect && active.rect.width) || PAGE_W);

// Seit wann steht der Stift (innerhalb holdTol um die aktuelle Position) still?
// Schaut rückwärts über die zuletzt gezeichneten Punkte – langsames Wegdriften und Zittern
// starten die Wartezeit nicht jedes Mal neu.
function holdStillSince() {
  const s = active.stroke, ts = active.ts;
  if (!s || !ts || !ts.length) return Infinity;
  const p = s.pts, k = p.length / 3, hx = p[p.length - 3], hy = p[p.length - 2], tol = holdTol();
  let since = ts[ts.length - 1];
  for (let i = ts.length - 1, j = k - 1; i >= 0 && j >= 0; i--, j--) {
    if (Math.hypot(p[j * 3] - hx, p[j * 3 + 1] - hy) > tol) break;
    since = ts[i];
  }
  return since;
}
function holdCheck() {
  if (active) active.holdTimer = 0;
  if (!active || !active.stroke || active.shaped || !shapeRecog || active.tool === 'eraser') return;
  const since = holdStillSince();
  if (performance.now() - since >= HOLD_MS) {
    const p = active.stroke.pts;
    active.hold = [p[p.length - 3], p[p.length - 2]];
    recognizeShape();
    if (active && !active.shaped) active.holdFail = true;   // keine Form erkannt – nicht ständig neu versuchen
    return;
  }
  active.holdTimer = setTimeout(holdCheck, 60);
}

function rdp(points, eps) {
  // Ramer-Douglas-Peucker: vereinfacht eine Linie auf ihre wichtigsten Eckpunkte
  if (points.length < 3) return points.slice();
  const [a, b] = [points[0], points[points.length - 1]];
  let maxD = 0, idx = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const d = distToSegment(points[i][0], points[i][1], a[0], a[1], b[0], b[1]);
    if (d > maxD) { maxD = d; idx = i; }
  }
  if (maxD <= eps) return [a, b];
  const left = rdp(points.slice(0, idx + 1), eps);
  return left.slice(0, -1).concat(rdp(points.slice(idx), eps));
}

function along(poly, step = 4) {
  // Punkte gleichmäßig entlang eines Streckenzugs verteilen
  const out = [poly[0]];
  for (let i = 1; i < poly.length; i++) {
    const [ax, ay] = poly[i - 1], [bx, by] = poly[i];
    const k = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    for (let j = 1; j <= k; j++) out.push([ax + (bx - ax) * j / k, ay + (by - ay) * j / k]);
  }
  return out;
}

function maxDistToPoly(points, poly) {
  let worst = 0;
  for (const [x, y] of points) {
    let best = Infinity;
    for (let i = 1; i < poly.length; i++) best = Math.min(best, distToSegment(x, y, poly[i - 1][0], poly[i - 1][1], poly[i][0], poly[i][1]));
    worst = Math.max(worst, best);
  }
  return worst;
}

// Gehalten, aber keine genaue Form passt: trotzdem etwas Sauberes daraus machen, damit
// Halten immer eine Wirkung hat – ziemlich gerade → Linie, geschlossen → Vieleck/Ellipse,
// sonst ein Zug aus wenigen geraden Stücken. Richtige Kurven (Bögen) bleiben wie gezeichnet.
function fitArc(P, len) {
  const n = P.length, a = P[0], b = P[n - 1];
  let m = P[n >> 1];
  for (let i = 1, d = 0; i < n; i++) { d += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]); if (d >= len / 2) { m = P[i]; break; } }
  const ax = a[0], ay = a[1], bx = m[0], by = m[1], cx2 = b[0], cy2 = b[1];
  const D = 2 * (ax * (by - cy2) + bx * (cy2 - ay) + cx2 * (ay - by));
  if (Math.abs(D) < 1e-6) return null;
  const ux = ((ax * ax + ay * ay) * (by - cy2) + (bx * bx + by * by) * (cy2 - ay) + (cx2 * cx2 + cy2 * cy2) * (ay - by)) / D;
  const uy = ((ax * ax + ay * ay) * (cx2 - bx) + (bx * bx + by * by) * (ax - cx2) + (cx2 * cx2 + cy2 * cy2) * (bx - ax)) / D;
  const r = Math.hypot(ax - ux, ay - uy);
  if (r > 5000 || r < 10) return null;
  let err = 0;
  for (const [x, y] of P) err = Math.max(err, Math.abs(Math.hypot(x - ux, y - uy) - r));
  const chordL = Math.hypot(cx2 - ax, cy2 - ay);
  if (err > Math.max(6, Math.min(r * 0.12, chordL * 0.06))) return null;
  // Winkel von Anfang über Mitte bis Ende (Richtung aus dem Mittelpunkt bestimmen)
  const t0 = Math.atan2(ay - uy, ax - ux), tm = Math.atan2(by - uy, bx - ux), t1 = Math.atan2(cy2 - uy, cx2 - ux);
  const norm = (t) => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  let sweep = norm(t1 - t0);
  if (norm(tm - t0) > sweep) sweep -= 2 * Math.PI;   // andersherum
  const out = [], k = Math.max(8, Math.ceil(Math.abs(sweep) * r / 6));
  for (let i = 0; i <= k; i++) { const t = t0 + sweep * i / k; out.push([ux + Math.cos(t) * r, uy + Math.sin(t) * r]); }
  return { kind: 'open', pts: out };
}

function roughShape(P) {
  const n = P.length;
  if (n < 3) return null;
  let len = 0;
  for (let i = 1; i < n; i++) len += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
  if (len < 20) return null;
  const a = P[0], b = P[n - 1], chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of P) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const diag = Math.hypot(x1 - x0, y1 - y0);
  if (chord < Math.max(18, len * 0.15)) {
    let poly = rdp(P, diag * 0.1);
    if (poly.length > 2 && Math.hypot(poly[0][0] - poly[poly.length - 1][0], poly[0][1] - poly[poly.length - 1][1]) < diag * 0.2) poly = poly.slice(0, -1);
    if (poly.length >= 3 && poly.length <= 6 && maxDistToPoly(P, poly.concat([poly[0]])) < diag * 0.12) return { kind: 'poly', pts: along(poly.concat([poly[0]])) };
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
    if (rx < 5 || ry < 5) return null;
    const start = Math.atan2(a[1] - cy, a[0] - cx), out = [];
    for (let i = 0; i <= 72; i++) { const t = start + (i / 72) * Math.PI * 2; out.push([cx + Math.cos(t) * rx, cy + Math.sin(t) * ry]); }
    return { kind: 'ellipse', pts: out };
  }
  const dev = maxDistToPoly(P, [a, b]);
  if (chord > 0.6 * len && dev < chord * 0.12) {
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const snap = Math.round(ang / (Math.PI / 2)) * (Math.PI / 2);
    if (Math.abs(ang - snap) < (5 * Math.PI) / 180) {
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, h = chord / 2;
      return { kind: 'line', pts: along([[mx - Math.cos(snap) * h, my - Math.sin(snap) * h], [mx + Math.cos(snap) * h, my + Math.sin(snap) * h]]) };
    }
    return { kind: 'line', pts: along([a, b]) };
  }
  // Bogen nur bei deutlich sichtbarer Krümmung (sonst lieber eine Linie, s. o.)
  if (dev >= chord * 0.12) { const arc = fitArc(P, len); if (arc) return arc; }
  // eckiger Zug (Zickzack, Pfeil …) mit echten Knicken: aus wenigen geraden Stücken
  const poly = rdp(P, Math.max(5, diag * 0.1));
  if (poly.length >= 3 && poly.length <= 6 && hasCorner(poly) && maxDistToPoly(P, poly) < Math.max(6, diag * 0.1)) return { kind: 'open', pts: along(poly) };
  return null;
}

function fitShape(P) {
  const n = P.length;
  if (n < 5) return null;
  let len = 0;
  for (let i = 1; i < n; i++) len += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
  if (len < 30) return null;
  const a = P[0], b = P[n - 1];
  const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);

  // gerade Linie – fast waagerecht/senkrecht wird ganz gerade ausgerichtet.
  // Kleine Haken beim Aufsetzen/Anhalten (die ersten/letzten 6 %) zählen nicht.
  const inner = [];
  for (let i = 1, d = 0; i < n - 1; i++) {
    d += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
    if (d > len * 0.06 && d < len * 0.94) inner.push(P[i]);
  }
  if (chord > 0.7 * len && maxDistToPoly(inner, [a, b]) < Math.max(8, chord * 0.1)) {
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const snap = Math.round(ang / (Math.PI / 2)) * (Math.PI / 2);
    if (Math.abs(ang - snap) < (5 * Math.PI) / 180) {
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, h = chord / 2;
      return { kind: 'line', pts: along([[mx - Math.cos(snap) * h, my - Math.sin(snap) * h], [mx + Math.cos(snap) * h, my + Math.sin(snap) * h]]) };
    }
    return { kind: 'line', pts: along([a, b]) };
  }

  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of P) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const diag = Math.hypot(x1 - x0, y1 - y0);
  const eps = Math.max(4, diag * 0.07);
  const closed = chord < Math.max(18, len * 0.12);

  if (closed) {
    // Dreieck oder Viereck?
    let poly = rdp(P, eps);
    if (poly.length > 2 && Math.hypot(poly[0][0] - poly[poly.length - 1][0], poly[0][1] - poly[poly.length - 1][1]) < eps * 2) poly = poly.slice(0, -1);
    if (poly.length === 3 || poly.length === 4) {
      let ring = poly.concat([poly[0]]);
      if (maxDistToPoly(P, ring) < eps * 1.3) {
        // Viereck mit fast waagerechten/senkrechten Kanten → sauberes Rechteck
        if (poly.length === 4) {
          const straight = poly.every((q, i) => {
            const r = poly[(i + 1) % 4];
            const ang = Math.abs(Math.atan2(r[1] - q[1], r[0] - q[0])) % (Math.PI / 2);
            return Math.min(ang, Math.PI / 2 - ang) < (12 * Math.PI) / 180;
          });
          if (straight) {
            const xs = poly.map((q) => q[0]).sort((m, k) => m - k);
            const ys = poly.map((q) => q[1]).sort((m, k) => m - k);
            const l = (xs[0] + xs[1]) / 2, r = (xs[2] + xs[3]) / 2, t = (ys[0] + ys[1]) / 2, btm = (ys[2] + ys[3]) / 2;
            ring = [[l, t], [r, t], [r, btm], [l, btm], [l, t]];
          }
        }
        return { kind: 'poly', pts: along(ring) };
      }
    }
    // Kreis / Ellipse
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
    if (rx > 5 && ry > 5) {
      let err = 0;
      for (const [x, y] of P) err += Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1);
      if (err / n < 0.12) {
        // fast rund → echter Kreis
        const r = Math.abs(rx - ry) < Math.max(rx, ry) * 0.12 ? (rx + ry) / 2 : null;
        const start = Math.atan2(a[1] - cy, a[0] - cx);
        const out = [];
        for (let i = 0; i <= 72; i++) {
          const t = start + (i / 72) * Math.PI * 2;
          out.push([cx + Math.cos(t) * (r || rx), cy + Math.sin(t) * (r || ry)]);
        }
        return { kind: r ? 'circle' : 'ellipse', pts: out };
      }
    }
    return null;
  }

  // gleichmäßig gekrümmt → Bogen (ein echter Winkel passt nicht auf einen Kreis)
  if (maxDistToPoly(P, [a, b]) >= chord * 0.12) { const arc = fitArc(P, len); if (arc) return arc; }
  // offener Streckenzug mit 2–3 Abschnitten (z. B. Winkel, Pfeilspitze) – nur mit echtem Knick
  const poly = rdp(P, eps);
  if (poly.length >= 3 && poly.length <= 4 && hasCorner(poly) && maxDistToPoly(P, poly) < eps * 1.2) return { kind: 'open', pts: along(poly) };
  return null;
}

// Hat der Zug einen echten Knick (Winkel unter 150°)? Leichtes Wackeln einer Linie zählt nicht.
function hasCorner(poly) {
  for (let i = 1; i < poly.length - 1; i++) {
    const [ax, ay] = poly[i - 1], [bx, by] = poly[i], [cx, cy] = poly[i + 1];
    const u = Math.atan2(ay - by, ax - bx), v = Math.atan2(cy - by, cx - bx);
    let d = Math.abs(u - v);
    if (d > Math.PI) d = 2 * Math.PI - d;
    if (d < (150 * Math.PI) / 180) return true;
  }
  return false;
}

// Sieht der Strich überhaupt nach einer Form aus – oder ist es Schrift? Buchstaben sind klein,
// Schreibschrift dreht sich ständig. Dann beim Stillhalten NICHTS daraus machen.
const SHAPE_MIN = 45;      // Mindestgröße (Diagonale) in Seiten-Einheiten (Seite = 1000 breit)
function shapeLike(P) {
  if (P.length < 3) return false;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, len = 0;
  P.forEach(([x, y], i) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); if (i) len += Math.hypot(x - P[i - 1][0], y - P[i - 1][1]); });
  const diag = Math.hypot(x1 - x0, y1 - y0);
  if (diag < SHAPE_MIN) return false;
  // Gesamtdrehung entlang des (leicht vereinfachten) Strichs
  const q = rdp(P, Math.max(2, diag * 0.03));
  let turn = 0;
  for (let i = 1; i < q.length - 1; i++) {
    let d = Math.atan2(q[i + 1][1] - q[i][1], q[i + 1][0] - q[i][0]) - Math.atan2(q[i][1] - q[i - 1][1], q[i][0] - q[i - 1][0]);
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    turn += Math.abs(d);
  }
  const a = P[0], b = P[P.length - 1], closed = Math.hypot(b[0] - a[0], b[1] - a[1]) < Math.max(18, len * 0.15);
  // Form: offen höchstens ~1¼ Umdrehungen (Zickzack, Bogen), geschlossen höchstens ~1½ (Kreis, Vieleck)
  return turn <= (closed ? 3.1 : 2.6) * Math.PI;
}

function recognizeShape() {
  if (!active || !active.stroke || active.shaped || !shapeRecog) return;
  const s = active.stroke, p = s.pts, P = [], p0 = active.p0 || 0;
  let pr = 0;
  // nur die Punkte dieses Aufsetzens – ein angehängter älterer Strich gehört nicht zur Form
  for (let i = p0 * 3; i < p.length; i += 3) { P.push([p[i], p[i + 1]]); pr += p[i + 2]; }
  // Das Zittern beim Stillhalten gehört nicht zur Form: Punkte rund um die Halteposition weglassen
  const [hx, hy] = active.hold;
  const tol = holdTol() * 1.5;
  while (P.length > 2 && Math.hypot(P[P.length - 2][0] - hx, P[P.length - 2][1] - hy) <= tol) P.pop();
  // Endpunkt ist die Halteposition; Zitter-Punkte (sehr kurze Hin-und-her-Schritte) zusammenfassen
  P[P.length - 1] = [hx, hy];
  const Q = [P[0]];
  for (let i = 1; i < P.length; i++) if (i === P.length - 1 || Math.hypot(P[i][0] - Q[Q.length - 1][0], P[i][1] - Q[Q.length - 1][1]) >= tol / 3) Q.push(P[i]);
  const QQ = Q.length >= 5 ? Q : P;
  if (!shapeLike(QQ)) return;          // Buchstabe/Schrift: so lassen
  const shape = fitShape(QQ) || roughShape(QQ);
  if (!shape) return;
  if (p0 > 0) {
    // Vorderer (älterer) Teil bleibt ein eigener Strich, die Form ist ein neuer
    const old = { ...s, pts: p.slice(0, p0 * 3) };
    delete old.shape;
    note.pages[active.page].strokes.push(old);
    pageEls[active.page].ink.insertAdjacentHTML('beforeend', strokeSvg(old));
    active.p0 = 0;
  }
  pr = Math.round((pr / P.length) * 100) / 100;
  s.shape = true;
  active.shaped = true;
  // Für das anschließende Größer-/Kleinerziehen merken: Grundform, Ankerpunkt und Stiftposition
  const pts = shape.pts;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  pts.forEach(([x, y]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); });
  const open = shape.kind === 'line' || shape.kind === 'open';
  active.shapeEdit = {
    kind: shape.kind,
    base: pts,
    pr,
    anchor: open ? pts[0] : [(x0 + x1) / 2, (y0 + y1) / 2],   // Linie: Anfang bleibt, Form: Mitte bleibt
    hold: active.hold.slice()
  };
  setShapePts(pts);
}

function setShapePts(pts) {
  const pr = active.shapeEdit.pr, out = [];
  pts.forEach(([x, y]) => out.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10, pr));
  active.stroke.pts = out;
  drawActiveStroke();
}

// Nach dem Erkennen den Stift weiterbewegen (ohne abzusetzen) = Form vergrößern/verkleinern
function resizeShape(x, y) {
  const e = active.shapeEdit, [ax, ay] = e.anchor, [hx, hy] = e.hold;
  let pts;
  if (e.kind === 'line' || e.kind === 'open') {
    // Linie folgt dem Stift: drehen und strecken um den Anfangspunkt
    const v0 = Math.hypot(hx - ax, hy - ay) || 1, v1 = Math.hypot(x - ax, y - ay);
    const k = v1 / v0, rot = Math.atan2(y - ay, x - ax) - Math.atan2(hy - ay, hx - ax);
    const c = Math.cos(rot) * k, sn = Math.sin(rot) * k;
    pts = e.base.map(([px, py]) => [ax + (px - ax) * c - (py - ay) * sn, ay + (px - ax) * sn + (py - ay) * c]);
  } else if (e.kind === 'circle') {
    const k = Math.hypot(x - ax, y - ay) / (Math.hypot(hx - ax, hy - ay) || 1);
    pts = e.base.map(([px, py]) => [ax + (px - ax) * k, ay + (py - ay) * k]);
  } else {
    // Rechteck, Dreieck, Ellipse: Breite und Höhe getrennt
    const kx = Math.abs(hx - ax) > 10 ? Math.abs(x - ax) / Math.abs(hx - ax) : 1;
    const ky = Math.abs(hy - ay) > 10 ? Math.abs(y - ay) / Math.abs(hy - ay) : 1;
    pts = e.base.map(([px, py]) => [ax + (px - ax) * kx, ay + (py - ay) * ky]);
  }
  setShapePts(pts);
}

// ---------- Textfelder bearbeiten ----------
// Text-Werkzeug: tippen = neues Feld (oder vorhandenes bearbeiten), ziehen = Feld verschieben.
let textAction = null;
let editor = null;   // { ed, handle, bar, page, t, before, existing }

function textAt(i, x, y) {
  const list = note.pages[i].strokes;
  for (let k = list.length - 1; k >= 0; k--) if (list[k].tool === 'text' && textHit(list[k], x, y, 8)) return k;
  return -1;
}

// Mit dem FINGER kurz in ein Textfeld tippen = Textfeld bearbeiten (egal welches Werkzeug gewählt ist).
// Der Stift schreibt auf Textfeldern ganz normal. Nur ein echter Tipp: Scrollen bleibt Scrollen.
// (Maus am Surface zählt wie der Finger, solange ein Schreib-Werkzeug gewählt ist.)
let textTap = null;
const TEXT_TAP_TOOLS = new Set(['pen', 'ball', 'brush', 'marker']);
const TEXT_TAP_PAD = 22;        // so großzügig zählt ein Tipp neben dem Text noch als „im Feld“ (Seiten-Einheiten)
function textTapDown(e, canvas) {
  textTap = null;
  if (!note || note.kind || (typeof shRO === 'function' && shRO())) return;
  if (window.noteTool === 'text') return;                      // das Text-Werkzeug macht das schon selbst
  if (e.pointerType === 'pen') return;                           // Stift schreibt – wählt keine Textfelder aus
  if (e.pointerType === 'mouse' && !TEXT_TAP_TOOLS.has(window.noteTool)) return;
  // Finger zeichnet gerade (Einstellung „Mit dem Finger zeichnen“): nur bei Schreib-Werkzeugen, nicht beim Radierer/Lasso
  if (e.pointerType === 'touch' && fingerDraw && !TEXT_TAP_TOOLS.has(window.noteTool)) return;
  const r = canvas.getBoundingClientRect(), i = Number(canvas.dataset.page), U = pageWi(i);
  const x = ((e.clientX - r.left) / r.width) * U, y = ((e.clientY - r.top) / r.width) * U;
  // das Feld, dessen Rand am nächsten liegt (innen = 0) – auch knapp daneben getippt zählt
  const list = note.pages[i].strokes;
  let k = -1, best = Infinity;
  for (let j = list.length - 1; j >= 0; j--) {
    const t = list[j];
    if (t.tool !== 'text' || !textHit(t, x, y, TEXT_TAP_PAD)) continue;
    const { h, top } = layoutText(t), d = Math.hypot(Math.max(t.x - x, 0, x - t.x - t.w), Math.max(top - y, 0, y - top - h));
    if (d < best) { best = d; k = j; }
  }
  if (k < 0) return;
  textTap = { id: e.pointerId, x0: e.clientX, y0: e.clientY, lx: e.clientX, ly: e.clientY, t: performance.now(), i, x, y, ref: list[k], st: pagesBox.scrollTop, sl: pagesBox.scrollLeft };
}
let textTapSkip = 0;   // eben bewusst KEIN Antippen (geschrieben/gescrollt) – dann auch der click nicht
// Länge eines Strichs in Seiten-Einheiten (für „war das ein Tipp oder ein kleiner Strich?“)
function strokeLength(st) {
  const p = st.pts || [];
  let L = 0;
  for (let i = 3; i < p.length; i += 3) L += Math.hypot(p[i] - p[i - 3], p[i + 1] - p[i - 2]);
  return L;
}
function textTapMove(e) {
  if (textTap && e.pointerId === textTap.id) { textTap.lx = e.clientX; textTap.ly = e.clientY; }
}
function textTapUp(e) {
  const tt = textTap;
  if (!tt || e.pointerId !== tt.id) return false;
  textTap = null;
  // ein Tipp: kurz (auch ein bedächtiger Stift-Tipp) und kaum bewegt (Stift wackelt beim Aufsetzen etwas).
  // Safari auf dem iPad beendet kurze Tipper oft mit pointercancel statt pointerup – zählt auch,
  // solange nicht gescrollt wurde. Bei cancel sind die Koordinaten unzuverlässig → letzte Bewegung nehmen.
  const cancel = e.type === 'pointercancel';
  const ex = cancel ? tt.lx : e.clientX, ey = cancel ? tt.ly : e.clientY;
  const scrolled = Math.abs(pagesBox.scrollTop - tt.st) > 3 || Math.abs(pagesBox.scrollLeft - tt.sl) > 3;
  const no = () => { textTapSkip = performance.now(); return false; };
  if (scrolled || performance.now() - tt.t > (cancel ? 800 : 600) || Math.hypot(ex - tt.x0, ey - tt.y0) > 14) return no();
  if (active && active.id === e.pointerId && active.stroke && strokeLength(active.stroke) > 12) return no();   // doch geschrieben
  if (touches.size > 1) return no();
  if (active && active.id === e.pointerId) cancelActive();      // den Punkt vom Tippen nicht behalten
  if (editor) commitEditor();                                   // anderes Feld war noch offen
  const k = note.pages[tt.i].strokes.indexOf(tt.ref);
  if (k < 0) return false;
  openEditor(tt.i, k, tt.x, tt.y);
  return true;
}

function textDown(e, canvas) {
  const hadEditor = !!editor;
  if (editor) commitEditor();            // Tippen daneben schließt das offene Feld
  if (e.pointerType !== 'touch') {
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch {}
  }
  const i = Number(canvas.dataset.page);
  const rect = canvas.getBoundingClientRect(), U = pageWi(i);
  const x = ((e.clientX - rect.left) / rect.width) * U;
  const y = ((e.clientY - rect.top) / rect.width) * U;
  textAction = { id: e.pointerId, touch: e.pointerType === 'touch', page: i, rect, x0: x, y0: y, cx: e.clientX, cy: e.clientY, sx: e.clientX, sy: e.clientY,
    k: textAt(i, x, y), moved: false, noCreate: hadEditor, t0: performance.now(), st: pagesBox.scrollTop, sl: pagesBox.scrollLeft };
  textSkip = 0;
}

function textMove(e) {
  const a = textAction;
  if (!a.moved && Math.hypot(e.clientX - a.sx, e.clientY - a.sy) < (a.touch ? 14 : 8)) return;
  // Ziehen = scrollen (auf dem iPad macht das der Browser selbst) – auch auf einem Textfeld:
  // Verschoben wird ein Feld nur, wenn es ausgewählt (geöffnet) ist – am Rahmen, wie bei allen
  // anderen Werkzeugen (Lasso / Auswahl).
  a.moved = true;
  if (a.touch && !IS_IOS) {
    pagesBox.scrollLeft -= e.clientX - a.cx;
    pagesBox.scrollTop -= e.clientY - a.cy;
    a.cx = e.clientX;
    a.cy = e.clientY;
  }
}

function textUp(e) {
  const a = textAction;
  textAction = null;
  if (e.type === 'pointercancel') {
    // Safari auf dem iPad bricht kurze Tipper oft ab, statt sie normal zu beenden.
    // Nur wenn wirklich gescrollt wurde, ist es kein Antippen.
    const scrolled = Math.abs(pagesBox.scrollTop - a.st) > 3 || Math.abs(pagesBox.scrollLeft - a.sl) > 3;
    if (scrolled || a.moved || performance.now() - a.t0 > 800) { textSkip = performance.now(); return; }
  }
  if (a.moved) { textSkip = performance.now(); return; }      // gezogen/gescrollt: nichts öffnen
  if (a.noCreate && a.k < 0) { textSkip = performance.now(); return; }
  openEditor(a.page, a.k, a.x0, a.y0);
}
let textSkip = 0;    // Zeitpunkt, an dem ein Tipper bewusst kein Feld geöffnet hat

// Safari auf dem iPad schickt nach dem Absetzen noch Maus-Ereignisse und evtl. einen click.
// Die können dem gerade geöffneten Feld den Fokus nehmen – kurz danach holen wir ihn zurück.
// Im click selbst darf das iPad die Tastatur zeigen, deshalb dort noch einmal fokussieren.
const EDITOR_GRACE = 900;
function focusEditor() {
  if (!editor) return;
  const ed = editor.ed;
  if (document.activeElement === ed) return;
  edFocus();
  if (editor.range) return;
  const r = document.createRange();
  r.selectNodeContents(ed);
  r.collapse(false);
  const s = getSelection();
  s.removeAllRanges();
  s.addRange(r);
}
// Textfeld fokussieren, OHNE dass Safari die Seite dorthin scrollt (die Ansicht sprang sonst beim
// Antippen eines Felds nach oben), und die zuletzt gesetzte Schreibmarke zurückholen, falls sie beim
// Antippen der Format-Leiste verloren ging
function edFocus() {
  if (!editor) return;
  const ed = editor.ed;
  if (document.activeElement !== ed) { try { ed.focus({ preventScroll: true }); } catch { ed.focus(); } }
  const s = getSelection();
  if (editor.range && !(s.rangeCount && ed.contains(s.anchorNode))) { try { s.removeAllRanges(); s.addRange(editor.range); } catch {} }
}
// Safari zeichnet Absätze im Editor nach einer Änderung (Liste, Überschrift, Ausrichtung) teils erst neu,
// wenn man das Feld verlässt – eine Änderung am style-Attribut erzwingt die Neuberechnung sofort
const edRepaint = (b) => { if (b && b.style) b.style.setProperty('--rp', String((parseInt(b.style.getPropertyValue('--rp'), 10) || 0) + 1)); };
$('#pages').addEventListener('click', (e) => {
  if (editor) {
    if (performance.now() - editor.openedAt < EDITOR_GRACE) focusEditor();
    return;
  }
  // Letztes Sicherheitsnetz: Hat das iPad die Stift-/Finger-Ereignisse verschluckt,
  // kommt wenigstens der click an – dann das Feld hier öffnen.
  const canvas = e.target.closest && e.target.closest('.page-live');
  if (!canvas) return;
  const r = canvas.getBoundingClientRect(), i = Number(canvas.dataset.page), U = pageWi(i);
  const x = ((e.clientX - r.left) / r.width) * U, y = ((e.clientY - r.top) / r.width) * U;
  if (window.noteTool === 'text') {
    if (textAction || performance.now() - textSkip < 700) return;
    return openEditor(i, textAt(i, x, y), x, y);
  }
  // andere Werkzeuge: ein click genau auf ein Textfeld (z. B. Finger-Tipp, der sonst verloren ging)
  if (note.kind || (typeof shRO === 'function' && shRO()) || active || performance.now() - textTapSkip < 700) return;
  if (performance.now() - lastPenTime < 800) return;             // kam vom Stift – der wählt nichts aus
  if (fingerDraw && !TEXT_TAP_TOOLS.has(window.noteTool)) return;
  const k = textAt(i, x, y);
  if (k >= 0) openEditor(i, k, x, y);
}, true);

// Editor: formatierbares Feld (contenteditable) + Format-Leiste oben über den Seiten
const TEXT_STEPS = [14, 18, 24, 30, 36, 48, 60];
const TEXT_COLORS = PEN_COLORS.concat(['#ea580c', '#8e8e93']);
const ALIGNS = ['left', 'center', 'right'];
let textSpell = store.get('textSpell', true);
let textReplace = store.get('textReplace', true);   // Schnell-Ersetzen (-> → , ^2 ² …)
let rulerSnap = store.get('rulerSnap', true);
let barTouch = 0;

// Schnell-Ersetzen beim Tippen
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹', SUB = '₀₁₂₃₄₅₆₇₈₉';
const REPLACE = [
  ['<->', '↔'], ['←>', '↔'], ['->', '→'], ['<-', '←'], ['=>', '⇒'], ['<=', '≤'], ['>=', '≥'], ['!=', '≠'], ['+-', '±'],
  ['~=', '≈'], ['\\sqrt', '√'], ['\\pi', 'π'], ['\\alpha', 'α'], ['\\beta', 'β'], ['\\gamma', 'γ'], ['\\delta', 'δ'],
  ['\\Delta', 'Δ'], ['\\lambda', 'λ'], ['\\mu', 'μ'], ['\\omega', 'ω'], ['\\Omega', 'Ω'], ['\\phi', 'φ'], ['\\sigma', 'σ'],
  ['\\inf', '∞'], ['\\deg', '°'], ['\\cdot', '·'], ['\\times', '×'], ['\\div', '÷'], ['\\in', '∈'], ['\\sum', 'Σ']
];
for (let d = 0; d <= 9; d++) REPLACE.push(['^' + d, SUP[d]], ['_' + d, SUB[d]]);

const rgbHex = (rgb) => {
  const m = rgb.match(/\d+/g);
  return m ? '#' + m.slice(0, 3).map((v) => (+v).toString(16).padStart(2, '0')).join('') : rgb;
};

function parasToHtml(t) {
  return textParas(t).map((p) => {
    const inner = p.spans.map((sp) => {
      let h = escXml(sp.t);
      if (sp.b) h = `<b>${h}</b>`;
      if (sp.i) h = `<i>${h}</i>`;
      if (sp.u) h = `<u>${h}</u>`;
      if (sp.c && sp.c !== t.color) h = `<font color="${sp.c}">${h}</font>`;
      if (spanFs(sp)) h = `<span data-fs="${spanFs(sp)}" style="font-size:calc(var(--tk) * ${spanFs(sp)})">${h}</span>`;
      if (ozOf(sp)) h = `<span class="oz" data-oz="${escXml(sp.o)}">${h}</span>\u200b`;   // danach außerhalb weiterschreiben
      return h;
    }).join('');
    return `<div${p.list ? ` data-list="${p.list}"` : ''}${p.h ? ' data-h="1"' : ''}${p.align ? ` style="text-align:${p.align}"` : ''}>${inner || '<br>'}</div>`;
  }).join('');
}

// HTML des Editors → Absätze
function editorParas(root, t) {
  const paras = [];
  let cur = null;
  const isBlock = (n) => /^(DIV|P|LI|H[1-6]|UL|OL|BLOCKQUOTE)$/.test(n.nodeName);
  const newPara = (blk) => {
    cur = { spans: [] };
    if (blk && blk !== root) {
      if (blk.dataset.list) cur.list = blk.dataset.list;
      if (blk.dataset.h) cur.h = true;
      const al = blk.style.textAlign;
      if (al === 'center' || al === 'right') cur.align = al;
    }
    paras.push(cur);
  };
  const addText = (node, blk) => {
    const text = node.data.replace(/ /g, ' ').replace(/[​﻿]/g, '');
    if (!text) return;
    if (!cur) newPara(blk);
    const el = node.parentElement, cs = getComputedStyle(el);
    let u = false;
    for (let e = el; e && e !== root; e = e.parentElement) {
      if (e.nodeName === 'U' || /underline/.test(e.style.textDecoration + ' ' + e.style.textDecorationLine)) { u = true; break; }
    }
    const sp = { t: text };
    const fsEl = el.closest('[data-fs]');
    if (fsEl && root.contains(fsEl)) { const v = Number(fsEl.dataset.fs); if (v >= 1 && v <= 200) sp.s = v; }
    const ozEl = el.closest('.oz');
    if (ozEl && root.contains(ozEl) && OZ_OK.test(ozEl.dataset.oz || '')) sp.o = ozEl.dataset.oz;
    if (!cur.h && (parseInt(cs.fontWeight, 10) >= 600 || cs.fontWeight === 'bold')) sp.b = true;
    if (cs.fontStyle === 'italic' || cs.fontStyle === 'oblique') sp.i = true;
    if (u) sp.u = true;
    const c = rgbHex(cs.color);
    if (c !== t.color) sp.c = c;
    const last = cur.spans[cur.spans.length - 1];
    if (last && !!last.b === !!sp.b && !!last.i === !!sp.i && !!last.u === !!sp.u && last.c === sp.c && last.o === sp.o && last.s === sp.s && !sp.o) last.t += text;
    else cur.spans.push(sp);
  };
  const walk = (node, blk) => {
    for (const ch of node.childNodes) {
      if (ch.nodeType === 3) addText(ch, blk);
      else if (ch.nodeName === 'BR') { if (!cur) newPara(blk); cur = null; }
      else if (ch.nodeType === 1 && isBlock(ch)) {
        cur = null;
        const before = paras.length;
        walk(ch, ch);
        if (paras.length === before) newPara(ch);
        cur = null;
      } else if (ch.nodeType === 1) walk(ch, blk);
    }
  };
  walk(root, root);
  // leere Absätze am Ende weglassen
  while (paras.length && !paras[paras.length - 1].spans.length && !paras[paras.length - 1].list) paras.pop();
  return paras;
}

const parasText = (paras) => paras.map((p) => p.spans.map((s) => s.t).join('')).join('\n');

function openEditor(i, k, x, y) {
  const page = note.pages[i];
  const before = page.strokes.slice();
  let t;
  if (k >= 0) {
    t = page.strokes[k];
    page.strokes = page.strokes.filter((_, j) => j !== k);   // während der Bearbeitung ausblenden
    drawPage(i);
  } else {
    const fs = textFs(size);
    const PW = pageWi(i);
    let w = Math.min(600, PW - x - 30);
    if (w < 150) { x = PW - 180; w = 150; }
    t = { tool: 'text', x, y: Math.max(0, y - fs * 0.8), w, size: fs, color: PEN_COLORS[colorSel.pen], text: '' };
    if (store.get('textChem', false)) t.chem = true;          // Chemie-Modus wie beim letzten Feld
    // Liniertes, kariertes oder Punkte-Papier: Text sitzt genau auf den Linien – auf der ersten unter dem Finger
    if (note.paper !== 'blank' && store.get('textLines', true) && !page.bg && !tplList(page.tpl)) {
      const pr = paperRule(note.paper);
      t.ln = [pr.s, pr.o];
      const R = textLines(t), line = R.o + Math.ceil((y - R.o - R.s * 0.25) / R.s) * R.s;
      t.y = line - R.n.base;
    }
  }
  t = { ...t };                       // Arbeitskopie (Größe, Breite, Hintergrund ändern sich live)
  const wrap = pageEls[i].wrap;
  const ed = document.createElement('div');
  ed.className = 'text-editor';
  ed.contentEditable = 'true';
  ed.spellcheck = textSpell;
  ed.lang = 'de';
  ed.setAttribute('autocapitalize', 'sentences');
  ed.innerHTML = t.text || t.paras ? parasToHtml(t) : '<div><br></div>';
  const handle = document.createElement('i');
  handle.className = 'te-handle';
  handle.title = 'Breite ändern';
  // Rahmen ums Feld: am Rand anfassen und ziehen = Feld verschieben
  const frame = document.createElement('div');
  frame.className = 'te-frame';
  frame.innerHTML = '<i data-e="t"></i><i data-e="r"></i><i data-e="b"></i><i data-e="l"></i><b class="te-grip" title="Verschieben"></b>';
  wrap.append(ed, frame, handle);
  editor = { ed, handle, frame, bar: null, page: i, t, before, existing: k >= 0, k, src: k >= 0 ? before[k] : null, openedAt: performance.now(), orig: editorSig(t.paras || t.text, t) };
  frame.addEventListener('pointerdown', moveDown);
  frame.addEventListener('mousedown', (ev) => ev.preventDefault());
  styleEditor();
  try { document.execCommand('defaultParagraphSeparator', false, 'div'); document.execCommand('styleWithCSS', false, false); } catch {}
  ed.addEventListener('blur', () => setTimeout(() => {
    if (!editor || editor.ed !== ed || document.activeElement === ed) return;
    const to = document.activeElement;
    if (to && to.closest && to.closest('.size-pop')) return;          // Größe wird gerade eingetippt
    const nowhere = !to || to === document.body;
    if (nowhere && performance.now() - editor.openedAt < EDITOR_GRACE) return focusEditor();   // iPad: Fokus kurz nach dem Öffnen verloren
    if (nowhere && performance.now() - barTouch < 800) return edFocus();   // Knopf in der Format-Leiste
    commitEditor();
  }, 0));
  ed.addEventListener('keydown', editorKey);
  ed.addEventListener('input', editorInput);
  ed.addEventListener('paste', (ev) => {
    const text = ev.clipboardData && ev.clipboardData.getData('text/plain');
    if (ev.clipboardData && [...ev.clipboardData.files].some((f) => f.type.startsWith('image/'))) return;
    if (text) { ev.preventDefault(); document.execCommand('insertText', false, text); }
  });
  handle.addEventListener('pointerdown', widthDown);
  editor.bar = buildTextBar();
  try { ed.focus({ preventScroll: true }); } catch { ed.focus(); }
  // Schreibmarke dort, wo getippt wurde (bisher immer ans Ende – bei langen Feldern sprang die Ansicht dorthin)
  let r = null;
  if (k >= 0 && x != null && y != null) {
    try {
      const sv = pageEls[i].svg.getBoundingClientRect(), U = pageWi(i);
      const px = sv.left + (x / U) * sv.width, py = sv.top + (y / U) * sv.width;
      if (document.caretRangeFromPoint) r = document.caretRangeFromPoint(px, py);
      else if (document.caretPositionFromPoint) { const cp = document.caretPositionFromPoint(px, py); if (cp) { r = document.createRange(); r.setStart(cp.offsetNode, cp.offset); r.collapse(true); } }
    } catch { r = null; }
    if (r && !ed.contains(r.startContainer)) r = null;
  }
  if (!r) { r = document.createRange(); r.selectNodeContents(ed); r.collapse(false); }
  const s = getSelection();
  s.removeAllRanges();
  s.addRange(r);
  editor.range = r.cloneRange();
}

function styleEditor() {
  const { ed, handle, t } = editor;
  const PW = pageWi(editor.page), px = pageEls[editor.page].wrap.clientWidth / PW;
  const R = textLines(t), top = R ? textTopOn(t, R) : t.y;
  ed.classList.toggle('ln', !!R);
  if (R) { ed.style.setProperty('--ln-h', R.h.lh * px + 'px'); ed.style.setProperty('--ln-hs', R.hShift * px + 'px'); }
  ed.style.setProperty('--tk', px + 'px');         // eigene Größen einzelner Abschnitte: calc(var(--tk) * Größe)
  Object.assign(ed.style, {
    left: (t.x / PW) * 100 + '%',
    top: (top / pageHi(editor.page)) * 100 + '%',
    width: (t.w / PW) * 100 + '%',
    fontSize: t.size * px + 'px',
    lineHeight: R ? R.n.lh * px + 'px' : textLh(t),
    color: t.color,
    fontFamily: TEXT_FONT,
    background: t.bg || 'rgba(255, 255, 255, .85)',
    boxShadow: t.border ? `0 0 0 ${TEXT_PAD * px}px ${t.bg || '#fff'}, 0 0 0 ${(TEXT_PAD + 1.5) * px}px ${t.color}` : t.bg ? `0 0 0 ${TEXT_PAD * px}px ${t.bg}` : 'none'
  });
  Object.assign(handle.style, { left: ((t.x + t.w) / PW) * 100 + '%', top: (top / pageHi(editor.page)) * 100 + '%' });
  textUiSoon();
}

// Rahmen und Format-Leiste an das Feld anpassen (nach Tippen, Scrollen, Zoomen, Tastatur …)
let textUiRaf = 0;
function textUiSoon() {
  if (textUiRaf) return;
  textUiRaf = requestAnimationFrame(() => { textUiRaf = 0; placeTextUi(); });
}
function placeTextUi() {
  if (!editor) return;
  const { ed, frame } = editor;
  if (frame) {
    const m = 18;   // so breit ist der Rand zum Anfassen (außerhalb der gestrichelten Linie)
    Object.assign(frame.style, { left: ed.offsetLeft - m + 'px', top: ed.offsetTop - m + 'px', width: ed.offsetWidth + 2 * m + 'px', height: ed.offsetHeight + 2 * m + 'px' });
  }
  placeTextBar();
}
// Format-Leiste: nie über dem Textfeld und immer ganz auf dem Bildschirm (auch mit Tastatur)
function placeTextBar() {
  const bar = editor && editor.bar;
  if (!bar) return;
  const er = editor.ed.getBoundingClientRect();
  const box = { l: er.left - 20, t: er.top - 20, r: er.right + 20, b: er.bottom + 20 };   // samt Rand und Griff
  const pr = pagesBox.getBoundingClientRect(), vv = window.visualViewport;
  const top = Math.max(pr.top, vv ? vv.offsetTop : 0) + 6;
  const bottom = Math.min(pr.bottom, vv ? vv.offsetTop + vv.height : innerHeight) - 6;
  const left = Math.max(pr.left, vv ? vv.offsetLeft : 0) + 6;
  const right = Math.min(pr.right, vv ? vv.offsetLeft + vv.width : innerWidth) - 6;
  bar.style.maxWidth = Math.max(200, right - left) + 'px';
  const w = bar.offsetWidth, h = bar.offsetHeight, gap = 6;
  let x = clamp((box.l + box.r) / 2 - w / 2, left, Math.max(left, right - w)), y;
  if (box.t - h - gap >= top) y = box.t - h - gap;                       // über dem Feld
  else if (box.b + gap + h <= bottom) y = box.b + gap;                   // darunter
  else {
    // passt weder darüber noch darunter: an den Bildschirmrand, der weiter von der Schreibmarke weg ist.
    // Die Seite wird dafür nie verschoben – sonst sprang die Ansicht beim Antippen eines Felds.
    let cy = (Math.max(box.t, top) + Math.min(box.b, bottom)) / 2;
    const s = getSelection();
    if (s.rangeCount && ed_contains(s.anchorNode)) { const cr = s.getRangeAt(0).getBoundingClientRect(); if (cr.height) cy = cr.top + cr.height / 2; }
    y = cy - top > bottom - cy ? top : bottom - h;
  }
  bar.style.left = Math.round(x) + 'px';
  bar.style.top = Math.round(clamp(y, top, Math.max(top, bottom - h))) + 'px';
}
const ed_contains = (n) => !!(editor && n && editor.ed.contains(n));

// Feld verschieben: am Rand anfassen
function moveDown(e) {
  if (!editor) return;
  e.preventDefault();
  e.stopPropagation();
  barTouch = performance.now();
  const f = editor.frame;
  try { f.setPointerCapture(e.pointerId); } catch {}
  const rect = pageEls[editor.page].svg.getBoundingClientRect();
  const PW = pageWi(editor.page), k = PW / rect.width, x0 = e.clientX, y0 = e.clientY, tx = editor.t.x, ty = editor.t.y;
  f.classList.add('moving');
  const move = (ev) => {
    if (!editor) return;
    barTouch = performance.now();
    editor.t.x = clamp(tx + (ev.clientX - x0) * k, 0, PW - editor.t.w);
    editor.t.y = clamp(ty + (ev.clientY - y0) * k, 0, pageHi(editor.page) - 20);
    styleEditor();
  };
  const up = () => {
    f.removeEventListener('pointermove', move);
    f.removeEventListener('pointerup', up);
    f.removeEventListener('pointercancel', up);
    f.classList.remove('moving');
    barTouch = performance.now();
    if (editor) edFocus();
  };
  f.addEventListener('pointermove', move);
  f.addEventListener('pointerup', up);
  f.addEventListener('pointercancel', up);
}

// Block (Absatz) um einen Knoten
function blockOf(node) {
  const ed = editor.ed;
  while (node && node.parentNode !== ed) node = node.parentNode;
  if (!node) return null;
  if (node.nodeType === 1 && node.nodeName === 'DIV') return node;
  // lose Zeile direkt im Editor: in einen Absatz packen (Cursor bleibt erhalten)
  const s = getSelection(), an = s.anchorNode, ao = s.anchorOffset;
  const div = document.createElement('div');
  let start = node;
  while (start.previousSibling && !(start.previousSibling.nodeName === 'DIV' || start.previousSibling.nodeName === 'BR')) start = start.previousSibling;
  ed.insertBefore(div, start);
  while (div.nextSibling && div.nextSibling.nodeName !== 'DIV') {
    const n = div.nextSibling;
    div.append(n);
    if (n.nodeName === 'BR') break;
  }
  if (an) s.collapse(an, ao);
  return div;
}

// Umschalt+Tab: Tab direkt vor dem Cursor weg – sonst den am Zeilenanfang (bzw. bis zu 4 Leerzeichen, alter Einzug).
// Über Selection.modify, damit es auch in der ersten Zeile (ohne eigenen Absatz-Block) und bei Safaris Tab-Spans geht.
function edUntab() {
  const sel = getSelection();
  if (!sel.rangeCount || !editor || !editor.ed.contains(sel.anchorNode) || !sel.modify) return;
  if (!sel.isCollapsed) sel.collapseToStart();
  const mark = sel.getRangeAt(0).cloneRange();
  const back = () => { sel.removeAllRanges(); sel.addRange(mark.cloneRange()); };
  sel.modify('extend', 'backward', 'character');
  if (sel.toString() === '\t') { document.execCommand('delete'); return; }
  back();
  // wie weit steht der Cursor vom Zeilenanfang?
  sel.modify('extend', 'backward', 'lineboundary');
  const k = sel.toString().length;
  sel.collapseToStart();
  sel.modify('extend', 'forward', 'character');
  let m = 0;
  if (sel.toString() === '\t') m = 1;
  else {
    while (m < 4 && /^[ \u00a0]+$/.test(sel.toString()) && sel.toString().length === m + 1) { m++; if (m < 4) sel.modify('extend', 'forward', 'character'); }
    if (m && !/^[ \u00a0]+$/.test(sel.toString())) sel.modify('extend', 'backward', 'character');
  }
  if (!m) { back(); return; }
  document.execCommand('delete');
  // Cursor an dieselbe Stelle im Text (m Zeichen weiter vorn)
  sel.collapseToStart();
  for (let i = 0; i < Math.max(0, k - m); i++) sel.modify('move', 'forward', 'character');
}
function selectedBlocks() {
  const s = getSelection();
  if (!s.rangeCount || !editor.ed.contains(s.anchorNode)) return [];
  const r = s.getRangeAt(0);
  const first = blockOf(r.startContainer === editor.ed ? editor.ed.childNodes[r.startOffset] || editor.ed.lastChild : r.startContainer);
  const out = [];
  for (const b of editor.ed.children) if (b === first || r.intersectsNode(b)) out.push(b);
  return out.length ? out : first ? [first] : [];
}

function editorKey(ev) {
  if (ev.key === 'Escape') return cancelEditor();
  // Tab schreibt einen echten Tabulator (feste Tab-Stopps), statt das Textfeld zu verlassen; Umschalt+Tab nimmt ihn weg
  if (ev.key === 'Tab' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
    ev.preventDefault();
    if (!ev.shiftKey) document.execCommand('insertText', false, '\t');
    else edUntab();
    return;
  }
  if (ev.key === 'Enter' && !ev.shiftKey) {
    const [b] = selectedBlocks();
    if (b && b.dataset.list && !b.textContent.trim()) {   // leerer Listenpunkt + Enter = Liste beenden
      ev.preventDefault();
      delete b.dataset.list;
      edRepaint(b);
      return;
    }
  }
  if ((ev.ctrlKey || ev.metaKey) && !ev.altKey) {
    const k = ev.key.toLowerCase();
    if (k === 'b' || k === 'i' || k === 'u') {
      ev.preventDefault();
      document.execCommand(k === 'b' ? 'bold' : k === 'i' ? 'italic' : 'underline');
      updateTextBar();
    }
  }
}

function editorInput(ev) {
  if (typeof chemInput === 'function') chemInput(ev);   // Chemie-Modus: fertiges Wort → Formel
  const s = getSelection();
  if (ev.inputType === 'insertParagraph') {
    const [b] = selectedBlocks();
    if (b) {
      delete b.dataset.h;                       // nach einer Überschrift geht es normal weiter
      const prev = b.previousElementSibling;
      if (prev && prev.dataset.list && !b.dataset.list) b.dataset.list = prev.dataset.list;
    }
  }
  if (ev.inputType !== 'insertText' || !s.isCollapsed) return updateTextBar();
  const node = s.anchorNode, off = s.anchorOffset;
  if (!node || node.nodeType !== 3) return updateTextBar();
  const before = node.data.slice(0, off);
  // Listen: "- " oder "1. " am Absatzanfang
  const [b] = selectedBlocks();
  if (b && !b.dataset.list && b.textContent.startsWith(before)) {
    const m = before.match(/^(?:([-*•])|(\d+)[.)]) $/);
    if (m && b.textContent.startsWith(m[0])) {
      node.data = node.data.slice(m[0].length);
      b.dataset.list = m[1] ? 'bullet' : 'number';
      s.collapse(node, 0);
      return updateTextBar();
    }
  }
  for (const [from, to] of textReplace ? REPLACE : []) {
    if (before.endsWith(from)) {
      node.data = before.slice(0, -from.length) + to + node.data.slice(off);
      s.collapse(node, off - from.length + to.length);
      break;
    }
  }
  updateTextBar();
}

// Breite des Textfelds mit dem Griff rechts ändern
function widthDown(e) {
  e.preventDefault();
  e.stopPropagation();
  const h = editor.handle;
  try { h.setPointerCapture(e.pointerId); } catch {}
  const rect = pageEls[editor.page].svg.getBoundingClientRect();
  const move = (ev) => {
    const PW = pageWi(editor.page), x = ((ev.clientX - rect.left) / rect.width) * PW;
    editor.t.w = clamp(x - editor.t.x, 60, PW - editor.t.x);
    styleEditor();
  };
  const up = () => {
    h.removeEventListener('pointermove', move);
    h.removeEventListener('pointerup', up);
    h.removeEventListener('pointercancel', up);
    editor && edFocus();
  };
  h.addEventListener('pointermove', move);
  h.addEventListener('pointerup', up);
  h.addEventListener('pointercancel', up);
}

// Format-Leiste: fest oben über den Seiten, damit sie nie von der Seite abgeschnitten wird
function buildTextBar() {
  const bar = document.createElement('div');
  bar.className = 'text-bar';
  const btn = (act, html, label) => `<button type="button" data-act="${act}" aria-label="${label}" title="${label}">${html}</button>`;
  bar.innerHTML =
    btn('bold', '<b>B</b>', 'Fett (Strg+B)') + btn('italic', '<i>I</i>', 'Kursiv (Strg+I)') + btn('underline', '<u>U</u>', 'Unterstrichen (Strg+U)') +
    '<span class="tb-sep"></span>' +
    TEXT_COLORS.map((c) => `<button type="button" class="tb-color" data-color="${c}" style="--c:${c}" aria-label="Farbe"></button>`).join('') +
    '<span class="tb-sep"></span>' +
    btn('smaller', 'A−', 'Kleiner') + '<button type="button" class="tb-size" data-act="size" aria-label="Schriftgröße eingeben" title="Schriftgröße eingeben (1–200)"></button>' + btn('bigger', 'A+', 'Größer') +
    '<span class="tb-sep"></span>' +
    btn('h', 'Ü', 'Überschrift') + btn('bullet', '•≡', 'Aufzählung') + btn('number', '1.≡', 'Nummerierung') + btn('align', '', 'Ausrichtung') +
    btn('lines', '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 7h10M10 12h10M10 17h10M5 5v14M3 7l2-2 2 2M3 17l2 2 2-2"/></svg>', 'Zeilen: auf den Linien, Abstand') +
    '<span class="tb-sep"></span>' +
    btn('chem', '⚗', 'Chemie-Modus (Formeln wie Fe2O3 → Fe₂O₃)') + btn('oz', 'OZ', 'Oxidationszahl über das Atom') +
    '<span class="tb-sep"></span>' +
    btn('bg', '<span class="tb-bg"></span>', 'Hintergrund') + btn('border', '▢', 'Rahmen') + btn('spell', 'ABC', 'Rechtschreibprüfung') +
    '<span class="tb-sep"></span>' +
    btn('delete', '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15M10 11v6M14 11v6M6.5 7l1 12.5h9l1-12.5M9.5 7V4.5h5V7"/></svg>', 'Textfeld löschen');
  document.body.append(bar);
  // Knöpfe dürfen den Fokus nicht aus dem Textfeld nehmen
  bar.addEventListener('pointerdown', (e) => { barTouch = performance.now(); e.preventDefault(); });
  bar.addEventListener('mousedown', (e) => e.preventDefault());
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !editor) return;
    if (b.dataset.act === 'oz') return ozPopover(b);
    if (b.dataset.act === 'lines') return linesPopover(b);
    if (b.dataset.act === 'size') return sizePopover(b);
    textBarAction(b.dataset.act, b.dataset.color);
  });
  editor.bar = bar;
  updateTextBar();
  placeTextBar();
  return bar;
}

// ---- Größe einzelner Abschnitte: markierter Text bekommt <span data-fs="Größe"> ----
// markierter Text im Textfeld (oder null)
function edSelRange() {
  const s = getSelection();
  if (!editor || !s.rangeCount || s.isCollapsed || !editor.ed.contains(s.anchorNode) || !editor.ed.contains(s.focusNode)) return null;
  const r = s.getRangeAt(0);
  return r.toString().length ? r.cloneRange() : null;
}
// Größe am Anfang der Markierung (eigene Größe des Abschnitts, sonst die des Textfelds)
function edSizeAt(r) {
  let n = r.startContainer;
  if (n.nodeType !== 3) n = n.childNodes[r.startOffset] || n;
  const el = n.nodeType === 3 ? n.parentElement : n;
  const f = el && el.closest && el.closest('[data-fs]');
  const v = f && editor.ed.contains(f) ? Number(f.dataset.fs) : 0;
  return v >= 1 ? v : editor.t.size;
}
function edSelect(r) {
  if (!r) return;
  const s = getSelection();
  try { s.removeAllRanges(); s.addRange(r); editor.range = r.cloneRange(); } catch {}
}
// den Text im Bereich (auch über mehrere Absätze) in eine eigene Größe setzen – ohne Fokus, reine DOM-Arbeit
function edWrapSize(range, v) {
  const sc = range.startContainer, so = range.startOffset, ec = range.endContainer, eo = range.endOffset;
  const nodes = [];
  const w = document.createTreeWalker(editor.ed, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) if (n.data.length && range.intersectsNode(n)) nodes.push(n);
  let first = null, last = null;
  for (let n of nodes) {
    const s0 = n === sc ? so : 0, e0 = n === ec ? eo : n.data.length;
    if (s0 >= e0) continue;
    if (e0 < n.data.length) n.splitText(e0);
    if (s0 > 0) n = n.splitText(s0);
    const host = n.parentElement && n.parentElement.closest('[data-fs]');
    let sp;
    if (host && editor.ed.contains(host) && host.textContent === n.data) sp = host;     // schon ein eigener Abschnitt genau dafür
    else { sp = document.createElement('span'); n.replaceWith(sp); sp.append(n); }
    sp.dataset.fs = v;
    sp.style.fontSize = `calc(var(--tk) * ${v})`;
    first = first || n;
    last = n;
  }
  if (!first) return null;
  const r = document.createRange();
  r.setStart(first, 0);
  r.setEnd(last, last.data.length);
  textUiSoon();
  return r;
}

// Schriftgröße frei eintippen (Zahl zwischen A− und A+ antippen): 1–200, auch Zwischenwerte (z. B. 21 oder 16,5)
const TEXT_SIZE_MIN = 1, TEXT_SIZE_MAX = 200;
function sizePopover(btn) {
  document.querySelectorAll('.oz-pop').forEach((x) => x.remove());
  if (!editor) return;
  const pop = document.createElement('div');
  pop.className = 'oz-pop size-pop';
  const selR = edSelRange();
  pop.innerHTML = `<div class="oz-pop-h">Schriftgröße · ${selR ? 'markierter Text' : 'ganzes Textfeld'}</div>` +
    '<div class="ln-step"><button type="button" data-d="-1" aria-label="1 kleiner">−</button>' +
    `<input type="text" inputmode="decimal" enterkeyhint="done" autocomplete="off" aria-label="Schriftgröße (${TEXT_SIZE_MIN}–${TEXT_SIZE_MAX})">` +
    '<button type="button" data-d="1" aria-label="1 größer">+</button><button type="button" class="btn small primary" data-ok>OK</button></div>' +
    `<p class="ln-note">Beliebig von ${TEXT_SIZE_MIN} bis ${TEXT_SIZE_MAX} – A− und A+ springen in festen Stufen. ${selR ? 'Nichts markiert: gilt fürs ganze Textfeld.' : 'Text markieren: gilt nur dafür.'}</p>`;
  const inp = pop.querySelector('input');
  inp.value = fmtDe(selR ? edSizeAt(selR) : editor.t.size, 1);
  // Cursor im Text merken – das Eingabefeld nimmt den Fokus, danach soll es genau dort weitergehen
  const sel0 = getSelection();
  let keepRange = selR || (sel0.rangeCount && editor.ed.contains(sel0.anchorNode) ? sel0.getRangeAt(0).cloneRange() : editor.range && editor.range.cloneRange());
  document.body.append(pop);
  const r = btn.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left + r.width / 2 - pop.offsetWidth / 2)) + 'px';
  pop.style.top = (r.bottom + 6) + 'px';
  const read = () => { const v = parseFloat(String(inp.value).replace(',', '.')); return Number.isFinite(v) ? Math.round(clamp(v, TEXT_SIZE_MIN, TEXT_SIZE_MAX) * 2) / 2 : null; };
  const apply = (v, show) => {
    if (v == null || !editor) return;
    if (selR) { const nr = edWrapSize(keepRange, v); if (nr) keepRange = nr; }     // nur der markierte Text
    else if (Math.abs(editor.t.size - v) > 0.001) { editor.t.size = v; styleEditor(); }
    updateTextBar();
    const tb = editor.bar && editor.bar.querySelector('.tb-size');
    if (tb) tb.textContent = fmtDe(v, 1);
    if (show) inp.value = fmtDe(v, 1);          // beim Tippen nicht dazwischenfunken (z. B. „16,“ → „16,5“)
  };
  let closed = false;
  const close = (keep) => {
    if (closed) return;
    closed = true;
    if (keep) apply(read());
    pop.remove();
    document.removeEventListener('pointerdown', outside, true);
    if (!editor) return;
    edFocus();
    if (keepRange) { const s = getSelection(); try { s.removeAllRanges(); s.addRange(keepRange); editor.range = keepRange; } catch {} }
  };
  const outside = (e) => { if (!pop.contains(e.target)) close(true); };
  pop.addEventListener('pointerdown', (e) => { barTouch = performance.now(); if (e.target !== inp) e.preventDefault(); });
  pop.addEventListener('mousedown', (e) => { if (e.target !== inp) e.preventDefault(); });
  pop.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.ok !== undefined) return close(true);
    const v = read();
    apply(clamp(Math.round((v == null ? (selR ? edSizeAt(keepRange) : editor.t.size) : v) + Number(b.dataset.d)), TEXT_SIZE_MIN, TEXT_SIZE_MAX), true);
  });
  inp.addEventListener('input', () => apply(read()));
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); close(true); }
    else if (e.key === 'Escape') { e.preventDefault(); close(false); }
  });
  setTimeout(() => { document.addEventListener('pointerdown', outside, true); inp.focus(); inp.select(); }, 0);
}

// Zeilen-Menü: Text auf den Linien des Papiers (jede, jede 2. oder 3. Linie) oder freier Zeilenabstand
const LH_PRESETS = [1, 1.15, 1.3, 1.5, 2];
const fmtDe = (v, d = 2) => String(Math.round(v * 10 ** d) / 10 ** d).replace('.', ',');
function linesPopover(btn) {
  document.querySelectorAll('.oz-pop').forEach((x) => x.remove());
  if (!editor) return;
  const pop = document.createElement('div');
  pop.className = 'oz-pop ln-pop';
  const render = () => {
    const t = editor.t, r = textRule(t), lh = textLh(t);
    const autoK = r ? Math.max(1, Math.ceil((t.size * 1.12) / r.s - 0.001)) : 1;
    pop.innerHTML = '<div class="oz-pop-h">Zeilen</div>' +
      `<button type="button" class="ln-on${r ? ' on' : ''}" data-ln="toggle"><span class="ln-check">${r ? '✓' : ''}</span>Genau auf den Linien</button>` +
      (r
        ? '<div class="oz-pop-h ln-sub">Jede …</div><div class="ln-chips">' + [1, 2, 3].map((k) => `<button type="button" data-k="${k}"${Math.max(r.k || 1, autoK) === k ? ' class="on"' : ''}${k < autoK ? ' disabled' : ''}>${k === 1 ? 'Linie' : k + '. Linie'}</button>`).join('') + '</div>' +
          `<p class="ln-note">Abstand der Linien: ${fmtDe(r.s / MM, 1)} mm – ändern im Notiz-Menü (…) unter „Papier“.</p>`
        : '<div class="oz-pop-h ln-sub">Zeilenabstand</div><div class="ln-chips">' + LH_PRESETS.map((v) => `<button type="button" data-lh="${v}"${Math.abs(lh - v) < 0.001 ? ' class="on"' : ''}>${fmtDe(v)}</button>`).join('') + '</div>' +
          `<div class="ln-step"><button type="button" data-step="-1" aria-label="Enger">−</button><b>${fmtDe(lh)}</b><button type="button" data-step="1" aria-label="Weiter">+</button><span class="muted">eigener Wert</span></div>`);
  };
  render();
  document.body.append(pop);
  const r = btn.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left + r.width / 2 - pop.offsetWidth / 2)) + 'px';
  pop.style.top = (r.bottom + 6) + 'px';
  pop.addEventListener('pointerdown', (e) => { barTouch = performance.now(); e.preventDefault(); });
  pop.addEventListener('mousedown', (e) => e.preventDefault());
  pop.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled || !editor) return;
    const t = editor.t;
    if (b.dataset.ln) {
      if (textRule(t)) delete t.ln;
      else { const pr = paperRule(note.paper); t.ln = [pr.s, pr.o]; }
      store.set('textLines', !!t.ln);
    } else if (b.dataset.k) {
      const r0 = textRule(t);
      if (r0) t.ln = Number(b.dataset.k) > 1 ? [r0.s, r0.o, Number(b.dataset.k)] : [r0.s, r0.o];
    } else if (b.dataset.lh) {
      if (Math.abs(Number(b.dataset.lh) - TEXT_LH) < 0.001) delete t.lh; else t.lh = Number(b.dataset.lh);
    } else if (b.dataset.step) {
      const v = Math.round((textLh(t) + Number(b.dataset.step) * 0.05) * 100) / 100;
      t.lh = Math.max(0.8, Math.min(3, v));
      if (Math.abs(t.lh - TEXT_LH) < 0.001) delete t.lh;
    }
    styleEditor();
    updateTextBar();
    render();
    edFocus();
  });
  setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', off, true); } }, true), 0);
}

// Papier oder Linienabstand geändert: Textfelder auf den Linien ziehen mit
function textRuleChanged() {
  const pr = paperRule(note.paper);
  const fix = (t) => { const r = textRule(t); return r && (r.s !== pr.s || r.o !== pr.o) ? { ...t, ln: r.k ? [pr.s, pr.o, r.k] : [pr.s, pr.o] } : t; };
  note.pages.forEach((p) => { if (p.strokes.some((x) => x.tool === 'text' && textRule(x))) p.strokes = p.strokes.map((x) => (x.tool === 'text' ? fix(x) : x)); });
  if (editor && textRule(editor.t)) { editor.t = fix(editor.t); styleEditor(); }
}

function textBarAction(act, color) {
  if (act === 'delete') return deleteEditor();
  edFocus();
  const t = editor.t;
  if (color) document.execCommand('foreColor', false, color);
  else if (act === 'bold' || act === 'italic' || act === 'underline') document.execCommand(act);
  else if (act === 'smaller' || act === 'bigger') {
    const up = act === 'bigger', sr = edSelRange();
    const cur = sr ? edSizeAt(sr) : t.size;
    const next = up ? TEXT_STEPS.find((v) => v > cur + 0.01) : [...TEXT_STEPS].reverse().find((v) => v < cur - 0.01);
    if (next != null && sr) edSelect(edWrapSize(sr, next));    // nur der markierte Text
    else if (next != null) t.size = next;                      // nichts markiert: das ganze Textfeld
    styleEditor();
  } else if (act === 'h' || act === 'bullet' || act === 'number') {
    const blocks = selectedBlocks();
    if (act === 'h') {
      const on = !blocks.every((b) => b.dataset.h);
      blocks.forEach((b) => (on ? (b.dataset.h = '1') : delete b.dataset.h));
    } else {
      const on = !blocks.every((b) => b.dataset.list === act);
      blocks.forEach((b) => (on ? (b.dataset.list = act) : delete b.dataset.list));
    }
    blocks.forEach(edRepaint);
  } else if (act === 'align') {
    const blocks = selectedBlocks();
    const cur = (blocks[0] && blocks[0].style.textAlign) || 'left';
    const next = ALIGNS[(ALIGNS.indexOf(cur) + 1) % 3];
    blocks.forEach((b) => { b.style.textAlign = next === 'left' ? '' : next; edRepaint(b); });
  } else if (act === 'bg') {
    t.bg = TEXT_BGS[(TEXT_BGS.indexOf(t.bg || null) + 1) % TEXT_BGS.length] || undefined;
    styleEditor();
  } else if (act === 'border') {
    t.border = !t.border || undefined;
    styleEditor();
  } else if (act === 'chem') {
    t.chem = !t.chem || undefined;
    store.set('textChem', !!t.chem);
    if (t.chem) { chemFixNodes(editor.ed); toast('Chemie-Modus: Fe2O3 → Fe₂O₃, H3O+ → H₃O⁺, SO4^2- → SO₄²⁻ · OZ setzt Oxidationszahlen'); }
  } else if (act === 'spell') {
    textSpell = !textSpell;
    store.set('textSpell', textSpell);
    editor.ed.spellcheck = textSpell;
    // Browser zeigen die Änderung erst nach erneutem Fokussieren
    editor.ed.blur();
    try { editor.ed.focus({ preventScroll: true }); } catch { editor.ed.focus(); }
  }
  edFocus();
  updateTextBar();
}

function updateTextBar() {
  if (!editor || !editor.bar) return;
  const bar = editor.bar, t = editor.t;
  const q = (c) => { try { return document.queryCommandState(c); } catch { return false; } };
  bar.querySelector('[data-act="bold"]').classList.toggle('on', q('bold'));
  bar.querySelector('[data-act="italic"]').classList.toggle('on', q('italic'));
  bar.querySelector('[data-act="underline"]').classList.toggle('on', q('underline'));
  const blocks = selectedBlocks();
  const b0 = blocks[0];
  bar.querySelector('[data-act="h"]').classList.toggle('on', !!b0 && !!b0.dataset.h);
  bar.querySelector('[data-act="bullet"]').classList.toggle('on', !!b0 && b0.dataset.list === 'bullet');
  bar.querySelector('[data-act="number"]').classList.toggle('on', !!b0 && b0.dataset.list === 'number');
  const al = (b0 && b0.style.textAlign) || 'left';
  bar.querySelector('[data-act="align"]').innerHTML = { left: '⇤', center: '↔', right: '⇥' }[al] || '⇤';
  const sr = edSelRange();
  bar.querySelector('.tb-size').textContent = fmtDe(sr ? edSizeAt(sr) : t.size, 1);
  bar.querySelector('.tb-size').classList.toggle('sel', !!sr);
  bar.querySelector('.tb-bg').style.background = t.bg || 'transparent';
  bar.querySelector('[data-act="border"]').classList.toggle('on', !!t.border);
  bar.querySelector('[data-act="spell"]').classList.toggle('on', textSpell);
  bar.querySelector('[data-act="chem"]').classList.toggle('on', !!t.chem);
  bar.querySelector('[data-act="oz"]').hidden = !t.chem;
  bar.querySelector('[data-act="lines"]').classList.toggle('on', !!textRule(t));
  let col = t.color;
  try { col = rgbHex(document.queryCommandValue('foreColor')) || t.color; } catch {}
  bar.querySelectorAll('.tb-color').forEach((x) => x.classList.toggle('on', x.dataset.color === col));
}
document.addEventListener('selectionchange', () => {
  if (!editor) return;
  const s = getSelection();
  if (s.rangeCount && editor.ed.contains(s.anchorNode)) editor.range = s.getRangeAt(0).cloneRange();   // Schreibmarke merken
  updateTextBar();
  textUiSoon();
});
window.addEventListener('resize', () => { if (editor) textUiSoon(); });
// Seitenbereich ändert die Größe (Zoom, Drehen, Seitenleiste): Schrift, Zeilenhöhe und Rahmen des offenen
// Textfelds neu berechnen – sonst blieb der Text beim Zoomen optisch so groß wie vorher
if ('ResizeObserver' in window) new ResizeObserver(() => { if (editor) styleEditor(); }).observe($('#pages-inner'));
if (window.visualViewport) {
  visualViewport.addEventListener('resize', () => { if (editor) textUiSoon(); });
  visualViewport.addEventListener('scroll', () => { if (editor) textUiSoon(); });
}

function closeEditorUi() {
  editor.ed.remove();
  editor.handle.remove();
  if (editor.frame) editor.frame.remove();
  if (editor.bar) editor.bar.remove();
}

// Seite mit dem Original des bearbeiteten Felds wieder an seinem Platz. Bewusst von den AKTUELLEN
// Strichen aus (nicht vom Stand beim Öffnen): in Live-Notizen können inzwischen fremde dazugekommen sein.
// Fingerabdruck eines Textfelds im Editor: Inhalt UND Lage/Format. Nur wenn der gleich bleibt, gilt
// das Feld als unverändert (sonst ginge ein Verschieben am Rahmen – oder vom anderen Gerät – beim Schließen verloren).
const editorSig = (paras, t) => JSON.stringify([paras, t.size, t.w, t.bg, t.border, t.ln, t.lh, t.x, t.y, t.color, t.chem]);
function editorWithSrc(e, item) {
  const cur = note.pages[e.page].strokes.slice();
  if (item) cur.splice(e.existing ? Math.min(Math.max(0, e.k), cur.length) : cur.length, 0, item);
  return cur;
}

function commitEditor() {
  if (!editor) return;
  const e = editor, { ed, page, t, existing, orig } = e;
  const paras = editorParas(ed, t);
  if (t.chem && typeof chemCommit === 'function') chemCommit(paras);
  closeEditorUi();
  editor = null;
  const text = parasText(paras);
  const { lvv: _v, lvb: _b, ...rest } = t;          // Abgleich-Kennungen (Live-Notizen) nicht speichern
  const item = { ...rest, paras, text };
  if (existing && editorSig(paras, t) === orig) {   // nichts geändert
    note.pages[page].strokes = editorWithSrc(e, e.src);
    drawPage(page);
    return;
  }
  const before = editorWithSrc(e, existing ? e.src : null);
  const empty = !text.trim() && !paras.some((p) => p.list);
  // ganzen Text eines großen Felds weggelöscht → nachfragen, sonst bleibt der alte Text
  const bigSrc = existing && empty && textBigInfo(e.src);
  if (bigSrc && !confirm(`Der ganze Text ist weg – das Textfeld (vorher ${bigSrc.n} Zeilen) wirklich löschen?\n\nAbbrechen behält den alten Text.`)) {
    note.pages[page].strokes = editorWithSrc(e, e.src);
    drawPage(page);
    return;
  }
  note.pages[page].strokes = editorWithSrc(e, empty ? null : item);
  drawPage(page);
  if (existing || !empty) {
    pushHistory([{ page, before, after: note.pages[page].strokes.slice() }]);
    saveNote();
  }
}

// Textfeld löschen (über den Papierkorb in der Format-Leiste)
// Großes Textfeld (ab 5 Zeilen oder 200 Zeichen): vor dem Löschen nachfragen
const TEXT_BIG_LINES = 5, TEXT_BIG_CHARS = 200;
function textBigInfo(t) {
  try {
    if (!t || t.tool !== 'text') return null;
    const n = layoutText(t).lines.length, c = String(t.text || '').length;
    return n >= TEXT_BIG_LINES || c >= TEXT_BIG_CHARS ? { n, c } : null;
  } catch { return null; }
}
function confirmTextDelete(items) {
  const big = (items || []).map(textBigInfo).filter(Boolean);
  if (!big.length) return true;
  const n = big.reduce((sum, b) => sum + b.n, 0);
  return confirm(big.length === 1 ? `Textfeld mit ${n} Zeilen wirklich löschen?` : `${big.length} große Textfelder (${n} Zeilen) wirklich löschen?`);
}
function deleteEditor() {
  if (!editor) return;
  if (editor.existing) {
    const cur = { ...editor.t, paras: editorParas(editor.ed, editor.t) };
    cur.text = parasText(cur.paras);
    barTouch = performance.now();
    if (!confirmTextDelete([cur])) { edFocus(); return; }
  }
  const e = editor, { page, existing } = e;
  closeEditorUi();
  editor = null;
  if (!existing) { drawPage(page); return; }   // neues Feld: einfach verwerfen
  const before = editorWithSrc(e, e.src);
  drawPage(page);                                   // das Feld ist während der Bearbeitung schon ausgeblendet
  pushHistory([{ page, before, after: note.pages[page].strokes.slice() }]);
  saveNote();
  toast('Textfeld gelöscht – Rückgängig holt es zurück');
}

function cancelEditor() {
  if (!editor) return;
  const e = editor, { page } = e;
  closeEditorUi();
  editor = null;
  note.pages[page].strokes = editorWithSrc(e, e.src);
  drawPage(page);
}

// ---------- Stift-Eingabe ----------
const pagesBox = $('#pages');        // scrollbarer Bereich mit den Seiten
const pagesInner = $('#pages-inner');
pagesBox.addEventListener('scroll', () => { if (editor) textUiSoon(); }, { passive: true });   // Format-Leiste folgt dem Textfeld
pagesBox.addEventListener('pointermove', (e) => textTapMove(e), { passive: true, capture: true });
const touches = new Map();
let pan = null;
// Handballen: Solange der Stift schreibt oder gerade eben noch in der Nähe war (auch schwebend),
// werden Berührungen komplett ignoriert – sie scrollen nicht und zeichnen nicht.
let lastPenTime = 0;
// Handballen-Erkennung: [Sperrzeit nach dem Stift in ms, Auflagefläche ab der es eine Hand ist]
// Auflagefläche: Das iPad meldet bei Fingern oft 40–60 px (je nach Finger und Gerät) – ein Ballen ist deutlich größer.
const PALM_LEVELS = { off: [0, 9999], normal: [500, 110], strong: [1200, 80] };
let [PALM_MS, PALM_SIZE] = PALM_LEVELS[store.get('palm', 'normal')] || PALM_LEVELS.normal;
// Schwebender Stift (Pencil-Hover) zählt nur, solange er gerade wirklich schwebt – sonst sperrte er
// das Scrollen mit dem Finger, solange man den Stift in der Hand hält.
let lastPenHover = 0, lastPalmAt = 0, lastTouchSize = null, lastTouchPalm = false;
const PEN_HOVER_MS = 120;
const penNear = () => (active && active.pointerType === 'pen') || performance.now() - lastPenTime < PALM_MS || performance.now() - lastPenHover < PEN_HOVER_MS;
// Ist eine Berührung (Breite × Höhe in px, 0 = unbekannt) der Handballen?
// Während der Stift schreibt und kurz nach dem Absetzen: immer. Danach entscheidet die Größe – ein
// Finger darf direkt nach dem Schreiben pannen und zoomen, der aufgelegte Ballen (große Fläche) nicht.
const PEN_LIFT_MS = 150;
function touchIsPalm(w, h) {
  if (active && active.pointerType === 'pen') return true;
  if (!PALM_MS) return false;                 // Handballen-Erkennung aus
  const now = performance.now(), big = Math.max(w || 0, h || 0);
  if (now - lastPenTime < PEN_LIFT_MS) return true;
  // Nur rund ums Schreiben kann es die Hand sein. Ohne Stift in der Nähe ist jede Berührung ein
  // Finger – das iPad meldet denselben Finger mal mit 60, mal mit 85 px Fläche.
  if (now - lastPenTime >= PALM_MS && now - lastPenHover >= PEN_HOVER_MS) return false;
  return !big || big >= PALM_SIZE;    // Größe unbekannt → sicherheitshalber Ballen
}
// Stift-Bewegung: berührt er (Druck/Taste) → Schreiben, sonst nur Schweben
const notePenMove = (e) => { if (e.buttons || e.pressure > 0) lastPenTime = performance.now(); else lastPenHover = performance.now(); };
const isPalm = (e) => e.width > PALM_SIZE || e.height > PALM_SIZE;
let pinch = null;
let inertia = null;
const touchDist = () => {
  const [a, b] = [...touches.values()];
  return Math.hypot(a.x - b.x, a.y - b.y) || 1;
};
function stopInertia() { if (inertia) cancelAnimationFrame(inertia.raf); inertia = null; }
function startInertia(vx, vy) {
  // Schwung nach dem Loslassen (px pro ms)
  stopInertia();
  if (Math.hypot(vx, vy) < 0.05) return;
  let last = performance.now();
  inertia = { vx, vy, raf: 0 };
  const step = (now) => {
    if (!inertia) return;
    const dt = Math.min(32, now - last);
    last = now;
    pagesBox.scrollLeft -= inertia.vx * dt;
    pagesBox.scrollTop -= inertia.vy * dt;
    const f = Math.pow(0.995, dt);
    inertia.vx *= f;
    inertia.vy *= f;
    if (Math.hypot(inertia.vx, inertia.vy) < 0.02) { inertia = null; return; }
    inertia.raf = requestAnimationFrame(step);
  };
  inertia.raf = requestAnimationFrame(step);
}
const avgTouch = () => {
  const list = [...touches.values()];
  return { x: list.reduce((a, t) => a + t.x, 0) / list.length, y: list.reduce((a, t) => a + t.y, 0) / list.length };
};

function toPage(e) {
  const U = pageWi(active.page);
  return [
    ((e.clientX - active.rect.left) / active.rect.width) * U,
    ((e.clientY - active.rect.top) / active.rect.width) * U,
    Math.round((e.pressure || 0.5) * 100) / 100
  ];
}

// Strich verwerfen (z. B. wenn aus einem Finger-Strich doch eine Zwei-Finger-Geste wird)
function cancelActive() {
  if (!active) return;
  clearTimeout(active.holdTimer);
  const pe = pageEls[active.page];
  if (active.tool === 'eraser' && active.before) {
    note.pages[active.page].strokes = active.before;
    drawPage(active.page);
  }
  clearLive(pe);
  active = null;
}

// Hebt der Stift beim schnellen Schreiben nur ganz kurz ab (oder meldet iOS kurz "Stift hoch"),
// wird der Strich beim erneuten Aufsetzen weitergeführt. Sonst entstehen zwei Striche, deren
// dünne Enden man als Kerbe oder Streifen sieht.
// Verbunden wird nur, wenn der vorige Strich UNSAUBER endete (vom System abgebrochen, "Stift hoch"
// kam nie an). Normales Absetzen ist beim schnellen Schreiben gewollt und wird nie verbunden –
// sonst verschmelzen Buchstaben. Auf dem iPad gibt es zusätzlich eine winzige Toleranz für
// Mikro-Unterbrechungen des Pencils.
const JOIN_MS = 120;          // Pause nach unsauberem Ende
const JOIN_DIST = 14;         // Abstand nach unsauberem Ende (≈ 3 mm)
const JOIN_MS_IOS = 60;       // iPad: Mikro-Unterbrechung nach normalem Absetzen
const JOIN_DIST_IOS = 5;      // (≈ 1 mm)
let lastEnd = null;      // { stroke, page, time, x, y, before, abnormal }

function tryJoin(i, x, y) {
  const le = lastEnd;
  if (!le || le.page !== i) return null;
  const dt = performance.now() - le.time, dist = Math.hypot(x - le.x, y - le.y);
  const ok = le.abnormal ? dt <= JOIN_MS && dist <= JOIN_DIST : IS_IOS && dt <= JOIN_MS_IOS && dist <= JOIN_DIST_IOS;
  if (!ok) return null;
  const page = note.pages[i];
  const old = page.strokes[page.strokes.length - 1];
  const s = le.stroke;
  // nur, wenn es wirklich derselbe Stift mit derselben Einstellung ist und nichts dazwischenkam
  if (old !== s || s.shape || active.shaped || s.color !== active.color || s.size !== size || (s.style || 'pen') !== active.style || s.tool !== active.strokeTool) return null;
  // letzten Eintrag in "Rückgängig" zusammenfassen: der verbundene Strich ist dann EIN Schritt
  const h = undoStack[undoStack.length - 1];
  if (h && h.length === 1 && h[0].page === i && h[0].after[h[0].after.length - 1] === old) undoStack.pop();
  page.strokes.pop();
  drawPage(i);
  return { stroke: { ...s, pts: s.pts.slice() }, before: le.before };
}

// Strich fertigstellen und speichern
function finishActive(abnormal = false) {
  if (!active) return;
  clearTimeout(active.holdTimer);
  const pe = pageEls[active.page];
  const page = note.pages[active.page];
  if (active.tool === 'eraser') {
    clearLive(pe);
    if (active.erased) drawPage(active.page);
    if (page.strokes.length !== active.before.length || page.strokes.some((s, i) => s !== active.before[i])) {
      pushHistory([{ page: active.page, before: active.before, after: page.strokes.slice() }]);
      saveNote();
    }
  } else {
    const before = active.joinBefore || page.strokes.slice();
    page.strokes.push(active.stroke);
    pe.ink.insertAdjacentHTML('beforeend', strokeSvg(active.stroke));
    clearLive(pe);
    pushHistory([{ page: active.page, before, after: page.strokes.slice() }]);
    saveNote();
    const pts = active.stroke.pts;
    lastEnd = { stroke: active.stroke, page: active.page, time: performance.now(), x: pts[pts.length - 3], y: pts[pts.length - 2], before, abnormal };
  }
  active = null;
}

function onDown(e) {
  const canvas = e.target.closest && e.target.closest('.page-live');
  if (!canvas) return;
  snClosePop();
  if (!(e.pointerType === 'touch' && touchIsPalm(e.width, e.height))) snTapDown(e, canvas);   // evtl. Antippen einer Side Note
  if (!(e.pointerType === 'touch' && touchIsPalm(e.width, e.height))) textTapDown(e, canvas);   // evtl. Antippen eines Textfelds
  // Tippen neben ein ausgewähltes Bild hebt die Auswahl auf
  if (sel && !(e.pointerType === 'touch' && touchIsPalm(e.width, e.height))) deselectImage();
  if (window.noteTool === 'select' && !active && !(e.pointerType === 'touch' && touchIsPalm(e.width, e.height))) {
    const r = canvas.getBoundingClientRect(), i = Number(canvas.dataset.page);
    const U = pageWi(i), k = itemAt(i, ((e.clientX - r.left) / r.width) * U, ((e.clientY - r.top) / r.width) * U);
    if (k >= 0) {
      selectImage(i, note.pages[i].strokes[k]);
      selDown(e);              // gleich weiterziehen können
      return;
    }
    if (e.pointerType !== 'touch') return;   // Stift/Maus ins Leere: nichts tun
  }

  if (e.pointerType === 'pen') {
    lastPenTime = performance.now();
    if (zoomPrev || gestureStart != null) { gestureStart = null; endZoomPreview(); }   // Zoom fertig, bevor geschrieben wird
    if (fingerDraw) setFingerDraw(false, true);
    if (active && active.pointerType === 'touch') cancelActive();       // Handballen war zuerst da
    else if (active && active.pointerType === 'pen') finishActive(true);    // "Loslassen" ging verloren
  }

  if (e.pointerType === 'touch') {
    // Erster Finger einer neuen Berührung (isPrimary): Dann liegt sicher kein anderer Finger mehr auf.
    // Übrig gebliebene Einträge sind „Geisterfinger“, deren Loslassen verloren ging (iOS hat die
    // Berührung abgebrochen, das Blatt wurde neu aufgebaut …) – sonst zählt jeder echte Finger als
    // zweiter, und Scrollen bzw. Schreiben geht nicht mehr.
    if (e.isPrimary) clearGhostTouches();
    lastTouchSize = [Math.round(e.width), Math.round(e.height)];
    lastTouchPalm = touchIsPalm(e.width, e.height);
    if (lastTouchPalm) { lastPalmAt = performance.now(); return; }   // Handballen
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now() });
    stopInertia();
    if (touches.size >= 2) {
      // Zwei Finger = scrollen/zoomen: angefangenen Finger-Strich verwerfen
      if (active && active.pointerType === 'touch') cancelActive();
      pan = { ...avgTouch(), vx: 0, vy: 0, t: performance.now() };
      if (!IS_IOS) pinch = { dist: touchDist(), zoom };   // iPad zoomt über Safaris Gesten
      return;
    }
    if (window.noteTool === 'text' && touches.size === 1 && !active) return textDown(e, canvas);
    if (window.noteTool === 'math' && touches.size === 1 && !active) return mathDown(e, canvas);
    if (window.noteTool === 'graph' && touches.size === 1 && !active) return graphDown(e, canvas);
    if (window.noteTool === 'snote' && touches.size === 1 && !active && fingerDraw) return snDown(e, canvas);
    if (!fingerDraw) {
      // Finger scrollt: auf dem iPad macht das der Browser, sonst die App selbst
      if (!IS_IOS) pan = { ...avgTouch(), vx: 0, vy: 0, t: performance.now() };
      return;
    }
    // große Auflagefläche = Handballen, nicht zeichnen
    if (isPalm(e)) return;
  }
  if (active) return;
  // Radiergummi-Ende oder Seitentaste am Stift (z. B. Surface Pen) = Radierer
  const penEraser = e.pointerType === 'pen' && ((e.buttons & 32) || (e.buttons & 2));
  const tool = penEraser ? 'eraser' : window.noteTool;
  if (tool === 'text') return textDown(e, canvas);
  if (tool === 'select') return;
  if (tool === 'lasso') return lassoDown(e, canvas);
  if (tool === 'coord') return coordDown(e, canvas);
  if (tool === 'shapes' && typeof shapeToolDown === 'function') return shapeToolDown(e, canvas);
  if (tool === 'math') return mathDown(e, canvas);
  if (tool === 'graph') return graphDown(e, canvas);
  if (tool === 'snote') return snDown(e, canvas);

  e.preventDefault();
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  const i = Number(canvas.dataset.page);
  active = {
    id: e.pointerId,
    t0: performance.now(),
    pointerType: e.pointerType,
    page: i,
    tool,
    rect: (sizeFastInk(), canvas.getBoundingClientRect())
  };
  if (tool !== 'eraser') active.edge = rulerEdge(e.clientX, e.clientY);
  const [x, y, p] = pagePoint(e);
  if (tool === 'eraser') {
    active.before = note.pages[i].strokes.slice();
    active.lx = x;
    active.ly = y;
    eraseAt(x, y);
  } else {
    const isMarker = tool === 'marker';
    const colors = isMarker ? MARKER_COLORS : PEN_COLORS;
    active.color = colors[colorSel[isMarker ? 'marker' : 'pen']];
    active.strokeTool = isMarker ? 'marker' : 'pen';
    active.style = tool === 'ball' || tool === 'brush' ? tool : 'pen';
    active.straight = isMarker && markerStraight;
    const joined = active.edge || active.straight ? null : tryJoin(i, x, y);
    if (joined) {
      // am alten Strich weiterschreiben; die Lücke wird gerade verbunden
      active.stroke = joined.stroke;
      active.joinBefore = joined.before;
      active.stroke.pts.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10, active.stroke.pts[active.stroke.pts.length - 1]);
      active.pressure = active.stroke.pts[active.stroke.pts.length - 1];
      active.p0 = active.stroke.pts.length / 3 - 1;   // ab hier gehören die Punkte zu diesem Aufsetzen
    } else {
      active.stroke = { tool: active.strokeTool, color: active.color, size, pts: [x, y, p] };
      // beim Reinzoomen ist ein Buchstabe in Seiten-Einheiten kleiner – Abstände/Glättung passen sich an
      if (Math.abs(zoom - 1) > 0.05) active.stroke.z = Math.round(zoom * 100) / 100;
      if (tool === 'ball' || tool === 'brush') active.stroke.style = tool;
      if (active.edge || active.straight) active.stroke.shape = true;     // am Lineal / gerader Marker: exakt gerade, nicht glätten
      active.pressure = p;
    }
    lastEnd = null;
    const live = pageEls[i].live;
    active.live = live;
    active.liveDots = pageEls[i].liveDots;
    active.liveDots.setAttribute('fill', active.stroke.color);
    // Aussehen des Live-Pfads passend zum Werkzeug
    for (const a of ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'style', 'stroke-dasharray']) live.removeAttribute(a);
    if (isMarker) {
      live.setAttribute('fill', 'none');
      live.setAttribute('stroke', active.stroke.color);
      live.setAttribute('stroke-width', strokeWidth(active.stroke));
      live.setAttribute('stroke-linecap', 'round');
      live.setAttribute('stroke-linejoin', 'round');
      live.setAttribute('style', 'mix-blend-mode:multiply');
    } else {
      live.setAttribute('fill', active.stroke.color);
    }
    drawActiveStroke(); // sofort einen Punkt zeigen
  }
}

function onMove(e) {
  if (e.pointerType === 'pen') notePenMove(e);   // schwebender Stift zählt nur kurz
  if (snTap) snTapMove(e);
  if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
    const t = touches.get(e.pointerId);
    t.x = e.clientX;
    t.y = e.clientY;
    // iPad: Mit zwei Fingern (und ohne „Finger zeichnet“ auch mit einem) scrollt Safari selbst –
    // die App schob bisher zusätzlich, dann sprang die Seite.
    if (pan && (IS_IOS ? fingerDraw && touches.size >= 2 : touches.size >= 2 || !fingerDraw)) {
      const c = avgTouch();
      const now = performance.now(), dt = Math.max(1, now - pan.t);
      const dx = c.x - pan.x, dy = c.y - pan.y;
      // Ursprung der Vorschau vor dem Verschieben festlegen, die Vorschau danach (mit der neuen Lage) setzen
      const r = pinch && touches.size >= 2 && !zoomPrev ? pagesBox.getBoundingClientRect() : null;
      if (r) zoomPreview(pinch.zoom * touchDist() / pinch.dist, c.x - r.left, c.y - r.top);
      pagesBox.scrollLeft -= dx;
      pagesBox.scrollTop -= dy;
      if (pinch && touches.size >= 2) zoomPreview(pinch.zoom * touchDist() / pinch.dist);
      // Geschwindigkeit für den Schwung merken (geglättet)
      pan = { ...c, vx: pan.vx * 0.6 + (dx / dt) * 0.4, vy: pan.vy * 0.6 + (dy / dt) * 0.4, t: now };
      return;
    }
  }
  if (textAction && e.pointerId === textAction.id) return textMove(e);
  if (lasso && e.pointerId === lasso.id) return lassoMove(e);
  if (coordAction && e.pointerId === coordAction.id) return coordMove(e);
  if (window.shapeAct && e.pointerId === window.shapeAct.id) return shapeToolMove(e);
  if (graphDrag && e.pointerId === graphDrag.id) return graphMove(e);
  if (snAction && e.pointerId === snAction.id) return snMove(e);
  if (!active || e.pointerId !== active.id) return;
  e.preventDefault();
  if (active.shaped) {
    // Form ist erkannt – Stift weiterbewegen zieht sie größer oder kleiner
    const [x, y] = toPage(e);
    // kleines Wackeln (Halten, Abheben) verändert die Form nicht – erst echtes Weiterziehen
    const h = active.shapeEdit.hold;
    if (!active.resizing && Math.hypot(x - h[0], y - h[1]) <= holdTol() * 1.5) return;
    active.resizing = true;
    resizeShape(x, y);
    (active.rhist || (active.rhist = [])).push([performance.now(), x, y]);
    if (active.rhist.length > 40) active.rhist.shift();
    return;
  }

  const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  for (const ev of events.length ? events : [e]) {
    const [x, y, p] = pagePoint(ev);
    if (active.tool === 'eraser') {
      eraseAt(x, y);
    } else {
      if (active.straight) {
        // gerader Textmarker: immer nur Anfang → Stift; fast waagerecht rastet waagerecht ein
        const s0 = active.stroke.pts, ang = Math.abs(Math.atan2(y - s0[1], x - s0[0]));
        const yy = Math.min(ang, Math.PI - ang) < (7 * Math.PI) / 180 ? s0[1] : y;
        active.stroke.pts = [s0[0], s0[1], s0[2], Math.round(x * 100) / 100, Math.round(yy * 100) / 100, s0[2]];
        continue;
      }
      const pts = active.stroke.pts;
      const n = pts.length;
      if (Math.hypot(x - pts[n - 3], y - pts[n - 2]) < 0.6 / (active.stroke.z || 1)) continue;
      // Druck leicht glätten, sonst wird die Linie "perlig" (dick-dünn-dick)
      active.pressure = active.pressure * 0.65 + p * 0.35;
      pts.push(Math.round(x * 100) / 100, Math.round(y * 100) / 100, Math.round(active.pressure * 100) / 100);
      // Zeitpunkt je Punkt merken: Stift bleibt eine Weile still → Form erkennen
      (active.ts || (active.ts = [])).push(performance.now());
      if (active.holdFail && Math.hypot(x - active.hold[0], y - active.hold[1]) > holdTol() * 2) active.holdFail = false;
      if (!active.holdTimer && !active.holdFail) active.holdTimer = setTimeout(holdCheck, 60);
    }
  }
  if (active.tool !== 'eraser') {
    drawActiveStroke();
  }
}

function clearGhostTouches() {
  if (touches.size) { touches.clear(); pan = null; if (pinch) endZoomPreview(); pinch = null; }
  if (active && active.pointerType === 'touch') finishActive(true);
}
// App im Hintergrund / Fenster verlassen: Berührungen gelten als beendet
window.addEventListener('blur', () => { if (touches.size) { touches.clear(); pan = null; pinch = null; } });
document.addEventListener('visibilitychange', () => { if (document.hidden && touches.size) { touches.clear(); pan = null; pinch = null; } });
// Liegt laut Browser kein Finger mehr auf, kann auch die App keinen mehr kennen
document.addEventListener('touchend', (e) => { if (!e.touches.length && touches.size) { touches.clear(); pan = null; if (pinch) endZoomPreview(); pinch = null; } }, true);
document.addEventListener('touchcancel', (e) => { if (!e.touches.length && touches.size) { touches.clear(); pan = null; if (pinch) endZoomPreview(); pinch = null; } }, true);

// Finger außerhalb des Seitenbereichs losgelassen (Werkzeugleiste, Rand …): pagesBox erfährt es
// nicht. Liegt dabei noch der Handballen auf, blieb der Finger bisher als „Geisterfinger“ gespeichert –
// dann zählte der nächste echte Finger als zweiter und das Scrollen spielte verrückt.
const forgetTouch = (e) => {
  if (e.pointerType !== 'touch' || !touches.has(e.pointerId)) return;
  touches.delete(e.pointerId);
  if (pinch && touches.size < 2) { endZoomPreview(); pinch = null; }
  if (!touches.size) pan = null;
};
window.addEventListener('pointerup', forgetTouch);
window.addEventListener('pointercancel', forgetTouch);
// Neue Berührung, und sonst liegt NICHTS auf (auch kein Stift – der zählt auf dem iPad mit):
// Dann kann kein Strich und kein Textfeld-Ziehen mehr laufen. Hängt trotzdem einer (sein Loslassen
// ging verloren, z. B. weil die Seite in einer Live-Notiz gerade neu aufgebaut wurde), sperrte er
// bisher jedes Scrollen – bis zum Neustart der App.
document.addEventListener('touchstart', (e) => {
  if (e.touches.length !== 1) return;
  const now = performance.now();
  if (textAction && now - (textAction.t0 || 0) > 150) textAction = null;
  if (active && now - (active.t0 || 0) > 150) { if (active.pointerType === 'pen') finishActive(true); else cancelActive(); }
}, true);
// Sicherheitsnetz: mehr Finger gespeichert, als der Browser kennt → alte Einträge weg
document.addEventListener('touchstart', (e) => {
  if (touches.size <= e.touches.length) return;
  const now = performance.now();
  for (const [id, t] of touches) if (now - (t.t || 0) > 150) touches.delete(id);   // eben erst aufgesetzte bleiben
  if (touches.size < 2) { pan = null; if (pinch) endZoomPreview(); pinch = null; }
}, true);

function onUp(e) {
  if (e.pointerType === 'pen') lastPenTime = performance.now();
  if (textTap && textTapUp(e)) {
    if (e.pointerType === 'touch') { touches.delete(e.pointerId); if (!touches.size) pan = null; }
    return;
  }
  if (snTap && snTapUp(e)) {
    if (e.pointerType === 'touch') { touches.delete(e.pointerId); if (!touches.size) pan = null; }
    return;
  }
  if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
    const wasPanning = pan && !fingerDraw && !IS_IOS && touches.size === 1;
    touches.delete(e.pointerId);
    if (pinch) endZoomPreview();
    pinch = null;
    if (wasPanning && e.type === 'pointerup' && performance.now() - pan.t < 80) startInertia(pan.vx, pan.vy);
    // bleibt ein Finger liegen, scrollt er weiter – ohne Sprung
    pan = touches.size && (touches.size >= 2 || (!fingerDraw && !IS_IOS)) ? { ...avgTouch(), vx: 0, vy: 0, t: performance.now() } : null;
  }
  if (textAction && e.pointerId === textAction.id) return textUp(e);
  if (lasso && e.pointerId === lasso.id) return lassoUp(e);
  if (coordAction && e.pointerId === coordAction.id) return coordUp(e);
  if (window.shapeAct && e.pointerId === window.shapeAct.id) return shapeToolUp(e);
  if (mathTap && e.pointerId === mathTap.id) return mathUp(e);
  if (graphTap && e.pointerId === graphTap.id) return graphUp(e);
  if (graphDrag && e.pointerId === graphDrag.id) return graphUpDrag(e);
  if (snAction && e.pointerId === snAction.id) return snUp(e);
  if (!active || e.pointerId !== active.id) return;
  // Bricht iOS einen Stift-Strich ab, wird er trotzdem behalten – bisher verschwand er dann.
  // Nur Finger-Striche werden bei einem Abbruch verworfen (dann war es meist eine Geste).
  if (e.type === 'pointercancel' && active.pointerType !== 'pen') cancelActive();
  else {
    if (e.type !== 'pointerup') holdBeforeCancel();
    else undoLiftSlip();
    finishActive(e.type !== 'pointerup');   // pointercancel = vom System abgebrochen
  }
}

// Das iPad bricht einen still gehaltenen Stift nach etwa einer halben Sekunde selbst ab
// (pointercancel, „langes Drücken“) – oft bevor die Haltezeit um ist. Wurde schon eine Weile
// stillgehalten, gilt das als Halten: Form jetzt erkennen statt den Strich nur zu beenden.
// Beim Abheben rutscht der Stift oft noch ein paar Punkte weg – das soll die fertige Form nicht verziehen
function undoLiftSlip() {
  const h = active && active.shaped && active.rhist;
  if (!h || h.length < 2) return;
  const now = performance.now(), last = h[h.length - 1];
  let k = h.length - 1;
  while (k > 0 && now - h[k][0] < 70) k--;
  if (k === h.length - 1) return;
  if (Math.hypot(last[1] - h[k][1], last[2] - h[k][2]) < holdTol() * 1.5) resizeShape(h[k][1], h[k][2]);
}

function holdBeforeCancel() {
  if (!active || !active.stroke || active.shaped || active.holdFail || active.tool === 'eraser' || !shapeRecog) return;
  if (performance.now() - holdStillSince() < Math.min(250, HOLD_MS * 0.5)) return;
  clearTimeout(active.holdTimer);
  const p = active.stroke.pts;
  active.hold = [p[p.length - 3], p[p.length - 2]];
  recognizeShape();
}

pagesBox.addEventListener('pointerdown', onDown);
pagesBox.addEventListener('pointermove', onMove);
pagesBox.addEventListener('pointerup', onUp);
pagesBox.addEventListener('pointercancel', onUp);
// Scrollt die Seite während eines Strichs (z. B. durch den Handballen), bleibt der Strich unter dem Stift
pagesBox.addEventListener('scroll', () => {
  if (active) active.rect = pageEls[active.page].svg.getBoundingClientRect();
}, { passive: true });

// Langes Drücken mit dem Stift öffnet unter Windows sonst das Rechtsklick-Menü
pagesBox.addEventListener('contextmenu', (e) => e.preventDefault());
pagesBox.addEventListener('lostpointercapture', (e) => {
  if (active && e.pointerId === active.id) { holdBeforeCancel(); finishActive(true); }
});
// Apple Pencil soll nie scrollen – nur der Finger (wenn "Finger zeichnet" aus ist)
const blockScroll = (e) => {
  // Läuft gerade ein Stift-Strich, nie scrollen. Wichtig beim Radieren: Der Strich unter dem Stift
  // (= Ziel der Berührung) wird gelöscht und hängt dann nicht mehr im Blatt – closest() findet
  // .page-live nicht mehr, und das iPad hat sonst das Blatt verschoben.
  if (active && active.pointerType === 'pen') { if (e.cancelable) e.preventDefault(); return; }
  if (!e.target.closest || !(e.target.closest('.page-live') || (!e.target.isConnected && [...e.touches].some((t) => t.touchType === 'stylus')))) return;
  // Stift oder Handballen dürfen nicht scrollen. Ob eine Berührung der Ballen ist, wird beim Aufsetzen
  // entschieden (nach Größe) – danach bleibt es für diese Berührung so.
  if (e.type === 'touchstart') for (const t of e.changedTouches || []) if (t.touchType !== 'stylus' && touchIsPalm(2 * (t.radiusX || 0), 2 * (t.radiusY || 0))) palmTouchIds.add(t.identifier);
  if (fingerDraw || [...e.touches].some((t) => t.touchType === 'stylus' || palmTouchIds.has(t.identifier))) e.preventDefault();
};
const palmTouchIds = new Set();
const palmTouchEnd = (e) => { for (const t of e.changedTouches || []) palmTouchIds.delete(t.identifier); if (!e.touches || !e.touches.length) palmTouchIds.clear(); };
document.addEventListener('touchend', palmTouchEnd, true);
document.addEventListener('touchcancel', palmTouchEnd, true);
pagesBox.addEventListener('touchstart', blockScroll, { passive: false });
pagesBox.addEventListener('touchmove', blockScroll, { passive: false });

// ---------- Zoomen ----------
// Weil alles Vektorgrafik ist, bleibt die Schrift bei jeder Zoomstufe scharf.
const ZOOM_MIN = 0.5, ZOOM_MAX = 4;
let zoom = 1;

// Breite der Seiten aus Zoom und Side-Notes-Spalte – an genau einer Stelle
// Alles im Seitenbereich wächst genau mit dem Zoom – auch Rand und Abstände zwischen den Seiten
// (CSS-Variable --z). So sieht das Ergebnis genau so aus wie die Vorschau während der Geste.
function applyZoomLayout() {
  pagesInner.style.setProperty('--z', zoom);
  pagesInner.style.width = zoom * 100 + '%';
  pagesInner.style.maxWidth = (900 + (pagesInner.classList.contains('sn-cols') ? 300 : 0)) * zoom + 'px';
}

// Punkt (cx, cy im Seitenbereich) → welche Seite, wo auf ihr (0…1). Abstände zwischen den
// Seiten wachsen beim Zoomen nicht mit – deshalb wird an der Seite selbst festgehalten.
function zoomAnchor(cx, cy) {
  const box = pagesBox.getBoundingClientRect(), y = box.top + cy, x = box.left + cx;
  let best = null, bestD = Infinity;
  pageEls.forEach((pe, i) => {
    const r = pe.wrap.getBoundingClientRect();
    const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    if (d < bestD) { bestD = d; best = { i, fx: (x - r.left) / r.width, fy: (y - r.top) / r.height }; }
  });
  return best;
}

function setZoom(z, cx, cy) {
  endZoomPreview(false);
  // Punkt unter den Fingern (cx, cy) soll beim Zoomen an derselben Stelle bleiben
  if (cx == null) { cx = pagesBox.clientWidth / 2; cy = pagesBox.clientHeight / 2; }
  const [il, it] = innerOffset();
  zoomTo(z, pagesBox.scrollLeft + cx - il, pagesBox.scrollTop + cy - it, cx, cy);
}
// Zoom setzen und den Inhaltspunkt (ox, oy) – in Koordinaten des Seitenbereichs beim alten Zoom –
// an die Stelle (cx, cy) im sichtbaren Bereich legen. Weil alles genau mit dem Zoom wächst, liegt
// der Punkt danach bei (ox, oy) × neu/alt. Ränder begrenzt der Browser selbst.
function zoomTo(z, ox, oy, cx, cy) {
  z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
  if (Math.abs(z - zoom) < 0.001) return;
  const k = z / zoom;
  zoom = z;
  applyZoomLayout();
  const [il, it] = innerOffset();
  pagesBox.scrollLeft = il + ox * k - cx;
  pagesBox.scrollTop = it + oy * k - cy;
  if (editor) styleEditor();             // offenes Textfeld sofort mitzoomen
  $('#zoom-label').textContent = Math.round(zoom * 100) + '%';
  if (typeof ruler !== 'undefined' && ruler) requestAnimationFrame(renderRuler);
  requestAnimationFrame(snRenderColumns);
}

// Während einer Geste (Pinch, Strg+Rad) nur die Ansicht skalieren – das ist schnell, auch bei
// vielen Seiten. Erst am Ende wird die echte Größe gesetzt (einmal neu aufbauen).
let zoomPrev = null;   // { z, ox, oy } – Ursprung in Inhalts-Koordinaten
// Lage des Seiten-Inhalts im scrollbaren Bereich (ohne Skalierung)
function innerOffset() {
  const a = pagesInner.getBoundingClientRect(), b = pagesBox.getBoundingClientRect();
  return [a.left - b.left + pagesBox.scrollLeft, a.top - b.top + pagesBox.scrollTop];
}
function zoomPreview(z, cx, cy) {
  z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
  if (!zoomPrev) {
    const [il, it] = innerOffset();
    const ox = pagesBox.scrollLeft + cx - il, oy = pagesBox.scrollTop + cy - it;
    // Ausmaße ohne Vorschau: Breite/Höhe des Seitenbereichs, wie weit Seiten rechts darüber
    // hinausragen (Whiteboard), und was darunter fest stehen bleibt (Knopf „Seite hinzufügen“)
    const ir = pagesInner.getBoundingClientRect();
    let cw = ir.width;
    pageEls.forEach((pe) => { cw = Math.max(cw, pe.wrap.getBoundingClientRect().right - ir.left); if (pe.col && pe.col.firstChild) cw = Math.max(cw, pe.col.getBoundingClientRect().right - ir.left); });
    zoomPrev = { ox, oy, il, it, w: ir.width, cw, h: ir.height, below: Math.max(0, pagesBox.scrollHeight - (it + ir.height)) };
    pagesInner.style.transformOrigin = `${ox}px ${oy}px`;
    pagesInner.style.willChange = 'transform';
    if (fastInk) clearFastInk();
  }
  const P = zoomPrev;
  P.z = z;
  // Wie sähe es nach dem Übernehmen aus? Der Ursprung bleibt unter den Fingern – außer die Ansicht
  // stößt an einen Rand (oder die Seite wird schmaler als der Bildschirm und rückt in die Mitte).
  // Genau das zeigt die Vorschau schon jetzt, damit beim Loslassen nichts springt.
  const k = z / zoom, bw = pagesBox.clientWidth, bh = pagesBox.clientHeight;
  const fx = P.il + P.ox - pagesBox.scrollLeft, fy = P.it + P.oy - pagesBox.scrollTop;   // Ursprung im Seitenbereich
  const L = Math.max(0, (bw - P.w * k) / 2);
  const maxX = Math.max(0, L + P.cw * k - bw), maxY = Math.max(0, P.it + P.h * k + P.below - bh);
  const wantX = L + P.ox * k - fx, wantY = P.it + P.oy * k - fy;
  const dx = wantX - Math.min(maxX, Math.max(0, wantX)), dy = wantY - Math.min(maxY, Math.max(0, wantY));
  P.dx = dx; P.dy = dy;
  pagesInner.style.transform = `translate(${dx}px, ${dy}px) scale(${k})`;
  $('#zoom-label').textContent = Math.round(z * 100) + '%';
}
function endZoomPreview(commit = true) {
  const p = zoomPrev;
  if (!p) return;
  zoomPrev = null;
  // Der Ursprung blieb während der Geste an seiner Bildschirmstelle → dort festhalten. Erst merken,
  // dann die Vorschau entfernen: Ohne sie wird der scrollbare Bereich kleiner, und der Browser
  // setzt die Scroll-Lage sofort zurück.
  const cx = p.il + p.ox - pagesBox.scrollLeft, cy = p.it + p.oy - pagesBox.scrollTop;
  pagesInner.style.transform = '';
  pagesInner.style.willChange = '';
  if (!commit || p.z == null) return;
  // iPad: Safaris Nachlauf (Schwung vom Zwei-Finger-Ziehen) würde die neue Lage gleich wieder
  // überschreiben – einen Moment lang anhalten
  if (IS_IOS) pagesBox.style.overflow = 'hidden';
  zoomTo(p.z, p.ox, p.oy, cx, cy);
  if (IS_IOS) {
    const sl = pagesBox.scrollLeft, st = pagesBox.scrollTop;
    requestAnimationFrame(() => { pagesBox.style.overflow = ''; pagesBox.scrollLeft = sl; pagesBox.scrollTop = st; });
  }
}

// Scrollt der Browser während der Vorschau (Safari mit zwei Fingern), Randausgleich gleich anpassen –
// sonst zeigt die Vorschau am Rand kurz eine andere Lage als das Ergebnis
pagesBox.addEventListener('scroll', () => { if (zoomPrev && zoomPrev.z != null) zoomPreview(zoomPrev.z); }, { passive: true });

// Pinch-Geste mit zwei Fingern (Safari auf dem iPad)
let gestureStart = null;
pagesBox.addEventListener('gesturestart', (e) => {
  e.preventDefault();
  // Handballen + Finger (oder zwei Auflagen des Ballens) sind für Safari auch eine Zoom-Geste –
  // beim Ansetzen zum Schreiben sprang dann der Zoom. Kurz nach/bei Stift oder Ballen: ignorieren.
  if ((active && active.pointerType === 'pen') || performance.now() - lastPenTime < PEN_LIFT_MS || performance.now() - lastPalmAt < 600) { gestureStart = null; return; }
  gestureStart = zoom;
  if (active && active.pointerType === 'touch') cancelActive();
});
pagesBox.addEventListener('gesturechange', (e) => {
  e.preventDefault();
  if (gestureStart == null) return;
  if (active && active.pointerType === 'pen') { gestureStart = null; endZoomPreview(); return; }
  const r = pagesBox.getBoundingClientRect();
  zoomPreview(gestureStart * e.scale, e.clientX - r.left, e.clientY - r.top);
});
pagesBox.addEventListener('gestureend', (e) => { e.preventDefault(); gestureStart = null; endZoomPreview(); });

// Trackpad / Strg + Mausrad (am Computer)
pagesBox.addEventListener('wheel', (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  const r = pagesBox.getBoundingClientRect();
  zoomPreview((zoomPrev ? zoomPrev.z : zoom) * Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
  clearTimeout(wheelZoomTimer);
  wheelZoomTimer = setTimeout(endZoomPreview, 160);
}, { passive: false });
let wheelZoomTimer = 0;

$('#zoom-in').addEventListener('click', () => setZoom(zoom * 1.25));
$('#zoom-out').addEventListener('click', () => setZoom(zoom / 1.25));
$('#zoom-label').addEventListener('click', () => setZoom(1));

// ---------- Werkzeugleiste ----------
function markerStraightBtn() {
  const st = document.createElement('button');
  st.className = 'tool mk-straight' + (markerStraight ? ' active' : '');
  st.setAttribute('aria-label', 'Gerade Linie');
  st.title = 'Gerade Linie (wie mit dem Lineal)';
  st.innerHTML = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 12h17"/><path d="M3.5 8.5v7M20.5 8.5v7"/></svg>';
  st.addEventListener('click', () => {
    markerStraight = !markerStraight;
    store.set('markerStraight', markerStraight);
    renderColors();
    toast(markerStraight ? 'Textmarker: gerade Linien' : 'Textmarker: frei');
  });
  return st;
}

function renderColors() {
  const g = $('#color-group');
  g.innerHTML = '';
  // Beim Radierer nur unsichtbar machen – sonst ändert sich die Höhe der Leiste und die Seite springt
  g.classList.remove('invisible');
  if (typeof penFavs !== 'undefined') renderFavs();
  if (tool === 'snote') return renderSnBar(g);
  if (tool === 'lasso') {
    // Lasso-Optionen (wie Goodnotes): was beim Einkreisen mitgenommen wird
    [['ink', 'Schrift'], ['img', 'Bilder'], ['txt', 'Text']].forEach(([k, label]) => {
      const b = document.createElement('button');
      b.className = 'tool erase-mode lasso-kind' + (lassoKinds[k] ? ' active' : '');
      b.textContent = label;
      b.title = 'Lasso erfasst ' + label;
      b.addEventListener('click', () => {
        if (lassoKinds[k] && Object.values(lassoKinds).filter(Boolean).length === 1) return toast('Mindestens eins muss an bleiben');
        lassoKinds[k] = !lassoKinds[k];
        store.set('lassoKinds', lassoKinds);
        renderColors();
      });
      g.append(b);
    });
    return;
  }
  if (tool === 'laser') {
    [['trail', 'Spur'], ['dot', 'Punkt']].forEach(([m, label]) => {
      const b = document.createElement('button');
      b.className = 'tool erase-mode' + (laserMode === m ? ' active' : '');
      b.textContent = label;
      b.addEventListener('click', () => { laserMode = m; store.set('laserMode', m); renderColors(); });
      g.append(b);
    });
    return;
  }
  if (tool === 'eraser') {
    // Beim Radierer: Auswahl ganzer Strich / Teil (gleiche Höhe wie die Farben)
    [['stroke', 'Ganz', 'Ganze Striche löschen'], ['part', 'Teil', 'Nur das Stück unter dem Radierer löschen']].forEach(([m, label, hint]) => {
      const b = document.createElement('button');
      b.className = 'tool erase-mode' + (eraserMode === m ? ' active' : '');
      b.textContent = label;
      b.title = hint;
      b.addEventListener('click', () => {
        eraserMode = m;
        store.set('eraserMode', m);
        renderColors();
      });
      g.append(b);
    });
    const only = document.createElement('button');
    only.className = 'tool erase-mode erase-only' + (eraseMarkerOnly ? ' active' : '');
    only.textContent = 'Nur Marker';
    only.title = 'Nur Markierungen radieren – die Schrift bleibt';
    only.addEventListener('click', () => {
      eraseMarkerOnly = !eraseMarkerOnly;
      store.set('eraseMarkerOnly', eraseMarkerOnly);
      renderColors();
      toast(eraseMarkerOnly ? 'Radierer löscht nur Textmarker' : 'Radierer löscht alles');
    });
    g.append(only);
    return;
  }
  if (tool === 'shapes' && typeof shapeKindButtons === 'function') shapeKindButtons(g);   // Formen-Auswahl vor den Farben
  const key = tool === 'marker' ? 'marker' : 'pen';
  const list = key === 'marker' ? MARKER_COLORS : PEN_COLORS;
  // Leiste zu voll: Farbe und Stärke als EIN Knopf (öffnet beide zur Auswahl)
  if (window.tbComboOn && typeof csComboButton === 'function') {
    g.append(csComboButton(key, list));
    if (key === 'marker') g.append(markerStraightBtn());
    if (typeof ppSync === 'function') ppSync();
    return;
  }
  list.forEach((c, i) => {
    const b = document.createElement('button');
    b.className = 'tool swatch' + (i === colorSel[key] ? ' active' : '');
    b.style.setProperty('--c', c);
    b.setAttribute('aria-label', 'Farbe ' + (i + 1));
    b.addEventListener('click', () => {
      // nochmal auf die aktive Farbe tippen = Farbe ändern
      if (colorSel[key] === i && typeof ppToggle === 'function') return ppToggle(b);
      colorSel[key] = i;
      store.set('noteColors', colorSel);
      renderColors();
    });
    g.append(b);
  });
  if (key === 'marker') g.append(markerStraightBtn());
  const more = document.createElement('button');
  more.className = 'tool pp-open';
  more.setAttribute('aria-label', 'Farben und Stärke frei wählen');
  more.title = 'Farben und Stärke frei wählen';
  more.addEventListener('click', () => typeof ppToggle === 'function' && ppToggle(more));
  g.append(more);
  if (typeof ppSync === 'function') ppSync();
}

document.querySelectorAll('[data-tool]').forEach((b) =>
  b.addEventListener('click', () => {
    tool = b.dataset.tool;
    if (!['snote', 'lasso', 'select'].includes(tool) && snAddTo) snStopAdd();   // Lasso/Auswahl: weitere Stellen wählen
    if (tool !== 'graph' && graphDraft) { graphDraft = null; graphRender(); }
    if (sel && !['select', 'lasso'].includes(tool)) deselectImage();   // Auswahl würde sonst Tipper abfangen
    if (tool !== 'eraser') store.set('noteTool', tool);
    document.body.dataset.noteTool = tool;
    document.querySelectorAll('[data-tool]').forEach((x) => x.classList.toggle('active', x === b));
    loadToolSize();
    renderSize();
    renderColors();
  })
);

const sizeDot = (sz) => Math.min(18, Math.max(3, 1.5 + 2.6 * Math.pow(sz, 0.75)));
function setSize(v, keepSlot) {
  size = Math.round(v * 100) / 100;
  if (!keepSlot) {
    const k = sizeSlots.indexOf(size);
    if (k >= 0) sizeSel = k;
    else sizeSlots[sizeSel] = size;
  }
  toolSizes[szKey()].sel = sizeSel;
  saveToolSizes();
  renderSize();
}
function renderSize() {
  const g = $('#size-group');
  g.innerHTML = '';
  sizeSlots.forEach((v, k) => {
    const b = document.createElement('button');
    b.className = 'tool size' + (k === sizeSel && v === size ? ' active' : '');
    b.dataset.size = v;
    b.setAttribute('aria-label', 'Stärke ' + String(v).replace('.', ','));
    const d = sizeDot(v);
    b.innerHTML = `<i style="width:${d}px;height:${d}px"></i>`;
    b.addEventListener('click', () => {
      // nochmal auf die aktive Stärke tippen = Stärke frei einstellen
      if (k === sizeSel && v === size && typeof ppToggle === 'function') return ppToggle(b);
      sizeSel = k;
      setSize(v, true);
    });
    g.append(b);
  });
  if (typeof penFavs !== 'undefined') renderFavs();
  if (typeof ppSync === 'function') ppSync();
}

function setFingerDraw(on, auto) {
  fingerDraw = on;
  store.set('fingerDraw', on);
  document.body.classList.toggle('finger-draw', on);
  $('#finger-toggle').classList.toggle('active', on);
  if (auto) toast('Stift erkannt – der Finger scrollt jetzt');
  else toast(on ? 'Finger zeichnet (2 Finger scrollen)' : 'Nur der Stift zeichnet, Finger scrollt');
}
$('#finger-toggle').addEventListener('click', () => setFingerDraw(!fingerDraw));

$('#add-page').addEventListener('click', () => {
  pagesChange(() => note.pages.push(blankPage(note.pages[note.pages.length - 1])));
  pageEls[pageEls.length - 1].wrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

// Auf dem iPad wandelt "Scribble" Pencil-Schrift in Text für das nächste Eingabefeld um –
// Tippen auf die Werkzeugleiste landete so im Titel. Der Titel ist deshalb nur bearbeitbar,
// nachdem man ihn bewusst antippt.
const titleEl = $('#note-title');
titleEl.readOnly = true;
titleEl.addEventListener('click', () => {
  if (!titleEl.readOnly) return;
  titleEl.readOnly = false;
  titleEl.focus();
  titleEl.select();
});
titleEl.addEventListener('blur', () => { titleEl.readOnly = true; });
titleEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') titleEl.blur(); });

$('#note-title').addEventListener('input', (e) => {
  note.title = e.target.value.trim();
  saveNote();
});

// ---------- Notizen verwalten ----------
function newNote() {
  const sp = store.get('paperSp', null);
  return { id: Date.now().toString(36), title: '', paper: store.get('notePaper', 'lines'), ...(sp && typeof sp === 'object' ? { sp: { ...sp } } : {}), pages: [{ strokes: [] }], created: Date.now(), updated: Date.now() };
}

async function openNote(n) {
  commitEditor();
  if (graphDraft) { graphDraft = null; graphRender(); }
  closePageOverview();
  if (snAddTo) snStopAdd();
  closeSnPanel();
  // leere Notizen nicht aufheben
  if (note && note.id !== n.id && isEmpty(note)) {
    cancelSave();
    await noteDb.del(note.id).catch(() => {});
  }
  await noteDb.hydrate(n).catch(() => {});   // Seitenbilder (PDF) dazuholen
  note = n;
  store.set('currentNote', n.id);
  undoStack = [];
  lastEnd = null;
  redoStack = [];
  updateUndoButtons();
  $('#note-title').value = n.title;
  buildPages();
  $('#pages').scrollTop = 0;
  $('#pages').scrollLeft = 0;
  window.dispatchEvent(new CustomEvent('noteopen', { detail: n }));   // z. B. Personenkonstellation (konstellation.js)
}

async function createNote(folder) {
  const n = newNote();
  if (folder) n.folder = folder;
  await noteDb.put(n).catch(() => {});
  await openNote(n);
}

function noteName(n) {
  return n.title || (n.kind === 'kmap' ? (n.kmap && n.kmap.flavor === 'free' ? 'Unbenanntes Schaubild' : 'Unbenannte Konstellation') : n.kind === 'cmp' ? 'Unbenannter Vergleich' : 'Unbenannte Notiz');
}

// Die Übersicht liegt NEBEN der Orbit-Seitenleiste (bzw. über der unteren Leiste auf dem Handy) – wie die anderen Bereiche,
// statt als Vollbild mit „‹ Orbit“. Deshalb nicht modal: Die Seitenleiste bleibt bedienbar.
function libPlace() {
  const sb = document.querySelector('.sidebar');
  const shown = sb && getComputedStyle(sb).display !== 'none';
  const r = shown ? sb.getBoundingClientRect() : null;
  const phone = matchMedia('(max-width: 700px)').matches;
  document.body.style.setProperty('--lib-left', r && !phone ? Math.round(r.right) + 'px' : '0px');
  document.body.style.setProperty('--lib-bottom', r && phone ? Math.max(0, Math.round(innerHeight - r.top)) + 'px' : '0px');
}
function libOpenDlg() {
  const d = $('#notes-dialog');
  document.body.classList.add('lib-open');
  libPlace();
  if (!d.open) d.show();
}
$('#notes-dialog').addEventListener('close', () => document.body.classList.remove('lib-open'));
window.addEventListener('resize', () => { if ($('#notes-dialog').open) libPlace(); });
// anderer Bereich in der Seitenleiste gewählt → Übersicht zu
window.addEventListener('viewchange', (e) => { if (e.detail !== 'notes' && $('#notes-dialog').open) $('#notes-dialog').close(); });
// Esc schließt die Übersicht (wie vorher als Vollbild-Fenster) – aber nur, wenn kein anderes Fenster darüber liegt
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !$('#notes-dialog').open || !libHasNote()) return;
  if ([...document.querySelectorAll('dialog[open]')].some((d) => d.id !== 'notes-dialog')) return;
  if (document.activeElement && /INPUT|TEXTAREA/.test(document.activeElement.tagName) && document.activeElement.value) return;
  $('#notes-dialog').close();
});

let libLoading = false;
async function showNotesList() {
  // Übersicht SOFORT öffnen (mit dem letzten Stand) – sonst blitzt erst die Notiz auf,
  // während die Liste aus dem Speicher geladen wird
  if (!$('#notes-dialog').open) {
    libLoading = !notesCache.length;
    if (folderFilter !== 'all' && !folders.some((f) => f.id === folderFilter)) folderFilter = 'all';
    renderNotesList();
    libOpenDlg();
  }
  let all = [];
  try { all = await noteDb.all(); } catch {}
  libLoading = false;
  if (!note) { notesCache = all; libSortCache(); return renderNotesList(); }
  // Aktuelle Notiz mit ihrem neuesten Stand anzeigen
  all = all.filter((n) => n.id !== note.id);
  if (!isEmpty(note)) all.push(note);
  notesCache = all;
  libSortCache();
  if (folderFilter !== 'all' && !folders.some((f) => f.id === folderFilter)) folderFilter = 'all';
  renderNotesList();
}

// ---------- Ordner ----------
// Ordner stehen in localStorage (noteFolders: [{ id, name }]), jede Notiz merkt sich ihren Ordner (note.folder).
let folders = store.get('noteFolders', []);
let folderFilter = store.get('notesFolder', 'all');
let notesCache = [];
const saveFolders = () => store.set('noteFolders', folders);
const folderName = (id) => (folders.find((f) => f.id === id) || {}).name;
const FOLDER_ICON = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/></svg>';

// ---------- Bibliothek (Übersicht im Vollbild, wie ein Notizbuch-Regal) ----------
let libSort = store.get('notesSort', 'updated');
const libThumbs = new Map();   // id → { u: updated, url }
let libObs = null;
const libDate = (t) => {
  const d = new Date(t), now = new Date();
  const days = Math.floor((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
  if (days === 0) return 'Heute, ' + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  if (days === 1) return 'Gestern';
  return d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
};
function libMeta(n) {
  if (n.kind === 'kmap') return n.kmap && n.kmap.flavor === 'free' ? `${(n.kmap && n.kmap.persons.length) || 0} Kästen` : `${(n.kmap && n.kmap.persons.length) || 0} Personen`;
  if (n.kind === 'cmp') return `${(n.cmp && n.cmp.rows.length) || 0} Kriterien`;
  return n.pages.length === 1 ? '1 Seite' : `${n.pages.length} Seiten`;
}
const libKind = (n) => n.kind === 'kmap' ? (n.kmap && n.kmap.flavor === 'free' ? ['🧩', 'Schaubild'] : ['👥', 'Konstellation']) : n.kind === 'cmp' ? ['⚖️', 'Vergleich'] : null;

// Vorschau zeichnen: normale Notiz = erste Seite, sonst eine kleine Skizze des Inhalts
function libDrawThumb(n, cv) {
  const W = cv.width, H = cv.height, ctx = cv.getContext('2d');
  const s = W / pgW(n.pages && n.pages[0]);
  if (!n.kind) {
    const page = n.pages[0] || { strokes: [] };
    ctx.save();
    ctx.setTransform(s, 0, 0, s, 0, 0);
    drawPaper(ctx, n.paper, pgH(page), page.tpl, pgW(page), paperSp(n.paper, n));
    ctx.restore();
    const ink = () => { ctx.save(); ctx.setTransform(s, 0, 0, s, 0, 0); page.strokes.forEach((st) => drawStroke(ctx, st)); ctx.restore(); };
    if (page.bg && (page.bg.data || page.bg.ref)) {
      return (page.bg.data ? Promise.resolve(page.bg.data) : noteDb.blob(page.bg.ref)).then((bytes) => bytes ? new Promise((res) => {
        const u = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
        const img = new Image();
        img.onload = img.onerror = () => {
          ctx.save(); ctx.setTransform(s, 0, 0, s, 0, 0);
          if (img.naturalWidth) ctx.drawImage(img, page.bg.x, page.bg.y, page.bg.width, page.bg.height);
          ctx.restore();
          URL.revokeObjectURL(u);
          ink(); res();
        };
        img.src = u;
      }) : ink());
    }
    ink();
    return;
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  if (n.kind === 'kmap' && n.kmap && n.kmap.persons.length) {
    const ps = n.kmap.persons.filter((p) => isFinite(p.x) && isFinite(p.y));
    if (!ps.length) return;
    const xs = ps.map((p) => p.x), ys = ps.map((p) => p.y);
    const x0 = Math.min(...xs) - 80, x1 = Math.max(...xs) + 80, y0 = Math.min(...ys) - 50, y1 = Math.max(...ys) + 50;
    const k = Math.min((W - 24) / (x1 - x0), (H - 24) / (y1 - y0), 0.8);
    const ox = (W - (x1 - x0) * k) / 2 - x0 * k, oy = (H - (y1 - y0) * k) / 2 - y0 * k;
    const pos = new Map(ps.map((p) => [p.id, [p.x * k + ox, p.y * k + oy]]));
    ctx.lineWidth = Math.max(1, 2 * k * 2);
    (n.kmap.links || []).forEach((l) => {
      const a = pos.get(l.a), b = pos.get(l.b);
      if (!a || !b) return;
      ctx.strokeStyle = l.color || '#94a3b8';
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    });
    const bw = Math.max(14, 130 * k), bh = Math.max(8, 52 * k);
    ps.forEach((p) => {
      const [x, y] = pos.get(p.id);
      ctx.fillStyle = p.color || '#2563eb';
      ctx.beginPath();
      if (p.shape === 'circle' || p.shape === 'ellipse') ctx.ellipse(x, y, bw / 2, bh / 2, 0, 0, Math.PI * 2);
      else if (ctx.roundRect) ctx.roundRect(x - bw / 2, y - bh / 2, bw, bh, Math.min(6, bh / 3));
      else ctx.rect(x - bw / 2, y - bh / 2, bw, bh);
      ctx.fill();
    });
  } else if (n.kind === 'cmp' && n.cmp) {
    const cols = n.cmp.cols || [], rows = n.cmp.rows || [];
    const pad = W * 0.08, cw = (W - pad * 2) / (cols.length + 1), rh = Math.min(H * 0.09, (H - pad * 2) / (rows.length + 1));
    cols.forEach((c, i) => { ctx.fillStyle = c.color || '#2563eb'; ctx.fillRect(pad + cw * (i + 1) + 2, pad, cw - 4, rh - 4); });
    ctx.fillStyle = '#e5e7eb';
    for (let r = 0; r < rows.length && pad + rh * (r + 2) < H - pad; r++) {
      const y = pad + rh * (r + 1);
      ctx.fillStyle = '#cbd5e1'; ctx.fillRect(pad, y + rh * 0.3, cw * 0.8, rh * 0.25);
      cols.forEach((c, i) => {
        const filled = rows[r].cells && rows[r].cells[c.id];
        ctx.fillStyle = filled ? '#94a3b8' : '#eef2f7';
        ctx.fillRect(pad + cw * (i + 1) + 6, y + rh * 0.3, (cw - 12) * (filled ? 0.85 : 0.5), rh * 0.25);
      });
      ctx.fillStyle = '#e5e7eb'; ctx.fillRect(pad, y + rh - 1, W - pad * 2, 1);
    }
  }
}

async function libThumb(n, img) {
  const hit = libThumbs.get(n.id);
  if (hit && hit.u === n.updated) { img.src = hit.url; return; }
  const cv = document.createElement('canvas');
  cv.width = 300; cv.height = Math.round(300 * PAGE_H / PAGE_W);
  try { await libDrawThumb(n, cv); } catch {}
  const url = cv.toDataURL('image/jpeg', 0.82);
  libThumbs.set(n.id, { u: n.updated, url });
  img.src = url;
}

// kleines Menü (⋯, ＋ Neu, Ordner) unter einem Knopf öffnen
function libPop(menu, anchor) {
  document.querySelectorAll('#notes-dialog .lib-pop').forEach((m) => { if (m !== menu) m.hidden = true; });
  if (!menu.hidden) { menu.hidden = true; return; }
  menu.hidden = false;
  const dlg = $('#notes-dialog').getBoundingClientRect();
  const r = anchor.getBoundingClientRect(), mw = menu.offsetWidth, mh = menu.offsetHeight;
  let x = Math.min(r.right - mw, dlg.width - mw - 8);
  x = Math.max(8, x);
  let y = r.bottom + 6;
  if (y + mh > dlg.height - 8) y = Math.max(8, r.top - mh - 6);
  menu.style.left = x + 'px';
  menu.style.top = y + 'px';
}
const libPopClose = () => document.querySelectorAll('#notes-dialog .lib-pop').forEach((m) => { m.hidden = true; });

function libNoteMenu(n, anchor) {
  const m = $('#lib-note-menu');
  m.innerHTML = '';
  const item = (label, fn, cls) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'menu-item' + (cls ? ' ' + cls : '');
    b.textContent = label;
    b.addEventListener('click', (e) => { e.stopPropagation(); libPopClose(); fn(); });
    m.append(b);
  };
  item('Öffnen', () => libOpen(n));
  item('Umbenennen', () => libRename(n));
  item('In Ordner verschieben …', () => pickFolder(n));
  item('Duplizieren', () => libDuplicate(n));
  item('Löschen', () => libDelete(n), 'danger-text');
  libPop(m, anchor);
}

function libOpen(n) {
  $('#notes-dialog').close();
  if (n.id !== note.id) openNote(n);
}
async function libRename(n) {
  const t = prompt('Neuer Name:', n.title || '');
  if (t == null) return;
  n.title = t.trim().slice(0, 80);
  if (n.id === note.id) { note.title = n.title; $('#note-title').value = n.title; saveNote(); }
  else { n.updated = Date.now(); await noteDb.put(n).catch(() => {}); }
  renderNotesList();
}
async function libDuplicate(n) {
  if (n.id === note.id) saveNote();
  let c;
  try { c = structuredClone(n); } catch { return toast('Kopieren hat nicht geklappt'); }
  c.id = Date.now().toString(36);
  c.title = noteName(n) + ' (Kopie)';
  c.created = c.updated = Date.now();
  delete c.shared;
  await noteDb.put(c).catch(() => {});
  notesCache.unshift(c);
  libSortCache();
  renderNotesList();
  toast('Kopie angelegt');
}
async function libDelete(n) {
  if (!confirm(`„${noteName(n)}“ wirklich löschen?`)) return;
  notesCache = notesCache.filter((x) => x.id !== n.id);
  libThumbs.delete(n.id);
  if (n.id === note.id) {
    cancelSave();
    await noteDb.del(n.id).catch(() => {});
    note = null;
    if (notesCache.length) await openNote(notesCache[0]);
    else await createNote();
  } else {
    await noteDb.del(n.id).catch(() => {});
  }
  renderNotesList();
  toast('Notiz gelöscht');
}

const libHasNote = () => !!(note && !(typeof isEmpty === 'function' && isEmpty(note)));
// Escape ohne Notiz dahinter: nicht auf eine leere Notiz springen
$('#notes-dialog').addEventListener('cancel', (e) => { if (!libHasNote()) e.preventDefault(); });

function libSortCache() {
  const by = { updated: (a, b) => b.updated - a.updated, created: (a, b) => (b.created || 0) - (a.created || 0), name: (a, b) => noteName(a).localeCompare(noteName(b), 'de') };
  notesCache.sort(by[libSort] || by.updated);
}

function renderNotesList() {
  libPopClose();
  const inFolder = folderFilter !== 'all';
  const fname = inFolder ? folderName(folderFilter) : '';
  $('#lib-title').textContent = inFolder ? fname : 'Meine Notizen';
  $('#lib-back').hidden = !inFolder;
  $('#lib-home').hidden = true;      // „‹ Orbit“ braucht es nicht mehr: die Seitenleiste ist daneben
  // ✕ führt zurück zur offenen Notiz – gibt es keine (oder nur eine leere), gibt es auch kein ✕
  $('#lib-close').hidden = !libHasNote();
  $('#lib-folder-btn').hidden = !inFolder;
  $('#lib-sort').value = libSort;
  const q = $('#notes-search').value.trim().toLowerCase();

  // Ordner als Kacheln (nur auf der obersten Ebene und ohne Suche)
  const fgrid = $('#folder-chips');
  fgrid.innerHTML = '';
  const showFolders = !inFolder && !q;
  $('#lib-folders-sec').hidden = !showFolders;
  $('#lib-folder-hint').hidden = folders.length < 2;
  if (showFolders) {
    folders.forEach((f) => {
      const cnt = notesCache.filter((n) => n.folder === f.id).length;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'lib-folder';
      b.innerHTML = '<span class="lib-folder-ico">' + FOLDER_ICON + '</span><b></b><span class="muted"></span>';
      b.querySelector('b').textContent = f.name;
      b.querySelector('.muted').textContent = cnt === 1 ? '1 Notiz' : `${cnt} Notizen`;
      b.dataset.fid = f.id;
      b.addEventListener('click', () => {
        if (performance.now() - fdragEnded < 400) return;      // war gerade ein Ziehen
        folderFilter = f.id; store.set('notesFolder', f.id); $('#lib-body').scrollTop = 0; renderNotesList();
      });
      folderDragInit(b, f);
      fgrid.append(b);
    });
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'lib-folder add';
    add.innerHTML = '<span class="lib-folder-ico">＋</span><b>Neuer Ordner</b>';
    add.addEventListener('click', () => { if (newFolder()) renderNotesList(); });
    fgrid.append(add);
  }

  // Notizen als Kacheln mit Vorschau
  const shown = notesCache.filter((n) => (!inFolder || n.folder === folderFilter) && (!q || noteName(n).toLowerCase().includes(q)));
  $('#lib-notes-h').textContent = q ? `${shown.length} Treffer` : inFolder ? (shown.length === 1 ? '1 Notiz' : `${shown.length} Notizen`) : 'Alle Notizen';
  const grid = $('#notes-list');
  grid.innerHTML = '';
  if (libObs) libObs.disconnect();
  libObs = 'IntersectionObserver' in window ? new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    libObs.unobserve(e.target);
    const n = notesCache.find((x) => x.id === e.target.dataset.id);
    if (n) libThumb(n, e.target.querySelector('img'));
  }), { root: $('#lib-body'), rootMargin: '300px' }) : null;
  if (!shown.length && !libLoading) {
    const p = document.createElement('p');
    p.className = 'lib-empty muted';
    p.textContent = q ? 'Nichts gefunden' : inFolder ? 'Dieser Ordner ist leer – tippe auf „＋ Neu“.' : 'Noch keine Notizen – tippe auf „＋ Neu“.';
    grid.append(p);
  }
  shown.forEach((n) => {
    const card = document.createElement('div');
    card.className = 'lib-note' + (note && n.id === note.id ? ' current' : '') + (n.kind ? ' kind' : '');
    card.dataset.id = n.id;
    card.tabIndex = 0;
    const kind = libKind(n);
    card.innerHTML = '<div class="lib-cover"><img alt=""></div><div class="lib-cap"><div class="lib-cap-text"><b></b><span class="muted"></span></div><button type="button" class="lib-more" aria-label="Optionen">⋯</button></div>';
    if (kind) { const t = document.createElement('span'); t.className = 'lib-badge'; t.textContent = kind[0] + ' ' + kind[1]; card.querySelector('.lib-cover').append(t); }
    if (n.shared) { const t = document.createElement('span'); t.className = 'lib-badge shared'; t.textContent = n.shared.role === 'read' ? '👁 geteilt' : '🔗 geteilt'; card.querySelector('.lib-cover').append(t); }
    else if (n.live && !n.live.gone) { const t = document.createElement('span'); t.className = 'lib-badge live'; t.textContent = n.live.role === 'read' ? '👁 live' : '👥 live'; card.querySelector('.lib-cover').append(t); }
    card.querySelector('b').textContent = noteName(n);
    const f = !inFolder && folderName(n.folder);
    card.querySelector('.muted').textContent = libDate(n.updated) + ' · ' + libMeta(n) + (f ? ' · ' + f : '');
    card.querySelector('.lib-more').addEventListener('click', (e) => { e.stopPropagation(); libNoteMenu(n, e.currentTarget); });
    card.addEventListener('click', () => libOpen(n));
    card.addEventListener('keydown', (e) => { if (e.key === 'Enter') libOpen(n); });
    grid.append(card);
    if (libObs) libObs.observe(card); else libThumb(n, card.querySelector('img'));
  });
}

// ---------- Ordner ziehen: eigene Reihenfolge – oder auf einen anderen Ordner = zusammenführen ----------
// Finger: kurz halten, dann ziehen. Maus/Stift: einfach ziehen. Am Rand eines Ordners loslassen =
// davor/dahinter einsortieren, in der Mitte loslassen = die beiden Ordner zusammenführen.
let fdrag = null, fdragEnded = 0;
function folderDragInit(btn, f) {
  btn.addEventListener('pointerdown', (e) => {
    if (e.button > 0 || fdrag) return;
    const st = { f, btn, id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, on: false, mouse: e.pointerType === 'mouse' };
    fdrag = st;
    if (!st.mouse) st.timer = setTimeout(() => { if (fdrag === st) fdragStart(st); }, 380);
  });
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
}
function fdragStart(st) {
  st.on = true;
  const r = st.btn.getBoundingClientRect();
  st.dx = st.x - r.left; st.dy = st.y - r.top;
  const g = st.btn.cloneNode(true);
  g.className = 'lib-folder fdrag-ghost';
  g.style.width = r.width + 'px';
  g.style.height = r.height + 'px';
  // in das Bibliotheks-Fenster hängen – außerhalb läge die Kopie unter dem Fenster
  $('#notes-dialog').append(g);
  const o = g.getBoundingClientRect();
  st.ox = o.left; st.oy = o.top;
  st.ghost = g;
  st.btn.classList.add('fdrag-src');
  if (navigator.vibrate) navigator.vibrate(10);
  fdragMove(st);
}
function fdragClear() { document.querySelectorAll('.fdrag-merge, .fdrag-before, .fdrag-after').forEach((x) => x.classList.remove('fdrag-merge', 'fdrag-before', 'fdrag-after')); }
function fdragMove(st) {
  st.ghost.style.transform = `translate(${st.x - st.dx - st.ox}px, ${st.y - st.dy - st.oy}px) scale(1.06)`;
  fdragClear();
  st.target = null;
  const el = document.elementFromPoint(st.x, st.y);
  const t = el && el.closest('.lib-folder[data-fid]');
  if (t && t !== st.btn) {
    const r = t.getBoundingClientRect(), fx = (st.x - r.left) / r.width;
    st.target = { el: t, mode: fx < 0.25 ? 'before' : fx > 0.75 ? 'after' : 'merge' };
    t.classList.add('fdrag-' + st.target.mode);
  }
  // am oberen/unteren Rand der Liste mitscrollen
  const body = $('#lib-body'), br = body.getBoundingClientRect();
  if (st.y < br.top + 40) body.scrollTop -= 10; else if (st.y > br.bottom - 40) body.scrollTop += 10;
}
window.addEventListener('pointermove', (e) => {
  const st = fdrag;
  if (!st || e.pointerId !== st.id) return;
  st.x = e.clientX; st.y = e.clientY;
  const moved = Math.hypot(st.x - st.x0, st.y - st.y0);
  if (!st.on) {
    if (st.mouse && moved > 6) fdragStart(st);
    else if (!st.mouse && moved > 10) { clearTimeout(st.timer); fdrag = null; }   // war Scrollen
    return;
  }
  e.preventDefault();
  fdragMove(st);
}, { passive: false });
// während des Ziehens darf die Liste nicht mit dem Finger scrollen
document.addEventListener('touchmove', (e) => { if (fdrag && fdrag.on && e.cancelable) e.preventDefault(); }, { passive: false });
async function fdragEnd(e) {
  const st = fdrag;
  if (!st || e.pointerId !== st.id) return;
  fdrag = null;
  clearTimeout(st.timer);
  if (!st.on) return;
  fdragEnded = performance.now();
  st.ghost.remove();
  st.btn.classList.remove('fdrag-src');
  fdragClear();
  const t = e.type === 'pointerup' && st.target;
  if (!t) return;
  const dst = folders.find((x) => x.id === t.el.dataset.fid);
  if (!dst) return;
  if (t.mode === 'merge') return folderMergeAsk(st.f, dst);
  folders = folders.filter((x) => x !== st.f);
  folders.splice(folders.indexOf(dst) + (t.mode === 'after' ? 1 : 0), 0, st.f);
  saveFolders();
  renderNotesList();
}
window.addEventListener('pointerup', fdragEnd);
window.addEventListener('pointercancel', fdragEnd);

// Zusammenführen: alle Notizen aus „src“ wandern nach „dst“, „src“ verschwindet
async function folderMergeAsk(src, dst) {
  let all = [];
  try { all = await noteDb.all(); } catch {}
  const n = all.filter((x) => x.folder === src.id).length;
  if (!confirm(`„${src.name}“ und „${dst.name}“ zusammenführen?\n\n${n === 1 ? 'Die Notiz' : `Alle ${n} Notizen`} aus „${src.name}“ kommen nach „${dst.name}“, der Ordner „${src.name}“ wird entfernt.`)) return;
  await folderMerge(src, dst, all);
}
async function folderMerge(src, dst, all) {
  const cur = note && note.id;
  let moved = 0;
  for (const n of all) {
    if (n.folder !== src.id) continue;
    moved++;
    if (n.id === cur) continue;
    n.folder = dst.id;
    await noteDb.put(n).catch(() => {});
  }
  if (note && note.folder === src.id) { note.folder = dst.id; saveNote(); }
  notesCache.forEach((n) => { if (n.folder === src.id) n.folder = dst.id; });
  folders = folders.filter((x) => x.id !== src.id);
  saveFolders();
  if (folderFilter === src.id) { folderFilter = dst.id; store.set('notesFolder', dst.id); }
  if (store.get('slFolder', 'all') === src.id) store.set('slFolder', dst.id);
  if (typeof sl !== 'undefined' && sl.folder === src.id) sl.folder = dst.id;
  if ($('#notes-dialog').open) renderNotesList();
  toast(`Zusammengeführt – ${moved === 1 ? '1 Notiz' : moved + ' Notizen'} jetzt in „${dst.name}“`);
}
// über das ⋯-Menü im Ordner: Ziel auswählen
function folderMergePick(src) {
  const box = $('#folder-pick');
  box.innerHTML = '';
  const others = folders.filter((x) => x.id !== src.id);
  if (!others.length) return toast('Es gibt keinen anderen Ordner');
  for (const f of others) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'menu-item';
    b.textContent = f.name;
    b.addEventListener('click', async () => { $('#folder-dialog').close(); await folderMergeAsk(src, f); });
    box.append(b);
  }
  $('#folder-dialog-title').textContent = `„${src.name}“ zusammenführen mit …`;
  $('#folder-dialog').showModal();
}

function newFolder() {
  const name = (prompt('Name des Ordners (z. B. Mathe):') || '').trim().slice(0, 30);
  if (!name) return null;
  const f = { id: 'f' + Date.now().toString(36), name };
  folders.push(f);
  saveFolders();
  return f;
}

async function setNoteFolder(n, id) {
  n.folder = id || undefined;
  if (n.id === note.id) {
    note.folder = n.folder;
    saveNote();
  } else {
    await noteDb.put(n).catch(() => {});
  }
}

// Kleiner Dialog: Ordner für eine Notiz wählen
function pickFolder(n) {
  const box = $('#folder-pick');
  box.innerHTML = '';
  const item = (id, label) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'menu-item' + ((n.folder || '') === id ? ' active' : '');
    b.textContent = label;
    b.addEventListener('click', async () => {
      let target = id;
      if (id === '+') {
        const f = newFolder();
        if (!f) return;
        target = f.id;
      }
      await setNoteFolder(n, target);
      $('#folder-dialog').close();
      if ($('#notes-dialog').open) renderNotesList();
      toast(target ? `In „${folderName(target)}“ verschoben` : 'Aus dem Ordner genommen');
    });
    box.append(b);
  };
  item('', 'Kein Ordner');
  folders.forEach((f) => item(f.id, f.name));
  item('+', '＋ Neuer Ordner …');
  $('#folder-dialog-title').textContent = `„${noteName(n)}“ verschieben`;
  $('#folder-dialog').showModal();
}

$('#notes-search').addEventListener('input', renderNotesList);
// direkt zur Orbit-Übersicht (Startseite)
$('#lib-home').addEventListener('click', () => { $('#notes-dialog').close(); showView('home'); });
$('#lib-back').addEventListener('click', () => { folderFilter = 'all'; store.set('notesFolder', 'all'); renderNotesList(); });
$('#lib-sort').addEventListener('change', (e) => { libSort = e.target.value; store.set('notesSort', libSort); libSortCache(); renderNotesList(); });
$('#lib-new').addEventListener('click', (e) => { e.stopPropagation(); libPop($('#lib-new-menu'), e.currentTarget); });
$('#lib-folder-btn').addEventListener('click', (e) => { e.stopPropagation(); libPop($('#folder-tools'), e.currentTarget); });
$('#lib-new-folder').addEventListener('click', () => { libPopClose(); const f = newFolder(); if (f) { folderFilter = f.id; store.set('notesFolder', f.id); renderNotesList(); } });
$('#notes-dialog').addEventListener('click', (e) => { if (!e.target.closest('.lib-pop')) libPopClose(); });
$('#notes-dialog').addEventListener('close', libPopClose);
$('#lib-body').addEventListener('scroll', libPopClose, { passive: true });
$('#folder-rename').addEventListener('click', () => {
  const f = folders.find((x) => x.id === folderFilter);
  if (!f) return;
  const name = (prompt('Neuer Name:', f.name) || '').trim().slice(0, 30);
  if (!name) return;
  f.name = name;
  saveFolders();
  renderNotesList();
});
$('#folder-merge').addEventListener('click', () => {
  libPopClose();
  const f = folders.find((x) => x.id === folderFilter);
  if (f) folderMergePick(f);
});
$('#folder-delete').addEventListener('click', async () => {
  const f = folders.find((x) => x.id === folderFilter);
  if (!f || !confirm(`Ordner „${f.name}“ löschen? Die Notizen darin bleiben erhalten.`)) return;
  folders = folders.filter((x) => x !== f);
  saveFolders();
  for (const n of notesCache.filter((x) => x.folder === f.id)) await setNoteFolder(n, null);
  folderFilter = 'all';
  store.set('notesFolder', 'all');
  renderNotesList();
});
$('#note-move-folder').addEventListener('click', () => { $('#more-dialog').close(); pickFolder(note); });

$('#note-new').addEventListener('click', () => {
  if (isEmpty(note)) return toast('Diese Notiz ist noch leer');
  createNote(note.folder);
});
$('#notes-dialog-new').addEventListener('click', () => {
  $('#notes-dialog').close();
  const folder = folderFilter !== 'all' ? folderFilter : undefined;
  if (!isEmpty(note)) createNote(folder);
  else if (folder) setNoteFolder(note, folder);
});

// ---------- Mehr-Menü ----------
function renderPaper() {
  document.querySelectorAll('[data-paper]').forEach((b) => b.classList.toggle('active', b.dataset.paper === note.paper));
  const row = $('#paper-sp'), k = note.paper;
  row.hidden = !PAPER_SP[k];
  if (row.hidden) return;
  const d = PAPER_SP[k], inp = $('#paper-sp-in');
  inp.min = String(Math.round(d.min / MM * 10) / 10);
  inp.max = String(Math.round(d.max / MM * 10) / 10);
  if (document.activeElement !== inp) inp.value = String(Math.round(paperSp(k) / MM * 10) / 10);
  $('#paper-sp-def').disabled = !(note.sp && typeof note.sp[k] === 'number');
}

// Eigener Linienabstand (in mm) für das gewählte Papier – gilt für die Notiz und für neue Notizen
function setPaperSp(mm) {
  const k = note.paper, d = PAPER_SP[k];
  if (!d) return;
  const sp = { ...(note.sp || {}) };
  if (mm == null) delete sp[k];
  else {
    const v = Math.max(d.min, Math.min(d.max, mm * MM));
    if (Math.abs(v - d.def) < 0.05) delete sp[k]; else sp[k] = Math.round(v * 10) / 10;
  }
  if (Object.keys(sp).length) note.sp = sp; else delete note.sp;
  store.set('paperSp', note.sp || null);
  renderPaper();
  textRuleChanged();
  note.pages.forEach((_, i) => drawPage(i));
  saveNote();
}
document.querySelectorAll('[data-sp]').forEach((b) => b.addEventListener('click', () => {
  const cur = paperSp(note.paper) / MM;
  setPaperSp(Math.round((cur + Number(b.dataset.sp) * 0.5) * 2) / 2);
}));
$('#paper-sp-in').addEventListener('change', (e) => {
  const v = parseFloat(String(e.target.value).replace(',', '.'));
  if (Number.isFinite(v) && v > 0) setPaperSp(v); else renderPaper();
});
$('#paper-sp-in').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
$('#paper-sp-def').addEventListener('click', () => setPaperSp(null));

function renderShapeToggle() {
  $('#shape-toggle').classList.toggle('active', shapeRecog);
  $('#shape-toggle').setAttribute('aria-pressed', shapeRecog);
}
$('#shape-toggle').addEventListener('click', () => {
  shapeRecog = !shapeRecog;
  store.set('shapeRecog', shapeRecog);
  renderShapeToggle();
  toast(shapeRecog ? 'Formerkennung an: Stift am Ende kurz halten' : 'Formerkennung aus');
});
// Zurück: in die Notiz-Übersicht – direkt in den Ordner der Notiz (wie in Goodnotes)
$('#note-back').addEventListener('click', () => {
  const f = note && note.folder && folders.some((x) => x.id === note.folder) ? note.folder : 'all';
  folderFilter = f;
  store.set('notesFolder', f);
  if ($('#notes-search').value) $('#notes-search').value = '';
  showNotesList();
});
renderShapeToggle();

$('#note-more').addEventListener('click', () => {
  renderPaper();
  $('#more-dialog').showModal();
});

document.querySelectorAll('[data-paper]').forEach((b) =>
  b.addEventListener('click', () => {
    note.paper = b.dataset.paper;
    store.set('notePaper', note.paper);
    renderPaper();
    textRuleChanged();
    note.pages.forEach((_, i) => drawPage(i));
    saveNote();
  })
);

$('#note-rotate-page').addEventListener('click', async () => {
  $('#more-dialog').close();
  const i = viewCenter().page;
  await rotatePage(i, 1);
  toast(`Seite ${i + 1} gedreht – nochmal für weitere 90°, Rückgängig geht`);
});

$('#note-clear-page').addEventListener('click', () => {
  if (!confirm('Alle Seiten dieser Notiz leeren? (Rückgängig geht danach noch)')) return;
  const changes = note.pages
    .map((p, i) => ({ page: i, before: p.strokes.slice(), after: [] }))
    .filter((c) => c.before.length);
  if (!changes.length) return $('#more-dialog').close();
  changes.forEach((c) => { note.pages[c.page].strokes = []; drawPage(c.page); });
  pushHistory(changes);
  saveNote();
  $('#more-dialog').close();
});

$('#note-delete').addEventListener('click', async () => {
  if (!confirm(`„${noteName(note)}“ wirklich löschen?`)) return;
  cancelSave();
  await noteDb.del(note.id).catch(() => {});
  $('#more-dialog').close();
  const rest = (await noteDb.all().catch(() => [])).sort((a, b) => b.updated - a.updated);
  note = null;
  if (rest.length) openNote(rest[0]);
  else createNote();
  toast('Notiz gelöscht');
});

// Export: alle Seiten als PNG – synchron erzeugt, damit iOS das Teilen-Menü erlaubt
function dataUrlToFile(url, name) {
  const bin = atob(url.split(',')[1]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], name, { type: 'image/png' });
}

$('#note-export').addEventListener('click', () => {
  const scale = 1.5;
  const base = (note.title || 'Notiz').replace(/[^\wäöüÄÖÜß -]/g, '').trim() || 'Notiz';
  let pages = note.pages.filter((p) => p.strokes.length);
  if (!pages.length) pages = note.pages.slice(0, 1);
  if (snPdf !== 'off') pages = snExportPages(pages, false);
  const files = pages.map((page, i) => {
    const c = document.createElement('canvas');
    c.width = Math.round(pgW(page) * scale);
    c.height = Math.round(pgH(page) * scale);
    renderPageTo(c.getContext('2d'), page, scale);
    return dataUrlToFile(c.toDataURL('image/png'), `${base}${pages.length > 1 ? ' ' + (i + 1) : ''}.png`);
  });

  shareFiles(files, base);
});

// Export als PDF: echte Vektorgrafik – bleibt z. B. in Goodnotes auch beim Zoomen scharf
function cmdsToPdf(cmds) {
  let out = '', cx = 0, cy = 0, sx = 0, sy = 0;
  for (const c of cmds) {
    if (c[0] === 'M') { out += `${num(c[1])} ${num(c[2])} m\n`; cx = sx = c[1]; cy = sy = c[2]; }
    else if (c[0] === 'L') { out += `${num(c[1])} ${num(c[2])} l\n`; cx = c[1]; cy = c[2]; }
    else if (c[0] === 'Q') {
      // PDF kennt nur kubische Kurven: quadratische umrechnen
      const [, qx, qy, x, y] = c;
      out += `${num(cx + (2 / 3) * (qx - cx))} ${num(cy + (2 / 3) * (qy - cy))} ${num(x + (2 / 3) * (qx - x))} ${num(y + (2 / 3) * (qy - y))} ${num(x)} ${num(y)} c\n`;
      cx = x; cy = y;
    } else if (c[0] === 'C') {
      out += `${num(c[1])} ${num(c[2])} ${num(c[3])} ${num(c[4])} ${num(c[5])} ${num(c[6])} c\n`;
      cx = c[5]; cy = c[6];
    } else { out += 'h\n'; cx = sx; cy = sy; }
  }
  return out;
}

// Text für PDF: Zeichen der Standard-Schrift (WinAnsi) als Oktalcodes, Inhalt bleibt reines ASCII.
// Alles andere (→, ₂, √, π, Emojis …) kann Helvetica nicht – das kommt als kleines Bild ins PDF.
const WIN_ANSI = { 0x20ac: 128, 0x201a: 130, 0x192: 131, 0x201e: 132, 0x2026: 133, 0x2020: 134, 0x2021: 135, 0x2c6: 136, 0x2030: 137, 0x160: 138, 0x2039: 139, 0x152: 140, 0x17d: 142, 0x2018: 145, 0x2019: 146, 0x201c: 147, 0x201d: 148, 0x2022: 149, 0x2013: 150, 0x2014: 151, 0x2dc: 152, 0x2122: 153, 0x161: 154, 0x203a: 155, 0x153: 156, 0x17e: 158, 0x178: 159 };
const pdfCode = (ch) => {
  const code = ch.codePointAt(0);
  return code >= 32 && code < 127 ? code : code >= 160 && code <= 255 ? code : WIN_ANSI[code] || 0;
};
function pdfText(s) {
  let out = '';
  for (const ch of s) {
    const code = pdfCode(ch);
    if (ch === '\\' || ch === '(' || ch === ')') out += '\\' + ch;
    else if (code >= 32 && code < 127) out += ch;
    else out += '\\' + (code || 63).toString(8);
  }
  return out;
}

// Ein Zeichen als Bild (Farbe + Deckkraft-Maske), damit es im PDF genauso aussieht wie am Bildschirm
const GLYPH_PX = 6;   // Pixel je Seiten-Einheit
function glyphImage(ch, r) {
  const fs = r.fs * GLYPH_PX;
  const w = Math.max(1, Math.ceil(measure(ch, fontOf(r, r.fs)) * GLYPH_PX) + 2), h = Math.ceil(fs * 1.35);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.font = fontOf(r, fs);
  ctx.fillStyle = '#000';
  ctx.fillText(ch, 1, fs * 1.05);
  const px = ctx.getImageData(0, 0, w, h).data;
  const alpha = new Uint8Array(w * h), rgb = new Uint8Array(w * h * 3);
  const col = [1, 3, 5].map((i) => parseInt(r.c.slice(i, i + 2), 16));
  for (let i = 0; i < w * h; i++) {
    alpha[i] = px[i * 4 + 3];
    rgb[i * 3] = col[0]; rgb[i * 3 + 1] = col[1]; rgb[i * 3 + 2] = col[2];
  }
  // Platz auf der Seite: links an der Zeichenposition, Grundlinie bei 1,05 · Größe
  return { w, h, rgb, alpha, uw: w / GLYPH_PX, uh: h / GLYPH_PX, top: fs * 1.05 / GLYPH_PX };
}

const pdfColor = (hex) => [1, 3, 5].map((i) => num(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ');

// PDF kennt hier nur JPEG: PNG-Bilder (aus Goodnotes) haben dafür eine JPEG-Fassung s.jpg
const pdfImg = (s) => (imgType(s.data) === 'image/png' && s.jpg instanceof Uint8Array ? s.jpg : s.data);
function buildPdf(pages, paper, sp) {
  const S = 595.28 / PAGE_W;              // A4-Breite in PDF-Punkten (Höhe je Seite)
  const objs = [];                        // Index 0 = Objekt 1
  const add = (body) => { objs.push(body); return objs.length; };
  const catalog = add(null);
  const pagesObj = add(null);
  const gs = add('<< /Type /ExtGState /BM /Multiply >>');
  const fonts = ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique']
    .map((f) => add(`<< /Type /Font /Subtype /Type1 /BaseFont /${f} /Encoding /WinAnsiEncoding >>`));
  const fontRes = fonts.map((f, i) => `/F${i + 1} ${f} 0 R`).join(' ');
  const kids = [];

  pages.forEach((page) => {
    let c = '';
    const xobjs = [];
    const PH = pgH(page), H = num(PH * S);
    const addImage = (data, w, h) => {
      const id = add({ head: `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${data.length} >>`, data });
      xobjs.push(`/Im${xobjs.length + 1} ${id} 0 R`);
      return `/Im${xobjs.length}`;
    };
    if (page.bg && page.bg.data) {
      const bg = page.bg;
      const im = addImage(bg.data, bg.w, bg.h);
      // Bild in PDF-Koordinaten (Ursprung unten links)
      c += `q ${num(bg.width * S)} 0 0 ${num(bg.height * S)} ${num(bg.x * S)} ${num(PH * S - (bg.y + bg.height) * S)} cm ${im} Do Q\n`;
    }
    c += `q\n${S.toFixed(6)} 0 0 ${(-S).toFixed(6)} 0 ${H} cm\n1 J 1 j\n`;
    const tplOn = !page.bg && !!tplList(page.tpl);
    if (tplOn) c += tplPdf(page.tpl);
    if (!page.bg && !page.plain && !tplOn) paperLines(paper, PH, pgW(page), sp).forEach(([color, w, cmds]) => {
      c += `${pdfColor(color)} RG ${w} w\n${cmdsToPdf(cmds)}S\n`;
    });
    if (paper === 'dots' && !page.bg && !page.plain && !tplOn) {
      c += `${pdfColor('#b4b4bb')} rg\n`;
      forEachDot((x, y) => { const d = []; circleCmds(d, x, y, 1.4); c += cmdsToPdf(d); }, PH, pgW(page), sp);
      c += 'f\n';
    }
    page.strokes.forEach((s) => {
      if (s.tool === 'text' || s.tool === 'math') return;   // Text und Formeln kommen weiter unten
      if (s.tool === 'image') {
        // hier ist die y-Achse schon nach unten gedreht → Bild senkrecht spiegeln
        if (s.crop && s.cdata) c += `q ${num(s.w)} 0 0 ${num(-s.h)} ${num(s.x)} ${num(s.y + s.h)} cm ${addImage(s.cdata, s.cpw, s.cph)} Do Q\n`;
        else if (s.crop) {
          // zugeschnitten: auf den Ausschnitt begrenzen, ganzes Bild dahinter
          const f = imageFull(s);
          c += `q ${num(s.x)} ${num(s.y)} ${num(s.w)} ${num(s.h)} re W n q ${num(f.w)} 0 0 ${num(-f.h)} ${num(f.x)} ${num(f.y + f.h)} cm ${addImage(pdfImg(s), s.pw, s.ph)} Do Q Q\n`;
        } else c += `q ${num(s.w)} 0 0 ${num(-s.h)} ${num(s.x)} ${num(s.y + s.h)} cm ${addImage(pdfImg(s), s.pw, s.ph)} Do Q\n`;
        return;
      }
      if (s.tool === 'marker') {
        c += `q /GS1 gs ${pdfColor(s.color)} RG ${num(strokeWidth(s))} w\n${cmdsToPdf(markerCmds(s))}S Q\n`;
      } else {
        const { outline, dots } = penCmds(s);
        c += `${pdfColor(s.color)} rg\n${cmdsToPdf(outline)}f\n`;
        if (dots.length) c += `${cmdsToPdf(dots)}f\n`;
      }
    });
    c += 'Q\n';
    const Y = (y) => num(PH * S - y * S);      // Seiten-Einheit → PDF (Ursprung unten)
    // Ein Stück Text: normale Zeichen als PDF-Text, andere (→, π, ₂ …) als kleines Bild
    const pdfRun = (r, text, x, y) => {
      const font = '/F' + (1 + (r.b ? 1 : 0) + (r.i ? 2 : 0));
      let buf = '';
      const flush = () => {
        if (!buf) return;
        c += `BT ${font} ${num(r.fs * S)} Tf ${pdfColor(r.c)} rg 1 0 0 1 ${num(x * S)} ${Y(y)} Tm (${pdfText(buf)}) Tj ET\n`;
        x += measure(buf, fontOf(r, r.fs));
        buf = '';
      };
      for (const ch of text) {
        if (pdfCode(ch) || ch === ' ') { buf += ch; continue; }
        flush();
        const g = glyphImage(ch, r);
        const mask = add({ head: `<< /Type /XObject /Subtype /Image /Width ${g.w} /Height ${g.h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${g.alpha.length} >>`, data: g.alpha });
        const id = add({ head: `<< /Type /XObject /Subtype /Image /Width ${g.w} /Height ${g.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /SMask ${mask} 0 R /Length ${g.rgb.length} >>`, data: g.rgb });
        xobjs.push(`/Im${xobjs.length + 1} ${id} 0 R`);
        c += `q ${num(g.uw * S)} 0 0 ${num(g.uh * S)} ${num((x - 1 / GLYPH_PX) * S)} ${Y(y - g.top + g.uh)} cm /Im${xobjs.length} Do Q\n`;
        x += measure(ch, fontOf(r, r.fs));
      }
      flush();
    };
    page.strokes.filter((s) => s.tool === 'math').forEach((s) => {
      const m = mathLayout(s), ox = s.x, by = s.y + m.a;
      for (const o of m.ops) {
        if (o.k === 't') pdfRun({ fs: o.fs, i: o.i, c: s.color }, o.s, ox + o.x, by + o.y);
        else {
          let d = '';
          for (let j = 0; j < o.pts.length; j += 2) d += `${num((ox + o.pts[j]) * S)} ${Y(by + o.pts[j + 1])} ${j ? 'l' : 'm'} `;
          c += `q ${pdfColor(s.color)} RG ${num(o.lw * S)} w 1 J 1 j ${d}S Q\n`;
        }
      }
    });
    page.strokes.filter((t) => t.tool === 'text').forEach((t) => {
      if (t.bg || t.border) {
        const b = textBox(t);
        c += `q ${t.bg ? pdfColor(t.bg) + ' rg ' : ''}${t.border ? pdfColor(t.color) + ' RG ' + num(1.5 * S) + ' w ' : ''}${num(b.x * S)} ${Y(b.y + b.h)} ${num(b.w * S)} ${num(b.h * S)} re ${t.bg && t.border ? 'B' : t.bg ? 'f' : 'S'} Q\n`;
      }
      for (const line of layoutText(t).lines) {
        for (const r of line.runs) {
          pdfRun(r, r.text, r.x, line.y);
          if (r.o) { const fo = r.fs * OZ_K, ow = measure(r.o, fontOf({}, fo)); pdfRun({ fs: fo, c: r.c }, r.o, r.x + (r.w - ow) / 2, line.y - r.fs * 0.95); }
          if (r.u) c += `${pdfColor(r.c)} rg ${num(r.x * S)} ${Y(line.y + r.fs * 0.18)} ${num(r.w * S)} ${num(r.fs * 0.06 * S)} re f\n`;
        }
      }
    });
    const content = add(`<< /Length ${c.length} >>\nstream\n${c}endstream`);
    const res = xobjs.length ? ` /XObject << ${xobjs.join(' ')} >>` : '';
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${num(pgW(page) * S)} ${H}] /Resources << /ExtGState << /GS1 ${gs} 0 R >> /Font << ${fontRes} >>${res} >> /Contents ${content} 0 R >>`));
  });
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;

  // Zusammenbauen als Bytes – Text ist reines ASCII, Bilder sind binär
  const enc = new TextEncoder();
  const chunks = [];
  let size = 0;
  const put = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; chunks.push(b); size += b.length; };
  put('%PDF-1.4\n');
  const offsets = [];
  objs.forEach((body, i) => {
    offsets.push(size);
    if (typeof body === 'string') {
      put(`${i + 1} 0 obj\n${body}\nendobj\n`);
    } else {
      put(`${i + 1} 0 obj\n${body.head}\nstream\n`);
      put(body.data);
      put('\nendstream\nendobj\n');
    }
  });
  const xref = size;
  let tail = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  offsets.forEach((o) => { tail += String(o).padStart(10, '0') + ' 00000 n \n'; });
  tail += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  put(tail);
  return new Blob(chunks, { type: 'application/pdf' });
}

// Teilen (iPad) bzw. Speichern (Surface/Windows). Auf Windows meldet der Browser zwar
// „kann teilen“, das Teilen-Fenster tut in der installierten App aber oft nichts – dort speichern.
function downloadFiles(files) {
  files.forEach((f, i) => setTimeout(() => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    a.style.display = 'none';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }, i * 300));
  toast(files.length > 1 ? `${files.length} Dateien werden heruntergeladen` : `„${files[0].name}“ wird heruntergeladen`);
}

async function saveFiles(files) {
  // Ein Datei: „Speichern unter“ (Edge/Chrome), sonst normaler Download
  if (files.length === 1 && window.showSaveFilePicker) {
    const f = files[0], ext = f.name.slice(f.name.lastIndexOf('.'));
    try {
      const h = await showSaveFilePicker({ suggestedName: f.name, types: [{ description: ext === '.pdf' ? 'PDF' : 'Bild', accept: { [f.type]: [ext] } }] });
      const w = await h.createWritable();
      await w.write(f);
      await w.close();
      return toast(`Gespeichert: ${h.name}`);
    } catch (err) {
      if (err && err.name === 'AbortError') return;      // abgebrochen
    }
  }
  downloadFiles(files);
}

function shareFiles(files, title) {
  $('#more-dialog').close();
  if (!IS_IOS) return saveFiles(files);
  if (navigator.canShare && navigator.canShare({ files })) {
    navigator.share({ files, title }).catch((err) => { if (!err || err.name !== 'AbortError') downloadFiles(files); });
  } else downloadFiles(files);
}

$('#note-export-pdf').addEventListener('click', () => {
  const base = (note.title || 'Notiz').replace(/[^\wäöüÄÖÜß -]/g, '').trim() || 'Notiz';
  let pages = note.pages.filter((p) => p.strokes.length || p.bg || (p.notes && p.notes.length));
  if (!pages.length) pages = note.pages.slice(0, 1);
  if (snPdf !== 'off') pages = snExportPages(pages, snPdf !== 'marks');
  const file = new File([buildPdf(pages, note.paper, paperSp(note.paper))], base + '.pdf', { type: 'application/pdf' });
  shareFiles([file], base);
});

// ---------- Import: PDF und Bilder ----------
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/';
const IMPORT_WIDTH = 1600;       // Pixelbreite, in der importierte Seiten gespeichert werden
const MAX_IMPORT_PAGES = MAX_PAGES;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Laden fehlgeschlagen'));
    document.head.append(s);
  });
}

async function pdfLib() {
  if (!window.pdfjsLib) {
    await loadScript(PDFJS + 'pdf.min.js');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
  }
  return window.pdfjsLib;
}

// Bild so auf die A4-Seite setzen, dass es ganz draufpasst (oben bündig)
function placeOnPage(w, h) {
  const ratio = h / w;
  if (ratio <= PAGE_H / PAGE_W) return { x: 0, y: 0, width: PAGE_W, height: PAGE_W * ratio };
  const width = PAGE_H / ratio;
  return { x: (PAGE_W - width) / 2, y: 0, width, height: PAGE_H };
}

async function canvasToBg(canvas, q = 0.88) {
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', q));
  const data = new Uint8Array(await blob.arrayBuffer());
  return { data, w: canvas.width, h: canvas.height, ...placeOnPage(canvas.width, canvas.height) };
}

async function imageFileToBg(file) {
  const c = await imageFileToCanvas(file, IMPORT_WIDTH, Infinity);
  return canvasToBg(c);
}

// Bild-Datei auf eine Zeichenfläche bringen (verkleinert, durchsichtige Stellen weiß)
async function imageFileToCanvas(file, maxW, maxH) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';                 // durchsichtige PNGs auf weißem Papier
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// PDF-Seiten als Bilder rendern (höchstens `max` Seiten). own = Seiten im Format der PDF
// (für „PDF als neue Notiz“): jede Seite ist so hoch wie ihre PDF-Seite, das Bild füllt sie ganz.
async function pdfPages(file, max, own = false) {
  toast('PDF wird geladen …');
  let lib;
  try { lib = await pdfLib(); } catch {
    toast('PDF-Import braucht beim ersten Mal Internet');
    return null;
  }
  const pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const count = Math.min(pdf.numPages, max);
  const pages = [];
  // Bücher: etwas kleinere Bilder, damit 300 Seiten nicht zu viel Platz brauchen
  const pxW = count > 40 ? 1300 : IMPORT_WIDTH;
  for (let i = 1; i <= count; i++) {
    toast(`Seite ${i} von ${count} …`);
    const page = await pdf.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: pxW / base.width });
    const c = document.createElement('canvas');
    c.width = Math.round(viewport.width);
    c.height = Math.round(viewport.height);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    const bg = await canvasToBg(c, count > 40 ? 0.82 : 0.88);
    if (own) {
      const h = Math.round((PAGE_W * c.height) / c.width);
      pages.push({ strokes: [], h, bg: { ...bg, x: 0, y: 0, width: PAGE_W, height: h } });
    } else pages.push({ strokes: [], bg });
    page.cleanup && page.cleanup();
    c.width = c.height = 0;          // Speicher sofort freigeben (iPad)
  }
  pdf.destroy && pdf.destroy();
  return { pages, total: pdf.numPages };
}

const pagesMsg = (n, total) => (total > n ? `Eingefügt (nur ${n} von ${total} Seiten – mehr passen nicht)` : `${n} ${n === 1 ? 'Seite' : 'Seiten'} eingefügt`);

// PDF als neue Notiz
async function importPdf(file) {
  const r = await pdfPages(file, MAX_IMPORT_PAGES, true);
  if (!r) return;
  const n = newNote();
  n.title = file.name.replace(/\.pdf$/i, '').slice(0, 60);
  n.paper = 'blank';          // nur die PDF – keine Linien/Kästchen
  n.folder = note && note.folder;
  n.pages = r.pages;
  await noteDb.put(n);
  await openNote(n);
  toast(pagesMsg(r.pages.length, r.total));
}

// Seiten hinter der gerade sichtbaren Seite einfügen (eine leere Notiz wird ersetzt)
function insertPages(pages, title) {
  const insertBefore = snapPages();
  if (isEmpty(note)) {
    note.pages = pages;
    if (!note.title && title) { note.title = title.slice(0, 40); $('#note-title').value = note.title; }
  } else {
    const at = viewCenter().page + 1;
    note.pages.splice(at, 0, ...pages);
  }
  pushHistory([{ pages: true, before: insertBefore, after: snapPages() }]);
  buildPages();
  saveNote();
  const first = note.pages.indexOf(pages[0]);
  if (pageEls[first]) pageEls[first].wrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function insertPdfPages(file) {
  const room = MAX_PAGES - (isEmpty(note) ? 0 : note.pages.length);
  if (room <= 0) return toast('Diese Notiz hat schon die maximale Seitenzahl');
  const r = await pdfPages(file, room);
  if (!r) return;
  insertPages(r.pages, file.name.replace(/\.pdf$/i, ''));
  toast(pagesMsg(r.pages.length, r.total));
}

async function importImage(file) {
  if (!isEmpty(note) && note.pages.length >= MAX_PAGES) return toast('Diese Notiz hat schon die maximale Seitenzahl');
  const bg = await imageFileToBg(file);
  insertPages([{ strokes: [], bg }]);
  toast('Bild als Seite eingefügt');
}

// "Als Seiten einfügen" (in diese Notiz) oder "Als neue Notiz"
let importAsNote = false;
$('#note-import').addEventListener('click', () => { importAsNote = false; $('#import-file').click(); });
$('#note-import-new').addEventListener('click', () => { importAsNote = true; $('#import-file').click(); });
$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  $('#more-dialog').close();
  if (!file) return;
  const name = file.name.toLowerCase();
  try {
    if (name.endsWith('.orbit') && typeof pkImportFile === 'function') {
      await pkImportFile(file);
    } else if (name.endsWith('.goodnotes')) {
      try { await importGoodnotes(file, importAsNote); } catch (err) {
        console.error(err);
        alert('Diese Goodnotes-Datei ließ sich nicht lesen' + (err && err.message ? ` (${err.message})` : '') + '.\n\nAusweg: In Goodnotes Teilen → Exportieren → PDF und die PDF hier importieren.');
      }
    } else if (file.type === 'application/pdf' || name.endsWith('.pdf')) {
      await (importAsNote ? importPdf(file) : insertPdfPages(file));
    } else if (file.type.startsWith('image/') || /\.(png|jpe?g|heic|gif|webp)$/.test(name)) {
      await importImage(file);
    } else {
      toast('Dieses Dateiformat wird nicht unterstützt');
    }
  } catch (err) {
    toast('Import fehlgeschlagen');
    console.error(err);
  }
});

// ---------- Bild als Element einfügen, verschieben, skalieren ----------
// Anders als "Importieren" (Bild wird eine eigene Seite) landet das Bild hier frei auf der
// aktuellen Seite – wie in Goodnotes. Danach ist es ausgewählt: ziehen = verschieben,
// Ecken = größer/kleiner. Später wieder auswählen mit dem Auswahl-Werkzeug.
const ELEMENT_MAX_PX = 1600;
let sel = null;        // { page, items, box }
let selDrag = null;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Seite und Punkt in der Mitte des sichtbaren Bereichs
function viewCenter() {
  const r = pagesBox.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let best = 0, bestD = Infinity;
  pageEls.forEach((pe, i) => {
    const b = pe.svg.getBoundingClientRect();
    const d = cy < b.top ? b.top - cy : cy > b.bottom ? cy - b.bottom : 0;
    if (d < bestD) { bestD = d; best = i; }
  });
  const b = pageEls[best].svg.getBoundingClientRect();
  const U = pageWi(best);
  return { page: best, x: clamp(((cx - b.left) / b.width) * U, 0, U), y: clamp(((cy - b.top) / b.width) * U, 0, pageHi(best)) };
}

async function insertImageElement(file, at) {
  if (!note) return;
  commitEditor();
  const c = await imageFileToCanvas(file, ELEMENT_MAX_PX, ELEMENT_MAX_PX);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
  const data = new Uint8Array(await blob.arrayBuffer());
  const pos = at || viewCenter();
  let w = 500, h = (w * c.height) / c.width;
  if (h > 600) { h = 600; w = (h * c.width) / c.height; }
  const s = {
    tool: 'image',
    x: clamp(pos.x - w / 2, 0, pageWi(pos.page) - w),
    y: clamp(pos.y - h / 2, 0, Math.max(0, pageHi(pos.page) - h)),
    w, h, data, pw: c.width, ph: c.height
  };
  const page = note.pages[pos.page];
  const before = page.strokes.slice();
  page.strokes.push(s);
  pushHistory([{ page: pos.page, before, after: page.strokes.slice() }]);
  drawPage(pos.page);
  saveNote();
  selectImage(pos.page, s);
}

// ---------- Auswahl (Bilder, Striche, Text) ----------
// Gemeinsam für das Auswahl-Werkzeug (antippen) und das Lasso (einkreisen):
// ziehen = verschieben, Ecken = größer/kleiner, Menü: Löschen, Duplizieren, Farbe.
function itemAt(i, x, y) {
  const list = note.pages[i].strokes;
  for (let k = list.length - 1; k >= 0; k--) {
    const s = list[k];
    if (s.tool === 'image' ? x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h : strokeHit(s, x, y, 6)) return k;
  }
  return -1;
}

function itemBounds(s) {
  if (s.tool === 'image') return [s.x, s.y, s.x + s.w, s.y + s.h];
  if (s.tool === 'text') { const b = textBox(s); return [b.x, b.y, b.x + b.w, b.y + b.h]; }
  if (s.tool === 'math') return mathBounds(s);
  const p = s.pts, r = strokeWidth(s) / 2 + 2;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]);
    y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]);
  }
  return [x0 - r, y0 - r, x1 + r, y1 + r];
}

function selBounds(items) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  items.forEach((s) => {
    const q = itemBounds(s);
    b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]);
    b[2] = Math.max(b[2], q[2]); b[3] = Math.max(b[3], q[3]);
  });
  return { x: b[0], y: b[1], w: Math.max(1, b[2] - b[0]), h: Math.max(1, b[3] - b[1]) };
}

// Element verschieben/skalieren: Punkt p → n + (p - o) · k
function transformItem(s, k, ox, oy, nx, ny) {
  const tx = (x) => nx + (x - ox) * k, ty = (y) => ny + (y - oy) * k;
  if (s.tool === 'image') return { ...s, x: tx(s.x), y: ty(s.y), w: s.w * k, h: s.h * k };
  if (s.tool === 'text') return { ...s, x: tx(s.x), y: ty(s.y), w: s.w * k, size: s.size * k };
  if (s.tool === 'math') return { ...s, x: tx(s.x), y: ty(s.y), size: s.size * k };
  const p = s.pts.slice();
  for (let i = 0; i < p.length; i += 3) {
    p[i] = Math.round(tx(p[i]) * 10) / 10;
    p[i + 1] = Math.round(ty(p[i + 1]) * 10) / 10;
  }
  const out = { ...s, pts: p, size: s.size * k };
  if (s.csys) { const c = s.csys; out.csys = { ...c, ox: tx(c.ox), oy: ty(c.oy), U: c.U * k, x0: tx(c.x0), x1: tx(c.x1), y0: ty(c.y0), y1: ty(c.y1) }; }
  return out;
}

function selectItems(i, items, coord) {
  deselectImage();
  if (!items.length) return;
  const box = document.createElement('div');
  box.className = 'img-sel' + (coord ? ' coord' : '');
  const colors = items.some((s) => s.tool === 'pen' || s.tool === 'text' || s.tool === 'math')
    ? '<span class="sel-colors">' + PEN_COLORS.map((c) => `<button type="button" data-color="${c}" style="--c:${c}" aria-label="Farbe"></button>`).join('') + '</span>'
    : '';
  box.innerHTML = '<i data-h="nw"></i><i data-h="ne"></i><i data-h="sw"></i><i data-h="se"></i>' +
    '<div class="img-sel-menu"><button type="button" data-act="del">Löschen</button>' +
    '<button type="button" data-act="dup">Duplizieren</button>' + (items.length === 1 && items[0].tool === 'image' ? '<button type="button" data-act="crop">Zuschneiden</button>' : '') + '<button type="button" data-act="sn">Side Note</button>' + colors + (coord ? coordMenu() : '') + '</div>';
  pageEls[i].wrap.append(box);
  sel = { page: i, items, box, coord };
  placeSelection();
  box.addEventListener('pointerdown', selDown);
  box.addEventListener('pointermove', selMove);
  box.addEventListener('pointerup', selUp);
  box.addEventListener('pointercancel', selUp);
  box.querySelector('[data-act="del"]').addEventListener('click', deleteSelected);
  box.querySelector('[data-act="dup"]').addEventListener('click', duplicateSelected);
  box.querySelector('[data-act="sn"]').addEventListener('click', snFromSelection);
  const cb = box.querySelector('[data-act="crop"]');
  // immer das aktuelle Bild der Auswahl nehmen – nach Verschieben/Skalieren ist es ein neues Objekt
  if (cb) {
    // auch beim Loslassen auslösen – direkt nach dem Verschieben geht der Klick sonst manchmal verloren
    let fired = 0;
    const go = () => { if (performance.now() - fired < 600) return; fired = performance.now(); if (sel && typeof cropStart === 'function') cropStart(sel.page, sel.items[0]); };
    cb.addEventListener('pointerup', (e) => { e.stopPropagation(); go(); });
    cb.addEventListener('click', go);
  }
  box.querySelectorAll('[data-color]').forEach((b) => b.addEventListener('click', () => recolorSelected(b.dataset.color)));
  if (typeof hwSelMenu === 'function') hwSelMenu(box, items);     // Handschrift-Werkzeuge (Entwickler-Tools)
  box.querySelectorAll('[data-quad]').forEach((b) => b.addEventListener('click', () => coordOption('quad', Number(b.dataset.quad))));
  box.querySelectorAll('[data-unit]').forEach((b) => b.addEventListener('click', () => coordOption('unit', Number(b.dataset.unit))));
}
const selectImage = (i, s) => selectItems(i, [s]);

function placeSelection() {
  const { items, box } = sel;
  const b = selBounds(items);
  Object.assign(box.style, {
    left: (b.x / pageWi(sel.page)) * 100 + '%',
    top: (b.y / pageHi(sel.page)) * 100 + '%',
    width: (b.w / pageWi(sel.page)) * 100 + '%',
    height: (b.h / pageHi(sel.page)) * 100 + '%'
  });
  box.classList.toggle('menu-below', b.y < 70);
}

function deselectImage() {
  if (!sel) return;
  sel.box.remove();
  sel = null;
  selDrag = null;
}

// Änderung an der Auswahl als ein Schritt für "Rückgängig"
function changeSelection(fn) {
  const page = sel.page;
  const before = note.pages[page].strokes.slice();
  const items = fn(note.pages[page]);
  pushHistory([{ page, before, after: note.pages[page].strokes.slice() }]);
  drawPage(page);
  saveNote();
  if (items) selectItems(page, items);
  else deselectImage();
}

function deleteSelected() {
  if (!sel) return;
  if (!confirmTextDelete(sel.items)) return;
  const gone = new Set(sel.items);
  changeSelection((pg) => { pg.strokes = pg.strokes.filter((s) => !gone.has(s)); return null; });
}

function duplicateSelected() {
  if (!sel) return;
  const copies = sel.items.map((s) => { const { sn, ...c } = transformItem(s, 1, 0, 0, 20, 20); return c; });
  changeSelection((pg) => { pg.strokes.push(...copies); return copies; });
}

function recolorSelected(color) {
  if (!sel) return;
  const recolor = (s) => s.tool === 'pen' || s.tool === 'math' ? { ...s, color }
    : s.tool === 'text' ? { ...s, color, paras: s.paras && s.paras.map((p) => ({ ...p, spans: p.spans.map(({ c, ...sp }) => sp) })) } : s;
  const map = new Map(sel.items.map((s) => [s, recolor(s)]));
  changeSelection((pg) => { pg.strokes = pg.strokes.map((s) => map.get(s) || s); return [...map.values()]; });
}

function selDown(e) {
  if (!sel || (e.target.closest && e.target.closest('button'))) return;
  if (e.pointerType === 'touch' && touchIsPalm(e.width, e.height)) return;     // Handballen
  e.preventDefault();
  e.stopPropagation();
  try { sel.box.setPointerCapture(e.pointerId); } catch {}
  const rect = pageEls[sel.page].svg.getBoundingClientRect();
  const list = note.pages[sel.page].strokes;
  selDrag = {
    id: e.pointerId,
    handle: (e.target.dataset && e.target.dataset.h) || null,
    rect,
    x0: ((e.clientX - rect.left) / rect.width) * pageWi(sel.page),
    y0: ((e.clientY - rect.top) / rect.width) * pageWi(sel.page),
    orig: sel.items.slice(),
    idx: sel.items.map((s) => list.indexOf(s)),
    b: selBounds(sel.items),
    before: list.slice(),
    moved: false
  };
}

function selMove(e) {
  const d = selDrag;
  if (!d || e.pointerId !== d.id) return;
  e.preventDefault();
  e.stopPropagation();
  const U = pageWi(sel.page);
  const x = ((e.clientX - d.rect.left) / d.rect.width) * U;
  const y = ((e.clientY - d.rect.top) / d.rect.width) * U;
  if (!d.moved && Math.hypot(x - d.x0, y - d.y0) < 2) return;
  d.moved = true;
  const B = d.b;
  let k = 1, nx, ny;
  if (!d.handle) {
    nx = clamp(B.x + x - d.x0, -B.w * 0.8, U - B.w * 0.2);
    ny = clamp(B.y + y - d.y0, -B.h * 0.8, pageHi(sel.page) - B.h * 0.2);
    if (sel.coord) {
      nx = B.x + snapGrid(nx - B.x);
      ny = B.y + snapGrid(ny - B.y);
      d.shift = [nx - B.x, ny - B.y];
    }
  } else {
    // gegenüberliegende Ecke bleibt stehen, Seitenverhältnis bleibt gleich
    const east = d.handle.includes('e'), south = d.handle.includes('s');
    const ax = east ? B.x : B.x + B.w, ay = south ? B.y : B.y + B.h;
    const ratio = B.h / B.w;
    const w = clamp(Math.max(Math.abs(x - ax), Math.abs(y - ay) / ratio), 20, 3 * U);
    k = w / B.w;
    nx = east ? ax : ax - w;
    ny = south ? ay : ay - B.h * k;
  }
  const list = note.pages[sel.page].strokes;
  if (d.idx.some((j, n) => list[j] !== sel.items[n])) return deselectImage();
  sel.items = d.orig.map((s, n) => (list[d.idx[n]] = transformItem(s, k, B.x, B.y, nx, ny)));
  drawPage(sel.page);
}

function selUp(e) {
  const d = selDrag;
  if (!d || e.pointerId !== d.id) return;
  e.stopPropagation();
  selDrag = null;
  if (d.moved) {
    pushHistory([{ page: sel.page, before: d.before, after: note.pages[sel.page].strokes.slice() }]);
    saveNote();
    if (sel.coord && d.shift) {
      const r = sel.coord.rect, [sx, sy] = d.shift;
      sel.coord = { rect: { x0: r.x0 + sx, y0: r.y0 + sy, x1: r.x1 + sx, y1: r.y1 + sy } };
    }
  }
}

// ---------- Lasso ----------
let lasso = null;     // { id, page, rect, pts: [x, y, …] }

function lassoPoint(e) {
  const U = pageWi(lasso.page);
  return [((e.clientX - lasso.rect.left) / lasso.rect.width) * U, ((e.clientY - lasso.rect.top) / lasso.rect.width) * U];
}

function lassoDown(e, canvas) {
  e.preventDefault();
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  const i = Number(canvas.dataset.page);
  lasso = { id: e.pointerId, page: i, rect: canvas.getBoundingClientRect(), pts: [] };
  lasso.pts.push(...lassoPoint(e));
  const live = pageEls[i].live;
  for (const a of ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'style']) live.removeAttribute(a);
  live.setAttribute('fill', 'rgba(37, 99, 235, .06)');
  live.setAttribute('stroke', '#2563eb');
  live.setAttribute('stroke-width', '1.5');
  live.setAttribute('stroke-dasharray', '6 5');
}

function lassoMove(e) {
  e.preventDefault();
  const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  for (const ev of events.length ? events : [e]) {
    const [x, y] = lassoPoint(ev), p = lasso.pts, n = p.length;
    if (Math.hypot(x - p[n - 2], y - p[n - 1]) >= 3) p.push(x, y);
  }
  let d = '';
  for (let i = 0; i < lasso.pts.length; i += 2) d += (i ? 'L' : 'M') + num(lasso.pts[i]) + ' ' + num(lasso.pts[i + 1]);
  pageEls[lasso.page].live.setAttribute('d', d + 'Z');
}

function inPoly(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function lassoUp(e) {
  const l = lasso;
  lasso = null;
  const live = pageEls[l.page].live;
  live.removeAttribute('d');
  live.removeAttribute('stroke-dasharray');
  if (e.type === 'pointercancel' || l.pts.length < 6) return;
  // Strich gehört dazu, wenn mindestens die Hälfte seiner Punkte im Lasso liegt;
  // Text und Bilder, wenn ihre Mitte drin liegt
  const items = note.pages[l.page].strokes.filter((s) => {
    if (!lassoKinds[s.tool === 'image' ? 'img' : s.tool === 'text' || s.tool === 'math' ? 'txt' : 'ink']) return false;   // Lasso-Optionen
    if (s.tool === 'image' || s.tool === 'text' || s.tool === 'math') {
      const b = itemBounds(s);
      return inPoly(l.pts, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
    }
    let hit = 0;
    for (let i = 0; i < s.pts.length; i += 3) if (inPoly(l.pts, s.pts[i], s.pts[i + 1])) hit++;
    return hit * 3 >= s.pts.length / 2;
  });
  if (items.length) selectItems(l.page, items);
}

// Bild-Knopf in der Werkzeugleiste
$('#image-insert').addEventListener('click', () => $('#image-file').click());
$('#note-insert-image').addEventListener('click', () => { $('#more-dialog').close(); $('#image-file').click(); });
$('#image-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try { await insertImageElement(file); } catch (err) { toast('Bild konnte nicht eingefügt werden'); console.error(err); }
});

// Einfügen aus der Zwischenablage (Strg+V / iPad: Einsetzen)
document.addEventListener('paste', async (e) => {
  if (document.body.dataset.view !== 'notes' || !note) return;
  const files = [...(e.clipboardData ? e.clipboardData.files : [])].filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;          // Text normal einfügen lassen
  e.preventDefault();
  for (const f of files) {
    try { await insertImageElement(f); } catch { toast('Bild konnte nicht eingefügt werden'); }
  }
});

// ---------- Bilder hineinziehen (Drag & Drop) ----------
// iPad: aus Fotos, Dateien, Safari (Split View / Slide Over); Surface/PC: aus dem Explorer.
// Abgelegt wird an der Stelle unter dem Finger, mehrere Bilder leicht versetzt.
const IMG_EXT = /\.(jpe?g|png|gif|webp|heic|heif|bmp|avif|tiff?)$/i;
const isImageFile = (f) => (f.type && f.type.startsWith('image/')) || IMG_EXT.test(f.name || '');
const dragHasFiles = (dt) => !!dt && ([...(dt.types || [])].some((t) => t === 'Files' || t === 'text/uri-list' || t.startsWith('image/')));
const canDropHere = () => document.body.dataset.view === 'notes' && note && !note.kind && !(typeof shRO === 'function' && shRO());

// Dateien aus einem Drop holen – je nach Browser stecken sie in files oder nur in items
async function droppedFiles(dt) {
  let files = [...(dt.files || [])];
  if (!files.length && dt.items) files = [...dt.items].filter((it) => it.kind === 'file').map((it) => it.getAsFile()).filter(Boolean);
  if (files.length) return files;
  // Bild aus dem Web (z. B. aus Safari gezogen): nur möglich, wenn die Seite es erlaubt
  const url = (dt.getData('text/uri-list') || dt.getData('text/plain') || '').split('\n').find((l) => /^(https?:|data:image)/.test(l.trim()));
  if (!url) return [];
  try {
    const r = await fetch(url.trim());
    const blob = await r.blob();
    if (!blob.type.startsWith('image/')) return [];
    return [new File([blob], 'bild', { type: blob.type })];
  } catch {
    toast('Dieses Web-Bild lässt sich nicht direkt übernehmen – erst in Fotos sichern oder kopieren und einsetzen');
    return null;
  }
}

let dropDepth = 0;
const dropHint = (on) => document.body.classList.toggle('drop-hint', on);
document.addEventListener('dragenter', (e) => {
  if (!dragHasFiles(e.dataTransfer)) return;
  dropDepth++;
  if (canDropHere()) dropHint(true);
});
document.addEventListener('dragleave', () => { if (--dropDepth <= 0) { dropDepth = 0; dropHint(false); } });
document.addEventListener('dragover', (e) => {
  if (!dragHasFiles(e.dataTransfer)) return;
  // nie das Bild „öffnen“ (sonst verlässt die App die Seite)
  e.preventDefault();
  e.dataTransfer.dropEffect = canDropHere() ? 'copy' : 'none';
});
document.addEventListener('drop', async (e) => {
  if (!dragHasFiles(e.dataTransfer)) return;
  e.preventDefault();
  dropDepth = 0;
  dropHint(false);
  if (document.body.dataset.view === 'video') return;     // der Videoplayer nimmt seine Dateien selbst
  if (e.target.closest && e.target.closest('input, textarea, [contenteditable="true"]')) return;
  if (!canDropHere()) {
    if (document.body.dataset.view !== 'notes' || !note) return toast('Zum Einfügen erst eine Notiz öffnen');
    return toast(note.kind ? 'Bilder gehen nur in normale Notizen' : 'Nur zum Lesen freigegeben');
  }
  const files = await droppedFiles(e.dataTransfer);
  if (files === null) return;
  if (!files.length) return toast('Hier lässt sich nur ein Bild oder PDF ablegen');
  // Stelle auf der Seite unter dem Finger
  let at = null;
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const canvas = el && el.closest && (el.closest('.page-live') || (el.closest('.page') && el.closest('.page').querySelector('.page-live')));
  if (canvas) {
    const r = canvas.getBoundingClientRect();
    const pi = Number(canvas.dataset.page), U = pageWi(pi);
    at = { page: pi, x: ((e.clientX - r.left) / r.width) * U, y: ((e.clientY - r.top) / r.width) * U };
  }
  let n = 0;
  for (const f of files) {
    if (isImageFile(f)) {
      const pos = at ? { ...at, x: at.x + n * 30, y: at.y + n * 30 } : null;
      await insertImageElement(f, pos).then(() => n++, () => toast('Bild konnte nicht eingefügt werden'));
    } else if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '')) await insertPdfPages(f).catch(() => toast('Import fehlgeschlagen'));
  }
  if (n > 1) toast(`${n} Bilder eingefügt`);
});

// ---------- Lineal ----------
// Liegt fest über dem Bildschirm (nicht auf der Seite). Finger/Maus: ziehen = verschieben,
// zwei Finger = drehen, runder Knopf = drehen (auch mit Stift/Maus). Ein Strich, der nah an
// einer Kante beginnt, läuft exakt an dieser Kante entlang.
const RULER_LEN = 2400, RULER_W = 76, RULER_SNAP = 26;
let ruler = null;                 // { cx, cy, a } – Mitte in px im Lineal-Layer, Winkel in rad
const rulerLayer = document.createElement('div');
rulerLayer.className = 'ruler-layer';
rulerLayer.hidden = true;
const rulerEl = document.createElement('div');
rulerEl.className = 'ruler';
rulerEl.innerHTML = '<div class="ruler-ticks"></div><span class="ruler-angle"></span><i class="ruler-rot" title="Drehen"></i>';
rulerLayer.append(rulerEl);
document.body.append(rulerLayer);
let rulerMm = 0;

function sizeRulerLayer() {
  const r = pagesBox.getBoundingClientRect();
  Object.assign(rulerLayer.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
}

function renderRuler() {
  if (!ruler) return;
  rulerEl.style.transform = `translate(${ruler.cx - RULER_LEN / 2}px, ${ruler.cy - RULER_W / 2}px) rotate(${ruler.a}rad)`;
  let deg = Math.round((-ruler.a * 180) / Math.PI) % 180;
  if (deg < 0) deg += 180;
  rulerEl.querySelector('.ruler-angle').textContent = deg + '°';
  // Skala in echten Millimetern der Seite (A4 = 210 mm breit) – passt sich dem Zoom an
  const pe = pageEls[0];
  const mm = pe ? pe.svg.getBoundingClientRect().width / 210 : 4;
  if (Math.abs(mm - rulerMm) < 0.01) return;
  rulerMm = mm;
  let d = '', labels = '';
  for (let i = 0, x = 0; x <= RULER_LEN; i++, x = i * mm) {
    const len = i % 10 === 0 ? 18 : i % 5 === 0 ? 12 : 7;
    if (mm >= 2.5 || i % 5 === 0) d += `M${x.toFixed(1)} 0V${len}M${x.toFixed(1)} ${RULER_W}V${RULER_W - len}`;
    if (i % 10 === 0 && i) labels += `<text x="${x.toFixed(1)}" y="31">${i / 10}</text>`;
  }
  rulerEl.querySelector('.ruler-ticks').innerHTML =
    `<svg width="${RULER_LEN}" height="${RULER_W}"><path d="${d}" stroke="#555" stroke-width="1" fill="none"/><g font-size="10" fill="#555" text-anchor="middle">${labels}</g></svg>`;
}

function setRuler(on) {
  if (on) {
    sizeRulerLayer();
    const r = pagesBox.getBoundingClientRect();
    ruler = { cx: r.width / 2, cy: r.height / 2, a: 0 };
    rulerMm = 0;
    renderRuler();
  } else {
    ruler = null;
  }
  rulerLayer.hidden = !on;
  $('#ruler-toggle').classList.toggle('active', on);
}
$('#ruler-toggle').addEventListener('click', () => setRuler(!ruler));
window.addEventListener('resize', () => { if (ruler) { sizeRulerLayer(); renderRuler(); } });
window.addEventListener('viewchange', () => { if (ruler) requestAnimationFrame(() => { sizeRulerLayer(); renderRuler(); }); });

// Kante, an der ein Strich entlanglaufen soll (oder null, wenn zu weit weg)
function rulerEdge(clientX, clientY) {
  if (!ruler || rulerLayer.hidden) return null;
  const L = rulerLayer.getBoundingClientRect();
  const cx = L.left + ruler.cx, cy = L.top + ruler.cy;
  const dx = Math.cos(ruler.a), dy = Math.sin(ruler.a), nx = -dy, ny = dx;
  if (Math.abs((clientX - cx) * dx + (clientY - cy) * dy) > RULER_LEN / 2) return null;
  const off = (clientX - cx) * nx + (clientY - cy) * ny;
  if (Math.abs(off) - RULER_W / 2 > RULER_SNAP) return null;
  const e = (RULER_W / 2 + 1) * (off >= 0 ? 1 : -1);
  return { px: cx + nx * e, py: cy + ny * e, dx, dy };
}

// Seitenpunkt eines Stift-Ereignisses – am Lineal auf die Kante gezogen
function pagePoint(ev) {
  const g = active.edge;
  if (!g) return toPage(ev);
  const t = (ev.clientX - g.px) * g.dx + (ev.clientY - g.py) * g.dy;
  return toPage({ clientX: g.px + g.dx * t, clientY: g.py + g.dy * t, pressure: ev.pressure });
}

// Lineal bewegen und drehen
const rulerPtrs = new Map();
let rulerG = null;

function rulerStart(rot) {
  const pts = [...rulerPtrs.values()];
  rulerG = { cx: ruler.cx, cy: ruler.cy, a: ruler.a, rot, pts: pts.map((p) => ({ ...p })) };
}

rulerEl.addEventListener('pointerdown', (e) => {
  const rot = !!e.target.closest('.ruler-rot');
  if (e.pointerType === 'pen' && !rot) {
    // Stift auf dem Lineal: an die Seite darunter weitergeben (schreiben, radieren …)
    rulerEl.style.pointerEvents = 'none';
    const under = document.elementFromPoint(e.clientX, e.clientY);
    rulerEl.style.pointerEvents = '';
    const canvas = under && under.closest('.page-live');
    if (canvas) onDown(new Proxy(e, { get: (t, k) => (k === 'target' ? canvas : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) }));
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  try { rulerEl.setPointerCapture(e.pointerId); } catch {}
  rulerPtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  rulerStart(rot);
});

rulerEl.addEventListener('pointermove', (e) => {
  if (!rulerPtrs.has(e.pointerId) || !rulerG) return;
  e.preventDefault();
  rulerPtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const now = [...rulerPtrs.values()], g = rulerG;
  const L = rulerLayer.getBoundingClientRect();
  let a = g.a, cx = g.cx, cy = g.cy;
  if (g.rot) {
    const c = { x: L.left + g.cx, y: L.top + g.cy };
    a += Math.atan2(now[0].y - c.y, now[0].x - c.x) - Math.atan2(g.pts[0].y - c.y, g.pts[0].x - c.x);
  } else if (now.length >= 2 && g.pts.length >= 2) {
    a += Math.atan2(now[1].y - now[0].y, now[1].x - now[0].x) - Math.atan2(g.pts[1].y - g.pts[0].y, g.pts[1].x - g.pts[0].x);
    cx += (now[0].x + now[1].x - g.pts[0].x - g.pts[1].x) / 2;
    cy += (now[0].y + now[1].y - g.pts[0].y - g.pts[1].y) / 2;
  } else {
    cx += now[0].x - g.pts[0].x;
    cy += now[0].y - g.pts[0].y;
  }
  // bei 0°, 45°, 90° … leicht einrasten
  const step = Math.PI / 4, near = Math.round(a / step) * step;
  if (rulerSnap && Math.abs(a - near) < (2.5 * Math.PI) / 180) a = near;
  ruler.a = a;
  ruler.cx = clamp(cx, 0, L.width);
  ruler.cy = clamp(cy, 0, L.height);
  renderRuler();
});

function rulerEnd(e) {
  if (!rulerPtrs.delete(e.pointerId)) return;
  if (rulerPtrs.size) rulerStart(false);
  else rulerG = null;
}
rulerEl.addEventListener('pointerup', rulerEnd);
rulerEl.addEventListener('pointercancel', rulerEnd);
rulerEl.addEventListener('wheel', (e) => {     // Mausrad über dem Lineal = drehen
  e.preventDefault();
  ruler.a += (Math.sign(e.deltaY) * Math.PI) / 180;
  renderRuler();
}, { passive: false });

// ---------- Koordinatensystem ----------
// Rechteck aufziehen → Achsen mit Pfeilen, Skala und Zahlen, alles genau auf den Kästchen
// (5 mm). Danach im Menü: 4 Quadranten / nur 1. Quadrant, 1 Einheit = 1 oder 2 Kästchen.
let coordAction = null;
const coordOpt = store.get('coordOpt', { quad: 4, unit: 2 });
const snapGrid = (v) => Math.round(v / gridStep()) * gridStep();

function coordPoint(e, rect, i) {
  const U = pageWi(i);
  return [snapGrid(((e.clientX - rect.left) / rect.width) * U), snapGrid(((e.clientY - rect.top) / rect.width) * U)];
}

function coordDown(e, canvas) {
  e.preventDefault();
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  const rect = canvas.getBoundingClientRect();
  const [x, y] = coordPoint(e, rect, Number(canvas.dataset.page));
  coordAction = { id: e.pointerId, page: Number(canvas.dataset.page), rect, x0: x, y0: y, x1: x, y1: y };
  const live = pageEls[coordAction.page].live;
  for (const a of ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'style']) live.removeAttribute(a);
  live.setAttribute('fill', 'rgba(37, 99, 235, .06)');
  live.setAttribute('stroke', '#2563eb');
  live.setAttribute('stroke-width', '1.5');
  live.setAttribute('stroke-dasharray', '6 5');
}

function coordMove(e) {
  e.preventDefault();
  const c = coordAction;
  [c.x1, c.y1] = coordPoint(e, c.rect, c.page);
  pageEls[c.page].live.setAttribute('d', `M${num(c.x0)} ${num(c.y0)}H${num(c.x1)}V${num(c.y1)}H${num(c.x0)}Z`);
}

function coordUp(e) {
  const c = coordAction;
  coordAction = null;
  const live = pageEls[c.page].live;
  live.removeAttribute('d');
  live.removeAttribute('stroke-dasharray');
  if (e.type === 'pointercancel') return;
  let r = { x0: Math.min(c.x0, c.x1), y0: Math.min(c.y0, c.y1), x1: Math.max(c.x0, c.x1), y1: Math.max(c.y0, c.y1) };
  if (r.x1 - r.x0 < gridStep() * 4 || r.y1 - r.y0 < gridStep() * 4) {
    // nur getippt: Standardgröße (16 × 16 Kästchen) um den Punkt
    const h = gridStep() * 8;
    r = { x0: c.x0 - h, y0: c.y0 - h, x1: c.x0 + h, y1: c.y0 + h };
  }
  // auf der Seite halten (an den Kästchen ausgerichtet)
  const fit = (a, b, max) => { const s = Math.max(0, -a) - Math.max(0, b - max); return [a + s, b + s]; };
  [r.x0, r.x1] = fit(r.x0, r.x1, snapGrid(pageWi(c.page) - 10));
  [r.y0, r.y1] = fit(r.y0, r.y1, snapGrid(pageHi(c.page) - 10));
  placeCoord(c.page, r, null);
}

function coordItems(r, opt) {
  const G = gridStep(), U = G * opt.unit, color = PEN_COLORS[colorSel.pen], FS = 14;
  let ox, oy;
  if (opt.quad === 1) { ox = r.x0 + G; oy = r.y1 - G; }
  else { ox = r.x0 + Math.round((r.x1 - r.x0) / 2 / U) * U; oy = r.y0 + Math.round((r.y1 - r.y0) / 2 / U) * U; }
  const line = (pts) => ({ tool: 'pen', style: 'ball', shape: true, color, size: 1, pts: pts.flatMap(([x, y]) => [x, y, 0.5]) });
  measureCtx.font = `${FS}px ${TEXT_FONT}`;
  const label = (text, x, y, align) => {
    const w = measureCtx.measureText(text).width + 2;
    return { tool: 'text', x: align === 'center' ? x - w / 2 : align === 'right' ? x - w : x, y, w, size: FS, color, text };
  };
  const xAxis = line([[r.x0, oy], [r.x1, oy]]);
  xAxis.csys = { id: 'cs' + Date.now().toString(36), ox, oy, U, x0: r.x0, x1: r.x1, y0: r.y0, y1: r.y1 };
  const items = [
    xAxis, line([[r.x1 - 10, oy - 5], [r.x1, oy], [r.x1 - 10, oy + 5]]),
    line([[ox, r.y1], [ox, r.y0]]), line([[ox - 5, r.y0 + 10], [ox, r.y0], [ox + 5, r.y0 + 10]]),
    label('x', r.x1 - 4, oy + 6, 'left'), label('y', ox + 7, r.y0 - 4, 'left'), label('0', ox - 4, oy + 5, 'right')
  ];
  for (let x = ox + U, n = 1; x <= r.x1 - G; x += U, n++) items.push(line([[x, oy - 5], [x, oy + 5]]), label(String(n), x, oy + 7, 'center'));
  for (let x = ox - U, n = -1; x >= r.x0 + G * 0.5; x -= U, n--) items.push(line([[x, oy - 5], [x, oy + 5]]), label(String(n), x, oy + 7, 'center'));
  for (let y = oy - U, n = 1; y >= r.y0 + G; y -= U, n++) items.push(line([[ox - 5, y], [ox + 5, y]]), label(String(n), ox - 8, y - FS * 0.6, 'right'));
  for (let y = oy + U, n = -1; y <= r.y1 - G * 0.5; y += U, n--) items.push(line([[ox - 5, y], [ox + 5, y]]), label(String(n), ox - 8, y - FS * 0.6, 'right'));
  return items;
}

// Koordinatensystem auf die Seite setzen (oder ein ausgewähltes ersetzen) und auswählen
function placeCoord(i, r, old) {
  const page = note.pages[i];
  const before = page.strokes.slice();
  const items = coordItems(r, coordOpt);
  if (old) {
    const gone = new Set(old);
    page.strokes = page.strokes.filter((s) => !gone.has(s));
  }
  page.strokes.push(...items);
  pushHistory([{ page: i, before, after: page.strokes.slice() }]);
  drawPage(i);
  saveNote();
  selectItems(i, items, { rect: r });
}

function coordMenu() {
  const b = (k, v, label) => `<button type="button" data-${k}="${v}" class="${coordOpt[k] === v ? 'on' : ''}">${label}</button>`;
  return '<span class="sel-coord">' + b('quad', 4, '4 Quadranten') + b('quad', 1, '1. Quadrant') +
    '</span><span class="sel-coord">' + b('unit', 2, '1 cm') + b('unit', 1, '1 Kästchen') + '</span>';
}

function coordOption(k, v) {
  if (!sel || !sel.coord) return;
  coordOpt[k] = v;
  store.set('coordOpt', coordOpt);
  placeCoord(sel.page, sel.coord.rect, sel.items);
}

// ---------- Formeln ----------
// Element { tool: 'math', x, y, size, color, src }. src ist einfach zu tippen:
// a/b = Bruch, x^2 = hoch, x_1 = tief, sqrt(x) = Wurzel, pi/alpha/… = griechisch, <= ≤, -> → …
// Ein eigener kleiner Formelsatz liefert Zeichen-Befehle, die SVG, Canvas und PDF gleich zeichnen.
const MATH_SYMBOLS = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', eta: 'η', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π',
  rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', omega: 'ω', Delta: 'Δ', Sigma: 'Σ', Omega: 'Ω', Phi: 'Φ', Pi: 'Π',
  cdot: '·', times: '×', div: '÷', pm: '±', le: '≤', ge: '≥', leq: '≤', geq: '≥', neq: '≠', ne: '≠', approx: '≈',
  infty: '∞', inf: '∞', to: '→', Rightarrow: '⇒', Leftrightarrow: '⇔', in: '∈', int: '∫', sum: 'Σ', deg: '°',
  degree: '°', angle: '∠', perp: '⊥', parallel: '∥', cap: '∩', cup: '∪', subset: '⊂', emptyset: '∅'
};
const MATH_FUNCS = ['sin', 'cos', 'tan', 'cot', 'log', 'ln', 'lg', 'lim', 'exp', 'max', 'min', 'det'];
const MATH_OPS = '+−=<>≤≥≠≈±·×÷→⇒⇔∈∩∪⊂';
const MATH_COMBOS = [['<=', '≤'], ['>=', '≥'], ['!=', '≠'], ['->', '→'], ['=>', '⇒'], ['+-', '±'], ['~=', '≈'], ['*', '·'], ['-', '−']];

function mathTokens(src) {
  const out = [], chars = [...src];
  for (let i = 0; i < chars.length;) {
    const c = chars[i];
    if (c === '\\') {
      let j = i + 1, name = '';
      while (j < chars.length && /[a-zA-Z]/.test(chars[j])) name += chars[j++];
      if (name) { out.push({ k: 'cmd', v: name }); i = j; } else { out.push({ k: 'ch', v: chars[i + 1] || '\\' }); i += 2; }
      continue;
    }
    if (/[a-zA-Z]/.test(c)) {
      let j = i, word = '';
      while (j < chars.length && /[a-zA-Z]/.test(chars[j])) word += chars[j++];
      if (word === 'sqrt' || word === 'frac' || word === 'root' || MATH_SYMBOLS[word]) out.push({ k: 'cmd', v: word });
      else if (MATH_FUNCS.includes(word)) out.push({ k: 'fn', v: word });
      else for (const ch of word) out.push({ k: 'ch', v: ch });
      i = j;
      continue;
    }
    const combo = MATH_COMBOS.find(([a]) => chars.slice(i, i + a.length).join('') === a);
    if (combo) { out.push({ k: 'ch', v: combo[1], op: true }); i += combo[0].length; continue; }
    if (/[0-9]/.test(c)) {
      let j = i, n = '';
      while (j < chars.length && (/[0-9]/.test(chars[j]) || (/[.,]/.test(chars[j]) && /[0-9]/.test(chars[j + 1] || '')))) n += chars[j++];
      out.push({ k: 'num', v: n });
      i = j;
      continue;
    }
    if (c !== ' ') out.push({ k: 'ch', v: c });
    i++;
  }
  return out;
}

function parseMath(src) {
  const tk = mathTokens(src);
  let i = 0;
  const isCh = (t, v) => t && t.k === 'ch' && !t.op && v.includes(t.v);
  const unwrap = (n) => (n.t === 'paren' && n.o === '(' ? n.b : n);
  function row(stop) {
    const items = [];
    while (i < tk.length && !isCh(tk[i], stop)) items.push(atom());
    // a/b → Bruch (Klammern um Zähler/Nenner fallen weg)
    for (let j = 1; j < items.length - 1; j++) {
      if (items[j].t === 'text' && items[j].s === '/') {
        items.splice(j - 1, 3, { t: 'frac', n: unwrap(items[j - 1]), d: unwrap(items[j + 1]) });
        j--;
      }
    }
    return { t: 'row', items };
  }
  function group(close) {
    const r = row(close);
    if (i < tk.length) i++;
    return r;
  }
  function arg() {
    if (i >= tk.length) return { t: 'row', items: [] };
    if (isCh(tk[i], '{')) { i++; return group('}'); }
    return unwrap(atom(true));
  }
  function atom(noScript) {
    const base = primary();
    if (noScript) return base;
    let sup = null, sub = null;
    while (i < tk.length && isCh(tk[i], '^_')) {
      const op = tk[i++].v;
      const a = arg();
      if (op === '^') sup = a; else sub = a;
    }
    return sup || sub ? { t: 'script', base, sup, sub } : base;
  }
  function primary() {
    const t = tk[i++];
    if (t.k === 'num') return { t: 'text', s: t.v };
    if (t.k === 'fn') return { t: 'text', s: t.v, fn: true };
    if (t.k === 'cmd') {
      if (t.v === 'frac') { const n = arg(), d = arg(); return { t: 'frac', n, d }; }
      if (t.v === 'sqrt') return { t: 'sqrt', b: arg() };
      if (t.v === 'root') { const n = arg(), b = arg(); return { t: 'sqrt', b, idx: n }; }
      return { t: 'text', s: MATH_SYMBOLS[t.v] || t.v };
    }
    if (isCh(t, '{')) return group('}');
    if (isCh(t, '(')) return { t: 'paren', o: '(', c: ')', b: group(')') };
    if (isCh(t, '[')) return { t: 'paren', o: '[', c: ']', b: group(']') };
    return { t: 'text', s: t.v };
  }
  return row('');
}

// Satz: Kasten { w, a (über der Grundlinie), d (darunter), ops } – y nach unten, Grundlinie bei 0
function mathBox(node, fs) {
  const shift = (box, dx, dy) => box.ops.map((o) => (o.k === 't' ? { ...o, x: o.x + dx, y: o.y + dy } : { ...o, pts: o.pts.map((v, j) => v + (j % 2 ? dy : dx)) }));
  if (node.t === 'text') {
    const isOp = MATH_OPS.includes(node.s) && !node.unary;
    const it = !node.fn && /^[a-zA-Zα-ωΑ-Ω]$/.test(node.s) && !/[ΔΣΩΦΠ]/.test(node.s);
    const pad = isOp ? fs * 0.22 : 0;
    const w = measure(node.s, fontOf({ i: it }, fs));
    return { w: w + 2 * pad, a: fs * 0.72, d: fs * 0.22, ops: [{ k: 't', x: pad, y: 0, s: node.s, fs, i: it }] };
  }
  if (node.t === 'row') {
    if (!node.items.length) return { w: fs * 0.45, a: fs * 0.6, d: 0, ops: [] };
    let x = 0, a = 0, d = 0;
    const ops = [];
    node.items.forEach((it, j) => {
      // Vorzeichen (am Anfang oder nach einem anderen Zeichen wie = oder ±) ohne Abstand
      const prev = node.items[j - 1];
      if (it.t === 'text' && (it.s === '−' || it.s === '+') && (!prev || (prev.t === 'text' && MATH_OPS.includes(prev.s)))) it = { ...it, unary: true };
      const b = mathBox(it, fs);
      ops.push(...shift(b, x, 0));
      x += b.w;
      a = Math.max(a, b.a);
      d = Math.max(d, b.d);
    });
    return { w: x, a, d, ops };
  }
  if (node.t === 'frac') {
    const f2 = Math.max(fs * 0.85, 8);
    const n = mathBox(node.n, f2), dn = mathBox(node.d, f2);
    const axis = fs * 0.3, gap = fs * 0.12, lw = Math.max(fs * 0.055, 0.8), m = fs * 0.12;
    const w = Math.max(n.w, dn.w) + fs * 0.3;
    const ny = -(axis + gap + lw / 2 + n.d), dy = -axis + gap + lw / 2 + dn.a;
    return {
      w: w + 2 * m, a: axis + gap + lw / 2 + n.d + n.a, d: dy + dn.d,
      ops: [...shift(n, m + (w - n.w) / 2, ny), ...shift(dn, m + (w - dn.w) / 2, dy), { k: 'p', pts: [m, -axis, m + w, -axis], lw }]
    };
  }
  if (node.t === 'sqrt') {
    const b = mathBox(node.b, fs);
    const gap = fs * 0.12, lw = Math.max(fs * 0.055, 0.8), sw = fs * 0.55;
    const top = -(b.a + gap), bottom = b.d + fs * 0.02, mid = bottom - (bottom - top) * 0.42;
    let ox = 0;
    const ops = [];
    if (node.idx) {
      const ib = mathBox(node.idx, fs * 0.5);
      ox = Math.max(0, ib.w - sw * 0.3);
      ops.push(...shift(ib, 0, mid - fs * 0.12));
    }
    ops.push({ k: 'p', pts: [ox, mid + fs * 0.06, ox + sw * 0.25, mid - fs * 0.04, ox + sw * 0.55, bottom, ox + sw, top, ox + sw + b.w + fs * 0.12, top], lw });
    ops.push(...shift(b, ox + sw + fs * 0.06, 0));
    return { w: ox + sw + b.w + fs * 0.2, a: -top + lw, d: bottom + lw, ops };
  }
  if (node.t === 'script') {
    const base = mathBox(node.base, fs), f2 = Math.max(fs * 0.68, 7);
    const sup = node.sup && mathBox(node.sup, f2), sub = node.sub && mathBox(node.sub, f2);
    const ops = [...base.ops];
    let a = base.a, d = base.d, w = 0;
    if (sup) {
      const y = -Math.max(fs * 0.42, base.a - f2 * 0.45);
      ops.push(...shift(sup, base.w + fs * 0.03, y));
      a = Math.max(a, sup.a - y);
      w = sup.w;
    }
    if (sub) {
      const y = Math.max(fs * 0.24, base.d + f2 * 0.1);
      ops.push(...shift(sub, base.w + fs * 0.03, y));
      d = Math.max(d, sub.d + y);
      w = Math.max(w, sub.w);
    }
    return { w: base.w + w + fs * 0.08, a, d, ops };
  }
  if (node.t === 'paren') {
    const b = mathBox(node.b, fs);
    if (b.a + b.d <= fs * 1.2) {
      const l = mathBox({ t: 'text', s: node.o }, fs), r = mathBox({ t: 'text', s: node.c }, fs);
      return { w: l.w + b.w + r.w, a: Math.max(b.a, l.a), d: Math.max(b.d, l.d), ops: [...l.ops, ...shift(b, l.w, 0), ...shift(r, l.w + b.w, 0)] };
    }
    // hohe Klammern zeichnen (z. B. um Brüche)
    const pw = fs * 0.38, lw = Math.max(fs * 0.055, 0.8), top = -b.a - fs * 0.05, bot = b.d + fs * 0.05;
    const side = (x0, dir) => {
      if (node.o === '[') return [x0 + dir * pw * 0.6, top, x0 + dir * pw * 0.2, top, x0 + dir * pw * 0.2, bot, x0 + dir * pw * 0.6, bot];
      const pts = [];
      for (let j = 0; j <= 14; j++) {
        const t = j / 14;
        pts.push(x0 + dir * (pw * 0.75 - Math.sin(t * Math.PI) * pw * 0.5), top + (bot - top) * t);
      }
      return pts;
    };
    return {
      w: b.w + 2 * pw, a: -top + lw, d: bot + lw,
      ops: [{ k: 'p', pts: side(0, 1), lw }, ...shift(b, pw, 0), { k: 'p', pts: side(b.w + 2 * pw, -1), lw }]
    };
  }
  return { w: 0, a: 0, d: 0, ops: [] };
}

const mathCache = new WeakMap();
function mathLayout(s) {
  let m = mathCache.get(s);
  if (!m) {
    m = mathBox(parseMath(s.src), s.size);
    mathCache.set(s, m);
  }
  return m;
}
const mathBounds = (s) => { const m = mathLayout(s); return [s.x, s.y, s.x + m.w, s.y + m.a + m.d]; };

function mathSvgInner(m, ox, by, color) {
  let out = '';
  for (const o of m.ops) {
    if (o.k === 't') out += `<text x="${num(ox + o.x)}" y="${num(by + o.y)}" font-size="${num(o.fs)}" font-family="${TEXT_FONT}" fill="${color}"${o.i ? ' font-style="italic"' : ''}>${escXml(o.s)}</text>`;
    else out += `<path fill="none" stroke="${color}" stroke-width="${num(o.lw)}" stroke-linecap="round" stroke-linejoin="round" d="${o.pts.map((v, j) => (j % 2 ? '' : j ? 'L' : 'M') + num(v + (j % 2 ? by : ox)) + (j % 2 ? '' : ' ')).join('')}"/>`;
  }
  return out;
}
const mathSvg = (s) => { const m = mathLayout(s); return mathSvgInner(m, s.x, s.y + m.a, s.color); };

function drawMath(ctx, s) {
  const m = mathLayout(s), ox = s.x, by = s.y + m.a;
  ctx.fillStyle = ctx.strokeStyle = s.color;
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const o of m.ops) {
    if (o.k === 't') {
      ctx.font = fontOf({ i: o.i }, o.fs);
      ctx.fillText(o.s, ox + o.x, by + o.y);
    } else {
      ctx.lineWidth = o.lw;
      ctx.beginPath();
      for (let j = 0; j < o.pts.length; j += 2) ctx[j ? 'lineTo' : 'moveTo'](ox + o.pts[j], by + o.pts[j + 1]);
      ctx.stroke();
    }
  }
}

// Formel-Werkzeug: Antippen öffnet den Formel-Dialog (neue Formel oder vorhandene bearbeiten)
let mathTap = null;
let mathEdit = null;    // { page, k, x, y }

function mathAt(i, x, y) {
  const list = note.pages[i].strokes;
  for (let k = list.length - 1; k >= 0; k--) {
    if (list[k].tool !== 'math') continue;
    const b = mathBounds(list[k]);
    if (x >= b[0] - 6 && x <= b[2] + 6 && y >= b[1] - 6 && y <= b[3] + 6) return k;
  }
  return -1;
}

function mathDown(e, canvas) {
  if (e.pointerType !== 'touch') e.preventDefault();
  const r = canvas.getBoundingClientRect();
  const U = pageWi(Number(canvas.dataset.page));
  mathTap = { id: e.pointerId, page: Number(canvas.dataset.page), x: ((e.clientX - r.left) / r.width) * U, y: ((e.clientY - r.top) / r.width) * U, sx: e.clientX, sy: e.clientY, st: pagesBox.scrollTop };
}

function mathUp(e) {
  const m = mathTap;
  mathTap = null;
  if (Math.hypot(e.clientX - m.sx, e.clientY - m.sy) > 14 || Math.abs(pagesBox.scrollTop - m.st) > 3) return;   // gescrollt
  openMathDialog(m.page, mathAt(m.page, m.x, m.y), m.x, m.y);
}

function openMathDialog(page, k, x, y) {
  mathEdit = { page, k, x, y };
  const s = k >= 0 ? note.pages[page].strokes[k] : null;
  $('#math-src').value = s ? s.src : '';
  $('#math-delete').hidden = !s;
  $('#math-ok').textContent = s ? 'Übernehmen' : 'Einfügen';
  renderMathPreview();
  $('#math-dialog').showModal();
  $('#math-src').focus();
}

function renderMathPreview() {
  const src = $('#math-src').value;
  const box = $('#math-preview');
  if (!src.trim()) { box.innerHTML = '<span class="muted">Vorschau</span>'; return; }
  const m = mathBox(parseMath(src), 30), pad = 6;
  box.innerHTML = `<svg width="${Math.ceil(m.w + 2 * pad)}" height="${Math.ceil(m.a + m.d + 2 * pad)}">${mathSvgInner(m, pad, pad + m.a, '#1c1c1e')}</svg>`;
}

const MATH_KEYS = [
  ['a⁄b', '(|)/()', 'Bruch'], ['√', 'sqrt(|)', 'Wurzel'], ['ⁿ√', 'root(|)()', 'n-te Wurzel'], ['xⁿ', '^(|)', 'Hoch'], ['x₁', '_(|)', 'Tief'],
  ['( )', '(|)', 'Klammer'], ['π', 'pi', ''], ['α', 'alpha', ''], ['β', 'beta', ''], ['Δ', 'Delta', ''], ['·', '*', 'mal'],
  ['±', '+-', ''], ['≤', '<=', ''], ['≥', '>=', ''], ['≠', '!=', ''], ['≈', '~=', ''], ['∞', 'inf', ''], ['→', '->', ''],
  ['∫', 'int', ''], ['Σ', 'sum', ''], ['°', 'deg', '']
];
(() => {
  const keys = $('#math-keys');
  MATH_KEYS.forEach(([label, ins, title]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (title) b.title = title;
    b.addEventListener('click', () => {
      const inp = $('#math-src'), a = inp.selectionStart ?? inp.value.length, z = inp.selectionEnd ?? a;
      const tpl = ins.replace('|', inp.value.slice(a, z) + '|');   // markierter Text kommt in die Vorlage
      let caret = tpl.indexOf('|');
      let text = tpl.replace('|', '');
      // Wörter wie "pi" von Buchstaben davor trennen
      if (/^[a-zA-Z]/.test(text) && /[a-zA-Z]$/.test(inp.value.slice(0, a))) { text = ' ' + text; caret += caret >= 0 ? 1 : 0; }
      inp.value = inp.value.slice(0, a) + text + inp.value.slice(z);
      const pos = a + (caret >= 0 ? caret : text.length);
      inp.focus();
      inp.setSelectionRange(pos, pos);
      renderMathPreview();
    });
    keys.append(b);
  });
})();
$('#math-src').addEventListener('input', renderMathPreview);
$('#math-src').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#math-ok').click(); } });

$('#math-ok').addEventListener('click', () => {
  const src = $('#math-src').value.trim();
  const { page, k, x, y } = mathEdit;
  const pg = note.pages[page];
  const before = pg.strokes.slice();
  $('#math-dialog').close();
  if (k >= 0) {
    if (!src) pg.strokes = pg.strokes.filter((_, j) => j !== k);
    else if (src !== pg.strokes[k].src) pg.strokes[k] = { ...pg.strokes[k], src };
    else return;
  } else {
    if (!src) return;
    const sz = Math.round(textFs(size) * 1.15);
    const m = mathBox(parseMath(src), sz);
    pg.strokes.push({ tool: 'math', x: clamp(x, 0, pgW(pg) - m.w), y: clamp(y - m.a, 0, pgH(pg) - m.a - m.d), size: sz, color: PEN_COLORS[colorSel.pen], src });
  }
  pushHistory([{ page, before, after: pg.strokes.slice() }]);
  drawPage(page);
  saveNote();
});
$('#math-delete').addEventListener('click', () => {
  const { page, k } = mathEdit;
  if (k < 0) return;
  const pg = note.pages[page], before = pg.strokes.slice();
  pg.strokes = pg.strokes.filter((_, j) => j !== k);
  $('#math-dialog').close();
  pushHistory([{ page, before, after: pg.strokes.slice() }]);
  drawPage(page);
  saveNote();
});

// ---------- Side Notes ----------
// Anmerkungen an Stellen der Seite: an Unterstreichungen, an Bereichen oder an Handschrift/Text
// (per Lasso). Jede Notiz gehört zu einem Schlüssel (Ebene) mit Farbe – global für alle Notizen
// oder nur für diese Notiz – und lässt sich ein-/ausblenden.
// page.notes = [{ id, key, anchor, text, ink }]
//   anchor: { type: 'line', x0, y0, x1, y1 } | { type: 'rect', x, y, w, h } | { type: 'items', x, y, w, h }
//   (bei 'items' tragen die Elemente selbst s.sn = [Notiz-IDs], damit die Notiz mitwandert)
const SN_COLORS = ['#ea580c', '#2563eb', '#16a34a', '#dc2626', '#9333ea', '#0891b2', '#ca8a04', '#db2777'];
const SN_DEFAULT = [
  { id: 'g-stil', name: 'Stilmittel', color: '#ea580c' }, { id: 'g-uebers', name: 'Übersetzung', color: '#2563eb' },
  { id: 'g-gram', name: 'Grammatik', color: '#16a34a' }, { id: 'g-wichtig', name: 'Wichtig', color: '#dc2626' }
];
let snGlobal = store.get('snKeys', SN_DEFAULT);
let snHidden = new Set(store.get('snHidden', []));
let snAllHidden = store.get('snAllHidden', false);
let snKey = store.get('snKey', 'g-stil');
let snColumn = store.get('snColumn2', false);
let snPdf = store.get('snPdf', 'list');     // 'off' | 'marks' | 'list'
let snAction = null;     // Ziehen mit dem Side-Notes-Werkzeug
let snEdit = null;       // offener Dialog: { page, id | null, anchor, items }
let snPop = null;        // offene Karte

const snKeys = () => snGlobal.map((k) => ({ ...k, global: true })).concat(((note && note.keys) || []).map((k) => ({ ...k, global: false })));
const snKeyOf = (id) => snKeys().find((k) => k.id === id) || { id, name: 'Ohne Schlüssel', color: '#8e8e93' };
const snVisible = (n) => !snAllHidden && !snHidden.has(n.key);
const snSaveKeys = () => { store.set('snKeys', snGlobal); store.set('snHidden', [...snHidden]); store.set('snAllHidden', snAllHidden); };
const snId = () => 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

// Eine Notiz kann mehrere Stellen haben (n.anchors). Ältere Notizen haben nur n.anchor.
// Jede Stelle hat eine eigene ID (aid); Elemente einer Lasso-Stelle tragen sie in s.sn.
const snAnchors = (n) => n.anchors || (n.anchor ? [{ ...n.anchor, aid: n.anchor.aid || n.id }] : []);

function snABounds(page, a) {
  if (a.type === 'line') return [Math.min(a.x0, a.x1), Math.min(a.y0, a.y1) - 4, Math.max(a.x0, a.x1), Math.max(a.y0, a.y1) + 4];
  if (a.type === 'items') {
    const items = page.strokes.filter((s) => s.sn && s.sn.includes(a.aid));
    if (items.length) { const b = selBounds(items); return [b.x - 4, b.y - 4, b.x + b.w + 4, b.y + b.h + 4]; }
  }
  return [a.x, a.y, a.x + a.w, a.y + a.h];
}
// Bereich der ersten Stelle (für Spalte und Karte)
const snBounds = (page, n) => snABounds(page, snAnchors(n)[0]);

// Nummer-Marke an einer Stelle: rechts oben (bei Unterstreichung am Ende der Linie)
function snBadgeAt(page, a) {
  if (a.type === 'line') { const r = a.x1 >= a.x0; return [clamp((r ? a.x1 : a.x0) + 13, 12, pgW(page) - 12), clamp((r ? a.y1 : a.y0) + 5, 12, pgH(page) - 12)]; }
  const b = snABounds(page, a);
  return [clamp(b[2] + 2, 12, pgW(page) - 12), clamp(b[1] - 2, 12, pgH(page) - 12)];
}
const snBadgePos = (page, n) => snBadgeAt(page, snAnchors(n)[0]);

const snNumbered = (page) => (page.notes || []).map((n, j) => ({ n, no: j + 1 })).filter(({ n }) => snVisible(n));

// Markierungen als SVG (über der Tinte)
// ---------- Darstellung: farbige Unterstreichung im Stil des Schlüssels ----------
// Keine Nummern auf der Seite. Kurzes Antippen einer Markierung zeigt den Inhalt als Sprechblase.
const SN_STYLES = [['line', 'gerade'], ['double', 'doppelt'], ['wavy', 'wellig'], ['dotted', 'gepunktet'], ['marker', 'Textmarker']];
const SN_STYLE_DEFAULT = { 'g-stil': 'wavy', 'g-gram': 'double', 'g-uebers': 'marker', 'g-wichtig': 'line' };
const snStyleOf = (k) => k.style || SN_STYLE_DEFAULT[k.id] || 'line';

// Linie immer von links nach rechts (damit "oben" = Richtung Text)
function snLineDir(a) {
  let x0 = a.x0, y0 = a.y0, x1 = a.x1, y1 = a.y1;
  if (x1 < x0) [x0, y0, x1, y1] = [x1, y1, x0, y0];
  const L = Math.hypot(x1 - x0, y1 - y0) || 1, ux = (x1 - x0) / L, uy = (y1 - y0) / L;
  return { x0, y0, x1, y1, L, ux, uy, nx: -uy, ny: ux };
}

// Punkte einer Unterstreichung (für SVG und Export); liefert Listen von Linienzügen
function snLinePolys(a, style) {
  const d = snLineDir(a);
  const off = (o) => [[d.x0 + d.nx * o, d.y0 + d.ny * o], [d.x1 + d.nx * o, d.y1 + d.ny * o]];
  if (style === 'double') return [off(-2.4), off(2.4)];
  if (style === 'wavy') {
    const waves = Math.max(2, Math.round(d.L / 10)), steps = waves * 8, pts = [];
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * d.L, o = 2.6 * Math.sin((i / 8) * 2 * Math.PI);
      pts.push([d.x0 + d.ux * t + d.nx * o, d.y0 + d.uy * t + d.ny * o]);
    }
    return [pts];
  }
  if (style === 'marker') return [off(-14)];
  return [off(0)];
}

function snMarkSvg(page, a, style, col, hot) {
  const k = hot ? 1.35 : 1;
  if (a.type === 'line') {
    const polys = snLinePolys(a, style);
    const d = polys.map((p) => p.map(([x, y], j) => (j ? 'L' : 'M') + num(x) + ' ' + num(y)).join('')).join('');
    if (style === 'marker') return `<path d="${d}" stroke="${col}" stroke-width="28" stroke-linecap="butt" opacity="${hot ? '.36' : '.24'}" fill="none"/>`;
    if (style === 'dotted') return `<path d="${d}" stroke="${col}" stroke-width="${num(3.2 * k)}" stroke-linecap="round" stroke-dasharray="0.1 6.5" fill="none"/>`;
    return `<path d="${d}" stroke="${col}" stroke-width="${num((style === 'line' ? 2.4 : 1.6) * k)}" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`;
  }
  const b = snABounds(page, a);
  const rect = `x="${num(b[0])}" y="${num(b[1])}" width="${num(b[2] - b[0])}" height="${num(b[3] - b[1])}" rx="6"`;
  if (style === 'marker') return `<rect ${rect} fill="${col}" opacity="${hot ? '.3' : '.18'}"/>`;
  return `<rect ${rect} fill="${col}" fill-opacity="${hot ? '.12' : '.05'}" stroke="${col}" stroke-width="${num(1.4 * k)}"${style === 'dotted' ? ' stroke-dasharray="0.1 5" stroke-linecap="round"' : ''}/>`;
}

// Mitte einer Stelle (für Verbindungslinien und die Sprechblase)
function snACenter(page, a) {
  if (a.type === 'line') return [(a.x0 + a.x1) / 2, (a.y0 + a.y1) / 2];
  const b = snABounds(page, a);
  return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
}

function snMarksSvg(i) {
  const page = note.pages[i];
  let out = '';
  const openId = (snBubble && snBubble.page === i && snBubble.id) || (snOpen && snOpen.page === i && snOpen.id) || (snAddTo && snAddTo.page === i && snAddTo.id);
  for (const { n } of snNumbered(page)) {
    const k = snKeyOf(n.key), col = k.color, style = snStyleOf(k), hot = n.id === openId;
    const anchors = snAnchors(n);
    // Verbindungslinien: immer (Einstellung) oder nur, wenn die Notiz gerade offen ist
    if ((snLinks || hot) && anchors.length > 1) {
      const pts = anchors.map((a) => snACenter(page, a));
      for (let j = 1; j < pts.length; j++) {
        const [x0, y0] = pts[j - 1], [x1, y1] = pts[j];
        out += `<path d="M${num(x0)} ${num(y0)}L${num(x1)} ${num(y1)}" fill="none" stroke="${col}" stroke-width="1.4" stroke-dasharray="4 5" opacity="${hot ? '.8' : '.45'}"/>`;
      }
    }
    for (const a of anchors) out += snMarkSvg(page, a, style, col, hot);
  }
  return out;
}

// Liegt (x, y) auf einer Markierung? → Notiz-ID (oberste zuerst)
function snHitAt(i, x, y) {
  const page = note.pages[i];
  const list = snNumbered(page);
  for (let j = list.length - 1; j >= 0; j--) {
    const n = list[j].n;
    for (const a of snAnchors(n)) {
      if (a.type === 'line') {
        const d = snLineDir(a);
        // etwas großzügiger nach oben (dort steht das unterstrichene Wort)
        if (distToSegment(x, y, d.x0, d.y0, d.x1, d.y1) <= 12 || distToSegment(x, y, d.x0 + d.nx * -14, d.y0 + d.ny * -14, d.x1 + d.nx * -14, d.y1 + d.ny * -14) <= 12) return n.id;
      } else {
        const b = snABounds(page, a);
        if (x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]) return n.id;
      }
    }
  }
  return null;
}

// Kurzes Antippen erkennen (mit jedem Werkzeug außer Radierer)
let snTap = null;
function snTapDown(e, canvas) {
  snTap = null;
  if (snAllHidden || window.noteTool === 'eraser') return;
  const r = canvas.getBoundingClientRect(), i = Number(canvas.dataset.page);
  const id = snHitAt(i, ((e.clientX - r.left) / r.width) * pageWi(i), ((e.clientY - r.top) / r.width) * pageWi(i));
  if (id) snTap = { pid: e.pointerId, page: i, id, x: e.clientX, y: e.clientY, t: performance.now() };
}
function snTapMove(e) {
  if (snTap && e.pointerId === snTap.pid && Math.hypot(e.clientX - snTap.x, e.clientY - snTap.y) > 9) snTap = null;
}
// true = es war ein Antippen einer Markierung (Strich/Textfeld werden dann verworfen)
function snTapUp(e) {
  const t = snTap;
  snTap = null;
  if (!t || e.pointerId !== t.pid || performance.now() - t.t > 450 || Math.hypot(e.clientX - t.x, e.clientY - t.y) > 9) return false;
  if (active && active.id === e.pointerId) cancelActive();
  if (textAction && textAction.id === e.pointerId) textAction = null;
  textSkip = performance.now();   // kein Textfeld nachträglich öffnen
  if (lasso && lasso.id === e.pointerId) { pageEls[lasso.page].live.removeAttribute('d'); lasso = null; }
  if (snAction && snAction.id === e.pointerId) { pageEls[snAction.page].live.removeAttribute('d'); snAction = null; }
  if (mathTap && mathTap.id === e.pointerId) mathTap = null;
  const tn = (note.pages[t.page].notes || []).find((x) => x.id === t.id);
  if (snQuiz && tn && snHasContent(tn)) openSnPanel(t.page, t.id);
  else snShowBubble(t.page, t.id);
  return true;
}

// Sprechblase mit dem Inhalt, direkt unter der Stelle
let snBubble = null;   // { page, id }
function snShowBubble(i, id) {
  snClosePop();
  const page = note.pages[i], n = (page.notes || []).find((x) => x.id === id);
  if (!n) return;
  const a = snAnchors(n)[0], b = snABounds(page, a);
  const pop = document.createElement('div');
  pop.className = 'sn-pop';
  pop.style.setProperty('--c', snKeyOf(n.key).color);
  pop.innerHTML = snContentHtml(n) + (snHasContent(n)
    ? '<div class="sn-pop-actions"><button type="button" data-a="edit">Bearbeiten</button></div>'
    : '<div class="sn-pop-actions"><button type="button" data-a="del">Entfernen</button><button type="button" data-a="edit">Notiz schreiben</button></div>');
  const PW = pgW(page), cx = (b[0] + b[2]) / 2 / PW;
  pop.style.top = ((a.type === 'line' ? Math.max(a.y0, a.y1) + 8 : b[3] + 4) / pgH(page)) * 100 + '%';
  if (cx > 0.6) pop.style.right = Math.max(0, (1 - b[2] / PW) * 100 - 2) + '%';
  else pop.style.left = Math.max(1, (b[0] / PW) * 100 - 2) + '%';
  pageEls[i].wrap.append(pop);
  pop.addEventListener('pointerdown', (e) => e.stopPropagation());
  pop.querySelector('[data-a="edit"]').addEventListener('click', () => { snClosePop(); openSnPanel(i, id, true); });
  const del = pop.querySelector('[data-a="del"]');
  if (del) del.addEventListener('click', () => {
    snClosePop();
    snBeginSession(i);
    snRemove(i, id);
    snEndSession();
  });
  snPop = pop;
  snBubble = { page: i, id };
  drawPage(i);
}

// Inhalt einer Notiz (Text + Handschrift) als HTML
const SN_INK_W = 600, SN_INK_H = 260;
function snInkSvg(ink, cls = '') {
  if (!ink || !ink.length) return '';
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  ink.forEach((s) => { const b = itemBounds(s); x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); });
  return `<svg class="${cls}" viewBox="${num(x0 - 4)} ${num(y0 - 4)} ${num(x1 - x0 + 8)} ${num(y1 - y0 + 8)}">${ink.map(penSvg).join('')}</svg>`;
}
function snContentHtml(n) {
  const k = snKeyOf(n.key);
  if (snQuiz && !snRevealed.has(n.id)) return `<div class="sn-key" style="--c:${k.color}">${escXml(k.name)}</div><div class="sn-quiz-cover">? antippen zum Abfragen</div>`;
  return `<div class="sn-key" style="--c:${k.color}">${escXml(k.name)}</div>` +
    (n.text ? `<div class="sn-text">${escXml(n.text)}</div>` : '') + snInkSvg(n.ink, 'sn-ink-view') +
    (!snHasContent(n) ? `<div class="muted small-text">${n.mark ? 'Nur markiert' : '(leer)'}</div>` : '');
}

// Spalte neben der Seite (nur wenn genug Platz ist)
function snColumnOn() {
  return snColumn && !snAllHidden && pagesBox.clientWidth >= 1000 && note.pages.some((p) => snNumbered(p).length);
}
function snRenderColumns() {
  if (!note) return;
  const on = snColumnOn();
  pagesInner.classList.toggle('sn-cols', on);
  applyZoomLayout();
  pageEls.forEach((pe, i) => {
    pe.col.innerHTML = '';
    if (!on) return;
    const page = note.pages[i];
    const items = snNumbered(page).filter(({ n }) => snHasContent(n)).map(({ n, no }) => ({ n, no, top: snBounds(page, n)[1] / pgH(page) }));
    items.sort((a, b) => a.top - b.top);
    let bottom = 0;
    const h = pe.wrap.clientHeight;
    for (const { n, no, top } of items) {
      const card = document.createElement('div');
      card.className = 'sn-card';
      card.style.setProperty('--c', snKeyOf(n.key).color);
      card.innerHTML = `<span class="sn-no">${no}</span>` + snContentHtml(n);
      if (snOpen && snOpen.id === n.id) card.classList.add('open');
      card.addEventListener('click', () => openSnPanel(i, n.id));
      pe.col.append(card);
      const y = Math.max(top * h - 10, bottom);
      card.style.top = y + 'px';
      bottom = y + card.offsetHeight + 8;
    }
  });
}
window.addEventListener('resize', () => requestAnimationFrame(snRenderColumns));

// Karte beim Antippen einer Marke
function snClosePop() {
  if (snPop) { snPop.remove(); snPop = null; }
  if (snBubble) { const p = snBubble.page; snBubble = null; if (pageEls[p]) drawPage(p); }
}


// Werkzeug: Linie unter Wörter ziehen = Unterstreichung, sonst Rechteck = Bereich
function snDown(e, canvas) {
  e.preventDefault();
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  const r = canvas.getBoundingClientRect(), U = pageWi(Number(canvas.dataset.page));
  const p = [((e.clientX - r.left) / r.width) * U, ((e.clientY - r.top) / r.width) * U];
  snAction = { id: e.pointerId, page: Number(canvas.dataset.page), rect: r, x0: p[0], y0: p[1], x1: p[0], y1: p[1] };
  const live = pageEls[snAction.page].live;
  for (const a of ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'style', 'stroke-dasharray']) live.removeAttribute(a);
  const col = snKeyOf(snKey).color;
  live.setAttribute('stroke', col);
  live.setAttribute('fill', 'none');
  live.setAttribute('stroke-linecap', 'round');
}
function snShape(a) {
  const dx = a.x1 - a.x0, dy = a.y1 - a.y0;
  return Math.abs(dy) < 28 && Math.abs(dx) > 20 && Math.abs(dy) < Math.abs(dx) * 0.35 ? 'line' : 'rect';
}
function snMove(e) {
  e.preventDefault();
  const a = snAction;
  a.x1 = ((e.clientX - a.rect.left) / a.rect.width) * pageWi(a.page);
  a.y1 = ((e.clientY - a.rect.top) / a.rect.width) * pageWi(a.page);
  const live = pageEls[a.page].live;
  if (snShape(a) === 'line') {
    live.setAttribute('stroke-width', '3.2');
    live.removeAttribute('stroke-dasharray');
    live.setAttribute('d', `M${num(a.x0)} ${num(a.y0)}L${num(a.x1)} ${num(a.y1)}`);
  } else {
    live.setAttribute('stroke-width', '1.5');
    live.setAttribute('stroke-dasharray', '6 5');
    live.setAttribute('d', `M${num(a.x0)} ${num(a.y0)}H${num(a.x1)}V${num(a.y1)}H${num(a.x0)}Z`);
  }
}
function snUp(e) {
  const a = snAction;
  snAction = null;
  const live = pageEls[a.page].live;
  live.removeAttribute('d');
  live.removeAttribute('stroke-dasharray');
  if (Math.hypot(a.x1 - a.x0, a.y1 - a.y0) < 12) return;   // nur getippt
  const anchor = snShape(a) === 'line'
    ? { type: 'line', x0: a.x0, y0: a.y0, x1: a.x1, y1: a.y1 }
    : { type: 'rect', x: Math.min(a.x0, a.x1), y: Math.min(a.y0, a.y1), w: Math.abs(a.x1 - a.x0), h: Math.abs(a.y1 - a.y0) };
  if (snAddTo && snAddTo.page === a.page) return snAddAnchor(anchor);
  snCreate(a.page, anchor);
}

// ---------- Weitere Stellen zu einer Notiz hinzufügen ----------
let snAddTo = null;    // { page, id }

function snStartAdd(page, id) {
  snAddTo = { page, id };
  if (window.noteTool !== 'snote') $('[data-tool="snote"]').click();
  let bar = $('#sn-addbar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'sn-addbar';
    bar.className = 'sn-addbar';
    document.body.append(bar);
  }
  const n = note.pages[page].notes.find((x) => x.id === id);
  bar.style.setProperty('--c', snKeyOf(n.key).color);
  bar.innerHTML = '<span>Weitere Stelle unterstreichen, einrahmen oder per Lasso wählen</span><button type="button">Fertig</button>';
  bar.querySelector('button').addEventListener('click', snStopAdd);
  bar.style.top = pagesBox.getBoundingClientRect().top + 8 + 'px';
  bar.hidden = false;
  drawPage(page);
}

function snStopAdd() {
  const a = snAddTo;
  snAddTo = null;
  const bar = $('#sn-addbar');
  if (bar) bar.hidden = true;
  if (a && note.pages[a.page]) drawPage(a.page);
}

function snAddAnchor(anchor, items) {
  const { page, id } = snAddTo;
  const pg = note.pages[page];
  const own = !snSession;            // ohne offenes Panel: eigener Rückgängig-Schritt
  if (own) snBeginSession(page);
  const aid = snId();
  pg.notes = pg.notes.map((n) => (n.id === id ? { ...n, anchor: undefined, anchors: snAnchors(n).concat({ ...anchor, aid }) } : n));
  if (items) {
    const set = new Set(items);
    pg.strokes = pg.strokes.map((s) => (set.has(s) ? { ...s, sn: (s.sn || []).concat(aid) } : s));
  }
  drawPage(page);
  saveNote();
  const n = pg.notes.find((x) => x.id === id);
  toast(`Stelle hinzugefügt (jetzt ${snAnchors(n).length})`);
  if (snOpen && snOpen.id === id) snRenderAnchorList();
  if (own) snEndSession();
}

// Side Note an die Lasso-Auswahl hängen
function snFromSelection() {
  if (!sel) return;
  const b = selBounds(sel.items);
  const page = sel.page, items = sel.items;
  deselectImage();
  const anchor = { type: 'items', x: b.x - 4, y: b.y - 4, w: b.w + 8, h: b.h + 8 };
  if (snAddTo && snAddTo.page === page) return snAddAnchor(anchor, items);
  snCreate(page, anchor, items);
}

// ---------- Side-Note-Panel (statt eines Fensters) ----------
// Liegt neben der Seite (breit) oder unten (iPad hochkant). Die Seite bleibt bedienbar, die
// Werkzeugleiste auch: geschrieben wird mit dem gerade gewählten Stift, Farbe und Dicke,
// der Radierer radiert im Panel. Alles wird sofort gespeichert.
const SN_TEMPLATES = {
  'g-stil': ['Alliteration', 'Anapher', 'Antithese', 'Asyndeton', 'Polysyndeton', 'Chiasmus', 'Klimax', 'Hyperbaton', 'Trikolon', 'Parallelismus', 'Metapher', 'Personifikation', 'Rhetorische Frage', 'Litotes', 'Ellipse', 'Polyptoton', 'Hendiadyoin', 'Enjambement'],
  'g-uebers': ['wörtlich:', 'sinngemäß:', 'alternativ:', 'besser:'],
  'g-gram': ['AcI', 'NcI', 'PC', 'Abl. abs.', 'Gerundium', 'Gerundivum', 'Konjunktiv', 'Relativsatz', 'Dativus finalis', 'Genitivus obiectivus', 'Ablativus instrumentalis'],
  'g-wichtig': ['Klausur!', 'Nachfragen', 'Merken', 'Vokabel lernen']
};
const snTemplatesOf = (k) => k.templates || SN_TEMPLATES[k.id] || [];
const SN_INK = { w: 600, h: 300 };
let snOpen = null;         // { page, id }
let snQuiz = store.get('snQuiz', false);
let snLinks = store.get('snLinks2', false);
const snRevealed = new Set();
let snInkAct = null;
let snTplMore = false;
// Schreibfläche: 600 Einheiten breit, Höhe passend zur tatsächlichen Größe (Panel seitlich / unten)
function snInkH() {
  const r = $('#snp-ink').getBoundingClientRect();
  return r.width ? (SN_INK.w * r.height) / r.width : SN_INK.h;
}

const snNote = () => snOpen && (note.pages[snOpen.page].notes || []).find((x) => x.id === snOpen.id);
function snUpdate(fn) {
  const { page, id } = snOpen;
  const pg = note.pages[page];
  pg.notes = pg.notes.map((n) => (n.id === id ? fn({ ...n }) : n));
  drawPage(page);
  saveNote();
}

// Neue Notiz anlegen (leer) und gleich im Panel öffnen
function snCreate(page, anchor, items) {
  if (snOpen) closeSnPanel();
  const pg = note.pages[page];
  const session = { page, before: pg.strokes.slice(), nbefore: (pg.notes || []).slice() };
  const aid = snId(), id = snId();
  pg.notes = (pg.notes || []).concat({ id, key: snKey, anchors: [{ ...anchor, aid }], text: '', ink: [], mark: snMarkOnly || undefined });
  if (items) {
    const set = new Set(items);
    pg.strokes = pg.strokes.map((s) => (set.has(s) ? { ...s, sn: (s.sn || []).concat(aid) } : s));
  }
  drawPage(page);
  if (snMarkOnly) {
    // Nur markieren: kein Panel, gleich ein Rückgängig-Schritt
    pushHistory([{ page, before: session.before, after: pg.strokes.slice(), nbefore: session.nbefore, nafter: pg.notes.slice() }]);
    saveNote();
    return;
  }
  openSnPanel(page, id, true, session);
}

// Markierung ohne Inhalt?
const snHasContent = (n) => !!((n.text || '').trim() || (n.ink && n.ink.length));
let snMarkOnly = store.get('snMarkOnly', false);

function snRemove(page, id) {
  const pg = note.pages[page];
  const n = (pg.notes || []).find((x) => x.id === id);
  if (!n) return;
  const aids = new Set(snAnchors(n).map((a) => a.aid));
  pg.notes = pg.notes.filter((x) => x.id !== id);
  pg.strokes = pg.strokes.map((s) => (s.sn && s.sn.some((v) => aids.has(v)) ? { ...s, sn: s.sn.filter((v) => !aids.has(v)) } : s));
  if (snAddTo && snAddTo.id === id) snStopAdd();
  drawPage(page);
  saveNote();
}

function snPanelLayout() {
  const p = $('#sn-panel');
  if (p.hidden) { pagesBox.style.paddingBottom = ''; return; }
  const r = pagesBox.getBoundingClientRect();
  const side = r.width >= 1000;
  p.classList.toggle('side', side);
  p.classList.toggle('sheet', !side);
  if (side) { p.style.top = r.top + 10 + 'px'; p.style.height = ''; }
  else p.style.top = '';
  pagesBox.style.paddingBottom = side ? '' : p.offsetHeight + 'px';
}
window.addEventListener('resize', () => requestAnimationFrame(snPanelLayout));

// Eine Sitzung im Panel (öffnen … schließen) wird ein Rückgängig-Schritt
let snSession = null;
function snBeginSession(page, before) {
  const pg = note.pages[page];
  snSession = before || { page, before: pg.strokes.slice(), nbefore: (pg.notes || []).slice() };
}
function snEndSession() {
  const s = snSession;
  snSession = null;
  if (!s || !note.pages[s.page]) return;
  const pg = note.pages[s.page], after = pg.strokes.slice(), nafter = (pg.notes || []).slice();
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  if (same(after, s.before) && same(nafter, s.nbefore)) return;
  pushHistory([{ page: s.page, before: s.before, after, nbefore: s.nbefore, nafter }]);
}

function openSnPanel(page, id, fresh, session) {
  if (snOpen && (snOpen.page !== page || snOpen.id !== id)) closeSnPanel();
  if (!snOpen) snBeginSession(page, session);
  snOpen = { page, id, fresh };
  const n = snNote();
  if (!n) return;
  const p = $('#sn-panel');
  p.hidden = false;
  $('#snp-text').value = n.text || '';
  snRenderPanel();
  snPanelLayout();
  snRenderInk();          // erst jetzt ist die Größe der Schreibfläche bekannt
  pageEls[page] && drawPage(page);
  // Stelle sichtbar machen (z. B. aus der Übersicht oder der Abfrage)
  const b = snBounds(note.pages[page], n), pe = pageEls[page];
  if (pe) {
    const r = pe.svg.getBoundingClientRect(), box = pagesBox.getBoundingClientRect();
    const y = r.top + (b[1] / pageWi(page)) * r.width;
    const bottomFree = p.classList.contains('sheet') ? box.bottom - p.offsetHeight : box.bottom;
    if (y < box.top + 20 || y > bottomFree - 60) pagesBox.scrollBy({ top: y - box.top - 120, behavior: 'smooth' });
  }
  if (fresh && !snQuiz) setTimeout(() => $('#snp-text').focus(), 30);
}

function closeSnPanel() {
  if (!snOpen) return;
  const n = snNote(), { page, id } = snOpen;
  snOpen = null;
  snInkAct = null;
  $('#sn-panel').hidden = true;
  snPanelLayout();
  // leere Notiz ohne Inhalt nicht aufheben
  if (n && !snHasContent(n) && !n.mark) snRemove(page, id);
  else if (note.pages[page]) drawPage(page);
  snEndSession();
}

function snRenderPanel() {
  const n = snNote();
  if (!n) return closeSnPanel();
  const k = snKeyOf(n.key), p = $('#sn-panel');
  p.style.setProperty('--c', k.color);
  $('#snp-no').textContent = (note.pages[snOpen.page].notes.findIndex((x) => x.id === n.id) + 1);
  // Schlüssel
  const keys = $('#snp-keys');
  keys.innerHTML = '';
  snKeys().forEach((kk) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sn-chip' + (kk.id === n.key ? ' active' : '');
    b.style.setProperty('--c', kk.color);
    b.textContent = kk.name;
    b.addEventListener('click', () => {
      snKey = kk.id;
      store.set('snKey', snKey);
      snUpdate((m) => ({ ...m, key: kk.id }));
      snRenderPanel();
      renderColors();
    });
    keys.append(b);
  });
  // Vorlagen des Schlüssels
  const tp = $('#snp-templates');
  tp.innerHTML = '';
  const all = snTemplatesOf(k), shown = snTplMore ? all : all.slice(0, 6);
  shown.forEach((t) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = t;
    // Vorlage antippen nimmt dem Textfeld nicht den Fokus (sonst landet weiteres Tippen im Knopf)
    b.addEventListener('pointerdown', (e) => e.preventDefault());
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => {
      const ta = $('#snp-text');
      const cur = ta.value.replace(/\s+$/, '');
      ta.value = cur ? cur + (/[:]$/.test(cur) ? ' ' : '\n') + t + (/:$/.test(t) ? ' ' : '') : t + (/:$/.test(t) ? ' ' : '');
      snUpdate((m) => ({ ...m, text: ta.value }));
      if (/:$/.test(t)) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
    });
    tp.append(b);
  });
  if (all.length > 6) {
    const m = document.createElement('button');
    m.type = 'button';
    m.className = 'snp-more';
    m.textContent = snTplMore ? 'weniger' : `mehr … (${all.length - 6})`;
    m.addEventListener('pointerdown', (e) => e.preventDefault());
    m.addEventListener('click', () => { snTplMore = !snTplMore; snRenderPanel(); snPanelLayout(); });
    tp.append(m);
  }
  tp.hidden = !tp.children.length;
  // Abfrage-Modus: Inhalt verdecken, bis aufgedeckt
  const hidden = snQuiz && !snRevealed.has(n.id);
  $('#snp-body').hidden = hidden;
  $('#snp-quiz').hidden = !hidden;
  $('#snp-grade').hidden = !snQuiz || hidden;
  $('#snp-stats').textContent = n.quiz ? `gewusst ${n.quiz.ok || 0} × · nochmal ${n.quiz.bad || 0} ×` : '';
  snRenderInk();
  snRenderAnchorList();
}

function snRenderInk() {
  const n = snNote();
  if (!n) return;
  $('#snp-ink').setAttribute('viewBox', `0 0 ${SN_INK.w} ${num(snInkH())}`);
  $('#snp-ink').innerHTML = (n.ink || []).map(strokeSvg).join('') + (snInkAct && snInkAct.stroke ? strokeSvg(snInkAct.stroke) : '');
}

// Text: speichern beim Tippen (mit Schnell-Ersetzen wie in Textfeldern: -> →, ^2 ² …)
let snTextTimer = 0;
$('#snp-text').addEventListener('input', (e) => {
  const ta = e.target, pos = ta.selectionStart;
  if (e.inputType === 'insertText' && pos === ta.selectionEnd) {
    const before = ta.value.slice(0, pos);
    for (const [from, to] of textReplace ? REPLACE : []) {
      if (before.endsWith(from)) {
        ta.value = before.slice(0, -from.length) + to + ta.value.slice(pos);
        const np = pos - from.length + to.length;
        ta.setSelectionRange(np, np);
        break;
      }
    }
  }
  clearTimeout(snTextTimer);
  snTextTimer = setTimeout(() => snOpen && snUpdate((m) => ({ ...m, text: ta.value })), 300);
});
$('#snp-text').addEventListener('blur', () => { clearTimeout(snTextTimer); if (snOpen && snNote() && snNote().text !== $('#snp-text').value) snUpdate((m) => ({ ...m, text: $('#snp-text').value })); });

// Handschrift im Panel: Werkzeug, Farbe und Dicke kommen aus der Werkzeugleiste
(() => {
  const svg = $('#snp-ink');
  const pt = (e) => {
    const r = svg.getBoundingClientRect();
    const k = SN_INK.w / r.width;
    return [(e.clientX - r.left) * k, (e.clientY - r.top) * k, Math.round((e.pressure || 0.5) * 100) / 100];
  };
  const eraseAtInk = (x, y) => {
    const n = snNote(), r = eraserR();
    const keep = (n.ink || []).filter((s) => !strokeHit(s, x, y, r));
    if (keep.length !== (n.ink || []).length) { snUpdate((m) => ({ ...m, ink: keep })); snRenderInk(); }
  };
  svg.addEventListener('pointerdown', (e) => {
    if (!snOpen) return;
    if (e.pointerType === 'pen') lastPenTime = performance.now();
    if (e.pointerType === 'touch' && touchIsPalm(e.width, e.height)) return;   // Handballen
    e.preventDefault();
    try { svg.setPointerCapture(e.pointerId); } catch {}
    const [x, y, p] = pt(e);
    const penEraser = e.pointerType === 'pen' && ((e.buttons & 32) || (e.buttons & 2));
    if (penEraser || tool === 'eraser') { snInkAct = { id: e.pointerId, erase: true }; eraseAtInk(x, y); return; }
    const marker = tool === 'marker';
    const stroke = { tool: marker ? 'marker' : 'pen', color: (marker ? MARKER_COLORS : PEN_COLORS)[colorSel[marker ? 'marker' : 'pen']], size, pts: [x, y, p] };
    if (tool === 'ball' || tool === 'brush') stroke.style = tool;
    snInkAct = { id: e.pointerId, stroke, pressure: p };
    snRenderInk();
  });
  svg.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'pen') notePenMove(e);
    const a = snInkAct;
    if (!a || e.pointerId !== a.id) return;
    e.preventDefault();
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const ev of evs.length ? evs : [e]) {
      const [x, y, p] = pt(ev);
      if (a.erase) { eraseAtInk(x, y); continue; }
      const q = a.stroke.pts, k = q.length;
      if (Math.hypot(x - q[k - 3], y - q[k - 2]) < 0.6) continue;
      a.pressure = a.pressure * 0.65 + p * 0.35;
      q.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(a.pressure * 100) / 100);
    }
    if (!a.erase) { a.stroke = { ...a.stroke }; snRenderInk(); }
  });
  const end = (e) => {
    const a = snInkAct;
    if (!a || e.pointerId !== a.id) return;
    snInkAct = null;
    if (a.stroke) snUpdate((m) => ({ ...m, ink: (m.ink || []).concat(a.stroke) }));
    snRenderInk();
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
})();
$('#snp-ink-undo').addEventListener('click', () => { snUpdate((m) => ({ ...m, ink: (m.ink || []).slice(0, -1) })); snRenderInk(); });
$('#snp-close').addEventListener('click', closeSnPanel);
$('#snp-delete').addEventListener('click', () => {
  if (!snOpen || !confirm('Diese Side Note löschen?')) return;
  const { page, id } = snOpen;
  snOpen = null;
  $('#sn-panel').hidden = true;
  snPanelLayout();
  snRemove(page, id);
  snEndSession();
});
$('#snp-add').addEventListener('click', () => { if (snOpen) snStartAdd(snOpen.page, snOpen.id); });

// Stellen der Notiz (mit ✕ entfernen)
const SN_TYPE_NAMES = { line: 'Unterstreichung', rect: 'Bereich', items: 'Auswahl' };
function snRenderAnchorList() {
  const box = $('#snp-anchors'), n = snNote();
  box.innerHTML = '';
  if (!n) return;
  const list = snAnchors(n);
  list.forEach((a, j) => {
    const row = document.createElement('span');
    row.className = 'sn-anchor';
    row.innerHTML = `${j + 1}. ${SN_TYPE_NAMES[a.type] || 'Stelle'}` + (list.length > 1 ? ' <button type="button" aria-label="Stelle entfernen">✕</button>' : '');
    const x = row.querySelector('button');
    if (x) x.addEventListener('click', () => {
      const pg = note.pages[snOpen.page];
      if (a.type === 'items') pg.strokes = pg.strokes.map((s) => (s.sn && s.sn.includes(a.aid) ? { ...s, sn: s.sn.filter((v) => v !== a.aid) } : s));
      snUpdate((m) => ({ ...m, anchor: undefined, anchors: snAnchors(m).filter((_, k) => k !== j) }));
      snRenderAnchorList();
    });
    box.append(row);
  });
}

// ---------- Abfrage-Modus ----------
// Inhalte sind verdeckt. Marke antippen → aufdecken → "Gewusst" / "Nochmal" → nächste Notiz.
function setSnQuiz(on) {
  snQuiz = on;
  store.set('snQuiz', on);
  snRevealed.clear();
  if (snOpen) snRenderPanel();
  refreshSn();
}
$('#snp-reveal').addEventListener('click', () => { const n = snNote(); if (n) { snRevealed.add(n.id); snRenderPanel(); refreshSn(); } });
function snGrade(ok) {
  const n = snNote();
  if (!n) return;
  snUpdate((m) => ({ ...m, quiz: { ok: ((m.quiz && m.quiz.ok) || 0) + (ok ? 1 : 0), bad: ((m.quiz && m.quiz.bad) || 0) + (ok ? 0 : 1) } }));
  // nächste sichtbare Notiz (gleiche Seite, dann folgende Seiten)
  const all = [];
  note.pages.forEach((pg, i) => snNumbered(pg).forEach(({ n: m }) => snHasContent(m) && all.push([i, m.id])));
  const at = all.findIndex(([i, id]) => i === snOpen.page && id === n.id);
  const next = all.slice(at + 1).find(([, id]) => !snRevealed.has(id));
  if (next) openSnPanel(next[0], next[1]);
  else { closeSnPanel(); toast('Abfrage fertig – alle Side Notes durch'); }
}
$('#snp-ok').addEventListener('click', () => snGrade(true));
$('#snp-again').addEventListener('click', () => snGrade(false));

// ---------- Übersicht aller Side Notes (alle Notizen) ----------
let snOvKey = 'all';
async function openSnOverview() {
  let all = [];
  try { all = await noteDb.all(); } catch {}
  all = all.filter((n) => n.id !== note.id).concat(note);
  const render = () => {
    const chips = $('#snov-keys');
    chips.innerHTML = '';
    [{ id: 'all', name: 'Alle', color: '#8e8e93' }].concat(snGlobal).forEach((k) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sn-chip' + (snOvKey === k.id ? ' active' : '');
      b.style.setProperty('--c', k.color);
      b.textContent = k.name;
      b.addEventListener('click', () => { snOvKey = k.id; render(); });
      chips.append(b);
    });
    const q = $('#snov-search').value.trim().toLowerCase();
    const list = $('#snov-list');
    list.innerHTML = '';
    let count = 0;
    for (const nt of all.sort((a, b) => b.updated - a.updated)) {
      nt.pages.forEach((pg, pi) => (pg.notes || []).forEach((sn, j) => {
        if (snOvKey !== 'all' && sn.key !== snOvKey) return;
        if (!snHasContent(sn)) return;
        if (q && !((sn.text || '') + ' ' + noteName(nt)).toLowerCase().includes(q)) return;
        const k = snGlobal.find((x) => x.id === sn.key) || (nt.keys || []).find((x) => x.id === sn.key) || { name: 'Ohne Schlüssel', color: '#8e8e93' };
        const li = document.createElement('li');
        li.className = 'snov-item';
        li.style.setProperty('--c', k.color);
        li.innerHTML = `<div class="snov-head"><span class="sn-key">${escXml(k.name)}</span><span class="muted small-text">${escXml(noteName(nt))} · S. ${pi + 1} · Nr. ${j + 1}</span></div>` +
          (sn.text ? `<div class="sn-text">${escXml(sn.text)}</div>` : '') + snInkSvg(sn.ink, 'sn-ink-view');
        li.addEventListener('click', async () => {
          $('#snov-dialog').close();
          if (nt.id !== note.id) await openNote(nt);
          setTimeout(() => openSnPanel(pi, sn.id), 60);
        });
        list.append(li);
        count++;
      }));
    }
    if (!count) list.innerHTML = '<li class="muted">Keine Side Notes gefunden</li>';
  };
  $('#snov-search').oninput = render;
  render();
  $('#snov-dialog').showModal();
}

// ---------- Schlüssel (Ebenen) in der Werkzeugleiste und im Ebenen-Dialog ----------
// In der Leiste nur ein Knopf: aktueller Schlüssel ▾ – öffnet die Liste (auswählen, ein-/ausblenden, verwalten)
function renderSnBar(g) {
  const k = snKeyOf(snKey);
  const b = document.createElement('button');
  b.className = 'tool sn-current sn-layers-btn';
  b.style.setProperty('--c', k.color);
  b.title = 'Schlüssel und Ebenen';
  b.innerHTML = `<span class="dot"></span><span class="nm">${snQuiz ? 'Abfrage · ' : ''}${escXml(k.name)}</span><span>▾</span>`;
  b.addEventListener('click', openSnKeysDialog);
  const m = document.createElement('button');
  m.className = 'tool sn-mode' + (snMarkOnly ? ' active' : '');
  m.title = snMarkOnly ? 'Nur markieren (ohne Notiz) – antippen für: mit Notiz' : 'Mit Notiz – antippen für: nur markieren';
  m.innerHTML = snMarkOnly ? '<span>Nur</span><span>Strich</span>' : '<span>mit</span><span>Notiz</span>';
  m.addEventListener('click', () => {
    snMarkOnly = !snMarkOnly;
    store.set('snMarkOnly', snMarkOnly);
    renderColors();
    toast(snMarkOnly ? 'Nur markieren: Unterstreichen ohne Notiz' : 'Mit Notiz: nach dem Unterstreichen öffnet sich das Panel');
  });
  g.append(b, m);
}

function openSnKeysDialog() {
  renderSnKeysDialog();
  $('#snkeys-dialog').showModal();
}

function renderSnKeysDialog() {
  const list = $('#snkeys-list');
  list.innerHTML = '';
  snKeys().forEach((k) => {
    const row = document.createElement('div');
    row.className = 'snk-row' + (k.id === snKey ? ' current' : '');
    const hidden = snHidden.has(k.id);
    row.innerHTML = `<button type="button" class="snk-eye" aria-label="Ein-/ausblenden">${hidden ? '◌' : '●'}</button>` +
      `<button type="button" class="snk-color" style="--c:${k.color}" aria-label="Farbe ändern"></button>` +
      `<span class="snk-name">${escXml(k.name)}</span><span class="muted small-text">${k.global ? 'Global' : 'Diese Notiz'}</span>` +
      `<button type="button" class="btn link snk-style">${(SN_STYLES.find(([v]) => v === snStyleOf(k)) || SN_STYLES[0])[1]}</button><button type="button" class="btn link snk-tpl">Vorlagen</button><button type="button" class="btn link snk-ren">Umbenennen</button><button type="button" class="btn link danger-text snk-del">Löschen</button>`;
    row.style.opacity = hidden ? 0.5 : 1;
    const update = (fn) => {
      if (k.global) snGlobal = snGlobal.map((x) => (x.id === k.id ? fn({ ...x }) : x)).filter(Boolean);
      else { note.keys = (note.keys || []).map((x) => (x.id === k.id ? fn({ ...x }) : x)).filter(Boolean); saveNote(); }
      snSaveKeys();
      renderSnKeysDialog();
      refreshSn();
    };
    row.querySelector('.snk-name').addEventListener('click', () => {   // Name antippen = auswählen
      snKey = k.id;
      store.set('snKey', snKey);
      renderSnKeysDialog();
      renderColors();
    });
    row.querySelector('.snk-eye').addEventListener('click', () => {
      if (snHidden.has(k.id)) snHidden.delete(k.id); else snHidden.add(k.id);
      snSaveKeys();
      renderSnKeysDialog();
      refreshSn();
    });
    row.querySelector('.snk-color').addEventListener('click', () => update((x) => ({ ...x, color: SN_COLORS[(SN_COLORS.indexOf(x.color) + 1) % SN_COLORS.length] })));
    row.querySelector('.snk-style').addEventListener('click', () => {
      const j = SN_STYLES.findIndex(([v]) => v === snStyleOf(k));
      update((x) => ({ ...x, style: SN_STYLES[(j + 1) % SN_STYLES.length][0] }));
    });
    row.querySelector('.snk-tpl').addEventListener('click', () => {
      const v = prompt('Vorlagen für „' + k.name + '“ (mit Komma trennen):', snTemplatesOf(k).join(', '));
      if (v !== null) update((x) => ({ ...x, templates: v.split(',').map((t) => t.trim()).filter(Boolean) }));
    });
    row.querySelector('.snk-ren').addEventListener('click', () => {
      const name = (prompt('Neuer Name:', k.name) || '').trim().slice(0, 30);
      if (name) update((x) => ({ ...x, name }));
    });
    row.querySelector('.snk-del').addEventListener('click', () => {
      if (confirm(`Schlüssel „${k.name}“ löschen? Side Notes damit bleiben erhalten, werden aber grau.`)) update(() => null);
    });
    list.append(row);
  });
  $('#snk-all').checked = !snAllHidden;
  $('#snk-col').checked = snColumn;
  $('#snk-links').checked = snLinks;
  $('#snk-quiz').checked = snQuiz;
}

function snNewKey(global) {
  const name = (prompt(global ? 'Name des Schlüssels (für alle Notizen):' : 'Name des Schlüssels (nur diese Notiz):') || '').trim().slice(0, 30);
  if (!name) return;
  const used = snKeys().map((k) => k.color);
  const k = { id: (global ? 'g' : 'l') + Date.now().toString(36), name, color: SN_COLORS.find((c) => !used.includes(c)) || SN_COLORS[0] };
  if (global) snGlobal.push(k);
  else { note.keys = (note.keys || []).concat(k); saveNote(); }
  snKey = k.id;
  store.set('snKey', snKey);
  snSaveKeys();
  renderSnKeysDialog();
  refreshSn();
}
$('#snk-add-global').addEventListener('click', () => snNewKey(true));
$('#snk-add-local').addEventListener('click', () => snNewKey(false));
$('#snk-all').addEventListener('change', (e) => { snAllHidden = !e.target.checked; snSaveKeys(); refreshSn(); });
$('#snk-col').addEventListener('change', (e) => { snColumn = e.target.checked; store.set('snColumn2', snColumn); refreshSn(); });
$('#snk-links').addEventListener('change', (e) => { snLinks = e.target.checked; store.set('snLinks2', snLinks); refreshSn(); });
$('#snk-quiz').addEventListener('change', (e) => setSnQuiz(e.target.checked));
$('#snk-overview').addEventListener('click', () => { $('#snkeys-dialog').close(); openSnOverview(); });

function refreshSn() {
  if (!note) return;
  pageEls.forEach((_, i) => drawPage(i));
  renderColors();
  if (snOpen) snRenderPanel();
}

// ---------- Export: Markierungen als Striche, Notizen als eigene Seite ----------
function snLighten(hex, f) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return '#' + c.map((v) => Math.round(v + (255 - v) * f).toString(16).padStart(2, '0')).join('');
}
function snMarkItems(page, withNo) {
  const out = [];
  for (const { n, no } of snNumbered(page)) {
    const k = snKeyOf(n.key), col = k.color, style = snStyleOf(k);
    const line = (pts, size) => ({ tool: 'pen', style: 'ball', shape: true, color: col, size, pts: pts.flatMap(([x, y]) => [x, y, 0.5]) });
    const band = (pts) => ({ tool: 'marker', shape: true, color: snLighten(col, 0.55), size: 1.75, pts: pts.flatMap(([x, y]) => [x, y, 0.5]) });
    const anchors = snAnchors(n);
    if (snLinks) for (let j = 1; j < anchors.length; j++) out.push(line([snACenter(page, anchors[j - 1]), snACenter(page, anchors[j])], 0.6));
    for (const a of anchors) {
      if (a.type === 'line') {
        for (const p of snLinePolys(a, style)) {
          if (style === 'marker') out.push(band(p));
          else if (style === 'dotted') {
            const d = snLineDir(a);
            for (let t = 0; t <= d.L; t += 6.5) out.push(line([[d.x0 + d.ux * t, d.y0 + d.uy * t]], 2.4));
          } else out.push(line(p, style === 'line' ? 1.9 : 1.3));
        }
      } else {
        const b = snABounds(page, a);
        if (style === 'marker') out.push({ ...band([[b[0], (b[1] + b[3]) / 2], [b[2], (b[1] + b[3]) / 2]]), size: Math.max(1, (b[3] - b[1]) / 16) });
        else out.push(line([[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]], 1.1));
      }
    }
    if (withNo && snHasContent(n)) {
      // kleine hochgestellte Zahl, damit die Liste zuzuordnen ist
      const a = anchors[anchors.length - 1], b = snABounds(page, a);
      const x = a.type === 'line' ? Math.max(a.x0, a.x1) + 3 : b[2] + 3, y = a.type === 'line' ? Math.min(a.y0, a.y1) - 34 : b[1] - 4;
      out.push({ tool: 'text', x, y, w: 30, size: 13, color: col, text: String(no), paras: [{ spans: [{ t: String(no), b: true }] }] });
    }
  }
  return out;
}

// Seiten für den Export: jede Seite mit Markierungen, danach eine Liste ihrer Side Notes
function snExportPages(pages, withList) {
  const out = [];
  pages.forEach((page) => {
    const notes = snNumbered(page).filter(({ n }) => snHasContent(n));
    if (!snNumbered(page).length) { out.push(page); return; }
    out.push({ ...page, strokes: page.strokes.concat(snMarkItems(page, withList)) });
    if (!withList || !notes.length) return;
    const pageNo = note.pages.indexOf(page) + 1;
    let list = { strokes: [], plain: true }, y = 70;
    const head = () => list.strokes.push({ tool: 'text', x: 70, y: 50, w: 860, size: 26, color: '#1c1c1e', text: '', paras: [{ h: true, spans: [{ t: `Side Notes – Seite ${pageNo}` }] }] });
    head();
    y = 110;
    for (const { n, no } of notes) {
      const k = snKeyOf(n.key);
      const paras = [{ spans: [{ t: `${no}  ${k.name}`, b: true, c: k.color }] }].concat((n.text || '').split('\n').map((l) => ({ spans: [{ t: l }] })));
      let t = { tool: 'text', x: 70, y, w: 860, size: 20, color: '#1c1c1e', text: '', paras };
      const h = layoutText(t).h;
      let inkH = 0, inkItems = [];
      if (n.ink && n.ink.length) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        n.ink.forEach((s) => { const b = itemBounds(s); x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); });
        const kk = Math.min(1, 520 / Math.max(1, x1 - x0));
        inkH = (y1 - y0) * kk + 10;
        inkItems = n.ink.map((s) => transformItem(s, kk, x0, y0, 90, 0));
      }
      if (y + h + inkH > PAGE_H - 60 && list.strokes.length > 1) {
        out.push(list);
        list = { strokes: [], plain: true };
        head();
        y = 110;
        t = { ...t, y };
      }
      list.strokes.push(t);
      y += h + 4;
      inkItems.forEach((s) => list.strokes.push(transformItem(s, 1, 0, 0, 0, y)));
      y += inkH + 18;
    }
    out.push(list);
  });
  return out;
}

// ---------- Seitenübersicht ----------
// Alle Seiten als Vorschaubilder: antippen = hinspringen, ziehen = verschieben,
// Knöpfe: doppeln, leere Seite danach, löschen. Jede Aktion lässt sich rückgängig machen.
const THUMB_W = 170;
let ovDrag = null;

function openPageOverview() {
  commitEditor();
  if (snOpen) closeSnPanel();
  $('#page-overview').hidden = false;
  renderPageOverview();
}
function closePageOverview() { $('#page-overview').hidden = true; }

// Seiten-Vorschau zeichnen: ohne das große Seitenbild dauerhaft im Speicher zu halten
const poCanvas = document.createElement('canvas');
let poObs = null;
async function poThumb(img, page) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.round(THUMB_W * dpr), H = Math.round((THUMB_W * pgH(page) / pgW(page)) * dpr), k = W / pgW(page);
  let bgImg = null;
  if (page.bg && page.bg.data) {
    const u = URL.createObjectURL(new Blob([page.bg.data], { type: 'image/jpeg' }));
    bgImg = await new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = u; });
    URL.revokeObjectURL(u);
  }
  poCanvas.width = W; poCanvas.height = H;
  const ctx = poCanvas.getContext('2d');
  ctx.setTransform(k, 0, 0, k, 0, 0);
  drawPaper(ctx, note.paper, pgH(page), page.tpl, pgW(page), paperSp(note.paper));
  if (bgImg) ctx.drawImage(bgImg, page.bg.x, page.bg.y, page.bg.width, page.bg.height);
  page.strokes.forEach((st) => drawStroke(ctx, st));
  img.src = poCanvas.toDataURL('image/jpeg', 0.8);
}

function renderPageOverview() {
  const grid = $('#po-grid');
  grid.innerHTML = '';
  if (poObs) poObs.disconnect();
  poObs = 'IntersectionObserver' in window ? new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    poObs.unobserve(e.target);
    const pg = note.pages[Number(e.target.dataset.i)];
    if (pg) poThumb(e.target, pg);
  }), { root: grid.closest('.page-overview') || null, rootMargin: '400px' }) : null;
  const cur = viewCenter().page;
  note.pages.forEach((page, i) => {
    const item = document.createElement('div');
    item.className = 'po-item' + (i === cur ? ' current' : '');
    item.dataset.i = i;
    // Vorschau als kleines Bild, erst wenn sie in Sicht kommt (bei Büchern mit 300 Seiten wichtig)
    const c = document.createElement('img');
    c.className = 'po-thumb';
    c.alt = '';
    c.style.aspectRatio = `${pgW(page)} / ${pgH(page)}`;
    c.dataset.i = i;
    if (poObs) poObs.observe(c); else poThumb(c, page);
    const bar = document.createElement('div');
    bar.className = 'po-bar';
    bar.innerHTML = `<span class="po-no">${i + 1}</span>` +
      '<button type="button" data-a="rot" title="Um 90° drehen">↻</button>' +
      '<button type="button" data-a="dup" title="Doppeln">⧉</button>' +
      '<button type="button" data-a="add" title="Leere Seite danach">＋</button>' +
      `<button type="button" data-a="del" title="Löschen"${note.pages.length < 2 ? ' disabled' : ''}>🗑</button>`;
    item.append(c, bar);
    bar.addEventListener('pointerdown', (e) => e.stopPropagation());
    bar.querySelector('[data-a="rot"]').addEventListener('click', async () => {
      await rotatePage(i, 1);
      renderPageOverview();
    });
    bar.querySelector('[data-a="dup"]').addEventListener('click', () => {
      if (note.pages.length >= MAX_PAGES) return toast('Maximale Seitenzahl erreicht');
      pagesChange(() => note.pages.splice(i + 1, 0, copyPages([page])[0]));
      renderPageOverview();
    });
    bar.querySelector('[data-a="add"]').addEventListener('click', () => {
      if (note.pages.length >= MAX_PAGES) return toast('Maximale Seitenzahl erreicht');
      pagesChange(() => note.pages.splice(i + 1, 0, blankPage(page)));
      renderPageOverview();
    });
    bar.querySelector('[data-a="del"]').addEventListener('click', () => {
      if (note.pages.length < 2) return;
      pagesChange(() => note.pages.splice(i, 1));
      renderPageOverview();
      toast('Seite gelöscht – Rückgängig holt sie zurück');
    });
    item.addEventListener('pointerdown', (e) => ovDown(e, item, i));
    grid.append(item);
  });
  $('#po-count').textContent = `${note.pages.length} ${note.pages.length === 1 ? 'Seite' : 'Seiten'}`;
}

// Antippen springt zur Seite, Ziehen verschiebt sie
function ovDown(e, item, i) {
  if (e.button > 0) return;
  e.preventDefault();
  try { item.setPointerCapture(e.pointerId); } catch {}
  ovDrag = { id: e.pointerId, item, from: i, x: e.clientX, y: e.clientY, moving: false, to: i };
  const move = (ev) => {
    if (ev.pointerId !== ovDrag.id) return;
    const dx = ev.clientX - ovDrag.x, dy = ev.clientY - ovDrag.y;
    if (!ovDrag.moving && Math.hypot(dx, dy) < 10) return;
    ovDrag.moving = true;
    item.classList.add('dragging');
    item.style.transform = `translate(${dx}px, ${dy}px)`;
    item.style.pointerEvents = 'none';
    const under = document.elementFromPoint(ev.clientX, ev.clientY);
    const target = under && under.closest('.po-item');
    document.querySelectorAll('.po-item.drop').forEach((x) => x.classList.remove('drop'));
    if (target && target !== item) { target.classList.add('drop'); ovDrag.to = Number(target.dataset.i); }
  };
  const up = (ev) => {
    if (ev.pointerId !== ovDrag.id) return;
    item.removeEventListener('pointermove', move);
    item.removeEventListener('pointerup', up);
    item.removeEventListener('pointercancel', up);
    const d = ovDrag;
    ovDrag = null;
    if (!d.moving) {
      if (ev.type === 'pointercancel') return;
      closePageOverview();
      pageEls[i] && pageEls[i].wrap.scrollIntoView({ block: 'start' });
      return;
    }
    if (d.to !== d.from) {
      pagesChange(() => { const [p] = note.pages.splice(d.from, 1); note.pages.splice(d.to, 0, p); });
    }
    renderPageOverview();
  };
  item.addEventListener('pointermove', move);
  item.addEventListener('pointerup', up);
  item.addEventListener('pointercancel', up);
}

$('#page-overview-btn').addEventListener('click', openPageOverview);
$('#po-close').addEventListener('click', closePageOverview);
$('#po-add').addEventListener('click', () => {
  if (note.pages.length >= MAX_PAGES) return toast('Maximale Seitenzahl erreicht');
  pagesChange(() => note.pages.push(blankPage(note.pages[note.pages.length - 1])));
  renderPageOverview();
});

// ---------- Favoriten ----------
// Gespeicherte Werkzeuge: Stifte und Text mit Farbe und Dicke, der Radierer mit Größe und Art,
// alle anderen (Lasso, Laser, Formel …) als schneller Knopf. Antippen = umschalten,
// lange drücken (oder Rechtsklick) = entfernen, ☆ = aktuelles Werkzeug merken. Anzahl: Einstellungen.
let FAV_MAX = store.get('favMax', 4);
let penFavs = store.get('penFavs', []);
const FAV_COLORED = new Set(['pen', 'ball', 'brush', 'marker', 'text']);   // Text nimmt Farbe/Größe des Stifts
const favKey = (t) => (t === 'marker' ? 'marker' : 'pen');
const TOOL_NAMES = { pen: 'Füller', ball: 'Kugelschreiber', brush: 'Pinsel', marker: 'Textmarker', text: 'Text', eraser: 'Radierer', lasso: 'Lasso', select: 'Auswahl-Pfeil', laser: 'Laserpointer', snote: 'Side Notes', math: 'Formel', graph: 'Kurve', coord: 'Koordinatensystem' };

function favColor(f) { return f.color || (f.tool === 'marker' ? MARKER_COLORS : PEN_COLORS)[f.c] || '#1c1c1e'; }
function favActive(f) {
  if (tool !== f.tool) return false;
  if (FAV_COLORED.has(f.tool)) { const k = favKey(f.tool); return (k === 'marker' ? MARKER_COLORS : PEN_COLORS)[colorSel[k]] === favColor(f) && size === f.size; }
  if (f.tool === 'eraser') return size === f.size && (!f.mode || f.mode === eraserMode);
  return true;
}
function favSame(a, b) {
  if (a.tool !== b.tool) return false;
  if (FAV_COLORED.has(a.tool)) return favColor(a) === favColor(b) && a.size === b.size;
  if (a.tool === 'eraser') return a.size === b.size && a.mode === b.mode;
  return true;
}

function renderFavs() {
  const g = $('#fav-group');
  if (!g) return;
  g.innerHTML = '';
  penFavs.forEach((f, j) => {
    const b = document.createElement('button');
    const colored = FAV_COLORED.has(f.tool);
    b.className = 'tool fav' + (colored ? '' : ' fav-plain') + (favActive(f) ? ' active' : '');
    if (colored) b.style.setProperty('--c', favColor(f));
    const icon = document.querySelector(`#toolbar [data-tool="${f.tool}"] svg`);
    const dot = colored || f.tool === 'eraser' ? `<i style="width:${sizeDot(f.size)}px;height:${sizeDot(f.size)}px"></i>` : '';
    b.innerHTML = (icon ? icon.outerHTML : TOOL_NAMES[f.tool] || f.tool) + dot;
    b.title = `${TOOL_NAMES[f.tool] || f.tool} – Favorit (lange drücken zum Entfernen)`;
    b.setAttribute('aria-label', `Favorit: ${TOOL_NAMES[f.tool] || f.tool}`);
    let timer = 0, long = false;
    b.addEventListener('pointerdown', () => { long = false; timer = setTimeout(() => { long = true; removeFav(j); }, 650); });
    const stop = () => clearTimeout(timer);
    b.addEventListener('pointerup', stop);
    b.addEventListener('pointerleave', stop);
    b.addEventListener('pointercancel', stop);
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); stop(); long = true; removeFav(j); });
    b.addEventListener('click', () => { if (!long) applyFav(f); });
    g.append(b);
  });
  if (penFavs.length < FAV_MAX) {
    const add = document.createElement('button');
    add.className = 'tool fav-add';
    add.setAttribute('aria-label', 'Aktuelles Werkzeug als Favorit merken');
    add.title = 'Aktuelles Werkzeug als Favorit merken';
    add.textContent = '☆';
    add.addEventListener('click', () => {
      if (!TOOL_NAMES[tool]) return toast('Erst ein Werkzeug wählen');
      let f;
      if (FAV_COLORED.has(tool)) { const k = favKey(tool); f = { tool, color: (k === 'marker' ? MARKER_COLORS : PEN_COLORS)[colorSel[k]], size }; }
      else if (tool === 'eraser') f = { tool, size, mode: eraserMode };
      else f = { tool };
      if (penFavs.some((x) => favSame(x, f))) return toast('Das gibt es schon als Favorit');
      penFavs = penFavs.concat(f);
      store.set('penFavs', penFavs);
      renderFavs();
      toast(`${TOOL_NAMES[tool]} als Favorit gespeichert`);
    });
    g.append(add);
  }
}

function applyFav(f) {
  const btn = document.querySelector(`#toolbar [data-tool="${f.tool}"]`);
  if (btn) btn.click();
  if (FAV_COLORED.has(f.tool)) {
    const k = favKey(f.tool), pal = k === 'marker' ? MARKER_COLORS : PEN_COLORS, c = favColor(f);
    let i = pal.indexOf(c);
    if (i < 0) { i = colorSel[k]; pal[i] = c; store.set(k === 'marker' ? 'markerPalette' : 'penPalette', pal.slice()); }
    colorSel[k] = i;
    store.set('noteColors', colorSel);
    setSize(f.size);
    renderColors();
  } else if (f.tool === 'eraser') {
    if (f.mode) { eraserMode = f.mode; store.set('eraserMode', f.mode); }
    if (f.size) setSize(f.size);
    renderColors();
  }
  renderFavs();
}

function removeFav(j) {
  if (!confirm('Diesen Favoriten entfernen?')) return;
  penFavs = penFavs.filter((_, k) => k !== j);
  store.set('penFavs', penFavs);
  renderFavs();
}
function setFavMax(n) { FAV_MAX = n; store.set('favMax', n); renderFavs(); }

// ---------- Kurven-Werkzeug ----------
// Punkte in ein Koordinatensystem tippen (rasten auf den Kästchen ein) → die App legt eine
// Kurve hindurch: automatisch passende Funktionsart, Gerade, Parabel, 3. Grades, Exponential
// oder glatt durch alle Punkte. Antippen einer fertigen Kurve öffnet ihre Punkte wieder.
// Das Koordinatensystem merkt sich Ursprung und Einheit an seiner x-Achse (s.csys).
let graphDraft = null;   // { page, cs, pts: [[ux, uy]], mode, gid?, color, size }
let graphTap = null;
let graphMode = store.get('graphMode', 'auto');
let graphEq = store.get('graphEq', true);
let graphPts = store.get('graphPts', true);
const GRAPH_MODES = [['auto', 'Automatisch'], ['line', 'Gerade'], ['quad', 'Parabel'], ['cubic', '3. Grades'], ['exp', 'Exponential'], ['smooth', 'Glatt']];

const csOf = (page, id) => (page.strokes.find((s) => s.csys && s.csys.id === id) || {}).csys;
function csAt(page, x, y) {
  for (let k = page.strokes.length - 1; k >= 0; k--) {
    const c = page.strokes[k].csys;
    if (c && x >= c.x0 - 6 && x <= c.x1 + 6 && y >= c.y0 - 6 && y <= c.y1 + 6) return c;
  }
  return null;
}
const csToUnit = (c, x, y) => [(x - c.ox) / c.U, (c.oy - y) / c.U];
const csToPage = (c, ux, uy) => [c.ox + ux * c.U, c.oy - uy * c.U];

// Lineares Gleichungssystem (klein) lösen
function solveLin(A, b) {
  const n = b.length, M = A.map((r, i) => r.concat(b[i]));
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}
// Polynom vom Grad d (kleinste Quadrate) → Koeffizienten [a0, a1, …]
function fitPoly(pts, d) {
  if (pts.length < d + 1) return null;
  const A = [], b = [];
  for (let i = 0; i <= d; i++) {
    A.push([]);
    for (let j = 0; j <= d; j++) A[i].push(pts.reduce((s, [x]) => s + x ** (i + j), 0));
    b.push(pts.reduce((s, [x, y]) => s + y * x ** i, 0));
  }
  return solveLin(A, b);
}
const polyF = (c) => (x) => c.reduce((s, a, i) => s + a * x ** i, 0);

function graphFit(pts, mode) {
  const xs = new Set(pts.map((p) => p[0]));
  if (pts.length < 2 || xs.size < 2) return null;
  const make = (m) => {
    if (m === 'line') { const c = fitPoly(pts, 1); return c && { mode: m, f: polyF(c), c }; }
    if (m === 'quad') { const c = pts.length >= 3 && fitPoly(pts, 2); return c && { mode: m, f: polyF(c), c }; }
    if (m === 'cubic') { const c = pts.length >= 4 && fitPoly(pts, 3); return c && { mode: m, f: polyF(c), c }; }
    if (m === 'exp') {
      if (pts.length < 2 || pts.some(([, y]) => y <= 0)) return null;
      const c = fitPoly(pts.map(([x, y]) => [x, Math.log(y)]), 1);
      if (!c) return null;
      const a = Math.exp(c[0]), q = Math.exp(c[1]);
      return { mode: m, f: (x) => a * q ** x, a, q };
    }
    return { mode: 'smooth' };
  };
  if (mode !== 'auto') return make(mode);
  // Automatisch: die einfachste Funktionsart, die (fast) genau durch alle Punkte geht
  const ys = pts.map((p) => p[1]), span = Math.max(1, Math.max(...ys) - Math.min(...ys));
  for (const m of ['line', 'quad', 'exp', 'cubic']) {
    const r = make(m);
    if (!r) continue;
    const rms = Math.sqrt(pts.reduce((s, [x, y]) => s + (r.f(x) - y) ** 2, 0) / pts.length);
    if (rms <= 0.015 * span) return r;
  }
  return pts.length === 2 ? make('line') : make('smooth');
}

// Zahl schön auf Deutsch: 0,5  −2  1,33
function fmtNum(v) {
  const r = Math.round(v * 100) / 100;
  return (r < 0 ? '−' : '') + String(Math.abs(r)).replace('.', ',');
}
function graphEquation(r) {
  if (!r || r.mode === 'smooth') return '';
  if (r.mode === 'exp') return `f(x) = ${Math.abs(r.a - 1) < 0.005 ? '' : fmtNum(r.a) + ' · '}${fmtNum(r.q)}^x`.replace('^x', 'ˣ');
  const sup = ['', '', '²', '³'];
  let out = '';
  for (let i = r.c.length - 1; i >= 0; i--) {
    const a = Math.round(r.c[i] * 100) / 100;
    if (a === 0) continue;
    const abs = Math.abs(a), sign = a < 0 ? ' − ' : out ? ' + ' : '';
    const coef = i > 0 && abs === 1 ? '' : String(abs).replace('.', ',');
    out += (out ? sign : a < 0 ? '−' : '') + coef + (i > 0 ? 'x' + sup[i] : '');
  }
  return 'f(x) = ' + (out || '0');
}

// Auswertung einer Kurve in Einheiten: { f(x), a, b } (Definitionsbereich zum Zeichnen)
function graphEvaluator(c, pts, r) {
  const xmin = (c.x0 - c.ox) / c.U, xmax = (c.x1 - c.ox) / c.U;
  if (r.mode !== 'smooth') return { f: r.f, a: xmin, b: xmax };
  // Catmull-Rom durch die Punkte (nach x sortiert), dazwischen linear auswerten
  const p = pts.slice().sort((u, v) => u[0] - v[0]), sm = [];
  for (let i = 0; i < p.length - 1; i++) {
    const p0 = p[i - 1] || p[i], p1 = p[i], p2 = p[i + 1], p3 = p[i + 2] || p2;
    for (let t = 0; t < 1; t += 1 / 24) {
      const t2 = t * t, t3 = t2 * t;
      const f = (a, b, c2, d) => 0.5 * (2 * b + (-a + c2) * t + (2 * a - 5 * b + 4 * c2 - d) * t2 + (-a + 3 * b - 3 * c2 + d) * t3);
      sm.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  sm.push(p[p.length - 1]);
  const f = (x) => {
    if (x < sm[0][0] || x > sm[sm.length - 1][0]) return NaN;
    let lo = 0, hi = sm.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (sm[m][0] <= x) lo = m; else hi = m; }
    const [x0, y0] = sm[lo], [x1, y1] = sm[hi];
    return x1 === x0 ? y0 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  };
  return { f, a: p[0][0], b: p[p.length - 1][0], samples: sm };
}

// Kurve als Linienzüge in Seiten-Koordinaten (am Rand des Koordinatensystems abgeschnitten)
function graphPolys(c, pts, r) {
  const ymin = (c.oy - c.y1) / c.U, ymax = (c.oy - c.y0) / c.U;
  const ev = graphEvaluator(c, pts, r);
  const samples = ev.samples || [];
  if (!ev.samples) { const step = (ev.b - ev.a) / 500; for (let x = ev.a; x <= ev.b + 1e-9; x += step) samples.push([x, ev.f(x)]); }
  const polys = [];
  let cur = [];
  for (const [x, y] of samples) {
    if (!isFinite(y) || y < ymin - 0.02 || y > ymax + 0.02) { if (cur.length > 1) polys.push(cur); cur = []; continue; }
    cur.push(csToPage(c, x, y));
  }
  if (cur.length > 1) polys.push(cur);
  return polys;
}

// Nullstellen einer Funktion h im Bereich [a, b] (Vorzeichenwechsel + Halbierung)
function rootsOf(h, a, b, n = 1200) {
  const out = [];
  let px = a, py = h(a);
  for (let i = 1; i <= n; i++) {
    const x = a + ((b - a) * i) / n, y = h(x);
    if (isFinite(py) && isFinite(y)) {
      if (py === 0) out.push(px);
      else if (py * y < 0) {
        let lo = px, hi = x, flo = py;
        for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2, fm = h(m); if (flo * fm <= 0) hi = m; else { lo = m; flo = fm; } }
        out.push((lo + hi) / 2);
      }
    }
    px = x;
    py = y;
  }
  return out;
}

// Besondere Punkte: Nullstellen (N), Extrempunkte (H/T), Schnittpunkte (S)
function graphFeatures(c, d, r) {
  const ev = graphEvaluator(c, d.pts, r), o = d.opts, out = [];
  const ymin = (c.oy - c.y1) / c.U, ymax = (c.oy - c.y0) / c.U;
  const push = (x, kind) => {
    const y = ev.f(x);
    if (!isFinite(y) || y < ymin || y > ymax) return;
    if (out.some((p) => Math.abs(p.x - x) < 0.02 && Math.abs(p.y - y) < 0.02)) return;
    out.push({ x, y, kind });
  };
  if (o.roots) rootsOf(ev.f, ev.a, ev.b).forEach((x) => push(x, 'N'));
  if (o.ext && r.mode !== 'line') {
    const h = 1e-4, d1 = (x) => (ev.f(x + h) - ev.f(x - h)) / (2 * h);
    rootsOf(d1, ev.a + h, ev.b - h).forEach((x) => push(x, ev.f(x) > ev.f(x + 0.05) && ev.f(x) > ev.f(x - 0.05) ? 'H' : 'T'));
  }
  if (o.inter) {
    const page = note.pages[d.page];
    const seen = new Set();
    for (const s of page.strokes) {
      const g = s.graph;
      if (!g || g.csid !== d.cs || g.gid === d.gid || seen.has(g.gid)) continue;
      seen.add(g.gid);
      const r2 = graphFit(g.pts, g.mode);
      if (!r2) continue;
      const ev2 = graphEvaluator(c, g.pts, r2);
      const a = Math.max(ev.a, ev2.a), b = Math.min(ev.b, ev2.b);
      if (a < b) rootsOf((x) => ev.f(x) - ev2.f(x), a, b).forEach((x) => push(x, 'S'));
    }
  }
  return out;
}

// Fläche zwischen Kurve und x-Achse von a bis b (Trapezregel)
function graphArea(ev, a, b) {
  const n = 600;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const x0 = a + ((b - a) * i) / n, x1 = a + ((b - a) * (i + 1)) / n, y0 = ev.f(x0), y1 = ev.f(x1);
    if (isFinite(y0) && isFinite(y1)) s += ((Math.abs(y0) + Math.abs(y1)) / 2) * (x1 - x0);
  }
  return s;
}

let graphOpts = store.get('graphOpts', { roots: false, ext: false, inter: false, area: false });
let graphDrag = null;
let graphTable = false;

function graphDown(e, canvas) {
  const r = canvas.getBoundingClientRect(), i = Number(canvas.dataset.page), U = pageWi(i);
  const x = ((e.clientX - r.left) / r.width) * U, y = ((e.clientY - r.top) / r.width) * U;
  // Punkt der offenen Kurve anfassen → ziehen (Stift/Maus; mit dem Finger auch am Surface)
  if (graphDraft && graphDraft.page === i && (e.pointerType !== 'touch' || !IS_IOS)) {
    const cs = csOf(note.pages[i], graphDraft.cs);
    const j = cs ? graphDraft.pts.findIndex(([ux, uy]) => { const [px, py] = csToPage(cs, ux, uy); return Math.hypot(px - x, py - y) < 13; }) : -1;
    if (j >= 0) {
      e.preventDefault();
      try { canvas.setPointerCapture(e.pointerId); } catch {}
      graphDrag = { id: e.pointerId, j, rect: r, moved: false, sx: e.clientX, sy: e.clientY };
      return;
    }
  }
  if (e.pointerType !== 'touch') e.preventDefault();
  graphTap = { id: e.pointerId, page: i, x, y, sx: e.clientX, sy: e.clientY, st: pagesBox.scrollTop };
}

function graphMove(e) {
  const g = graphDrag, d = graphDraft;
  e.preventDefault();
  if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < 5) return;
  g.moved = true;
  const cs = csOf(note.pages[d.page], d.cs);
  const U = pageWi(d.page), x = ((e.clientX - g.rect.left) / g.rect.width) * U, y = ((e.clientY - g.rect.top) / g.rect.width) * U;
  const sx = cs.ox + Math.round((x - cs.ox) / gridStep()) * gridStep(), sy = cs.oy + Math.round((y - cs.oy) / gridStep()) * gridStep();
  const [ux, uy] = csToUnit(cs, sx, sy).map((v) => Math.round(v * 1000) / 1000);
  if (d.pts.some(([px], k) => k !== g.j && Math.abs(px - ux) < 1e-6)) return;   // ein y je x
  d.pts[g.j] = [ux, uy];
  graphRender();
}

function graphUpDrag(e) {
  const g = graphDrag;
  graphDrag = null;
  if (!g.moved && graphDraft) {        // nur angetippt = Punkt entfernen
    graphDraft.pts.splice(g.j, 1);
    graphRender();
  }
}

function graphUp(e) {
  const t = graphTap;
  graphTap = null;
  if (Math.hypot(e.clientX - t.sx, e.clientY - t.sy) > 12 || Math.abs(pagesBox.scrollTop - t.st) > 3) return;   // gescrollt
  const page = note.pages[t.page];
  // Fertige Kurve angetippt → ihre Punkte wieder bearbeiten
  if (!graphDraft) {
    const hit = page.strokes.find((s) => s.graph && strokeHit(s, t.x, t.y, 10));
    if (hit) {
      const cs = csOf(page, hit.graph.csid);
      if (cs) {
        const g = hit.graph;
        graphDraft = { page: t.page, cs: cs.id, pts: g.pts.map((p) => p.slice()), mode: g.mode, gid: g.gid, no: g.no, color: hit.color, size: hit.size, opts: { ...graphOpts, ...(g.opts || {}) }, area: g.area ? { ...g.area } : null };
        graphMode = g.mode;
        toast('Kurve wird bearbeitet – Punkte ziehen oder antippen, „Abbrechen“ für eine neue');
        return graphRender();
      }
    }
  }
  const cs = csAt(page, t.x, t.y);
  if (!cs) return toast('Tippe in ein Koordinatensystem (Koordinaten-Werkzeug). Ältere Systeme bitte neu anlegen.');
  if (graphDraft && (graphDraft.page !== t.page || graphDraft.cs !== cs.id)) return toast('Erst die aktuelle Kurve übernehmen oder abbrechen');
  if (!graphDraft) graphDraft = { page: t.page, cs: cs.id, pts: [], mode: graphMode, color: PEN_COLORS[colorSel.pen], size, opts: { ...graphOpts }, area: null };
  // auf die Kästchen einrasten
  const sx = cs.ox + Math.round((t.x - cs.ox) / gridStep()) * gridStep(), sy = cs.oy + Math.round((t.y - cs.oy) / gridStep()) * gridStep();
  const [ux, uy] = csToUnit(cs, sx, sy).map((v) => Math.round(v * 1000) / 1000);
  graphDraft.pts = graphDraft.pts.filter(([x]) => Math.abs(x - ux) > 1e-6);   // eine Funktion: ein y je x
  graphDraft.pts.push([ux, uy]);
  graphRender();
}

// Vorschau (gestrichelt) und Punkte im Seiten-SVG, dazu die Leiste
function graphLayer(i) {
  const svg = pageEls[i].svg;
  let g = svg.querySelector('.graph-draft');
  if (!g) { g = svgEl('g', { class: 'graph-draft' }); svg.append(g); }
  return g;
}
const ptLabel = (x, y) => `(${fmtNum(x)}|${fmtNum(y)})`;
function graphAreaRange(d) {
  if (d.area) return d.area;
  const xs = d.pts.map((p) => p[0]);
  return xs.length ? { a: Math.min(...xs), b: Math.max(...xs) } : { a: 0, b: 1 };
}

function graphRender() {
  const d = graphDraft;
  document.querySelectorAll('.graph-draft').forEach((g) => { g.innerHTML = ''; });
  const bar = graphBar();
  if (!d) { bar.hidden = true; return; }
  const page = note.pages[d.page], cs = csOf(page, d.cs);
  if (!cs) { graphDraft = null; bar.hidden = true; return; }
  let out = '';
  const r = graphFit(d.pts, d.mode);
  let info2 = '';
  if (r) {
    const ev = graphEvaluator(cs, d.pts, r);
    if (d.opts.area) {
      const { a, b } = graphAreaRange(d);
      for (const [x0, y0, x1, y1] of graphHatch(cs, ev, a, b)) out += `<path d="M${num(x0)} ${num(y0)}L${num(x1)} ${num(y1)}" stroke="${d.color}" stroke-width="1" opacity=".45"/>`;
      info2 += ` · Fläche ≈ ${fmtNum(graphArea(ev, a, b))} FE`;
    }
    for (const p of graphPolys(cs, d.pts, r)) out += `<path d="${p.map(([x, y], j) => (j ? 'L' : 'M') + num(x) + ' ' + num(y)).join('')}" fill="none" stroke="${d.color}" stroke-width="2" stroke-dasharray="6 5" opacity=".75"/>`;
    const feats = graphFeatures(cs, d, r);
    for (const f of feats) {
      const [x, y] = csToPage(cs, f.x, f.y);
      out += `<circle cx="${num(x)}" cy="${num(y)}" r="4.5" fill="#fff" stroke="${d.color}" stroke-width="2"/><text x="${num(x + 7)}" y="${num(y - 8)}" font-size="13" font-family="${TEXT_FONT}" fill="${d.color}">${f.kind} ${ptLabel(f.x, f.y)}</text>`;
    }
    if (feats.length) info2 += ` · ${feats.length} besondere Punkte`;
  }
  for (const [ux, uy] of d.pts) {
    const [x, y] = csToPage(cs, ux, uy);
    out += `<circle cx="${num(x)}" cy="${num(y)}" r="5" fill="${d.color}"/><circle cx="${num(x)}" cy="${num(y)}" r="10" fill="none" stroke="${d.color}" stroke-width="1.2" opacity=".5"/>`;
  }
  graphLayer(d.page).innerHTML = out;
  // Leiste
  const eq = r ? graphEquation(r) : '';
  bar.querySelector('.gb-info').textContent = d.pts.length < 2 ? 'Punkte antippen · ziehen = verschieben · antippen = weg'
    : (r && d.mode === 'auto' ? GRAPH_MODES.find(([m]) => m === r.mode)[1] + (eq ? ': ' : '') : '') + (eq || (r ? 'glatte Kurve' : 'Diese Art passt nicht zu den Punkten')) + info2;
  bar.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === d.mode));
  bar.querySelector('[data-a="eq"]').classList.toggle('on', graphEq);
  bar.querySelector('[data-a="pts"]').classList.toggle('on', graphPts);
  for (const k of ['roots', 'ext', 'inter', 'area']) bar.querySelector(`[data-o="${k}"]`).classList.toggle('on', !!d.opts[k]);
  bar.querySelector('[data-a="table"]').classList.toggle('on', graphTable);
  const ar = bar.querySelector('.gb-area');
  ar.hidden = !d.opts.area;
  if (d.opts.area && document.activeElement.closest('.gb-area') == null) {
    const { a, b } = graphAreaRange(d);
    ar.querySelector('[data-b="a"]').value = fmtNum(a).replace('−', '-');
    ar.querySelector('[data-b="b"]').value = fmtNum(b).replace('−', '-');
  }
  graphRenderTable(bar, d);
  bar.querySelector('[data-a="ok"]').disabled = !r;
  // oben oder unten – je nachdem, wo die Leiste weniger vom Koordinatensystem verdeckt (Tabelle: oben wegen der Tastatur)
  bar.hidden = false;
  const box = pagesBox.getBoundingClientRect(), cv = pageEls[d.page].svg.getBoundingClientRect(), h = bar.offsetHeight;
  const csTop = cv.top + (cs.y0 / pageWi(d.page)) * cv.width, csBot = cv.top + (cs.y1 / pageWi(d.page)) * cv.width;
  const cover = (t) => Math.max(0, Math.min(t + h, csBot) - Math.max(t, csTop));
  const top = box.top + 8, bottom = Math.min(box.bottom, innerHeight) - h - 8;
  bar.style.top = (graphTable || cover(top) <= cover(bottom) ? top : bottom) + 'px';
}

// Schraffur zwischen Kurve und x-Achse (senkrechte Striche)
function graphHatch(cs, ev, a, b) {
  const out = [], ymin = (cs.oy - cs.y1) / cs.U, ymax = (cs.oy - cs.y0) / cs.U;
  if (!(b > a)) return out;
  const step = Math.max((b - a) / 80, 6 / cs.U);
  for (let x = a; x <= b + 1e-9; x += step) {
    const y = Math.max(ymin, Math.min(ymax, ev.f(x)));
    if (!isFinite(y) || Math.abs(y) < 1e-6) continue;
    const [px0, py0] = csToPage(cs, x, 0), [, py1] = csToPage(cs, x, y);
    out.push([px0, py0, px0, py1]);
  }
  return out;
}

// Wertetabelle: Punkte als Zahlen eingeben (genau, ohne Einrasten)
const parseNum = (v) => parseFloat(String(v).replace(',', '.').replace('−', '-'));
function graphRenderTable(bar, d) {
  const box = bar.querySelector('.gb-table');
  box.hidden = !graphTable;
  if (!graphTable || box.contains(document.activeElement)) return;
  const rows = d.pts.slice().sort((p, q) => p[0] - q[0]);
  box.innerHTML = '<div class="gbt-head"><span>x</span><span>y</span><span></span></div>' +
    rows.map(([x, y]) => `<div class="gbt-row"><input inputmode="decimal" value="${fmtNum(x).replace('−', '-')}"><input inputmode="decimal" value="${fmtNum(y).replace('−', '-')}"><button type="button" aria-label="Zeile löschen">✕</button></div>`).join('') +
    '<div class="gbt-row new"><input inputmode="decimal" placeholder="x"><input inputmode="decimal" placeholder="y"><button type="button" class="gbt-add" aria-label="Hinzufügen">＋</button></div>';
  const read = () => {
    const pts = [];
    box.querySelectorAll('.gbt-row:not(.new)').forEach((row) => {
      const [ix, iy] = row.querySelectorAll('input'), x = parseNum(ix.value), y = parseNum(iy.value);
      if (isFinite(x) && isFinite(y) && !pts.some(([px]) => Math.abs(px - x) < 1e-9)) pts.push([x, y]);
    });
    d.pts = pts;
    graphRender();
  };
  box.querySelectorAll('.gbt-row:not(.new) input').forEach((inp) => inp.addEventListener('change', read));
  box.querySelectorAll('.gbt-row:not(.new) button').forEach((b, k) => b.addEventListener('click', () => { b.closest('.gbt-row').remove(); read(); graphRenderTable(bar, d); }));
  const add = () => {
    const [ix, iy] = box.querySelectorAll('.gbt-row.new input'), x = parseNum(ix.value), y = parseNum(iy.value);
    if (!isFinite(x) || !isFinite(y)) return toast('x und y als Zahlen eingeben, z. B. 1,5');
    d.pts = d.pts.filter(([px]) => Math.abs(px - x) > 1e-9).concat([[x, y]]);
    ix.blur();
    iy.blur();
    graphRender();
    graphRenderTable(bar, d);
    const nx = bar.querySelector('.gbt-row.new input');
    if (nx) nx.focus();
  };
  box.querySelector('.gbt-add').addEventListener('click', add);
  box.querySelectorAll('.gbt-row.new input').forEach((inp) => inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }));
}

function graphBar() {
  let bar = $('#graph-bar');
  if (bar) return bar;
  bar = document.createElement('div');
  bar.id = 'graph-bar';
  bar.className = 'graph-bar';
  bar.hidden = true;
  bar.innerHTML = '<div class="gb-info"></div><div class="gb-row">' +
    GRAPH_MODES.map(([m, l]) => `<button type="button" data-mode="${m}">${l}</button>`).join('') +
    '</div><div class="gb-row"><button type="button" data-o="roots">Nullstellen</button><button type="button" data-o="ext">Extrempunkte</button>' +
    '<button type="button" data-o="inter">Schnittpunkte</button><button type="button" data-o="area">Fläche</button>' +
    '<span class="gb-area" hidden>von <input data-b="a" inputmode="decimal"> bis <input data-b="b" inputmode="decimal"></span></div>' +
    '<div class="gb-table" hidden></div>' +
    '<div class="gb-row"><button type="button" data-a="table">Tabelle</button><button type="button" data-a="eq">f(x) zeigen</button><button type="button" data-a="pts">Punkte zeigen</button>' +
    '<span class="gb-sp"></span><button type="button" data-a="cancel">Abbrechen</button><button type="button" data-a="ok" class="gb-ok">Übernehmen</button></div>';
  document.body.append(bar);
  bar.addEventListener('pointerdown', (e) => e.stopPropagation());
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !graphDraft || b.closest('.gb-table')) return;
    const d = graphDraft;
    if (b.dataset.mode) { d.mode = graphMode = b.dataset.mode; store.set('graphMode', graphMode); }
    else if (b.dataset.o) { d.opts[b.dataset.o] = !d.opts[b.dataset.o]; graphOpts = { ...d.opts }; store.set('graphOpts', graphOpts); }
    else if (b.dataset.a === 'eq') { graphEq = !graphEq; store.set('graphEq', graphEq); }
    else if (b.dataset.a === 'pts') { graphPts = !graphPts; store.set('graphPts', graphPts); }
    else if (b.dataset.a === 'table') graphTable = !graphTable;
    else if (b.dataset.a === 'cancel') graphDraft = null;
    else if (b.dataset.a === 'ok') return graphCommit();
    graphRender();
  });
  bar.querySelectorAll('.gb-area input').forEach((inp) => inp.addEventListener('change', () => {
    const a = parseNum(bar.querySelector('[data-b="a"]').value), b = parseNum(bar.querySelector('[data-b="b"]').value);
    if (graphDraft && isFinite(a) && isFinite(b)) graphDraft.area = { a: Math.min(a, b), b: Math.max(a, b) };
    graphRender();
  }));
  return bar;
}

function graphCommit() {
  const d = graphDraft;
  const page = note.pages[d.page], cs = csOf(page, d.cs), r = graphFit(d.pts, d.mode);
  if (!cs || !r) return;
  const before = page.strokes.slice();
  const gid = d.gid || 'g' + Date.now().toString(36);
  // alte Version derselben Kurve ersetzen
  page.strokes = page.strokes.filter((s) => !(s.graph && s.graph.gid === gid) && s.graphOf !== gid);
  const ev = graphEvaluator(cs, d.pts, r);
  const others = [...new Set(page.strokes.filter((x) => x.graph && x.graph.csid === cs.id).map((x) => x.graph.gid))];
  const no = d.gid && d.no != null ? d.no : others.length;
  const graph = { gid, csid: cs.id, pts: d.pts.map((p) => p.slice()), mode: d.mode, no, opts: { ...d.opts }, area: d.opts.area ? graphAreaRange(d) : null };
  const pen = (pts, sz, extra) => ({ tool: 'pen', style: 'ball', shape: true, color: d.color, size: sz, pts: pts.flatMap(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10, 0.5]), graphOf: gid, ...extra });
  const label = (text, x, y, fs = 13) => { const w = measure(text, fontOf({}, fs)) + 4; return { tool: 'text', x, y, w, size: fs, color: d.color, text, graphOf: gid }; };
  // Fläche zuerst (liegt unter der Kurve)
  if (d.opts.area) {
    const { a, b } = graph.area;
    for (const [x0, y0, x1, y1] of graphHatch(cs, ev, a, b)) page.strokes.push(pen([[x0, y0], [x1, y1]], 0.5));
    const mx = (a + b) / 2, my = ev.f(mx) / 2, [lx, ly] = csToPage(cs, mx, isFinite(my) ? my : 0);
    const t = `A ≈ ${fmtNum(graphArea(ev, a, b))} FE`;
    page.strokes.push(label(t, lx - measure(t, fontOf({}, 13)) / 2, ly - 9));
  }
  for (const p of graphPolys(cs, d.pts, r)) page.strokes.push({ ...pen(p, d.size), graphOf: undefined, graph });
  if (graphPts) for (const [ux, uy] of d.pts) {
    const [x, y] = csToPage(cs, ux, uy);
    page.strokes.push(pen([[x - 4, y - 4], [x + 4, y + 4]], 1), pen([[x - 4, y + 4], [x + 4, y - 4]], 1));
  }
  for (const f of graphFeatures(cs, { ...d, gid }, r)) {
    const [x, y] = csToPage(cs, f.x, f.y);
    page.strokes.push(pen([[x, y]], 5), label(`${f.kind} ${ptLabel(f.x, f.y)}`, x + 7, y - 22));
  }
  // Gleichung: mehrere Kurven im selben System heißen f, g, h … und stehen untereinander
  const name = 'fghpqrs'[no % 7];
  const eq = graphEq && graphEquation(r).replace(/^f\(x\)/, name + '(x)');
  if (eq) {
    const fs = 16, w = measure(eq, fontOf({}, fs)) + 4;
    page.strokes.push({ tool: 'text', x: Math.max(cs.x0, cs.x1 - w - 8), y: cs.y0 + 6 + no * 24, w, size: fs, color: d.color, text: eq, bg: '#ffffff', graphOf: gid });
  }
  graphDraft = null;
  graphRender();
  pushHistory([{ page: d.page, before, after: page.strokes.slice() }]);
  drawPage(d.page);
  saveNote();
}

// Beim Wechseln/Schließen der App sofort speichern
function flushNoteSave() {
  if (window.appRestoring) return cancelSave();
  if (saveTarget) return writeNow();
}
window.addEventListener('pagehide', flushNoteSave);
document.addEventListener('visibilitychange', () => document.hidden && flushNoteSave());
// Vor einem Update: offenes Textfeld übernehmen und fertig speichern
window.appFlush.push(async () => { commitEditor(); await flushNoteSave(); });

// ---------- Werkzeug-Gruppen ----------
// Thematische Gruppen: der Knopf zeigt das zuletzt benutzte Werkzeug der Gruppe.
// Antippen wählt es, nochmal antippen (oder ▾) öffnet die Gruppe. Die Original-Knöpfe wandern ins Menü.
const TOOL_GROUPS = [
  ['write', 'Schreiben', [['[data-tool="ball"]', 'Kugelschreiber'], ['[data-tool="pen"]', 'Füller'], ['[data-tool="brush"]', 'Pinsel'], ['[data-tool="text"]', 'Text']]],
  ['pick', 'Auswählen', [['[data-tool="lasso"]', 'Lasso'], ['[data-tool="select"]', 'Pfeil'], ['[data-tool="laser"]', 'Laserpointer'], ['#image-insert', 'Bild einfügen']]],
  ['math', 'Mathe', [['[data-tool="math"]', 'Formel'], ['[data-tool="coord"]', 'Koordinatensystem'], ['[data-tool="graph"]', 'Kurve'], ['#ruler-toggle', 'Lineal']]]
];
let tgLast = store.get('tgLast', {});
const tgGroups = [];
let tgOpen = null;

function tgSetup() {
  const main = $('.tools-main');
  for (const [id, title, items] of TOOL_GROUPS) {
    const btns = items.map(([q]) => main.querySelector(q)).filter(Boolean);
    if (!btns.length) continue;
    const wrap = document.createElement('div');
    wrap.className = 'tg';
    wrap.dataset.g = id;
    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'tool tg-btn';
    head.setAttribute('aria-label', title);
    head.setAttribute('aria-haspopup', 'true');
    const pop = document.createElement('div');
    pop.className = 'tg-pop';
    pop.hidden = true;
    pop.setAttribute('role', 'menu');
    // Gruppe steht dort, wo ihr erstes Werkzeug (in der eingestellten Reihenfolge) steht
    const byDom = (a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
    btns.sort(byDom)[0].before(wrap);
    btns.forEach((b) => {
      const label = (items.find(([q]) => b.matches(q)) || [])[1] || '';
      const l = document.createElement('span');
      l.className = 'tg-label';
      l.textContent = label;
      b.append(l);
      pop.append(b);
      // Werkzeug aus dem Menü gewählt → Menü zu (nur einmal anhängen, auch wenn die Leiste neu aufgebaut wird)
      if (!b.dataset.tgBound) { b.dataset.tgBound = '1'; b.addEventListener('click', () => tgClose()); }
    });
    wrap.append(head, pop);
    const g = { id, wrap, head, pop, btns };
    tgGroups.push(g);
    head.addEventListener('click', () => {
      const cur = tgCurrent(g);
      // Gruppe nicht aktiv → zuletzt benutztes Werkzeug wählen; sonst Menü auf/zu
      if (cur && cur.dataset.tool && cur.dataset.tool !== tool) { tgClose(); cur.click(); }
      else if (tgOpen === g) tgClose();
      else tgShow(g);
    });
  }
  if (tgSetup.done) return;   // die folgenden Listener nur beim ersten Aufbau
  tgSetup.done = true;
  // nach jedem Werkzeugwechsel (die Original-Listener laufen vorher)
  document.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', tgUpdate));
  $('#ruler-toggle').addEventListener('click', tgUpdate);
  document.addEventListener('pointerdown', (e) => { if (tgOpen && !tgOpen.wrap.contains(e.target)) tgClose(); }, true);
  window.addEventListener('resize', () => tgClose());
  $('#pages').addEventListener('scroll', () => tgClose(), { passive: true });
}
// Gruppen wieder auflösen (die Knöpfe stehen dann einzeln in der Leiste)
function tgTeardown() {
  tgClose();
  for (const g of tgGroups) {
    for (const b of g.btns) { const l = b.querySelector('.tg-label'); if (l) l.remove(); g.wrap.before(b); }
    g.wrap.remove();
  }
  tgGroups.length = 0;
}

// zuletzt benutzter, sichtbarer Werkzeug-Knopf der Gruppe (nur echte Werkzeuge, keine Aktionen)
function tgCurrent(g) {
  const vis = g.btns.filter((b) => !b.hidden && b.dataset.tool);
  return vis.find((b) => b.dataset.tool === tool) || vis.find((b) => b.dataset.tool === tgLast[g.id]) || vis[0] || g.btns.find((b) => !b.hidden);
}

function tgUpdate() {
  for (const g of tgGroups) {
    const act = g.btns.find((b) => b.dataset.tool && b.dataset.tool === tool);
    if (act && tgLast[g.id] !== tool) { tgLast[g.id] = tool; store.set('tgLast', tgLast); }
    const cur = tgCurrent(g);
    g.wrap.hidden = !cur;
    if (!cur) continue;
    const svg = cur.querySelector('svg');
    g.head.innerHTML = (svg ? svg.outerHTML : '') + '<i class="tg-caret" aria-hidden="true"></i>';
    g.head.classList.toggle('active', !!act);
    // Lineal an → kleiner Punkt an der Mathe-Gruppe
    g.head.classList.toggle('tg-on', g.btns.some((b) => b.id === 'ruler-toggle' && b.classList.contains('active')));
  }
}

function tgShow(g) {
  tgClose();
  tgUpdate();
  tgOpen = g;
  g.pop.hidden = false;
  g.head.setAttribute('aria-expanded', 'true');
  const r = g.head.getBoundingClientRect(), w = g.pop.offsetWidth;
  g.pop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  g.pop.style.top = r.bottom + 6 + 'px';
}

function tgClose() {
  if (!tgOpen) return;
  tgOpen.pop.hidden = true;
  tgOpen.head.setAttribute('aria-expanded', 'false');
  tgOpen = null;
}
tgSetup();

// ---------- Start ----------
setupFastInk();
(async () => {
  document.body.classList.toggle('finger-draw', fingerDraw);
  $('#finger-toggle').classList.toggle('active', fingerDraw);
  document.querySelectorAll('[data-tool]').forEach((x) => x.classList.toggle('active', x.dataset.tool === tool));
  document.body.dataset.noteTool = tool;
  renderColors();
  renderSize();
  tgUpdate();
  let all = [];
  try { all = await noteDb.all(); } catch {}
  const last = all.find((n) => n.id === store.get('currentNote')) ||
    all.sort((a, b) => b.updated - a.updated)[0];
  if (last) openNote(last);
  else createNote();
})();

// Side Notes im PDF: Auswahl im Mehr-Menü
function renderSnPdf() {
  document.querySelectorAll('[data-snpdf]').forEach((b) => b.classList.toggle('active', b.dataset.snpdf === snPdf));
}
document.querySelectorAll('[data-snpdf]').forEach((b) => b.addEventListener('click', () => { snPdf = b.dataset.snpdf; store.set('snPdf', snPdf); renderSnPdf(); }));
renderSnPdf();

// ---------- Seitenanzeige beim Scrollen (wie Goodnotes: „3 / 12“, verschwindet von selbst) ----------
{
  const ind = document.createElement('div');
  ind.className = 'page-ind';
  ind.setAttribute('aria-hidden', 'true');
  $('#view-notes').append(ind);
  let t = 0;
  $('#pages').addEventListener('scroll', () => {
    if (!note || !note.pages || note.pages.length < 2 || note.kind) return;
    const box = $('#pages').getBoundingClientRect(), mid = box.top + box.height / 3;
    let cur = 0;
    for (let i = 0; i < pageEls.length; i++) {
      if (pageEls[i] && pageEls[i].wrap.getBoundingClientRect().top <= mid) cur = i; else break;
    }
    ind.textContent = `${cur + 1} / ${note.pages.length}`;
    ind.classList.add('on');
    clearTimeout(t);
    t = setTimeout(() => ind.classList.remove('on'), 1100);
  }, { passive: true });
}

// ---------- Laserpointer (wie Goodnotes) ----------
// Leuchtend rote Spur, die nach knapp einer Sekunde verblasst (oder nur ein Punkt) – zum Zeigen beim
// Erklären/Präsentieren. Wird nie gespeichert. Läuft vor allen anderen Werkzeugen (Erfassungsphase).
const laser = { cv: null, pts: [], id: null, raf: 0, upAt: 0 };
function laserCanvas() {
  if (!laser.cv) { laser.cv = document.createElement('canvas'); laser.cv.className = 'laser-cv'; document.body.append(laser.cv); }
  const c = laser.cv, d = Math.min(2, devicePixelRatio || 1), w = Math.round(innerWidth * d), h = Math.round(innerHeight * d);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  return c;
}
function laserFrame() {
  const c = laserCanvas(), ctx = c.getContext('2d'), d = c.width / innerWidth, now = performance.now();
  ctx.setTransform(d, 0, 0, d, 0, 0);
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  const life = 900, held = laser.id !== null;
  laser.pts = laser.pts.filter((p, i) => now - p.t < life || (held && i === laser.pts.length - 1));
  const P = laser.pts;
  ctx.lineCap = ctx.lineJoin = 'round';
  if (laserMode === 'trail' && P.length > 1) {
    for (let i = 1; i < P.length; i++) {
      const a = Math.max(0, 1 - (now - P[i].t) / life);
      ctx.strokeStyle = `rgba(255, 59, 48, ${a})`;
      ctx.shadowColor = `rgba(255, 59, 48, ${a})`;
      ctx.shadowBlur = 12;
      ctx.lineWidth = 3 + 3 * a;
      ctx.beginPath();
      ctx.moveTo(P[i - 1].x, P[i - 1].y);
      ctx.lineTo(P[i].x, P[i].y);
      ctx.stroke();
    }
  }
  const last = P[P.length - 1];
  if (last && (held || now - laser.upAt < 350)) {
    const a = held ? 1 : 1 - (now - laser.upAt) / 350;
    ctx.shadowColor = `rgba(255, 59, 48, ${a})`;
    ctx.shadowBlur = 18;
    ctx.fillStyle = `rgba(255, 70, 60, ${a})`;
    ctx.beginPath(); ctx.arc(last.x, last.y, 7, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = `rgba(255, 255, 255, ${0.9 * a})`;
    ctx.beginPath(); ctx.arc(last.x, last.y, 2.5, 0, Math.PI * 2); ctx.fill();
  }
  laser.raf = P.length || held ? requestAnimationFrame(laserFrame) : 0;
  if (!laser.raf) ctx.clearRect(0, 0, innerWidth, innerHeight);
}
function laserAdd(e) {
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  for (const ev of evs.length ? evs : [e]) laser.pts.push({ x: ev.clientX, y: ev.clientY, t: performance.now() });
  if (laser.pts.length > 600) laser.pts.splice(0, laser.pts.length - 600);
  if (!laser.raf) laser.raf = requestAnimationFrame(laserFrame);
}
pagesBox.addEventListener('pointerdown', (e) => {
  if (tool !== 'laser' || laser.id !== null) return;
  if (e.pointerType === 'touch' && (!fingerDraw || !e.isPrimary)) return;     // Finger scrollt / zweiter Finger zoomt
  e.preventDefault();
  e.stopPropagation();
  laser.id = e.pointerId;
  try { pagesBox.setPointerCapture(e.pointerId); } catch {}
  laserAdd(e);
}, true);
pagesBox.addEventListener('pointermove', (e) => {
  if (tool !== 'laser' || e.pointerId !== laser.id) return;
  e.preventDefault();
  e.stopPropagation();
  laserAdd(e);
}, true);
const laserUp = (e) => {
  if (e.pointerId !== laser.id) return;
  e.stopPropagation();
  laser.id = null;
  laser.upAt = performance.now();
  if (!laser.raf) laser.raf = requestAnimationFrame(laserFrame);
};
pagesBox.addEventListener('pointerup', laserUp, true);
pagesBox.addEventListener('pointercancel', laserUp, true);
