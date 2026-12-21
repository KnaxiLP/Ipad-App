// ================= Noten (bayerisches Gymnasium) =================
// Noten 1–6 mit Tendenz: "2+" = 1,75 · "2" = 2,0 · "2-" = 2,25
// Berechnung nach § 28 GSO (Jahrgangsstufen 5–11):
//   Fach mit Schulaufgaben: Ø Schulaufgaben (große Leistungsnachweise) und Ø kleine Leistungsnachweise,
//   bei 2 Schulaufgaben grundsätzlich 1 : 1, bei mehr als 2 grundsätzlich 2 : 1 (im Fach einstellbar).
//   Fach ohne Schulaufgaben: nur die kleinen Leistungsnachweise.
// Teilschnitte werden NICHT gerundet. „Zeugnis ≈“ rundet erst am Ende (x,50 zum Besseren) – nur eine
// Schätzung, festlegen tut die Note die Lehrkraft bzw. Klassenkonferenz.

const DEFAULT_SUBJECTS = ['Deutsch', 'Mathe', 'Englisch', 'Biologie', 'Geschichte', 'Erdkunde', 'Physik', 'Sport', 'Kunst', 'Musik'];
const GRADE_OPTIONS = [];
for (let n = 1; n <= 6; n++) {
  if (n > 1) GRADE_OPTIONS.push({ label: n + '+', value: n - 0.25 });
  GRADE_OPTIONS.push({ label: String(n), value: n });
  if (n < 6) GRADE_OPTIONS.push({ label: n + '-', value: n + 0.25 });
}
GRADE_OPTIONS.unshift({ label: '1+', value: 0.75 });   // 1+ gibt's an vielen Schulen auch

// Arten von Leistungsnachweisen: [id, Name, Kürzel]; nur die Schulaufgabe ist ein großer
const GRADE_KINDS = [['sa', 'Schulaufgabe', 'SA'], ['ka', 'Kurzarbeit', 'KA'], ['ex', 'Stegreifaufgabe', 'Ex'], ['test', 'Test', 'Test'],
  ['abfrage', 'Abfrage', 'Abfr.'], ['referat', 'Referat', 'Ref.'], ['muendlich', 'Mündlich', 'mdl.'], ['sonst', 'Sonstiges', '']];
const kindOf = (id) => GRADE_KINDS.find((k) => k[0] === id) || GRADE_KINDS[GRADE_KINDS.length - 1];
const isBig = (g) => g.kind === 'sa';
// Art aus dem Schulaufgaben-Planer
const EXAM_TO_KIND = { Schulaufgabe: 'sa', Kurzarbeit: 'ka', Stegreifaufgabe: 'ex', Test: 'test', Referat: 'referat', Abgabe: 'sonst', KASL: 'sonst', Sonstiges: 'sonst' };

let subjects = store.get('subjects', []);
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// Alte Daten (schriftlich/mündlich + Prozent-Gewichtung) einmalig übernehmen
function migrateSubjects() {
  let changed = false;
  for (const sub of subjects) {
    if (!sub.id) { sub.id = newId(); changed = true; }
    if (sub.saCount == null) {
      sub.saCount = 2;
      const w = Number(sub.weight);
      sub.ratio = w >= 72 ? '3:1' : w >= 60 ? '2:1' : w > 40 && w < 50 ? '1:1' : 'auto';   // 50 war nur der alte Standard
      changed = true;
    }
    for (const g of sub.grades || []) {
      if (!g.kind) { g.kind = g.type === 's' ? 'sa' : 'muendlich'; changed = true; }
      g.type = isBig(g) ? 's' : 'm';
    }
  }
  if (changed) store.set('subjects', subjects);
}
migrateSubjects();

function saveSubjects() {
  store.set('subjects', subjects);
  renderGrades();
  updateStats();
}

const mean = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
const wmean = (list) => {
  const w = list.reduce((a, g) => a + (g.w || 1), 0);
  return w ? list.reduce((a, g) => a + g.value * (g.w || 1), 0) / w : null;
};
const bigAvg = (sub) => mean(sub.grades.filter(isBig).map((g) => g.value));
const smallAvg = (sub) => wmean(sub.grades.filter((g) => !isBig(g)));
// Verhältnis große : kleine
function ratioOf(sub) {
  if (sub.ratio && sub.ratio !== 'auto') return sub.ratio.split(':').map(Number);
  return (sub.saCount || 0) > 2 ? [2, 1] : [1, 1];
}
function subjectAverage(sub) {
  const k = smallAvg(sub);
  if (!sub.saCount) return k;                 // ohne Schulaufgaben: nur die kleinen
  const b = bigAvg(sub);
  if (b == null) return k;
  if (k == null) return b;
  const [x, y] = ratioOf(sub);
  return (b * x + k * y) / (x + y);
}
// Zeugnisnote schätzen: erst ganz am Ende runden, x,50 zum Besseren
function zeugnisNote(v) {
  if (v == null) return null;
  const n = Math.floor(v + 1e-9);
  return Math.min(6, Math.max(1, v - n <= 0.5 + 1e-9 ? n : n + 1));
}

window.gradeAverage = function () {
  return mean(subjects.map(subjectAverage).filter((a) => a != null));
};

function gradeColor(v) {
  if (v <= 1.5) return 'g1';
  if (v <= 2.5) return 'g2';
  if (v <= 3.5) return 'g3';
  if (v <= 4.5) return 'g4';
  return 'g5';
}
function comment(avg) {
  if (avg <= 1.5) return 'Sehr gut';
  if (avg <= 2.5) return 'Gut';
  if (avg <= 3.5) return 'Befriedigend';
  if (avg <= 4.5) return 'Ausreichend';
  if (avg <= 5.5) return 'Mangelhaft';
  return 'Ungenügend';
}

// ---------- Anzeige ----------
function gradeChip(sub, g) {
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'grade-chip ' + gradeColor(g.value);
  const short = isBig(g) ? '' : kindOf(g.kind)[2];
  chip.innerHTML = (short ? `<small>${short}</small>` : '') + `<span></span>` + ((g.w || 1) !== 1 ? `<sup>${g.w === 2 ? '×2' : '½'}</sup>` : '');
  chip.querySelector('span').textContent = g.label;
  chip.title = [kindOf(g.kind)[1], g.note, g.date ? new Date(g.date).toLocaleDateString('de-DE') : ''].filter(Boolean).join(' · ') + ' – antippen zum Bearbeiten';
  chip.addEventListener('click', () => openGradeDialog(sub, g));
  return chip;
}

function gradeRow(sub, big) {
  const list = sub.grades.filter((g) => isBig(g) === big).sort((a, b) => (a.date || 0) - (b.date || 0));
  const row = document.createElement('div');
  row.className = 'grade-row';
  const label = document.createElement('div');
  label.className = 'grade-row-label muted';
  const avg = big ? bigAvg(sub) : smallAvg(sub);
  label.textContent = (big ? 'Schulaufgaben' : 'Kleine Leistungsnachweise') + (avg != null ? ` · Ø ${formatGrade(avg)}` : '');
  const chips = document.createElement('div');
  chips.className = 'grade-chips';
  list.forEach((g) => chips.append(gradeChip(sub, g)));
  if (!list.length) {
    const none = document.createElement('span');
    none.className = 'muted small-text';
    none.textContent = 'noch keine';
    chips.append(none);
  }
  row.append(label, chips);
  return row;
}

function subjectRule(sub) {
  if (!sub.saCount) return 'ohne Schulaufgaben – nur kleine Leistungsnachweise';
  const [x, y] = ratioOf(sub);
  return `${sub.saCount} ${sub.saCount === 1 ? 'Schulaufgabe' : 'Schulaufgaben'} · groß : klein = ${x} : ${y}${!sub.ratio || sub.ratio === 'auto' ? ' (automatisch)' : ''}`;
}

// Reihenfolge der Fächer: eigene (ziehen), beste/schlechteste zuerst (nach Schnitt), Name
let gradeSort = store.get('gradeSort', 'own');
const GRADE_SORTS = [['own', 'Eigene'], ['best', 'Beste'], ['worst', 'Schlechteste'], ['name', 'A–Z']];
function gradeSorted() {
  if (gradeSort === 'own') return subjects;
  const avg = new Map(subjects.map((s) => [s.id, subjectAverage(s)]));
  const byName = (a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' });
  return [...subjects].sort((a, b) => {
    if (gradeSort === 'name') return byName(a, b);
    const x = avg.get(a.id), y = avg.get(b.id);
    if (x == null || y == null) return x == null && y == null ? byName(a, b) : x == null ? 1 : -1;   // ohne Noten ans Ende
    return (gradeSort === 'best' ? x - y : y - x) || byName(a, b);
  });
}
function renderGradeSort() {
  let bar = $('#grade-sort');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'grade-sort';
    bar.className = 'segmented grade-sort';
    bar.setAttribute('role', 'tablist');
    bar.setAttribute('aria-label', 'Fächer sortieren');
    $('#subject-list').before(bar);
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-gsort]');
      if (!b) return;
      gradeSort = b.dataset.gsort;
      store.set('gradeSort', gradeSort);
      renderGrades();
    });
  }
  bar.hidden = subjects.length < 2;
  bar.innerHTML = GRADE_SORTS.map(([v, t]) => `<button type="button" data-gsort="${v}" class="${v === gradeSort ? 'active' : ''}" aria-selected="${v === gradeSort}">${t}</button>`).join('');
}

function renderGrades() {
  const list = $('#subject-list');
  list.innerHTML = '';
  renderGradeSort();
  list.classList.toggle('sorted', gradeSort !== 'own');
  gradeSorted().forEach((sub) => {
    const avg = subjectAverage(sub), z = zeugnisNote(avg);
    const card = document.createElement('div');
    card.className = 'card subject-card';
    card.dataset.id = sub.id;

    const head = document.createElement('div');
    head.className = 'subject-head';
    const grip = document.createElement('button');
    grip.type = 'button';
    grip.className = 'subject-grip';
    grip.setAttribute('aria-label', `${sub.name} verschieben`);
    grip.title = 'Ziehen zum Verschieben';
    const name = document.createElement('button');
    name.className = 'subject-name';
    name.textContent = sub.name;
    name.title = 'Fach bearbeiten';
    name.addEventListener('click', () => openSubjectDialog(sub));
    const badge = document.createElement('div');
    badge.className = 'subject-avg ' + (avg != null ? gradeColor(avg) : 'none');
    badge.innerHTML = avg != null ? `${formatGrade(avg)}<small>Zeugnis ≈ ${z}</small>` : '–';
    head.append(grip, name, badge);

    const add = document.createElement('button');
    add.className = 'btn small';
    add.textContent = '+ Note';
    add.addEventListener('click', () => openGradeDialog(sub));
    const rule = document.createElement('div');
    rule.className = 'muted small-text';
    rule.textContent = subjectRule(sub);
    const foot = document.createElement('div');
    foot.className = 'subject-foot';
    foot.append(rule, add);

    card.append(head);
    if (sub.saCount) card.append(gradeRow(sub, true));
    card.append(gradeRow(sub, false), foot);
    list.append(card);
  });

  const total = window.gradeAverage();
  $('#grades-empty').hidden = subjects.length > 0;
  $('#grade-total').hidden = subjects.length === 0;
  $('#grade-rule').hidden = subjects.length === 0;
  $('#grade-total-value').textContent = total != null ? formatGrade(total) : '–';
  $('#grade-total-comment').textContent = total != null ? comment(total) : 'Noch keine Noten eingetragen';
  const count = subjects.reduce((n, s) => n + s.grades.length, 0);
  $('#grade-total-count').textContent = `${count} ${count === 1 ? 'Note' : 'Noten'} in ${subjects.length} ${subjects.length === 1 ? 'Fach' : 'Fächern'}`;
  renderGradeRemind();
}

// ---------- Fächer verschieben (am Griff ziehen) ----------
$('#subject-list').addEventListener('pointerdown', (e) => {
  if (gradeSort !== 'own') return;          // nur in der eigenen Reihenfolge verschieben
  const grip = e.target.closest('.subject-grip');
  if (!grip) return;
  e.preventDefault();
  const card = grip.closest('.subject-card'), box = $('#subject-list'), id = e.pointerId, content = $('.content');
  card.classList.add('dragging');
  let y = e.clientY;
  const place = () => {
    for (const other of box.children) {
      if (other === card) continue;
      const r = other.getBoundingClientRect(), mid = r.top + r.height / 2, cr = card.getBoundingClientRect(), cm = cr.top + cr.height / 2;
      if (cm < mid && y > mid) { box.insertBefore(card, other.nextSibling); break; }
      if (cm > mid && y < mid) { box.insertBefore(card, other); break; }
    }
  };
  // am oberen/unteren Rand weiterscrollen – auch wenn der Finger dort stillhält
  const tick = setInterval(() => {
    const cr = content.getBoundingClientRect();
    const d = y < cr.top + 60 ? -14 : y > cr.bottom - 60 ? 14 : 0;
    if (d) { content.scrollTop += d; place(); }
  }, 30);
  const move = (ev) => {
    if (ev.pointerId !== id) return;
    ev.preventDefault();
    y = ev.clientY;
    place();
  };
  const up = (ev) => {
    if (ev.pointerId !== id) return;
    clearInterval(tick);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    card.classList.remove('dragging');
    const order = [...box.children].map((x) => x.dataset.id);
    subjects.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    saveSubjects();
  };
  window.addEventListener('pointermove', move, { passive: false });
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
});
document.addEventListener('touchmove', (e) => { if (document.querySelector('.subject-card.dragging') && e.cancelable) e.preventDefault(); }, { passive: false });

// ---------- Note eintragen / bearbeiten / in anderes Fach verschieben ----------
let gd = null;   // { sub, g (bearbeiten), kind, value, label, w, examKey }
GRADE_KINDS.forEach(([id, name]) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'chip gd-kind';
  b.dataset.kind = id;
  b.textContent = name;
  b.addEventListener('click', () => { gd.kind = id; gdRender(); });
  $('#gd-kinds').append(b);
});
GRADE_OPTIONS.forEach((o) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'grade-option ' + gradeColor(o.value);
  b.textContent = o.label;
  b.dataset.label = o.label;
  b.addEventListener('click', () => { gd.value = o.value; gd.label = o.label; gdRender(); });
  $('#grade-picker').append(b);
});
document.querySelectorAll('#gd-weight button').forEach((b) => b.addEventListener('click', () => { gd.w = Number(b.dataset.w); gdRender(); }));

function gdRender() {
  document.querySelectorAll('#gd-kinds .gd-kind').forEach((b) => b.classList.toggle('active', b.dataset.kind === gd.kind));
  document.querySelectorAll('#grade-picker .grade-option').forEach((b) => b.classList.toggle('picked', b.dataset.label === gd.label));
  document.querySelectorAll('#gd-weight button').forEach((b) => b.classList.toggle('active', Number(b.dataset.w) === (gd.w || 1)));
  const big = gd.kind === 'sa';
  $('#gd-weight-row').hidden = big;
  const sub = gdSubject();
  $('#gd-kind-hint').textContent = big ? 'Großer Leistungsnachweis' + (sub && !sub.saCount ? ' – Achtung: in diesem Fach sind keine Schulaufgaben eingestellt' : '') : 'Kleiner Leistungsnachweis';
  $('#gd-save').disabled = gd.value == null || !sub;
}
// Fach aus dem Dialog; „__new“ = Fach wird beim Speichern erst angelegt (Schnell-Eingabe aus dem Stundenplan)
const gdSubject = () => {
  if ($('#gd-subject-row').hidden) return gd.sub;
  const v = $('#gd-subject').value;
  if (v === '__new' && gd.newName) return { __new: true, name: gd.newName, saCount: gd.newSa || 0, grades: [] };
  return subjects.find((s) => s.id === v);
};
$('#gd-subject').addEventListener('change', gdRender);

// sub kann leer sein (z. B. aus der Erinnerung) – dann wählt man das Fach im Dialog
function openGradeDialog(sub, g, preset = {}) {
  gd = g ? { sub, g, kind: g.kind, value: g.value, label: g.label, w: g.w || 1 }
    : { sub, kind: preset.kind || 'sa', value: null, label: null, w: 1, examKey: preset.examKey, newName: preset.newName, newSa: preset.newSa };
  if (!g && sub && !sub.saCount && !preset.kind) gd.kind = 'ex';
  $('#grade-dialog-title').textContent = g ? `Note in ${sub.name} bearbeiten` : sub ? `Note in ${sub.name}` : 'Note eintragen';
  // Fach-Auswahl: beim Bearbeiten (zum Verschieben) und wenn noch kein Fach feststeht
  const showSub = !!g || !sub;
  $('#gd-subject-row').hidden = !showSub;
  $('#gd-subject-row span').textContent = g ? 'Fach (zum Verschieben ändern)' : 'Fach';
  $('#gd-subject').innerHTML = (sub ? '' : '<option value="">Fach wählen …</option>') + subjects.map((s) => `<option value="${s.id}">${untisEsc(s.name)}</option>`).join('') +
    (!sub && preset.newName ? `<option value="__new">＋ Neues Fach „${untisEsc(preset.newName)}“</option>` : '');
  $('#gd-subject').value = sub ? sub.id : preset.newName ? '__new' : preset.subjectId || '';
  $('#grade-label').value = g ? g.note || '' : preset.label || '';
  const d = g && g.date ? new Date(g.date) : preset.date ? new Date(preset.date + 'T12:00') : new Date();
  $('#gd-date').value = untisIso(d);
  $('#gd-delete').hidden = !g;
  gdRender();
  $('#grade-dialog').showModal();
}
$('#gd-save').addEventListener('click', () => {
  let target = gdSubject();
  if (!gd || gd.value == null || !target) return;
  if (target.__new) {                              // Fach erst jetzt anlegen
    target = { id: newId(), name: target.name, saCount: target.saCount, ratio: 'auto', grades: [] };
    subjects.push(target);
    toast(`Fach ${target.name} angelegt – Anzahl Schulaufgaben unter „Noten“ prüfen`);
  }
  const dateVal = $('#gd-date').value ? new Date($('#gd-date').value + 'T12:00').getTime() : Date.now();
  const data = { value: gd.value, label: gd.label, kind: gd.kind, type: gd.kind === 'sa' ? 's' : 'm', note: $('#grade-label').value.trim(), date: dateVal };
  if (gd.kind !== 'sa' && gd.w && gd.w !== 1) data.w = gd.w;
  if (gd.g) {
    const old = gd.g;
    Object.keys(old).forEach((k) => { if (!['exam'].includes(k)) delete old[k]; });
    Object.assign(old, data);
    if (target !== gd.sub) {                      // in ein anderes Fach verschieben
      gd.sub.grades = gd.sub.grades.filter((x) => x !== old);
      target.grades.push(old);
      toast(`Note nach ${target.name} verschoben`);
    }
  } else {
    if (gd.examKey) data.exam = gd.examKey;
    target.grades.push(data);
    if (gd.examKey) gradeRemindSet(gd.examKey, { s: 'done' });
    toast(`${gd.label} (${kindOf(gd.kind)[1]}) in ${target.name} eingetragen`);
  }
  $('#grade-dialog').close();
  saveSubjects();
});
$('#gd-delete').addEventListener('click', () => {
  if (!gd || !gd.g) return;
  if (!confirm(`Note ${gd.g.label} in ${gd.sub.name} löschen?`)) return;
  gd.sub.grades = gd.sub.grades.filter((x) => x !== gd.g);
  $('#grade-dialog').close();
  saveSubjects();
});

// Schnell-Eingabe aus dem Stundenplan: Fach der Stunde, Datum der Stunde; gab es an dem Tag
// eine Prüfung in dem Fach (Schulaufgaben-Planer), ist sie gleich vorausgewählt
function gradeQuick(su, suLong, iso) {
  const sub = subjectForExam({ su, suLong });
  const x = typeof exams !== 'undefined' ? exams.find((e) => e.date === iso && e.su === su) : null;
  const preset = { date: iso, kind: 'ex' };
  if (x) Object.assign(preset, { kind: EXAM_TO_KIND[x.kind] || 'sonst', label: x.title || x.kind, examKey: examKey(x) });
  if (!sub) {
    preset.newName = (suLong || su || 'Fach').slice(0, 30);
    preset.newSa = typeof exams !== 'undefined' && exams.some((e) => e.su === su && e.kind === 'Schulaufgabe') ? 2 : 0;
  }
  openGradeDialog(sub, null, preset);
}
// Beschriftung für den Knopf im Stundenplan (mit aktuellem Schnitt)
function gradeQuickLabel(su, suLong) {
  const sub = subjectForExam({ su, suLong }), avg = sub ? subjectAverage(sub) : null;
  return avg != null ? `✏️ Note eintragen · Ø ${formatGrade(avg)}` : '✏️ Note eintragen';
}

// ---------- Fach anlegen / bearbeiten ----------
let subjectTarget = null;
let sd = { sa: 2, ratio: 'auto' };
function sdRender() {
  document.querySelectorAll('#sd-sa button').forEach((b) => b.classList.toggle('active', Number(b.dataset.n) === sd.sa));
  document.querySelectorAll('#sd-ratio button').forEach((b) => b.classList.toggle('active', b.dataset.r === sd.ratio));
  $('#sd-ratio-box').hidden = !sd.sa;
  const auto = sd.sa > 2 ? '2 : 1' : '1 : 1';
  $('#sd-hint').textContent = !sd.sa ? 'Ohne Schulaufgaben zählen nur die kleinen Leistungsnachweise.'
    : `Automatisch nach § 28 GSO: bei 2 Schulaufgaben 1 : 1, bei mehr als 2 Schulaufgaben 2 : 1 – hier also ${auto}. Weicht deine Schule ab, stell es hier ein.`;
}
document.querySelectorAll('#sd-sa button').forEach((b) => b.addEventListener('click', () => { sd.sa = Number(b.dataset.n); sdRender(); }));
document.querySelectorAll('#sd-ratio button').forEach((b) => b.addEventListener('click', () => { sd.ratio = b.dataset.r; sdRender(); }));

function openSubjectDialog(sub) {
  subjectTarget = sub || null;
  $('#subject-dialog-title').textContent = sub ? 'Fach bearbeiten' : 'Neues Fach';
  $('#subject-name').value = sub ? sub.name : '';
  sd = { sa: sub ? sub.saCount || 0 : 2, ratio: sub ? sub.ratio || 'auto' : 'auto' };
  $('#subject-delete').hidden = !sub;
  sdRender();
  $('#subject-dialog').showModal();
}
$('#subject-add').addEventListener('click', () => openSubjectDialog());
$('#subject-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('#subject-name').value.trim();
  if (!name) return;
  if (subjectTarget) Object.assign(subjectTarget, { name, saCount: sd.sa, ratio: sd.ratio });
  else subjects.push({ id: newId(), name, saCount: sd.sa, ratio: sd.ratio, grades: [] });
  $('#subject-dialog').close();
  saveSubjects();
});
$('#subject-delete').addEventListener('click', () => {
  if (!subjectTarget) return;
  if (!confirm(`${subjectTarget.name} mit allen Noten löschen?`)) return;
  subjects = subjects.filter((s) => s !== subjectTarget);
  $('#subject-dialog').close();
  saveSubjects();
});
// Standard-Fächer: Kernfächer mit Schulaufgaben, Sport/Kunst/Musik ohne
$('#subjects-default').addEventListener('click', () => {
  const sa = { Deutsch: 3, Mathe: 3, Englisch: 3, Biologie: 0, Geschichte: 0, Erdkunde: 0, Physik: 0, Sport: 0, Kunst: 0, Musik: 0 };
  subjects = DEFAULT_SUBJECTS.map((name) => ({ id: newId(), name, saCount: sa[name] ?? 2, ratio: 'auto', grades: [] }));
  saveSubjects();
  toast('Fächer angelegt – Anzahl der Schulaufgaben bitte je Fach prüfen');
});

// ---------- Erinnerung: 2 Wochen nach einer Prüfung die Note eintragen ----------
let gradeRemind = store.get('gradeRemind', {});   // Prüfung → { s: 'done' | 'skip' | 'later', until, n }
const REMIND_AFTER = 14, REMIND_WINDOW = 60;       // ab 14 Tage nach der Prüfung, ältere als 60 Tage nicht mehr
const examKey = (x) => (x.shared ? 's:' + x.shared.id : x.id || `${x.su}|${x.date}|${x.kind}`);
function gradeRemindSet(key, v) { gradeRemind[key] = { ...(gradeRemind[key] || {}), ...v }; store.set('gradeRemind', gradeRemind); }
// passendes Fach zu einer Prüfung (Untis-Kürzel „M“ ↔ Fach „Mathe“)
function subjectForExam(x) {
  const low = (s) => (s || '').toLowerCase().trim();
  const a = low(x.su), b = low(x.suLong);
  return subjects.find((s) => { const n = low(s.name); return n === a || n === b; }) ||
    subjects.find((s) => { const n = low(s.name); return n.length >= 3 && ((b && (b.startsWith(n) || n.startsWith(b))) || (a.length >= 3 && (a.startsWith(n) || n.startsWith(a)))); }) || null;
}
function pendingGradeExams() {
  if (typeof exams === 'undefined') return [];
  const today = untisIso(new Date()), from = untisIso(untisAddDays(new Date(), -REMIND_WINDOW)), to = untisIso(untisAddDays(new Date(), -REMIND_AFTER));
  return exams.filter((x) => {
    if (x.date < from || x.date > to) return false;
    const r = gradeRemind[examKey(x)];
    if (r && (r.s === 'done' || r.s === 'skip' || (r.s === 'later' && r.until > today))) return false;
    // schon eingetragen? (gleiches Fach, gleiche Art, Datum ab der Prüfung)
    const sub = subjectForExam(x), kind = EXAM_TO_KIND[x.kind] || 'sonst';
    if (sub && sub.grades.some((g) => g.exam === examKey(x) || (g.kind === kind && g.date && untisIso(new Date(g.date)) >= x.date))) return false;
    return true;
  }).sort((a, b) => a.date.localeCompare(b.date));
}
function renderGradeRemind() {
  const box = $('#grade-remind');
  if (!box) return;
  const list = pendingGradeExams();
  gradeBadge(list.length);
  box.innerHTML = '';
  if (!list.length) return;
  const card = document.createElement('div');
  card.className = 'card grade-remind';
  card.innerHTML = `<div class="gr-head"><b>📝 Noten eintragen</b><span class="muted small-text">${list.length === 1 ? 'Eine Prüfung ist' : list.length + ' Prüfungen sind'} schon über 2 Wochen her</span></div>`;
  for (const x of list) {
    const days = Math.round((new Date(new Date().toDateString()) - new Date(x.date + 'T00:00')) / 864e5);
    const row = document.createElement('div');
    row.className = 'gr-row';
    row.innerHTML = '<span class="gr-t"><b></b><small></small></span><span class="gr-btns"><button type="button" class="btn small primary" data-a="enter">Note eintragen</button><button type="button" class="btn small" data-a="later">Später</button><button type="button" class="btn small link" data-a="skip">Keine Note</button></span>';
    row.querySelector('b').textContent = `${x.kind} ${x.suLong || x.su}`;
    row.querySelector('small').textContent = `${new Date(x.date + 'T00:00').toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' })} · vor ${days} Tagen${x.title ? ' · ' + x.title : ''}`;
    row.querySelector('[data-a="enter"]').addEventListener('click', () => {
      const sub = subjectForExam(x);
      openGradeDialog(sub, null, { kind: EXAM_TO_KIND[x.kind] || 'sonst', date: x.date, label: x.title || x.kind, examKey: examKey(x) });
    });
    row.querySelector('[data-a="later"]').addEventListener('click', () => { gradeRemindSet(examKey(x), { s: 'later', until: untisIso(untisAddDays(new Date(), 3)) }); renderGradeRemind(); toast('Ich erinnere dich in 3 Tagen nochmal'); });
    row.querySelector('[data-a="skip"]').addEventListener('click', () => { gradeRemindSet(examKey(x), { s: 'skip' }); renderGradeRemind(); });
    card.append(row);
  }
  box.append(card);
}
// Zahl am Menüpunkt „Noten“
function gradeBadge(n) {
  const item = document.querySelector('.nav-item[data-view="grades"]');
  if (!item) return;
  let b = item.querySelector('.nav-badge');
  if (!n) { if (b) b.remove(); return; }
  if (!b) { b = document.createElement('span'); b.className = 'nav-badge'; item.append(b); }
  b.textContent = n;
  b.title = `${n} ${n === 1 ? 'Note wartet' : 'Noten warten'} aufs Eintragen`;
}
// beim Start: Hinweis (einmal am Tag) und – wenn erlaubt – eine Mitteilung pro Prüfung
function gradeRemindCheck() {
  const list = pendingGradeExams();
  gradeBadge(list.length);
  if (!list.length) return;
  const today = untisIso(new Date());
  if (store.get('gradeRemindDay', '') !== today && document.body.dataset.view !== 'grades') {
    store.set('gradeRemindDay', today);
    toast(list.length === 1 ? `Noch keine Note für ${list[0].kind} ${list[0].su} eingetragen – unter „Noten“` : `${list.length} Prüfungsnoten warten unter „Noten“ aufs Eintragen`);
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    for (const x of list) {
      const r = gradeRemind[examKey(x)];
      if (r && r.n) continue;
      gradeRemindSet(examKey(x), { n: 1 });
      const body = `${x.kind} ${x.suLong || x.su} vom ${new Date(x.date + 'T00:00').toLocaleDateString('de-DE')} – schon zurück? Trag die Note ein.`;
      (navigator.serviceWorker && navigator.serviceWorker.getRegistration ? navigator.serviceWorker.getRegistration() : Promise.resolve(null))
        .then((reg) => (reg && reg.showNotification ? reg.showNotification('Note eintragen', { body, tag: 'grade-' + examKey(x), icon: 'icons/icon-192.png' }) : new Notification('Note eintragen', { body })))
        .catch(() => {});
    }
  }
}
window.addEventListener('viewchange', (e) => { if (e.detail === 'grades') renderGrades(); else gradeBadge(pendingGradeExams().length); });
setTimeout(gradeRemindCheck, 2500);

renderGrades();
updateStats();
