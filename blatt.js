// ---------- Seitenformat: Querformat und Whiteboard ----------
// Seiten sind immer PAGE_W breit; ein Querformat-Blatt ist einfach niedriger (A4 quer = 1000 × 707).
// Whiteboard: eine einzige, weiße (oder gepunktete) Fläche ohne Seitenumbrüche, die beim Schreiben
// in jede Richtung von selbst weiterwächst (note.board, Seite mit eigener Breite page.w).
const PAGE_QUER_H = Math.round((PAGE_W * PAGE_W) / PAGE_H);    // 707
const BOARD_STEP = 900, BOARD_MARGIN = 360;
const isQuer = (p) => Math.abs(pgH(p) - PAGE_QUER_H) < 2;

// Standard für neue Notizen (Einstellungen → Papier)
const _newNote = newNote;
newNote = function () {
  const n = _newNote();
  if (store.get('noteOrient', 'hoch') === 'quer') n.pages[0].h = PAGE_QUER_H;
  return n;
};
SETTINGS.find((s) => s.page === 'notes' && /Papier/.test(s.title)).items.splice(1, 0,
  { label: 'Seitenformat für neue Notizen', key: 'noteOrient', def: 'hoch', opts: [['hoch', 'Hochkant'], ['quer', 'Querformat']] });

const _noteName = noteName;
noteName = function (n) { return n && n.board && !n.title ? 'Unbenanntes Whiteboard' : _noteName(n); };

// ---------- Neu: Notiz quer / Whiteboard (Bibliothek „＋ Neu“) ----------
async function createNoteKind(kind) {
  $('#notes-dialog').close();
  const folder = folderFilter !== 'all' ? folderFilter : undefined;
  // leere offene Notiz einfach umbauen statt eine zweite anzulegen
  let n = note && isEmpty(note) && !note.kind ? note : null;
  if (!n) { n = newNote(); if (folder) n.folder = folder; }
  else if (folder) n.folder = folder;
  if (kind === 'quer') { delete n.board; n.pages = [{ strokes: [], h: PAGE_QUER_H }]; }
  if (kind === 'board') { n.board = true; n.paper = store.get('boardPaper', 'dots'); n.pages = [{ strokes: [], h: BOARD_H0, w: BOARD_W }]; }
  if (kind === 'hoch') { delete n.board; n.pages = [{ strokes: [] }]; }
  await noteDb.put(n).catch(() => {});
  if (n === note) { buildPages(); renderBoardUi(); saveNote(); }
  else await openNote(n);
  if (kind === 'board') toast('Whiteboard: einfach schreiben – die Fläche wächst in jede Richtung mit');
}
(() => {
  const first = $('#notes-dialog-new');
  if (!first) return;
  const mk = (id, html) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'new-kind'; b.id = id; b.innerHTML = html; return b; };
  const quer = mk('notes-dialog-quer', '<b>▭ Notiz quer</b><span>Blätter im Querformat</span>');
  const board = mk('notes-dialog-board', '<b>⬜ Whiteboard</b><span>Eine große Fläche, wächst mit</span>');
  first.after(quer, board);
  quer.addEventListener('click', () => createNoteKind('quer'));
  board.addEventListener('click', () => createNoteKind('board'));
})();

// ---------- Notiz-Menü: Format der aktuellen Seite ----------
(() => {
  const paper = $('#paper-sp') || $('#paper-group');
  if (!paper) return;
  const head = document.createElement('div');
  head.className = 'pm-head';
  head.id = 'fmt-head';
  head.textContent = 'Seitenformat';
  const seg = document.createElement('div');
  seg.className = 'segmented';
  seg.id = 'fmt-group';
  seg.innerHTML = '<button type="button" data-fmt="hoch">▯ Hochkant</button><button type="button" data-fmt="quer">▭ Quer</button><button type="button" data-fmt="board">⬜ Whiteboard</button>';
  paper.after(head, seg);
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('[data-fmt]');
    if (b) setPageFormat(b.dataset.fmt);
  });
  // Stand beim Öffnen des Menüs zeigen
  $('#note-more').addEventListener('click', () => setTimeout(renderFmtGroup, 0));
})();
function renderFmtGroup() {
  const seg = $('#fmt-group');
  if (!seg || !note) return;
  const page = note.pages[viewCenter().page];
  const cur = note.board ? 'board' : isQuer(page) ? 'quer' : pgH(page) === PAGE_H ? 'hoch' : '';
  seg.querySelectorAll('[data-fmt]').forEach((b) => b.classList.toggle('active', b.dataset.fmt === cur));
}
// unterste beschriebene Stelle einer Seite
function pageContentBottom(page) {
  let y = 0;
  for (const s of page.strokes) { try { y = Math.max(y, itemBounds(s)[3]); } catch {} }
  return y;
}
function setPageFormat(fmt) {
  if (!note || note.kind) return;
  const i = viewCenter().page, page = note.pages[i];
  if (fmt === 'board') {
    if (note.board) return;
    if (note.pages.length > 1 || page.bg) return toast('Whiteboard geht nur bei einer Notiz mit einer Seite ohne PDF – am besten über „＋ Neu → Whiteboard“');
    pagesChange(() => { note.board = true; });
    $('#more-dialog').close();
    renderBoardUi();
    return toast('Whiteboard: die Fläche wächst beim Schreiben in jede Richtung mit');
  }
  if (page.bg) return toast('Seiten mit PDF oder Bild bitte über „Seite drehen“ drehen');
  const target = fmt === 'quer' ? PAGE_QUER_H : PAGE_H;
  const bottom = pageContentBottom(page);
  if (bottom > target - 4 && !confirm('Auf der Seite steht etwas weiter unten, als die neue Seite hoch ist – das wäre dann abgeschnitten. Trotzdem ändern?')) return;
  if (note.board && pgW(page) > PAGE_W) return toast('Das Whiteboard ist breiter als eine Seite – dafür lieber eine neue Notiz anlegen');
  pagesChange(() => {
    if (note.board) { delete note.board; delete page.w; }
    if (fmt === 'quer') page.h = PAGE_QUER_H; else delete page.h;
  });
  renderBoardUi();
  renderFmtGroup();
  toast(`Seite ${i + 1}: ${fmt === 'quer' ? 'Querformat' : 'Hochkant'} – neue Seiten bekommen dasselbe Format`);
}

// ---------- Whiteboard: unendlich in alle Richtungen ----------
// Die Fläche wächst, sobald man in die Nähe eines Rands scrollt oder schreibt. Rechts/unten wird
// sie größer; links/oben rückt der ganze Inhalt nach (auch Side Notes und der Rückgängig-Verlauf)
// und die Ansicht wird genau so weit mitgeschoben – man merkt vom Umbau nichts.
const BOARD_W = 3000, BOARD_H0 = 2400, BOARD_MAX = 30000, BOARD_EDGE = 260;   // Rand in Pixeln
let boardSeen = 0, boardBusy = false;
function boardShift(page, dx, dy) {
  const map = new Map();
  const mv = (s) => { if (!s || typeof s !== 'object') return s; let t = map.get(s); if (!t) { t = transformItem(s, 1, 0, 0, dx, dy); map.set(s, t); } return t; };
  page.strokes = page.strokes.map(mv);
  // Side Notes (Markierungen) mitnehmen
  const sa = (a) => { if (!a) return a; const b = { ...a }; for (const k of ['x0', 'x1', 'x', 'cx']) if (typeof b[k] === 'number') b[k] += dx; for (const k of ['y0', 'y1', 'y', 'cy']) if (typeof b[k] === 'number') b[k] += dy; return b; };
  if (Array.isArray(page.notes)) page.notes = page.notes.map((n) => ({ ...n, ...(n.anchor ? { anchor: sa(n.anchor) } : {}), ...(n.anchors ? { anchors: n.anchors.map(sa) } : {}) }));
  // Rückgängig/Wiederholen dieser Seite passend verschieben
  for (const st of [undoStack, redoStack]) for (const ch of st) for (const c of ch) {
    if (c.page !== 0 || c.pages) continue;
    if (Array.isArray(c.before)) c.before = c.before.map(mv);
    if (Array.isArray(c.after)) c.after = c.after.map(mv);
  }
}
// Fläche ändern: links/oben um dx/dy, rechts/unten um addW/addH (Einheiten)
function boardResize(dx, dy, addW, addH) {
  const page = note.pages[0], W = pgW(page), H = pgH(page);
  dx = W + dx + addW > BOARD_MAX ? 0 : dx;
  addW = W + dx + addW > BOARD_MAX ? 0 : addW;
  dy = H + dy + addH > BOARD_MAX ? 0 : dy;
  addH = H + dy + addH > BOARD_MAX ? 0 : addH;
  if (!dx && !dy && !addW && !addH) return false;
  boardBusy = true;
  const pe = pageEls[0], k = pe ? pe.wrap.getBoundingClientRect().width / W : 1;
  const box = pagesBox, sl = box.scrollLeft, stp = box.scrollTop;
  if (dx || dy) boardShift(page, dx, dy);
  page.w = W + dx + addW;
  page.h = H + dy + addH;
  buildPages();
  box.scrollLeft = sl + dx * k;
  box.scrollTop = stp + dy * k;
  requestAnimationFrame(() => { boardBusy = false; });
  return true;
}
// nach dem Schreiben: neue Elemente nah am Rand → dort Platz dazu
function boardGrow(force) {
  if (!note || !note.board || !note.pages[0]) return false;
  const page = note.pages[0];
  if (!page.w) page.w = BOARD_W;
  const W = pgW(page), H = pgH(page);
  if (force === 'down') return boardResize(0, 0, 0, BOARD_STEP);
  const from = page.strokes.length < boardSeen ? 0 : boardSeen;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let k = from; k < page.strokes.length; k++) {
    try { const b = itemBounds(page.strokes[k]); x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); } catch {}
  }
  boardSeen = page.strokes.length;
  if (x1 === -Infinity) return false;
  return boardResize(x0 < BOARD_MARGIN ? BOARD_STEP : 0, y0 < BOARD_MARGIN ? BOARD_STEP : 0, x1 > W - BOARD_MARGIN ? BOARD_STEP : 0, y1 > H - BOARD_MARGIN ? BOARD_STEP : 0);
}
// beim Scrollen: nah an einem Rand → dort Platz dazu (nur in Richtungen, in die man scrollen kann)
function boardEdgeCheck() {
  if (!note || !note.board || boardBusy || !pageEls[0] || (typeof active !== 'undefined' && active) || (typeof editor !== 'undefined' && editor) || zoomPrev) return;
  const b = pagesBox, canX = b.scrollWidth > b.clientWidth + 2 * BOARD_EDGE, canY = b.scrollHeight > b.clientHeight + 2 * BOARD_EDGE;
  const L = canX && b.scrollLeft < BOARD_EDGE, R = canX && b.scrollLeft + b.clientWidth > b.scrollWidth - BOARD_EDGE;
  const T = canY && b.scrollTop < BOARD_EDGE, B = canY && b.scrollTop + b.clientHeight > b.scrollHeight - BOARD_EDGE;
  if (L || R || T || B) { if (boardResize(L ? BOARD_STEP : 0, T ? BOARD_STEP : 0, R ? BOARD_STEP : 0, B ? BOARD_STEP : 0)) saveNote(); }
}
let boardRaf = 0;
pagesBox.addEventListener('scroll', () => { if (!note || !note.board || boardRaf) return; boardRaf = requestAnimationFrame(() => { boardRaf = 0; boardEdgeCheck(); }); }, { passive: true });
// Ansicht auf den Inhalt (oder die Mitte) setzen
function boardCenter() {
  if (!note || !note.board || !pageEls[0]) return;
  const page = note.pages[0], W = pgW(page), H = pgH(page);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of page.strokes) { try { const b = itemBounds(s); x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); } catch {} }
  const cx = x1 > -Infinity ? (x0 + x1) / 2 : W / 2, cy = x1 > -Infinity ? Math.max(y0 + pagesBox.clientHeight / 3, (y0 + y1) / 2) : H / 2;
  const r = pageEls[0].wrap.getBoundingClientRect(), box = pagesBox.getBoundingClientRect(), k = r.width / W;
  boardBusy = true;
  pagesBox.scrollLeft += r.left - box.left + cx * k - pagesBox.clientWidth / 2;
  pagesBox.scrollTop += r.top - box.top + (x1 > -Infinity ? y0 * k - 80 : cy * k - pagesBox.clientHeight / 2);
  requestAnimationFrame(() => { boardBusy = false; });
}
const _saveNote = saveNote;
saveNote = function () {
  _saveNote();
  if (note && note.board && !(typeof editor !== 'undefined' && editor) && !(typeof active !== 'undefined' && active)) {
    if (boardGrow(false)) _saveNote();
  }
};
// „Seite hinzufügen“ im Whiteboard = mehr Platz nach unten
for (const id of ['#add-page', '#po-add']) {
  const b = $(id);
  if (b) b.addEventListener('click', (e) => {
    if (!note || !note.board) return;
    e.stopImmediatePropagation();
    boardGrow('down');
    saveNote();
    toast('Mehr Platz nach unten');
  }, true);
}
function renderBoardUi() {
  const on = !!(note && note.board);
  document.body.classList.toggle('note-board', on);
  if (on && note.pages[0] && (!note.pages[0].w || pgW(note.pages[0]) < BOARD_W)) {
    // ältere Whiteboards: auf die große Fläche bringen (Inhalt in die Mitte)
    const page = note.pages[0], W = pgW(page), H = pgH(page);
    const dx = Math.round((BOARD_W - W) / 2), dy = Math.max(0, Math.round((BOARD_H0 - H) / 2));
    if (dx || dy) boardShift(page, dx, dy);
    page.w = Math.max(BOARD_W, W + 2 * dx);
    page.h = Math.max(BOARD_H0, H + 2 * dy);
    buildPages();
  }
  if (on) requestAnimationFrame(() => requestAnimationFrame(boardCenter));
  const ti = $('#note-title');
  if (ti && note && !note.kind) ti.placeholder = note.board ? 'Unbenanntes Whiteboard' : 'Unbenannte Notiz';
  const ap = $('#add-page');
  if (ap) {
    if (ap.dataset.label == null) ap.dataset.label = ap.innerHTML;
    ap.innerHTML = note && note.board ? '＋ Mehr Platz nach unten' : ap.dataset.label;
  }
  boardSeen = 0;
}
window.addEventListener('noteopen', renderBoardUi);
const _openNote = openNote;
openNote = async function (n) { const r = await _openNote(n); renderBoardUi(); return r; };
