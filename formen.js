// ---------- Form-Werkzeug ----------
// Linie, Pfeil, Doppelpfeil, Rechteck, Ellipse/Kreis, Dreieck, Raute, Stern: mit Stift (oder Maus, oder
// Finger bei „Finger zeichnet“) aufziehen. Die Form wird zu ganz normalen, exakt geraden Strichen
// (shape: true) in Stiftfarbe und -stärke – radierbar, mit dem Lasso verschieb- und skalierbar,
// in Live-Notizen, PDF und Sicherungen ohne Sonderbehandlung.
// Einrasten: Linien bei 0°/45°/90°, fast quadratisch → Quadrat bzw. Kreis.

const SHAPE_KINDS = [
  ['line', 'Linie', '<path d="M4 20L20 4"/>'],
  ['arrow', 'Pfeil', '<path d="M4 20L19 5"/><path d="M11 5h8v8"/>'],
  ['darrow', 'Doppelpfeil', '<path d="M5 19L19 5"/><path d="M12 5h7v7M12 19H5v-7"/>'],
  ['rect', 'Rechteck', '<rect x="4" y="6" width="16" height="12" rx="1"/>'],
  ['ellipse', 'Ellipse / Kreis', '<ellipse cx="12" cy="12" rx="8.5" ry="6.5"/>'],
  ['tri', 'Dreieck', '<path d="M12 4l8.5 15h-17z"/>'],
  ['rtri', 'Rechtwinkliges Dreieck', '<path d="M5 4v15h15z"/>'],
  ['diamond', 'Raute', '<path d="M12 3l8 9-8 9-8-9z"/>'],
  ['star', 'Stern', '<path d="M12 3.5l2.6 5.6 6 .7-4.5 4.1 1.2 6-5.3-3-5.3 3 1.2-6-4.5-4.1 6-.7z"/>']
];
let shapeKind = store.get('shapeKind', 'arrow');
if (!SHAPE_KINDS.some((k) => k[0] === shapeKind)) shapeKind = 'arrow';
var shapeAct = null;       // { id, page, rect, x0, y0, x1, y1, color, size }

// Ein Knopf mit der gewählten Form (neben den Farben) – Antippen öffnet die Auswahl aller Formen
function shapeKindButtons(g) {
  const cur = SHAPE_KINDS.find((k) => k[0] === shapeKind);
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'tool shape-kind active';
  b.title = 'Form: ' + cur[1];
  b.setAttribute('aria-label', 'Form wählen (jetzt: ' + cur[1] + ')');
  b.innerHTML = `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${cur[2]}</svg><i class="shape-caret"></i>`;
  b.addEventListener('click', () => shapePopover(b));
  g.append(b);
  const sep = document.createElement('span');
  sep.className = 'shape-sep';
  g.append(sep);
}
function shapePopover(btn) {
  const old = document.querySelector('.shape-pop');
  if (old) { old.remove(); return; }
  const pop = document.createElement('div');
  pop.className = 'shape-pop';
  pop.innerHTML = SHAPE_KINDS.map(([k, label, svg]) => `<button type="button" data-k="${k}" class="${k === shapeKind ? 'on' : ''}" title="${label}"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${svg}</svg><span>${label}</span></button>`).join('');
  document.body.append(pop);
  const r = btn.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left + r.width / 2 - pop.offsetWidth / 2)) + 'px';
  pop.style.top = r.bottom + 8 + 'px';
  pop.addEventListener('click', (e) => {
    const x = e.target.closest('[data-k]');
    if (!x) return;
    shapeKind = x.dataset.k;
    store.set('shapeKind', shapeKind);
    pop.remove();
    renderColors();
  });
  setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!pop.contains(e.target) && !btn.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', off, true); } }, true), 0);
}

const shapeXY = (e, a) => {
  const U = pageWi(a.page);
  return [((e.clientX - a.rect.left) / a.rect.width) * U, ((e.clientY - a.rect.top) / a.rect.width) * U];
};

function shapeToolDown(e, canvas) {
  e.preventDefault();
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  const page = Number(canvas.dataset.page);
  const a = { id: e.pointerId, page, rect: canvas.getBoundingClientRect(), color: PEN_COLORS[colorSel.pen], size, kind: shapeKind };
  [a.x0, a.y0] = shapeXY(e, a);
  a.x1 = a.x0; a.y1 = a.y0;
  shapeAct = a;
  const live = pageEls[page].live;
  for (const at of ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'style', 'stroke-dasharray']) live.removeAttribute(at);
  live.setAttribute('fill', a.color);
}

function shapeToolMove(e) {
  const a = shapeAct;
  e.preventDefault();
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  const last = evs.length ? evs[evs.length - 1] : e;
  [a.x1, a.y1] = shapeXY(last, a);
  const strokes = shapeStrokes(a);
  pageEls[a.page].live.setAttribute('d', strokes.map((s) => cmdsToSvg(penCmds(s).outline)).join(' '));
}

function shapeToolUp(e) {
  const a = shapeAct;
  shapeAct = null;
  const live = pageEls[a.page].live;
  live.removeAttribute('d');
  if (e.type === 'pointercancel' && e.pointerType !== 'pen') return;
  if (Math.hypot(a.x1 - a.x0, a.y1 - a.y0) < 6) return;          // nur getippt
  const strokes = shapeStrokes(a);
  if (!strokes.length) return;
  const page = note.pages[a.page], before = page.strokes.slice();
  page.strokes.push(...strokes);
  pushHistory([{ page: a.page, before, after: page.strokes.slice() }]);
  drawPage(a.page);
  saveNote();
}

// Aus Anfangs- und Endpunkt die Striche der Form bauen
function shapeStrokes(a) {
  let { x0, y0, x1, y1 } = a;
  const r2 = (v) => Math.round(v * 100) / 100;
  const line = (pts) => ({ tool: 'pen', style: 'ball', shape: true, color: a.color, size: a.size, pts: pts.flatMap(([x, y]) => [r2(x), r2(y), 0.5]) });
  const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
  if (a.kind === 'line' || a.kind === 'arrow' || a.kind === 'darrow') {
    // Winkel bei 0°, 45°, 90° … einrasten (bis 6° daneben)
    const ang = Math.atan2(dy, dx), step = Math.PI / 4, snap = Math.round(ang / step) * step;
    if (Math.abs(ang - snap) < (6 * Math.PI) / 180) { x1 = x0 + Math.cos(snap) * len; y1 = y0 + Math.sin(snap) * len; }
    const out = [line([[x0, y0], [x1, y1]])];
    const w = strokeWidth({ tool: 'pen', size: a.size });
    const head = Math.min(len * 0.4, Math.max(14, 10 + w * 3.2));
    const tip = (tx, ty, fx, fy) => {
      const t = Math.atan2(ty - fy, tx - fx), s = (28 * Math.PI) / 180;
      return line([[tx - head * Math.cos(t - s), ty - head * Math.sin(t - s)], [tx, ty], [tx - head * Math.cos(t + s), ty - head * Math.sin(t + s)]]);
    };
    if (a.kind !== 'line' && len > 4) out.push(tip(x1, y1, x0, y0));
    if (a.kind === 'darrow' && len > 4) out.push(tip(x0, y0, x1, y1));
    return out;
  }
  // Flächenformen: fast quadratisch → genau quadratisch (Quadrat, Kreis, …)
  let w = Math.abs(dx), h = Math.abs(dy);
  if (w > 8 && h > 8 && Math.abs(w - h) / Math.max(w, h) < 0.07) { w = h = Math.max(w, h); x1 = x0 + Math.sign(dx || 1) * w; y1 = y0 + Math.sign(dy || 1) * h; }
  const L = Math.min(x0, x1), T = Math.min(y0, y1), R = Math.max(x0, x1), B = Math.max(y0, y1), cx = (L + R) / 2, cy = (T + B) / 2;
  if (a.kind === 'rect') return [line([[L, T], [R, T], [R, B], [L, B], [L, T]])];
  if (a.kind === 'tri') return [line([[cx, T], [R, B], [L, B], [cx, T]])];
  if (a.kind === 'rtri') {
    // rechter Winkel dort, wo angefangen wurde
    const C = [x0, y1];
    return [line([[x0, y0], C, [x1, y1], [x0, y0]])];
  }
  if (a.kind === 'diamond') return [line([[cx, T], [R, cy], [cx, B], [L, cy], [cx, T]])];
  if (a.kind === 'star') {
    const pts = [], rx = (R - L) / 2, ry = (B - T) / 2;
    for (let i = 0; i <= 10; i++) {
      const t = -Math.PI / 2 + (i * Math.PI) / 5, k = i % 2 ? 0.42 : 1;
      pts.push([cx + Math.cos(t) * rx * k, cy + Math.sin(t) * ry * k]);
    }
    return [line(pts)];
  }
  if (a.kind === 'ellipse') {
    const rx = (R - L) / 2, ry = (B - T) / 2, n = Math.max(24, Math.min(96, Math.round((rx + ry) / 4)));
    const pts = [];
    for (let i = 0; i <= n; i++) { const t = (i / n) * Math.PI * 2; pts.push([cx + Math.cos(t) * rx, cy + Math.sin(t) * ry]); }
    return [line(pts)];
  }
  return [];
}
