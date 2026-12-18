"""Orbit-Pakete: Notizen als .orbit-Datei über einen Code weitergeben (einmal, mehrmals oder dauerhaft).

Die App verschlüsselt das Paket auf dem Gerät mit einem Schlüssel, der aus dem Code abgeleitet ist.
Der Server bekommt den Code nie zu sehen – nur eine daraus abgeleitete Kennung („id“) und die
verschlüsselten Bytes. Titel, Inhalt und Absendername kann er nicht lesen.

Arten:      once  – der erste, der es holt, bekommt es; danach ist es weg
            multi – so oft wie angegeben (2–100)
            perm  – dauerhaft, bis der Absender es beendet; Empfänger bekommen neue Versionen
Absicherung: none – Code genügt
            pin  – zusätzlich ein 2-stelliger Bestätigungscode (nach 5 falschen Versuchen gesperrt)
            ask  – der Absender bekommt eine Anfrage und muss erlauben (beide sehen dieselbe 2-stellige Zahl)

Endpunkte (unter /api/pkg, verwaltet wird mit dem Absender-Schlüssel im Kopf X-Orbit-Owner):
  POST   /<id>                 anlegen  {kind, uses, mode, pin, days, meta}
  PUT    /<id>/data            Inhalt hochladen (Absender; bei perm: neue Version)
  GET    /<id>                 Infos für Empfänger {kind, left, mode, meta, size, ver, …}
  POST   /<id>/claim           {pin?|name?} → {ticket} oder {rid, num} (ask)
  GET    /<id>/claim/<rid>     Stand einer Anfrage → {status, ticket?}
  GET    /<id>/data?ticket=…   verschlüsselter Inhalt (zählt als Abholung)
  GET    /<id>/data?member=…   neue Version (nur perm, wer es schon einmal geholt hat)
  POST   /owner                {items: [{id, o}]} → Stand aller eigenen Pakete (Abholungen, Anfragen)
  POST   /<id>/decide          {rid, ok} (Absender)
  POST   /<id>/unlock          gesperrten Bestätigungscode wieder freigeben (Absender)
  DELETE /<id>                 beenden (Absender)
"""
import hashlib
import json
import os
import re
import secrets
import shutil
import threading
import time

PID = re.compile(r'^[0-9a-f]{32}$')
TOKEN = re.compile(r'^[A-Za-z0-9_-]{16,64}$')
LIMITS = {
    'file': 150 * 1024 * 1024,
    'meta': 8 * 1024,
    'total_bytes': 6 * 1024 ** 3,
    'min_free': 5 * 1024 ** 3,
    'creates_per_hour': 30,          # je IP
    'uploads_per_hour': 60,          # neue Versionen je IP
    'owner_per_10min': 120,          # „Meine Freigaben“-Abfragen je IP
    'looks_per_10min': 60,           # Code-Abfragen je IP (gegen Durchprobieren)
    'pin_tries': 5,
    'requests_open': 20,
    'members': 2000,
    'perm_idle_s': 365 * 86400,      # dauerhaft, aber ein Jahr unbenutzt → weg
}


class PaketError(Exception):
    def __init__(self, status, msg, extra=None):
        super().__init__(msg)
        self.status, self.msg, self.extra = status, msg, extra or {}


def sha(s):
    return hashlib.sha256(('orbit-pkg:' + s).encode()).hexdigest()


class Pakete:
    def __init__(self, root):
        self.root = root
        os.makedirs(root, mode=0o700, exist_ok=True)
        try:
            os.chmod(root, 0o700)
        except OSError:
            pass
        self.lock = threading.Lock()
        self.hits = {}
        self.last_clean = 0
        self.active = set()          # Kennungen, deren Upload gerade läuft – deren .part räumt clean() nie weg

    # ---------- Ablage ----------
    def _meta_path(self, pid):
        if not PID.match(pid or ''):
            raise PaketError(400, 'Ungültiger Code')
        return os.path.join(self.root, pid + '.json')

    def _load(self, pid):
        try:
            with open(self._meta_path(pid), encoding='utf-8') as fh:
                m = json.load(fh)
        except (OSError, ValueError):
            raise PaketError(404, 'Diesen Code gibt es nicht (mehr) – schon abgeholt, abgelaufen oder beendet')
        if m.get('expires') and m['expires'] < time.time():
            self._drop(pid)
            raise PaketError(404, 'Dieser Code ist abgelaufen')
        return m

    def _save(self, m):
        path = self._meta_path(m['id'])
        tmp = path + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as fh:
            json.dump(m, fh, ensure_ascii=False)
        os.replace(tmp, path)

    def _drop(self, pid):
        if not PID.match(pid or ''):           # Zusicherung statt Annahme: nur gültige Kennungen löschen
            return
        for ext in ('.json', '.bin', '.bin.part'):
            try:
                os.remove(os.path.join(self.root, pid + ext))
            except OSError:
                pass

    def _total(self):
        total = 0
        for f in os.listdir(self.root):
            if f.endswith('.bin'):
                try:
                    total += os.path.getsize(os.path.join(self.root, f))
                except OSError:
                    pass
        return total

    def _limit(self, key, n, window, msg):
        now = time.time()
        t = [x for x in self.hits.get(key, []) if x > now - window]
        if len(t) >= n:
            raise PaketError(429, msg)
        self.hits[key] = t + [now]

    def _owner(self, m, owner):
        if not TOKEN.match(owner or '') or not secrets.compare_digest(sha(owner), str(m.get('owner') or '')):
            raise PaketError(403, 'Nur wer das Paket geteilt hat, darf das')

    def clean(self):
        """Abgelaufenes und lange Unbenutztes löschen (höchstens alle 10 Minuten)."""
        now = time.time()
        if now - self.last_clean < 600:
            return
        self.last_clean = now
        for k in [k for k, v in self.hits.items() if not v or v[-1] < now - 3600]:
            del self.hits[k]
        for f in os.listdir(self.root):
            if f.endswith(('.bin', '.part')) and not f.endswith('.json'):
                pid = f.split('.')[0]
                try:
                    old = now - os.path.getmtime(os.path.join(self.root, f)) > 3600
                except OSError:
                    continue
                if old and pid not in self.active and (f.endswith('.part') or not os.path.exists(os.path.join(self.root, pid + '.json'))):
                    try:
                        os.remove(os.path.join(self.root, f))       # verwaist (z. B. Absturz mitten im Hochladen)
                    except OSError:
                        pass
                continue
            if not f.endswith('.json'):
                continue
            pid = f[:-5]
            try:
                with open(os.path.join(self.root, f), encoding='utf-8') as fh:
                    m = json.load(fh)
            except (OSError, ValueError):
                continue
            idle = now - max(m.get('used', 0), m.get('created', 0))
            if (m.get('expires') and m['expires'] < now) or (m.get('kind') == 'perm' and idle > LIMITS['perm_idle_s']) \
                    or (not m.get('size') and now - m.get('created', now) > 3600):      # nie hochgeladen
                self._drop(pid)

    # ---------- Hilfen für Antworten ----------
    @staticmethod
    def _public(m):
        return {'kind': m['kind'], 'left': m.get('left'), 'mode': m['mode'], 'meta': m.get('meta', ''), 'size': m.get('size', 0),
                'ver': m.get('ver', 0), 'created': int(m['created'] * 1000), 'expires': int(m['expires'] * 1000) if m.get('expires') else 0,
                'locked': m.get('bad', 0) >= LIMITS['pin_tries']}

    def _ticket(self, m):
        t = secrets.token_urlsafe(18)
        now = time.time()
        m['tickets'] = {k: v for k, v in (m.get('tickets') or {}).items() if v > now}
        m['tickets'][sha(t)] = now + 1800
        return t

    # ---------- Endpunkte ----------
    def route(self, method, p, query, body, raw_len, read_to, ip, owner):
        q = lambda k: (query.get(k) or [''])[0]
        with self.lock:
            self.clean()
        if p == ['owner'] and method == 'POST':
            with self.lock:
                self._limit(('owner', ip), LIMITS['owner_per_10min'], 600, 'Zu viele Abfragen – bitte in ein paar Minuten nochmal')
            return 200, self.owner_list(body(64 * 1024))
        if not p:
            raise PaketError(404, 'Nicht gefunden')
        pid = p[0]
        if len(p) == 1 and method == 'POST':
            return 201, self.create(pid, body(32 * 1024), ip, owner)
        if len(p) == 1 and method == 'GET':
            return 200, self.info(pid, ip)
        if len(p) == 1 and method == 'DELETE':
            with self.lock:
                self._owner(self._load(pid), owner)
                self._drop(pid)
            return 200, {'ok': True}
        if p[1:] == ['data'] and method == 'PUT':
            return 200, self.upload(pid, owner, raw_len, read_to, ip)
        if p[1:] == ['data'] and method == 'GET':
            return 200, self.download(pid, q('ticket'), q('member'), ip)
        if p[1:] == ['claim'] and method == 'POST':
            return 200, self.claim(pid, body(4 * 1024), ip)
        if len(p) == 3 and p[1] == 'claim' and method == 'GET':
            return 200, self.claim_state(pid, p[2])
        if p[1:] == ['decide'] and method == 'POST':
            return 200, self.decide(pid, owner, body(4 * 1024))
        if p[1:] == ['unlock'] and method == 'POST':
            with self.lock:
                m = self._load(pid)
                self._owner(m, owner)
                m['bad'] = 0
                self._save(m)
            return 200, {'ok': True}
        raise PaketError(404, 'Nicht gefunden')

    def create(self, pid, b, ip, owner):
        if not TOKEN.match(owner or ''):
            raise PaketError(400, 'Absender-Schlüssel fehlt')
        kind, mode = b.get('kind'), b.get('mode')
        if kind not in ('once', 'multi', 'perm') or mode not in ('none', 'pin', 'ask'):
            raise PaketError(400, 'Art oder Absicherung ungültig')
        uses = b.get('uses')
        left = 1 if kind == 'once' else None if kind == 'perm' else uses if isinstance(uses, int) and 2 <= uses <= 100 else None
        if kind == 'multi' and left is None:
            raise PaketError(400, 'Wie oft? (2–100)')
        pin = str(b.get('pin') or '')
        if mode == 'pin' and not re.match(r'^\d{2}$', pin):
            raise PaketError(400, 'Der Bestätigungscode muss 2 Ziffern haben')
        days = b.get('days')
        days = days if isinstance(days, int) and 1 <= days <= 90 else 7
        meta = b.get('meta')
        if not isinstance(meta, str) or len(meta) > LIMITS['meta']:
            raise PaketError(400, 'Beschreibung fehlt oder ist zu groß')
        now = time.time()
        with self.lock:
            self._limit(('create', ip), LIMITS['creates_per_hour'], 3600, 'Zu viele Freigaben in kurzer Zeit – bitte später nochmal')
            if os.path.exists(self._meta_path(pid)):
                raise PaketError(409, 'Diesen Code gibt es schon – bitte nochmal versuchen')
            self._save({'id': pid, 'owner': sha(owner), 'kind': kind, 'mode': mode, 'pin': pin if mode == 'pin' else '', 'left': left,
                        'meta': meta, 'created': now, 'expires': 0 if kind == 'perm' else now + days * 86400, 'ver': 0, 'size': 0,
                        'bad': 0, 'downloads': 0, 'requests': [], 'tickets': {}, 'members': [], 'used': now})
        return {'ok': True}

    def _room(self, n, replacing=0):
        if self._total() - replacing + n > LIMITS['total_bytes'] or shutil.disk_usage(self.root).free - n < LIMITS['min_free']:
            raise PaketError(507, 'Auf dem Server ist gerade kein Platz')

    def upload(self, pid, owner, raw_len, read_to, ip):
        with self.lock:
            m = self._load(pid)
            self._owner(m, owner)
            self._limit(('upload', ip), LIMITS['uploads_per_hour'], 3600, 'Zu viele Uploads in kurzer Zeit – bitte später nochmal')
        if raw_len is not None and raw_len > LIMITS['file']:
            raise PaketError(413, 'Zu groß (höchstens 150 MB)')
        self._room(raw_len or 0, m.get('size', 0))
        path = os.path.join(self.root, pid + '.bin')
        tmp = path + '.part'
        with self.lock:
            self.active.add(pid)
        try:
            with open(tmp, 'wb') as fh:
                size = read_to(fh, LIMITS['file'])
            if not size:
                raise PaketError(400, 'Keine Daten angekommen')
            with self.lock:
                m = self._load(pid)
                # nochmal nach dem Empfang prüfen – bei stückweiser Übertragung (chunked) war die Größe vorher unbekannt
                self._room(size, m.get('size', 0))
                os.replace(tmp, path)
                m['size'] = size
                m['ver'] = m.get('ver', 0) + 1
                m['meta'] = m.get('meta', '')
                self._save(m)
        finally:
            with self.lock:
                self.active.discard(pid)
            try:
                os.remove(tmp)
            except OSError:
                pass
        return {'ok': True, 'ver': m['ver']}

    def info(self, pid, ip):
        with self.lock:
            self._limit(('look', ip), LIMITS['looks_per_10min'], 600, 'Zu viele Versuche – bitte in ein paar Minuten nochmal')
            m = self._load(pid)
            if not m.get('size'):
                raise PaketError(404, 'Das Paket wird gerade noch hochgeladen – gleich nochmal versuchen')
            if m['left'] is not None and m['left'] <= 0:
                raise PaketError(410, 'Dieses Paket wurde schon abgeholt')
            return self._public(m)

    def claim(self, pid, b, ip):
        with self.lock:
            self._limit(('look', ip), LIMITS['looks_per_10min'], 600, 'Zu viele Versuche – bitte in ein paar Minuten nochmal')
            m = self._load(pid)
            if m['left'] is not None and m['left'] <= 0:
                raise PaketError(410, 'Dieses Paket wurde schon abgeholt')
            if m['mode'] == 'pin':
                if m.get('bad', 0) >= LIMITS['pin_tries']:
                    raise PaketError(423, 'Zu viele falsche Bestätigungscodes – der Absender muss es wieder freigeben')
                if not secrets.compare_digest(str(b.get('pin') or ''), m['pin']):
                    m['bad'] = m.get('bad', 0) + 1
                    self._save(m)
                    left = LIMITS['pin_tries'] - m['bad']
                    raise PaketError(403, f'Bestätigungscode falsch – noch {left} Versuch{"e" if left != 1 else ""}' if left else
                                     'Bestätigungscode falsch – jetzt gesperrt, bis der Absender es wieder freigibt', {'tries': left})
            if m['mode'] == 'ask':
                name = re.sub(r'[\x00-\x1f<>]', '', str(b.get('name') or '').strip())[:40] or 'Jemand'
                open_reqs = [r for r in m['requests'] if r['status'] == 'wait']
                if len(open_reqs) >= LIMITS['requests_open']:
                    raise PaketError(429, 'Zu viele offene Anfragen – bitte später nochmal')
                rid = secrets.token_urlsafe(12)
                num = f'{secrets.randbelow(90) + 10}'
                m['requests'] = [r for r in m['requests'] if time.time() - r['at'] < 86400][-50:] + \
                    [{'rid': sha(rid), 'name': name, 'num': num, 'status': 'wait', 'at': time.time(), 'ticket': ''}]
                self._save(m)
                return {'rid': rid, 'num': num, 'status': 'wait'}
            out = {'ticket': self._ticket(m)}
            m['bad'] = 0
            self._save(m)
            return out

    def claim_state(self, pid, rid):
        with self.lock:
            m = self._load(pid)
            r = next((r for r in m['requests'] if r['rid'] == sha(rid or '')), None)
            if not r:
                raise PaketError(404, 'Anfrage nicht gefunden')
            if r['status'] == 'ok' and not r.get('done'):
                r['done'] = True
                t = self._ticket(m)
                self._save(m)
                return {'status': 'ok', 'ticket': t}
            return {'status': r['status'] if not r.get('done') else 'ok-used'}

    def decide(self, pid, owner, b):
        with self.lock:
            m = self._load(pid)
            self._owner(m, owner)
            rid = str(b.get('rid') or '')
            r = next((r for r in m['requests'] if r['rid'] == rid), None)
            if not r or r['status'] != 'wait':
                raise PaketError(404, 'Anfrage nicht (mehr) offen')
            r['status'] = 'ok' if b.get('ok') else 'no'
            self._save(m)
        return {'ok': True}

    def download(self, pid, ticket, member, ip):
        from inbox import FileOut  # gleiche stückweise Antwort wie beim Datei-Eingang
        with self.lock:
            m = self._load(pid)
            new_member = ''
            if member:
                if m['kind'] != 'perm' or sha(member) not in m.get('members', []):
                    raise PaketError(403, 'Keine Berechtigung (mehr) für neue Versionen')
            else:
                if not ticket or m.get('tickets', {}).get(sha(ticket), 0) < time.time():
                    raise PaketError(403, 'Abholschein ungültig oder abgelaufen – Code bitte nochmal eingeben')
                if m['left'] is not None and m['left'] <= 0:
                    raise PaketError(410, 'Dieses Paket wurde schon abgeholt')
                del m['tickets'][sha(ticket)]
                m['downloads'] = m.get('downloads', 0) + 1
                if m['left'] is not None:
                    m['left'] -= 1
                if m['kind'] == 'perm' and len(m.get('members', [])) < LIMITS['members']:
                    new_member = secrets.token_urlsafe(18)
                    m['members'] = m.get('members', []) + [sha(new_member)]
            m['used'] = time.time()
            path = os.path.join(self.root, pid + '.bin')
            if not os.path.isfile(path):
                raise PaketError(404, 'Inhalt nicht (mehr) da')
            gone = m['left'] is not None and m['left'] <= 0
            self._save(m)
            out = FileOut(path)
            out.headers = {'X-Orbit-Ver': str(m.get('ver', 0)), **({'X-Orbit-Member': new_member} if new_member else {})}
            if gone:
                out.after = lambda: self._drop(pid)      # einmalig/aufgebraucht: nach dem Senden weg
            return out

    def owner_list(self, b):
        items = b.get('items')
        if not isinstance(items, list) or len(items) > 200:
            raise PaketError(400, 'Ungültige Liste')
        out = {}
        with self.lock:
            for it in items:
                pid, o = str(it.get('id') or ''), str(it.get('o') or '')
                try:
                    m = self._load(pid)
                    self._owner(m, o)
                except PaketError:
                    out[pid] = {'gone': 'Nicht mehr da – abgeholt, abgelaufen oder beendet'}   # verrät nicht, ob es die Kennung gibt
                    continue
                pub = self._public(m)
                pub.update({'downloads': m.get('downloads', 0), 'members': len(m.get('members', [])),
                            'requests': [{'rid': r['rid'], 'name': r['name'], 'num': r['num'], 'at': int(r['at'] * 1000)}
                                         for r in m['requests'] if r['status'] == 'wait' and time.time() - r['at'] < 86400]})
                out[pid] = pub
        return {'items': out}
