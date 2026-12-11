// ---------- Entwickler-Tools + Erklär-Video ----------
// Entwickler-Tools: unter Info 7× auf „Version“ tippen (aus: Einstellungen → Allgemein → Entwickler).
// Dann gibt es unter „Sonstiges“ das Erklär-Video: auf einer Notiz-Seite (oder einer leeren Seite)
// schreiben und dazu sprechen – Seite + Stimme werden als Video aufgenommen (MediaRecorder).
// Aufgenommen wird nur die eigene Stimme über das Mikrofon, und nur, solange „Aufnahme“ läuft.

let devTools = store.get('devTools', false);
function setDevTools(v) {
  devTools = !!v;
  store.set('devTools', devTools);
  applyDevTools();
  if (typeof renderSettings === 'function') renderSettings();
}
function applyDevTools() {
  const tile = $('#more-explain');
  if (tile) tile.hidden = !devTools;
  if (!devTools && document.body.dataset.view === 'explain') showView('more');
}
// 7× auf die Version tippen
(() => {
  const row = $('#info-version') && $('#info-version').closest('.row');
  if (!row) return;
  let n = 0, t = 0;
  row.style.cursor = 'default';
  row.addEventListener('click', () => {
    const now = Date.now();
    n = now - t < 1500 ? n + 1 : 1;
    t = now;
    if (n >= 4 && n < 7 && !devTools) toast(`Noch ${7 - n}× tippen für die Entwickler-Tools`);
    if (n === 7) {
      n = 0;
      if (devTools) return toast('Entwickler-Tools sind schon an');
      setDevTools(true);
      toast('🛠 Entwickler-Tools sind an – zu finden unter „Sonstiges“');
    }
  });
})();
if (typeof SETTINGS !== 'undefined') {
  SETTINGS.push({ title: 'Entwickler', page: 'look', when: () => devTools, items: [
    { label: 'Entwickler-Tools', hint: 'Zusätzliche Werkzeuge unter „Sonstiges“ (z. B. Erklär-Video). Einschalten: Info → 7× auf „Version“ tippen', get: () => devTools, set: setDevTools }
  ] });
}

// ---------- Ansicht + Kachel anlegen ----------
NAV_PARENT.explain = 'more';
(() => {
  const grid = $('#view-more .more-grid');
  if (grid) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'card more-tile';
    b.id = 'more-explain';
    b.dataset.go = 'explain';
    b.innerHTML = '<span class="more-ico"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M7 12.5l3-3.5 2.5 2.5L16 7.5"/><path d="M12 16v4M8.5 20h7"/></svg></span>' +
      '<b>Erklär-Video <span class="dev-badge">Entwickler</span></b><span class="muted">Auf einer Seite schreiben und dazu sprechen – wird zum Video</span>';
    grid.append(b);
  }
  const sec = document.createElement('section');
  sec.className = 'view';
  sec.id = 'view-explain';
  sec.innerHTML = '<header class="view-header header-row"><button type="button" class="btn link back-link" data-go="more">‹ Sonstiges</button><h2>Erklär-Video</h2><span class="dev-badge">Entwickler</span></header>' +
    '<div id="ex-setup" class="card ex-setup"></div><div id="ex-stage" class="ex-stage" hidden></div><div id="ex-result" class="card ex-result" hidden></div>';
  const host = $('#view-more');
  host.after(sec);
  applyDevTools();
})();

// ---------- Zustand ----------
const EX_COLORS = ['#1c1c1e', '#2563eb', '#dc2626', '#16a34a', '#ea580c'];
const EX_SIZES = [['S', 1.6], ['M', 2.6], ['L', 4]];   // fürs Video etwas kräftiger als in Notizen
const EX_WIN = PAGE_H;               // sichtbarer Ausschnitt (Seiten-Einheiten) = A4-Höhe
const EX_PX = 1.08;                  // Video: 1080 px breit
const ex = { n: null, src: null, page: 0, off: 0, ink: new Map(), cur: null, tool: 'pen', color: EX_COLORS[0], size: 2.6,
  rec: null, chunks: [], audio: null, t0: 0, paused: 0, pauseAt: 0, tick: 0, laser: [], penAt: 0, base: null, inkLayer: null, dirty: true };

window.addEventListener('viewchange', (e) => {
  if (e.detail === 'explain') { if (!ex.rec) exSetup(); }
  else if (ex.rec) exStop();
});

// ---------- Schritt 1: Seite wählen ----------
async function exSetup() {
  $('#ex-stage').hidden = true;
  $('#ex-result').hidden = true;
  const box = $('#ex-setup');
  box.hidden = false;
  let notes = [];
  try { notes = (await noteDb.all()).filter((n) => !n.kind && Array.isArray(n.pages)); } catch {}
  notes.sort((a, b) => (b.updated || 0) - (a.updated || 0));
  box.innerHTML = '<h3>Worauf möchtest du erklären?</h3>' +
    '<label class="ex-field"><span>Notiz</span><select id="ex-note"><option value="">Leere Seite</option>' +
    notes.map((n) => `<option value="${escXml(n.id)}">${escXml(n.title || 'Ohne Titel')} (${n.pages.length} S.)</option>`).join('') + '</select></label>' +
    '<label class="ex-field" id="ex-page-f"><span>Seite</span><select id="ex-pagesel"></select></label>' +
    '<label class="ex-field" id="ex-paper-f"><span>Papier</span><select id="ex-paper"><option value="grid">Kariert</option><option value="lines">Liniert</option><option value="dots">Punkte</option><option value="blank">Blanko</option></select></label>' +
    '<p class="muted small-text">Du schreibst mit Stift oder Finger auf der Seite und sprichst dazu. „● Aufnahme“ nimmt Seite und Mikrofon als Video auf – du kannst vorher üben. Die Notiz selbst ändert sich nur, wenn du am Ende „In die Notiz übernehmen“ wählst.</p>' +
    '<button type="button" class="btn primary" id="ex-go">Weiter</button>';
  const sel = $('#ex-note'), pageSel = $('#ex-pagesel');
  const sync = () => {
    const n = notes.find((x) => x.id === sel.value);
    $('#ex-page-f').hidden = !n;
    $('#ex-paper-f').hidden = !!n;
    if (n) pageSel.innerHTML = n.pages.map((_, i) => `<option value="${i}">Seite ${i + 1}</option>`).join('');
  };
  if (note && notes.some((n) => n.id === note.id)) sel.value = note.id;
  sync();
  sel.addEventListener('change', sync);
  $('#ex-go').addEventListener('click', async () => {
    const id = sel.value;
    if (id) {
      // offene Notiz direkt nehmen (hat schon alle Bilder), sonst laden
      let n = note && note.id === id ? note : notes.find((x) => x.id === id);
      if (n !== note) await noteDb.hydrate(n).catch(() => {});
      ex.src = n;
      ex.n = n;
      ex.page = +pageSel.value || 0;
    } else {
      ex.src = null;
      ex.n = { title: 'Erklärung', paper: $('#ex-paper').value, pages: [{ strokes: [] }] };
      ex.page = 0;
    }
    ex.ink = new Map();
    ex.off = 0;
    exStage();
  });
}

// ---------- Schritt 2: schreiben + aufnehmen ----------
function exStage() {
  $('#ex-setup').hidden = true;
  const st = $('#ex-stage');
  st.hidden = false;
  st.innerHTML = '<div class="ex-bar">' +
    '<div class="ex-grp">' + EX_COLORS.map((c) => `<button type="button" class="ex-col" data-col="${c}" style="--c:${c}" aria-label="Farbe"></button>`).join('') + '</div>' +
    '<div class="ex-grp">' + EX_SIZES.map(([l, v]) => `<button type="button" class="ex-btn" data-size="${v}">${l}</button>`).join('') + '</div>' +
    '<div class="ex-grp"><button type="button" class="ex-btn" data-tool="pen" title="Stift">✎</button><button type="button" class="ex-btn" data-tool="marker" title="Textmarker">▬</button><button type="button" class="ex-btn" data-tool="laser" title="Zeiger (verschwindet wieder)">●</button><button type="button" class="ex-btn" data-act="undo" title="Letzten Strich weg">↶</button><button type="button" class="ex-btn" data-act="clear" title="Alle eigenen Striche dieser Seite weg">🗑</button></div>' +
    '<div class="ex-grp"><button type="button" class="ex-btn" data-act="prev" title="Seite zurück">◀</button><span class="ex-pg" id="ex-pg"></span><button type="button" class="ex-btn" data-act="next" title="Seite vor / neue Seite">▶</button><button type="button" class="ex-btn" data-act="up" title="Nach oben">▲</button><button type="button" class="ex-btn" data-act="down" title="Nach unten">▼</button></div>' +
    '<div class="ex-grp ex-rec"><span class="ex-time" id="ex-time">0:00</span><button type="button" class="btn primary ex-recbtn" data-act="rec" id="ex-recbtn">● Aufnahme</button><button type="button" class="btn small" data-act="pause" id="ex-pause" hidden>Pause</button><button type="button" class="btn small danger-text" data-act="stop" id="ex-stopbtn" hidden>■ Fertig</button></div>' +
    '</div><div class="ex-canvas-wrap"><canvas id="ex-canvas"></canvas></div>';
  const cv = $('#ex-canvas');
  ex.cv = cv;
  st.querySelector('.ex-bar').addEventListener('click', exBar);
  cv.addEventListener('pointerdown', exDown);
  cv.addEventListener('pointermove', exMove);
  cv.addEventListener('pointerup', exUp);
  cv.addEventListener('pointercancel', exUp);
  exSize();
  exBarState();
  exBase();
}
const exPage = () => ex.n.pages[ex.page];
const exWinH = () => Math.min(pgH(exPage()), EX_WIN);
function exSize() {
  const cv = ex.cv;
  if (!cv) return;
  const H = exWinH();
  cv.width = Math.round(PAGE_W * EX_PX / 2) * 2;
  cv.height = Math.round(H * EX_PX / 2) * 2;
  const wrap = cv.parentElement, maxW = wrap.clientWidth, maxH = Math.max(240, innerHeight - wrap.getBoundingClientRect().top - 16);
  const k = Math.min(maxW / PAGE_W, maxH / H);
  cv.style.width = Math.floor(PAGE_W * k) + 'px';
  cv.style.height = Math.floor(H * k) + 'px';
  ex.dirty = true;
}
window.addEventListener('resize', () => { if (document.body.dataset.view === 'explain' && ex.cv && !$('#ex-stage').hidden) { exSize(); exBase(); } });

// Hintergrund: Papier, Seitenbild, Striche der Notiz – einmal je Seite/Ausschnitt
function exBase(tries = 0) {
  const page = exPage(), c = document.createElement('canvas');
  c.width = ex.cv.width; c.height = ex.cv.height;
  const ctx = c.getContext('2d');
  ctx.setTransform(EX_PX, 0, 0, EX_PX, 0, -ex.off * EX_PX);
  drawPaper(ctx, ex.n.paper, pgH(page), page.tpl);
  let waiting = false;
  if (page.bg && page.bg.data) {
    bgUrl(page.bg);
    const img = bgImgs.get(page.bg);
    if (img && img.complete && img.naturalWidth) ctx.drawImage(img, page.bg.x, page.bg.y, page.bg.width, page.bg.height);
    else waiting = true;
  }
  for (const s of page.strokes) {
    if (s.tool === 'image') { imageUrl(s.data); const im = elImgs.get(s.data); if (!im || !im.complete) waiting = true; }
    drawStroke(ctx, s);
  }
  ex.base = c;
  ex.inkLayer = null;
  ex.dirty = true;
  exPaint();
  if (waiting && tries < 20) setTimeout(() => { if (exPage() === page) exBase(tries + 1); }, 250);
}
function exInk() {
  if (!ex.ink.has(ex.page)) ex.ink.set(ex.page, []);
  return ex.ink.get(ex.page);
}
function exPaint() {
  if (!ex.cv || !ex.base) return;
  const ctx = ex.cv.getContext('2d');
  if (!ex.inkLayer) {
    const c = document.createElement('canvas');
    c.width = ex.cv.width; c.height = ex.cv.height;
    const x = c.getContext('2d');
    x.setTransform(EX_PX, 0, 0, EX_PX, 0, -ex.off * EX_PX);
    for (const s of exInk()) drawStroke(x, s);
    ex.inkLayer = c;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(ex.base, 0, 0);
  ctx.drawImage(ex.inkLayer, 0, 0);
  ctx.setTransform(EX_PX, 0, 0, EX_PX, 0, -ex.off * EX_PX);
  if (ex.cur && ex.cur.pts.length >= 3) drawStroke(ctx, ex.cur);
  // Zeiger: roter Punkt mit kurzer Spur
  const now = performance.now();
  ex.laser = ex.laser.filter((p) => now - p.t < 450);
  ex.laser.forEach((p, i) => {
    const a = 1 - (now - p.t) / 450, last = i === ex.laser.length - 1;
    ctx.fillStyle = `rgba(239, 68, 68, ${last ? 0.95 : a * 0.5})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, last ? 7 : 4 * a + 1, 0, Math.PI * 2);
    ctx.fill();
  });
  ex.dirty = false;
}
function exLoop() {
  // während der Aufnahme regelmäßig neu zeichnen: so liefert die Leinwand gleichmäßig Bilder
  if (ex.dirty || ex.laser.length || ex.rec) exPaint();
  if (ex.rec || ex.laser.length || ex.cur) requestAnimationFrame(exLoop); else ex.loop = false;
}
function exKick() { ex.dirty = true; if (!ex.loop) { ex.loop = true; requestAnimationFrame(exLoop); } }

// ---------- Eingabe ----------
function exPt(e) {
  const r = ex.cv.getBoundingClientRect();
  return [((e.clientX - r.left) / r.width) * PAGE_W, ex.off + ((e.clientY - r.top) / r.height) * exWinH(), e.pointerType === 'pen' ? Math.max(0.1, e.pressure || 0.5) : 0.5];
}
function exDown(e) {
  if (e.pointerType === 'pen') ex.penAt = performance.now();
  else if (e.pointerType === 'touch' && performance.now() - ex.penAt < 1000) return;   // Handballen
  e.preventDefault();
  try { ex.cv.setPointerCapture(e.pointerId); } catch {}
  const [x, y, p] = exPt(e);
  ex.pid = e.pointerId;
  if (ex.tool === 'laser') { ex.laser.push({ x, y, t: performance.now() }); exKick(); return; }
  ex.cur = ex.tool === 'marker'
    ? { tool: 'marker', color: MARKER_COLORS[Math.max(0, EX_COLORS.indexOf(ex.color))] || MARKER_COLORS[0], size: ex.size / 2.6, pts: [x, y, p] }
    : { tool: 'pen', style: 'ball', color: ex.color, size: ex.size, pts: [x, y, p] };
  exKick();
}
function exMove(e) {
  if (e.pointerId !== ex.pid) return;
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  for (const ev of evs.length ? evs : [e]) {
    const [x, y, p] = exPt(ev);
    if (ex.tool === 'laser') ex.laser.push({ x, y, t: performance.now() });
    else if (ex.cur) ex.cur.pts.push(x, y, p);
  }
  exKick();
}
function exUp(e) {
  if (e.pointerId !== ex.pid) return;
  ex.pid = null;
  if (ex.cur) {
    if (ex.cur.pts.length === 3) ex.cur.pts.push(ex.cur.pts[0] + 0.3, ex.cur.pts[1], ex.cur.pts[2]);   // Punkt
    exInk().push(ex.cur);
    ex.cur = null;
    ex.inkLayer = null;
  }
  exKick();
}

// ---------- Leiste ----------
function exBarState() {
  const st = $('#ex-stage');
  st.querySelectorAll('.ex-col').forEach((b) => b.classList.toggle('on', b.dataset.col === ex.color));
  st.querySelectorAll('[data-size]').forEach((b) => b.classList.toggle('on', +b.dataset.size === ex.size));
  st.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === ex.tool));
  $('#ex-pg').textContent = `${ex.page + 1}/${ex.n.pages.length}`;
  const tall = pgH(exPage()) > EX_WIN + 1;
  st.querySelector('[data-act="up"]').hidden = !tall;
  st.querySelector('[data-act="down"]').hidden = !tall;
  $('#ex-recbtn').hidden = !!ex.rec;
  $('#ex-pause').hidden = !ex.rec;
  $('#ex-stopbtn').hidden = !ex.rec;
  $('#ex-pause').textContent = ex.rec && ex.rec.state === 'paused' ? 'Weiter' : 'Pause';
}
function exBar(e) {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.col) ex.color = b.dataset.col;
  else if (b.dataset.size) ex.size = +b.dataset.size;
  else if (b.dataset.tool) ex.tool = b.dataset.tool;
  else {
    const a = b.dataset.act;
    if (a === 'undo') { exInk().pop(); ex.inkLayer = null; exKick(); }
    else if (a === 'clear') { if (exInk().length && confirm('Alle eigenen Striche auf dieser Seite löschen?')) { ex.ink.set(ex.page, []); ex.inkLayer = null; exKick(); } }
    else if (a === 'prev' || a === 'next') {
      if (a === 'next' && ex.page === ex.n.pages.length - 1) {
        if (ex.src) return toast('Letzte Seite der Notiz');
        ex.n.pages.push({ strokes: [] });             // leere Seite: neue dazu
      }
      ex.page = clamp(ex.page + (a === 'next' ? 1 : -1), 0, ex.n.pages.length - 1);
      ex.off = 0;
      exSize();
      exBase();
    } else if (a === 'up' || a === 'down') {
      ex.off = clamp(ex.off + (a === 'down' ? 1 : -1) * EX_WIN * 0.6, 0, Math.max(0, pgH(exPage()) - EX_WIN));
      exBase();
    } else if (a === 'rec') exStart();
    else if (a === 'pause') {
      if (!ex.rec) return;
      if (ex.rec.state === 'recording') { ex.rec.pause(); ex.pauseAt = Date.now(); }
      else { ex.rec.resume(); ex.paused += Date.now() - ex.pauseAt; }
    } else if (a === 'stop') exStop();
  }
  exBarState();
}

// ---------- Aufnahme ----------
function exMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  return ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m)) || '';
}
async function exStart() {
  const mime = exMime();
  if (mime === null || !ex.cv.captureStream) return toast('Dieser Browser kann keine Videos aufnehmen');
  ex.audio = null;
  try {
    ex.audio = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch { toast('Kein Mikrofon erlaubt – Video wird ohne Ton aufgenommen'); }
  const vs = ex.cv.captureStream(30);
  const stream = new MediaStream([...vs.getVideoTracks(), ...(ex.audio ? ex.audio.getAudioTracks() : [])]);
  try {
    ex.rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 2500000 });
  } catch (err) {
    if (ex.audio) ex.audio.getTracks().forEach((t) => t.stop());
    return toast('Aufnahme geht nicht: ' + err.message);
  }
  ex.chunks = [];
  ex.mime = ex.rec.mimeType || mime || 'video/webm';
  ex.rec.ondataavailable = (e) => { if (e.data && e.data.size) ex.chunks.push(e.data); };
  ex.rec.onstop = exDone;
  ex.rec.start(1000);
  ex.t0 = Date.now();
  ex.paused = 0;
  ex.tick = setInterval(() => {
    if (!ex.rec) return;
    const ms = Date.now() - ex.t0 - ex.paused - (ex.rec.state === 'paused' ? Date.now() - ex.pauseAt : 0);
    const s = Math.floor(ms / 1000);
    $('#ex-time').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }, 250);
  $('#ex-stage').classList.add('recording');
  exKick();
  exBarState();
}
function exStop() {
  if (!ex.rec) return;
  clearInterval(ex.tick);
  try { ex.rec.stop(); } catch { exDone(); }
  if (ex.audio) ex.audio.getTracks().forEach((t) => t.stop());
  $('#ex-stage').classList.remove('recording');
}
function exDone() {
  const blob = new Blob(ex.chunks, { type: ex.mime });
  ex.rec = null;
  ex.chunks = [];
  exBarState();
  if (!blob.size) return toast('Aufnahme war leer');
  if (ex.url) URL.revokeObjectURL(ex.url);
  ex.url = URL.createObjectURL(blob);
  const ext = /mp4/.test(ex.mime) ? '.mp4' : '.webm';
  const name = `Erklärvideo ${(ex.n.title || 'Notiz').replace(/[^\wäöüÄÖÜß -]/g, '').trim().slice(0, 40)} ${new Date().toLocaleDateString('de-DE')}`.replace(/\./g, '-') + ext;
  const box = $('#ex-result');
  box.hidden = false;
  const any = [...ex.ink.values()].some((a) => a.length);
  box.innerHTML = '<h3>Fertig 🎬</h3><video controls playsinline class="ex-video"></video>' +
    `<p class="muted small-text">${escXml(name)} · ${(blob.size / 1048576).toFixed(1)} MB</p>` +
    '<div class="ex-actions"><button type="button" class="btn primary" id="ex-share">Teilen / Speichern</button>' +
    (any ? `<button type="button" class="btn" id="ex-keep">${ex.src ? 'Striche in die Notiz übernehmen' : 'Als neue Notiz speichern'}</button>` : '') +
    '<button type="button" class="btn" id="ex-again">Weiter aufnehmen</button><button type="button" class="btn link danger-text" id="ex-new">Neu anfangen</button></div>';
  box.querySelector('video').src = ex.url;
  box.querySelector('#ex-share').addEventListener('click', () => shareFiles([new File([blob], name, { type: ex.mime.split(';')[0] })], name));
  const keep = box.querySelector('#ex-keep');
  if (keep) keep.addEventListener('click', async () => { await exKeep(); keep.remove(); });
  box.querySelector('#ex-again').addEventListener('click', () => { box.hidden = true; });
  box.querySelector('#ex-new').addEventListener('click', () => { box.hidden = true; exSetup(); });
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
// eigene Striche dauerhaft speichern
async function exKeep() {
  const n = ex.src;
  if (n) {
    for (const [i, list] of ex.ink) if (list.length && n.pages[i]) n.pages[i].strokes.push(...list.map((s) => ({ ...s, pts: s.pts.map((v) => Math.round(v * 100) / 100) })));
    if (note === n) { if (typeof buildPages === 'function') buildPages(); saveNote(); }
    else await noteDb.put(n);
    toast('Striche in die Notiz übernommen');
  } else {
    const nn = newNote();
    nn.title = 'Erklärung ' + new Date().toLocaleDateString('de-DE');
    nn.paper = ex.n.paper;
    nn.pages = ex.n.pages.map((p, i) => ({ strokes: (ex.ink.get(i) || []).slice() }));
    await noteDb.put(nn);
    toast('Als neue Notiz gespeichert');
  }
  ex.ink = new Map();
  exBase();
}
