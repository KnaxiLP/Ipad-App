// ---------- Cloud-Sicherung (Etappe 3) ----------
// Sichert Notizen, Seitenbilder (PDF-Seiten) und Einstellungen auf dem eigenen Orbit-Server –
// in Teilen: hochgeladen wird nur, was sich geändert hat. Jede Sicherung ist eine Version, ältere
// bleiben zum Zurückholen.
//
// Ende-zu-Ende: Alles wird auf dem Gerät mit einem zufälligen Hauptschlüssel verschlüsselt
// (AES-GCM). Dieser Schlüssel liegt auf dem Server nur verpackt – einmal mit deinem Passwort,
// einmal mit deinem Wiederherstellungs-Code. Der Server sieht keine Inhalte und keine Titel.
// Normal: unverschlüsselt gespeichert (Übertragung trotzdem über https).
//
// Schutz: Ein (fast) leeres Gerät sichert nie automatisch über eine volle Cloud – dann hält die
// automatische Sicherung an und fragt. Wiederherstellen löscht keine Notizen auf dem Gerät.

const CLOUD_SKIP = new Set(['untisPass', 'accountToken', 'account', 'cloudKey', 'cloudState', 'cloudCache',
  'view', 'currentNote', 'untisCache', 'bannerClosed', 'orbitOutbox', 'orbitPendingCode', 'ppPos', 'tgLast', 'pkOwn', 'pkPending']);
const CLOUD_DEVICE_KEYS = ['untisPass', 'accountToken', 'account', 'cloudKey', 'cloudState', 'cloudCache'];
const PW_ITER = 600000, RC_ITER = 100000;

let cloud = store.get('cloudState', null);      // { uid, mode, on, auto, lastFp, lastAt, lastNotes, held, err }
let cloudBusy = false, cloudProgressText = '';
const cloudKeyRaw = () => store.get('cloudKey', '');
function cloudSave() { store.set('cloudState', cloud); }
function cloudForget() {
  try { CLOUD_DEVICE_KEYS.slice(3).forEach((k) => localStorage.removeItem(k)); } catch {}
  cloud = null;
  cKeys = null;
  renderCloud();
}
const cloudReady = () => !!(account && accToken() && cloud && cloud.on && cloud.uid === account.id && (cloud.mode !== 'e2e' || cloudKeyRaw()));

// ---------- Verschlüsselung ----------
const cTE = new TextEncoder(), cTD = new TextDecoder();
const cHex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const cRand = (n) => crypto.getRandomValues(new Uint8Array(n));
async function cPbkdf(secret, salt, iter) {
  const base = await crypto.subtle.importKey('raw', cTE.encode(secret), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, 256));
}
const cAes = (raw) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
async function cSeal(key, u8) {
  const iv = cRand(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, u8));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return out;
}
async function cOpen(key, u8) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u8.subarray(0, 12) }, key, u8.subarray(12)));
}
async function cWrap(mk, secret, iter) {
  const salt = cRand(16);
  return { salt: bytesToB64(salt), iter, ct: bytesToB64(await cSeal(await cAes(await cPbkdf(secret, salt, iter)), mk)) };
}
async function cUnwrap(w, secret) {   // wirft bei falschem Passwort/Code
  return cOpen(await cAes(await cPbkdf(secret, b64ToBytes(w.salt), w.iter)), b64ToBytes(w.ct));
}
let cKeys = null;
async function cDerive(mkB64) {
  const base = await crypto.subtle.importKey('raw', b64ToBytes(mkB64), 'HKDF', false, ['deriveKey']);
  const d = (info, alg, use) => crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: cTE.encode(info) }, base, alg, false, use);
  return {
    mk: mkB64,
    enc: await d('orbit-cloud-enc', { name: 'AES-GCM', length: 256 }, ['encrypt', 'decrypt']),
    mac: await d('orbit-cloud-id', { name: 'HMAC', hash: 'SHA-256', length: 256 }, ['sign'])
  };
}
async function cloudKeys() {
  if (!cloud || cloud.mode !== 'e2e') return null;
  const mk = cloudKeyRaw();
  if (!mk) throw new Error('Cloud gesperrt – bitte in den Einstellungen entsperren');
  if (!cKeys || cKeys.mk !== mk) cKeys = await cDerive(mk);
  return cKeys;
}
// Prüfwert: passt ein Schlüssel auf dem Gerät zum Schlüsselbund auf dem Server?
async function cCheck(mkB64) { return cHex(await crypto.subtle.sign('HMAC', (await cDerive(mkB64)).mac, cTE.encode('orbit-keycheck'))); }
function cRecoveryCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return [...cRand(24)].map((b) => A[b & 31]).join('').match(/.{4}/g).join('-');
}
const cNormCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// ---------- Teile verpacken ----------
// Klartext eines Teils: 0x00 + JSON, oder 0x01 + rohe Bytes (Seitenbild als JPEG)
const cRep = (k, v) => (v instanceof Uint8Array ? { __u8: bytesToB64(v) } : v);
const cRev = (k, v) => (v && typeof v === 'object' && typeof v.__u8 === 'string' ? b64ToBytes(v.__u8) : v);
function cJson(obj) {
  const j = cTE.encode(JSON.stringify(obj, cRep));
  const u = new Uint8Array(j.length + 1);
  u.set(j, 1);
  return u;
}
function cBlobPlain(data) {
  if (!(data instanceof Uint8Array)) return cJson({ data });
  const u = new Uint8Array(data.length + 1);
  u[0] = 1;
  u.set(data, 1);
  return u;
}
function cRead(plain) {
  if (plain[0] === 1) return { data: plain.slice(1) };
  return JSON.parse(cTD.decode(plain.subarray(1)), cRev);
}
async function cGzip(u8, dir) {
  const s = new Blob([u8]).stream().pipeThrough(dir ? new CompressionStream('gzip') : new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function cObjId(plain) {
  const k = await cloudKeys();
  return cHex(k ? await crypto.subtle.sign('HMAC', k.mac, plain) : await crypto.subtle.digest('SHA-256', plain));
}
async function cPack(plain) {
  // gespeichert: 1 Byte (1 = gzip) + Inhalt; bei Ende-zu-Ende das Ganze verschlüsselt
  let body = plain, flag = 0;
  if (plain[0] === 0 && window.CompressionStream) { try { body = await cGzip(plain, true); flag = 1; } catch {} }
  const u = new Uint8Array(body.length + 1);
  u[0] = flag;
  u.set(body, 1);
  const k = await cloudKeys();
  return k ? cSeal(k.enc, u) : u;
}
async function cUnpack(u8) {
  const k = await cloudKeys();
  let u;
  try { u = k ? await cOpen(k.enc, u8) : u8; } catch { throw new Error('Entschlüsseln fehlgeschlagen – falscher Schlüssel?'); }
  if (u[0] !== 1) return u.slice(1);
  if (!window.DecompressionStream) throw new Error('Dieses Gerät ist zu alt zum Entpacken (iPadOS 16.4 nötig)');
  return cGzip(u.subarray(1), false);
}

// ---------- Server ----------
// Kurze Aussetzer (Handy-Netz, Verbindung bricht mitten in der Antwort ab) werden bis zu 3× still wiederholt –
// aber nur, wo das gefahrlos geht: Lesen, Teile hochladen (gleicher Inhalt = gleiche Kennung) und „was fehlt?“.
const CLOUD_RETRY = (method, path) => method === 'GET' || path.startsWith('/obj/') || path === '/missing';
async function cloudApi(method, path, body, raw) {
  for (let attempt = 0; ; attempt++) {
    try { return await cloudApiOnce(method, path, body, raw); } catch (err) {
      const transient = err.status === 0 || err.status === 502 || err.status === 503 || err.status === 504;
      if (!transient || attempt >= 3 || !CLOUD_RETRY(method, path) || navigator.onLine === false) throw err;
      if (window.dbgLog) dbgLog('NETZ', `Cloud: ${err.message} – nochmal (${attempt + 1}/3)`);
      await new Promise((r) => setTimeout(r, 700 * 2 ** attempt));
    }
  }
}
async function cloudApiOnce(method, path, body, raw) {
  if (!orbitServer) throw new AccError('Kein Server eingetragen', 0);
  let res;
  try {
    res = await fetch(orbitServer.replace(/\/+$/, '') + '/api/cloud' + path, {
      method, cache: 'no-store',
      headers: { Authorization: 'Bearer ' + accToken(), ...(raw ? { 'Content-Type': 'application/octet-stream' } : body ? { 'Content-Type': 'application/json' } : {}) },
      body: raw || (body ? JSON.stringify(body) : undefined)
    });
  } catch {
    throw new AccError(navigator.onLine === false ? 'Kein Internet' : 'Server nicht erreichbar', 0);
  }
  if (res.ok && method === 'GET' && path.startsWith('/obj/')) {
    // die Antwort kann mitten im Herunterladen abreißen („Failed to fetch“) – dann ist das ein Aussetzer, kein Fehler
    const t0 = performance.now(), len = +res.headers.get('Content-Length') || 0;
    try { return new Uint8Array(await res.arrayBuffer()); } catch {
      const mb = len ? ` bei ${(len / 1048576).toFixed(1).replace('.', ',')} MB` : '';
      throw new AccError(`Verbindung beim Herunterladen abgebrochen${mb} nach ${Math.round((performance.now() - t0) / 1000)} s`, 0);
    }
  }
  let data = {};
  try { data = await res.json(); } catch {}
  if (res.status === 401 && accToken()) accSignedOut();
  if (!res.ok) {
    const old = res.status === 501 || (res.status === 404 && path === '');
    const e = new AccError(old ? 'Der Server kennt die Cloud-Sicherung noch nicht (Update nötig)' : data.error || `Fehler ${res.status}`, res.status);
    e.data = data;
    throw e;
  }
  return data;
}
// mehrere gleichzeitig – geht einer schief, hören die anderen auf (statt sinnlos weiterzuladen)
async function cPool(list, n, fn) {
  let i = 0, failed = null;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (i < list.length && !failed) { try { await fn(list[i++]); } catch (err) { failed = failed || err; } }
  }));
  if (failed) throw failed;
}
const cGet = async (o) => cRead(await cUnpack(await cloudApi('GET', '/obj/' + o)));

// ---------- Sichern ----------
function cloudLocal() {
  const out = {};
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
  keys.sort().forEach((k) => { if (!CLOUD_SKIP.has(k) && !k.startsWith('orbitShareLast_')) out[k] = localStorage.getItem(k); });
  return out;
}
function cloudCache() {
  const c = store.get('cloudCache', null);
  return c && c.uid === cloud.uid && c.mode === cloud.mode ? c : { uid: cloud.uid, mode: cloud.mode, map: {} };
}
async function cloudPrepare() {
  await flushAll();
  let notes;
  try { notes = await noteDb.all(); } catch (err) { throw new Error('Notizen nicht lesbar – App schließen und neu öffnen'); }
  const empty = (n) => { try { return typeof isEmpty === 'function' && isEmpty(n); } catch { return false; } };
  notes = notes.filter((n) => n && n.id && !empty(n));     // leere Notizen nicht mitnehmen
  const items = new Map(), mNotes = [], mBlobs = [];
  for (const n of notes) {
    const plain = cJson(n);
    const o = await cObjId(plain);
    items.set(o, { plain });
    mNotes.push({ id: n.id, o, title: String(n.title || '').slice(0, 120), kind: n.kind || '', updated: n.updated || 0 });
  }
  // Seitenbilder ändern sich nie (eigene Kennung je Bild) – Prüfsumme merken statt jedes Mal neu rechnen
  const cache = cloudCache();
  const refs = [...new Set(notes.flatMap((n) => (n.pages || []).map((p) => p && p.bg && p.bg.ref).filter(Boolean)))];
  const used = {};
  for (const ref of refs) {
    let o = cache.map[ref];
    if (!o) {
      const data = await noteDb.blob(ref);
      if (data == null) continue;
      o = await cObjId(cBlobPlain(data));
    }
    used[ref] = o;
    items.set(o, { ref });
    mBlobs.push({ id: ref, o });
  }
  cache.map = used;
  store.set('cloudCache', cache);
  const lplain = cJson(cloudLocal());
  const lo = await cObjId(lplain);
  items.set(lo, { plain: lplain });
  const fp = cHex(await crypto.subtle.digest('SHA-256', cTE.encode(JSON.stringify([mNotes.map((x) => x.o), mBlobs.map((x) => x.o), lo]))));
  return { notes: mNotes, blobs: mBlobs, local: lo, items, fp };
}
async function cloudUpload(prep) {
  const ids = [...prep.items.keys()];
  const { missing } = await cloudApi('POST', '/missing', { ids });
  let done = 0;
  const step = () => { cloudProgressText = `Lädt hoch … ${done}/${missing.length}`; renderCloudStatus(); };
  step();
  await cPool(missing, 3, async (o) => {
    const it = prep.items.get(o);
    const plain = it.plain || cBlobPlain(await noteDb.blob(it.ref));
    await cloudApi('PUT', '/obj/' + o, null, await cPack(plain));
    done++;
    step();
  });
  const mp = cJson({ v: 1, app: 'Orbit', date: new Date().toISOString(), device: accDevice(), notes: prep.notes, blobs: prep.blobs, local: prep.local });
  const mo = await cObjId(mp);
  await cloudApi('PUT', '/obj/' + mo, null, await cPack(mp));
  return cloudApi('POST', '/snap', { manifest: mo, refs: ids, device: accDevice(), notes: prep.notes.length });
}
async function cloudSync(manual = false, force = false) {
  if (cloudBusy) { if (manual) toast('Die Sicherung läuft schon'); return; }
  if (!cloudReady()) return;
  cloudBusy = true;
  cloudProgressText = 'Wird vorbereitet …';
  cloud.lastTry = Date.now();
  renderCloudStatus();
  try {
    const prep = await cloudPrepare();
    if (!manual && !force && prep.fp === cloud.lastFp) { cloud.err = ''; return; }      // nichts geändert
    const info = await cloudApi('GET', '');
    const latest = info.snapshots[0];
    // Schutz vor dem „leeren Gerät“: viel weniger Notizen als die letzte Cloud-Version → anhalten und fragen
    if (!force && latest && latest.notes >= 3 && prep.notes.length < latest.notes / 2) {
      cloud.held = { have: prep.notes.length, cloud: latest.notes, device: latest.device, at: latest.created };
      cloudSave();
      if (manual) cloudDialog('held');
      return;
    }
    await cloudUpload(prep);
    Object.assign(cloud, { lastFp: prep.fp, lastAt: Date.now(), lastNotes: prep.notes.length, held: null, err: '' });
    cloudSave();
    if (manual) toast(`In der Cloud gesichert (${prep.notes.length === 1 ? '1 Notiz' : prep.notes.length + ' Notizen'})`);
  } catch (err) {
    cloud.err = err && err.message ? err.message : 'Fehler';
    cloudSave();
    if (manual) toast('Cloud-Sicherung: ' + cloud.err);
  } finally {
    cloudBusy = false;
    cloudProgressText = '';
    renderCloud();
  }
}

// ---------- Wiederherstellen ----------
async function cloudRestore(snap, asked = false) {
  let man;
  try { man = await cGet(snap.manifest); } catch (err) { return toast('Version nicht lesbar: ' + err.message); }
  const when = new Date(snap.created).toLocaleString('de-DE', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const list = man.notes.map((n) => '– ' + (n.title || '(ohne Titel)')).slice(0, 12).join('\n') + (man.notes.length > 12 ? `\n… und ${man.notes.length - 12} weitere` : '');
  if (!asked && !confirm(`Version vom ${when} (${snap.device || 'Gerät'}) laden?\n\n${man.notes.length} Notizen:\n${list}\n\nNotizen aus der Cloud werden hinzugefügt bzw. ersetzt – deine anderen Notizen auf diesem Gerät bleiben erhalten.\nEinstellungen, Noten, Aufgaben usw. werden durch die aus der Cloud ersetzt.`)) return;
  cloudBusy = true;
  const total = man.notes.length + man.blobs.length + 1;
  let done = 0;
  const step = () => { cloudProgressText = `Lädt herunter … ${done}/${total}`; renderCloudStatus(); cloudDlgProgress(); };
  step();
  try {
    await flushAll();
    // erst alles holen und prüfen, dann schreiben (bricht es unterwegs ab, bleibt das Gerät wie es war)
    const blobs = [], notes = [];
    await cPool(man.blobs, 4, async (b) => { blobs.push({ id: b.id, data: (await cGet(b.o)).data }); done++; step(); });
    await cPool(man.notes, 4, async (m) => { notes.push(await cGet(m.o)); done++; step(); });
    const local = await cGet(man.local);
    done++;
    step();
    // Diagramme/Titel absichern (bei „Normal“ könnte der Server sie verändert haben)
    if (typeof docSafe === 'function') notes.forEach((n) => {
      if (n && (n.kind === 'kmap' || n.kind === 'cmp') && n[n.kind]) n[n.kind] = docSafe(n[n.kind]);
      if (n && typeof n.title === 'string') n.title = docSafe(n.title);
    });
    window.appRestoring = true;
    for (const b of blobs) await noteDb.tx('readwrite', (s) => s.put(b), 'blobs');
    for (const n of notes) if (n && n.id) await noteDb.tx('readwrite', (s) => s.put(n));
    const keep = {};
    CLOUD_DEVICE_KEYS.forEach((k) => { const v = localStorage.getItem(k); if (v !== null) keep[k] = v; });
    // Klassen-Kennung des Kontos behalten (eine alte Version könnte noch die frühere Geräte-Kennung enthalten)
    if (store.get('orbitLinked', '') === account.id) ['orbitMe', 'orbitLinked'].forEach((k) => { keep[k] = localStorage.getItem(k); });
    localStorage.clear();
    for (const [k, v] of Object.entries(local)) if (!CLOUD_SKIP.has(k) && typeof v === 'string') localStorage.setItem(k, v);
    for (const [k, v] of Object.entries(keep)) localStorage.setItem(k, v);
    Object.assign(cloud, { on: true, lastFp: '', held: null, err: '' });
    cloudSave();
  } catch (err) {
    window.appRestoring = false;
    cloudBusy = false;
    cloudProgressText = '';
    renderCloud();
    return toast('Wiederherstellen fehlgeschlagen: ' + (err && err.message ? err.message : 'Fehler'));
  }
  toast(`${man.notes.length} Notizen aus der Cloud geladen`);
  setTimeout(() => location.reload(), 700);
}

// ---------- Einrichten, Entsperren, Passwortwechsel ----------
async function cloudEnable(mode, info) {
  cloud = { uid: account.id, mode, on: false, auto: true, lastFp: '', lastAt: 0, held: null, err: '' };
  cKeys = null;
  cloudSave();
  if (info && info.snapshots.length) return cloudDialog('choose', { info });
  cloud.on = true;
  cloudSave();
  renderCloud();
  cloudSync(true);
}
async function cloudSetup() {
  if (!window.crypto || !crypto.subtle) return toast('Nur über eine sichere Verbindung (https) möglich');
  let info;
  try { info = await cloudApi('GET', ''); } catch (err) { return toast(err.message); }
  const kr = info.keyring;
  if (cloud && cloud.uid && cloud.uid !== account.id) cloudForget();
  if (!kr) {
    if (account.e2e) return cloudDialog('create', { info });
    try { await cloudApi('PUT', '/keys', { keyring: { v: 1, mode: 'normal' } }); } catch (err) { return toast(err.message); }
    return cloudEnable('normal', info);
  }
  if (kr.mode === 'e2e') {
    const mk = cloudKeyRaw();
    if (!mk || (kr.chk && (await cCheck(mk)) !== kr.chk)) return cloudDialog('unlock', { info });
  }
  cloudEnable(kr.mode, info);
}
// nach dem Anmelden: Schlüssel gleich mit dem Passwort auspacken (dann muss man es nicht nochmal eingeben)
async function cloudAfterLogin(pw) {
  if (cloud && cloud.uid && cloud.uid !== account.id) cloudForget();
  const { keyring: kr } = await cloudApi('GET', '');
  if (!kr || kr.mode !== 'e2e') return;
  try { store.set('cloudKey', bytesToB64(await cUnwrap(kr.pw, pw))); return; } catch {}
  // Passwort wurde inzwischen zurückgesetzt, das Gerät hat den Schlüssel aber noch → neu verpacken
  await cloudRewrap(kr, pw);
}
async function cloudRewrap(kr, pw) {
  const mk = cloudKeyRaw();
  if (!mk || !kr.chk || (await cCheck(mk)) !== kr.chk) return false;
  await cloudApi('PUT', '/keys', { replace: true, keyring: { ...kr, pw: await cWrap(b64ToBytes(mk), pw, PW_ITER) } });
  toast('Cloud-Schlüssel mit dem neuen Passwort verknüpft');
  return true;
}
// nach Passwort ändern / zurücksetzen: Schlüssel mit dem neuen Passwort neu verpacken
async function cloudAfterPassword(pw) {
  const { keyring: kr } = await cloudApi('GET', '');
  if (kr && kr.mode === 'e2e') await cloudRewrap(kr, pw);
}
async function cloudCheckPw(pw) {
  await accWithPw(pw, account.email, (s) => accApi('POST', '/check', { password: s }));
}

// ---------- Dialog ----------
let cloudDlg = null, cloudCtx = {};
function cloudDialog(mode, ctx) {
  if (ctx) cloudCtx = ctx;
  if (!cloudDlg) {
    cloudDlg = document.createElement('dialog');
    cloudDlg.id = 'cloud-dialog';
    document.body.append(cloudDlg);
    cloudDlg.addEventListener('submit', (e) => { e.preventDefault(); cloudSubmit(e.target.dataset.mode); });
    cloudDlg.addEventListener('click', cloudDlgClick);
  }
  const pw = (name, label) => pwInput(name, label);
  const foot = (ok, extra = '', cancel = 'Abbrechen') => `<p class="acc-msg danger-text" hidden></p><div class="dlg-actions">${extra}<span class="spacer"></span><button type="button" class="btn" data-cclose>${cancel}</button>${ok ? `<button class="btn primary" type="submit">${ok}</button>` : ''}</div>`;
  const when = (t) => new Date(t).toLocaleString('de-DE', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const size = (b) => (b < 1048576 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(1).replace('.', ',') + ' MB');
  const info = cloudCtx.info;
  const latest = info && info.snapshots && info.snapshots[0];
  const forms = {
    create: '<h3>🔒 Cloud einrichten</h3><p>Deine Notizen werden <b>auf diesem Gerät verschlüsselt</b>, bevor sie zum Server gehen. Niemand außer dir kann sie lesen – auch nicht, wer den Server betreibt.</p>' +
      pw('password', 'Dein Konto-Passwort') + foot('Weiter'),
    code: '<h3>Dein Wiederherstellungs-Code</h3><p>Damit kommst du an deine Cloud-Notizen, wenn du dein Passwort vergisst und kein Gerät mehr angemeldet ist. <b>Ohne Passwort und ohne diesen Code sind die Daten für immer weg</b> – auch wir können sie dann nicht öffnen.</p>' +
      `<div class="cloud-code">${untisEsc(cloudCtx.code || '')}</div>` +
      '<div class="acc-actions"><button type="button" class="btn small" data-ccopy>Kopieren</button><button type="button" class="btn small" data-cfile>Als Datei sichern</button></div>' +
      '<label class="snk-toggle cloud-ack"><input type="checkbox" name="ack"> Ich habe den Code sicher aufbewahrt (z. B. ausgedruckt oder im Passwort-Manager)</label>' + foot('Fertig'),
    unlock: '<h3>🔒 Cloud entsperren</h3><p>Gib dein Konto-Passwort ein, um deine verschlüsselten Cloud-Notizen auf diesem Gerät zu öffnen.</p>' +
      pw('password', 'Passwort') + '<p class="small-text"><a href="#" data-cgo="recover">Passwort zurückgesetzt? Wiederherstellungs-Code verwenden</a></p>' + foot('Entsperren'),
    recover: '<h3>Mit Wiederherstellungs-Code</h3>' +
      '<label class="acc-f"><span>Wiederherstellungs-Code</span><input name="code" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="ABCD-EFGH-…" required class="cloud-code-in"></label>' +
      pw('password', 'Dein jetziges Konto-Passwort') + '<p class="muted small-text">Danach öffnet dein jetziges Passwort die Cloud wieder.</p>' + foot('Entsperren'),
    renew: '<h3>Neuer Wiederherstellungs-Code</h3><p>Der alte Code funktioniert danach nicht mehr.</p>' + pw('password', 'Dein Konto-Passwort') + foot('Neuen Code erstellen'),
    choose: '<h3>In der Cloud liegt schon etwas</h3>' +
      (latest ? `<p>Letzte Sicherung: <b>${when(latest.created)}</b> von ${untisEsc(latest.device || 'einem Gerät')} mit <b>${latest.notes} Notizen</b>.</p>` : '') +
      '<p>Möchtest du sie auf dieses Gerät holen? Deine Notizen hier bleiben dabei erhalten.</p>' +
      '<p class="acc-msg danger-text" hidden></p><div class="dlg-actions cloud-choose"><button type="button" class="btn" data-cclose>Später</button><span class="spacer"></span>' +
      '<button type="button" class="btn" data-cuse>Nur dieses Gerät sichern</button><button type="button" class="btn primary" data-crestore-latest>Auf dieses Gerät holen</button></div>',
    held: '<h3>⚠️ Automatische Sicherung angehalten</h3>' +
      `<p>Auf diesem Gerät ${cloud && cloud.held && cloud.held.have === 1 ? 'ist nur <b>1 Notiz</b>' : `sind nur <b>${cloud && cloud.held ? cloud.held.have : '?'} Notizen</b>`}, in der Cloud zuletzt <b>${cloud && cloud.held ? cloud.held.cloud : '?'}</b>. Damit nichts Wichtiges „weggesichert“ wird, wartet Orbit auf dich.</p>` +
      '<p class="muted small-text">Ältere Versionen bleiben in jedem Fall in der Cloud erhalten.</p>' +
      '<p class="acc-msg danger-text" hidden></p><div class="dlg-actions cloud-choose"><button type="button" class="btn" data-cclose>Später</button><span class="spacer"></span>' +
      '<button type="button" class="btn" data-cforce>Trotzdem sichern</button><button type="button" class="btn primary" data-cgo="versions">Aus der Cloud holen</button></div>',
    versions: '<h3>Versionen</h3><p class="muted small-text cloud-used">Lädt …</p><ul class="cloud-versions"></ul>' + foot('', '', 'Schließen')
  };
  cloudDlg.innerHTML = `<form data-mode="${mode}" novalidate>${forms[mode]}</form>`;
  if (!cloudDlg.open) cloudDlg.showModal();
  const first = cloudDlg.querySelector('input:not([type=checkbox])');
  if (first) setTimeout(() => first.focus(), 50);
  if (mode === 'versions') cloudLoadVersions();
}
function cloudMsg(text) {
  const m = cloudDlg && cloudDlg.querySelector('.acc-msg');
  if (!m) return toast(text);
  m.textContent = text;
  m.hidden = !text;
}
function cloudDlgProgress() {
  const m = cloudDlg && cloudDlg.open && cloudDlg.querySelector('.acc-msg');
  if (m) { m.textContent = cloudProgressText; m.hidden = false; m.classList.remove('danger-text'); }
}
async function cloudLoadVersions() {
  const ul = cloudDlg.querySelector('.cloud-versions'), used = cloudDlg.querySelector('.cloud-used');
  try {
    const info = await cloudApi('GET', '');
    cloudCtx.info = info;
    const mb = (b) => (b < 1048576 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(b < 10485760 ? 1 : 0).replace('.', ',') + ' MB');
    used.textContent = `${info.snapshots.length} Versionen · belegt ${mb(info.used)} von ${mb(info.quota)}` + (cloud && cloud.mode === 'e2e' ? ' · 🔒 Ende-zu-Ende' : '');
    ul.innerHTML = info.snapshots.map((s, i) => {
      const d = new Date(s.created).toLocaleString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      return `<li><div><span><b>${d}</b>${i === 0 ? '<span class="cloud-tag">neueste</span>' : ''}</span><span class="muted small-text">${untisEsc(s.device || 'Gerät')} · ${s.notes === 1 ? '1 Notiz' : s.notes + ' Notizen'} · ${mb(s.size)}</span></div>` +
        `<button type="button" class="btn small" data-crestore="${i}">Ansehen</button></li>`;
    }).join('') || '<li class="muted">Noch keine Version in der Cloud</li>';
  } catch (err) { ul.innerHTML = `<li class="danger-text">${untisEsc(err.message)}</li>`; used.textContent = ''; }
}
async function cloudDlgClick(e) {
  const t = e.target.closest('button, a');
  if (!t) return;
  if (t.matches('a[data-cgo]')) e.preventDefault();
  if (t.dataset.cgo) return cloudDialog(t.dataset.cgo);
  if (t.hasAttribute('data-cclose')) return cloudDlg.close();
  if (t.hasAttribute('data-ccopy')) {
    try { await navigator.clipboard.writeText(cloudCtx.code); toast('Code kopiert'); } catch { toast('Kopieren ging nicht – bitte abschreiben'); }
    return;
  }
  if (t.hasAttribute('data-cfile')) {
    const txt = `Orbit – Wiederherstellungs-Code\n\nKonto: ${account.email}\nCode:  ${cloudCtx.code}\n\nErstellt am ${new Date().toLocaleDateString('de-DE')}. Gut aufbewahren und niemandem geben.\n`;
    return shareFiles([new File([txt], 'Orbit-Wiederherstellungs-Code.txt', { type: 'text/plain' })], 'Orbit-Wiederherstellungs-Code');
  }
  if (t.hasAttribute('data-cuse')) {
    cloud.on = true;
    cloudSave();
    cloudDlg.close();
    renderCloud();
    return cloudSync(true);
  }
  if (t.hasAttribute('data-cforce')) {
    cloudDlg.close();
    return cloudSync(true, true);
  }
  const restore = t.hasAttribute('data-crestore-latest') ? 0 : t.dataset.crestore;
  if (restore !== undefined && cloudCtx.info) {
    const snap = cloudCtx.info.snapshots[+restore];
    if (!snap) return;
    t.disabled = true;
    // Versionsliste: erst ansehen, einzelne Notizen/Bereiche wählen. „Auf dieses Gerät holen“ (neues Gerät): alles.
    if (t.dataset.crestore !== undefined && typeof rpOpen === 'function') {
      try {
        const man = await cGet(snap.manifest);
        cloudDlg.close();
        await rpOpen(rpFromCloud(snap, man));
      } catch (err) { toast('Version nicht lesbar: ' + err.message); }
      t.disabled = false;
      return;
    }
    await cloudRestore(snap);
    t.disabled = false;
  }
}
async function cloudSubmit(mode) {
  const f = cloudDlg.querySelector('form'), v = (n) => (f.elements[n] ? f.elements[n].value : '');
  const btn = f.querySelector('[type=submit]');
  for (const el of f.querySelectorAll('input[required]')) if (!el.value.trim()) return cloudMsg('Bitte alle Felder ausfüllen');
  if (btn) btn.disabled = true;
  cloudMsg('');
  try {
    if (mode === 'create' || mode === 'renew') {
      if (mode === 'renew' && !cloudKeyRaw()) { cloudMsg('Erst die Cloud auf diesem Gerät entsperren'); return; }
      await cloudCheckPw(v('password'));
      const mk = mode === 'renew' ? b64ToBytes(cloudKeyRaw()) : cRand(32);
      const code = cRecoveryCode();
      const kr = mode === 'renew' ? { ...cloudCtx.info.keyring } : { v: 1, mode: 'e2e', pw: await cWrap(mk, v('password'), PW_ITER) };
      kr.rc = await cWrap(mk, cNormCode(code), RC_ITER);
      kr.chk = await cCheck(bytesToB64(mk));
      cloudCtx = { ...cloudCtx, code, mk: bytesToB64(mk), kr, renew: mode === 'renew' };
      cloudDialog('code');
    } else if (mode === 'code') {
      if (!f.elements.ack.checked) { cloudMsg('Bitte bestätige, dass du den Code aufbewahrt hast'); return; }
      await cloudApi('PUT', '/keys', { keyring: cloudCtx.kr, replace: !!cloudCtx.renew });
      store.set('cloudKey', cloudCtx.mk);
      cloudDlg.close();
      if (cloudCtx.renew) { toast('Neuer Wiederherstellungs-Code gilt'); return; }
      cloudEnable('e2e', cloudCtx.info);
    } else if (mode === 'unlock') {
      const kr = cloudCtx.info.keyring;
      let mk;
      try { mk = await cUnwrap(kr.pw, v('password')); } catch {
        cloudMsg('Das Passwort passt nicht zum Cloud-Schlüssel. Hast du es zurückgesetzt? Dann nimm den Wiederherstellungs-Code.');
        return;
      }
      store.set('cloudKey', bytesToB64(mk));
      cloudDlg.close();
      cloudEnable('e2e', cloudCtx.info);
    } else if (mode === 'recover') {
      const kr = cloudCtx.info.keyring;
      let mk;
      try { mk = await cUnwrap(kr.rc, cNormCode(v('code'))); } catch { cloudMsg('Wiederherstellungs-Code falsch'); return; }
      await cloudCheckPw(v('password'));
      await cloudApi('PUT', '/keys', { replace: true, keyring: { ...kr, pw: await cWrap(mk, v('password'), PW_ITER), chk: kr.chk || await cCheck(bytesToB64(mk)) } });
      store.set('cloudKey', bytesToB64(mk));
      cloudDlg.close();
      toast('Cloud entsperrt – ab jetzt wieder mit deinem Passwort');
      cloudEnable('e2e', cloudCtx.info);
    }
  } catch (err) {
    cloudMsg(err && err.message ? err.message : 'Fehler');
  } finally {
    if (btn && btn.isConnected) btn.disabled = false;
  }
}

// ---------- Anzeige in den Einstellungen ----------
function cloudAgo(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'gerade eben';
  if (m < 60) return `vor ${m} Min.`;
  if (m < 24 * 60) return `vor ${Math.round(m / 60)} Std.`;
  return new Date(t).toLocaleString('de-DE', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function cloudStatusText() {
  if (cloudBusy) return cloudProgressText || 'Wird gesichert …';
  if (cloud.held) return '⚠️ Automatik angehalten – tippen';
  if (cloud.err) return '⚠️ ' + cloud.err;
  return cloud.lastAt ? `✓ Gesichert ${cloudAgo(cloud.lastAt)} · ${cloud.lastNotes === 1 ? '1 Notiz' : cloud.lastNotes + ' Notizen'}` : 'Noch nicht gesichert';
}
function renderCloudStatus() {
  const el = $('#cloud-status');
  if (el && cloud) el.textContent = cloudStatusText();
}
function renderCloud() {
  const box = $('#cloud-settings');
  if (!box) return;
  if (!account || !accToken()) { box.innerHTML = ''; return; }
  if (!cloud || !cloud.on || cloud.uid !== account.id) {
    box.innerHTML = '<h3 class="set-title">Cloud-Sicherung</h3><div class="card acc-card">' +
      '<p>Sichert deine <b>Notizen, Ordner und Einstellungen</b> automatisch auf deinem Orbit-Server – mit älteren Versionen zum Zurückholen.' +
      (account.e2e ? ' 🔒 Ende-zu-Ende verschlüsselt: nur du kannst sie lesen.' : '') + '</p>' +
      '<div class="acc-actions"><button type="button" class="btn primary" data-cloud="setup">Cloud-Sicherung einrichten</button></div></div>';
    return;
  }
  const locked = cloud.mode === 'e2e' && !cloudKeyRaw();
  box.innerHTML = '<h3 class="set-title">Cloud-Sicherung</h3><div class="list-group">' +
    (locked ? '<button type="button" class="row set-link" data-cloud="setup"><span>🔒 Gesperrt</span><span class="muted">Entsperren ›</span></button>'
      : `<button type="button" class="row set-link" data-cloud="status"><span>Stand</span><span class="muted" id="cloud-status">${untisEsc(cloudStatusText())}</span></button>`) +
    '<div class="row set-row"><div class="set-label"><span>Automatisch sichern</span><span class="muted small-text">Alle 10 Minuten, wenn sich etwas geändert hat</span></div>' +
    `<label class="switch"><input type="checkbox" id="cloud-auto"${cloud.auto ? ' checked' : ''}><span></span></label></div>` +
    '<button type="button" class="row set-link" data-cloud="versions"><span>Versionen & Wiederherstellen</span><span class="muted">›</span></button>' +
    (cloud.mode === 'e2e' ? '<button type="button" class="row set-link" data-cloud="renew"><span>Neuer Wiederherstellungs-Code</span><span class="muted">›</span></button>' : '') +
    '</div><div class="ut-actions">' +
    `<button type="button" class="btn small primary" data-cloud="now"${cloudBusy || locked ? ' disabled' : ''}>Jetzt sichern</button>` +
    '<button type="button" class="btn small link" data-cloud="off">Auf diesem Gerät ausschalten</button></div>';
  $('#cloud-auto').addEventListener('change', (e) => { cloud.auto = e.target.checked; cloudSave(); });
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest && e.target.closest('[data-cloud]');
  if (!b) return;
  const a = b.dataset.cloud;
  if (a === 'setup') return cloudSetup();
  if (a === 'now') return cloudSync(true);
  if (a === 'status') return cloud.held ? cloudDialog('held', {}) : cloudSync(true);
  if (a === 'versions') return cloudDialog('versions', {});
  if (a === 'renew') {
    try { cloudDialog('renew', { info: await cloudApi('GET', '') }); } catch (err) { toast(err.message); }
    return;
  }
  if (a === 'off') {
    if (!confirm('Cloud-Sicherung auf diesem Gerät ausschalten?\n\nDie Sicherungen in der Cloud bleiben erhalten.')) return;
    cloudForget();
    toast('Cloud-Sicherung auf diesem Gerät aus');
  }
});

// ---------- Automatik ----------
function cloudTick() {
  if (cloudReady() && cloud.auto && !cloud.held && navigator.onLine !== false) cloudSync(false);
}
setTimeout(cloudTick, 20000);
setInterval(cloudTick, 10 * 60 * 1000);
document.addEventListener('visibilitychange', () => {
  // beim Verlassen der App noch schnell sichern (wenn die letzte Runde ein paar Minuten her ist)
  if (document.hidden && cloud && Date.now() - (cloud.lastTry || 0) > 2 * 60 * 1000) cloudTick();
});
window.addEventListener('viewchange', (e) => { if (e.detail === 'settings') renderCloud(); });
renderCloud();
