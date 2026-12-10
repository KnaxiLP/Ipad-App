// ---------- Seitenleiste links: Hausaufgaben oder eine andere Notiz neben der offenen Notiz ----------
// Öffnen: mit dem Finger vom linken Bildschirmrand nach rechts wischen – oder „…“ → Seitenleiste.
// Schließen: nach links zurückwischen oder ✕. Am rechten Rand der Leiste lässt sich die Breite ziehen.
// Auf breiten Bildschirmen liegt sie NEBEN der Notiz (die Seiten rücken zur Seite), auf schmalen darüber.

const sl = {
  open: false,
  tab: store.get('slTab', 'hw'),          // 'hw' | 'note'
  noteId: store.get('slNote', ''),        // angezeigte Notiz (leer = Auswahlliste)
  w: store.get('slWidth', 340),
  q: '',
  urls: [],                               // Seitenbilder der angezeigten Notiz (zum Freigeben)
  obs: null,
  gen: 0                                  // verwirft veraltete Ladevorgänge
};
const SL_EDGE = 24;                       // so breit ist der Streifen am Rand, an dem das Wischen startet
const slDock = () => window.innerWidth >= 700;
const slMaxW = () => Math.max(260, Math.min(560, Math.round(window.innerWidth * (slDock() ? 0.5 : 0.88))));
const slWidth = () => Math.round(Math.min(slMaxW(), Math.max(260, sl.w)));

const SL_X = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const slEl = document.createElement('aside');
slEl.id = 'side-leaf';
slEl.className = 'side-leaf';
slEl.setAttribute('aria-label', 'Seitenleiste');
slEl.setAttribute('aria-hidden', 'true');
slEl.innerHTML = '<div class="sl-head"><div class="segmented sl-tabs" role="tablist">' +
  '<button type="button" data-sltab="hw" role="tab">Hausaufgaben</button><button type="button" data-sltab="note" role="tab">Notiz</button></div>' +
  `<button type="button" class="gn-btn sl-close" aria-label="Seitenleiste schließen" title="Schließen">${SL_X}</button></div>` +
  '<div class="sl-body"></div><div class="sl-grip" title="Breite ändern"><i></i></div>';
document.body.append(slEl);
const slBody = slEl.querySelector('.sl-body');

// ---------- Öffnen / Schließen ----------
// Seiten rücken zur Seite – dabei soll dieselbe Stelle der Notiz sichtbar bleiben
function slKeep(fn) {
  const ok = document.body.dataset.view === 'notes' && note && !note.kind && pageEls.length;
  const cy = ok ? pagesBox.clientHeight / 3 : 0;
  const a = ok ? zoomAnchor(pagesBox.clientWidth / 2, cy) : null;
  fn();
  if (a && pageEls[a.i]) {
    const box = pagesBox.getBoundingClientRect(), r = pageEls[a.i].wrap.getBoundingClientRect();
    pagesBox.scrollTop += r.top - box.top + a.fy * r.height - cy;
  }
  window.dispatchEvent(new Event('resize'));   // Schnell-Tinte, Lineal, Side Notes passen sich an
}
function slApplyDock() {
  const w = slWidth();
  slEl.style.width = w + 'px';
  document.documentElement.style.setProperty('--sl-w', w + 'px');
  const dock = sl.open && slDock();
  if (document.body.classList.contains('sl-docked') !== dock || dock) slKeep(() => document.body.classList.toggle('sl-docked', dock));
}
function slOpen() {
  if (document.body.dataset.view !== 'notes') return;
  if (typeof commitEditor === 'function') commitEditor();
  sl.open = true;
  slEl.style.transform = '';
  slEl.classList.add('open');
  slEl.setAttribute('aria-hidden', 'false');
  slApplyDock();
  slRender();
}
function slClose() {
  if (!sl.open && !slEl.classList.contains('open')) return;
  sl.open = false;
  slEl.style.transform = '';
  slEl.classList.remove('open');
  slEl.setAttribute('aria-hidden', 'true');
  if (document.activeElement && slEl.contains(document.activeElement)) document.activeElement.blur();
  slApplyDock();
  slFreePages();
}
const slToggle = () => (sl.open ? slClose() : slOpen());

slEl.querySelector('.sl-close').addEventListener('click', slClose);
slEl.querySelector('.sl-tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-sltab]');
  if (!b || b.dataset.sltab === sl.tab) return;
  sl.tab = b.dataset.sltab;
  store.set('slTab', sl.tab);
  slRender();
});
window.addEventListener('viewchange', (e) => { if (e.detail !== 'notes') slClose(); });
window.addEventListener('noteopen', () => {
  // die angezeigte Notiz wurde gerade im Editor geöffnet → zurück zur Auswahl
  if (note && sl.noteId === note.id) { sl.noteId = ''; store.set('slNote', ''); }
  if (sl.open && sl.tab === 'note') slRender();
});
window.addEventListener('resize', () => {
  if (!sl.open) return;
  const w = slWidth() + 'px';
  if (slEl.style.width !== w) slApplyDock();
  const dock = slDock();
  if (document.body.classList.contains('sl-docked') !== dock) slApplyDock();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && sl.open && !document.querySelector('dialog[open]') && slEl.contains(document.activeElement || null)) slClose();
});

// ---------- Inhalt ----------
function slRender() {
  slEl.querySelectorAll('[data-sltab]').forEach((b) => {
    b.classList.toggle('active', b.dataset.sltab === sl.tab);
    b.setAttribute('aria-selected', String(b.dataset.sltab === sl.tab));
  });
  if (!sl.open) return;
  if (sl.tab === 'hw') { slFreePages(); slRenderHw(); } else slRenderNote();
}

// Hausaufgaben: offene, nach Fälligkeit; abhaken, antippen zum Bearbeiten, unten neu eintragen
function slRenderHw() {
  const open = untisHw().filter((t) => !t.done).sort((a, b) => a.hw.due.localeCompare(b.hw.due));
  const subs = hwSubjects();
  const last = store.get('slHwSu', '');
  slBody.innerHTML = '<form class="sl-hw-add"><input name="text" placeholder="Neue Hausaufgabe …" maxlength="300" enterkeyhint="done" autocomplete="off">' +
    `<select name="su" aria-label="Fach"><option value="">Fach</option>${subs.map((s) => `<option value="${untisEsc(s.su)}"${s.su === last ? ' selected' : ''}>${untisEsc(s.su)}</option>`).join('')}<option value="__new">Anderes …</option></select>` +
    '<button class="btn primary small" type="submit" aria-label="Eintragen">+</button></form><div class="sl-hw-list"></div>' +
    '<button type="button" class="btn link sl-all-hw">Alle Hausaufgaben öffnen</button>';
  const list = slBody.querySelector('.sl-hw-list');
  if (!open.length) list.innerHTML = `<p class="muted sl-empty">${untisHw().length ? 'Alles erledigt 🎉' : 'Noch keine Hausaufgaben.'}</p>`;
  let lastKey = null, ul = null;
  for (const t of open) {
    const [k, label] = hwGroup(t.hw.due);
    if (k !== lastKey) {
      const h = document.createElement('h4');
      h.className = 'sl-group' + (k === '0' ? ' late' : '');
      h.textContent = label;
      ul = document.createElement('ul');
      ul.className = 'sl-hw-items';
      list.append(h, ul);
      lastKey = k;
    }
    const li = document.createElement('li');
    li.className = 'sl-hw';
    li.style.setProperty('--c', hwColor(t.hw.su));
    li.innerHTML = '<button type="button" class="check" aria-label="Erledigt"></button><button type="button" class="sl-hw-main"><span class="sl-hw-text"></span><small></small></button>';
    li.querySelector('.sl-hw-text').textContent = t.text;
    const due = new Date(t.hw.due + 'T00:00');
    li.querySelector('small').textContent = (t.hw.suLong ? `${t.hw.su} · ${t.hw.suLong}` : t.hw.su) +
      (k === '9' || k === '0' ? ` · ${due.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' })}` : '');
    // abgehakt bleibt sie bis zum nächsten Öffnen durchgestrichen stehen – nochmal tippen = rückgängig
    li.querySelector('.check').addEventListener('click', () => {
      t.done = !t.done;
      saveTodos();
      li.classList.toggle('done', t.done);
      li.querySelector('.check').textContent = t.done ? '✓' : '';
      if (typeof renderUntisHome === 'function') renderUntisHome();
    });
    li.querySelector('.sl-hw-main').addEventListener('click', () => hwOpenEdit(t));
    ul.append(li);
  }
  const form = slBody.querySelector('form'), sel = form.elements.su;
  sel.addEventListener('change', () => {
    if (sel.value !== '__new') return;
    const su = (prompt('Fach (Kürzel oder Name):') || '').trim().slice(0, 20);
    sel.value = '';
    if (!su) return;
    const o = document.createElement('option');
    o.value = o.textContent = su;
    sel.insertBefore(o, sel.lastElementChild);
    sel.value = su;
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = form.elements.text.value.trim(), su = sel.value;
    if (!text) return form.elements.text.focus();
    if (!su || su === '__new') return toast('Bitte ein Fach wählen');
    const due = hwAutoDue(su);
    todos.push({ text, done: false, hw: { su, suLong: (subs.find((s) => s.su === su) || {}).long || '', assigned: untisIso(new Date()), due } });
    saveTodos();
    store.set('slHwSu', su);
    if (typeof renderUntisHome === 'function') renderUntisHome();
    slRenderHw();
    toast(`Eingetragen – fällig ${untisDayLabel(due)}`);
  });
  slBody.querySelector('.sl-all-hw').addEventListener('click', () => { slClose(); showView('homework'); });
}
// nach dem Bearbeiten im Dialog die Liste auffrischen
$('#hw-edit').addEventListener('close', () => { if (sl.open && sl.tab === 'hw') slRenderHw(); });

// Notiz: erst auswählen, dann ihre Seiten zum Nachschauen (nur lesen)
function slFreePages() {
  sl.gen++;
  if (sl.obs) { sl.obs.disconnect(); sl.obs = null; }
  sl.urls.forEach((u) => URL.revokeObjectURL(u));
  sl.urls = [];
}
async function slRenderNote() {
  slFreePages();
  const gen = sl.gen;
  let all = [];
  try { all = await noteDb.all(); } catch {}
  if (gen !== sl.gen || !sl.open || sl.tab !== 'note') return;
  const cur = note && note.id;
  const peek = sl.noteId && sl.noteId !== cur ? all.find((n) => n.id === sl.noteId && !n.kind) : null;
  if (peek) return slShowNote(peek, gen);
  // Auswahl
  const cands = all.filter((n) => !n.kind && n.id !== cur && !isEmpty(n)).sort((a, b) => (b.updated || 0) - (a.updated || 0));
  slBody.innerHTML = '<input type="search" class="sl-search" placeholder="Notiz suchen" aria-label="Notiz suchen" autocomplete="off"><ul class="sl-notes"></ul>';
  const search = slBody.querySelector('.sl-search'), ul = slBody.querySelector('.sl-notes');
  search.value = sl.q;
  const fill = () => {
    const q = sl.q.trim().toLowerCase();
    const shown = cands.filter((n) => !q || noteName(n).toLowerCase().includes(q)).slice(0, 80);
    ul.innerHTML = shown.length ? '' : `<li class="muted sl-empty">${cands.length ? 'Nichts gefunden' : 'Keine anderen Notizen'}</li>`;
    for (const n of shown) {
      const li = document.createElement('li');
      li.innerHTML = '<button type="button" class="sl-note"><canvas width="72" height="98"></canvas><span><b></b><small></small></span></button>';
      li.querySelector('b').textContent = noteName(n);
      const f = n.folder && folders.find((x) => x.id === n.folder);
      li.querySelector('small').textContent = (f ? f.name + ' · ' : '') + new Date(n.updated || n.created || Date.now()).toLocaleDateString('de-DE', { day: 'numeric', month: 'short' });
      try { libDrawThumb(n, li.querySelector('canvas')); } catch {}
      li.querySelector('button').addEventListener('click', () => { sl.noteId = n.id; store.set('slNote', n.id); slShowNote(n, sl.gen); });
      ul.append(li);
    }
  };
  search.addEventListener('input', () => { sl.q = search.value; fill(); });
  fill();
}

function slShowNote(n, gen) {
  if (gen !== sl.gen) return;
  slBody.innerHTML = '<div class="sl-note-head"><button type="button" class="btn link sl-back">‹ Notizen</button><b class="sl-note-title"></b>' +
    '<button type="button" class="btn small sl-swap" title="Diese Notiz im Editor öffnen – die jetzige kommt in die Seitenleiste">Öffnen</button></div><div class="sl-pages"></div>';
  slBody.querySelector('.sl-note-title').textContent = noteName(n);
  slBody.querySelector('.sl-back').addEventListener('click', () => { sl.noteId = ''; store.set('slNote', ''); slRenderNote(); });
  slBody.querySelector('.sl-swap').addEventListener('click', () => slSwap(n));
  const box = slBody.querySelector('.sl-pages');
  sl.obs = 'IntersectionObserver' in window ? new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    sl.obs.unobserve(e.target);
    const pg = n.pages[Number(e.target.dataset.i)];
    if (pg) slPageImg(e.target, n, pg, gen);
  }), { root: slBody, rootMargin: '600px 0px' }) : null;
  n.pages.forEach((pg, i) => {
    const img = document.createElement('img');
    img.className = 'sl-page';
    img.alt = `Seite ${i + 1}`;
    img.dataset.i = i;
    img.style.aspectRatio = `${PAGE_W} / ${pgH(pg)}`;
    box.append(img);
    if (sl.obs) sl.obs.observe(img); else slPageImg(img, n, pg, gen);
  });
  slBody.scrollTop = 0;
}

// Eine Seite als Bild zeichnen – mit eigenen Bild-Objekten, damit nichts im Speicher hängen bleibt
const slLoadImg = (bytes) => new Promise((res) => {
  if (!bytes) return res(null);
  const u = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
  const im = new Image();
  im.onload = () => { URL.revokeObjectURL(u); res(im); };
  im.onerror = () => { URL.revokeObjectURL(u); res(null); };
  im.src = u;
});
async function slPageImg(img, n, page, gen) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.round(Math.min(1400, slMaxW() * dpr)), k = W / PAGE_W, H = Math.round(pgH(page) * k);
  let bg = null;
  if (page.bg) bg = await slLoadImg(page.bg.data || (page.bg.ref ? await noteDb.blob(page.bg.ref).catch(() => null) : null));
  const pics = new Map();
  for (const s of page.strokes) {
    if (s.tool !== 'image') continue;
    const d = s.crop && s.cdata ? s.cdata : s.data;
    if (d && !pics.has(s)) pics.set(s, await slLoadImg(d));
  }
  if (gen !== sl.gen) return;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.setTransform(k, 0, 0, k, 0, 0);
  drawPaper(ctx, n.paper, pgH(page));
  if (bg) ctx.drawImage(bg, page.bg.x, page.bg.y, page.bg.width, page.bg.height);
  for (const s of page.strokes) {
    if (s.tool !== 'image') { drawStroke(ctx, s); continue; }
    const im = pics.get(s);
    if (!im) continue;
    const c = s.crop;
    if (c && !s.cdata) ctx.drawImage(im, c.x * im.naturalWidth, c.y * im.naturalHeight, c.w * im.naturalWidth, c.h * im.naturalHeight, s.x, s.y, s.w, s.h);
    else ctx.drawImage(im, s.x, s.y, s.w, s.h);
  }
  cv.toBlob((b) => {
    cv.width = cv.height = 0;
    if (!b || gen !== sl.gen) return;
    const u = URL.createObjectURL(b);
    sl.urls.push(u);
    img.src = u;
  }, 'image/jpeg', 0.85);
}

// Tauschen: die angezeigte Notiz im Editor öffnen, die bisherige wandert in die Seitenleiste
async function slSwap(n) {
  const prev = note && !note.kind && !isEmpty(note) ? note.id : '';
  let fresh = null;
  try { fresh = (await noteDb.all()).find((x) => x.id === n.id); } catch {}
  if (!fresh) return toast('Notiz nicht gefunden');
  await openNote(fresh);
  sl.noteId = prev;
  store.set('slNote', prev);
  if (sl.open && sl.tab === 'note') slRenderNote();
}

// ---------- Gesten: vom Rand reinwischen, zurückwischen, Breite ziehen ----------
let slDrag = null;
const slInteractive = (t) => !!(t && t.closest && t.closest('button, a, input, select, textarea, label, [contenteditable], .tool, dialog'));
function slEdgeStart(x, target) {
  return !sl.open && document.body.dataset.view === 'notes' && x <= SL_EDGE &&
    !document.querySelector('dialog[open]') && !slInteractive(target) && !slEl.contains(target);
}
document.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'touch' || slDrag) return;
  if (slEdgeStart(e.clientX, e.target)) {
    e.stopPropagation();                  // kein Strich, kein Antippen auf der Seite darunter
    slDrag = { id: e.pointerId, mode: 'open', x0: e.clientX, y0: e.clientY, on: false, last: [[e.timeStamp, e.clientX]] };
  } else if (sl.open && slEl.contains(e.target) && !e.target.closest('.sl-grip, input, select, textarea')) {
    slDrag = { id: e.pointerId, mode: 'close', x0: e.clientX, y0: e.clientY, on: false, last: [[e.timeStamp, e.clientX]] };
  }
}, true);
// am Rand: das iPad soll die Seite nicht verschieben, während wir wischen
document.addEventListener('touchstart', (e) => {
  const t = e.touches[0];
  if (e.touches.length === 1 && t && t.touchType !== 'stylus' && slEdgeStart(t.clientX, e.target) && e.cancelable) e.preventDefault();
}, { capture: true, passive: false });
document.addEventListener('touchmove', (e) => {
  if (slDrag && slDrag.on && e.cancelable) e.preventDefault();
}, { capture: true, passive: false });

window.addEventListener('pointermove', (e) => {
  if (!slDrag || e.pointerId !== slDrag.id) return;
  const dx = e.clientX - slDrag.x0, dy = e.clientY - slDrag.y0;
  if (slDrag.mode === 'open') e.stopPropagation();
  if (!slDrag.on) {
    if (slDrag.mode === 'open') {
      if (dx > 10 && dx > Math.abs(dy)) {
        slDrag.on = true;
        slEl.style.width = slWidth() + 'px';
        slEl.classList.add('dragging');
        if (typeof commitEditor === 'function') commitEditor();
      } else if (Math.abs(dy) > 16 || dx < -10) { slDrag = null; return; }
    } else if (dx < -10 && -dx > Math.abs(dy) * 1.2) {
      slDrag.on = true;
      slEl.classList.add('dragging');
    } else if (Math.abs(dy) > 12 || dx > 12) { slDrag = null; return; }
    if (!slDrag.on) return;
  }
  const W = slWidth();
  const pos = slDrag.mode === 'open' ? Math.min(0, dx - W) : Math.min(0, dx);
  slEl.style.transform = `translateX(${pos}px)`;
  slDrag.pos = pos;
  slDrag.last.push([e.timeStamp, e.clientX]);
  if (slDrag.last.length > 6) slDrag.last.shift();
}, true);

function slDragEnd(e) {
  if (!slDrag || e.pointerId !== slDrag.id) return;
  const d = slDrag;
  slDrag = null;
  if (d.mode === 'open') e.stopPropagation();
  if (!d.on) return;
  slNoClickUntil = performance.now() + 400;
  slEl.classList.remove('dragging');
  const W = slWidth(), [t0, x0] = d.last[0], [t1, x1] = d.last[d.last.length - 1];
  const v = t1 > t0 ? (x1 - x0) / (t1 - t0) : 0;           // px/ms, positiv = nach rechts
  const shown = (W + (d.pos || 0)) / W;                    // wie weit die Leiste drin ist (0…1)
  const wantOpen = e.type === 'pointercancel' ? d.mode === 'close' : (v > 0.35 || (v > -0.35 && shown > 0.4));
  if (wantOpen) slOpen(); else { slEl.style.transform = ''; if (d.mode === 'close') slClose(); else slEl.classList.remove('open'); }
}
// nach dem Wischen keinen Knopf auslösen, auf dem der Finger zufällig losgelassen wurde
let slNoClickUntil = 0;
document.addEventListener('click', (e) => {
  if (performance.now() < slNoClickUntil) { e.preventDefault(); e.stopPropagation(); slNoClickUntil = 0; }
}, true);
window.addEventListener('pointerup', slDragEnd, true);
window.addEventListener('pointercancel', slDragEnd, true);

// Breite: am Griff rechts ziehen (Finger, Stift oder Maus)
const slGrip = slEl.querySelector('.sl-grip');
slGrip.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  slGrip.setPointerCapture(e.pointerId);
  const x0 = e.clientX, w0 = slWidth();
  slEl.classList.add('resizing');
  const move = (ev) => {
    sl.w = Math.min(slMaxW(), Math.max(260, w0 + ev.clientX - x0));
    slEl.style.width = sl.w + 'px';
  };
  const up = () => {
    slGrip.removeEventListener('pointermove', move);
    slGrip.removeEventListener('pointerup', up);
    slGrip.removeEventListener('pointercancel', up);
    slEl.classList.remove('resizing');
    sl.w = slWidth();
    store.set('slWidth', sl.w);
    slApplyDock();
  };
  slGrip.addEventListener('pointermove', move);
  slGrip.addEventListener('pointerup', up);
  slGrip.addEventListener('pointercancel', up);
});

// „…“-Menü
const slMenuBtn = document.getElementById('note-sideleaf');
if (slMenuBtn) slMenuBtn.addEventListener('click', () => { $('#more-dialog').close(); slToggle(); });
