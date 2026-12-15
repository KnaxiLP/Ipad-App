// ---------- Lernvideo-Studio (Entwickler-Tools → Sonstiges) ----------
// Aufgenommen wird nicht der Bildschirm, sondern WAS passiert: Folienwechsel, Striche (mit Zeit je
// Punkt), Formen, Text, Zoom, Zeiger – dazu Ton (und auf Wunsch Kamera) als Datei je Aufnahme-Teil
// („Take“). Daraus wird das Video beim Export neu gezeichnet. Nur so kann der Editor schneiden,
// Kapitel/Untertitel einblenden und Intro/Outro animieren.
//
// proj = { title, format: '169'|'a4', slides: [...], takes: [...], clips: [{ take, a, b }],
//          intro: { on, title, sub }, outro: { on, text }, opts: { cam, camPos, subs, burn, lower, comp, countdown } }
// slide = { id, kind: 'title'|'blank'|'note'|'image', paper, title, sub, theme, notes, page, img, ink: [] }
// take  = { id, blob, mime, cam, dur, start: { slide, view, ink }, ev: [...], subs: [{ t0, t1, text }] }

const ST_FORMATS = {
  169: { W: 1920, H: 1080, sw: 1600, sh: 900, label: 'Quer 16:9' },
  a4: { W: 1080, H: 1528, sw: 1000, sh: 1414, label: 'Hochkant A4' }
};
const ST_INTRO = 3200, ST_OUTRO = 3000, ST_TRANS = 450;
const ST_THEMES = [['#1f4e9e', '#4f8ff7'], ['#0b6e80', '#2ec4d6'], ['#1f7a45', '#4cc38a'], ['#c2531c', '#f5a524'], ['#6b3fc9', '#b07cf5'], ['#2b2d33', '#5b616e']];
const ST_COLORS = ['#1c1c1e', '#2563eb', '#dc2626', '#16a34a', '#ea580c', '#9333ea'];
const ST_SIZES = [['S', 1.8], ['M', 3], ['L', 5]];
const stUid = () => Math.random().toString(36).slice(2, 10);
const stEase = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);

let proj = null;
const stMedia = new Map();       // Take-ID → { url, el, src }
let stSave = 0;

// ---------- Speichern (eigene Datenbank, damit lange Aufnahmen einen Neustart überleben) ----------
// Projekt und Ton/Kamera-Dateien getrennt: die großen Dateien werden nur einmal geschrieben
const stDb = {
  open() {
    return this._p || (this._p = new Promise((res, rej) => {
      const r = indexedDB.open('orbit-studio', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('p'); r.result.createObjectStore('b'); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => { this._p = null; rej(r.error); };
    }));
  },
  async req(store, mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode), q = fn(t.objectStore(store));
      t.oncomplete = () => res(q && q.result);
      t.onerror = () => rej(t.error);
    });
  },
  async get() {
    const p = await this.req('p', 'readonly', (s) => s.get('current')).catch(() => null);
    if (!p) return null;
    for (const t of p.takes || []) { t.blob = await this.req('b', 'readonly', (s) => s.get(t.id)).catch(() => null); t._saved = true; }
    p.takes = (p.takes || []).filter((t) => t.blob);
    return p;
  },
  async put(v) {
    for (const t of v.takes) if (!t._saved && t.blob) { await this.req('b', 'readwrite', (s) => s.put(t.blob, t.id)); t._saved = true; }
    const flat = { ...v, takes: v.takes.map(({ blob: _b, _saved: _s, ...t }) => t) };
    await this.req('p', 'readwrite', (s) => s.put(flat, 'current'));
    // nicht mehr benutzte Dateien weg
    const keep = new Set(v.takes.map((t) => t.id));
    const keys = await this.req('b', 'readonly', (s) => s.getAllKeys()).catch(() => []);
    for (const k of keys || []) if (!keep.has(k)) await this.req('b', 'readwrite', (s) => s.delete(k)).catch(() => {});
  },
  async del() { await this.req('p', 'readwrite', (s) => s.clear()).catch(() => {}); await this.req('b', 'readwrite', (s) => s.clear()).catch(() => {}); }
};
function stPersist(now) {
  clearTimeout(stSave);
  const go = () => { if (proj) stDb.put(proj).catch((err) => toast('Studio: Speichern fehlgeschlagen – ' + err.message)); };
  if (now) go(); else stSave = setTimeout(go, 600);
}
function stNewProject(format = '169') {
  return {
    title: 'Lernvideo', format, slides: [], takes: [], clips: [],
    intro: { on: true, title: '', sub: '' }, outro: { on: true, text: 'Danke fürs Zuschauen!' },
    opts: { cam: false, camPos: 'br', subs: true, burn: true, lower: true, comp: true, countdown: true, beauty: false }
  };
}
const stF = () => ST_FORMATS[proj.format] || ST_FORMATS[169];

// ---------- Geometrie ----------
function stWorld(sl) {
  const F = stF();
  if (sl && sl.kind === 'note' && sl.page) return { w: pgW(sl.page), h: pgH(sl.page) };
  return { w: F.sw, h: F.sh };
}
function stFit(sl) { return stF().W / stWorld(sl).w; }
function stDefView(sl) {
  const { w, h } = stWorld(sl), fit = stFit(sl), vh = stF().H / fit;
  return { cx: w / 2, cy: Math.min(h, vh) / 2 + (h < vh ? 0 : 0), z: 1 };
}
function stClampView(sl, v) {
  const { w, h } = stWorld(sl), fit = stFit(sl), F = stF();
  const zMin = Math.min(1, (F.H / fit) / h);
  const z = Math.max(zMin, Math.min(5, v.z));
  const hw = F.W / (fit * z) / 2, hh = F.H / (fit * z) / 2;
  const cx = hw * 2 >= w ? w / 2 : Math.max(hw, Math.min(w - hw, v.cx));
  const cy = hh * 2 >= h ? h / 2 : Math.max(hh, Math.min(h - hh, v.cy));
  return { cx, cy, z };
}
function stXf(sl, v) {
  const F = stF(), s = stFit(sl) * v.z;
  return { s, tx: F.W / 2 - v.cx * s, ty: F.H / 2 - v.cy * s };
}

// ---------- Zustand (live und beim Abspielen gleich) ----------
function stState(start) {
  const ink = new Map();
  for (const sl of proj.slides) ink.set(sl.id, (start && start.ink && start.ink[sl.id] ? start.ink[sl.id] : sl.ink || []).slice());
  const slide = start ? Math.min(start.slide, proj.slides.length - 1) : 0;
  const view = start && start.view ? { ...start.view } : stDefView(proj.slides[slide]);
  return { slide, view, disp: { ...view }, ink, laser: [], chap: null, slideT0: -1e9, tr: null, caches: new Map(), cur: null, preview: null, t: 0, ei: 0 };
}
function stSnapshot(st) {
  const ink = {};
  for (const [k, v] of st.ink) ink[k] = v.slice();
  return { slide: st.slide, view: { ...st.view }, ink };
}

// ---------- Zeichnen ----------
const stBase = new Map();          // Folie → { c, R, ver }
function stBaseCanvas(sl, onReady) {
  const ver = sl._ver || 0;
  let b = stBase.get(sl.id);
  if (b && b.ver === ver && (!b.waiting || performance.now() - b.at < 300)) return b;
  const { w, h } = stWorld(sl);
  const R = Math.max(0.5, Math.min(stFit(sl) * 2, 4096 / w, Math.sqrt(12e6 / (w * h))));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * R));
  c.height = Math.max(1, Math.round(h * R));
  const ctx = c.getContext('2d');
  ctx.setTransform(R, 0, 0, R, 0, 0);
  let waiting = false;
  if (sl.kind === 'note' && sl.page) {
    const page = sl.page;
    drawPaper(ctx, sl.paper || 'blank', pgH(page), page.tpl, pgW(page), sl.sp);
    if (page.bg && page.bg.data) {
      bgUrl(page.bg);
      const img = bgImgs.get(page.bg);
      if (img && img.complete && img.naturalWidth) ctx.drawImage(img, page.bg.x, page.bg.y, page.bg.width, page.bg.height);
      else waiting = true;
    }
    for (const s of page.strokes) {
      if (s.tool === 'image') { imageUrl(s.data); const im = elImgs.get(s.data); if (!im || !im.complete) waiting = true; }
      try { drawStroke(ctx, s); } catch {}
    }
  } else if (sl.kind === 'image' && sl.img) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    imageUrl(sl.img.data);
    const im = elImgs.get(sl.img.data);
    if (im && im.complete && im.naturalWidth) {
      const k = Math.min(w / im.naturalWidth, h / im.naturalHeight) * 0.94;
      ctx.drawImage(im, (w - im.naturalWidth * k) / 2, (h - im.naturalHeight * k) / 2, im.naturalWidth * k, im.naturalHeight * k);
    } else waiting = true;
  } else if (sl.kind === 'blank') stPaper(ctx, sl.paper || 'grid', w, h);
  b = { c, R, ver, waiting, at: performance.now() };
  stBase.set(sl.id, b);
  if (waiting && onReady) setTimeout(onReady, 300);
  return b;
}
// Papier in beliebiger Breite (Folien sind breiter als Notiz-Seiten), etwas kräftiger fürs Video
function stPaper(ctx, paper, w, h) {
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.beginPath();
  if (paper === 'grid') {
    for (let x = 30; x < w; x += 30) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    for (let y = 30; y < h; y += 30) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.strokeStyle = '#d9dbe2'; ctx.lineWidth = 1; ctx.stroke();
  } else if (paper === 'lines') {
    for (let y = 90; y < h - 20; y += 45) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.strokeStyle = '#c7d2fe'; ctx.lineWidth = 1.4; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(90, 0); ctx.lineTo(90, h); ctx.strokeStyle = '#fca5a5'; ctx.stroke();
  } else if (paper === 'dots') {
    ctx.fillStyle = '#b4b4bb';
    for (let x = 30; x < w; x += 30) for (let y = 30; y < h; y += 30) { ctx.moveTo(x + 1.8, y); ctx.arc(x, y, 1.8, 0, Math.PI * 2); }
    ctx.fill();
  }
}
// fertige Striche einer Folie in einer Zwischenfläche (nur neu, wenn etwas gelöscht wurde)
function stInkCanvas(st, sl, clock) {
  const { w, h } = stWorld(sl);
  let k = st.caches.get(sl.id);
  const items = st.ink.get(sl.id) || [];
  if (!k || k.reset) {
    const R = Math.max(0.5, Math.min(stFit(sl) * 2, 4096 / w, Math.sqrt(12e6 / (w * h))));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * R));
    c.height = Math.max(1, Math.round(h * R));
    k = { c, R, done: new Set() };
    st.caches.set(sl.id, k);
  }
  const ctx = k.c.getContext('2d');
  ctx.setTransform(k.R, 0, 0, k.R, 0, 0);
  for (const it of items) {
    if (k.done.has(it.id) || stBusy(it, clock)) continue;
    try { drawStroke(ctx, it); } catch {}
    k.done.add(it.id);
  }
  return k;
}
// Länge der Zeichen-Animation eines Elements
const stDur = (it) => (it.td || 0) + (it.tt && it.tt.length ? it.tt[it.tt.length - 1] : it.tool === 'text' ? Math.min(1500, (it.text || '').length * 40) : 0);
const stBusy = (it, clock) => it._t0 != null && clock < it._t0 + stDur(it);
// Teil eines Elements, der zur Zeit `clock` schon geschrieben ist
function stPartial(it, clock) {
  const u = clock - it._t0 - (it.td || 0);       // td: Verzögerung (Handschrift-Text: Buchstabe für Buchstabe)
  if (u < 0) return null;
  if (it.tool === 'text') {
    const n = Math.max(0, Math.round((it.text.length * u) / Math.max(1, stDur(it))));
    return { ...it, text: it.text.slice(0, n), paras: undefined };
  }
  let n = 0;
  while (n < it.tt.length && it.tt[n] <= u) n++;
  if (n < 1) return null;
  return { ...it, pts: it.pts.slice(0, Math.max(2, n) * 3) };
}

function stDrawTitle(ctx, sl, age) {
  const { w, h } = stWorld(sl), th = ST_THEMES[sl.theme || 0] || ST_THEMES[0];
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, th[0]);
  g.addColorStop(1, th[1]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // dezente Kreise im Hintergrund
  ctx.globalAlpha = 0.08;
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(w * 0.86, h * 0.18, h * 0.32, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(w * 0.1, h * 0.92, h * 0.22, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
  const a1 = stEase(age / 700), a2 = stEase((age - 250) / 700);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff';
  ctx.globalAlpha = a1;
  const fs = Math.min(w / Math.max(8, (sl.title || '').length * 0.62), h * 0.13);
  ctx.font = `800 ${fs}px ${TEXT_FONT}`;
  ctx.fillText(sl.title || 'Titel', w / 2, h * 0.47 + (1 - a1) * 40);
  ctx.globalAlpha = Math.max(0, a2) * 0.9;
  ctx.font = `500 ${h * 0.05}px ${TEXT_FONT}`;
  if (sl.sub) ctx.fillText(sl.sub, w / 2, h * 0.47 + fs * 0.75 + (1 - a2) * 30);
  ctx.globalAlpha = 1;
  ctx.textAlign = 'start';
}

function stRound(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
}
// ein Bild des Videos: Folie, Striche, Zeiger, Übergang, Kamera, Kapitel, Untertitel
function stDraw(ctx, st, clock, ex = {}) {
  const F = stF(), sl = proj.slides[st.slide];
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#26272b';
  ctx.fillRect(0, 0, F.W, F.H);
  if (sl) {
    // Zoom sanft nachführen
    const k = Math.min(1, (ex.dt || 16) / 140);
    for (const p of ['cx', 'cy', 'z']) st.disp[p] += (st.view[p] - st.disp[p]) * (ex.instant ? 1 : k);
    const { w, h } = stWorld(sl), xf = stXf(sl, st.disp);
    ctx.setTransform(xf.s, 0, 0, xf.s, xf.tx, xf.ty);
    if (sl.kind === 'title') stDrawTitle(ctx, sl, clock - st.slideT0);
    else {
      const b = stBaseCanvas(sl, ex.redraw);
      ctx.drawImage(b.c, 0, 0, w, h);
    }
    const ink = stInkCanvas(st, sl, clock);
    ctx.drawImage(ink.c, 0, 0, w, h);
    for (const it of st.ink.get(sl.id) || []) {
      if (!stBusy(it, clock)) continue;
      const p = stPartial(it, clock);
      if (p) try { drawStroke(ctx, p); } catch {}
    }
    if (st.cur) try { drawStroke(ctx, st.cur); } catch {}
    if (st.preview) for (const p of st.preview) try { drawStroke(ctx, p); } catch {}
    // Zeiger
    st.laser = st.laser.filter((p) => clock - p.t < 500 && clock >= p.t);
    st.laser.forEach((p, i) => {
      const a = 1 - (clock - p.t) / 500, last = i === st.laser.length - 1;
      ctx.fillStyle = `rgba(239, 68, 68, ${last ? 0.95 : a * 0.45})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, (last ? 9 : 5 * a + 1.5) / xf.s * stFit(sl), 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  // Übergang: altes Bild blendet aus
  if (st.tr) {
    const a = 1 - (clock - st.tr.t0) / ST_TRANS;
    if (a <= 0 || clock < st.tr.t0) st.tr = null;
    else { ctx.globalAlpha = a; ctx.drawImage(st.tr.c, 0, 0); ctx.globalAlpha = 1; }
  }
  // Kamera-Bubble
  if (ex.cam && ex.cam.videoWidth) {
    const d = Math.round(Math.min(F.W, F.H) * 0.27), m = Math.round(F.H * 0.035), pos = proj.opts.camPos || 'br';
    const x = pos.includes('r') ? F.W - d - m : m, y = pos.includes('b') ? F.H - d - m - (ex.subText ? F.H * 0.1 : 0) : m;
    const vw = ex.cam.videoWidth, vh = ex.cam.videoHeight, s = Math.min(vw, vh);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.35)';
    ctx.shadowBlur = 24;
    ctx.beginPath(); ctx.arc(x + d / 2, y + d / 2, d / 2 + 6, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
    ctx.shadowBlur = 0;
    ctx.beginPath(); ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2); ctx.clip();
    ctx.translate(x + d, y); ctx.scale(-1, 1);                     // wie ein Spiegel
    ctx.drawImage(ex.cam, (vw - s) / 2, (vh - s) / 2, s, s, 0, 0, d, d);
    ctx.restore();
  }
  // Kapitel als Bauchbinde
  if (proj.opts.lower && st.chap && clock >= st.chap.t0 && clock < st.chap.t0 + 3200) {
    const u = clock - st.chap.t0, a = stEase(u / 450) * (u > 2700 ? 1 - (u - 2700) / 500 : 1);
    const fs = F.H * 0.042, pad = fs * 0.6;
    ctx.font = `700 ${fs}px ${TEXT_FONT}`;
    const tw = ctx.measureText(st.chap.title).width;
    const x = F.W * 0.04 - (1 - a) * 60, y = F.H * 0.08;
    ctx.globalAlpha = Math.max(0, a);
    ctx.fillStyle = 'rgba(20, 22, 28, .82)';
    stRound(ctx, x, y, tw + pad * 2 + 10, fs + pad * 1.6, 10); ctx.fill();
    ctx.fillStyle = (ST_THEMES[0] || ['#4f8ff7'])[1];
    ctx.fillRect(x, y, 8, fs + pad * 1.6);
    ctx.fillStyle = '#fff';
    ctx.fillText(st.chap.title, x + pad + 10, y + pad * 0.8 + fs * 0.85);
    ctx.globalAlpha = 1;
  }
  // Untertitel
  if (ex.subText) stDrawSub(ctx, ex.subText);
}
function stDrawSub(ctx, text) {
  const F = stF(), fs = Math.round(F.H * (proj.format === 'a4' ? 0.03 : 0.045));
  ctx.font = `600 ${fs}px ${TEXT_FONT}`;
  const maxW = F.W * 0.82, words = text.split(/\s+/), lines = [''];
  for (const wd of words) {
    const t = lines[lines.length - 1] ? lines[lines.length - 1] + ' ' + wd : wd;
    if (ctx.measureText(t).width > maxW && lines[lines.length - 1]) lines.push(wd); else lines[lines.length - 1] = t;
  }
  const show = lines.slice(-2), lh = fs * 1.3, bw = Math.max(...show.map((l) => ctx.measureText(l).width)) + fs * 1.2;
  const bh = lh * show.length + fs * 0.5, x = (F.W - bw) / 2, y = F.H - bh - F.H * 0.05;
  ctx.fillStyle = 'rgba(0, 0, 0, .66)';
  stRound(ctx, x, y, bw, bh, fs * 0.35); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  show.forEach((l, i) => ctx.fillText(l, F.W / 2, y + fs * 0.25 + lh * i + fs));
  ctx.textAlign = 'start';
}
// Intro/Outro: animierte Karten
function stDrawCard(ctx, kind, u) {
  const F = stF(), th = ST_THEMES[(proj.slides.find((s) => s.kind === 'title') || {}).theme || 0] || ST_THEMES[0];
  const g = ctx.createLinearGradient(0, 0, F.W, F.H);
  g.addColorStop(0, th[0]); g.addColorStop(1, th[1]);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, F.W, F.H);
  const dur = kind === 'intro' ? ST_INTRO : ST_OUTRO;
  const ain = stEase(u / 600), aout = u > dur - 500 ? Math.max(0, (dur - u) / 500) : 1;
  ctx.globalAlpha = 0.1;
  ctx.fillStyle = '#fff';
  const r = F.H * (0.3 + 0.08 * Math.sin(u / 600));
  ctx.beginPath(); ctx.arc(F.W * 0.82, F.H * 0.25, r, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = ain * aout;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff';
  const title = kind === 'intro' ? (proj.intro.title || proj.title || 'Lernvideo') : (proj.outro.text || 'Danke fürs Zuschauen!');
  const fs = Math.min(F.W / Math.max(8, title.length * 0.6), F.H * 0.12);
  ctx.font = `800 ${fs}px ${TEXT_FONT}`;
  const sc = 0.9 + 0.1 * ain;
  ctx.save();
  ctx.translate(F.W / 2, F.H * 0.5);
  ctx.scale(sc, sc);
  ctx.fillText(title, 0, 0);
  ctx.restore();
  const sub = kind === 'intro' ? (proj.intro.sub || new Date().toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })) : '';
  if (sub) {
    ctx.globalAlpha = stEase((u - 300) / 600) * aout * 0.9;
    ctx.font = `500 ${F.H * 0.045}px ${TEXT_FONT}`;
    ctx.fillText(sub, F.W / 2, F.H * 0.5 + fs * 0.9);
  }
  // Linie wächst
  ctx.globalAlpha = aout;
  ctx.fillStyle = 'rgba(255,255,255,.85)';
  const lw = F.W * 0.18 * stEase((u - 200) / 700);
  ctx.fillRect(F.W / 2 - lw / 2, F.H * 0.5 - fs * 1.05, lw, Math.max(3, F.H * 0.005));
  ctx.globalAlpha = 1;
  ctx.textAlign = 'start';
  if (kind === 'outro' && u > dur - 500) { ctx.fillStyle = `rgba(0,0,0,${1 - aout})`; ctx.fillRect(0, 0, F.W, F.H); }
}

// ---------- Ereignisse anwenden (Aufnahme und Wiedergabe) ----------
function stApply(st, e, clock, live) {
  if (e.k === 'slide') {
    if (e.i === st.slide) return;
    if (live !== 'seek' && st.lastFrame) st.tr = { c: st.lastFrame, t0: clock };
    st.slide = Math.max(0, Math.min(proj.slides.length - 1, e.i));
    st.slideT0 = e.t != null ? e.t : clock;
    if (e.v) { st.view = { ...e.v }; st.disp = { ...e.v }; }
  } else if (e.k === 'view') st.view = { ...e.v };
  else if (e.k === 'add') {
    const list = st.ink.get(e.sl) || [];
    for (const it of e.items) list.push(e.t != null && live !== true ? { ...it, _t0: e.t } : it);
    st.ink.set(e.sl, list);
  } else if (e.k === 'del') {
    const ids = new Set(e.ids);
    st.ink.set(e.sl, (st.ink.get(e.sl) || []).filter((it) => !ids.has(it.id)));
    const k = st.caches.get(e.sl);
    if (k) k.reset = true;
  } else if (e.k === 'clear') {
    st.ink.set(e.sl, []);
    const k = st.caches.get(e.sl);
    if (k) k.reset = true;
  } else if (e.k === 'laser') st.laser.push({ x: e.x, y: e.y, t: e.t != null ? e.t : clock });
  else if (e.k === 'chap') st.chap = { title: e.title, t0: e.t };
}
// Zustand eines Takes zur Zeit tt – vorwärts weiterlaufen oder neu aufbauen
function stStateAt(take, tt, prev) {
  let st = prev && prev.take === take && prev.t <= tt + 1 ? prev : null;
  if (!st) {
    st = stState(take.start);
    st.take = take;
    st.slideT0 = -1e9;
    st.ei = 0;
    st.t = -1;
    while (st.ei < take.ev.length && take.ev[st.ei].t <= tt) stApply(st, take.ev[st.ei++], tt, 'seek');
    st.disp = { ...st.view };
    // Kapitel-Bauchbinde nur, wenn wirklich gerade eins anfing
  } else {
    while (st.ei < take.ev.length && take.ev[st.ei].t <= tt) stApply(st, take.ev[st.ei++], tt, false);
  }
  st.t = tt;
  return st;
}

// ---------- Ansicht aufbauen ----------
NAV_PARENT.explain = 'more';
(() => {
  const grid = $('#view-more .more-grid');
  if (grid) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'card more-tile';
    b.id = 'more-explain';
    b.dataset.go = 'explain';
    b.innerHTML = '<span class="more-ico"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M10 7.8v4.4l3.8-2.2z"/><path d="M12 16v4M8.5 20h7"/></svg></span>' +
      '<b>Lernvideo-Studio <span class="dev-badge">Entwickler</span></b><span class="muted">Folien, Schreiben, Stimme & Kamera – mit Schnitt, Untertiteln und Export</span>';
    grid.append(b);
  }
  const sec = document.createElement('section');
  sec.className = 'view';
  sec.id = 'view-explain';
  sec.innerHTML = '<header class="view-header header-row"><button type="button" class="btn link back-link" data-go="more">‹ Sonstiges</button><h2>Lernvideo-Studio</h2><span class="dev-badge">Entwickler</span></header>' +
    '<div id="st-setup" class="st-pane"></div><div id="st-stage" class="st-pane" hidden></div><div id="st-edit" class="st-pane" hidden></div>';
  $('#view-more').after(sec);
  applyDevTools();
})();

let stMode = 'setup';
function stShow(mode) {
  stMode = mode;
  for (const m of ['setup', 'stage', 'edit']) $('#st-' + m).hidden = m !== mode;
  if (mode === 'setup') stRenderSetup();
  if (mode === 'stage') stRenderStage();
  if (mode === 'edit') stRenderEdit();
}
window.addEventListener('viewchange', async (e) => {
  if (e.detail !== 'explain') { if (rec.on) stStopTake(); stPlayStop(); stLiveCam(false); return; }
  if (!proj) proj = await stDb.get().catch(() => null);
  if (!proj) proj = stNewProject();
  if (!proj.opts) proj.opts = stNewProject().opts;
  stShow(proj.takes.length ? 'edit' : 'setup');
});
const stTime = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// ---------- 1. Folien ----------
function stRenderSetup() {
  const box = $('#st-setup'), F = stF(), locked = proj.takes.length > 0;
  box.innerHTML = '<div class="card st-card"><div class="st-row"><input id="st-title" class="st-input" maxlength="80" placeholder="Titel des Videos"></div>' +
    `<div class="st-row st-seg" role="group">${Object.entries(ST_FORMATS).map(([k, f]) => `<button type="button" data-fmt="${k}" class="${proj.format === k ? 'on' : ''}"${locked && proj.format !== k ? ' disabled' : ''}>${f.label}</button>`).join('')}</div>` +
    (locked ? '<p class="muted small-text">Format ist fest, weil schon aufgenommen wurde.</p>' : '') + '</div>' +
    '<h3 class="set-title">Folien</h3><div id="st-slides" class="st-slides"></div>' +
    '<div class="st-add"><button type="button" class="btn small" data-add="title">＋ Titel</button><button type="button" class="btn small" data-add="blank">＋ Leere Seite</button><button type="button" class="btn small" data-add="note">＋ Notiz-Seite</button><button type="button" class="btn small" data-add="image">＋ Bild</button><input type="file" id="st-img" accept="image/*" hidden></div>' +
    '<h3 class="set-title">Aufnahme</h3><div class="list-group st-opts">' +
    stSwitch('cam', 'Kamera-Bubble', 'Dein Gesicht klein in der Ecke (Frontkamera)') +
    stSwitch('subs', 'Untertitel automatisch', (window.SpeechRecognition || window.webkitSpeechRecognition) ? 'Gesprochenes wird erkannt – im Editor änderbar (experimentell)' : 'Dieser Browser kann keine Spracherkennung – Untertitel nur von Hand') +
    stSwitch('countdown', 'Countdown 3-2-1', 'Vor jeder Aufnahme') +
    stSwitch('beauty', 'Schönschrift', 'Striche beim Schreiben automatisch glätten (Zittern weg)') + '</div>' +
    `<div class="st-actions"><button type="button" class="btn primary" id="st-rec"${proj.slides.length ? '' : ' disabled'}>● Zur Aufnahme</button>${locked ? '<button type="button" class="btn" id="st-toedit">✂ Zum Schnitt</button>' : ''}<button type="button" class="btn link danger-text" id="st-reset">Neues Projekt</button></div>`;
  const ti = $('#st-title');
  ti.value = proj.title || '';
  ti.addEventListener('input', () => { proj.title = ti.value; stPersist(); });
  box.querySelectorAll('[data-fmt]').forEach((b) => b.addEventListener('click', () => { proj.format = b.dataset.fmt; stBase.clear(); stPersist(); stRenderSetup(); }));
  box.querySelectorAll('[data-opt]').forEach((inp) => inp.addEventListener('change', () => { proj.opts[inp.dataset.opt] = inp.checked; stPersist(); }));
  box.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => stAddSlide(b.dataset.add)));
  $('#st-img').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const im = await gnImage(new Uint8Array(await f.arrayBuffer())).catch(() => null);
    if (!im) return toast('Bild nicht lesbar');
    proj.slides.push({ id: stUid(), kind: 'image', img: im, notes: '', ink: [] });
    stPersist(); stRenderSetup();
  });
  $('#st-rec').addEventListener('click', () => stShow('stage'));
  const te = $('#st-toedit');
  if (te) te.addEventListener('click', () => stShow('edit'));
  $('#st-reset').addEventListener('click', async () => {
    if (!confirm('Neues Projekt anfangen? Folien und Aufnahmen dieses Projekts werden gelöscht.')) return;
    for (const m of stMedia.values()) URL.revokeObjectURL(m.url);
    stMedia.clear(); stBase.clear();
    proj = stNewProject(proj.format);
    await stDb.del();
    stRenderSetup();
  });
  stRenderSlides();
}
function stSwitch(key, label, hint) {
  return `<label class="row st-sw"><span><b>${label}</b><small class="muted">${hint}</small></span><input type="checkbox" class="switch" data-opt="${key}"${proj.opts[key] ? ' checked' : ''}></label>`;
}
function stRenderSlides() {
  const box = $('#st-slides');
  if (!proj.slides.length) { box.innerHTML = '<p class="muted st-empty">Noch keine Folien – unten eine hinzufügen. Tipp: mit einer Titel-Folie anfangen.</p>'; return; }
  box.innerHTML = '';
  const KIND = { title: 'Titel', blank: 'Leere Seite', note: 'Notiz-Seite', image: 'Bild' };
  proj.slides.forEach((sl, i) => {
    const el = document.createElement('div');
    el.className = 'card st-slide';
    el.innerHTML = `<canvas class="st-thumb"></canvas><div class="st-slide-info"><b>${i + 1}. ${escXml(KIND[sl.kind])}</b><span class="muted small-text">${escXml(sl.kind === 'title' ? sl.title || '' : sl.kind === 'note' ? sl.noteTitle || '' : sl.kind === 'blank' ? ({ grid: 'kariert', lines: 'liniert', dots: 'Punkte', blank: 'blanko' })[sl.paper] || '' : '')}</span>` +
      `<textarea class="st-notes" placeholder="Spickzettel – siehst nur du beim Aufnehmen" rows="2">${escXml(sl.notes || '')}</textarea></div>` +
      '<div class="st-slide-btns"><button type="button" class="btn small" data-mv="-1" aria-label="Nach oben">↑</button><button type="button" class="btn small" data-mv="1" aria-label="Nach unten">↓</button>' +
      (sl.kind === 'title' ? '<button type="button" class="btn small" data-edit="1">✎</button>' : '') + '<button type="button" class="btn small danger-text" data-del="1" aria-label="Löschen">🗑</button></div>';
    box.append(el);
    const cv = el.querySelector('canvas'), F = stF();
    cv.width = 240; cv.height = Math.round(240 * F.H / F.W);
    const st = stState(null);
    st.slide = i; st.view = stDefView(sl); st.disp = { ...st.view };
    const draw = () => {
      const big = stThumbCanvas();
      stDraw(big.getContext('2d'), st, 1e9, { instant: true, redraw: () => setTimeout(draw, 50) });
      cv.getContext('2d').drawImage(big, 0, 0, cv.width, cv.height);
    };
    draw();
    el.querySelector('.st-notes').addEventListener('input', (e) => { sl.notes = e.target.value; stPersist(); });
    el.querySelectorAll('[data-mv]').forEach((b) => b.addEventListener('click', () => {
      const j = i + +b.dataset.mv;
      if (j < 0 || j >= proj.slides.length || proj.takes.length) { if (proj.takes.length) toast('Nach dem Aufnehmen bleibt die Reihenfolge fest'); return; }
      [proj.slides[i], proj.slides[j]] = [proj.slides[j], proj.slides[i]];
      stPersist(); stRenderSlides();
    }));
    const ed = el.querySelector('[data-edit]');
    if (ed) ed.addEventListener('click', () => stEditTitle(sl));
    el.querySelector('[data-del]').addEventListener('click', () => {
      if (proj.takes.length) return toast('Folien mit Aufnahmen können nicht gelöscht werden – neues Projekt anfangen');
      proj.slides.splice(i, 1);
      stPersist(); stRenderSlides(); stRenderSetup();
    });
  });
}
let stThumbC = null;
function stThumbCanvas() {
  const F = stF();
  if (!stThumbC) stThumbC = document.createElement('canvas');
  if (stThumbC.width !== F.W || stThumbC.height !== F.H) { stThumbC.width = F.W; stThumbC.height = F.H; }
  return stThumbC;
}
function stEditTitle(sl) {
  const t = prompt('Titel der Folie:', sl.title || '');
  if (t == null) return;
  const s = prompt('Untertitel (optional):', sl.sub || '');
  sl.title = t.trim();
  sl.sub = (s || '').trim();
  sl.theme = ((sl.theme || 0) + (confirm('Andere Farbe ausprobieren?') ? 1 : 0)) % ST_THEMES.length;
  sl._ver = (sl._ver || 0) + 1;
  stPersist(); stRenderSlides();
}
async function stAddSlide(kind) {
  if (kind === 'title') {
    const t = prompt('Titel:', proj.title || 'Lernvideo');
    if (t == null) return;
    const s = prompt('Untertitel (optional), z. B. Fach oder Thema:', '') || '';
    proj.slides.push({ id: stUid(), kind: 'title', title: t.trim(), sub: s.trim(), theme: proj.slides.filter((x) => x.kind === 'title').length % ST_THEMES.length, notes: '', ink: [] });
  } else if (kind === 'blank') {
    const p = prompt('Papier: kariert, liniert, punkte oder blanko?', 'kariert');
    if (p == null) return;
    const paper = /lin/i.test(p) ? 'lines' : /punk|dot/i.test(p) ? 'dots' : /blan|leer|weiß/i.test(p) ? 'blank' : 'grid';
    proj.slides.push({ id: stUid(), kind: 'blank', paper, notes: '', ink: [] });
  } else if (kind === 'note') return stPickNote();
  else if (kind === 'image') return $('#st-img').click();
  stPersist(); stRenderSetup();
}
async function stPickNote() {
  let notes = [];
  try { notes = (await noteDb.all()).filter((n) => !n.kind && Array.isArray(n.pages)); } catch {}
  notes.sort((a, b) => (b.updated || 0) - (a.updated || 0));
  if (!notes.length) return toast('Noch keine Notizen');
  const dlg = document.createElement('dialog');
  dlg.className = 'st-dlg';
  dlg.innerHTML = '<h3>Notiz-Seite wählen</h3><select id="stn-note">' + notes.map((n) => `<option value="${escXml(n.id)}">${escXml(n.title || 'Ohne Titel')} (${n.pages.length} S.)</option>`).join('') + '</select>' +
    '<select id="stn-page"></select><label class="st-check"><input type="checkbox" id="stn-all"> alle Seiten als einzelne Folien</label><div class="st-actions"><button type="button" class="btn" data-x="0">Abbrechen</button><button type="button" class="btn primary" data-x="1">Hinzufügen</button></div>';
  document.body.append(dlg);
  const ns = dlg.querySelector('#stn-note'), ps = dlg.querySelector('#stn-page');
  const sync = () => { const n = notes.find((x) => x.id === ns.value); ps.innerHTML = n.pages.map((_, i) => `<option value="${i}">Seite ${i + 1}</option>`).join(''); };
  if (note && notes.some((n) => n.id === note.id)) ns.value = note.id;
  sync();
  ns.addEventListener('change', sync);
  dlg.showModal();
  dlg.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-x]');
    if (!b) return;
    if (b.dataset.x === '1') {
      let n = notes.find((x) => x.id === ns.value);
      if (note && note.id === n.id) n = note; else await noteDb.hydrate(n).catch(() => {});
      const pages = dlg.querySelector('#stn-all').checked ? n.pages.map((_, i) => i) : [+ps.value];
      for (const i of pages.slice(0, 60)) {
        const page = structuredClone({ strokes: n.pages[i].strokes, h: n.pages[i].h, w: n.pages[i].w, tpl: n.pages[i].tpl, bg: n.pages[i].bg });
        proj.slides.push({ id: stUid(), kind: 'note', page, paper: n.paper, sp: paperSp(n.paper, n), noteTitle: `${n.title || 'Notiz'} · S. ${i + 1}`, notes: '', ink: [] });
      }
      stPersist(); stRenderSetup();
    }
    dlg.close(); dlg.remove();
  });
}

// ---------- 2. Aufnahme ----------
const rec = { on: false, paused: false, t0: 0, pauseAt: 0, pausedMs: 0, ev: [], start: null, mr: null, stream: null, chunks: [], sr: null, subs: [], tool: 'pen', color: ST_COLORS[0], size: 3, shape: 'arrow', undo: [], redo: [], st: null, pid: null, touches: new Map(), penAt: 0, raf: 0, lastT: 0 };
const recT = () => (rec.on ? (rec.paused ? rec.pauseAt : performance.now()) - rec.t0 - rec.pausedMs : 0);
function recEv(e) { if (rec.on && !rec.paused) rec.ev.push({ ...e, t: Math.round(recT()) }); }

function stRenderStage() {
  const box = $('#st-stage');
  const tools = [['pen', '✎', 'Stift'], ['marker', '▬', 'Textmarker'], ['eraser', '⌫', 'Radierer (ganze Striche)'], ['shape', '↗', 'Form (Pfeil, Linie, Rechteck, Kreis)'], ['text', 'T', 'Text'], ['hand', '✍︎', 'Text in meiner Handschrift (wird beim Abspielen geschrieben)'], ['laser', '●', 'Zeiger']];
  box.innerHTML = '<div class="st-bar">' +
    '<div class="st-grp">' + tools.map(([k, i, l]) => `<button type="button" class="st-btn" data-tool="${k}" title="${l}" aria-label="${l}">${i}</button>`).join('') +
    '<select class="st-shape" id="st-shape" title="Form"><option value="arrow">Pfeil</option><option value="line">Linie</option><option value="rect">Rechteck</option><option value="ellipse">Kreis</option></select></div>' +
    '<div class="st-grp">' + ST_COLORS.map((c) => `<button type="button" class="st-col" data-col="${c}" style="--c:${c}" aria-label="Farbe"></button>`).join('') + '</div>' +
    '<div class="st-grp">' + ST_SIZES.map(([l, v]) => `<button type="button" class="st-btn" data-size="${v}">${l}</button>`).join('') + '</div>' +
    '<div class="st-grp"><button type="button" class="st-btn" data-act="undo" title="Rückgängig">↶</button><button type="button" class="st-btn" data-act="redo" title="Wiederholen">↷</button><button type="button" class="st-btn" data-act="zout" title="Verkleinern">−</button><button type="button" class="st-btn" data-act="zfit" title="Ganze Breite">⤢</button><button type="button" class="st-btn" data-act="zin" title="Vergrößern">＋</button></div>' +
    '<div class="st-grp"><button type="button" class="st-btn" data-act="prev" title="Vorige Folie">◀</button><span class="st-pg" id="st-pg"></span><button type="button" class="st-btn" data-act="next" title="Nächste Folie">▶</button></div>' +
    '<div class="st-grp st-recgrp"><span class="st-time" id="st-time">0:00</span>' +
    '<button type="button" class="btn primary" data-act="rec" id="st-recbtn">● Aufnahme</button>' +
    '<button type="button" class="btn small" data-act="pause" id="st-pause" hidden>Pause</button>' +
    '<button type="button" class="btn small" data-act="chap" id="st-chap" hidden title="Kapitelmarke">★ Kapitel</button>' +
    '<button type="button" class="btn small" data-act="again" id="st-again" hidden title="Diesen Teil verwerfen und neu">↺ Nochmal</button>' +
    '<button type="button" class="btn small danger-text" data-act="stop" id="st-stop" hidden>■ Fertig</button>' +
    `<button type="button" class="btn small link" data-act="back" id="st-back">${proj.takes.length ? '✂ Zum Schnitt' : '‹ Folien'}</button></div>` +
    '</div><div class="st-main"><div class="st-canvas-wrap"><canvas id="st-canvas"></canvas><input class="st-textin" id="st-textin" hidden><div class="st-count" id="st-count" hidden></div></div>' +
    '<aside class="st-prompter" id="st-prompter"><b>Spickzettel</b><div id="st-notes-view" class="muted"></div><div class="st-subs-live" id="st-subs-live"></div></aside></div>';
  const cv = $('#st-canvas'), F = stF();
  cv.width = F.W; cv.height = F.H;
  rec.cv = cv;
  // Start: Stand am Ende des Videos (zum Weiter-Aufnehmen) bzw. Anfang
  rec.st = stState(stEndState());
  rec.st.slideT0 = performance.now() - 5000;
  box.querySelector('.st-bar').addEventListener('click', stBarClick);
  $('#st-shape').value = rec.shape;
  $('#st-shape').addEventListener('change', (e) => { rec.shape = e.target.value; rec.tool = 'shape'; stBarState(); });
  cv.addEventListener('pointerdown', stDown);
  cv.addEventListener('pointermove', stMove);
  cv.addEventListener('pointerup', stUp);
  cv.addEventListener('pointercancel', stUp);
  $('#st-textin').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); stTextDone(); } if (e.key === 'Escape') { e.target.hidden = true; } });
  $('#st-textin').addEventListener('blur', () => setTimeout(stTextDone, 0));
  stSize();
  stBarState();
  stLiveCam(proj.opts.cam);
  stLoop();
}
// Stand am Ende der bisherigen Schnittfolge (oder beim allerersten Mal: Folie 1)
function stEndState(atT) {
  const segs = stSegments();
  if (!segs.clips.length) return null;
  let c = segs.clips[segs.clips.length - 1], tt = c.b;
  if (atT != null) { const loc = stLocate(atT); if (loc.clip) { c = loc.clip; tt = loc.tt; } }
  const take = proj.takes.find((t) => t.id === c.take);
  if (!take) return null;
  const st = stStateAt(take, tt, null);
  const snap = stSnapshot(st);
  // laufende Animationen sind fertig
  for (const k in snap.ink) snap.ink[k] = snap.ink[k].map(({ _t0, ...it }) => it);
  return snap;
}
function stSize() {
  const cv = rec.cv;
  if (!cv) return;
  const F = stF(), wrap = cv.parentElement;
  const maxW = wrap.clientWidth, maxH = Math.max(220, innerHeight - wrap.getBoundingClientRect().top - 14);
  const k = Math.min(maxW / F.W, maxH / F.H);
  cv.style.width = Math.floor(F.W * k) + 'px';
  cv.style.height = Math.floor(F.H * k) + 'px';
}
window.addEventListener('resize', () => { if (stMode === 'stage' && document.body.dataset.view === 'explain') stSize(); if (stMode === 'edit') stEditSize(); });
function stBarState() {
  const box = $('#st-stage');
  if (!box || box.hidden || !rec.st) return;
  box.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === rec.tool));
  box.querySelectorAll('[data-col]').forEach((b) => b.classList.toggle('on', b.dataset.col === rec.color));
  box.querySelectorAll('[data-size]').forEach((b) => b.classList.toggle('on', +b.dataset.size === rec.size));
  $('#st-pg').textContent = `${rec.st.slide + 1}/${proj.slides.length}`;
  $('#st-recbtn').hidden = rec.on;
  for (const id of ['st-pause', 'st-chap', 'st-again', 'st-stop']) $('#' + id).hidden = !rec.on;
  $('#st-back').hidden = rec.on;
  $('#st-pause').textContent = rec.paused ? 'Weiter' : 'Pause';
  $('#st-stage').classList.toggle('recording', rec.on && !rec.paused);
  const sl = proj.slides[rec.st.slide];
  $('#st-notes-view').textContent = (sl && sl.notes) || '– kein Spickzettel für diese Folie –';
}
function stBarClick(e) {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.tool) rec.tool = b.dataset.tool;
  else if (b.dataset.col) rec.color = b.dataset.col;
  else if (b.dataset.size) rec.size = +b.dataset.size;
  else stAct(b.dataset.act);
  stBarState();
}
function stAct(a) {
  const st = rec.st, sl = proj.slides[st.slide];
  if (a === 'undo' || a === 'redo') {
    const from = a === 'undo' ? rec.undo : rec.redo, to = a === 'undo' ? rec.redo : rec.undo;
    const act = from.pop();
    if (!act) return;
    const inverse = act.k === 'add' ? { k: 'del', sl: act.sl, ids: act.items.map((x) => x.id) } : { k: 'add', sl: act.sl, items: act.items };
    stApply(st, inverse, performance.now(), true);
    recEv(inverse);
    to.push({ k: inverse.k, sl: act.sl, items: act.items });
  } else if (a === 'zin' || a === 'zout' || a === 'zfit') {
    const v = a === 'zfit' ? stDefView(sl) : stClampView(sl, { ...st.view, z: st.view.z * (a === 'zin' ? 1.35 : 1 / 1.35) });
    st.view = v;
    recEv({ k: 'view', v });
  } else if (a === 'prev' || a === 'next') stGoSlide(st.slide + (a === 'next' ? 1 : -1));
  else if (a === 'rec') stStartTake();
  else if (a === 'pause') stPause();
  else if (a === 'stop') stStopTake();
  else if (a === 'again') stAgain();
  else if (a === 'chap') {
    const n = rec.ev.filter((x) => x.k === 'chap').length + stAllChapters().length + 1;
    const title = `Kapitel ${n}`;
    recEv({ k: 'chap', title });
    st.chap = { title, t0: performance.now() };
    toast(`★ ${title} gesetzt – Name im Editor änderbar`);
  } else if (a === 'back') { stLiveCam(false); stShow(proj.takes.length ? 'edit' : 'setup'); }
}
function stGoSlide(i) {
  const st = rec.st;
  if (i < 0 || i >= proj.slides.length || i === st.slide) return;
  const v = stDefView(proj.slides[i]);
  stApply(st, { k: 'slide', i, v }, performance.now(), true);
  st.slideT0 = performance.now();
  recEv({ k: 'slide', i, v });
  rec.undo = []; rec.redo = [];
  stBarState();
}
// Bild-Schleife: Live-Ansicht (Aufnahme selbst speichert nur Ereignisse)
function stLoop() {
  cancelAnimationFrame(rec.raf);
  const tick = () => {
    if (stMode !== 'stage' || !rec.cv || !document.body.contains(rec.cv)) return;
    const now = performance.now(), ctx = rec.cv.getContext('2d');
    const sl = proj.slides[rec.st.slide];
    stDraw(ctx, rec.st, now, { dt: now - (rec.lastT || now), cam: proj.opts.cam ? rec.camEl : null, subText: rec.subLive || '' });
    rec.lastT = now;
    // letztes Bild für den Übergang beim Folienwechsel merken (selten, ist ein Kopiervorgang)
    if (!rec.st.lastFrame || now - (rec.st.lastFrameAt || 0) > 400) {
      const c = rec.st.lastFrame || document.createElement('canvas');
      c.width = rec.cv.width; c.height = rec.cv.height;
      c.getContext('2d').drawImage(rec.cv, 0, 0);
      rec.st.lastFrame = c; rec.st.lastFrameAt = now;
    }
    if (rec.on) $('#st-time').textContent = stTime(recT());
    rec.raf = requestAnimationFrame(tick);
  };
  rec.raf = requestAnimationFrame(tick);
}
// Kamera live zeigen (und mit aufnehmen)
async function stLiveCam(on) {
  if (!on) {
    if (rec.camStream && !rec.on) { rec.camStream.getTracks().forEach((t) => t.stop()); rec.camStream = null; }
    return;
  }
  if (rec.camStream) return;
  try {
    rec.camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    const v = rec.camEl || (rec.camEl = document.createElement('video'));
    v.muted = true; v.playsInline = true; v.srcObject = rec.camStream;
    await v.play().catch(() => {});
  } catch { toast('Kamera nicht erlaubt – ohne Kamera weiter'); proj.opts.cam = false; }
}

// ---------- Eingabe ----------
function stPt(e) {
  const F = stF(), r = rec.cv.getBoundingClientRect(), sl = proj.slides[rec.st.slide];
  const fx = ((e.clientX - r.left) / r.width) * F.W, fy = ((e.clientY - r.top) / r.height) * F.H;
  const xf = stXf(sl, rec.st.disp);
  return { x: (fx - xf.tx) / xf.s, y: (fy - xf.ty) / xf.s, fx, fy, p: e.pointerType === 'pen' ? Math.max(0.1, e.pressure || 0.5) : 0.5 };
}
function stDown(e) {
  if (e.pointerType === 'pen') rec.penAt = performance.now();
  if (e.pointerType === 'touch') {
    if (performance.now() - rec.penAt < 900) return;           // Handballen
    rec.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (rec.touches.size === 2) { stCancelCur(); stPinchStart(); return; }
    if (rec.touches.size > 2) return;
  }
  e.preventDefault();
  try { rec.cv.setPointerCapture(e.pointerId); } catch {}
  const p = stPt(e), sl = proj.slides[rec.st.slide];
  rec.pid = e.pointerId;
  rec.downAt = performance.now();
  if (rec.tool === 'laser') { stLaser(p); return; }
  if (rec.tool === 'eraser') { stErase(p); return; }
  if (rec.tool === 'text' || rec.tool === 'hand') {
    if (rec.tool === 'hand' && !(typeof hwHas === 'function' && hwHas())) { toast('Erst unter „Sonstiges → Meine Handschrift“ die Buchstaben vorschreiben'); return; }
    rec.pid = null; stTextStart(p); return;
  }
  if (rec.tool === 'shape') { rec.shapeA = p; return; }
  const k = stFit(sl);              // Strichdicke in Video-Pixeln gleich – egal wie groß die Folie ist
  const base = rec.tool === 'marker'
    ? { tool: 'marker', color: MARKER_COLORS[Math.max(0, ST_COLORS.indexOf(rec.color))] || MARKER_COLORS[0], size: (rec.size / 3) * 1.2 / k * 1.6 }
    : { tool: 'pen', style: 'ball', color: rec.color, size: rec.size / k * 1.6 };
  rec.st.cur = { id: stUid(), ...base, pts: [p.x, p.y, p.p], tt: [0] };
}
function stMove(e) {
  if (e.pointerType === 'touch' && rec.touches.has(e.pointerId)) {
    rec.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (rec.touches.size === 2 && rec.pinch) { stPinchMove(); return; }
  }
  if (e.pointerId !== rec.pid) return;
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  for (const ev of evs.length ? evs : [e]) {
    const p = stPt(ev);
    if (rec.tool === 'laser') stLaser(p);
    else if (rec.tool === 'eraser') stErase(p);
    else if (rec.tool === 'shape' && rec.shapeA) rec.st.preview = stShapeItems(rec.shapeA, p, true);
    else if (rec.st.cur) { rec.st.cur.pts.push(p.x, p.y, p.p); rec.st.cur.tt.push(Math.round(performance.now() - rec.downAt)); }
  }
}
function stUp(e) {
  if (e.pointerType === 'touch') {
    rec.touches.delete(e.pointerId);
    if (rec.pinch && rec.touches.size < 2) { rec.pinch = null; recEv({ k: 'view', v: { ...rec.st.view } }); }
  }
  if (e.pointerId !== rec.pid) return;
  rec.pid = null;
  const st = rec.st, sl = proj.slides[st.slide];
  if (rec.tool === 'shape' && rec.shapeA) {
    const items = stShapeItems(rec.shapeA, stPt(e), false);
    rec.shapeA = null;
    st.preview = null;
    if (items.length) stAdd(sl, items);
    return;
  }
  if (st.cur) {
    const it = st.cur;
    st.cur = null;
    if (it.pts.length === 3) { it.pts.push(it.pts[0] + 0.3, it.pts[1], it.pts[2]); it.tt.push(it.tt[0] + 1); }
    if (proj.opts.beauty && typeof hwBeautify === 'function' && it.tool === 'pen') hwBeautify(it);
    stAdd(sl, [it], Math.round(recT() - (it.tt[it.tt.length - 1] || 0)));
  }
}
function stCancelCur() { rec.st.cur = null; rec.st.preview = null; rec.shapeA = null; rec.pid = null; }
function stAdd(sl, items, t) {
  const e = { k: 'add', sl: sl.id, items };
  stApply(rec.st, e, performance.now(), true);
  if (rec.on && !rec.paused) rec.ev.push({ ...e, t: t != null ? Math.max(0, t) : Math.round(recT()) });
  rec.undo.push({ k: 'add', sl: sl.id, items });
  rec.redo = [];
  // Ereignisse nach Zeit sortiert halten (Striche zählen ab ihrem Anfang)
  rec.ev.sort((a, b) => a.t - b.t);
}
function stLaser(p) {
  const now = performance.now();
  if (now - (rec.laserAt || 0) < 25) return;
  rec.laserAt = now;
  rec.st.laser.push({ x: p.x, y: p.y, t: now });
  recEv({ k: 'laser', x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
}
function stErase(p) {
  const st = rec.st, sl = proj.slides[st.slide], r = 10 / (stFit(sl) * st.disp.z) * 1.5;
  const hit = (st.ink.get(sl.id) || []).filter((it) => { try { return strokeHit(it, p.x, p.y, r); } catch { return false; } });
  if (!hit.length) return;
  const e = { k: 'del', sl: sl.id, ids: hit.map((x) => x.id) };
  stApply(st, e, performance.now(), true);
  recEv(e);
  rec.undo.push({ k: 'del', sl: sl.id, items: hit });
  rec.redo = [];
}
// Formen als Striche (exakt, nicht geglättet); beim Abspielen in 0,3 s gezeichnet
function stShapeItems(a, b, preview) {
  const sl = proj.slides[rec.st.slide], size = rec.size / stFit(sl) * 1.6;
  if (Math.hypot(b.x - a.x, b.y - a.y) < 4) return [];
  const mk = (pts) => {
    const flat = [], tt = [];
    pts.forEach((q, i) => { flat.push(q[0], q[1], 0.5); tt.push(Math.round((i / Math.max(1, pts.length - 1)) * 300)); });
    return { id: stUid(), tool: 'pen', style: 'ball', shape: true, color: rec.color, size, pts: flat, tt };
  };
  const s = rec.shape;
  if (s === 'line') return [mk([[a.x, a.y], [b.x, b.y]])];
  if (s === 'arrow') {
    const ang = Math.atan2(b.y - a.y, b.x - a.x), L = Math.min(Math.hypot(b.x - a.x, b.y - a.y) * 0.35, 18 + size * 4);
    return [mk([[a.x, a.y], [b.x, b.y]]), mk([[b.x - L * Math.cos(ang - 0.45), b.y - L * Math.sin(ang - 0.45)], [b.x, b.y], [b.x - L * Math.cos(ang + 0.45), b.y - L * Math.sin(ang + 0.45)]])];
  }
  if (s === 'rect') return [mk([[a.x, a.y], [b.x, a.y], [b.x, b.y], [a.x, b.y], [a.x, a.y]])];
  const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, rx = Math.abs(b.x - a.x) / 2, ry = Math.abs(b.y - a.y) / 2, pts = [];
  for (let i = 0; i <= 64; i++) pts.push([cx + rx * Math.cos((i / 64) * Math.PI * 2 - Math.PI / 2), cy + ry * Math.sin((i / 64) * Math.PI * 2 - Math.PI / 2)]);
  return [mk(pts)];
}
// Text: Eingabefeld an der Stelle, beim Abspielen wie getippt
function stTextStart(p) {
  const inp = $('#st-textin'), r = rec.cv.getBoundingClientRect(), F = stF(), k = r.width / F.W;
  rec.textAt = p;
  inp.hidden = false;
  inp.value = '';
  inp.style.left = p.fx * k + 'px';
  inp.style.top = (p.fy * k - 22) + 'px';
  inp.style.color = rec.color;
  inp.focus();
}
function stTextDone() {
  const inp = $('#st-textin');
  if (inp.hidden) return;
  inp.hidden = true;
  const text = inp.value.trim(), p = rec.textAt;
  if (!text || !p) return;
  const sl = proj.slides[rec.st.slide], size = ({ 1.8: 22, 3: 30, 5: 44 })[rec.size] / stFit(sl) * 1.6;
  const w = measure(text, fontOf({}, size)) + size;
  if (rec.tool === 'hand' && typeof hwRender === 'function') {
    const r = hwRender(text, { x: p.x, y: p.y - size * 0.8, size: size * 1.1, maxW: stWorld(sl).w - p.x - 20, color: rec.color, anim: true });
    if (r.strokes.length) stAdd(sl, r.strokes);
    if (r.missing.length) toast('Noch nicht vorgeschrieben: ' + r.missing.join(' '));
    return;
  }
  stAdd(sl, [{ id: stUid(), tool: 'text', x: p.x, y: p.y - size * 0.8, w, size, color: rec.color, text }]);
}
// Zwei Finger: zoomen und verschieben
function stPinchStart() {
  const [a, b] = [...rec.touches.values()];
  rec.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, c: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, v: { ...rec.st.view } };
}
function stPinchMove() {
  const [a, b] = [...rec.touches.values()], P = rec.pinch, st = rec.st, sl = proj.slides[st.slide];
  const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const r = rec.cv.getBoundingClientRect(), F = stF(), k = F.W / r.width;
  const z = P.v.z * d / P.d, s0 = stFit(sl) * P.v.z, s1 = stFit(sl) * z;
  // Punkt unter der Anfangs-Mitte bleibt unter den Fingern
  const wx = P.v.cx + ((P.c.x - r.left) * k - F.W / 2) / s0, wy = P.v.cy + ((P.c.y - r.top) * k - F.H / 2) / s0;
  const v = stClampView(sl, { z, cx: wx - ((c.x - r.left) * k - F.W / 2) / s1, cy: wy - ((c.y - r.top) * k - F.H / 2) / s1 });
  st.view = v; st.disp = { ...v };
  const now = performance.now();
  if (now - (rec.pinchEvAt || 0) > 80) { rec.pinchEvAt = now; recEv({ k: 'view', v }); }
}

// ---------- Aufnahme starten / pausieren / beenden ----------
function stMime(cam) {
  if (typeof MediaRecorder === 'undefined') return null;
  const list = cam ? ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'] : ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'];
  return list.find((m) => MediaRecorder.isTypeSupported(m)) || '';
}
async function stCountdown() {
  if (!proj.opts.countdown) return;
  const c = $('#st-count');
  c.hidden = false;
  for (const n of [3, 2, 1]) { c.textContent = n; c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop'); await new Promise((r) => setTimeout(r, 800)); }
  c.hidden = true;
}
async function stStartTake() {
  const cam = !!proj.opts.cam, mime = stMime(cam);
  if (mime === null) return toast('Dieser Browser kann nicht aufnehmen');
  let audio;
  try { audio = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  catch { return toast('Ohne Mikrofon geht es nicht – bitte erlauben'); }
  if (cam) await stLiveCam(true);
  await stCountdown();
  const tracks = [...audio.getAudioTracks(), ...(cam && rec.camStream ? rec.camStream.getVideoTracks() : [])];
  rec.stream = audio;
  try { rec.mr = new MediaRecorder(new MediaStream(tracks), mime ? { mimeType: mime, ...(cam ? { videoBitsPerSecond: 1200000 } : {}), audioBitsPerSecond: 128000 } : {}); }
  catch (err) { audio.getTracks().forEach((t) => t.stop()); return toast('Aufnahme geht nicht: ' + err.message); }
  rec.mime = rec.mr.mimeType || mime;
  rec.cam = cam && !!rec.camStream;
  rec.chunks = [];
  rec.mr.ondataavailable = (e) => { if (e.data && e.data.size) rec.chunks.push(e.data); };
  rec.start = stSnapshot(rec.st);
  for (const k in rec.start.ink) rec.start.ink[k] = rec.start.ink[k].map(({ _t0, ...it }) => it);
  rec.ev = [];
  rec.subs = [];
  rec.undo = []; rec.redo = [];
  rec.on = true; rec.paused = false; rec.pausedMs = 0;
  rec.mr.start(1000);
  rec.t0 = performance.now();
  stSrStart();
  stBarState();
}
function stPause() {
  if (!rec.on) return;
  if (!rec.paused) { rec.paused = true; rec.pauseAt = performance.now(); try { rec.mr.pause(); } catch {} stSrStop(); }
  else { rec.pausedMs += performance.now() - rec.pauseAt; rec.paused = false; try { rec.mr.resume(); } catch {} stSrStart(); }
  stBarState();
}
function stStopTake(discard) {
  return new Promise((resolve) => {
    if (!rec.on) return resolve(null);
    const dur = Math.round(recT());
    stSrStop();
    rec.on = false;
    rec.paused = false;
    const mr = rec.mr;
    mr.onstop = () => {
      if (rec.stream) rec.stream.getTracks().forEach((t) => t.stop());
      if (!proj.opts.cam) stLiveCam(false);
      const blob = new Blob(rec.chunks, { type: rec.mime });
      if (discard || !blob.size || dur < 300) { stBarState(); return resolve(null); }
      const take = { id: stUid(), blob, mime: rec.mime, cam: rec.cam, dur, start: rec.start, ev: rec.ev.slice(), subs: rec.subs.slice() };
      proj.takes.push(take);
      proj.clips.push({ take: take.id, a: 0, b: dur });
      stPersist(true);
      resolve(take);
      if (!discard) { stLiveCam(false); stShow('edit'); }
    };
    try { mr.stop(); } catch { mr.onstop(); }
  });
}
async function stAgain() {
  if (!rec.on) return;
  const start = rec.start;
  await stStopTake(true);
  rec.st = stState(start);
  rec.st.slideT0 = performance.now() - 5000;
  toast('Teil verworfen – gleich geht es von vorn los');
  stStartTake();
}

// ---------- Untertitel per Spracherkennung (Safari/Chrome; experimentell) ----------
function stSrStart() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!proj.opts.subs || !SR || !rec.on) return;
  let sr;
  try { sr = new SR(); } catch { return; }
  sr.lang = 'de-DE';
  sr.continuous = true;
  sr.interimResults = true;
  const started = new Map();
  sr.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i], text = r[0].transcript.trim();
      if (!started.has(i)) started.set(i, Math.round(recT()) - 400);
      rec.subLive = text;
      if (r.isFinal && text) {
        const t0 = Math.max(0, started.get(i)), t1 = Math.max(t0 + 800, Math.round(recT()));
        // lange Sätze in Häppchen (max. ~2 Zeilen)
        const words = text.split(/\s+/), parts = [];
        for (let k = 0; k < words.length; k += 12) parts.push(words.slice(k, k + 12).join(' '));
        parts.forEach((p, j) => rec.subs.push({ t0: Math.round(t0 + ((t1 - t0) * j) / parts.length), t1: Math.round(t0 + ((t1 - t0) * (j + 1)) / parts.length), text: p }));
        rec.subLive = '';
        $('#st-subs-live').textContent = text;
      }
    }
  };
  sr.onend = () => { if (rec.sr === sr && rec.on && !rec.paused) { try { sr.start(); } catch {} } };
  sr.onerror = () => {};
  rec.sr = sr;
  try { sr.start(); } catch {}
}
function stSrStop() {
  const sr = rec.sr;
  rec.sr = null;
  rec.subLive = '';
  if (sr) try { sr.stop(); } catch {}
}

// ---------- 3. Schnitt ----------
function stSegments() {
  const clips = proj.clips.filter((c) => proj.takes.some((t) => t.id === c.take) && c.b > c.a + 50);
  let T = proj.intro.on ? ST_INTRO : 0;
  const out = [];
  for (const c of clips) { out.push({ ...c, T0: T }); T += c.b - c.a; }
  return { clips: out, total: T + (proj.outro.on ? ST_OUTRO : 0), introEnd: proj.intro.on ? ST_INTRO : 0, outroStart: T };
}
function stLocate(T) {
  const s = stSegments();
  if (T < s.introEnd) return { kind: 'intro', u: T };
  for (let i = 0; i < s.clips.length; i++) {
    const c = s.clips[i];
    if (T < c.T0 + (c.b - c.a)) return { kind: 'clip', clip: c, idx: i, tt: c.a + (T - c.T0) };
  }
  if (proj.outro.on) return { kind: 'outro', u: T - s.outroStart };
  const last = s.clips[s.clips.length - 1];
  return last ? { kind: 'clip', clip: last, idx: s.clips.length - 1, tt: last.b } : { kind: 'none' };
}
function stMediaFor(take) {
  let m = stMedia.get(take.id);
  if (!m) {
    const url = URL.createObjectURL(take.blob), el = document.createElement(take.cam ? 'video' : 'audio');
    el.src = url; el.preload = 'auto'; el.playsInline = true;
    if (take.cam) { el.muted = false; el.setAttribute('playsinline', ''); }
    m = { url, el };
    stMedia.set(take.id, m);
  }
  return m;
}
function stAllChapters() {
  const s = stSegments(), out = [];
  for (const c of s.clips) {
    const take = proj.takes.find((t) => t.id === c.take);
    for (const e of take.ev) if (e.k === 'chap' && e.t >= c.a && e.t < c.b) out.push({ T: c.T0 + e.t - c.a, e, take });
  }
  return out;
}
function stAllSubs() {
  const s = stSegments(), out = [];
  for (const c of s.clips) {
    const take = proj.takes.find((t) => t.id === c.take);
    for (const sb of take.subs || []) if (sb.t1 > c.a && sb.t0 < c.b) out.push({ T: c.T0 + Math.max(0, sb.t0 - c.a), sb, take });
  }
  return out.sort((a, b) => a.T - b.T);
}
const ed = { T: 0, playing: false, raf: 0, st: null, sel: -1, tab: 'clips', seg: null, exporting: null };

function stRenderEdit() {
  const box = $('#st-edit'), F = stF();
  box.innerHTML = '<div class="st-edit-top"><div class="st-preview"><canvas id="st-pcv"></canvas></div>' +
    '<div class="st-transport"><button type="button" class="btn primary st-play" id="st-play">▶</button><span class="st-time" id="st-etime"></span><input type="range" id="st-scrub" min="0" step="10" class="st-scrub"></div>' +
    '<div class="st-strip" id="st-strip"></div>' +
    '<div class="st-clipbar"><button type="button" class="btn small" data-e="split">✂ Teilen</button><button type="button" class="btn small" data-e="in">⇤ Anfang hier</button><button type="button" class="btn small" data-e="out">Ende hier ⇥</button><button type="button" class="btn small danger-text" data-e="del">🗑 Teil löschen</button>' +
    '<span class="st-sp"></span><button type="button" class="btn small" data-e="more">● Weiter aufnehmen</button><button type="button" class="btn small" data-e="redo">↺ Ab hier neu</button></div></div>' +
    '<div class="st-tabs" role="tablist">' + [['chap', 'Kapitel'], ['subs', 'Untertitel'], ['io', 'Intro & Outro'], ['opt', 'Einstellungen']].map(([k, l]) => `<button type="button" data-tab="${k}" class="${ed.tab === k ? 'on' : ''}">${l}</button>`).join('') + '</div>' +
    '<div class="card st-tabbox" id="st-tabbox"></div>' +
    '<div class="st-actions"><button type="button" class="btn primary" id="st-export">🎬 Video erstellen</button><button type="button" class="btn" id="st-slides-btn">Folien</button></div><div id="st-out"></div>';
  const cv = $('#st-pcv');
  cv.width = F.W; cv.height = F.H;
  ed.cv = cv;
  if (!['chap', 'subs', 'io', 'opt'].includes(ed.tab)) ed.tab = 'chap';
  box.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { ed.tab = b.dataset.tab; box.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b)); stRenderTab(); }));
  $('#st-play').addEventListener('click', () => { if (ed.playing) return stPlayStop(); stUnlock(); stPlay(); });
  $('#st-scrub').addEventListener('input', (e) => { stPlayStop(); ed.T = +e.target.value; stSeekDraw(); });
  box.querySelector('.st-clipbar').addEventListener('click', (e) => { const b = e.target.closest('[data-e]'); if (b) stClipAct(b.dataset.e); });
  $('#st-export').addEventListener('click', () => { stUnlock(); stExport(); });
  $('#st-slides-btn').addEventListener('click', () => { stPlayStop(); stShow('setup'); });
  stEditSize();
  stRenderStrip();
  stRenderTab();
  ed.T = Math.min(ed.T, stSegments().total);
  stSeekDraw();
}
function stEditSize() {
  const cv = ed.cv;
  if (!cv) return;
  const F = stF(), wrap = cv.parentElement;
  const maxW = wrap.clientWidth, maxH = Math.max(200, Math.min(innerHeight * 0.55, 620));
  const k = Math.min(maxW / F.W, maxH / F.H);
  cv.style.width = Math.floor(F.W * k) + 'px';
  cv.style.height = Math.floor(F.H * k) + 'px';
}
function stRenderStrip() {
  const s = stSegments(), box = $('#st-strip');
  if (!box) return;
  $('#st-scrub').max = Math.max(1, s.total);
  const pieces = [];
  if (proj.intro.on) pieces.push(`<div class="st-chip st-io" style="flex:${ST_INTRO}">Intro</div>`);
  s.clips.forEach((c, i) => pieces.push(`<div class="st-chip${ed.sel === i ? ' on' : ''}" data-ci="${i}" style="flex:${c.b - c.a}"><b>Teil ${i + 1}</b><span>${stTime(c.b - c.a)}</span></div>`));
  if (proj.outro.on) pieces.push(`<div class="st-chip st-io" style="flex:${ST_OUTRO}">Outro</div>`);
  box.innerHTML = pieces.join('') + '<i class="st-head" id="st-head"></i>';
  box.querySelectorAll('[data-ci]').forEach((el) => el.addEventListener('click', (e) => {
    const i = +el.dataset.ci, c = s.clips[i], r = el.getBoundingClientRect();
    ed.sel = i;
    stPlayStop();
    ed.T = c.T0 + ((e.clientX - r.left) / r.width) * (c.b - c.a);
    stRenderStrip();
    stSeekDraw();
  }));
  stHead();
}
function stHead() {
  const s = stSegments(), h = $('#st-head');
  if (h) h.style.left = (100 * ed.T / Math.max(1, s.total)) + '%';
  const sc = $('#st-scrub');
  if (sc && document.activeElement !== sc) sc.value = ed.T;
  const t = $('#st-etime');
  if (t) t.textContent = `${stTime(ed.T)} / ${stTime(s.total)}`;
}
function stClipAct(a) {
  const s = stSegments(), loc = stLocate(ed.T);
  if (a === 'more') { stPlayStop(); return stRecordFrom(null); }
  if (a === 'redo') {
    if (loc.kind !== 'clip') return toast('Dafür den Abspielkopf in einen Teil setzen');
    if (!confirm('Alles ab dieser Stelle verwerfen und neu aufnehmen?')) return;
    return stRecordFrom(ed.T);
  }
  if (loc.kind !== 'clip') return toast('Den Abspielkopf in einen Teil setzen');
  const c = proj.clips.find((x) => x.take === loc.clip.take && x.a === loc.clip.a && x.b === loc.clip.b);
  const i = proj.clips.indexOf(c), cut = Math.round(loc.tt);
  if (a === 'split') {
    if (cut - c.a < 200 || c.b - cut < 200) return toast('Zu nah am Rand');
    proj.clips.splice(i, 1, { take: c.take, a: c.a, b: cut }, { take: c.take, a: cut, b: c.b });
    ed.sel = i + 1;
  } else if (a === 'in') { if (c.b - cut < 200) return; c.a = cut; }
  else if (a === 'out') { if (cut - c.a < 200) return; c.b = cut; }
  else if (a === 'del') {
    if (!confirm('Diesen Teil aus dem Video entfernen?')) return;
    proj.clips.splice(i, 1);
    ed.sel = -1;
  }
  // nicht mehr benutzte Aufnahmen aufräumen
  proj.takes = proj.takes.filter((t) => proj.clips.some((c2) => c2.take === t.id));
  stPersist();
  ed.T = Math.min(ed.T, stSegments().total);
  stRenderStrip();
  stRenderTab();
  stSeekDraw();
}
// neu aufnehmen: ab einer Stelle (Rest weg) oder am Ende
function stRecordFrom(T) {
  if (T != null) {
    const loc = stLocate(T);
    const s = stSegments(), idx = loc.idx;
    const keep = s.clips.slice(0, idx).map(({ take, a, b }) => ({ take, a, b }));
    if (loc.tt - loc.clip.a > 200) keep.push({ take: loc.clip.take, a: loc.clip.a, b: Math.round(loc.tt) });
    const startSnap = stEndState(T);
    proj.clips = keep;
    proj.takes = proj.takes.filter((t) => proj.clips.some((c) => c.take === t.id));
    stPersist();
    stShow('stage');
    if (startSnap) { rec.st = stState(startSnap); rec.st.slideT0 = performance.now() - 5000; stBarState(); }
  } else stShow('stage');
}
function stRenderTab() {
  const box = $('#st-tabbox');
  if (!box) return;
  if (ed.tab === 'chap') {
    const ch = stAllChapters();
    box.innerHTML = '<p class="muted small-text">Kapitel erscheinen als Einblendung im Video und als Liste beim Export (zum Kopieren, z. B. für YouTube).</p>' +
      (ch.length ? ch.map((c, i) => `<div class="st-li"><button type="button" class="btn small link" data-go-t="${c.T}">${stTime(c.T)}</button><input class="st-input" data-ch="${i}" value="${escXml(c.e.title)}"><button type="button" class="btn small danger-text" data-chdel="${i}">✕</button></div>`).join('') : '<p class="muted">Noch keine Kapitel – beim Aufnehmen „★ Kapitel“ drücken oder hier an der Abspielstelle setzen.</p>') +
      '<button type="button" class="btn small" id="st-chadd">＋ Kapitel an der Abspielstelle</button>';
    box.querySelectorAll('[data-ch]').forEach((inp) => inp.addEventListener('input', () => { ch[+inp.dataset.ch].e.title = inp.value; stPersist(); }));
    box.querySelectorAll('[data-chdel]').forEach((b) => b.addEventListener('click', () => { const c = ch[+b.dataset.chdel]; c.take.ev.splice(c.take.ev.indexOf(c.e), 1); stPersist(); stRenderTab(); }));
    $('#st-chadd').addEventListener('click', () => {
      const loc = stLocate(ed.T);
      if (loc.kind !== 'clip') return toast('Abspielkopf in einen Teil setzen');
      const take = proj.takes.find((t) => t.id === loc.clip.take);
      take.ev.push({ k: 'chap', t: Math.round(loc.tt), title: `Kapitel ${stAllChapters().length + 1}` });
      take.ev.sort((a, b) => a.t - b.t);
      stPersist(); stRenderTab();
    });
  } else if (ed.tab === 'subs') {
    const subs = stAllSubs();
    box.innerHTML = `<label class="st-check"><input type="checkbox" id="st-burn"${proj.opts.burn ? ' checked' : ''}> Untertitel ins Video einblenden</label>` +
      (subs.length ? subs.map((x, i) => `<div class="st-li"><button type="button" class="btn small link" data-go-t="${x.T}">${stTime(x.T)}</button><input class="st-input" data-sb="${i}" value="${escXml(x.sb.text)}"><button type="button" class="btn small danger-text" data-sbdel="${i}">✕</button></div>`).join('') : '<p class="muted">Keine Untertitel. Automatisch geht es beim Aufnehmen (Einstellung in „Folien“), sonst hier von Hand.</p>') +
      '<button type="button" class="btn small" id="st-sbadd">＋ Untertitel an der Abspielstelle</button>';
    $('#st-burn').addEventListener('change', (e) => { proj.opts.burn = e.target.checked; stPersist(); stSeekDraw(); });
    box.querySelectorAll('[data-sb]').forEach((inp) => inp.addEventListener('input', () => { subs[+inp.dataset.sb].sb.text = inp.value; stPersist(); stSeekDraw(); }));
    box.querySelectorAll('[data-sbdel]').forEach((b) => b.addEventListener('click', () => { const x = subs[+b.dataset.sbdel]; x.take.subs.splice(x.take.subs.indexOf(x.sb), 1); stPersist(); stRenderTab(); stSeekDraw(); }));
    $('#st-sbadd').addEventListener('click', () => {
      const loc = stLocate(ed.T);
      if (loc.kind !== 'clip') return toast('Abspielkopf in einen Teil setzen');
      const text = prompt('Untertitel:');
      if (!text) return;
      const take = proj.takes.find((t) => t.id === loc.clip.take);
      (take.subs || (take.subs = [])).push({ t0: Math.round(loc.tt), t1: Math.round(loc.tt) + Math.max(1500, text.length * 70), text });
      stPersist(); stRenderTab(); stSeekDraw();
    });
  } else if (ed.tab === 'io') {
    box.innerHTML = `<label class="st-check"><input type="checkbox" id="st-ion"${proj.intro.on ? ' checked' : ''}> Intro (3 s, animierter Titel)</label>` +
      `<div class="st-li"><span>Titel</span><input class="st-input" id="st-it" placeholder="${escXml(proj.title || 'Lernvideo')}" value="${escXml(proj.intro.title || '')}"></div>` +
      `<div class="st-li"><span>Unterzeile</span><input class="st-input" id="st-is" placeholder="Datum" value="${escXml(proj.intro.sub || '')}"></div>` +
      `<label class="st-check"><input type="checkbox" id="st-oon"${proj.outro.on ? ' checked' : ''}> Outro (3 s)</label>` +
      `<div class="st-li"><span>Text</span><input class="st-input" id="st-ot" value="${escXml(proj.outro.text || '')}"></div>`;
    const re = () => { stPersist(); stRenderStrip(); stSeekDraw(); };
    $('#st-ion').addEventListener('change', (e) => { proj.intro.on = e.target.checked; re(); });
    $('#st-oon').addEventListener('change', (e) => { proj.outro.on = e.target.checked; re(); });
    $('#st-it').addEventListener('input', (e) => { proj.intro.title = e.target.value; re(); });
    $('#st-is').addEventListener('input', (e) => { proj.intro.sub = e.target.value; re(); });
    $('#st-ot').addEventListener('input', (e) => { proj.outro.text = e.target.value; re(); });
  } else {
    box.innerHTML = '<div class="st-li"><span>Kamera-Ecke</span><select class="st-input" id="st-cpos"><option value="br">unten rechts</option><option value="bl">unten links</option><option value="tr">oben rechts</option><option value="tl">oben links</option></select></div>' +
      `<label class="st-check"><input type="checkbox" id="st-lower"${proj.opts.lower ? ' checked' : ''}> Kapitel als Einblendung</label>` +
      `<label class="st-check"><input type="checkbox" id="st-comp"${proj.opts.comp ? ' checked' : ''}> Lautstärke ausgleichen (leise lauter, laut leiser)</label>`;
    $('#st-cpos').value = proj.opts.camPos || 'br';
    $('#st-cpos').addEventListener('change', (e) => { proj.opts.camPos = e.target.value; stPersist(); stSeekDraw(); });
    $('#st-lower').addEventListener('change', (e) => { proj.opts.lower = e.target.checked; stPersist(); });
    $('#st-comp').addEventListener('change', (e) => { proj.opts.comp = e.target.checked; stPersist(); if (ed.comp) ed.comp.threshold.value = e.target.checked ? -24 : 0; });
  }
  box.querySelectorAll('[data-go-t]').forEach((b) => b.addEventListener('click', () => { stPlayStop(); ed.T = +b.dataset.goT; stSeekDraw(); }));
}

// ---------- Abspielen (Vorschau und Export benutzen dasselbe) ----------
function stSubAt(take, tt) {
  if (!proj.opts.burn) return '';
  const s = (take.subs || []).find((x) => tt >= x.t0 && tt < x.t1);
  return s ? s.text : '';
}
function stFrame(ctx, T, dt, live) {
  const loc = stLocate(T);
  if (loc.kind === 'intro' || loc.kind === 'outro') { stDrawCard(ctx, loc.kind, loc.u); ed.st = null; return loc; }
  if (loc.kind !== 'clip') { const F = stF(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#26272b'; ctx.fillRect(0, 0, F.W, F.H); return loc; }
  const take = proj.takes.find((t) => t.id === loc.clip.take);
  ed.st = stStateAt(take, loc.tt, live ? ed.st : null);
  const m = take.cam ? stMediaFor(take) : null;
  stDraw(ctx, ed.st, loc.tt, { dt, instant: !live, cam: m ? m.el : null, subText: stSubAt(take, loc.tt), redraw: () => { if (!ed.playing) stSeekDraw(); } });
  // letztes Bild für Übergänge
  const now = performance.now();
  if (live && (!ed.st.lastFrame || now - (ed.st.lastFrameAt || 0) > 300)) {
    const c = ed.st.lastFrame || document.createElement('canvas');
    c.width = ctx.canvas.width; c.height = ctx.canvas.height;
    c.getContext('2d').drawImage(ctx.canvas, 0, 0);
    ed.st.lastFrame = c; ed.st.lastFrameAt = now;
  }
  return loc;
}
async function stSeekDraw() {
  if (!ed.cv) return;
  const loc = stLocate(ed.T);
  if (loc.kind === 'clip') {
    const take = proj.takes.find((t) => t.id === loc.clip.take);
    if (take && take.cam) {
      const el = stMediaFor(take).el;
      if (Math.abs(el.currentTime - loc.tt / 1000) > 0.05) {
        await new Promise((r) => { const done = () => { el.removeEventListener('seeked', done); r(); }; el.addEventListener('seeked', done); el.currentTime = loc.tt / 1000; setTimeout(done, 800); });
      }
    }
  }
  stFrame(ed.cv.getContext('2d'), ed.T, 16, false);
  stHead();
}
// Ton aller Teile über eine Audio-Kette (Ausgleich, Ausgang zum Lautsprecher und ggf. zur Aufnahme)
function stAudio() {
  if (ed.ac) return ed.ac;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  const ac = new AC();
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = proj.opts.comp ? -24 : 0;
  comp.knee.value = 24; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.2;
  const gain = ac.createGain();
  gain.gain.value = proj.opts.comp ? 1.5 : 1;
  comp.connect(gain);
  const spk = ac.createGain();
  gain.connect(spk);
  spk.connect(ac.destination);
  const dest = ac.createMediaStreamDestination();
  gain.connect(dest);
  ed.ac = ac; ed.comp = comp; ed.spk = spk; ed.dest = dest;
  return ac;
}
function stWire(take) {
  const m = stMediaFor(take), ac = stAudio();
  if (ac && !m.src) { try { m.src = ac.createMediaElementSource(m.el); m.src.connect(ed.comp); } catch {} }
  return m.el;
}
// iPad: Ton darf nur nach einem Tippen starten → beim Tippen alle Spuren einmal kurz anstoßen
function stUnlock() {
  const ac = stAudio();
  if (ac && ac.state === 'suspended') ac.resume().catch(() => {});
  for (const t of proj.takes) {
    const el = stWire(t);
    if (el._unlocked) continue;
    el._unlocked = true;
    const p = el.play();
    if (p && p.then) p.then(() => { if (!ed.playing) el.pause(); }).catch(() => {});
  }
}
async function stPlay(exporting) {
  const s = stSegments();
  if (!s.clips.length) return;
  if (ed.T >= s.total - 30) ed.T = 0;
  const ac = stAudio();
  if (ac && ac.state === 'suspended') await ac.resume().catch(() => {});
  ed.playing = true;
  ed.st = null;
  $('#st-play') && ($('#st-play').textContent = '❚❚');
  let cur = null, el = null, clockT = performance.now(), last = performance.now();
  const startClip = async (loc) => {
    if (el) el.pause();
    const take = proj.takes.find((t) => t.id === loc.clip.take);
    el = stWire(take);
    el.currentTime = loc.tt / 1000;
    try { await el.play(); } catch { el = null; }
    cur = loc.clip;
  };
  const step = async () => {
    if (!ed.playing) return;
    const now = performance.now(), dt = now - last;
    last = now;
    let loc = stLocate(ed.T);
    if (loc.kind === 'clip') {
      if (!cur || cur.take !== loc.clip.take || cur.a !== loc.clip.a || cur.T0 !== loc.clip.T0) { await startClip(loc); clockT = now; }
      // Zeit vom Ton nehmen (Bild bleibt synchron)
      if (el && !el.paused) ed.T = cur.T0 + el.currentTime * 1000 - cur.a;
      else ed.T += dt;
      if (ed.T >= cur.T0 + (cur.b - cur.a) - 15) { ed.T = cur.T0 + (cur.b - cur.a) + 1; if (el) el.pause(); cur = null; }
    } else { if (el) { el.pause(); el = null; cur = null; } ed.T += dt; }
    if (ed.T >= s.total) { stFrame(ed.cv.getContext('2d'), s.total - 1, dt, true); stPlayStop(); if (exporting) exporting(); return; }
    stFrame(ed.cv.getContext('2d'), ed.T, dt, true);
    stHead();
    if (ed.exporting) ed.exporting.progress(ed.T / s.total);
    ed.raf = requestAnimationFrame(step);
  };
  ed.stopMedia = () => { if (el) el.pause(); };
  ed.raf = requestAnimationFrame(step);
}
function stPlayStop() {
  ed.playing = false;
  cancelAnimationFrame(ed.raf);
  if (ed.stopMedia) ed.stopMedia();
  const b = $('#st-play');
  if (b) b.textContent = '▶';
}

// ---------- Export: alles in Echtzeit abspielen und aufnehmen ----------
function stExportMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  return ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m)) || '';
}
async function stExport() {
  const s = stSegments();
  if (!s.clips.length) return toast('Erst etwas aufnehmen');
  const mime = stExportMime();
  if (mime === null || !ed.cv.captureStream) return toast('Dieser Browser kann keine Videos erstellen');
  stPlayStop();
  const ac = stAudio();
  if (ac && ac.state === 'suspended') await ac.resume().catch(() => {});
  for (const c of s.clips) stWire(proj.takes.find((t) => t.id === c.take));
  const vs = ed.cv.captureStream(30);
  const tracks = [...vs.getVideoTracks(), ...(ed.dest ? ed.dest.stream.getAudioTracks() : [])];
  const mr = new MediaRecorder(new MediaStream(tracks), { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: proj.format === '169' ? 8000000 : 6000000, audioBitsPerSecond: 160000 });
  const chunks = [];
  mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  const out = $('#st-out');
  out.innerHTML = '<div class="card st-progress"><b>Video wird erstellt …</b><p class="muted small-text">Das Video läuft dafür einmal in Echtzeit durch. Bitte Orbit offen lassen.</p><div class="st-bar-p"><i id="st-pbar"></i></div><button type="button" class="btn small" id="st-cancel">Abbrechen</button></div>';
  let cancelled = false;
  $('#st-cancel').addEventListener('click', () => { cancelled = true; stPlayStop(); try { mr.stop(); } catch {} });
  if (ed.spk) ed.spk.gain.value = 0.25;      // leiser mithören
  ed.T = 0;
  ed.exporting = { progress: (p) => { const b = $('#st-pbar'); if (b) b.style.width = Math.round(p * 100) + '%'; } };
  $('#st-export').disabled = true;
  mr.start(1000);
  await new Promise((resolve) => {
    mr.onstop = resolve;
    stPlay(() => setTimeout(() => { try { mr.stop(); } catch { resolve(); } }, 250));
  });
  ed.exporting = null;
  if (ed.spk) ed.spk.gain.value = 1;
  $('#st-export').disabled = false;
  if (cancelled) { out.innerHTML = ''; return toast('Abgebrochen'); }
  const type = (mr.mimeType || mime || 'video/webm').split(';')[0];
  const blob = new Blob(chunks, { type });
  const name = `${(proj.title || 'Lernvideo').replace(/[^\wäöüÄÖÜß -]/g, '').trim().slice(0, 50) || 'Lernvideo'}${/mp4/.test(type) ? '.mp4' : '.webm'}`;
  const url = URL.createObjectURL(blob);
  const chapters = stAllChapters().map((c) => `${stTime(c.T)} ${c.e.title}`);
  if (chapters.length && proj.intro.on && !chapters[0].startsWith('0:00')) chapters.unshift('0:00 Intro');
  out.innerHTML = '<div class="card st-progress"><b>Fertig 🎬</b><video controls playsinline class="st-final"></video>' +
    `<p class="muted small-text">${escXml(name)} · ${(blob.size / 1048576).toFixed(1)} MB · ${stTime(s.total)}</p>` +
    (chapters.length ? `<details><summary>Kapitel zum Kopieren</summary><pre class="st-chlist">${escXml(chapters.join('\n'))}</pre></details>` : '') +
    '<div class="st-actions"><button type="button" class="btn primary" id="st-share">Teilen / Speichern</button></div></div>';
  out.querySelector('video').src = url;
  $('#st-share').addEventListener('click', () => shareFiles([new File([blob], name, { type })], name));
  out.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
