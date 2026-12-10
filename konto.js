// ---------- Orbit-Konto (E-Mail + Passwort) ----------
// Läuft über den eigenen Orbit-Server (orbitServer, z. B. https://orbit.knaxi.eu) unter /api/account.
// Gespeichert wird auf dem Gerät nur: E-Mail, Name, Verschlüsselungs-Wahl und das Anmelde-Token
// (das Token kommt nie in die Sicherungsdatei).

let account = store.get('account', null);           // { id, email, name, e2e, created }
const accToken = () => store.get('accountToken', '');

// Passwortfeld mit „Einsetzen“ und Anzeigen – auf dem iPad erscheint das Einsetzen-Menü in
// Passwortfeldern nicht immer zuverlässig, deshalb gibt es einen eigenen Knopf dafür.
const PW_EYE = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const PW_EYE_OFF = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.6 10.6 0 0112 5c6.4 0 10 7 10 7a17 17 0 01-3.2 4.1M6.6 6.6A17 17 0 002 12s3.6 7 10 7a9.7 9.7 0 005.4-1.6"/><path d="M9.9 9.9a3 3 0 004.2 4.2"/></svg>';
const PW_PASTE = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4.5V3.5h6v1"/><path d="M9.5 11h5M9.5 15h5"/></svg>';
function pwInput(name, label, ac = 'current-password', attrs = '') {
  const paste = navigator.clipboard && navigator.clipboard.readText
    ? `<button type="button" class="pw-btn" data-pwpaste aria-label="Passwort einsetzen" title="Einsetzen">${PW_PASTE}</button>` : '';
  return `<label class="acc-f"><span>${label}</span><span class="pw-wrap"><input name="${name}" type="password" autocomplete="${ac}" autocapitalize="off" autocorrect="off" spellcheck="false" required ${attrs}>` +
    `${paste}<button type="button" class="pw-btn" data-pweye aria-label="Passwort anzeigen" aria-pressed="false" title="Anzeigen">${PW_EYE}</button></span></label>`;
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-pwpaste], [data-pweye]');
  if (!b) return;
  e.preventDefault();
  const inp = b.closest('.pw-wrap').querySelector('input');
  if (b.hasAttribute('data-pweye')) {
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    b.innerHTML = show ? PW_EYE_OFF : PW_EYE;
    b.setAttribute('aria-pressed', String(show));
    b.setAttribute('aria-label', show ? 'Passwort verbergen' : 'Passwort anzeigen');
    return;
  }
  try {
    const t = (await navigator.clipboard.readText()).replace(/[\r\n]+$/, '');
    if (!t) return toast('Die Zwischenablage ist leer');
    inp.value = t;
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.focus();
  } catch {
    toast('Einsetzen wurde nicht erlaubt – tippe ins Feld und dann auf „Einsetzen“');
  }
});

class AccError extends Error {
  constructor(msg, status) { super(msg); this.status = status; }
}
function accDevice() {
  const ua = navigator.userAgent;
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/Windows/.test(ua)) return 'Windows';
  if (/Mac/.test(ua)) return 'Mac';
  if (/Android/.test(ua)) return 'Android';
  return 'Gerät';
}
async function accApi(method, path, body) {
  if (!orbitServer) throw new AccError('Kein Server eingetragen (Einstellungen → Klassen-Server)', 0);
  let res;
  try {
    res = await fetch(orbitServer.replace(/\/+$/, '') + '/api/account' + path, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(accToken() ? { Authorization: 'Bearer ' + accToken() } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
  } catch {
    throw new AccError(navigator.onLine === false ? 'Kein Internet' : 'Server nicht erreichbar', 0);
  }
  let data = {};
  try { data = await res.json(); } catch {}
  if (res.status === 401 && accToken()) accSignedOut();
  if (!res.ok) throw new AccError(data.error || (res.status === 501 ? 'Der Server kennt noch keine Konten (Update nötig)' : `Fehler ${res.status}`), res.status);
  return data;
}
// Das echte Passwort verlässt das Gerät nie: Der Server bekommt nur einen daraus abgeleiteten Wert.
// So kann auch der Server-Betreiber den Schlüssel der Ende-zu-Ende-Cloud nicht aus dem Passwort
// berechnen (der wird getrennt, mit eigenem Salz, ebenfalls nur auf dem Gerät abgeleitet).
const accTE = new TextEncoder();
async function accHash(pw, email) {
  if (!window.crypto || !crypto.subtle) throw new AccError('Nur über eine sichere Verbindung (https) möglich', 0);
  const base = await crypto.subtle.importKey('raw', accTE.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: accTE.encode('orbit-login:' + String(email || '').trim().toLowerCase()), iterations: 200000 }, base, 256);
  return 'h1$' + [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
// Konten aus 11.4.0 kennen noch das echte Passwort: dann einmal damit versuchen und gleich umstellen
async function accWithPw(pw, email, fn, migrate = true) {
  const h = await accHash(pw, email);
  try { return await fn(h); } catch (err) {
    if (err.status !== 403) throw err;
    let r;
    try { r = await fn(pw); } catch { throw err; }
    if (migrate) await accApi('POST', '/password', { old: pw, new: h }).catch(() => {});
    return r;
  }
}
function accSignedIn(r) {
  store.set('accountToken', r.token);
  account = r.user;
  store.set('account', account);
  renderAccount();
  if (typeof orbitLinkAccount === 'function') orbitLinkAccount();      // Klassen am Konto
}
function accSignedOut() {
  try { localStorage.removeItem('accountToken'); localStorage.removeItem('account'); } catch {}
  account = null;
  renderAccount();
}

// ---------- Anzeige in den Einstellungen ----------
function renderAccount() {
  const box = $('#account-settings');
  if (!box) return;
  if (typeof renderCloud === 'function') setTimeout(renderCloud, 0);
  if (!account || !accToken()) {
    box.innerHTML = '<h3 class="set-title">Orbit-Konto</h3><div class="card acc-card">' +
      '<p><b>Mit einem Konto</b> kannst du dich auf jedem Gerät anmelden. Damit sicherst du deine Notizen auch in der <b>Cloud</b> auf deinem Orbit-Server – mit Versionen zum Zurückholen.</p>' +
      '<div class="acc-actions"><button type="button" class="btn primary" data-acc="register">Konto erstellen</button><button type="button" class="btn" data-acc="login">Anmelden</button></div></div>';
    return;
  }
  const since = new Date(account.created).toLocaleDateString('de-DE');
  box.innerHTML = '<h3 class="set-title">Orbit-Konto</h3><div class="list-group">' +
    `<div class="row"><span>E-Mail</span><span class="muted">${untisEsc(account.email)}</span></div>` +
    `<button type="button" class="row set-link" data-acc="rename"><span>Name</span><span class="muted">${untisEsc(account.name || '–')} ›</span></button>` +
    `<div class="row"><span>Verschlüsselung</span><span class="muted">${account.e2e ? '🔒 Ende-zu-Ende' : 'Normal'}</span></div>` +
    `<div class="row"><span>Konto seit</span><span class="muted">${since}</span></div>` +
    '<button type="button" class="row set-link" data-acc="devices"><span>Angemeldete Geräte</span><span class="muted">›</span></button>' +
    '<button type="button" class="row set-link" data-acc="password"><span>Passwort ändern</span><span class="muted">›</span></button>' +
    '</div><div class="ut-actions"><button type="button" class="btn small" data-acc="logout">Abmelden</button><button type="button" class="btn small link danger-text" data-acc="delete">Konto löschen</button></div>';
}

// ---------- Dialog ----------
let accDlg = null, accEmail = '';
function accDialog(mode) {
  if (!accDlg) {
    accDlg = document.createElement('dialog');
    accDlg.id = 'acc-dialog';
    document.body.append(accDlg);
    accDlg.addEventListener('submit', (e) => { e.preventDefault(); accSubmit(e.target.dataset.mode); });
    accDlg.addEventListener('click', (e) => {
      const b = e.target.closest('[data-accgo]');
      if (b) accDialog(b.dataset.accgo);
      if (e.target.closest('[data-accclose]')) accDlg.close();
      if (e.target.closest('[data-accresend]')) accResend();
    });
  }
  const email = `<label class="acc-f"><span>E-Mail</span><input name="email" type="email" autocomplete="email" autocapitalize="off" spellcheck="false" required value="${untisEsc(accEmail)}"></label>`;
  const pw = (name, label, ac) => pwInput(name, label, ac, 'minlength="8"');
  const code = '<label class="acc-f"><span>Code aus der E-Mail</span><input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" placeholder="123456" required class="acc-code"></label>';
  const foot = (ok, extra = '') => `<p class="acc-msg danger-text" hidden></p><div class="dlg-actions">${extra}<span class="spacer"></span><button type="button" class="btn" data-accclose>Abbrechen</button><button class="btn primary" type="submit">${ok}</button></div>`;
  const forms = {
    login: `<h3>Anmelden</h3>${email}${pw('password', 'Passwort', 'current-password')}` +
      '<p class="small-text"><a href="#" data-accgo="forgot">Passwort vergessen?</a> · <a href="#" data-accgo="register">Neues Konto</a></p>' + foot('Anmelden'),
    register: '<h3>Konto erstellen</h3>' + email +
      '<label class="acc-f"><span>Name</span><input name="name" maxlength="40" autocomplete="given-name" placeholder="Vorname"></label>' +
      pw('password', 'Passwort (mind. 8 Zeichen)', 'new-password') +
      '<fieldset class="acc-e2e"><legend>Deine Notizen in der Cloud</legend>' +
      '<label><input type="radio" name="e2e" value="1" checked> <b>🔒 Ende-zu-Ende verschlüsselt</b><span>Nur du kannst deine Notizen lesen – auch der Server-Betreiber nicht. Passwort vergessen und kein Gerät mehr angemeldet? Dann brauchst du deinen Wiederherstellungs-Code.</span></label>' +
      '<label><input type="radio" name="e2e" value="0"> <b>Normal</b><span>Passwort vergessen? Per E-Mail zurücksetzen, und alles ist wieder da. Der Server-Betreiber könnte die Daten aber theoretisch lesen.</span></label></fieldset>' +
      '<p class="muted small-text">Gespeichert werden deine E-Mail, dein Name und ein Prüfwert deines Passworts – das Passwort selbst verlässt dein Gerät nie. Du kannst das Konto jederzeit löschen.</p>' + foot('Code schicken'),
    verify: `<h3>E-Mail bestätigen</h3><p>Wir haben einen 6-stelligen Code an <b>${untisEsc(accEmail)}</b> geschickt. Schau auch im Spam-Ordner nach.</p>${code}` +
      foot('Bestätigen', '<button type="button" class="btn small link" data-accresend>Neuen Code schicken</button>'),
    forgot: `<h3>Passwort vergessen</h3><p class="muted small-text">Wir schicken dir einen Code an deine E-Mail.</p>${email}` + foot('Code schicken'),
    reset: `<h3>Neues Passwort</h3><p>Code an <b>${untisEsc(accEmail)}</b> geschickt.</p>${code}${pw('password', 'Neues Passwort (mind. 8 Zeichen)', 'new-password')}` +
      '<p class="muted small-text">Bei Ende-zu-Ende-Verschlüsselung: Auf Geräten, auf denen die Cloud schon eingerichtet ist, bleibt alles lesbar. Auf neuen Geräten brauchst du dann deinen Wiederherstellungs-Code.</p>' + foot('Speichern'),
    password: `<h3>Passwort ändern</h3>${pw('old', 'Altes Passwort', 'current-password')}${pw('new', 'Neues Passwort (mind. 8 Zeichen)', 'new-password')}` + foot('Ändern'),
    rename: `<h3>Name</h3><label class="acc-f"><span>Name</span><input name="name" maxlength="40" value="${untisEsc((account && account.name) || '')}"></label>` + foot('Speichern'),
    delete: '<h3>Konto löschen?</h3><p>Dein Konto wird auf dem Server <b>endgültig gelöscht</b> und alle Geräte werden abgemeldet. <b>Deine Cloud-Sicherung wird mitgelöscht.</b> Die Notizen auf diesem Gerät bleiben.</p>' +
      pw('password', 'Zur Sicherheit: dein Passwort', 'current-password') + foot('Endgültig löschen'),
    devices: '<h3>Angemeldete Geräte</h3><ul class="acc-devices"><li class="muted">Lädt …</li></ul><div class="dlg-actions"><span class="spacer"></span><button type="button" class="btn primary" data-accclose>Fertig</button></div>'
  };
  accDlg.innerHTML = `<form data-mode="${mode}" novalidate>${forms[mode]}</form>`;
  if (!accDlg.open) accDlg.showModal();
  const first = accDlg.querySelector('input:not([type=radio])');
  if (first && mode !== 'devices') setTimeout(() => first.focus(), 50);
  if (mode === 'devices') accLoadDevices();
  if (mode === 'delete') accDlg.querySelector('[type=submit]').classList.add('danger');
}
function accMsg(text) {
  const m = accDlg.querySelector('.acc-msg');
  if (!m) return toast(text);
  m.textContent = text;
  m.hidden = !text;
}
async function accSubmit(mode) {
  const f = accDlg.querySelector('form'), v = (n) => (f.elements[n] ? f.elements[n].value : '');
  const btn = f.querySelector('[type=submit]');
  // eigene, verständliche Prüfung statt der Browser-Blasen
  for (const el of f.querySelectorAll('input[required]')) {
    if (!el.value.trim()) return accMsg('Bitte alle Felder ausfüllen');
    if (el.type === 'password' && el.minLength > 0 && el.value.length < el.minLength && el.autocomplete === 'new-password') return accMsg('Passwort: mindestens 8 Zeichen');
  }
  if (v('email')) accEmail = v('email').trim();
  btn.disabled = true;
  accMsg('');
  try {
    if (mode === 'login') {
      try {
        await accWithPw(v('password'), accEmail, async (s) => accSignedIn(await accApi('POST', '/login', { email: accEmail, password: s, device: accDevice() })));
      } catch (err) {
        if (err.status === 409) { accDialog('verify'); return toast(err.message); }
        throw err;
      }
      if (typeof cloudAfterLogin === 'function') await cloudAfterLogin(v('password')).catch(() => {});
      accDlg.close();
      toast(`Angemeldet als ${account.email}`);
    } else if (mode === 'register') {
      await accApi('POST', '/register', { email: accEmail, password: await accHash(v('password'), accEmail), name: v('name').trim() || (orbitMe && orbitMe.name) || '', e2e: v('e2e') === '1' });
      accDialog('verify');
    } else if (mode === 'verify') {
      accSignedIn(await accApi('POST', '/verify', { email: accEmail, code: v('code'), device: accDevice() }));
      accDlg.close();
      toast('E-Mail bestätigt – du bist angemeldet');
    } else if (mode === 'forgot') {
      await accApi('POST', '/reset', { email: accEmail });
      accDialog('reset');
    } else if (mode === 'reset') {
      accSignedIn(await accApi('POST', '/reset/confirm', { email: accEmail, code: v('code'), password: await accHash(v('password'), accEmail), device: accDevice() }));
      if (typeof cloudAfterPassword === 'function') await cloudAfterPassword(v('password')).catch(() => {});
      accDlg.close();
      toast('Neues Passwort gespeichert – andere Geräte wurden abgemeldet');
    } else if (mode === 'password') {
      const nh = await accHash(v('new'), account.email);
      await accWithPw(v('old'), account.email, (s) => accApi('POST', '/password', { old: s, new: nh }), false);
      if (typeof cloudAfterPassword === 'function') await cloudAfterPassword(v('new')).catch(() => {});
      accDlg.close();
      toast('Passwort geändert');
    } else if (mode === 'rename') {
      account = await accApi('PUT', '', { name: v('name').trim() });
      store.set('account', account);
      renderAccount();
      accDlg.close();
    } else if (mode === 'delete') {
      await accWithPw(v('password'), account.email, (s) => accApi('POST', '/delete', { password: s }), false);
      accDlg.close();
      accSignedOut();
      if (typeof cloudForget === 'function') cloudForget();
      store.set('orbitLinked', '');        // Klassen bleiben auf dem Gerät (Kennung gehört jetzt nur noch dem Gerät)
      toast('Konto gelöscht');
    }
  } catch (err) {
    accMsg(err.message);
  } finally {
    if (btn.isConnected) btn.disabled = false;
  }
}
async function accResend() {
  try { await accApi('POST', '/resend', { email: accEmail }); toast('Neuer Code ist unterwegs'); } catch (err) { accMsg(err.message); }
}
async function accLoadDevices() {
  const ul = accDlg.querySelector('.acc-devices');
  try {
    const r = await accApi('GET', '/sessions');
    ul.innerHTML = r.sessions.map((s) => `<li><b>${untisEsc(s.device || 'Gerät')}</b><span class="muted small-text">seit ${new Date(s.created).toLocaleDateString('de-DE')}</span></li>`).join('') || '<li class="muted">Keine</li>';
  } catch (err) { ul.innerHTML = `<li class="danger-text">${untisEsc(err.message)}</li>`; }
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest && e.target.closest('[data-acc]');
  if (!b) return;
  const a = b.dataset.acc;
  if (a === 'logout') {
    if (!confirm('Auf diesem Gerät abmelden?')) return;
    await accApi('POST', '/logout').catch(() => {});
    accSignedOut();
    if (typeof cloudForget === 'function') cloudForget();     // beim Abmelden: Cloud-Schlüssel nicht auf dem Gerät lassen
    return toast('Abgemeldet');
  }
  if (a === 'login' || a === 'register') accEmail = (account && account.email) || accEmail;
  accDialog(a);
});
// Link-Klicks im Dialog („Passwort vergessen?“) nicht als Seitenwechsel
document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#acc-dialog a[data-accgo]')) e.preventDefault(); }, true);

window.addEventListener('viewchange', (e) => {
  if (e.detail !== 'settings') return;
  renderAccount();
  // Stand vom Server holen (z. B. Name auf anderem Gerät geändert, Konto gelöscht)
  if (account && accToken()) accApi('GET', '').then((u) => { account = u; store.set('account', u); renderAccount(); }).catch(() => {});
});
renderAccount();
