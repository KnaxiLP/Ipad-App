// ---------- Startseite aus Widgets ----------
// Welche Widgets in welcher Reihenfolge und Größe zu sehen sind, stellt man unter Einstellungen →
// „Startseite“ ein (gespeichert in „widgets“). Größen: s = ¼, m = ½, l = ganze Breite (auf schmalen
// Bildschirmen s = ½, m/l = ganz). Widgets, die Untis brauchen, erscheinen nur mit verbundenem Untis.

const wPad = (n) => String(n).padStart(2, '0');
const wHm = (d = new Date()) => `${wPad(d.getHours())}:${wPad(d.getMinutes())}`;
const wMin = (hm) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
const wDur = (min) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ' ' + (min % 60) + ' min' : ''}`);
const wEsc = (s) => untisEsc(s == null ? '' : String(s));
const wToday = () => untisIso(new Date());
const wHasUntis = () => typeof untisReady === 'function' && untisReady();
// Stunden eines Tages aus dem Untis-Speicher (null = Woche noch nicht geladen)
function wLessons(iso) {
  if (!wHasUntis()) return null;
  const wk = untisCache.weeks[untisIso(untisMondayOf(new Date(iso + 'T00:00')))];
  return wk ? wk.lessons.filter((l) => l.date === iso).sort((a, b) => a.start.localeCompare(b.start) || a.su.localeCompare(b.su)) : null;
}
const wActive = (ls) => (ls || []).filter((l) => l.code !== 'cancelled');
const wIco = (d) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const W_ICONS = {
  clock: wIco('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
  lesson: wIco('<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M8 3.5v3M16 3.5v3"/>'),
  hw: wIco('<path d="M6 3.5h9l3 3v14H6z"/><path d="M9 11h6M9 14.5h6M9 18h3"/>'),
  exam: wIco('<path d="M6 3.5h9l3 3v14H6z"/><path d="M9 13l2 2 4-4"/>'),
  change: wIco('<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>'),
  task: wIco('<path d="M4 6.5l1.6 1.6L8.5 5M4 12.5l1.6 1.6 2.9-3.1M4 18.5l1.6 1.6 2.9-3.1M11.5 7h8.5M11.5 13h8.5M11.5 19h8.5"/>'),
  grade: wIco('<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>'),
  today: wIco('<path d="M4 5.5h16M4 10h16M4 14.5h10M4 19h7"/>'),
  week: wIco('<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M8 13h.01M12 13h.01M16 13h.01M8 16.5h.01M12 16.5h.01"/>'),
  bell: wIco('<path d="M6 16V11a6 6 0 0112 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 004 0"/>'),
  notes: wIco('<path d="M5 4h10l4 4v12H5z"/><path d="M8 12.5l2.5-.5 5-5-2-2-5 5z"/>'),
  memo: wIco('<path d="M5 4h14v11l-5 5H5z"/><path d="M14 20v-5h5"/>'),
  timer: wIco('<circle cx="12" cy="13" r="7.5"/><path d="M12 9v4l2.5 1.5M9.5 2.5h5"/>'),
  sun: wIco('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"/>')
};

// ---------- die Widgets ----------
// render(body, size) füllt den Inhalt; go = Ansicht beim Antippen; untis = nur mit Untis sinnvoll
const WIDGETS = {
  clock: {
    name: 'Uhr', desc: 'Große Uhrzeit mit Sekunden', icon: 'clock', sizes: ['m', 'l'], plain: true,
    render(b) { b.innerHTML = '<div class="w-clock" data-wclock></div><div class="muted">Aktuelle Uhrzeit</div>'; wTickClock(); }
  },
  lesson: {
    name: 'Nächste Stunde', desc: 'Welche Stunde gerade läuft oder als Nächstes kommt', icon: 'lesson', sizes: ['s', 'm'], untis: true, go: 'untis', plain: true,
    render(b, size) {
      const hm = wHm(), ls = wActive(wLessons(wToday()));
      const l = ls.find((x) => x.end > hm);
      if (!l) { b.innerHTML = `<div class="stat">–</div><div class="muted">${ls.length ? 'heute keine Stunde mehr' : wLessons(wToday()) ? 'heute frei' : 'Stundenplan'}</div>`; return; }
      const now = l.start <= hm;
      let html = `<div class="stat">${wEsc(l.su)}</div><div class="muted">${now ? 'jetzt' : 'ab ' + l.start}${l.ro ? ' · ' + wEsc(l.ro) : ''}</div>`;
      if (now) {
        const p = Math.min(1, (wMin(hm) - wMin(l.start)) / Math.max(1, wMin(l.end) - wMin(l.start)));
        html += `<div class="w-bar"><i style="width:${Math.round(p * 100)}%"></i></div>`;
      }
      if (size === 'm') {
        const nx = ls.find((x) => x.start >= l.end && x !== l);
        if (nx) html += `<div class="w-sub">danach ${nx.start} <b>${wEsc(nx.su)}</b>${nx.ro ? ' · ' + wEsc(nx.ro) : ''}</div>`;
      }
      b.innerHTML = html;
    }
  },
  hwcount: {
    name: 'Hausaufgaben-Zähler', desc: 'Wie viele Hausaufgaben bis zum nächsten Schultag offen sind', icon: 'hw', sizes: ['s'], go: 'homework', plain: true,
    render(b) {
      const d = new Date(), nsd = untisNextSchoolDay(d), until = untisIso(nsd);
      const n = untisHw().filter((t) => !t.done && t.hw.due <= until).length;
      b.innerHTML = `<div class="stat">${n}</div><div class="muted">Hausaufgaben bis ${nsd.getDay() === 1 && d.getDay() !== 0 ? 'Montag' : untisDayLabel(until).toLowerCase()}</div>`;
    }
  },
  examnext: {
    name: 'Nächste Schulaufgabe', desc: 'Die nächste Prüfung mit Countdown', icon: 'exam', sizes: ['s'], go: 'exams', plain: true,
    render(b) {
      const x = exams.filter((e) => e.date >= wToday()).sort((a, c) => a.date.localeCompare(c.date))[0];
      b.innerHTML = x ? `<div class="stat">${wEsc(x.su)}</div><div class="muted">${wEsc(x.kind)} ${examCountdown(x.date)}</div>` : '<div class="stat">–</div><div class="muted">keine Prüfung geplant</div>';
    }
  },
  changes: {
    name: 'Planänderungen', desc: 'Neue Änderungen im Stundenplan (Entfall, Vertretung, Raum)', icon: 'change', sizes: ['s', 'm'], untis: true, go: 'untis', plain: true,
    render(b, size, el) {
      const ch = untisChangesOpen().sort((a, c) => (a.date + a.start).localeCompare(c.date + c.start));
      el.classList.toggle('w-alert', ch.length > 0);
      if (!ch.length) { b.innerHTML = '<div class="stat w-ok">✓</div><div class="muted">keine Änderungen im Plan</div>'; return; }
      b.innerHTML = `<div class="stat">${ch.length}</div><div class="muted">${ch.length === 1 ? 'Änderung' : 'Änderungen'} im Plan</div>` +
        (size === 'm' ? `<div class="w-sub">${ch.slice(0, 2).map((c) => `${wEsc(untisDayLabel(c.date))} ${c.start} <b>${wEsc(c.su)}</b>: ${wEsc(c.text)}`).join('<br>')}</div>` : '');
    }
  },
  todocount: {
    name: 'Offene Aufgaben', desc: 'Anzahl deiner privaten Aufgaben', icon: 'task', sizes: ['s'], go: 'todos', plain: true,
    render(b) { b.innerHTML = `<div class="stat">${privateTodos().filter((t) => !t.done).length}</div><div class="muted">offene Aufgaben</div>`; }
  },
  grade: {
    name: 'Notenschnitt', desc: 'Dein Durchschnitt über alle Fächer', icon: 'grade', sizes: ['s', 'm'], go: 'grades', plain: true,
    render(b, size) {
      const avg = window.gradeAverage ? window.gradeAverage() : null;
      let html = `<div class="stat">${avg == null ? '–' : formatGrade(avg)}</div><div class="muted">Notenschnitt</div>`;
      if (size === 'm' && typeof subjects !== 'undefined') {
        const best = subjects.map((s) => [s.name, subjectAverage(s)]).filter((x) => x[1] != null).sort((a, c) => a[1] - c[1]);
        if (best.length) html += `<div class="w-sub">${best.slice(0, 3).map(([n, a]) => `${wEsc(n)} <b>${formatGrade(a)}</b>`).join(' · ')}</div>`;
      }
      b.innerHTML = html;
    }
  },

  // ---- neu ----
  today: {
    name: 'Stundenplan heute', desc: 'Alle Stunden von heute – nach Schulschluss schon die von morgen', icon: 'today', sizes: ['m', 'l'], untis: true, go: 'untis',
    title() { return wTodayInfo().title; },
    render(b) {
      const { list, iso } = wTodayInfo();
      if (!list) { b.innerHTML = '<p class="muted w-empty">Stundenplan wird geladen …</p>'; return; }
      if (!list.length) { b.innerHTML = '<p class="muted w-empty">Keine Stunden 🎉</p>'; return; }
      const hm = wHm(), now = iso === wToday();
      b.innerHTML = '<ul class="w-lessons">' + list.map((l) => {
        const cur = now && l.start <= hm && l.end > hm, past = now && l.end <= hm, x = l.code === 'cancelled';
        const changed = !x && (l.code === 'irregular' || l.teOrg || l.roOrg);
        return `<li class="${cur ? 'cur' : ''}${past ? ' past' : ''}${x ? ' x' : ''}" style="--c:${l.bg || 'var(--muted)'}"><span class="w-t">${l.start}</span><b>${wEsc(l.su)}</b>` +
          `<span class="w-r">${x ? 'Entfall' : wEsc(l.ro || '')}${changed ? ' <i class="w-chg">geändert</i>' : ''}</span></li>`;
      }).join('') + '</ul>';
    }
  },
  hwlist: {
    name: 'Hausaufgaben', desc: 'Fällige Hausaufgaben zum direkten Abhaken', icon: 'hw', sizes: ['m', 'l'], go: 'homework',
    render(b, size) {
      const until = untisIso(untisNextSchoolDay(new Date()));
      const open = untisHw().filter((t) => !t.done || t._wDone).sort((a, c) => a.hw.due.localeCompare(c.hw.due));
      const soon = open.filter((t) => t.hw.due <= until), rest = open.filter((t) => t.hw.due > until);
      const show = (soon.length ? soon : rest).slice(0, size === 'l' ? 8 : 4);
      if (!show.length) { b.innerHTML = '<p class="muted w-empty">Alles erledigt 🎉</p>'; return; }
      b.innerHTML = `<ul class="w-checks">${show.map((t, i) => {
        const late = t.hw.due < wToday();
        return `<li class="${t.done ? 'done' : ''}" style="--c:${hwColor(t.hw.su)}"><button type="button" class="check" data-i="${i}" aria-label="Erledigt">${t.done ? '✓' : ''}</button>` +
          `<span><span class="w-tx">${wEsc(t.text)}</span><small class="${late ? 'late' : ''}">${wEsc(t.hw.su)} · ${wEsc(untisDayLabel(t.hw.due))}</small></span></li>`;
      }).join('')}</ul>` + (!soon.length ? '<p class="muted w-note">Bis zum nächsten Schultag nichts fällig – das kommt danach:</p>' : '') +
        (open.length > show.length ? `<p class="muted w-note">+ ${open.length - show.length} weitere</p>` : '');
      if (!soon.length) b.querySelector('.w-checks').before(b.querySelector('.w-note'));
      b.querySelectorAll('.check').forEach((c) => c.addEventListener('click', (e) => {
        e.stopPropagation();
        const t = show[Number(c.dataset.i)];
        t.done = !t.done;
        if (t.done) t._wDone = true; else delete t._wDone;   // bleibt bis zum nächsten Öffnen durchgestrichen stehen
        saveTodos();
        if (typeof renderUntisHome === 'function') renderUntisHome();
      }));
    }
  },
  exams: {
    name: 'Prüfungs-Countdown', desc: 'Die nächsten Schulaufgaben, Exen und Tests mit Tagen bis dahin', icon: 'exam', sizes: ['m', 'l'], go: 'exams',
    render(b, size) {
      const list = exams.filter((x) => x.date >= wToday()).sort((a, c) => a.date.localeCompare(c.date)).slice(0, size === 'l' ? 6 : 3);
      if (!list.length) { b.innerHTML = '<p class="muted w-empty">Keine Prüfungen geplant</p>'; return; }
      b.innerHTML = `<ul class="w-exams${size === 'l' ? ' wide' : ''}">${list.map((x) => {
        const n = examDays(x.date);
        return `<li style="--c:${hwColor(x.su)}" class="${n <= 3 ? 'soon' : ''}"><span class="w-days"><b>${n === 0 ? '!' : n}</b><small>${n === 0 ? 'heute' : n === 1 ? 'Tag' : 'Tage'}</small></span>` +
          `<span><b>${wEsc(x.suLong || x.su)}</b><small>${wEsc(x.kind)} · ${new Date(x.date + 'T00:00').toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' })}</small></span></li>`;
      }).join('')}</ul>`;
    }
  },
  week: {
    name: 'Woche im Blick', desc: 'Montag bis Freitag mit Prüfungen und fälligen Hausaufgaben', icon: 'week', sizes: ['m', 'l'],
    title() { const d = new Date(); return d.getDay() === 0 || d.getDay() === 6 ? 'Nächste Woche' : 'Diese Woche'; },
    render(b) {
      const d = new Date(), mon = untisMondayOf(d.getDay() === 0 || d.getDay() === 6 ? untisAddDays(d, 2) : d), today = wToday();
      let html = '<div class="w-week">';
      for (let i = 0; i < 5; i++) {
        const day = untisAddDays(mon, i), iso = untisIso(day);
        const ex = exams.filter((x) => x.date === iso), hw = untisHw().filter((t) => !t.done && t.hw.due === iso);
        const ls = wLessons(iso), free = ls && ls.length && !wActive(ls).length;
        html += `<button type="button" class="w-day${iso === today ? ' today' : ''}${iso < today ? ' past' : ''}" data-d="${iso}">` +
          `<span class="w-wd">${day.toLocaleDateString('de-DE', { weekday: 'short' }).replace('.', '')}</span><span class="w-dn">${day.getDate()}</span>` +
          ex.map((x) => `<i class="w-ex" style="--c:${hwColor(x.su)}">${wEsc(examShort(x.kind))} ${wEsc(x.su)}</i>`).join('') +
          (hw.length ? `<i class="w-ha">${hw.length} HA</i>` : '') + (free ? '<i class="w-free">frei</i>' : '') + '</button>';
      }
      b.innerHTML = html + '</div>';
      b.querySelectorAll('.w-day').forEach((x) => x.addEventListener('click', (e) => {
        e.stopPropagation();
        examView = 'cal'; store.set('examView', 'cal');
        examSel = x.dataset.d; examMonth = examSel.slice(0, 7);
        showView('exams');
      }));
    }
  },
  schoolout: {
    name: 'Schulschluss', desc: 'Countdown bis zur Pause und bis Schulschluss', icon: 'bell', sizes: ['s', 'm'], untis: true, plain: true,
    render(b, size) {
      const hm = wHm(), m = wMin(hm), ls = wActive(wLessons(wToday()));
      if (!wLessons(wToday())) { b.innerHTML = '<div class="stat">–</div><div class="muted">Stundenplan wird geladen</div>'; return; }
      if (!ls.length || ls[ls.length - 1].end <= hm) {
        const nsd = untisNextSchoolDay(new Date()), nx = wActive(wLessons(untisIso(nsd)))[0];
        b.innerHTML = `<div class="stat">🎉</div><div class="muted">Schule aus${nx ? ` · ${untisDayLabel(untisIso(nsd))} ab ${nx.start}` : ''}</div>`;
        return;
      }
      const first = ls[0], last = ls[ls.length - 1];
      if (hm < first.start) {
        b.innerHTML = `<div class="stat w-small">${wDur(wMin(first.start) - m)}</div><div class="muted">bis Schulbeginn (${first.start})</div>`;
        return;
      }
      const cur = ls.find((l) => l.start <= hm && l.end > hm), nx = ls.find((l) => l.start > hm);
      const out = wDur(wMin(last.end) - m);
      let html = cur ? `<div class="stat w-small">${wDur(wMin(cur.end) - m)}</div><div class="muted">bis die Stunde endet</div>`
        : `<div class="stat w-small">${nx ? wDur(wMin(nx.start) - m) : '–'}</div><div class="muted">Pause – weiter mit ${nx ? wEsc(nx.su) : ''}</div>`;
      html += `<div class="w-sub">Schulschluss ${last.end} · noch ${out}</div>`;
      if (size === 'm') {
        const p = (m - wMin(first.start)) / Math.max(1, wMin(last.end) - wMin(first.start));
        html += `<div class="w-bar"><i style="width:${Math.round(Math.min(1, p) * 100)}%"></i></div>`;
      }
      b.innerHTML = html;
    }
  },
  notes: {
    name: 'Zuletzt bearbeitet', desc: 'Deine letzten Notizen – direkt öffnen', icon: 'notes', sizes: ['m', 'l'],
    async render(b, size) {
      const gen = (b._gen = (b._gen || 0) + 1);
      let all = [];
      try { all = await noteDb.all(); } catch {}
      if (gen !== b._gen) return;
      if (note && !isEmpty(note)) { all = all.filter((n) => n.id !== note.id); all.push(note); }
      const list = all.filter((n) => !isEmpty(n)).sort((a, c) => (c.updated || 0) - (a.updated || 0)).slice(0, size === 'l' ? 6 : 3);
      if (!list.length) { b.innerHTML = '<p class="muted w-empty">Noch keine Notizen</p>'; return; }
      b.innerHTML = `<div class="w-notes">${list.map((n, i) => `<button type="button" class="w-note" data-i="${i}"><img alt=""><b>${wEsc(noteName(n))}</b><small>${wEsc(libDate(n.updated))}</small></button>`).join('')}</div>`;
      b.querySelectorAll('.w-note').forEach((x) => {
        const n = list[Number(x.dataset.i)];
        try { libThumb(n, x.querySelector('img')); } catch {}
        x.addEventListener('click', async (e) => {
          e.stopPropagation();
          showView('notes');
          if (!note || n.id !== note.id) await openNote(n);
        });
      });
    }
  },
  tasks: {
    name: 'Private Aufgaben', desc: 'Deine Aufgaben zum Abhaken – mit Schnell-Eingabe', icon: 'task', sizes: ['m', 'l'],
    render(b, size) {
      const open = privateTodos().filter((t) => !t.done || t._wDone);
      const show = open.slice(0, size === 'l' ? 8 : 5);
      b.innerHTML = (show.length ? `<ul class="w-checks">${show.map((t, i) => `<li class="${t.done ? 'done' : ''}"><button type="button" class="check" data-i="${i}" aria-label="Erledigt">${t.done ? '✓' : ''}</button><span><span class="w-tx">${wEsc(t.text)}</span></span></li>`).join('')}</ul>` : '<p class="muted w-empty">Nichts zu tun 🎉</p>') +
        (open.length > show.length ? `<p class="muted w-note">+ ${open.length - show.length} weitere</p>` : '') +
        '<form class="w-add"><input placeholder="Neue Aufgabe …" maxlength="200" enterkeyhint="done" autocomplete="off"><button class="btn small primary" type="submit" aria-label="Hinzufügen">+</button></form>';
      b.querySelectorAll('.check').forEach((c) => c.addEventListener('click', (e) => {
        e.stopPropagation();
        const t = show[Number(c.dataset.i)];
        t.done = !t.done;
        if (t.done) t._wDone = true; else delete t._wDone;
        saveTodos();
      }));
      // Text antippen = bearbeiten
      b.querySelectorAll('.w-checks .w-tx').forEach((x, i) => x.addEventListener('click', (e) => { e.stopPropagation(); editTodoInline(x, show[i]); }));
      const f = b.querySelector('.w-add');
      f.addEventListener('click', (e) => e.stopPropagation());
      f.addEventListener('submit', (e) => {
        e.preventDefault();
        const inp = f.querySelector('input'), text = inp.value.trim();
        if (!text) return;
        todos.push({ text, done: false });
        inp.value = '';
        saveTodos();
        wRefresh('tasks', true);
        setTimeout(() => { const i = document.querySelector('[data-w="tasks"] .w-add input'); if (i) i.focus(); }, 0);
      });
    }
  },
  memo: {
    name: 'Notizzettel', desc: 'Schnell etwas aufschreiben – wird sofort gespeichert', icon: 'memo', sizes: ['s', 'm', 'l'],
    render(b) {
      b.innerHTML = '<textarea class="w-memo" placeholder="Schnell was notieren …" maxlength="4000"></textarea>';
      const ta = b.querySelector('textarea');
      ta.value = store.get('wMemo', '');
      ta.addEventListener('click', (e) => e.stopPropagation());
      let t = null;
      ta.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => store.set('wMemo', ta.value), 400); });
      ta.addEventListener('blur', () => { clearTimeout(t); store.set('wMemo', ta.value); });
    }
  },
  timer: {
    name: 'Lern-Timer', desc: '25 Minuten lernen, 5 Minuten Pause (Pomodoro)', icon: 'timer', sizes: ['s', 'm'],
    render(b) {
      b.innerHTML = '<div class="w-timer"><svg viewBox="0 0 100 100" class="w-ring"><circle cx="50" cy="50" r="44"/><circle cx="50" cy="50" r="44" class="w-ring-p"/></svg>' +
        '<div class="w-tm"><b data-wtime>25:00</b><button type="button" class="w-mode" data-wmode></button></div></div>' +
        '<div class="w-tbtns"><button type="button" class="btn small primary" data-wgo>Start</button><button type="button" class="btn small" data-wreset aria-label="Zurücksetzen">↺</button></div>';
      b.querySelector('[data-wgo]').addEventListener('click', (e) => { e.stopPropagation(); wTimerToggle(); });
      b.querySelector('[data-wreset]').addEventListener('click', (e) => { e.stopPropagation(); wTimerReset(); });
      b.querySelector('[data-wmode]').addEventListener('click', (e) => { e.stopPropagation(); wTimerSwitch(); });
      wTickTimer();
    }
  },
  holiday: {
    name: 'Ferien-Countdown', desc: 'Wie lange noch bis zu den nächsten Ferien', icon: 'sun', sizes: ['s', 'm'], plain: true,
    render(b) {
      const h = store.get('wHoliday', null);
      const edit = () => {
        b.innerHTML = '<form class="w-hform"><input name="n" placeholder="z. B. Weihnachtsferien" maxlength="40" autocomplete="off"><input name="d" type="date" required><button class="btn small primary" type="submit">Speichern</button></form>';
        const f = b.querySelector('form');
        f.addEventListener('click', (e) => e.stopPropagation());
        if (h) { f.elements.n.value = h.name; f.elements.d.value = h.date; }
        f.addEventListener('submit', (e) => {
          e.preventDefault();
          if (!f.elements.d.value) return;
          store.set('wHoliday', { name: f.elements.n.value.trim() || 'Ferien', date: f.elements.d.value });
          wRefresh('holiday', true);
        });
      };
      if (!h) {
        b.innerHTML = '<div class="stat">☀️</div><div class="muted">Wann sind die nächsten Ferien?</div><button type="button" class="btn small w-hset">Datum eintragen</button>';
        b.querySelector('.w-hset').addEventListener('click', (e) => { e.stopPropagation(); edit(); });
        return;
      }
      const days = Math.round((new Date(h.date + 'T00:00') - new Date(new Date().toDateString())) / 864e5);
      let school = 0;
      for (let i = 0; i < days; i++) { const x = untisAddDays(new Date(), i); if (x.getDay() > 0 && x.getDay() < 6) school++; }
      b.innerHTML = days > 0
        ? `<div class="stat">${days}</div><div class="muted">${days === 1 ? 'Tag' : 'Tage'} bis ${wEsc(h.name)}</div><div class="w-sub">noch ${school} ${school === 1 ? 'Schultag' : 'Schultage'} · ab ${new Date(h.date + 'T00:00').toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' })}</div>`
        : `<div class="stat">🏖️</div><div class="muted">${days === 0 ? 'Ab heute' : 'Seit ' + -days + (days === -1 ? ' Tag' : ' Tagen')}: ${wEsc(h.name)}!</div>`;
      const pen = document.createElement('button');
      pen.type = 'button';
      pen.className = 'w-edit-btn';
      pen.setAttribute('aria-label', 'Ferien ändern');
      pen.textContent = '✎';
      pen.addEventListener('click', (e) => { e.stopPropagation(); edit(); });
      b.append(pen);
    }
  }
};

// heute oder – nach der letzten Stunde – der nächste Schultag
function wTodayInfo() {
  const hm = wHm(), today = wToday(), ls = wLessons(today);
  if (ls && wActive(ls).some((l) => l.end > hm)) return { list: ls, iso: today, title: 'Heute' };
  const nsd = untisIso(untisNextSchoolDay(new Date()));
  const nx = wLessons(nsd);
  if (!ls && !nx) return { list: null, iso: today, title: 'Stundenplan' };
  if (nx) return { list: nx, iso: nsd, title: untisDayLabel(nsd) };
  return { list: ls, iso: today, title: 'Heute' };
}

// ---------- Lern-Timer (läuft auch weiter, wenn man die Startseite verlässt) ----------
let wTimer = store.get('wTimer', { mode: 'focus', end: 0, left: 25 * 60e3 });
const W_TIMER_LEN = { focus: 25 * 60e3, brk: 5 * 60e3 };
const wTimerLeft = () => (wTimer.end ? Math.max(0, wTimer.end - Date.now()) : wTimer.left);
function wTimerSave() { store.set('wTimer', wTimer); wTickTimer(); }
function wTimerToggle() {
  if (wTimer.end) { wTimer.left = wTimerLeft(); wTimer.end = 0; } else wTimer.end = Date.now() + wTimer.left;
  wTimerSave();
}
function wTimerReset() { wTimer.end = 0; wTimer.left = W_TIMER_LEN[wTimer.mode]; wTimerSave(); }
function wTimerSwitch() { wTimer.mode = wTimer.mode === 'focus' ? 'brk' : 'focus'; wTimerReset(); }
function wTickTimer() {
  if (wTimer.end && Date.now() >= wTimer.end) {
    const was = wTimer.mode;
    wTimer.mode = was === 'focus' ? 'brk' : 'focus';
    wTimer.end = 0;
    wTimer.left = W_TIMER_LEN[wTimer.mode];
    store.set('wTimer', wTimer);
    const msg = was === 'focus' ? 'Lernzeit vorbei – 5 Minuten Pause! ☕' : 'Pause vorbei – weiter geht’s! 📚';
    toast(msg);
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    try { if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification('Lern-Timer', { body: msg, icon: 'icons/icon-192.png' }); } catch {}
  }
  const left = wTimerLeft(), total = W_TIMER_LEN[wTimer.mode];
  document.querySelectorAll('[data-w="timer"]').forEach((el) => {
    const t = el.querySelector('[data-wtime]');
    if (!t) return;
    const s = Math.ceil(left / 1000);
    t.textContent = `${wPad(Math.floor(s / 60))}:${wPad(s % 60)}`;
    el.querySelector('[data-wmode]').textContent = wTimer.mode === 'focus' ? 'Lernen' : 'Pause';
    el.querySelector('[data-wgo]').textContent = wTimer.end ? 'Pause' : left < total ? 'Weiter' : 'Start';
    const p = el.querySelector('.w-ring-p'), C = 2 * Math.PI * 44;
    p.style.strokeDasharray = C;
    p.style.strokeDashoffset = C * (left / total);
    el.classList.toggle('w-brk', wTimer.mode === 'brk');
    el.classList.toggle('w-run', !!wTimer.end);
  });
}
function wTickClock() {
  const t = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  document.querySelectorAll('[data-wclock]').forEach((el) => { el.textContent = t; });
}
setInterval(() => { wTickClock(); if (wTimer.end) wTickTimer(); }, 1000);

// ---------- Einstellungen: welche Widgets, Reihenfolge, Größe ----------
// Standard: nur die ursprünglichen Kacheln der Startseite – alles Neue schaltet man selbst ein
const W_DEFAULT = [
  ['clock', 'l', 1], ['lesson', 's', 1], ['hwcount', 's', 1], ['examnext', 's', 1], ['changes', 's', 1], ['todocount', 's', 1], ['grade', 's', 1],
  ['today', 'm', 0], ['hwlist', 'm', 0], ['week', 'l', 0], ['exams', 'm', 0], ['notes', 'm', 0], ['schoolout', 's', 0],
  ['tasks', 'm', 0], ['memo', 'm', 0], ['timer', 's', 0], ['holiday', 's', 0]
];
const W_CLASSIC = new Set(['clock', 'lesson', 'hwcount', 'examnext', 'changes', 'todocount', 'grade']);
function wConfig() {
  const saved = store.get('widgets', null);
  let list = Array.isArray(saved) ? saved.filter((w) => WIDGETS[w.id]) : W_DEFAULT.map(([id, size, on]) => ({ id, size, on: !!on }));
  // 11.17.0 hatte alle neuen Widgets gleich eingeschaltet – einmalig zurück auf die ursprünglichen
  if (Array.isArray(saved) && !store.get('widgetsV2', false)) {
    list.forEach((w) => { if (!W_CLASSIC.has(w.id)) w.on = false; });
    const rank = (id) => W_DEFAULT.findIndex((d) => d[0] === id);
    list.sort((a, c) => rank(a.id) - rank(c.id));
    store.set('widgets', list);
  }
  store.set('widgetsV2', true);
  // neue Widgets aus späteren Versionen hinten (ausgeschaltet) anhängen
  for (const [id, size] of W_DEFAULT) if (!list.some((w) => w.id === id)) list.push({ id, size, on: false });
  list.forEach((w) => { if (!WIDGETS[w.id].sizes.includes(w.size)) w.size = WIDGETS[w.id].sizes[0]; });
  return list;
}
let wCfg = wConfig();
function wSave() { store.set('widgets', wCfg); wRender(); renderWidgetSettings(); }

// ---------- Startseite aufbauen ----------
function wVisible(w) { return w.on && (!WIDGETS[w.id].untis || wHasUntis()); }
function wRender() {
  const box = $('#widgets');
  if (!box) return;
  box.innerHTML = '';
  const shown = wCfg.filter(wVisible);
  box.dataset.ids = shown.map((w) => w.id).join();
  if (!shown.length) box.innerHTML = '<div class="card w-none muted">Keine Widgets eingeschaltet – tippe unten auf „Startseite anpassen“.</div>';
  for (const w of shown) {
    const def = WIDGETS[w.id];
    const el = document.createElement('section');
    el.className = `card w w-${w.size}${def.plain ? ' w-plain' : ''}${def.go ? ' w-go' : ''}`;
    el.dataset.w = w.id;
    el.dataset.size = w.size;
    if (!def.plain) el.innerHTML = `<header class="w-head">${W_ICONS[def.icon] || ''}<span class="w-title"></span></header>`;
    const body = document.createElement('div');
    body.className = 'w-body';
    el.append(body);
    if (def.go) el.addEventListener('click', (e) => { if (!e.target.closest('button, input, textarea, select, a, form')) showView(def.go); });
    box.append(el);
    wFill(el, w);
  }
}
function wFill(el, w) {
  const def = WIDGETS[w.id];
  const t = el.querySelector('.w-title');
  if (t) t.textContent = def.title ? def.title() : def.name;
  try {
    const r = def.render(el.querySelector('.w-body'), w.size, el);
    if (r && r.catch) r.catch((err) => console.error(err));
  } catch (err) { console.error('Widget', w.id, err); el.querySelector('.w-body').innerHTML = '<p class="muted w-empty">Konnte nicht geladen werden</p>'; }
}
// Inhalte auffrischen (ohne in ein Feld zu funken, in dem gerade geschrieben wird)
function wRefresh(only, force) {
  if (!$('#widgets') || document.body.dataset.view !== 'home') return;
  const shownIds = wCfg.filter(wVisible).map((w) => w.id).join();
  if ($('#widgets').dataset.ids !== shownIds) { $('#widgets').dataset.ids = shownIds; return wRender(); }
  for (const w of wCfg) {
    if (only && w.id !== only) continue;
    const el = document.querySelector(`#widgets [data-w="${w.id}"]`);
    if (!el) continue;
    if (!force && el.contains(document.activeElement) && document.activeElement !== document.body) continue;
    if (!force && (w.id === 'memo' || w.id === 'holiday' && el.querySelector('form'))) continue;
    // angefangener Text in einem Eingabefeld geht beim Auffrischen nie verloren
    if (!force && [...el.querySelectorAll('input')].some((i) => i.value)) continue;
    wFill(el, w);
  }
}
// abgehakte Einträge verschwinden erst beim nächsten Öffnen der Startseite
function wForgetDone() { todos.forEach((t) => { delete t._wDone; }); }

// Bestehende Auffrischer der App mitnutzen: Stundenplan, Prüfungen, Aufgaben, Noten.
// Funktions-Deklarationen sind globale Bindungen – überschreiben trifft alle Aufrufer.
{
  const ruh = renderUntisHome; renderUntisHome = function () { ruh(); wRefresh(); };
  const reh = renderExamsHome; renderExamsHome = function () { reh(); wRefresh(); };
  const ust = updateStats; updateStats = function () { ust(); wRefresh(); };
}
window.addEventListener('viewchange', (e) => { if (e.detail === 'home') { wForgetDone(); $('#widgets').dataset.ids = ''; wRefresh(); } });
setInterval(() => { if (!document.hidden) wRefresh(); }, 30e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden) wRefresh(); });
$('#w-customize').addEventListener('click', () => {
  showView('settings');
  setTimeout(() => { const s = $('#widget-settings'); if (s) s.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60);
});

// ---------- Einstellungen ----------
const W_SIZE_NAME = { s: 'Klein', m: 'Mittel', l: 'Breit' };
function renderWidgetSettings() {
  const box = $('#widget-settings');
  if (!box) return;
  box.innerHTML = '<h3 class="set-title">Startseite</h3><p class="muted small-text set-note w-set-intro">Schalte Widgets ein oder aus, ändere die Reihenfolge mit ↑ ↓ und wähle die Größe.</p><div class="list-group w-set"></div>' +
    '<div class="w-set-foot"><button type="button" class="btn small" id="w-reset">Standard wiederherstellen</button></div>';
  const list = box.querySelector('.w-set');
  wCfg.forEach((w, i) => {
    const def = WIDGETS[w.id];
    const row = document.createElement('div');
    row.className = 'w-row' + (w.on ? '' : ' off');
    row.innerHTML = `<label class="switch"><input type="checkbox"${w.on ? ' checked' : ''} aria-label="${wEsc(def.name)} anzeigen"><span></span></label>` +
      `<span class="w-row-ico">${W_ICONS[def.icon] || ''}</span><span class="w-row-t"><b>${wEsc(def.name)}</b><small>${wEsc(def.desc)}${def.untis && !wHasUntis() ? ' · <i>nur mit Untis</i>' : ''}</small></span>` +
      (def.sizes.length > 1 ? `<div class="segmented small-seg w-sizes">${def.sizes.map((s) => `<button type="button" data-s="${s}" class="${w.size === s ? 'active' : ''}">${W_SIZE_NAME[s]}</button>`).join('')}</div>` : `<span class="w-size-one muted">${W_SIZE_NAME[def.sizes[0]]}</span>`) +
      `<span class="w-move"><button type="button" class="gn-btn" data-mv="-1" aria-label="Nach oben"${i === 0 ? ' disabled' : ''}>↑</button><button type="button" class="gn-btn" data-mv="1" aria-label="Nach unten"${i === wCfg.length - 1 ? ' disabled' : ''}>↓</button></span>`;
    row.querySelector('input').addEventListener('change', (e) => { w.on = e.target.checked; wSave(); });
    row.querySelectorAll('[data-s]').forEach((b) => b.addEventListener('click', () => { w.size = b.dataset.s; wSave(); }));
    row.querySelectorAll('[data-mv]').forEach((b) => b.addEventListener('click', () => {
      const j = i + Number(b.dataset.mv);
      if (j < 0 || j >= wCfg.length) return;
      [wCfg[i], wCfg[j]] = [wCfg[j], wCfg[i]];
      wSave();
      const again = $('#widget-settings').querySelectorAll('.w-row')[j];
      if (again) again.querySelector(`[data-mv="${b.dataset.mv}"]`)?.focus();
    }));
    list.append(row);
  });
  box.querySelector('#w-reset').addEventListener('click', () => {
    if (!confirm('Startseite auf die Standard-Widgets zurücksetzen?')) return;
    store.set('widgets', null);
    wCfg = wConfig();
    wSave();
  });
}
window.addEventListener('viewchange', (e) => { if (e.detail === 'settings') renderWidgetSettings(); });

wRender();
renderWidgetSettings();
