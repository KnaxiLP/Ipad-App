"""Datei-Eingang für Orbit: Dateien aus dem iPad-Teilen-Menü (Kurzbefehl) zwischenlagern.

Der Kurzbefehl „In Orbit importieren“ schickt eine Datei per POST hierher, Orbit holt sie beim
nächsten Öffnen ab und löscht sie danach. Zugang nur mit dem geheimen Schlüssel aus der App
(der Server speichert ihn nicht, nur einen Hash als Ordnername). Alles verschwindet nach 48 Stunden.

Endpunkte (unter /api/inbox):
  POST   put?k=SCHLÜSSEL[&name=Dateiname]   Rohdaten der Datei im Body
  GET    list?k=SCHLÜSSEL                   → {"files": [{id, name, size, type, at}]}
  GET    get?k=SCHLÜSSEL&id=ID              → Datei
  DELETE del?k=SCHLÜSSEL&id=ID
"""
import hashlib
import json
import os
import re
import secrets
import shutil
import threading
import time

KEY = re.compile(r'^[A-Za-z0-9_-]{24,64}$')
FID = re.compile(r'^[A-Za-z0-9_-]{8,40}$')
LIMITS = {
    'file': 150 * 1024 * 1024,        # eine Datei (große PDF-Bücher)
    'per_key_files': 25,
    'per_key_bytes': 400 * 1024 * 1024,
    'total_bytes': 4 * 1024 * 1024 * 1024,
    'min_free': 5 * 1024 * 1024 * 1024,   # so viel Platz muss auf dem Pi frei bleiben
    'keep_s': 48 * 3600,
    'puts_per_hour': 60,               # je IP
}


class InboxError(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status, self.msg = status, msg


def sniff(data, name):
    """Dateiart an den ersten Bytes erkennen (der Kurzbefehl schickt nicht immer einen Namen mit)."""
    n = (name or '').lower()
    if data[:4] == b'%PDF':
        return 'application/pdf', '.pdf'
    if data[:8] == b'\x89PNG\r\n\x1a\n':
        return 'image/png', '.png'
    if data[:3] == b'\xff\xd8\xff':
        return 'image/jpeg', '.jpg'
    if data[4:12] in (b'ftypheic', b'ftypheix', b'ftypmif1', b'ftyphevc'):
        return 'image/heic', '.heic'
    if data[:6] in (b'GIF87a', b'GIF89a'):
        return 'image/gif', '.gif'
    if data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        return 'image/webp', '.webp'
    if data[:2] == b'\x1f\x8b' and n.endswith('.orbit'):
        return 'application/x-orbit', '.orbit'
    if data[:2] == b'PK' and n.endswith('.goodnotes'):
        return 'application/x-goodnotes', '.goodnotes'
    if data[:2] == b'PK':
        return 'application/zip', '.zip'
    return 'application/octet-stream', ''


class Inbox:
    def __init__(self, root):
        self.root = root
        os.makedirs(root, mode=0o700, exist_ok=True)
        try:
            os.chmod(root, 0o700)
        except OSError:
            pass
        self.lock = threading.Lock()
        self.puts = {}          # IP -> [Zeitpunkte]
        self.last_clean = 0
        self.total = self._size(root)   # belegter Platz – wird mitgezählt, beim Aufräumen neu ermittelt

    # ---------- Hilfen ----------
    def _dir(self, key):
        if not KEY.match(key or ''):
            raise InboxError(403, 'Schlüssel fehlt oder ist ungültig – Kurzbefehl in Orbit neu einrichten')
        h = hashlib.sha256(('orbit-inbox:' + key).encode()).hexdigest()[:32]
        return os.path.join(self.root, h)

    def _files(self, d):
        out = []
        if not os.path.isdir(d):
            return out
        for f in os.listdir(d):
            if not f.endswith('.json'):
                continue
            try:
                with open(os.path.join(d, f), encoding='utf-8') as fh:
                    meta = json.load(fh)
                out.append(meta)
            except (OSError, ValueError):
                continue
        return sorted(out, key=lambda m: m.get('at', 0))

    def _size(self, path):
        total = 0
        for base, _dirs, files in os.walk(path):
            for f in files:
                try:
                    total += os.path.getsize(os.path.join(base, f))
                except OSError:
                    pass
        return total

    def clean(self, force=False):
        """Alles älter als 48 Stunden löschen (höchstens alle 10 Minuten)."""
        now = time.time()
        if not force and now - self.last_clean < 600:
            return
        self.last_clean = now
        # Upload-Bremse: IPs ohne Upload in der letzten Stunde vergessen, sonst wächst die Liste ewig
        for ip in [ip for ip, v in self.puts.items() if not v or v[-1] < now - 3600]:
            del self.puts[ip]
        limit = now - LIMITS['keep_s']
        for h in os.listdir(self.root):
            d = os.path.join(self.root, h)
            if not os.path.isdir(d):
                continue
            for meta in self._files(d):
                if meta.get('at', 0) / 1000 < limit:
                    self._remove(d, meta.get('id', ''))
            try:
                if not os.listdir(d):
                    os.rmdir(d)
            except OSError:
                pass
        self.total = self._size(self.root)

    def _remove(self, d, fid):
        if not FID.match(fid or ''):
            return
        for ext in ('.bin', '.json'):
            path = os.path.join(d, fid + ext)
            try:
                n = os.path.getsize(path)
                os.remove(path)
                self.total = max(0, self.total - n)
            except OSError:
                pass

    # ---------- Endpunkte ----------
    def route(self, method, parts, query, raw_len, read_raw, ip):
        q = lambda k: (query.get(k) or [''])[0]
        with self.lock:
            self.clean()
        if parts == ['put'] and method in ('POST', 'PUT'):
            return 201, self.put(q('k'), q('name'), raw_len, read_raw, ip)
        if parts == ['list'] and method == 'GET':
            d = self._dir(q('k'))
            return 200, {'files': [{k: m.get(k) for k in ('id', 'name', 'size', 'type', 'at')} for m in self._files(d)]}
        if parts == ['get'] and method == 'GET':
            d, fid = self._dir(q('k')), q('id')
            if not FID.match(fid):
                raise InboxError(400, 'id ungültig')
            path = os.path.join(d, fid + '.bin')
            if not os.path.isfile(path):
                raise InboxError(404, 'Datei nicht (mehr) da')
            return 200, FileOut(path)
        if parts == ['del'] and method in ('DELETE', 'POST'):
            d = self._dir(q('k'))
            with self.lock:
                self._remove(d, q('id'))
            return 200, {'ok': True}
        if parts == ['ping'] and method == 'GET':
            self._dir(q('k'))
            return 200, {'ok': True}
        raise InboxError(404, 'Nicht gefunden')

    def put(self, key, name, raw_len, read_to, ip):
        """read_to(fileobj, limit) kopiert den Anfrage-Body stückweise in fileobj und gibt die Länge zurück."""
        d = self._dir(key)
        now = time.time()
        with self.lock:
            hits = [t for t in self.puts.get(ip, []) if now - t < 3600]
            if len(hits) >= LIMITS['puts_per_hour']:
                raise InboxError(429, 'Zu viele Dateien in kurzer Zeit – bitte später nochmal')
            hits.append(now)
            self.puts[ip] = hits
            files = self._files(d)
            if len(files) >= LIMITS['per_key_files']:
                raise InboxError(507, 'Der Eingang ist voll – erst Orbit öffnen und die Dateien abholen')
        if raw_len is not None and raw_len > LIMITS['file']:
            raise InboxError(413, 'Datei zu groß (höchstens 150 MB)')
        if raw_len is not None:
            self._room(d, files, raw_len)
        os.makedirs(d, mode=0o700, exist_ok=True)
        fid = secrets.token_urlsafe(12)
        path = os.path.join(d, fid + '.bin')
        tmp = path + '.part'
        try:
            with open(tmp, 'wb') as fh:
                size = read_to(fh, LIMITS['file'])
            if not size:
                raise InboxError(400, 'Keine Datei angekommen – im Kurzbefehl bei „Haupttext anfordern“ „Datei“ und die Kurzbefehleingabe wählen')
            with self.lock:
                self._room(d, self._files(d), size)
                with open(tmp, 'rb') as fh:
                    head = fh.read(16)
                ctype, ext = sniff(head, name)
                clean_name = re.sub(r'[\x00-\x1f/\\]', '', (name or '').strip())[:120]
                if not clean_name:
                    clean_name = time.strftime('Geteilt %d.%m. %H:%M') + ext
                elif ext and '.' not in clean_name[-6:]:
                    clean_name += ext
                os.replace(tmp, path)
                meta = {'id': fid, 'name': clean_name, 'size': size, 'type': ctype, 'at': int(now * 1000)}
                with open(os.path.join(d, fid + '.json'), 'w', encoding='utf-8') as fh:
                    json.dump(meta, fh, ensure_ascii=False)
                self.total += size
        finally:
            try:
                os.remove(tmp)
            except OSError:
                pass
        return {'ok': True, 'id': fid, 'name': clean_name, 'type': ctype,
                'message': 'In Orbit bereit – öffne Orbit, um die Datei zu importieren.'}

    def _room(self, d, files, size):
        """Passt die Datei noch hinein? (je Gerät, insgesamt, freier Platz auf dem Pi)"""
        if sum(m.get('size', 0) for m in files) + size > LIMITS['per_key_bytes']:
            raise InboxError(507, 'Der Eingang ist voll – erst Orbit öffnen und die Dateien abholen')
        if self.total + size > LIMITS['total_bytes']:
            raise InboxError(507, 'Der Server-Eingang ist gerade voll')
        if shutil.disk_usage(self.root).free - size < LIMITS['min_free']:
            raise InboxError(507, 'Auf dem Server ist zu wenig Platz')


class FileOut:
    """Antwort, die der Server stückweise aus einer Datei schickt (statt alles in den Speicher zu laden)."""
    def __init__(self, path):
        self.path = path
        self.size = os.path.getsize(path)
