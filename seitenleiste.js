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
  hwSu: 'all',                            // gewähltes Fach im Hausaufgaben-Tab
  hwPicked: false,                        // von Hand gewählt (sonst folgt es der offenen Notiz)
  folder: store.get('slFolder', 'all'),   // Ordner im Notiz-Tab
  thumbObs: null,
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
  if (!sl.hwPicked) sl.hwSu = slNoteSubject() || 'all';   // Fach der offenen Notiz vorwählen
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
  sl.hwPicked = false;
  if (sl.open) sl.hwSu = slNoteSubject() || 'all';
  if (sl.open) slRender();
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

// Hausaufgaben nach Fach: oben die Fächer als Chips (das Fach der offenen Notiz ist vorgewählt),
// bei „Alle“ nach Fach gruppiert. Abhaken, antippen zum Bearbeiten, oben neu eintragen.
const slLow = (x) => (x || '').toLowerCase().trim();
// Fach der offenen Notiz: aus dem Ordnernamen oder dem Titel (z. B. Ordner „Latein“, „Mathe“, „Bio Mitschrift“)
function slNoteSubject() {
  if (!note) return '';
  const f = note.folder && folders.find((x) => x.id === note.folder);
  const names = [f && f.name, note.title].map(slLow).filter(Boolean);
  const subs = hwSubjects();
  for (const nm of names) {
    const words = nm.split(/[\s\-_/.,:]+/).filter(Boolean);
    for (const sb of subs) {
      const a = slLow(sb.su), b = slLow(sb.long);
      if (nm === a || (a.length >= 2 && words.includes(a))) return sb.su;
      if (b && (nm === b || (nm.length >= 3 && (b.startsWith(nm) || nm.startsWith(b))) || words.some((w) => w.length >= 3 && b.startsWith(w)))) return sb.su;
    }
  }
  return '';
}
const slDue = (t) => new Date(t.hw.due + 'T00:00').toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' });
function slHwItem(t, meta) {
  const li = document.createElement('li');
  li.className = 'sl-hw' + (t.done ? ' done' : '');
  li.style.setProperty('--c', hwColor(t.hw.su));
  li.innerHTML = '<button type="button" class="check" aria-label="Erledigt"></button><button type="button" class="sl-hw-main"><span class="sl-hw-text"></span><small></small></button>';
  li.querySelector('.check').textContent = t.done ? '✓' : '';
  li.querySelector('.sl-hw-text').textContent = t.text;
  const late = t.hw.due < untisIso(new Date());
  li.querySelector('small').textContent = meta;
  if (late) li.querySelector('small').classList.add('late');
  // abgehakt bleibt sie bis zum nächsten Öffnen durchgestrichen stehen – nochmal tippen = rückgängig
  li.querySelector('.check').addEventListener('click', () => {
    t.done = !t.done;
    saveTodos();
    li.classList.toggle('done', t.done);
    li.querySelector('.check').textContent = t.done ? '✓' : '';
    if (typeof renderUntisHome === 'function') renderUntisHome();
  });
  li.querySelector('.sl-hw-main').addEventListener('click', () => hwOpenEdit(t));
  return li;
}
function slRenderHw() {
  const all = untisHw(), open = all.filter((t) => !t.done).sort((a, b) => a.hw.due.localeCompare(b.hw.due));
  const subs = hwSubjects();
  if (sl.hwSu !== 'all' && !subs.some((x) => x.su === sl.hwSu)) sl.hwSu = 'all';
  const su = sl.hwSu;
  const subLabel = (x) => (x.long ? `${x.su} · ${x.long}` : x.su);
  slBody.innerHTML = '<div class="sl-chips"></div><form class="sl-hw-add"><input name="text" maxlength="300" enterkeyhint="done" autocomplete="off">' +
    `<select name="su" aria-label="Fach"><option value="">Fach</option>${subs.map((x) => `<option value="${untisEsc(x.su)}">${untisEsc(x.su)}</option>`).join('')}<option value="__new">Anderes …</option></select>` +
    '<button class="btn primary small" type="submit" aria-label="Eintragen">+</button></form><div class="sl-hw-list"></div>' +
    '<button type="button" class="btn link sl-all-hw">Alle Hausaufgaben öffnen</button>';
  // Fach-Chips
  const chips = slBody.querySelector('.sl-chips');
  const chip = (id, label, n, color) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (su === id ? ' active' : '');
    b.innerHTML = (color ? `<i class="hw-dot" style="background:${color}"></i>` : '') + '<span></span>' + (n ? ` <small>${n}</small>` : '');
    b.querySelector('span').textContent = label;
    b.addEventListener('click', () => { sl.hwSu = id; sl.hwPicked = true; slRenderHw(); });
    chips.append(b);
  };
  chip('all', 'Alle', open.length);
  for (const x of subs) { const n = open.filter((t) => t.hw.su === x.su).length; if (n || su === x.su) chip(x.su, x.su, n, x.bg); }
  const list = slBody.querySelector('.sl-hw-list');
  const shown = open.filter((t) => su === 'all' || t.hw.su === su);
  if (!shown.length) {
    const done = all.filter((t) => su === 'all' || t.hw.su === su).length;
    list.innerHTML = `<p class="muted sl-empty">${done ? 'Alles erledigt 🎉' : su === 'all' ? 'Noch keine Hausaufgaben.' : 'Keine Hausaufgaben in diesem Fach.'}</p>`;
  }
  if (su === 'all') {
    // nach Fach gruppiert – das Fach mit der dringendsten Aufgabe zuerst
    const groups = new Map();
    for (const t of shown) { if (!groups.has(t.hw.su)) groups.set(t.hw.su, []); groups.get(t.hw.su).push(t); }
    for (const [key, items] of groups) {
      const x = subs.find((y) => y.su === key) || { su: key, long: items[0].hw.suLong || '' };
      const h = document.createElement('h4');
      h.className = 'sl-group sl-subj';
      h.innerHTML = '<i class="hw-dot"></i><span></span><small></small>';
      h.querySelector('i').style.background = hwColor(key);
      h.querySelector('span').textContent = subLabel(x);
      h.querySelector('small').textContent = items.length;
      const ul = document.createElement('ul');
      ul.className = 'sl-hw-items';
      items.forEach((t) => ul.append(slHwItem(t, 'fällig ' + slDue(t))));
      list.append(h, ul);
    }
  } else if (shown.length) {
    const ul = document.createElement('ul');
    ul.className = 'sl-hw-items';
    shown.forEach((t) => { const [k, lab] = hwGroup(t.hw.due); ul.append(slHwItem(t, k === '0' || k === '9' ? `${lab} · ${slDue(t)}` : lab)); });
    list.append(ul);
  }
  const form = slBody.querySelector('form'), sel = form.elements.su;
  form.elements.text.placeholder = su === 'all' ? 'Neue Hausaufgabe …' : `Neue Hausaufgabe in ${su} …`;
  sel.value = su !== 'all' ? su : store.get('slHwSu', '');
  sel.hidden = su !== 'all';
  sel.addEventListener('change', () => {
    if (sel.value !== '__new') return;
    const v = (prompt('Fach (Kürzel oder Name):') || '').trim().slice(0, 20);
    sel.value = '';
    if (!v) return;
    const o = document.createElement('option');
    o.value = o.textContent = v;
    sel.insertBefore(o, sel.lastElementChild);
    sel.value = v;
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = form.elements.text.value.trim(), s2 = sel.value;
    if (!text) return form.elements.text.focus();
    if (!s2 || s2 === '__new') return toast('Bitte ein Fach wählen');
    const due = hwAutoDue(s2);
    todos.push({ text, done: false, hw: { su: s2, suLong: (subs.find((x) => x.su === s2) || {}).long || '', assigned: untisIso(new Date()), due } });
    saveTodos();
    store.set('slHwSu', s2);
    if (typeof renderUntisHome === 'function') renderUntisHome();
    slRenderHw();
    toast(`Eingetragen – fällig ${untisDayLabel(due)}`);
  });
  slBody.querySelector('.sl-all-hw').addEventListener('click', () => { slClose(); hwFilter = su; store.set('hwFilter', su); showView('homework'); });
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
// Notizen wie in der Bibliothek: Ordner oben, darunter alle Notizen – gleiche Sortierung (libSort)
async function slRenderNote() {
  slFreePages();
  const gen = sl.gen;
  let all = [];
  try { all = await noteDb.all(); } catch {}
  if (gen !== sl.gen || !sl.open || sl.tab !== 'note') return;
  const cur = note && note.id;
  if (note && !isEmpty(note)) { all = all.filter((n) => n.id !== cur); all.push(note); }   // neuester Stand der offenen Notiz
  all = all.filter((n) => !isEmpty(n) || n.id === cur);
  const peek = sl.noteId && sl.noteId !== cur ? all.find((n) => n.id === sl.noteId && !n.kind) : null;
  if (peek) return slShowNote(peek, gen);
  const by = { updated: (x, y) => y.updated - x.updated, created: (x, y) => (y.created || 0) - (x.created || 0), name: (x, y) => noteName(x).localeCompare(noteName(y), 'de') };
  all.sort(by[libSort] || by.updated);
  if (sl.folder !== 'all' && !folders.some((f) => f.id === sl.folder)) sl.folder = 'all';
  slBody.innerHTML = '<div class="sl-tools"><input type="search" class="sl-search" placeholder="Notiz suchen" aria-label="Notiz suchen" autocomplete="off">' +
    '<select class="sl-sort" aria-label="Sortieren"><option value="updated">Zuletzt bearbeitet</option><option value="created">Erstellt</option><option value="name">Name</option></select></div><div class="sl-lib"></div>';
  const search = slBody.querySelector('.sl-search'), box = slBody.querySelector('.sl-lib');
  // Sortierung: dieselbe wie in der Bibliothek – hier ändern ändert sie auch dort
  const sortSel = slBody.querySelector('.sl-sort');
  sortSel.value = libSort;
  sortSel.addEventListener('change', () => {
    libSort = sortSel.value;
    store.set('notesSort', libSort);
    if (typeof libSortCache === 'function') libSortCache();
    if ($('#lib-sort')) $('#lib-sort').value = libSort;
    slRenderNote();
  });
  search.value = sl.q;
  if (sl.thumbObs) sl.thumbObs.disconnect();
  sl.thumbObs = 'IntersectionObserver' in window ? new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    sl.thumbObs.unobserve(e.target);
    const n = all.find((x) => x.id === e.target.dataset.id);
    if (n) libThumb(n, e.target);
  }), { root: slBody, rootMargin: '300px' }) : null;
  const noteRow = (n) => {
    const li = document.createElement('li');
    const isCur = n.id === cur, kind = libKind(n);
    li.innerHTML = '<button type="button" class="sl-note"><img alt=""><span><b></b><small></small></span></button>';
    const btn = li.querySelector('button'), img = li.querySelector('img');
    if (isCur) { btn.classList.add('current'); btn.disabled = true; }
    li.querySelector('b').textContent = (kind ? kind[0] + ' ' : '') + noteName(n);
    const f = sl.folder === 'all' && folderName(n.folder);
    li.querySelector('small').textContent = isCur ? 'Gerade offen' : libDate(n.updated) + ' · ' + libMeta(n) + (f ? ' · ' + f : '');
    img.dataset.id = n.id;
    if (sl.thumbObs) sl.thumbObs.observe(img); else libThumb(n, img);
    // Konstellation & Co. lassen sich nicht als Seiten zeigen – die werden direkt geöffnet (getauscht)
    btn.addEventListener('click', () => {
      if (n.kind) return slSwap(n);
      sl.noteId = n.id; store.set('slNote', n.id); slShowNote(n, sl.gen);
    });
    return li;
  };
  const fill = () => {
    box.innerHTML = '';
    const q = sl.q.trim().toLowerCase();
    const inFolder = sl.folder !== 'all';
    if (inFolder) {
      const h = document.createElement('div');
      h.className = 'sl-folder-head';
      h.innerHTML = '<button type="button" class="btn link sl-back">‹ Alle</button><b></b>';
      h.querySelector('b').textContent = folderName(sl.folder);
      h.querySelector('button').addEventListener('click', () => { sl.folder = 'all'; store.set('slFolder', 'all'); fill(); });
      box.append(h);
    }
    if (!inFolder && !q && folders.length) {
      const fl = document.createElement('ul');
      fl.className = 'sl-folders';
      for (const f of folders) {
        const cnt = all.filter((n) => n.folder === f.id).length;
        const li = document.createElement('li');
        li.innerHTML = `<button type="button" class="sl-folder"><span class="sl-folder-ico">${FOLDER_ICON}</span><b></b><small></small><span class="sl-chev">›</span></button>`;
        li.querySelector('b').textContent = f.name;
        li.querySelector('small').textContent = cnt;
        li.querySelector('button').addEventListener('click', () => { sl.folder = f.id; store.set('slFolder', f.id); slBody.scrollTop = 0; fill(); });
        fl.append(li);
      }
      const h = document.createElement('h4');
      h.className = 'sl-group';
      h.textContent = 'Ordner';
      box.append(h, fl);
    }
    const shown = all.filter((n) => (!inFolder || n.folder === sl.folder) && (!q || noteName(n).toLowerCase().includes(q)));
    const h = document.createElement('h4');
    h.className = 'sl-group';
    h.textContent = q ? `${shown.length} Treffer` : (inFolder ? (shown.length === 1 ? '1 Notiz' : `${shown.length} Notizen`) : 'Alle Notizen');
    const ul = document.createElement('ul');
    ul.className = 'sl-notes';
    if (!shown.length) ul.innerHTML = `<li class="muted sl-empty">${q ? 'Nichts gefunden' : inFolder ? 'Dieser Ordner ist leer' : 'Noch keine Notizen'}</li>`;
    shown.forEach((n) => ul.append(noteRow(n)));
    box.append(h, ul);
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
    img.style.aspectRatio = `${pgW(pg)} / ${pgH(pg)}`;
    box.append(img);
    if (sl.obs) sl.obs.observe(img); else slPageImg(img, n, pg, gen);
  });
  slBody.scrollTop = 0;
}

// Eine Seite als Bild zeichnen – mit eigenen Bild-Objekten, damit nichts im Speicher hängen bleibt
const slLoadImg = (bytes) => new Promise((res) => {
  if (!bytes) return res(null);
  const u = URL.createObjectURL(new Blob([bytes], { type: imgType(bytes) }));
  const im = new Image();
  im.onload = () => { URL.revokeObjectURL(u); res(im); };
  im.onerror = () => { URL.revokeObjectURL(u); res(null); };
  im.src = u;
});
async function slPageImg(img, n, page, gen) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.round(Math.min(1400, slMaxW() * dpr)), k = W / pgW(page), H = Math.round(pgH(page) * k);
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
  drawPaper(ctx, n.paper, pgH(page), page.tpl, pgW(page), paperSp(n.paper, n));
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
