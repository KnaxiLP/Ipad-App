#!/usr/bin/env python3
"""Orbit-Klassenserver – für einen Raspberry Pi (oder jeden Rechner mit Python 3.8+).

Speichert Klassen, geteilte Hausaufgaben und Schulaufgaben in EINER JSON-Datei.
Keine Pakete nötig, nur Python. Anleitung: ANLEITUNG.md im selben Ordner.

Einstellungen über Umgebungsvariablen:
  ORBIT_PORT     Port (Standard 8787)
  ORBIT_DATA     Pfad der Datendatei (Standard: orbit-data.json neben diesem Skript)
  ORBIT_ORIGINS  erlaubte App-Adressen, durch Komma getrennt (Standard https://knaxilp.github.io)
"""
import hashlib
import json
import os
import re
import secrets
import shutil
import sys
import threading
import time
from datetime import date

# Ausgaben sofort ins Log (systemd/journalctl), nicht erst gepuffert
try:
    sys.stdout.reconfigure(line_buffering=True)
except AttributeError:
    pass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

VERSION = 1
HERE = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get('ORBIT_PORT', '8787'))
DATA = os.environ.get('ORBIT_DATA', os.path.join(HERE, 'orbit-data.json'))
ORIGINS = [o.strip().rstrip('/') for o in os.environ.get('ORBIT_ORIGINS', 'https://knaxilp.github.io').split(',') if o.strip()]
BACKUPS = os.path.join(os.path.dirname(os.path.abspath(DATA)), 'backups')

LIMITS = {'classes': 300, 'members': 80, 'items': 3000, 'body': 64 * 1024,
          'docs': 3000, 'docs_per_owner': 200, 'doc_body': 2 * 1024 * 1024}
DOC_KINDS = ('kmap', 'cmp')                # geteilte Notiz-Arten: Personenkonstellation, Vergleich
CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'      # ohne 0/O, 1/I
KINDS = ('homework', 'exams')
DAY = re.compile(r'^\d{4}-\d{2}-\d{2}$')
ID = re.compile(r'^[A-Za-z0-9_-]{6,40}$')

lock = threading.Lock()
acc_lock = threading.Lock()
join_tries = {}          # IP -> [Zeitpunkte] gegen Code-Raten

# Konten (E-Mail + Passwort) – eigene Datei accounts.py, Daten in orbit-accounts.db
try:
    from accounts import Accounts, AccountError
    ACC = Accounts(os.path.join(os.path.dirname(os.path.abspath(DATA)), 'orbit-accounts.db'))
except ImportError:
    ACC = None
# Live-Notizen (livenotes.py) – gemeinsam schreiben, auch ohne Konto (nur mit Link)
try:
    from livenotes import Live, LiveError, LIMITS as LIVE_LIMITS
    LIVE = Live(os.path.join(os.path.dirname(os.path.abspath(DATA)), 'orbit-live.db'))
except ImportError:
    LIVE = None
# Cloud-Sicherung (cloud.py) – nur zusammen mit Konten
try:
    from cloud import Cloud, CloudError
    CLOUD = Cloud(os.path.join(os.path.dirname(os.path.abspath(DATA)), 'orbit-accounts.db'),
                  os.path.join(os.path.dirname(os.path.abspath(DATA)), 'cloud')) if ACC else None
    if CLOUD:
        ACC.on_delete = CLOUD.delete_user
except ImportError:
    CLOUD = None


# Datei-Eingang (inbox.py) – Dateien aus dem iPad-Teilen-Menü per Kurzbefehl
try:
    from inbox import Inbox, InboxError, FileOut
    INBOX = Inbox(os.path.join(os.path.dirname(os.path.abspath(DATA)), 'inbox'))
except ImportError:
    INBOX = None

# Orbit-Pakete (pakete.py) – Notizen per Code weitergeben (einmal, mehrmals, dauerhaft)
try:
    from pakete import Pakete, PaketError
    PAKETE = Pakete(os.path.join(os.path.dirname(os.path.abspath(DATA)), 'pakete')) if INBOX else None
except ImportError:
    PAKETE = None


def now_ms():
    return int(time.time() * 1000)


def sha(s):
    return hashlib.sha256(s.encode()).hexdigest()


# ---------- Die Daten-Datei ----------
def load():
    if not os.path.exists(DATA):
        return {'version': VERSION, 'classes': {}}
    with open(DATA, encoding='utf-8') as f:
        return json.load(f)


def save(db):
    # erst in eine Hilfsdatei schreiben, dann austauschen – so ist die Datei nie halb geschrieben
    tmp = DATA + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(db, f, ensure_ascii=False, separators=(',', ':'))
    os.replace(tmp, DATA)
    # einmal am Tag eine Sicherung, die letzten 14 bleiben
    os.makedirs(BACKUPS, exist_ok=True)
    today = os.path.join(BACKUPS, f'orbit-data-{date.today().isoformat()}.json')
    if not os.path.exists(today):
        shutil.copyfile(DATA, today)
        old = sorted(f for f in os.listdir(BACKUPS) if f.startswith('orbit-data-'))
        for f in old[:-14]:
            os.remove(os.path.join(BACKUPS, f))


db = load()
db.setdefault('docs', {})


# ---------- Prüfen der Eingaben ----------
class ApiError(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status, self.msg = status, msg


def text(v, n, required=True):
    v = (v or '').strip() if isinstance(v, str) else ''
    if required and not v:
        raise ApiError(400, 'Pflichtfeld fehlt')
    return v[:n]


def day(v):
    if not isinstance(v, str) or not DAY.match(v):
        raise ApiError(400, 'Datum ungültig')
    return v


def new_code():
    used = {c['code'] for c in db['classes'].values()}
    while True:
        c = ''.join(secrets.choice(CODE_CHARS) for _ in range(6))
        if c not in used:
            return c


def member_in(body):
    m = body.get('member') or {}
    mid, token = m.get('id'), m.get('token')
    if not (isinstance(mid, str) and ID.match(mid) and isinstance(token, str) and len(token) >= 20):
        raise ApiError(400, 'Gerätekennung fehlt')
    return mid, token, text(m.get('name'), 40)


def clean_item(kind, body):
    if kind == 'homework':
        return {'su': text(body.get('su'), 20), 'suLong': text(body.get('suLong'), 40, False),
                'text': text(body.get('text'), 500), 'due': day(body.get('due')),
                'assigned': day(body.get('assigned')) if body.get('assigned') else None}
    return {'su': text(body.get('su'), 20), 'suLong': text(body.get('suLong'), 40, False),
            'kind': text(body.get('kind'), 30), 'title': text(body.get('title'), 80, False),
            'date': day(body.get('date')), 'topics': text(body.get('topics'), 2000, False)}


def public_class(c, mid):
    return {'id': c['id'], 'name': c['name'], 'code': c['code'], 'created': c['created'],
            'role': c['members'][mid]['role'],
            'members': sorted(({'id': k, 'name': m['name'], 'role': m['role']} for k, m in c['members'].items()),
                              key=lambda m: (m['role'] != 'owner', m['name'].lower()))}


def purge(c):
    # gelöschte Einträge nach 60 Tagen endgültig entfernen
    old = now_ms() - 60 * 86400000
    for kind in KINDS:
        for iid in [k for k, it in c[kind].items() if it.get('deleted') and it['updated'] < old]:
            del c[kind][iid]


# ---------- Anfragen ----------
class Handler(BaseHTTPRequestHandler):
    server_version = 'Orbit'
    timeout = 30            # langsame/hängende Verbindungen nicht ewig offen halten

    def client_ip(self):
        # Nur wenn die Anfrage vom eigenen Tunnel auf diesem Rechner kommt (Tailscale/Cloudflare),
        # zählt die weitergereichte Adresse – sonst könnte jeder sie fälschen und Sperren umgehen.
        peer = self.client_address[0]
        if peer in ('127.0.0.1', '::1'):
            cf = (self.headers.get('CF-Connecting-IP') or '').strip()     # Cloudflare-Tunnel: echte Besucher-IP
            if cf:
                return cf
            fwd = (self.headers.get('X-Forwarded-For') or '').split(',')[-1].strip()
            return fwd or peer
        return peer

    def log_message(self, fmt, *args):   # keine Zugangsdaten ins Log
        pass

    def cors(self):
        origin = (self.headers.get('Origin') or '').rstrip('/')
        if origin in ORIGINS:
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Vary', 'Origin')
            self.send_header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
            self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-Orbit-Member, X-Orbit-Token, X-Orbit-Owner, Authorization')
            self.send_header('Access-Control-Expose-Headers', 'X-Orbit-Ver, X-Orbit-Member')
            self.send_header('Access-Control-Max-Age', '86400')

    def send_body(self, data):
        # in Stücken schicken: Das Zeitlimit (timeout = 30) gilt bei sendall für die GANZE Antwort – große Teile
        # über langsame Verbindungen (Handy) wurden sonst nach 30 s mittendrin abgeschnitten. So gilt es je Stück.
        # 64 KB je Stück: Abbruch erst unter ~2 kB/s (mit 256 KB wären es ~8,5 kB/s gewesen)
        mv = memoryview(data)
        for i in range(0, len(mv), 64 * 1024):
            self.wfile.write(mv[i:i + 64 * 1024])

    def reply(self, status, obj):
        data = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(status)
        self.cors()
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.send_body(data)

    def reply_bytes(self, status, data):
        self.send_response(status)
        self.cors()
        self.send_header('Content-Type', 'application/octet-stream')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.send_body(data)

    def reply_file(self, status, f):
        # große Dateien stückweise schicken, nicht erst komplett in den Speicher laden
        try:
            fh = open(f.path, 'rb')
        except OSError:                      # gerade eben abgeholt/aufgeräumt
            raise ApiError(404, 'Datei nicht (mehr) da')
        with fh:
            size = os.fstat(fh.fileno()).st_size
            self.send_response(status)
            self.cors()
            self.send_header('Content-Type', 'application/octet-stream')
            self.send_header('Content-Length', str(size))
            self.send_header('Cache-Control', 'no-store')
            for k, v in (getattr(f, 'headers', None) or {}).items():
                self.send_header(k, v)
            self.end_headers()
            shutil.copyfileobj(fh, self.wfile, 1024 * 1024)
        after = getattr(f, 'after', None)
        if after:
            after()

    def read_to(self, out, limit):
        # Body stückweise in eine Datei schreiben (Content-Length oder chunked) – gibt die Länge zurück
        n = self.raw_len()
        if n is not None:
            if n > limit:
                raise ApiError(413, 'Zu groß')
            left = n
            while left > 0:
                chunk = self.rfile.read(min(1024 * 1024, left))
                if not chunk:
                    break
                out.write(chunk)
                left -= len(chunk)
            return n - left
        if 'chunked' not in (self.headers.get('Transfer-Encoding') or '').lower():
            return 0
        total = 0
        while True:
            line = self.rfile.readline(100)
            try:
                size = int(line.split(b';')[0].strip(), 16)
            except ValueError:
                raise ApiError(400, 'Ungültige Übertragung')
            if size == 0:
                for _ in range(33):          # evtl. Trailer-Zeilen bis zur Leerzeile – höchstens 32 Trailer + Leerzeile (sonst hielte ein Client den Thread endlos fest)
                    if self.rfile.readline(1000) in (b'\r\n', b'\n', b''):
                        break
                else:
                    raise ApiError(400, 'Ungültige Übertragung')
                return total
            if total + size > limit:
                raise ApiError(413, 'Zu groß')
            left = size
            while left > 0:
                chunk = self.rfile.read(min(1024 * 1024, left))
                if not chunk:
                    raise ApiError(400, 'Übertragung abgebrochen')
                out.write(chunk)
                left -= len(chunk)
            total += size
            self.rfile.readline(100)

    def raw_len(self):
        try:
            return int(self.headers['Content-Length']) if self.headers.get('Content-Length') else None
        except ValueError:
            raise ApiError(400, 'Content-Length ungültig')

    def read_raw(self, limit):
        # Rohdaten lesen – mit Content-Length oder stückweise (chunked, falls ein Tunnel so weiterreicht)
        n = self.raw_len()
        if n is not None:
            if n > limit:
                raise ApiError(413, 'Zu groß')
            return self.rfile.read(n)
        if 'chunked' not in (self.headers.get('Transfer-Encoding') or '').lower():
            return b''
        out = bytearray()
        while True:
            line = self.rfile.readline(100)
            try:
                size = int(line.split(b';')[0].strip(), 16)
            except ValueError:
                raise ApiError(400, 'Ungültige Übertragung')
            if size == 0:
                self.rfile.readline(100)
                return bytes(out)
            if len(out) + size > limit:
                raise ApiError(413, 'Zu groß')
            out += self.rfile.read(size)
            self.rfile.readline(100)

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.end_headers()

    def do_GET(self): self.handle_api('GET')
    def do_POST(self): self.handle_api('POST')
    def do_PUT(self): self.handle_api('PUT')
    def do_DELETE(self): self.handle_api('DELETE')

    def body(self, limit=None):
        try:
            n = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            raise ApiError(400, 'Content-Length ungültig')
        if n > (limit or LIMITS['body']):
            raise ApiError(413, 'Zu groß')
        if not n:
            return {}
        try:
            v = json.loads(self.rfile.read(n))
        except ValueError:
            raise ApiError(400, 'Kein gültiges JSON')
        return v if isinstance(v, dict) else {}

    def auth(self, c):
        mid, token = self.headers.get('X-Orbit-Member', ''), self.headers.get('X-Orbit-Token', '')
        m = c['members'].get(mid)
        if not m or not secrets.compare_digest(m['token'], sha(token)):
            raise ApiError(403, 'Du bist nicht (mehr) in dieser Klasse')
        m['seen'] = now_ms()
        return mid, m

    def handle_api(self, method):
        url = urlparse(self.path)
        parts = [p for p in url.path.split('/') if p]
        try:
            if not parts or parts[0] != 'api':
                raise ApiError(404, 'Nicht gefunden')
            if len(parts) >= 2 and parts[1] == 'inbox':
                if not INBOX:
                    raise ApiError(501, 'Der Datei-Eingang ist auf diesem Server nicht eingerichtet (inbox.py fehlt)')
                try:
                    status, out = INBOX.route(method, parts[2:], parse_qs(url.query), self.raw_len(), self.read_to, self.client_ip())
                except InboxError as e:
                    raise ApiError(e.status, e.msg)
                return self.reply_file(status, out) if isinstance(out, FileOut) else self.reply(status, out)
            if len(parts) >= 2 and parts[1] == 'pkg':
                if not PAKETE:
                    raise ApiError(501, 'Pakete sind auf diesem Server nicht eingerichtet (pakete.py fehlt)')
                try:
                    status, out = PAKETE.route(method, parts[2:], parse_qs(url.query), lambda limit: self.body(limit), self.raw_len(),
                                               self.read_to, self.client_ip(), (self.headers.get('X-Orbit-Owner') or '').strip())
                except PaketError as e:
                    return self.reply(e.status, {'error': e.msg, **e.extra})
                return self.reply_file(status, out) if isinstance(out, FileOut) else self.reply(status, out)
            if len(parts) >= 2 and parts[1] == 'live':
                return self.live_route(method, parts[2:], parse_qs(url.query))
            if parts[1:3] == ['account', 'member']:
                return self.account_member(method)
            if len(parts) >= 2 and parts[1] == 'account':
                if not ACC:
                    raise ApiError(501, 'Konten sind auf diesem Server nicht eingerichtet')
                auth = self.headers.get('Authorization') or ''
                token = auth[7:].strip() if auth.lower().startswith('bearer ') else ''
                try:
                    with acc_lock:
                        status, out = ACC.route(method, parts[2:], lambda: self.body(), token, self.client_ip())
                except AccountError as e:
                    raise ApiError(e.status, e.msg)
                return self.reply(status, out)
            if len(parts) >= 2 and parts[1] == 'cloud':
                if not CLOUD:
                    raise ApiError(501, 'Cloud-Sicherung ist auf diesem Server nicht eingerichtet')
                auth = self.headers.get('Authorization') or ''
                token = auth[7:].strip() if auth.lower().startswith('bearer ') else ''
                try:
                    with acc_lock:
                        user = ACC.user_of(token)
                    status, out = CLOUD.route(method, parts[2:], user, lambda limit: self.body(limit), self.raw_len(), self.read_raw)
                except AccountError as e:
                    raise ApiError(e.status, e.msg)
                except CloudError as e:
                    return self.reply(e.status, {'error': e.msg, **e.extra})
                return self.reply_bytes(status, out) if isinstance(out, bytes) else self.reply(status, out)
            with lock:
                status, out, changed = self.route(method, parts[1:], parse_qs(url.query))
                if changed:
                    save(db)
            self.reply(status, out)
        except ApiError as e:
            self.reply(e.status, {'error': e.msg})
        except Exception as e:      # noqa: BLE001 – Server soll weiterlaufen
            print('Fehler:', repr(e))
            self.reply(500, {'error': 'Serverfehler'})

    # ---------- Live-Notizen ----------
    def live_route(self, method, p, query):
        if not LIVE:
            raise ApiError(501, 'Live-Notizen sind auf diesem Server nicht eingerichtet')
        q = lambda k, d='': (query.get(k) or [d])[0]
        who = (self.headers.get('X-Orbit-Member', ''), self.headers.get('X-Orbit-Token', ''), q('t'))
        try:
            if p == [] and method == 'POST':
                b = self.body()
                mid, mtoken, name = member_in(b)
                return self.reply(201, LIVE.create(mid, mtoken, name, b))
            if not p:
                raise ApiError(404, 'Nicht gefunden')
            did, rest = p[0], p[1:]
            if rest == [] and method == 'GET':
                try:
                    since, wait = int(q('since', '0') or 0), int(q('wait', '0') or 0)
                except ValueError:
                    raise ApiError(400, 'since ungültig')
                return self.reply(200, LIVE.changes(did, who, since, q('cid')[:40], q('name')[:40], max(0, wait)))
            if rest == ['ops'] and method == 'POST':
                return self.reply(200, LIVE.ops(did, who, self.body(LIVE_LIMITS['ops_body'])))
            if len(rest) == 2 and rest[0] == 'blob' and method == 'PUT':
                n = self.raw_len()
                if n is not None and n > LIVE_LIMITS['blob']:
                    raise ApiError(413, 'Seitenbild zu groß')
                return self.reply(200, LIVE.put_blob(did, who, rest[1], self.read_raw(LIVE_LIMITS['blob'])))
            if len(rest) == 2 and rest[0] == 'blob' and method == 'GET':
                return self.reply_bytes(200, LIVE.get_blob(did, who, rest[1]))
            if rest == ['links'] and method == 'POST':
                return self.reply(200, LIVE.links(did, who, self.body().get('which')))
            if rest == [] and method == 'DELETE':
                return self.reply(200, LIVE.delete(did, who))
        except LiveError as e:
            return self.reply(e.status, {'error': e.msg})
        raise ApiError(404, 'Nicht gefunden')

    # ---------- Klassen am Konto ----------
    # Jedes Konto hat EINE Klassen-Kennung (wie sonst ein Gerät). Meldet man sich auf einem Gerät an,
    # das schon eigene Klassen/Einträge/Diagramme hat, wird alles auf die Konto-Kennung übertragen.
    def account_member(self, method):
        if not ACC:
            raise ApiError(501, 'Konten sind auf diesem Server nicht eingerichtet')
        auth = self.headers.get('Authorization') or ''
        token = auth[7:].strip() if auth.lower().startswith('bearer ') else ''
        b = self.body() if method == 'POST' else {}
        with acc_lock:
            try:
                user = ACC.user_of(token)
            except AccountError as e:
                raise ApiError(e.status, e.msg)
            acc = ACC.get_member(user['id'])
            with lock:
                if method == 'GET':
                    out = acc
                    merged = 0
                elif method == 'POST':
                    mid, mtoken, _name = member_in({'member': {**(b.get('member') or {}), 'name': 'x'}})
                    # gehört die Kennung wirklich diesem Gerät? (überall, wo sie vorkommt, muss der Schlüssel passen)
                    for c in db['classes'].values():
                        m = c['members'].get(mid)
                        if m and not secrets.compare_digest(m['token'], sha(mtoken)):
                            raise ApiError(403, 'Gerätekennung passt nicht')
                    for d in db['docs'].values():
                        if d.get('owner') == mid and not secrets.compare_digest(d['ownerToken'], sha(mtoken)):
                            raise ApiError(403, 'Gerätekennung passt nicht')
                    merged = 0
                    if not acc:
                        ACC.set_member(user['id'], mid, mtoken)
                        out = {'id': mid, 'token': mtoken}
                    else:
                        out = acc
                        if acc['id'] != mid:
                            merged = self.merge_member(mid, acc['id'], acc['token'])
                            if merged:
                                save(db)
                else:
                    raise ApiError(404, 'Nicht gefunden')
                classes = [public_class(c, out['id']) for c in db['classes'].values() if out and out['id'] in c['members']]
        self.reply(200, {'member': out, 'classes': classes, 'merged': merged})

    @staticmethod
    def merge_member(old, new, new_token):
        """Mitgliedschaften, Einträge und Diagramme von Kennung old auf new übertragen. Gibt die Zahl der Änderungen zurück."""
        n = 0
        for c in db['classes'].values():
            om = c['members'].pop(old, None)
            if om:
                nm = c['members'].get(new)
                if nm:
                    if om['role'] == 'owner':
                        nm['role'] = 'owner'
                else:
                    c['members'][new] = {**om, 'token': sha(new_token)}
                n += 1
            for kind in KINDS:
                for it in c[kind].values():
                    if it.get('author') == old:
                        it['author'] = new
                        n += 1
        for d in db['docs'].values():
            if d.get('owner') == old:
                d['owner'] = new
                d['ownerToken'] = sha(new_token)
                n += 1
        return n

    def route(self, method, p, query):
        # GET /api/ping
        if p == ['ping']:
            return 200, {'ok': True, 'app': 'Orbit', 'version': VERSION}, False

        # POST /api/classes  – Klasse erstellen
        if p == ['classes'] and method == 'POST':
            b = self.body()
            mid, token, name = member_in(b)
            if len(db['classes']) >= LIMITS['classes']:
                raise ApiError(507, 'Server voll')
            cid = secrets.token_urlsafe(9)
            c = {'id': cid, 'name': text(b.get('name'), 40), 'code': new_code(), 'created': now_ms(),
                 'members': {mid: {'name': name, 'token': sha(token), 'role': 'owner', 'joined': now_ms(), 'seen': now_ms()}},
                 'homework': {}, 'exams': {}}
            db['classes'][cid] = c
            return 201, public_class(c, mid), True

        # POST /api/join  – mit Code beitreten
        if p == ['join'] and method == 'POST':
            # letzter Eintrag = vom eigenen Proxy gesetzt; den ersten könnte jeder selbst mitschicken (Sperre umgehen)
            ip = self.client_ip()
            for k in [k for k, v in join_tries.items() if not v or v[-1] < time.time() - 60]:
                del join_tries[k]          # alte Einträge wegräumen, sonst wächst die Liste ewig
            t = [x for x in join_tries.get(ip, []) if x > time.time() - 60]
            if len(t) >= 10:
                raise ApiError(429, 'Zu viele Versuche – kurz warten')
            join_tries[ip] = t + [time.time()]
            b = self.body()
            mid, token, name = member_in(b)
            code = text(b.get('code'), 10).upper().replace(' ', '').replace('-', '')
            c = next((x for x in db['classes'].values() if x['code'] == code), None)
            if not c:
                raise ApiError(404, 'Code nicht gefunden')
            m = c['members'].get(mid)
            if m and not secrets.compare_digest(m['token'], sha(token)):
                raise ApiError(403, 'Gerätekennung passt nicht')
            if not m:
                if len(c['members']) >= LIMITS['members']:
                    raise ApiError(507, 'Klasse ist voll')
                c['members'][mid] = {'name': name, 'token': sha(token), 'role': 'member', 'joined': now_ms(), 'seen': now_ms()}
            else:
                m['name'] = name
            return 200, public_class(c, mid), True

        # Geteilte Diagramme: /api/docs …
        if p and p[0] == 'docs':
            return self.docs(method, p[1:], query)

        if len(p) < 2 or p[0] != 'classes':
            raise ApiError(404, 'Nicht gefunden')
        c = db['classes'].get(p[1])
        if not c:
            raise ApiError(404, 'Klasse gibt es nicht mehr')
        mid, me = self.auth(c)
        owner = me['role'] == 'owner'
        rest = p[2:]

        # GET /api/classes/:id/sync?since=  – alles seit dem letzten Abgleich
        if rest == ['sync'] and method == 'GET':
            try:
                since = int((query.get('since') or ['0'])[0] or 0)
            except ValueError:
                raise ApiError(400, 'since ungültig')
            out = public_class(c, mid)
            for kind in KINDS:
                out[kind] = [it for it in c[kind].values() if it['updated'] > since]
            out['now'] = now_ms()
            return 200, out, False

        # PUT /api/classes/:id/me  – eigenen Namen ändern
        if rest == ['me'] and method == 'PUT':
            me['name'] = text(self.body().get('name'), 40)
            return 200, public_class(c, mid), True

        # POST /api/classes/:id/leave  – Klasse verlassen
        if rest == ['leave'] and method == 'POST':
            del c['members'][mid]
            if not c['members']:
                del db['classes'][c['id']]
            elif owner and not any(m['role'] == 'owner' for m in c['members'].values()):
                oldest = min(c['members'].values(), key=lambda m: m['joined'])
                oldest['role'] = 'owner'
            return 200, {'ok': True}, True

        # Nur für Ersteller: Code erneuern, Mitglied entfernen, umbenennen
        if rest == ['code'] and method == 'POST':
            if not owner:
                raise ApiError(403, 'Nur der Ersteller')
            c['code'] = new_code()
            return 200, public_class(c, mid), True
        if rest == [] and method == 'PUT':
            if not owner:
                raise ApiError(403, 'Nur der Ersteller')
            c['name'] = text(self.body().get('name'), 40)
            return 200, public_class(c, mid), True
        if len(rest) == 2 and rest[0] == 'members' and method == 'DELETE':
            if not owner or rest[1] == mid:
                raise ApiError(403, 'Nur der Ersteller')
            c['members'].pop(rest[1], None)
            return 200, public_class(c, mid), True

        # Hausaufgaben / Schulaufgaben: anlegen, ändern, löschen
        if rest and rest[0] in KINDS:
            kind = rest[0]
            if len(rest) == 1 and method == 'POST':
                b = self.body()
                iid = b.get('id')
                if not (isinstance(iid, str) and ID.match(iid)):
                    raise ApiError(400, 'ID fehlt')
                if iid in c[kind]:                  # schon da (doppelt gesendet) – einfach zurückgeben
                    return 200, c[kind][iid], False
                if len(c[kind]) >= LIMITS['items']:
                    purge(c)
                    if len(c[kind]) >= LIMITS['items']:
                        raise ApiError(507, 'Zu viele Einträge')
                it = {'id': iid, **clean_item(kind, b), 'author': mid, 'authorName': me['name'],
                      'created': now_ms(), 'updated': now_ms(), 'deleted': False}
                c[kind][iid] = it
                return 201, it, True
            if len(rest) == 2:
                it = c[kind].get(rest[1])
                if not it:
                    raise ApiError(404, 'Eintrag nicht gefunden')
                if it['author'] != mid and not owner:
                    raise ApiError(403, 'Nur wer es eingetragen hat (oder der Ersteller der Klasse)')
                if method == 'PUT':
                    it.update(clean_item(kind, self.body()))
                    it['updated'] = now_ms()
                    return 200, it, True
                if method == 'DELETE':
                    it['deleted'] = True
                    it['updated'] = now_ms()
                    purge(c)
                    return 200, it, True
        raise ApiError(404, 'Nicht gefunden')

    # ---------- Geteilte Diagramme (Konstellation, Vergleich) ----------
    # Jedes Dokument hat zwei geheime Link-Schlüssel: einer nur zum Lesen, einer zum Mitbearbeiten.
    # Gespeichert werden nur Prüfsummen der Schlüssel. Der Ersteller (Gerätekennung) darf alles.
    def doc_role(self, d, query):
        mid, token = self.headers.get('X-Orbit-Member', ''), self.headers.get('X-Orbit-Token', '')
        if mid and mid == d['owner'] and secrets.compare_digest(d['ownerToken'], sha(token)):
            return 'owner'
        t = (query.get('t') or [''])[0]
        if t and secrets.compare_digest(d['edit'], sha(t)):
            return 'edit'
        if t and secrets.compare_digest(d['read'], sha(t)):
            return 'read'
        raise ApiError(403, 'Link ungültig oder Freigabe beendet')

    def docs(self, method, p, query):
        docs = db['docs']
        # POST /api/docs – Diagramm freigeben (gibt beide Link-Schlüssel zurück)
        if p == [] and method == 'POST':
            b = self.body(LIMITS['doc_body'])
            mid, token, name = member_in(b)
            if b.get('kind') not in DOC_KINDS or not isinstance(b.get('data'), dict):
                raise ApiError(400, 'Diagramm fehlt')
            if len(docs) >= LIMITS['docs'] or sum(1 for d in docs.values() if d['owner'] == mid) >= LIMITS['docs_per_owner']:
                raise ApiError(507, 'Zu viele Freigaben')
            did, read, edit = secrets.token_urlsafe(9), secrets.token_urlsafe(18), secrets.token_urlsafe(18)
            docs[did] = {'id': did, 'kind': b['kind'], 'title': text(b.get('title'), 80, False), 'data': b['data'],
                         'owner': mid, 'ownerToken': sha(token), 'ownerName': name, 'read': sha(read), 'edit': sha(edit),
                         'ver': 1, 'created': now_ms(), 'updated': now_ms(), 'by': name}
            return 201, {'id': did, 'read': read, 'edit': edit, 'ver': 1}, True
        if len(p) < 1:
            raise ApiError(404, 'Nicht gefunden')
        d = docs.get(p[0])
        if not d:
            raise ApiError(404, 'Freigabe gibt es nicht (mehr)')
        role = self.doc_role(d, query)
        rest = p[1:]
        # GET /api/docs/:id?t=…[&since=ver] – lesen (mit since: nur wenn neuer)
        if rest == [] and method == 'GET':
            try:
                since = int((query.get('since') or ['0'])[0] or 0)
            except ValueError:
                since = 0
            out = {'id': d['id'], 'kind': d['kind'], 'title': d['title'], 'ver': d['ver'], 'role': role,
                   'ownerName': d['ownerName'], 'updated': d['updated'], 'by': d.get('by', '')}
            if d['ver'] > since:
                out['data'] = d['data']
            return 200, out, False
        # PUT /api/docs/:id?t=… – speichern (nur mit dem Stand, auf dem man gearbeitet hat)
        if rest == [] and method == 'PUT':
            if role == 'read':
                raise ApiError(403, 'Nur zum Lesen freigegeben')
            b = self.body(LIMITS['doc_body'])
            if not isinstance(b.get('data'), dict):
                raise ApiError(400, 'Diagramm fehlt')
            if b.get('ver') != d['ver']:
                return 409, {'error': 'Inzwischen geändert', 'ver': d['ver'], 'data': d['data'], 'title': d['title'], 'by': d.get('by', '')}, False
            d['data'] = b['data']
            if isinstance(b.get('title'), str):
                d['title'] = text(b['title'], 80, False)
            d['ver'] += 1
            d['updated'] = now_ms()
            d['by'] = text(b.get('name'), 40, False)
            return 200, {'ver': d['ver']}, True
        # Nur der Ersteller: Links erneuern (alte werden ungültig) oder Freigabe beenden
        if role != 'owner':
            raise ApiError(403, 'Nur wer freigegeben hat')
        if rest == ['links'] and method == 'POST':
            which = self.body().get('which')
            out = {}
            for k in ('read', 'edit'):
                if which in (k, 'both'):
                    t = secrets.token_urlsafe(18)
                    d[k] = sha(t)
                    out[k] = t
            return 200, out, True
        if rest == [] and method == 'DELETE':
            del docs[d['id']]
            return 200, {'ok': True}, True
        raise ApiError(404, 'Nicht gefunden')


if __name__ == '__main__':
    print(f'Orbit-Server läuft auf Port {PORT} · Daten: {DATA} · erlaubt: {", ".join(ORIGINS)}')
    print('Konten:', 'aus (accounts.py fehlt)' if not ACC else ('an, Mailversand ' + ('bereit' if ACC.mail.ready else 'NICHT eingerichtet (orbit-mail.conf)')))
    print('Cloud-Sicherung:', 'an' if CLOUD else 'aus (cloud.py fehlt)')
    print('Live-Notizen:', 'an' if LIVE else 'aus (livenotes.py fehlt)')
    print('Datei-Eingang:', 'an' if INBOX else 'aus (inbox.py fehlt)')
    print('Pakete (.orbit per Code):', 'an' if PAKETE else 'aus (pakete.py fehlt)')
    ThreadingHTTPServer(('0.0.0.0', PORT), Handler).serve_forever()
