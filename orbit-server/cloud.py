"""Orbit-Cloud-Sicherung: Notizen, Seitenbilder und Einstellungen eines Kontos mit Versionen.

Die App zerlegt eine Sicherung in einzelne Teile („Objekte“: eine Notiz, ein Seitenbild, die
Einstellungen) und lädt nur hoch, was der Server noch nicht hat. Eine Version („Snapshot“) ist
nur ein Inhaltsverzeichnis dieser Teile. Bei Ende-zu-Ende-Konten ist ALLES verschlüsselt – der
Server sieht nur Kennungen, Größen, Zeiten und die Zahl der Notizen, nie Inhalte oder Titel.

Ablage: cloud/<Konto>/<xx>/<Objekt-Kennung> neben den übrigen Daten, Verzeichnis in SQLite.
Alte Versionen werden ausgedünnt (die letzten 10, dann je Tag / Woche / Monat eine), und eine
Version mit sehr vielen Notizen bleibt immer, damit ein leeres Gerät nichts „wegsichern“ kann.

Geräte-Abgleich: GET head liefert nur die neueste Version (billig, wird oft abgefragt). POST snap mit
„parent“ wird abgelehnt (409), wenn die neueste Version inzwischen eine andere ist.

Einstellungen: ORBIT_CLOUD_QUOTA_MB (Standard 2048 MB je Konto).
"""
import json
import os
import re
import secrets
import shutil
import sqlite3
import threading
import time

OBJ_ID = re.compile(r'^[0-9a-f]{64}$')
UID = re.compile(r'^u[A-Za-z0-9_-]{4,40}$')
SNAP_ID = re.compile(r'^s[A-Za-z0-9_-]{8,40}$')
QUOTA = int(os.environ.get('ORBIT_CLOUD_QUOTA_MB', '2048')) * 1024 * 1024
OBJ_MAX = 64 * 1024 * 1024          # ein Teil (z. B. eine Notiz mit vielen Bildern) höchstens 64 MB
MIN_FREE = 5 * 1024 ** 3            # Platte nie ganz vollschreiben
MAX_REFS = 50000
SNAPS_PER_HOUR = 120
GC_GRACE = 6 * 3600                 # frisch hochgeladene Teile nicht sofort wegräumen


class CloudError(Exception):
    def __init__(self, status, msg, extra=None):
        super().__init__(msg)
        self.status, self.msg, self.extra = status, msg, extra or {}


def now():
    return int(time.time())


class Cloud:
    def __init__(self, db_path, root):
        self.root = root
        os.makedirs(root, mode=0o700, exist_ok=True)
        os.chmod(root, 0o700)          # nur der Orbit-Dienst darf hineinschauen
        self.lock = threading.Lock()
        self.hits = {}
        self.db = sqlite3.connect(db_path, check_same_thread=False, isolation_level=None, timeout=15)
        self.db.execute('PRAGMA journal_mode=WAL')
        self.db.executescript('''
            CREATE TABLE IF NOT EXISTS cloud_keys (
              user TEXT PRIMARY KEY, keyring TEXT NOT NULL, updated INTEGER NOT NULL,
              history TEXT NOT NULL DEFAULT '[]');
            CREATE TABLE IF NOT EXISTS cloud_objs (
              user TEXT NOT NULL, id TEXT NOT NULL, size INTEGER NOT NULL, created INTEGER NOT NULL,
              PRIMARY KEY (user, id));
            CREATE TABLE IF NOT EXISTS cloud_snaps (
              id TEXT PRIMARY KEY, user TEXT NOT NULL, created INTEGER NOT NULL, device TEXT NOT NULL DEFAULT '',
              notes INTEGER NOT NULL DEFAULT 0, size INTEGER NOT NULL DEFAULT 0, manifest TEXT NOT NULL,
              refs TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS cloud_snaps_user ON cloud_snaps(user, created);
        ''')

    # ---------- Hilfen ----------
    def path(self, uid, oid):
        if not UID.match(uid) or not OBJ_ID.match(oid):
            raise CloudError(400, 'Ungültige Kennung')
        return os.path.join(self.root, uid, oid[:2], oid)

    def used(self, uid):
        return self.db.execute('SELECT COALESCE(SUM(size), 0) FROM cloud_objs WHERE user=?', (uid,)).fetchone()[0]

    def limit(self, key, n, window):
        t = [x for x in self.hits.get(key, []) if x > time.time() - window]
        if len(t) >= n:
            raise CloudError(429, 'Zu viele Sicherungen in kurzer Zeit – bitte später nochmal')
        self.hits[key] = t + [time.time()]

    def keyring(self, uid):
        row = self.db.execute('SELECT keyring FROM cloud_keys WHERE user=?', (uid,)).fetchone()
        return json.loads(row[0]) if row else None

    # ---------- Aktionen ----------
    def info(self, user):
        uid = user['id']
        rows = self.db.execute('SELECT id, created, device, notes, size, manifest FROM cloud_snaps WHERE user=? ORDER BY created DESC, rowid DESC',
                               (uid,)).fetchall()
        return {'keyring': self.keyring(uid), 'used': self.used(uid), 'quota': QUOTA,
                'snapshots': [{'id': r[0], 'created': r[1] * 1000, 'device': r[2], 'notes': r[3], 'size': r[4], 'manifest': r[5]}
                              for r in rows]}

    def latest(self, uid):
        return self.db.execute('SELECT id, created, device, notes, manifest FROM cloud_snaps WHERE user=? ORDER BY created DESC, rowid DESC LIMIT 1',
                               (uid,)).fetchone()

    def head(self, user):
        """Nur die neueste Version – für den Geräte-Abgleich, der oft nachsieht."""
        r = self.latest(user['id'])
        return {'latest': {'id': r[0], 'created': r[1] * 1000, 'device': r[2], 'notes': r[3], 'manifest': r[4]} if r else None}

    def put_keys(self, user, b):
        kr = b.get('keyring')
        if not isinstance(kr, dict) or kr.get('mode') not in ('e2e', 'normal'):
            raise CloudError(400, 'Schlüssel fehlen')
        data = json.dumps(kr, separators=(',', ':'))
        if len(data) > 16 * 1024:
            raise CloudError(413, 'Zu groß')
        row = self.db.execute('SELECT keyring, history FROM cloud_keys WHERE user=?', (user['id'],)).fetchone()
        if row:
            old = json.loads(row[0])
            if not b.get('replace'):
                raise CloudError(409, 'Die Cloud ist schon eingerichtet', {'keyring': old})
            if old.get('mode') != kr.get('mode'):
                raise CloudError(409, 'Die Verschlüsselungsart lässt sich nicht nachträglich ändern', {'keyring': old})
            # die letzten alten Schlüssel aufheben – falls ein Gerät etwas Falsches schickt, ist nichts verloren
            hist = (json.loads(row[1]) + [{'keyring': old, 'until': now()}])[-5:]
            self.db.execute('UPDATE cloud_keys SET keyring=?, updated=?, history=? WHERE user=?',
                            (data, now(), json.dumps(hist), user['id']))
        else:
            self.db.execute('INSERT INTO cloud_keys VALUES (?,?,?,?)', (user['id'], data, now(), '[]'))
        return {'ok': True}

    def missing(self, user, b):
        ids = b.get('ids')
        if not isinstance(ids, list) or len(ids) > MAX_REFS or not all(isinstance(i, str) and OBJ_ID.match(i) for i in ids):
            raise CloudError(400, 'Ungültige Liste')
        have = {r[0] for r in self.db.execute('SELECT id FROM cloud_objs WHERE user=?', (user['id'],))}
        return {'missing': sorted(set(ids) - have)}

    def check_space(self, uid, n):
        if self.used(uid) + n > QUOTA:
            raise CloudError(507, f'Dein Cloud-Speicher ist voll ({QUOTA // (1024 * 1024)} MB)')
        os.makedirs(self.root, exist_ok=True)
        if shutil.disk_usage(self.root).free - n < MIN_FREE:
            raise CloudError(507, 'Der Server hat gerade keinen Platz mehr')

    def put_obj(self, user, oid, n, read):
        uid = user['id']
        dest = self.path(uid, oid)
        if n is not None and n > OBJ_MAX:
            raise CloudError(413, 'Teil zu groß (höchstens 64 MB)')
        with self.lock:
            exists = self.db.execute('SELECT 1 FROM cloud_objs WHERE user=? AND id=?', (uid, oid)).fetchone()
            if not exists:
                self.check_space(uid, n or 0)
        data = read(OBJ_MAX)            # außerhalb der Sperre – das Hochladen kann dauern
        if exists:
            return {'ok': True}
        if not data:
            raise CloudError(400, 'Leer')
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        tmp = dest + '.' + secrets.token_hex(4) + '.tmp'
        with open(tmp, 'wb') as f:
            f.write(data)
        with self.lock:
            self.check_space(uid, len(data))
            os.replace(tmp, dest)
            self.db.execute('INSERT OR REPLACE INTO cloud_objs VALUES (?,?,?,?)', (uid, oid, len(data), now()))
        return {'ok': True}

    def get_obj(self, user, oid):
        dest = self.path(user['id'], oid)
        if not self.db.execute('SELECT 1 FROM cloud_objs WHERE user=? AND id=?', (user['id'], oid)).fetchone():
            raise CloudError(404, 'Nicht gefunden')
        try:
            with open(dest, 'rb') as f:
                return f.read()
        except OSError:
            raise CloudError(404, 'Nicht gefunden')

    def snap(self, user, b):
        uid = user['id']
        man, refs = b.get('manifest'), b.get('refs')
        if not isinstance(man, str) or not OBJ_ID.match(man):
            raise CloudError(400, 'Inhaltsverzeichnis fehlt')
        if not isinstance(refs, list) or len(refs) > MAX_REFS or not all(isinstance(i, str) and OBJ_ID.match(i) for i in refs):
            raise CloudError(400, 'Ungültige Liste')
        notes = b.get('notes') if isinstance(b.get('notes'), int) and 0 <= b.get('notes') < 1000000 else 0
        device = str(b.get('device') or '')[:60]
        need = set(refs) | {man}
        parent = b.get('parent')
        with self.lock:
            # Geräte-Abgleich: Die neue Version baut auf „parent“ auf. Hat inzwischen ein anderes Gerät
            # eine Version hochgeladen, erst abgleichen – sonst gingen dessen Änderungen verloren.
            if isinstance(parent, str):
                r = self.latest(uid)
                if (r[0] if r else '') != parent:
                    raise CloudError(409, 'Inzwischen gibt es eine neuere Version', {'latest': r[0] if r else ''})
            self.limit(('snap', uid), SNAPS_PER_HOUR, 3600)
            sizes = dict(self.db.execute('SELECT id, size FROM cloud_objs WHERE user=?', (uid,)).fetchall())
            miss = sorted(need - set(sizes))
            if miss:
                raise CloudError(400, 'Es fehlen noch Teile', {'missing': miss})
            sid = 's' + secrets.token_urlsafe(12)
            size = sum(sizes[i] for i in need)
            self.db.execute('INSERT INTO cloud_snaps VALUES (?,?,?,?,?,?,?,?)',
                            (sid, uid, now(), device, notes, size, man, json.dumps(sorted(set(refs)))))
            self.prune(uid)
            self.gc(uid)
        return {'id': sid, 'created': now() * 1000, 'size': size}

    def prune(self, uid):
        """Versionen ausdünnen: die neuesten 10, dann je Tag (2 Wochen), je Woche (12 Wochen), je Monat (1 Jahr)."""
        rows = self.db.execute('SELECT id, created, notes FROM cloud_snaps WHERE user=? ORDER BY created DESC', (uid,)).fetchall()
        keep, buckets, t = set(), set(), now()
        for i, (sid, created, _n) in enumerate(rows):
            age = t - created
            lt = time.localtime(created)
            if i < 10:
                keep.add(sid)
                continue
            if age < 14 * 86400:
                b = ('d', time.strftime('%Y-%m-%d', lt))
            elif age < 84 * 86400:
                b = ('w', time.strftime('%G-%V', lt))
            elif age < 365 * 86400:
                b = ('m', time.strftime('%Y-%m', lt))
            else:
                continue
            if b not in buckets:
                buckets.add(b)
                keep.add(sid)
        # Schutz: die Version mit den meisten Notizen der letzten 90 Tage bleibt immer
        recent = [r for r in rows if t - r[1] < 90 * 86400]
        if recent:
            keep.add(max(recent, key=lambda r: (r[2], r[1]))[0])
        drop = [r[0] for r in rows if r[0] not in keep]
        for sid in drop:
            self.db.execute('DELETE FROM cloud_snaps WHERE id=?', (sid,))

    def gc(self, uid):
        """Teile löschen, die keine Version mehr braucht (frisch hochgeladene bleiben ein paar Stunden)."""
        used = set()
        for man, refs in self.db.execute('SELECT manifest, refs FROM cloud_snaps WHERE user=?', (uid,)):
            used.add(man)
            used.update(json.loads(refs))
        old = self.db.execute('SELECT id FROM cloud_objs WHERE user=? AND created < ?', (uid, now() - GC_GRACE)).fetchall()
        for (oid,) in old:
            if oid in used:
                continue
            try:
                os.remove(self.path(uid, oid))
            except OSError:
                pass
            self.db.execute('DELETE FROM cloud_objs WHERE user=? AND id=?', (uid, oid))

    def delete_user(self, uid):
        """Beim Löschen des Kontos: alles weg."""
        with self.lock:
            for t in ('cloud_keys', 'cloud_objs', 'cloud_snaps'):
                self.db.execute(f'DELETE FROM {t} WHERE user=?', (uid,))
            if UID.match(uid):
                shutil.rmtree(os.path.join(self.root, uid), ignore_errors=True)

    # ---------- Weiterleitung ----------
    def route(self, method, p, user, body, raw_len, read_raw):
        """p = Pfad nach /api/cloud. Gibt (status, antwort) zurück; antwort ist dict oder bytes."""
        if method == 'GET' and p == []:
            return 200, self.info(user)
        if method == 'GET' and p == ['head']:
            return 200, self.head(user)
        if method == 'PUT' and p == ['keys']:
            with self.lock:
                return 200, self.put_keys(user, body(32 * 1024))
        if method == 'POST' and p == ['missing']:
            b = body(4 * 1024 * 1024)
            with self.lock:
                return 200, self.missing(user, b)
        if method == 'PUT' and len(p) == 2 and p[0] == 'obj':
            return 200, self.put_obj(user, p[1], raw_len, read_raw)
        if method == 'GET' and len(p) == 2 and p[0] == 'obj':
            return 200, self.get_obj(user, p[1])
        if method == 'POST' and p == ['snap']:
            return 201, self.snap(user, body(4 * 1024 * 1024))
        raise CloudError(404, 'Nicht gefunden')
