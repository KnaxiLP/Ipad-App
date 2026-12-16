// ---------- Handschrift-Werkzeuge (Entwickler-Tools) ----------
// 1. Verschönern: ausgewählte Handschrift glätten (Zittern weg, gleichmäßige Dicke) und schräge
//    Zeilen gerade ziehen – Ecken (m, n, k …) bleiben erhalten.
// 2. Schrift → Text: wenn der Browser eine Handschrifterkennung hat, die; auf dem iPad schreibt man
//    mit dem Apple Pencil ins Feld (Scribble von iPadOS macht daraus Text) oder tippt.
// 3. Meine Handschrift: jedes Zeichen einmal (oder öfter) vorschreiben → getippter Text erscheint
//    in der eigenen Handschrift (in Notizen über die Auswahl, im Lernvideo-Studio mit Animation).

const HW_CHARS = 'abcdefghijklmnopqrstuvwxyzäöüßABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÜ0123456789.,!?-+=():/';
let hwFont = store.get('hwFont', null);           // { glyphs: { ch: [ { w, s: [[x, y, p, …], …] } ] } }
const hwHas = () => !!(hwFont && hwFont.glyphs && Object.keys(hwFont.glyphs).length >= 10);

// ---------- 1. Verschönern ----------
// Glätten ohne die Punktzahl zu ändern (Zeitstempel im Studio bleiben gültig); scharfe Ecken bleiben
function hwSmooth(pts, passes = 4) {
  const n = pts.length / 3;
  if (n < 5) return pts.slice();
  const p = pts.slice(), keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  for (let i = 2; i < n - 2; i++) {
    const ax = p[i * 3] - p[(i - 2) * 3], ay = p[i * 3 + 1] - p[(i - 2) * 3 + 1];
    const bx = p[(i + 2) * 3] - p[i * 3], by = p[(i + 2) * 3 + 1] - p[i * 3 + 1];
    const c = (ax * bx + ay * by) / ((Math.hypot(ax, ay) * Math.hypot(bx, by)) || 1);
    if (c < 0.25) keep[i] = 1;
  }
  for (let k = 0; k < passes; k++) {
    const q = p.slice();
    for (let i = 1; i < n - 1; i++) {
      if (keep[i]) continue;
      for (const o of [0, 1]) q[i * 3 + o] = (p[(i - 1) * 3 + o] + 2 * p[i * 3 + o] + p[(i + 1) * 3 + o]) / 4;
    }
    for (let i = 0; i < q.length; i++) p[i] = q[i];
  }
  // Druck ruhiger und etwas zur Mitte hin → gleichmäßige Strichstärke
  let pr = p[2];
  for (let i = 0; i < n; i++) { pr += (p[i * 3 + 2] - pr) * 0.25; p[i * 3 + 2] = Math.round((0.5 + (pr - 0.5) * 0.4) * 100) / 100; }
  return p.map((v, i) => (i % 3 === 2 ? v : Math.round(v * 10) / 10));
}
// ein Strich (Studio ruft das beim Schreiben mit „Schönschrift“ auf)
function hwBeautify(s) {
  if (!s || !s.pts || s.tool !== 'pen' || s.shape) return s;
  s.pts = hwSmooth(s.pts);
  return s;
}
// mehrere Striche: glätten + Schräglage der Zeile ausgleichen (nur leichte Schräge, bis 12°)
function hwBeautifyMany(items) {
  const pens = items.filter((s) => s.tool === 'pen' && s.pts && !s.shape);
  let sx = 0, sy = 0, sxx = 0, sxy = 0, n = 0, minX = Infinity, maxX = -Infinity;
  for (const s of pens) for (let i = 0; i < s.pts.length; i += 3) { const x = s.pts[i], y = s.pts[i + 1]; sx += x; sy += y; sxx += x * x; sxy += x * y; n++; minX = Math.min(minX, x); maxX = Math.max(maxX, x); }
  let ang = 0;
  if (n > 20 && maxX - minX > 120) {
    const slope = (n * sxy - sx * sy) / ((n * sxx - sx * sx) || 1);
    ang = Math.atan(slope);
    if (Math.abs(ang) < 0.012 || Math.abs(ang) > 0.21) ang = 0;
  }
  const cx = sx / (n || 1), cy = sy / (n || 1), cs = Math.cos(-ang), sn = Math.sin(-ang);
  return items.map((s) => {
    if (!pens.includes(s)) return s;
    let pts = hwSmooth(s.pts);
    if (ang) {
      pts = pts.slice();
      for (let i = 0; i < pts.length; i += 3) {
        const x = pts[i] - cx, y = pts[i + 1] - cy;
        pts[i] = Math.round((cx + x * cs - y * sn) * 10) / 10;
        pts[i + 1] = Math.round((cy + x * sn + y * cs) * 10) / 10;
      }
    }
    return { ...s, pts };
  });
}

// ---------- 2. Schrift → Text ----------
function hwBounds(items) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of items) if (s.pts) for (let i = 0; i < s.pts.length; i += 3) { x0 = Math.min(x0, s.pts[i]); x1 = Math.max(x1, s.pts[i]); y0 = Math.min(y0, s.pts[i + 1]); y1 = Math.max(y1, s.pts[i + 1]); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
async function hwRecognize(items) {
  if (!navigator.createHandwritingRecognizer) return null;
  try {
    const rec = await navigator.createHandwritingRecognizer({ languages: ['de'] });
    const drawing = rec.startDrawing({ recognitionType: 'text', inputType: 'stylus' });
    let t = 0;
    for (const s of items) {
      if (!s.pts) continue;
      const st = new HandwritingStroke();
      for (let i = 0; i < s.pts.length; i += 3) st.addPoint({ x: s.pts[i], y: s.pts[i + 1], t: (t += 8) });
      drawing.addStroke(st);
    }
    const preds = await drawing.getPrediction();
    drawing.clear();
    return preds && preds[0] ? preds[0].text : null;
  } catch { return null; }
}
async function hwToText(page, items) {
  const ink = items.filter((s) => (s.tool === 'pen' || s.tool === 'marker') && s.pts);
  if (!ink.length) return toast('Bitte Handschrift auswählen');
  const guess = await hwRecognize(ink);
  const dlg = document.createElement('dialog');
  dlg.className = 'hwr-dlg';
  dlg.innerHTML = '<h3>Schrift → Text</h3><canvas class="hwr-prev"></canvas>' +
    `<textarea class="hwr-text" rows="3" placeholder="${guess == null ? 'Mit dem Apple Pencil hier hineinschreiben – das iPad macht daraus Text. Oder tippen.' : ''}"></textarea>` +
    `<p class="muted small-text">${guess == null ? 'Tipp: Auf dem iPad mit dem Pencil direkt ins Feld schreiben (Einstellungen → Apple Pencil → Handschrift „Kritzeln“ muss an sein).' : 'Erkannt – bitte prüfen und bei Bedarf verbessern.'}</p>` +
    '<div class="st-actions"><button type="button" class="btn" data-x="0">Abbrechen</button><button type="button" class="btn primary" data-x="1">Ersetzen</button></div>';
  document.body.append(dlg);
  const ta = dlg.querySelector('textarea');
  ta.value = guess || '';
  // Vorschau der Handschrift
  const b = hwBounds(ink), cv = dlg.querySelector('canvas'), W = 520, k = Math.min(W / Math.max(1, b.w + 20), 160 / Math.max(1, b.h + 20));
  cv.width = Math.round((b.w + 20) * k); cv.height = Math.round((b.h + 20) * k);
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.setTransform(k, 0, 0, k, (10 - b.x) * k, (10 - b.y) * k);
  for (const s of ink) try { drawStroke(ctx, s); } catch {}
  dlg.showModal();
  setTimeout(() => ta.focus(), 50);
  const text = await new Promise((res) => dlg.addEventListener('click', (e) => { const x = e.target.closest('[data-x]'); if (x) res(x.dataset.x === '1' ? ta.value.trim() : null); }));
  dlg.close(); dlg.remove();
  if (!text) return;
  const lines = text.split('\n').length, colors = new Map();
  for (const s of ink) colors.set(s.color, (colors.get(s.color) || 0) + 1);
  const color = [...colors.entries()].sort((a, c) => c[1] - a[1])[0][0];
  const size = Math.max(14, Math.min(60, b.h / lines / 1.25));
  const w = Math.max(b.w * 1.1, measure(text.split('\n').reduce((a, l) => (l.length > a.length ? l : a), ''), fontOf({}, size)) + 10);
  const t = { tool: 'text', x: b.x, y: b.y, w: Math.min(pageWi(page) - b.x - 10, w), size, color, text };
  changeSelection((pg) => { pg.strokes = pg.strokes.filter((s) => !ink.includes(s)); pg.strokes.push(t); return [t]; });
}

// ---------- 3. Meine Handschrift ----------
// Glyphen in em: x ab 0, y relativ zur Grundlinie (nach unten positiv), Großbuchstaben ≈ −0.72
function hwGlyph(ch, seed) {
  const g = hwFont && hwFont.glyphs;
  if (!g) return null;
  const list = g[ch] || g[ch.toLowerCase()] || g[ch.toUpperCase()];
  if (!list || !list.length) return null;
  return list[Math.abs(seed) % list.length];
}
// kleiner, fester Zufall (gleicher Text → gleiches Ergebnis)
function hwRand(seed) { let x = Math.sin(seed * 12.9898) * 43758.5453; return x - Math.floor(x); }
// Text → Striche in Seiten-Einheiten. Gibt Striche und fehlende Zeichen zurück.
// opts: { x, y (oben), size (Schriftgröße), maxW, color, anim (Zeitstempel fürs Studio) }
function hwRender(text, opts) {
  const size = opts.size, out = [], missing = new Set(), lh = size * 1.45, space = size * 0.34;
  const width = Math.max(1.1, size * 0.07);
  let y = opts.y + size * 0.95, seed = 7, delay = 0;
  const advance = (word) => [...word].reduce((a, ch) => { const g = hwGlyph(ch, 0); return a + (g ? g.w * size + size * 0.08 : size * 0.45); }, 0);
  for (const line of String(text).split('\n')) {
    let x = opts.x;
    for (const word of line.split(/(\s+)/)) {
      if (!word) continue;
      if (/^\s+$/.test(word)) { x += space * word.length; continue; }
      if (x > opts.x && x + advance(word) > opts.x + opts.maxW) { x = opts.x; y += lh; }
      for (const ch of word) {
        seed++;
        const g = hwGlyph(ch, Math.floor(hwRand(seed) * 97));
        if (!g) { missing.add(ch); x += size * 0.45; continue; }
        const sc = size * (1 + (hwRand(seed + 1) - 0.5) * 0.06), rot = (hwRand(seed + 2) - 0.5) * 0.05, dy = (hwRand(seed + 3) - 0.5) * size * 0.04;
        const cs = Math.cos(rot), sn = Math.sin(rot);
        for (const st of g.s) {
          const pts = [], tt = [];
          let len = 0;
          for (let i = 0; i < st.length; i += 3) {
            const gx = st[i] * sc, gy = st[i + 1] * sc;
            const px = x + gx * cs - gy * sn, py = y + dy + gx * sn + gy * cs;
            if (pts.length) len += Math.hypot(px - pts[pts.length - 3], py - pts[pts.length - 2]);
            pts.push(Math.round(px * 10) / 10, Math.round(py * 10) / 10, st[i + 2]);
            tt.push(Math.round(len / 0.35));          // Schreibtempo fürs Studio
          }
          const s = { tool: 'pen', style: 'ball', color: opts.color || '#1c1c1e', size: width / BASE_WIDTH.pen, pts };
          if (opts.anim) { s.id = Math.random().toString(36).slice(2, 10); s.tt = tt; s.td = delay; delay += tt[tt.length - 1] + 60; }
          out.push(s);
        }
        x += g.w * sc + size * (0.07 + hwRand(seed + 4) * 0.03);
        if (opts.anim) delay += 40;
      }
    }
    y += lh;
  }
  return { strokes: out, missing: [...missing], h: y - opts.y - size * 0.95 };
}
// Textfeld in den Notizen → Handschrift
function hwTextToInk(page, items) {
  const t = items.find((s) => s.tool === 'text');
  if (!t) return;
  if (!hwHas()) { toast('Erst unter „Sonstiges → Meine Handschrift“ die Buchstaben vorschreiben'); return; }
  const text = (t.paras ? t.paras.map((p) => p.spans.map((s) => s.t).join('')).join('\n') : t.text) || '';
  const r = hwRender(text, { x: t.x, y: t.y, size: t.size, maxW: t.w, color: t.color });
  if (!r.strokes.length) return toast('Keine passenden Buchstaben vorgeschrieben');
  changeSelection((pg) => { pg.strokes = pg.strokes.filter((s) => s !== t).concat(r.strokes); return r.strokes; });
  if (r.missing.length) toast('Noch nicht vorgeschrieben: ' + r.missing.join(' '));
}

// ---------- Auswahl-Menü in Notizen ----------
function hwSelMenu(box, items) {
  if (typeof devTools === 'undefined' || !devTools) return;
  const menu = box.querySelector('.img-sel-menu');
  if (!menu) return;
  const ink = items.some((s) => s.tool === 'pen' && s.pts), txt = items.some((s) => s.tool === 'text');
  const add = (label, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    menu.insertBefore(b, menu.querySelector('.sel-colors'));
  };
  if (ink) add('✨ Verschönern', () => changeSelection(() => { const pg = note.pages[sel.page]; const neu = hwBeautifyMany(sel.items); const map = new Map(sel.items.map((s, i) => [s, neu[i]])); pg.strokes = pg.strokes.map((s) => map.get(s) || s); return neu; }));
  if (ink) add('Aa → Text', () => hwToText(sel.page, sel.items));
  if (txt) add('✍︎ Handschrift', () => hwTextToInk(sel.page, sel.items));
}

// ---------- Ansicht „Meine Handschrift“ ----------
NAV_PARENT.handwriting = 'more';
(() => {
  const grid = $('#view-more .more-grid');
  if (grid) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'card more-tile dev-only';
    b.id = 'more-hw';
    b.dataset.go = 'handwriting';
    b.innerHTML = '<span class="more-ico"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 18c2-1 3-5 5-5s1 4 3 4 2-6 4-6 2 3 4 3"/><path d="M3 21h18"/></svg></span>' +
      '<b>Meine Handschrift <span class="dev-badge">Entwickler</span></b><span class="muted">Buchstaben vorschreiben – dann wird getippter Text zu deiner Schrift</span>';
    grid.append(b);
  }
  const sec = document.createElement('section');
  sec.className = 'view';
  sec.id = 'view-handwriting';
  sec.innerHTML = '<header class="view-header header-row"><button type="button" class="btn link back-link" data-go="more">‹ Sonstiges</button><h2>Meine Handschrift</h2><span class="dev-badge">Entwickler</span></header>' +
    '<div class="card hwr-intro"><p>Schreib jedes Zeichen zwischen die Linien – wie im Heft. Mehrmals schreiben = mehr Abwechslung, dann sieht es natürlicher aus. Danach: in Notizen ein Textfeld auswählen → „✍︎ Handschrift“, oder im Lernvideo-Studio das Werkzeug „✍︎“.</p>' +
    '<div class="st-actions"><button type="button" class="btn primary" id="hwr-start">✍︎ Der Reihe nach schreiben</button><span class="muted" id="hwr-count"></span><button type="button" class="btn link danger-text" id="hwr-reset">Alles löschen</button></div></div>' +
    '<h3 class="set-title">Probe</h3><div class="card hwr-try"><input class="st-input" id="hwr-try" value="Hallo! Das ist meine Schrift: Fe2O3 + 3 CO = 2 Fe + 3 CO2"><canvas id="hwr-try-cv"></canvas></div>' +
    '<h3 class="set-title">Zeichen</h3><div class="hwr-grid" id="hwr-grid"></div>';
  $('#view-more').after(sec);
  const sync = () => { const t = $('#more-hw'); if (t) t.hidden = !devTools; };
  sync();
  const old = window.applyDevTools;
  if (typeof old === 'function') window.applyDevTools = applyDevTools = function () { old(); sync(); };
  $('#hwr-start').addEventListener('click', () => hwPad(hwNextMissing()));
  $('#hwr-reset').addEventListener('click', () => { if (!confirm('Alle vorgeschriebenen Zeichen löschen?')) return; hwFont = null; store.set('hwFont', null); hwRenderView(); });
  $('#hwr-try').addEventListener('input', hwTryDraw);
})();
window.addEventListener('viewchange', (e) => { if (e.detail === 'handwriting') hwRenderView(); });
const hwNextMissing = () => [...HW_CHARS].find((c) => !(hwFont && hwFont.glyphs[c] && hwFont.glyphs[c].length)) || HW_CHARS[0];
function hwRenderView() {
  const grid = $('#hwr-grid');
  if (!grid) return;
  const g = (hwFont && hwFont.glyphs) || {};
  grid.innerHTML = [...HW_CHARS].map((c) => `<button type="button" class="hwr-cell${g[c] && g[c].length ? ' done' : ''}" data-ch="${escXml(c)}"><canvas></canvas><b>${escXml(c)}</b><small>${g[c] ? g[c].length + '×' : ''}</small></button>`).join('');
  grid.querySelectorAll('.hwr-cell').forEach((b) => {
    const cv = b.querySelector('canvas'), list = g[b.dataset.ch];
    cv.width = 64; cv.height = 64;
    if (list && list.length) {
      const ctx = cv.getContext('2d'), gl = list[list.length - 1], k = 40;
      ctx.setTransform(1, 0, 0, 1, (64 - gl.w * k) / 2, 46);
      for (const st of gl.s) drawStroke(ctx, { tool: 'pen', style: 'ball', color: '#1c1c1e', size: 1.2, pts: st.map((v, i) => (i % 3 === 2 ? v : v * k)) });
    }
    b.addEventListener('click', () => hwPad(b.dataset.ch));
  });
  const n = Object.keys(g).filter((c) => g[c].length).length;
  $('#hwr-count').textContent = `${n} von ${HW_CHARS.length} Zeichen`;
  hwTryDraw();
}
function hwTryDraw() {
  const cv = $('#hwr-try-cv');
  if (!cv) return;
  const W = Math.min(900, cv.parentElement.clientWidth - 24);
  const r = hwRender($('#hwr-try').value, { x: 10, y: 10, size: 34, maxW: W - 20, color: '#1c1c1e' });
  cv.width = W * 2; cv.height = Math.max(60, r.h + 70) * 2;
  cv.style.width = W + 'px'; cv.style.height = Math.max(60, r.h + 70) + 'px';
  const ctx = cv.getContext('2d');
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, cv.height);
  for (const s of r.strokes) drawStroke(ctx, s);
  if (!hwHas()) { ctx.fillStyle = '#8e8e93'; ctx.font = `15px ${TEXT_FONT}`; ctx.fillText('Noch zu wenige Zeichen vorgeschrieben', 12, 34); }
}
// Schreibfeld für ein Zeichen: Linien wie im Heft, „Speichern“ springt zum nächsten
function hwPad(ch) {
  const dlg = document.createElement('dialog');
  dlg.className = 'hwr-dlg hwr-pad-dlg';
  dlg.innerHTML = '<div class="hwr-pad-head"><b class="hwr-ch"></b><span class="muted small-text" title="Kleinbuchstaben bis zur gestrichelten Linie, Großbuchstaben bis zur oberen">zwischen die Linien schreiben</span></div><canvas class="hwr-pad"></canvas>' +
    '<div class="st-actions hwr-pad-act"><button type="button" class="btn small" data-x="clear">Neu</button><button type="button" class="btn small" data-x="skip">Weiter</button><span class="st-sp"></span><button type="button" class="btn small" data-x="close">Fertig</button><button type="button" class="btn small primary" data-x="save">Speichern →</button></div>';
  document.body.append(dlg);
  const cv = dlg.querySelector('canvas'), EM = 150, BASE = 190, W = 420, H = 260;
  cv.width = W * 2; cv.height = H * 2;
  let strokes = [], cur = null, penAt = 0;
  const draw = () => {
    const ctx = cv.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    const line = (y, c, d) => { ctx.beginPath(); ctx.setLineDash(d || []); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.strokeStyle = c; ctx.lineWidth = 1.2; ctx.stroke(); ctx.setLineDash([]); };
    line(BASE - 0.72 * EM, '#c7d2fe');
    line(BASE - 0.5 * EM, '#e0e7ff', [6, 6]);
    line(BASE, '#6366f1');
    line(BASE + 0.25 * EM, '#c7d2fe');
    for (const s of strokes.concat(cur ? [cur] : [])) if (s.pts.length >= 6) drawStroke(ctx, { tool: 'pen', style: 'ball', color: '#1c1c1e', size: 3, pts: s.pts });
  };
  const setCh = (c) => { ch = c; dlg.querySelector('.hwr-ch').textContent = c; strokes = []; draw(); };
  const pt = (e) => { const r = cv.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H, e.pointerType === 'pen' ? Math.max(0.1, e.pressure || 0.5) : 0.5]; };
  cv.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'pen') penAt = performance.now();
    else if (e.pointerType === 'touch' && performance.now() - penAt < 900) return;
    e.preventDefault();
    try { cv.setPointerCapture(e.pointerId); } catch {}
    cur = { id: e.pointerId, pts: pt(e) };
  });
  cv.addEventListener('pointermove', (e) => { if (!cur || e.pointerId !== cur.id) return; const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : []; for (const ev of evs.length ? evs : [e]) cur.pts.push(...pt(ev)); draw(); });
  const up = (e) => { if (!cur || e.pointerId !== cur.id) return; if (cur.pts.length === 3) cur.pts.push(cur.pts[0] + 0.5, cur.pts[1], cur.pts[2]); strokes.push(cur); cur = null; draw(); };
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', up);
  const save = () => {
    if (!strokes.length) return false;
    let x0 = Infinity, x1 = -Infinity;
    for (const s of strokes) for (let i = 0; i < s.pts.length; i += 3) { x0 = Math.min(x0, s.pts[i]); x1 = Math.max(x1, s.pts[i]); }
    const g = { w: Math.round(((x1 - x0) / EM) * 1000) / 1000, s: strokes.map((s) => hwSmooth(s.pts, 2).map((v, i) => (i % 3 === 0 ? Math.round(((v - x0) / EM) * 1000) / 1000 : i % 3 === 1 ? Math.round(((v - BASE) / EM) * 1000) / 1000 : v))) };
    if (!hwFont) hwFont = { glyphs: {} };
    (hwFont.glyphs[ch] || (hwFont.glyphs[ch] = [])).push(g);
    if (hwFont.glyphs[ch].length > 4) hwFont.glyphs[ch].shift();
    try { store.set('hwFont', hwFont); } catch { toast('Speicher voll – weniger Varianten schreiben'); }
    return true;
  };
  const next = () => { const i = HW_CHARS.indexOf(ch); const n = [...HW_CHARS].slice(i + 1).find((c) => !(hwFont && hwFont.glyphs[c] && hwFont.glyphs[c].length)) || HW_CHARS[(i + 1) % HW_CHARS.length]; setCh(n); };
  dlg.addEventListener('click', (e) => {
    const b = e.target.closest('[data-x]');
    if (!b) return;
    const x = b.dataset.x;
    if (x === 'clear') { strokes = []; draw(); }
    else if (x === 'skip') next();
    else if (x === 'save') { if (save()) next(); else toast('Erst schreiben'); }
    else { dlg.close(); dlg.remove(); hwRenderView(); }
  });
  dlg.showModal();
  setCh(ch);
}
