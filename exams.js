// ---------- Schulaufgaben-Planer ----------
// Prüfungen mit Fach, Art, Datum und Stoff – privat oder mit der Klasse geteilt (orbit.js).

const EXAM_KINDS = [['Schulaufgabe', 'SA'], ['Kurzarbeit', 'KA'], ['Stegreifaufgabe', 'Ex'], ['Test', 'Test'], ['Referat', 'Ref'], ['Abgabe', 'Abg'], ['KASL', 'KASL'], ['Sonstiges', '!']];
let exams = store.get('exams', []);
let examEdit = null;
let examShowPast = false;
let examView = store.get('examView', 'list');   // 'list' | 'cal'
let examMonth = untisIso(new Date()).slice(0, 7); // angezeigter Monat im Kalender (JJJJ-MM)
let examSel = untisIso(new Date());               // gewählter Tag im Kalender

function saveExams() {
  store.set('exams', exams);
}
const examShort = (kind) => (EXAM_KINDS.find(([k]) => k === kind) || [, '!'])[1];
const examDays = (iso) => Math.round((new Date(iso + 'T00:00') - new Date(new Date().toDateString())) / 864e5);
const examCountdown = (iso, x) => { const n = examDays(iso); return n === 0 ? (x && examPast(x) ? 'vorbei' : 'heute') : n === 1 ? 'morgen' : n === -1 ? 'gestern' : n < 0 ? `vor ${-n} Tagen` : `in ${n} Tagen`; };
// Wann ist die Prüfung vorbei? Am Ende ihrer Stunde laut Stundenplan (bei Doppelstunden die letzte).
// Ohne Stunde dieses Fachs an dem Tag: nach der letzten Stunde des Tages, ohne Stundenplan: am Tagesende.
const examEndHm = (x) => {
  const lessons = typeof untisAllLessons === 'function' ? untisAllLessons().filter((l) => l.date === x.date && l.code !== 'cancelled') : [];
  const su = String(x.su || '').toLowerCase();
  const mine = lessons.filter((l) => String(l.su || '').toLowerCase() === su || (l.suLong && String(l.suLong).toLowerCase() === su));
  const pick = mine.length ? mine : lessons;
  return pick.length ? pick.map((l) => l.end).sort().pop() : '24:00';
};
const examNowHm = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
function examPast(x) {
  const today = untisIso(new Date());
  return x.date < today || (x.date === today && examNowHm() >= examEndHm(x));
}
// Prüfung an diesem Tag in diesem Fach (für den Stundenplan)
const examOn = (su, iso) => exams.find((x) => x.su === su && x.date === iso);

function examSubjectOptions(sel) {
  const subs = hwSubjects();
  return '<option value="">Fach …</option>' + subs.map((s) => `<option value="${untisEsc(s.su)}"${s.su === sel ? ' selected' : ''}>${untisEsc(s.long ? `${s.su} – ${s.long}` : s.su)}</option>`).join('') +
    (sel && !subs.some((s) => s.su === sel) ? `<option value="${untisEsc(sel)}" selected>${untisEsc(sel)}</option>` : '') + '<option value="__new">Anderes Fach …</option>';
}
const examKindOptions = (sel) => EXAM_KINDS.map(([k]) => `<option${k === sel ? ' selected' : ''}>${k}</option>`).join('');
function examPickOther(sel) {
  if (sel.value !== '__new') return;
  const su = (prompt('Fach (Kürzel oder Name):') || '').trim().slice(0, 20);
  sel.value = '';
  if (!su) return;
  const o = document.createElement('option');
  o.value = o.textContent = su;
  sel.insertBefore(o, sel.lastElementChild);
  sel.value = su;
}

function renderExams() {
  const box = $('#ex-list');
  if (!box) return;
  // Formular (Fächer und Klassen können sich ändern)
  const f = $('#ex-form');
  const keep = { su: $('#ex-su') && $('#ex-su').value, kind: $('#ex-kind') && $('#ex-kind').value };
  $('#ex-su').innerHTML = examSubjectOptions(keep.su);
  $('#ex-kind').innerHTML = examKindOptions(keep.kind || 'Schulaufgabe');
  const shareWas = $('#ex-share') && $('#ex-share').value;
  $('#ex-share-box').innerHTML = orbitShareSelect('ex-share');
  if (shareWas != null && $('#ex-share') && [...$('#ex-share').options].some((o) => o.value === shareWas)) $('#ex-share').value = shareWas;
  f.classList.toggle('has-share', !!$('#ex-share'));
  document.querySelectorAll('[data-exview]').forEach((b) => {
    b.classList.toggle('active', b.dataset.exview === examView);
    b.setAttribute('aria-selected', String(b.dataset.exview === examView));
  });
  // im Kalender erscheint das Formular erst über „＋ Prüfung am … eintragen“
  f.hidden = examView === 'cal' && !examFormOpen;
  if (examView === 'cal') return renderExamCal(box);
  const today = untisIso(new Date());
  const up = exams.filter((x) => !examPast(x)).sort((a, b) => a.date.localeCompare(b.date));
  const past = exams.filter((x) => examPast(x)).sort((a, b) => b.date.localeCompare(a.date));
  box.innerHTML = '';
  if (!up.length) box.innerHTML = '<div class="card hw-empty muted">Keine anstehenden Prüfungen. Trag oben eine ein.</div>';
  let month = '';
  let ul = null;
  for (const x of up) {
    const m = new Date(x.date + 'T00:00').toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
    if (m !== month) {
      month = m;
      const h = document.createElement('h3');
      h.className = 'set-title';
      h.textContent = m;
      ul = document.createElement('ul');
      ul.className = 'list-group hw-items';
      box.append(h, ul);
    }
    ul.append(examItem(x));
  }
  if (past.length) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn link hw-done-toggle';
    b.textContent = `${examShowPast ? '▾' : '▸'} Vergangen (${past.length})`;
    b.addEventListener('click', () => { examShowPast = !examShowPast; renderExams(); });
    box.append(b);
    if (examShowPast) {
      const pl = document.createElement('ul');
      pl.className = 'list-group hw-items past';
      past.forEach((x) => pl.append(examItem(x)));
      box.append(pl);
    }
  }
}

function examItem(x) {
  const li = document.createElement('li');
  const n = examDays(x.date);
  li.className = 'hw-item ex-item' + (n >= 0 && n <= 3 ? ' soon' : '');
  li.style.setProperty('--c', hwColor(x.su));
  const d = new Date(x.date + 'T00:00');
  li.innerHTML = `<div class="ex-date"><b>${d.getDate()}</b><span>${d.toLocaleDateString('de-DE', { weekday: 'short' })}</span></div>` +
    '<div class="hw-main"><div class="hw-text"><b class="ex-su"></b> <span class="ex-kind"></span></div><div class="ex-topics"></div><div class="hw-meta"></div></div>' +
    `<div class="ex-count">${examCountdown(x.date, x)}</div>`;
  li.querySelector('.ex-su').textContent = x.suLong || x.su;
  li.querySelector('.ex-kind').textContent = !x.title ? x.kind : x.title.toLowerCase().includes(x.kind.toLowerCase()) ? x.title : `${x.kind} · ${x.title}`;
  li.querySelector('.ex-topics').textContent = x.topics || '';
  li.querySelector('.hw-meta').textContent = orbitByline(x);
  li.addEventListener('click', () => examOpenEdit(x));
  return li;
}

// ---- Kalender ----
// Monatsansicht (Mo–So): Prüfungen als farbige Kürzel im Tag. Tag antippen → darunter die Details,
// und von dort direkt eine Prüfung an diesem Tag eintragen. Wischen oder ‹ › wechselt den Monat.
const examMonthAdd = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return untisIso(d).slice(0, 7); };
function renderExamCal(box) {
  const [y, m] = examMonth.split('-').map(Number);
  const first = new Date(y, m - 1, 1), lead = (first.getDay() + 6) % 7, len = new Date(y, m, 0).getDate();
  const start = untisAddDays(first, -lead), cells = Math.ceil((lead + len) / 7) * 7;
  const today = untisIso(new Date());
  const byDate = new Map();
  for (const x of exams) { if (!byDate.has(x.date)) byDate.set(x.date, []); byDate.get(x.date).push(x); }
  byDate.forEach((l) => l.sort((a, b) => (a.su || '').localeCompare(b.su || '')));
  const inMonth = exams.filter((x) => x.date.startsWith(examMonth)).length;
  const title = first.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  let grid = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((w, i) => `<div class="ex-wd${i > 4 ? ' we' : ''}">${w}</div>`).join('');
  for (let i = 0; i < cells; i++) {
    const d = untisAddDays(start, i), iso = untisIso(d), list = byDate.get(iso) || [];
    const cls = ['ex-day'];
    if (d.getMonth() !== m - 1) cls.push('other');
    if (iso === today) cls.push('today');
    if (iso === examSel) cls.push('sel');
    if (iso < today) cls.push('past');
    if (i % 7 > 4) cls.push('we');
    if (list.length) cls.push('has');
    const chips = list.slice(0, 3).map((x) => `<i style="--c:${hwColor(x.su)}" title="${untisEsc(x.kind + ' ' + (x.suLong || x.su))}"><b>${untisEsc(examShort(x.kind))}</b> ${untisEsc(x.su)}</i>`).join('') +
      (list.length > 3 ? `<i class="more">+${list.length - 3}</i>` : '');
    const label = d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' }) + (list.length ? `, ${list.length === 1 ? '1 Prüfung' : list.length + ' Prüfungen'}` : '');
    grid += `<button type="button" class="${cls.join(' ')}" data-d="${iso}" aria-label="${untisEsc(label)}"><span class="ex-dnum">${d.getDate()}</span><span class="ex-chips">${chips}</span>` +
      (list.length ? `<span class="ex-dots">${list.slice(0, 4).map((x) => `<i style="--c:${hwColor(x.su)}"></i>`).join('')}</span>` : '') + '</button>';
  }
  box.innerHTML = '<div class="card ex-cal"><div class="ex-cal-head">' +
    '<button type="button" class="gn-btn" data-exm="-1" aria-label="Vorheriger Monat"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>' +
    `<div class="ex-cal-title"><b>${untisEsc(title)}</b><small>${inMonth ? (inMonth === 1 ? '1 Prüfung' : inMonth + ' Prüfungen') : 'keine Prüfungen'}</small></div>` +
    '<button type="button" class="gn-btn" data-exm="1" aria-label="Nächster Monat"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>' +
    `<button type="button" class="btn small ex-today"${examMonth === today.slice(0, 7) && examSel === today ? ' disabled' : ''}>Heute</button></div>` +
    `<div class="ex-grid">${grid}</div></div><div class="ex-cal-detail"></div>`;
  const cal = box.querySelector('.ex-cal');
  cal.querySelectorAll('[data-exm]').forEach((b) => b.addEventListener('click', () => { examMonth = examMonthAdd(examMonth, Number(b.dataset.exm)); renderExams(); }));
  cal.querySelector('.ex-today').addEventListener('click', () => { examMonth = today.slice(0, 7); examSel = today; renderExams(); });
  cal.querySelector('.ex-grid').addEventListener('click', (e) => {
    const c = e.target.closest('.ex-day');
    if (!c || examSwiped) return;
    examSel = c.dataset.d;
    if (!examSel.startsWith(examMonth)) examMonth = examSel.slice(0, 7);
    renderExams();
  });
  // Wischen: Monat wechseln
  const g = cal.querySelector('.ex-grid');
  let sw = null;
  g.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') sw = { x: e.clientX, y: e.clientY, id: e.pointerId }; });
  g.addEventListener('pointerup', (e) => {
    if (!sw || e.pointerId !== sw.id) return;
    const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
    sw = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      examSwiped = true;
      setTimeout(() => { examSwiped = false; }, 350);
      examMonth = examMonthAdd(examMonth, dx < 0 ? 1 : -1);
      renderExams();
    }
  });
  g.addEventListener('pointercancel', () => { sw = null; });
  // Details zum gewählten Tag
  const det = box.querySelector('.ex-cal-detail');
  const sd = new Date(examSel + 'T00:00'), list = byDate.get(examSel) || [];
  const head = document.createElement('h3');
  head.className = 'set-title';
  head.textContent = sd.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' }) + (examSel === today ? ' · heute' : '');
  det.append(head);
  if (list.length) {
    const ul = document.createElement('ul');
    ul.className = 'list-group hw-items' + (examSel < today ? ' past' : '');
    list.forEach((x) => ul.append(examItem(x)));
    det.append(ul);
  } else {
    const p = document.createElement('p');
    p.className = 'muted ex-cal-none';
    p.textContent = 'An diesem Tag ist nichts eingetragen.';
    det.append(p);
  }
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'btn link ex-cal-add';
  add.textContent = `＋ Prüfung am ${sd.toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' })} eintragen`;
  add.addEventListener('click', () => {
    $('#ex-date').value = examSel;
    examFormOpen = true;
    $('#ex-form').hidden = false;
    $('#ex-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => $('#ex-su').focus(), 300);
  });
  det.append(add);
}
let examSwiped = false;
let examFormOpen = false;
document.querySelectorAll('[data-exview]').forEach((b) => b.addEventListener('click', () => {
  examView = b.dataset.exview;
  store.set('examView', examView);
  if (examView === 'cal' && $('#ex-date').value) { examSel = $('#ex-date').value; examMonth = examSel.slice(0, 7); }
  renderExams();
}));

// ---- Bearbeiten ----
function examOpenEdit(x) {
  examEdit = x;
  const mine = orbitCanEdit(x);
  $('#exe-su').innerHTML = examSubjectOptions(x.su);
  $('#exe-kind').innerHTML = examKindOptions(x.kind);
  $('#exe-date').value = x.date;
  $('#exe-title').value = x.title || '';
  $('#exe-topics').value = x.topics || '';
  $('#ex-edit').querySelectorAll('input, select, textarea').forEach((el) => { el.disabled = !mine; });
  $('#exe-save').hidden = !mine;
  $('#exe-del').textContent = mine ? 'Löschen' : 'Ausblenden';
  $('#exe-note').textContent = x.shared ? orbitByline(x) + (mine ? '' : ' – ändern kann nur, wer es eingetragen hat') : '';
  $('#ex-edit').showModal();
}
$('#exe-su').addEventListener('change', (e) => examPickOther(e.target));
$('#exe-save').addEventListener('click', () => {
  const x = examEdit;
  const su = $('#exe-su').value;
  if (!x || !su || !$('#exe-date').value) return toast('Fach und Datum ausfüllen');
  Object.assign(x, { su, suLong: (hwSubjects().find((s) => s.su === su) || {}).long || x.suLong || '', kind: $('#exe-kind').value, date: $('#exe-date').value, title: $('#exe-title').value.trim(), topics: $('#exe-topics').value.trim() });
  orbitUpdate('exams', x);
  saveExams();
  $('#ex-edit').close();
  examsChanged();
});
$('#exe-del').addEventListener('click', () => {
  const x = examEdit;
  if (!x) return;
  if (x.shared && orbitCanEdit(x) && !confirm('Für die ganze Klasse löschen?')) return;
  orbitRemove('exams', x);
  listRemove(exams, x);
  saveExams();
  $('#ex-edit').close();
  examsChanged();
});

// ---- Neu ----
$('#ex-su').addEventListener('change', (e) => examPickOther(e.target));
$('#ex-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const su = $('#ex-su').value, date = $('#ex-date').value;
  if (!su || !date) return toast('Fach und Datum wählen');
  const x = { id: 'x' + Date.now().toString(36), su, suLong: (hwSubjects().find((s) => s.su === su) || {}).long || '', kind: $('#ex-kind').value, title: $('#ex-title').value.trim(), date, topics: $('#ex-topics').value.trim() };
  exams.push(x);
  orbitAdd('exams', orbitShareValue('ex-share'), x);
  saveExams();
  $('#ex-title').value = '';
  $('#ex-topics').value = '';
  examSel = date;
  examMonth = date.slice(0, 7);
  examFormOpen = false;
  examsChanged();
  toast(`${x.kind} ${x.su} eingetragen – ${examCountdown(date)}`);
});

function examsChanged() {
  renderExams();
  renderUntis();
  renderExamsHome();
}

// Startseite: nächste Prüfung
function renderExamsHome() {
  const el = $('#stat-exam');
  if (!el) return;
  const next = exams.filter((x) => !examPast(x)).sort((a, b) => a.date.localeCompare(b.date))[0];
  el.closest('.card').hidden = !next;
  if (!next) return;
  el.textContent = next.su;
  $('#stat-exam-sub').textContent = `${next.kind} ${examCountdown(next.date, next)}`;
}

window.addEventListener('viewchange', (e) => {
  if (e.detail === 'exams') renderExams();
  if (e.detail === 'home') renderExamsHome();
});
renderExamsHome();
setTimeout(() => { if (document.body.dataset.view === 'exams') renderExams(); }, 0);
