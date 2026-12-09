"""Live-Notizen: mehrere Leute schreiben gleichzeitig in derselben handschriftlichen Notiz.

Wer freigibt, bekommt zwei geheime Links – „Nur lesen“ und „Mitbearbeiten“. Zum Öffnen braucht
man KEIN Konto, nur den Link. Der Ersteller wird über seine Orbit-Kennung erkannt (mit Konto auf
all seinen Geräten).

Jeder Strich und jede Seite ist eine eigene Zeile mit fortlaufender Nummer (seq). Ein Gerät holt
nur, was seit seiner letzten Nummer neu ist, und wartet dafür bis zu 25 s auf Neues („long
polling“) – so erscheinen fremde Striche fast sofort. Gleichzeitige Änderungen am selben Strich:
die zuletzt angekommene gilt. Seitenbilder (PDF-Seiten) liegen getrennt als Bytes.

Daten: orbit-live.db neben den übrigen Daten (gespeichert werden nur Prüfsummen der Link-Schlüssel).
"""
import hashlib
import json
import os
import re
import secrets
import shutil
import sqlite3
import threading
import time

ID = re.compile(r'^[A-Za-z0-9_-]{4,40}$')
DOC_ID = re.compile(r'^L[A-Za-z0-9_-]{8,30}$')
LIMITS = {'per_owner': 200, 'docs': 5000, 'ops': 20000, 'ops_body': 24 * 1024 * 1024,
          'stroke': 12 * 1024 * 1024, 'page': 256 * 1024, 'pages': 2000, 'blob': 16 * 1024 * 1024,
          'doc_bytes': 400 * 1024 * 1024}
MIN_FREE = 5 * 1024 ** 3
WAIT_MAX = 25
HERE_TTL = 40


class LiveError(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status, self.msg = status, msg


def sha(s):
    return hashlib.sha256(s.encode()).hexdigest()


def now_ms():
    return int(time.time() * 1000)


def text(v, n):
    return (v.strip() if isinstance(v, str) else '')[:n]


class Live:
    def __init__(self, path):
        self.path = path
        self.lock = threading.Lock()
        self.cond = threading.Condition(self.lock)
        self.here = {}          # Dokument → { Geräte-Sitzung: (Name, Zeit, Rolle) }
        self.db = sqlite3.connect(path, check_same_thread=False, isolation_level=None, timeout=15)
        self.db.execute('PRAGMA journal_mode=WAL')
        self.db.executescript('''
            CREATE TABLE IF NOT EXISTS live_docs (
              id TEXT PRIMARY KEY, owner TEXT NOT NULL, owner_token TEXT NOT NULL, owner_name TEXT NOT NULL DEFAULT '',
              read TEXT NOT NULL, edit TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', paper TEXT NOT NULL DEFAULT '',
              ord TEXT NOT NULL DEFAULT '[]', mseq INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL DEFAULT 0,
              bytes INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL, by TEXT NOT NULL DEFAULT '');
            CREATE TABLE IF NOT EXISTS live_pages (
              doc TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, seq INTEGER NOT NULL, cid TEXT NOT NULL DEFAULT '',
              deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (doc, id));
            CREATE TABLE IF NOT EXISTS live_strokes (
              doc TEXT NOT NULL, id TEXT NOT NULL, page TEXT NOT NULL, json TEXT NOT NULL, seq INTEGER NOT NULL,
              cid TEXT NOT NULL DEFAULT '', deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (doc, id));
            CREATE INDEX IF NOT EXISTS live_strokes_seq ON live_strokes(doc, seq);
            CREATE INDEX IF NOT EXISTS live_pages_seq ON live_pages(doc, seq);
            CREATE TABLE IF NOT EXISTS live_blobs (doc TEXT NOT NULL, ref TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY (doc, ref));
        ''')
        os.chmod(path, 0o600)
        threading.Thread(target=self._daily_backup, daemon=True).start()

    def _daily_backup(self):
        # einmal am Tag eine Kopie nach backups/, die letzten 7 bleiben
        folder = os.path.join(os.path.dirname(os.path.abspath(self.path)), 'backups')
        while True:
            try:
                os.makedirs(folder, exist_ok=True)
                target = os.path.join(folder, f'orbit-live-{time.strftime("%Y-%m-%d")}.db')
                if not os.path.exists(target):
                    src, dst = sqlite3.connect(self.path), sqlite3.connect(target)
                    src.backup(dst)
                    src.close()
                    dst.close()
                    os.chmod(target, 0o600)
                    for f in sorted(f for f in os.listdir(folder) if f.startswith('orbit-live-'))[:-7]:
                        os.remove(os.path.join(folder, f))
            except Exception as e:      # noqa: BLE001
                print('Live-Sicherung fehlgeschlagen:', repr(e))
            time.sleep(3600)

    # ---------- Hilfen ----------
    def doc(self, did):
        if not isinstance(did, str) or not DOC_ID.match(did):
            raise LiveError(404, 'Link ungültig')
        cur = self.db.execute('SELECT * FROM live_docs WHERE id=?', (did,))
        row = cur.fetchone()
        if not row:
            raise LiveError(404, 'Die Freigabe wurde beendet')
        return dict(zip([c[0] for c in cur.description], row))

    @staticmethod
    def role(d, mid, mtoken, t):
        if mid and mid == d['owner'] and secrets.compare_digest(d['owner_token'], sha(mtoken or '')):
            return 'owner'
        if t and secrets.compare_digest(d['edit'], sha(t)):
            return 'edit'
        if t and secrets.compare_digest(d['read'], sha(t)):
            return 'read'
        raise LiveError(403, 'Link ungültig oder Freigabe beendet')

    def presence(self, did, cid, name, role):
        h = self.here.setdefault(did, {})
        t = time.time()
        if cid:
            h[cid[:40]] = (text(name, 40) or 'Gast', t, role)
        for k in [k for k, v in h.items() if v[1] < t - HERE_TTL]:
            del h[k]
        return [{'name': v[0], 'role': v[2]} for k, v in h.items() if k != cid]

    # ---------- Aktionen ----------
    def create(self, mid, mtoken, name, b):
        with self.lock:
            n_owner = self.db.execute('SELECT COUNT(*) FROM live_docs WHERE owner=?', (mid,)).fetchone()[0]
            if n_owner >= LIMITS['per_owner']:
                raise LiveError(507, f'Du hast schon {LIMITS["per_owner"]} Notizen freigegeben – beende erst ein paar Freigaben')
            if self.db.execute('SELECT COUNT(*) FROM live_docs').fetchone()[0] >= LIMITS['docs']:
                raise LiveError(507, 'Der Server ist voll')
            did = 'L' + secrets.token_urlsafe(12)
            read, edit = secrets.token_urlsafe(18), secrets.token_urlsafe(18)
            t = now_ms()
            self.db.execute('INSERT INTO live_docs (id, owner, owner_token, owner_name, read, edit, title, paper, created, updated) '
                            'VALUES (?,?,?,?,?,?,?,?,?,?)',
                            (did, mid, sha(mtoken), name, sha(read), sha(edit), text(b.get('title'), 80), text(b.get('paper'), 20), t, t))
        return {'id': did, 'read': read, 'edit': edit, 'seq': 0}

    def changes(self, did, who, since, cid, name, wait):
        with self.cond:
            d = self.doc(did)
            role = self.role(d, *who)
            here = self.presence(did, cid, name, role)
            if wait and d['seq'] <= since:
                end = time.time() + min(wait, WAIT_MAX)
                while d['seq'] <= since and time.time() < end:
                    self.cond.wait(end - time.time())
                    d = self.doc(did)      # 404, falls inzwischen beendet
                here = self.presence(did, cid, name, role)
            out = {'id': did, 'role': role, 'seq': d['seq'], 'order': json.loads(d['ord']), 'ownerName': d['owner_name'],
                   'by': d['by'], 'here': here, 'updated': d['updated']}
            if since <= 0 or d['mseq'] > since:
                out['meta'] = {'title': d['title'], 'paper': d['paper']}
            if since <= 0:
                pq = self.db.execute('SELECT id, json, deleted, cid FROM live_pages WHERE doc=? AND deleted=0', (did,))
                sq = self.db.execute('SELECT id, page, json, deleted, cid FROM live_strokes WHERE doc=? AND deleted=0', (did,))
            else:
                pq = self.db.execute('SELECT id, json, deleted, cid FROM live_pages WHERE doc=? AND seq>?', (did, since))
                sq = self.db.execute('SELECT id, page, json, deleted, cid FROM live_strokes WHERE doc=? AND seq>? ORDER BY seq', (did, since))
            out['pages'] = [{'id': r[0], 'd': r[1], 'x': r[2], 'c': r[3]} for r in pq]
            out['strokes'] = [{'id': r[0], 'p': r[1], 'd': r[2], 'x': r[3], 'c': r[4]} for r in sq]
        return out

    def ops(self, did, who, b):
        ops, cid = b.get('ops'), text(b.get('cid'), 40)
        if not isinstance(ops, list) or len(ops) > LIMITS['ops']:
            raise LiveError(400, 'Ungültige Änderungen')
        with self.cond:
            d = self.doc(did)
            role = self.role(d, *who)
            if role == 'read':
                raise LiveError(403, 'Nur zum Lesen freigegeben')
            seq, delta = d['seq'] + 1, 0
            title, paper, order, mseq = d['title'], d['paper'], d['ord'], d['mseq']
            db = self.db
            db.execute('BEGIN')
            try:
                for op in ops:
                    if not isinstance(op, dict):
                        raise LiveError(400, 'Ungültige Änderung')
                    o, oid = op.get('o'), op.get('id')
                    if o in ('s', 'sx', 'p', 'px') and not (isinstance(oid, str) and ID.match(oid)):
                        raise LiveError(400, 'Ungültige Kennung')
                    if o == 's':
                        data, page = op.get('d'), op.get('p')
                        if not isinstance(page, str) or not ID.match(page) or not isinstance(data, str) or len(data) > LIMITS['stroke']:
                            raise LiveError(400, 'Ungültiger Strich')
                        if not isinstance(json.loads(data), dict):
                            raise LiveError(400, 'Ungültiger Strich')
                        old = db.execute('SELECT length(json) FROM live_strokes WHERE doc=? AND id=?', (did, oid)).fetchone()
                        delta += len(data) - (old[0] if old else 0)
                        db.execute('INSERT OR REPLACE INTO live_strokes VALUES (?,?,?,?,?,?,0)', (did, oid, page, data, seq, cid))
                    elif o == 'sx':
                        old = db.execute('SELECT length(json) FROM live_strokes WHERE doc=? AND id=?', (did, oid)).fetchone()
                        if old:
                            delta -= old[0]
                            db.execute("UPDATE live_strokes SET json='', deleted=1, seq=?, cid=? WHERE doc=? AND id=?", (seq, cid, did, oid))
                    elif o == 'p':
                        data = op.get('d')
                        if not isinstance(data, str) or len(data) > LIMITS['page'] or not isinstance(json.loads(data), dict):
                            raise LiveError(400, 'Ungültige Seite')
                        db.execute('INSERT OR REPLACE INTO live_pages VALUES (?,?,?,?,?,0)', (did, oid, data, seq, cid))
                    elif o == 'px':
                        db.execute("UPDATE live_pages SET json='{}', deleted=1, seq=?, cid=? WHERE doc=? AND id=?", (seq, cid, did, oid))
                    elif o == 'order':
                        ids = op.get('ids')
                        if not isinstance(ids, list) or len(ids) > LIMITS['pages'] or not all(isinstance(i, str) and ID.match(i) for i in ids):
                            raise LiveError(400, 'Ungültige Reihenfolge')
                        order = json.dumps(ids)
                        mseq = seq
                    elif o == 'meta':
                        title, paper, mseq = text(op.get('title'), 80), text(op.get('paper'), 20), seq
                    else:
                        raise LiveError(400, 'Unbekannte Änderung')
                size = d['bytes'] + delta
                if delta > 0 and size > LIMITS['doc_bytes']:
                    raise LiveError(507, 'Die Notiz ist zu groß zum Teilen')
                if delta > 0 and shutil.disk_usage(os.path.dirname(os.path.abspath(self.path))).free < MIN_FREE:
                    raise LiveError(507, 'Der Server hat gerade keinen Platz mehr')
                db.execute('UPDATE live_docs SET seq=?, bytes=?, title=?, paper=?, ord=?, mseq=?, updated=?, by=? WHERE id=?',
                           (seq, max(0, size), title, paper, order, mseq, now_ms(), text(b.get('name'), 40), did))
                db.execute('COMMIT')
            except Exception:
                db.execute('ROLLBACK')
                raise
            self.cond.notify_all()
        return {'seq': seq}

    def put_blob(self, did, who, ref, data):
        if not ID.match(ref or ''):
            raise LiveError(400, 'Ungültige Kennung')
        with self.lock:
            d = self.doc(did)
            if self.role(d, *who) == 'read':
                raise LiveError(403, 'Nur zum Lesen freigegeben')
            if not data:
                raise LiveError(400, 'Leer')
            old = self.db.execute('SELECT length(data) FROM live_blobs WHERE doc=? AND ref=?', (did, ref)).fetchone()
            delta = len(data) - (old[0] if old else 0)
            if d['bytes'] + delta > LIMITS['doc_bytes']:
                raise LiveError(507, 'Die Notiz ist zu groß zum Teilen')
            if shutil.disk_usage(os.path.dirname(os.path.abspath(self.path))).free < MIN_FREE:
                raise LiveError(507, 'Der Server hat gerade keinen Platz mehr')
            self.db.execute('INSERT OR REPLACE INTO live_blobs VALUES (?,?,?)', (did, ref, sqlite3.Binary(data)))
            self.db.execute('UPDATE live_docs SET bytes=bytes+? WHERE id=?', (delta, did))
        return {'ok': True}

    def get_blob(self, did, who, ref):
        with self.lock:
            d = self.doc(did)
            self.role(d, *who)
            row = self.db.execute('SELECT data FROM live_blobs WHERE doc=? AND ref=?', (did, ref or '')).fetchone()
        if not row:
            raise LiveError(404, 'Seitenbild fehlt (noch)')
        return bytes(row[0])

    def links(self, did, who, which):
        with self.lock:
            d = self.doc(did)
            if self.role(d, *who) != 'owner':
                raise LiveError(403, 'Nur wer freigegeben hat')
            out = {}
            for k in ('read', 'edit'):
                if which in (k, 'both'):
                    t = secrets.token_urlsafe(18)
                    self.db.execute(f'UPDATE live_docs SET {k}=? WHERE id=?', (sha(t), did))
                    out[k] = t
        return out

    def delete(self, did, who):
        with self.cond:
            d = self.doc(did)
            if self.role(d, *who) != 'owner':
                raise LiveError(403, 'Nur wer freigegeben hat')
            for t in ('live_strokes', 'live_pages', 'live_blobs'):
                self.db.execute(f'DELETE FROM {t} WHERE doc=?', (did,))
            self.db.execute('DELETE FROM live_docs WHERE id=?', (did,))
            self.here.pop(did, None)
            self.cond.notify_all()
        return {'ok': True}
