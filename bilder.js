// ---------- Bilder zuschneiden (ohne etwas wegzuwerfen) ----------
// Das Originalbild bleibt immer gespeichert; zugeschnitten wird nur der sichtbare Ausschnitt
// (s.crop, Anteile 0…1). Beim erneuten Zuschneiden sieht man das ganze Bild abgedunkelt und
// kann den Ausschnitt wieder vergrößern – bis hin zum Original.

let cropSt = null;   // { page, s, full, c, el, bar, drag }

function cropStart(i, s) {
  if (!s || s.tool !== 'image') return;
  if (typeof shRO === 'function' && shRO()) return toast('Nur zum Lesen freigegeben');
  cropEnd();
  deselectImage();
  const full = imageFull(s);
  const c = s.crop ? { ...s.crop } : { x: 0, y: 0, w: 1, h: 1 };
  const url = imageUrl(s.data);
  const el = document.createElement('div');
  el.className = 'crop-box';
  // Vorschau aus Flächen mit Hintergrundbild (echte <img> zieht das iPad beim Gedrückthalten heraus)
  el.innerHTML = `<div class="crop-dim"></div><div class="crop-win"><div class="crop-clip"><div class="crop-img"></div></div><span class="crop-grid"></span>` +
    ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((h) => `<i data-c="${h}"></i>`).join('') + '</div>';
  el.querySelectorAll('.crop-dim, .crop-img').forEach((d) => { d.style.backgroundImage = `url("${url}")`; });
  Object.assign(el.style, {
    left: (full.x / pageWi(i)) * 100 + '%', top: (full.y / pageHi(i)) * 100 + '%',
    width: (full.w / pageWi(i)) * 100 + '%', height: (full.h / pageHi(i)) * 100 + '%'
  });
  pageEls[i].wrap.append(el);
  const bar = document.createElement('div');
  bar.className = 'crop-bar';
  bar.innerHTML = '<span class="crop-hint">Ecken und Kanten ziehen · Ausschnitt verschieben</span>' +
    '<button type="button" class="btn" data-ca="reset">Original</button>' +
    '<button type="button" class="btn" data-ca="cancel">Abbrechen</button>' +
    '<button type="button" class="btn primary" data-ca="ok">Fertig</button>';
  document.body.append(bar);
  cropSt = { page: i, s, full, c, el, bar, drag: null };
  cropDraw();
}

function cropDraw() {
  const { el, c } = cropSt;
  const win = el.querySelector('.crop-win'), img = win.querySelector('.crop-img');
  Object.assign(win.style, { left: c.x * 100 + '%', top: c.y * 100 + '%', width: c.w * 100 + '%', height: c.h * 100 + '%' });
  // das Bild im Fenster liegt so, dass es genau mit dem abgedunkelten Ganzen übereinstimmt
  Object.assign(img.style, { width: 100 / c.w + '%', height: 100 / c.h + '%', left: (-c.x / c.w) * 100 + '%', top: (-c.y / c.h) * 100 + '%' });
}

const CROP_MIN = 0.04;
// Alle Berührungen laufen im Zuschneide-Modus zuerst hierher (Erfassungsphase am Dokument) und
// werden nur nach ihrer Position eingeordnet – egal, welchem Element das iPad sie zuordnet.
// So kann kein anderer Teil der App den Tipp auf „Fertig“ als „daneben getippt / abwählen“ deuten.
const inRect = (r, x, y, pad = 0) => x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
function cropHandleAt(x, y) {
  const r = cropSt.el.querySelector('.crop-win').getBoundingClientRect();
  const C = 28, E = 20;     // Fangbereich für Ecken / Kanten (Bildschirmpunkte)
  const near = (px, py, d) => Math.abs(x - px) <= d && Math.abs(y - py) <= d;
  if (near(r.left, r.top, C)) return 'nw';
  if (near(r.right, r.top, C)) return 'ne';
  if (near(r.right, r.bottom, C)) return 'se';
  if (near(r.left, r.bottom, C)) return 'sw';
  const inX = x >= r.left && x <= r.right, inY = y >= r.top && y <= r.bottom;
  if (inX && Math.abs(y - r.top) <= E) return 'n';
  if (inX && Math.abs(y - r.bottom) <= E) return 's';
  if (inY && Math.abs(x - r.left) <= E) return 'w';
  if (inY && Math.abs(x - r.right) <= E) return 'e';
  if (inX && inY) return 'move';
  return null;
}
function cropAction(a) {
  if (a === 'reset') { cropSt.c = { x: 0, y: 0, w: 1, h: 1 }; cropDraw(); }
  else if (a === 'ok') cropApply();
  else if (a === 'cancel') cropCancel();
}
function cropDown(e) {
  if (!cropSt) return;
  e.preventDefault();
  e.stopPropagation();
  cropTapAt = performance.now();
  if (cropSt.busy || cropSt.drag) return;
  const x = e.clientX, y = e.clientY;
  // 1. Knöpfe der Leiste (nach Position, nicht nach Ziel-Element)
  for (const b of cropSt.bar.querySelectorAll('[data-ca]')) if (inRect(b.getBoundingClientRect(), x, y, 4)) return cropAction(b.dataset.ca);
  if (inRect(cropSt.bar.getBoundingClientRect(), x, y)) return;
  // 2. Ecken, Kanten, Ausschnitt
  const h = cropHandleAt(x, y);
  if (h) {
    const r = cropSt.el.getBoundingClientRect();
    cropSt.drag = { id: e.pointerId, h, x0: x, y0: y, W: r.width, H: r.height, c0: { ...cropSt.c } };
    return;
  }
  // 3. im abgedunkelten Teil des Bildes: nichts tun; ganz daneben: übernehmen
  if (inRect(cropSt.el.getBoundingClientRect(), x, y)) return;
  cropApply();
}
function cropMove(e) {
  const d = cropSt && cropSt.drag;
  if (!cropSt) return;
  e.preventDefault();
  e.stopPropagation();
  if (!d || e.pointerId !== d.id) return;
  const dx = (e.clientX - d.x0) / d.W, dy = (e.clientY - d.y0) / d.H, o = d.c0;
  let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
  if (d.h === 'move') {
    const mx = Math.max(-o.x, Math.min(1 - x1, dx)), my = Math.max(-o.y, Math.min(1 - y1, dy));
    x0 += mx; x1 += mx; y0 += my; y1 += my;
  } else {
    if (d.h.includes('w')) x0 = Math.max(0, Math.min(x1 - CROP_MIN, o.x + dx));
    if (d.h.includes('e')) x1 = Math.min(1, Math.max(x0 + CROP_MIN, x1 + dx));
    if (d.h.includes('n')) y0 = Math.max(0, Math.min(y1 - CROP_MIN, o.y + dy));
    if (d.h.includes('s')) y1 = Math.min(1, Math.max(y0 + CROP_MIN, y1 + dy));
  }
  cropSt.c = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  cropDraw();
}
function cropUp(e) {
  if (!cropSt) return;
  e.preventDefault();
  e.stopPropagation();
  if (cropSt.drag && e.pointerId === cropSt.drag.id) cropSt.drag = null;
}
document.addEventListener('pointerdown', cropDown, true);
document.addEventListener('pointermove', cropMove, true);
document.addEventListener('pointerup', cropUp, true);
document.addEventListener('pointercancel', cropUp, true);
// kein Scrollen/Zoomen der Seite und keine Klicks auf andere Dinge, solange zugeschnitten wird
const cropBlock = (e) => { if (cropSt && e.cancelable) { e.preventDefault(); e.stopPropagation(); } };
document.addEventListener('touchstart', cropBlock, { capture: true, passive: false });
document.addEventListener('touchmove', cropBlock, { capture: true, passive: false });
// Klicks: im Modus gesperrt, und danach nur der Klick, der noch zum letzten Tipp im Modus gehört
let cropTapAt = 0, freeTapAt = 0;
document.addEventListener('pointerdown', () => { if (!cropSt) freeTapAt = performance.now(); }, true);
document.addEventListener('click', (e) => {
  if (cropSt || (cropTapAt > freeTapAt && performance.now() - cropTapAt < 800)) { e.preventDefault(); e.stopPropagation(); }
}, true);

function cropEnd() {
  if (!cropSt) return;
  cropSt.el.remove();
  cropSt.bar.remove();
  cropSt = null;
}
function cropCancel() {
  if (!cropSt) return;
  const { page, s } = cropSt;
  cropEnd();
  if (note && note.pages[page] && note.pages[page].strokes.includes(s)) selectItems(page, [s]);
}
async function cropApply() {
  if (!cropSt || cropSt.busy) return;
  try { await cropApplyInner(); } catch (e) { cropEnd(); toast('Zuschneiden: ' + (e && e.message ? e.message : 'Fehler')); }
}
async function cropApplyInner() {
  const { page, s, full } = cropSt;
  const r = (v) => Math.round(v * 10000) / 10000;
  const c = { x: r(cropSt.c.x), y: r(cropSt.c.y), w: r(cropSt.c.w), h: r(cropSt.c.h) };
  const whole = c.x < 0.002 && c.y < 0.002 && c.w > 0.996 && c.h > 0.996;
  const { crop: _old, cdata: _d, cpw: _w, cph: _h, ...base } = s;
  const n = { ...base, x: full.x + c.x * full.w, y: full.y + c.y * full.h, w: c.w * full.w, h: c.h * full.h };
  if (!whole) {
    // Ausschnitt einmal als eigenes Bild erzeugen (Original bleibt in data)
    n.crop = c;
    cropSt.busy = true;
    cropSt.bar.classList.add('busy');
    const okb = cropSt.bar.querySelector('[data-ca="ok"]');
    if (okb) okb.textContent = 'Wird zugeschnitten …';
    try { Object.assign(n, await makeCropData(n)); } catch (e) { toast('Ausschnitt-Bild: ' + e.message + ' – wird ersatzweise angezeigt'); }
  }
  cropEnd();
  const pg = note && note.pages[page];
  let k = pg ? pg.strokes.indexOf(s) : -1;
  // wurde das Bild inzwischen verändert (neues Objekt), über die Bilddaten wiederfinden
  if (k < 0 && pg) k = pg.strokes.findIndex((x) => x.tool === 'image' && x.data === s.data);
  if (k < 0) return toast('Zuschneiden: Bild nicht mehr gefunden – bitte nochmal auswählen');
  const before = pg.strokes.slice();
  pg.strokes[k] = n;
  pushHistory([{ page, before, after: pg.strokes.slice() }]);
  drawPage(page);
  saveNote();
  selectItems(page, [n]);
  toast(whole ? 'Ganzes Bild' : 'Zugeschnitten – „Zuschneiden“ nochmal öffnen, um es wieder zu erweitern');
}

document.addEventListener('keydown', (e) => {
  if (!cropSt) return;
  if (e.key === 'Escape') { e.preventDefault(); cropCancel(); }
  if (e.key === 'Enter') { e.preventDefault(); cropApply(); }
});
window.addEventListener('noteopen', cropEnd);
window.addEventListener('viewchange', cropEnd);
