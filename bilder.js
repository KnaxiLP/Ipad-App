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
  el.innerHTML = `<img class="crop-dim" alt="" draggable="false"><div class="crop-win"><div class="crop-clip"><img alt="" draggable="false"></div><span class="crop-grid"></span>` +
    ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((h) => `<i data-c="${h}"></i>`).join('') + '</div>';
  el.querySelectorAll('img').forEach((im) => { im.src = url; });
  Object.assign(el.style, {
    left: (full.x / PAGE_W) * 100 + '%', top: (full.y / PAGE_H) * 100 + '%',
    width: (full.w / PAGE_W) * 100 + '%', height: (full.h / PAGE_H) * 100 + '%'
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
  el.addEventListener('pointerdown', cropDown);
  el.addEventListener('pointermove', cropMove);
  el.addEventListener('pointerup', cropUp);
  el.addEventListener('pointercancel', cropUp);
  // auf dem iPad soll ein Finger hier nicht die Seite verschieben
  el.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  el.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
  bar.addEventListener('click', (e) => {
    const a = e.target.closest('[data-ca]');
    if (!a) return;
    if (a.dataset.ca === 'reset') { cropSt.c = { x: 0, y: 0, w: 1, h: 1 }; cropDraw(); }
    else if (a.dataset.ca === 'ok') cropApply();
    else cropCancel();
  });
}

function cropDraw() {
  const { el, c } = cropSt;
  const win = el.querySelector('.crop-win'), img = win.querySelector('img');
  Object.assign(win.style, { left: c.x * 100 + '%', top: c.y * 100 + '%', width: c.w * 100 + '%', height: c.h * 100 + '%' });
  // das Bild im Fenster liegt so, dass es genau mit dem abgedunkelten Ganzen übereinstimmt
  Object.assign(img.style, { width: 100 / c.w + '%', height: 100 / c.h + '%', left: (-c.x / c.w) * 100 + '%', top: (-c.y / c.h) * 100 + '%' });
}

const CROP_MIN = 0.04;
function cropDown(e) {
  if (!cropSt) return;
  e.preventDefault();
  e.stopPropagation();
  const h = e.target.dataset && e.target.dataset.c;
  if (!h && !e.target.closest('.crop-win')) return;       // in den abgedunkelten Bereich getippt
  try { cropSt.el.setPointerCapture(e.pointerId); } catch {}
  const r = cropSt.el.getBoundingClientRect();
  cropSt.drag = { id: e.pointerId, h: h || 'move', x0: e.clientX, y0: e.clientY, W: r.width, H: r.height, c0: { ...cropSt.c } };
}
function cropMove(e) {
  const d = cropSt && cropSt.drag;
  if (!d || e.pointerId !== d.id) return;
  e.preventDefault();
  e.stopPropagation();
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
  const d = cropSt && cropSt.drag;
  if (!d || e.pointerId !== d.id) return;
  e.stopPropagation();
  cropSt.drag = null;
}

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
    try { Object.assign(n, await makeCropData(n)); } catch { /* wird beim Anzeigen nachgeholt */ }
  }
  cropEnd();
  const pg = note && note.pages[page];
  const k = pg ? pg.strokes.indexOf(s) : -1;
  if (k < 0) return;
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
