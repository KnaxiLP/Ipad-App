"""Orbit-Konten: E-Mail + Passwort, Bestätigung per 6-stelligem Code (Mail über SMTP, z. B. Strato).

Gespeichert wird so wenig wie möglich (E-Mail, Name, Passwort-Hash, Zeiten) in einer SQLite-Datei
neben den übrigen Daten. Passwörter: scrypt mit eigenem Salz. Codes und Sitzungen: nur Prüfsummen.

Mailversand (Datei orbit-mail.conf neben diesem Skript, nur für dich lesbar – chmod 600):
    ORBIT_SMTP_HOST=smtp.strato.de
    ORBIT_SMTP_PORT=465
    ORBIT_SMTP_USER=noreply@knaxi.eu
    ORBIT_SMTP_PASS=…
    ORBIT_MAIL_FROM=Orbit <noreply@knaxi.eu>
Ohne diese Angaben werden keine Mails verschickt (Registrieren geht dann nicht).
Zum Testen: ORBIT_MAIL_OUTBOX=/pfad/datei → Mails landen in dieser Datei statt im Netz.
"""
import hashlib
import hmac
import os
import queue
import re
import secrets
import smtplib
import sqlite3
import ssl
import threading
import time
from email.message import EmailMessage
from email.utils import formataddr, parseaddr

HERE = os.path.dirname(os.path.abspath(__file__))

CODE_TTL = 15 * 60            # Bestätigungs-Code gilt 15 Minuten
CODE_TRIES = 5                # danach neuer Code nötig
SESSION_TTL = 180 * 86400     # Anmeldung bleibt 180 Tage (wird bei Nutzung verlängert)
PW_MIN = 8
EMAIL_RE = re.compile(r'^[^@\s"<>]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$')
LIMITS = {
    'mail_ip': (6, 3600),         # höchstens 6 Code-Mails pro Stunde je Absender-Adresse (IP)
    'mail_email': (3, 3600),      # … und 3 pro Stunde je E-Mail-Adresse
    'login_ip': (30, 600),        # 30 Anmeldeversuche / 10 min je IP
    'login_acc': (10, 600),       # 10 Fehlversuche / 10 min je Konto
}


class AccountError(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status, self.msg = status, msg


def now():
    return int(time.time())


def _h(s):
    return hashlib.sha256(s.encode()).hexdigest()


def hash_pw(pw, salt=None):
    salt = salt or secrets.token_bytes(16)
    dk = hashlib.scrypt(pw.encode(), salt=salt, n=2 ** 14, r=8, p=1, maxmem=64 * 1024 * 1024, dklen=32)
    return 'scrypt$' + salt.hex() + '$' + dk.hex()


def check_pw(pw, stored):
    try:
        _, salt, dk = stored.split('$')
        return hmac.compare_digest(hash_pw(pw, bytes.fromhex(salt)).split('$')[2], dk)
    except (ValueError, AttributeError):
        return False


def norm_email(v):
    v = (v or '').strip().lower() if isinstance(v, str) else ''
    if len(v) > 254 or not EMAIL_RE.match(v):
        raise AccountError(400, 'E-Mail-Adresse ungültig')
    return v


def check_new_pw(pw):
    if not isinstance(pw, str) or len(pw) < PW_MIN:
        raise AccountError(400, f'Passwort zu kurz (mindestens {PW_MIN} Zeichen)')
    if len(pw) > 200:
        raise AccountError(400, 'Passwort zu lang')
    return pw


# ---------- Mail ----------
def load_mail_conf():
    conf = {}
    path = os.path.join(HERE, 'orbit-mail.conf')
    if os.path.exists(path):
        with open(path, encoding='utf-8') as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith('#') and '=' in line:
                    k, v = line.split('=', 1)
                    conf[k.strip()] = v.strip()
    for k in ('ORBIT_SMTP_HOST', 'ORBIT_SMTP_PORT', 'ORBIT_SMTP_USER', 'ORBIT_SMTP_PASS', 'ORBIT_MAIL_FROM', 'ORBIT_MAIL_OUTBOX'):
        if os.environ.get(k):
            conf[k] = os.environ[k]
    return conf


class Mailer:
    """Verschickt Mails im Hintergrund – der Server wartet nicht auf den Mailserver."""

    def __init__(self):
        self.conf = load_mail_conf()
        self.q = queue.Queue()
        threading.Thread(target=self._run, daemon=True).start()

    @property
    def ready(self):
        c = self.conf
        return bool(c.get('ORBIT_MAIL_OUTBOX') or (c.get('ORBIT_SMTP_HOST') and c.get('ORBIT_SMTP_USER') and c.get('ORBIT_SMTP_PASS')))

    def send(self, to, subject, text):
        self.q.put((to, subject, text))

    def send_now(self, to, subject, text):
        c = self.conf
        sender = c.get('ORBIT_MAIL_FROM') or formataddr(('Orbit', c.get('ORBIT_SMTP_USER', 'noreply@localhost')))
        msg = EmailMessage()
        msg['From'] = sender
        msg['To'] = to
        msg['Subject'] = subject
        msg.set_content(text)
        if c.get('ORBIT_MAIL_OUTBOX'):
            with open(c['ORBIT_MAIL_OUTBOX'], 'a', encoding='utf-8') as f:
                f.write(msg.as_string() + '\n=====\n')
            return
        port = int(c.get('ORBIT_SMTP_PORT') or 465)
        ctx = ssl.create_default_context()
        if port == 465:
            with smtplib.SMTP_SSL(c['ORBIT_SMTP_HOST'], port, context=ctx, timeout=20) as s:
                s.login(c['ORBIT_SMTP_USER'], c['ORBIT_SMTP_PASS'])
                s.send_message(msg, from_addr=parseaddr(sender)[1])
        else:
            with smtplib.SMTP(c['ORBIT_SMTP_HOST'], port, timeout=20) as s:
                s.starttls(context=ctx)
                s.login(c['ORBIT_SMTP_USER'], c['ORBIT_SMTP_PASS'])
                s.send_message(msg, from_addr=parseaddr(sender)[1])

    def _run(self):
        while True:
            to, subject, text = self.q.get()
            try:
                self.send_now(to, subject, text)
            except Exception as e:      # noqa: BLE001 – nie den Server stören
                print('Mail an', to.split('@')[-1], 'fehlgeschlagen:', repr(e))


# ---------- Konten ----------
class Accounts:
    def __init__(self, path):
        self.db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.db.execute('PRAGMA journal_mode=WAL')
        self.db.executescript('''
            CREATE TABLE IF NOT EXISTS users (
              id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL DEFAULT '',
              pw TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 0, e2e INTEGER NOT NULL DEFAULT 0,
              created INTEGER NOT NULL, last_login INTEGER, failed INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS codes (
              email TEXT NOT NULL, purpose TEXT NOT NULL, code TEXT NOT NULL, expires INTEGER NOT NULL,
              tries INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (email, purpose));
            CREATE TABLE IF NOT EXISTS sessions (
              token TEXT PRIMARY KEY, user TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL,
              device TEXT NOT NULL DEFAULT '');
            CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user);
            CREATE TABLE IF NOT EXISTS account_members (
              user TEXT PRIMARY KEY, mid TEXT NOT NULL, token TEXT NOT NULL, updated INTEGER NOT NULL);
        ''')
        self.mail = Mailer()
        self.on_delete = None   # wird vom Server gesetzt (Cloud-Daten mitlöschen)
        self.hits = {}          # Begrenzungen: Schlüssel → [Zeitpunkte]
        self.path = path
        threading.Thread(target=self._daily_backup, daemon=True).start()

    def _daily_backup(self):
        # einmal am Tag eine Kopie nach backups/, die letzten 14 bleiben
        folder = os.path.join(os.path.dirname(os.path.abspath(self.path)), 'backups')
        while True:
            try:
                os.makedirs(folder, exist_ok=True)
                target = os.path.join(folder, f'orbit-accounts-{time.strftime("%Y-%m-%d")}.db')
                if not os.path.exists(target):
                    dst = sqlite3.connect(target)
                    src = sqlite3.connect(self.path)
                    src.backup(dst)
                    src.close()
                    dst.close()
                    old = sorted(f for f in os.listdir(folder) if f.startswith('orbit-accounts-'))
                    for f in old[:-14]:
                        os.remove(os.path.join(folder, f))
            except Exception as e:      # noqa: BLE001
                print('Konten-Sicherung fehlgeschlagen:', repr(e))
            time.sleep(3600)

    # -- Begrenzungen --
    def limit(self, kind, key):
        n, window = LIMITS[kind]
        k = (kind, key)
        t = [x for x in self.hits.get(k, []) if x > time.time() - window]
        if len(t) >= n:
            raise AccountError(429, 'Zu viele Versuche – bitte später nochmal')
        self.hits[k] = t + [time.time()]
        if len(self.hits) > 20000:      # nicht endlos wachsen
            self.hits = {k: v for k, v in self.hits.items() if v and v[-1] > time.time() - 3600}

    def blocked(self, kind, key):
        # gesperrt, solange zu viele Fehlversuche im Zeitfenster sind – VOR der Passwort-Prüfung,
        # sonst käme man beim Durchprobieren mit dem richtigen Passwort trotzdem durch
        n, window = LIMITS[kind]
        if len([x for x in self.hits.get((kind, key), []) if x > time.time() - window]) >= n:
            raise AccountError(429, 'Zu viele Fehlversuche – bitte in ein paar Minuten nochmal')

    # -- Codes --
    def send_code(self, email, purpose, ip):
        if not self.mail.ready:
            raise AccountError(503, 'Der Server kann gerade keine E-Mails verschicken')
        self.limit('mail_ip', ip)
        self.limit('mail_email', email)
        code = f'{secrets.randbelow(1000000):06d}'
        self.db.execute('INSERT OR REPLACE INTO codes VALUES (?,?,?,?,0)', (email, purpose, _h(email + code), now() + CODE_TTL))
        what = {'verify': 'Bestätige deine E-Mail-Adresse für Orbit', 'reset': 'Neues Passwort für Orbit'}[purpose]
        self.mail.send(email, f'{code} – {what}',
                       f'Hallo,\n\ndein Code für Orbit lautet:\n\n    {code}\n\nEr gilt 15 Minuten. '
                       f'Gib ihn in der App ein.\n\nWenn du das nicht warst, kannst du diese Mail einfach ignorieren.\n\n– Orbit')

    def use_code(self, email, purpose, code):
        row = self.db.execute('SELECT code, expires, tries FROM codes WHERE email=? AND purpose=?', (email, purpose)).fetchone()
        if not row or row[1] < now():
            raise AccountError(400, 'Code abgelaufen – bitte neuen anfordern')
        if row[2] >= CODE_TRIES:
            raise AccountError(429, 'Zu viele falsche Codes – bitte neuen anfordern')
        code = re.sub(r'\D', '', str(code or ''))
        if not hmac.compare_digest(row[0], _h(email + code)):
            self.db.execute('UPDATE codes SET tries=tries+1 WHERE email=? AND purpose=?', (email, purpose))
            raise AccountError(400, 'Code falsch')
        self.db.execute('DELETE FROM codes WHERE email=? AND purpose=?', (email, purpose))

    # -- Sitzungen --
    def new_session(self, uid, device=''):
        token = secrets.token_urlsafe(32)
        self.db.execute('INSERT INTO sessions VALUES (?,?,?,?,?)', (_h(token), uid, now(), now() + SESSION_TTL, str(device)[:60]))
        self.db.execute('UPDATE users SET last_login=? WHERE id=?', (now(), uid))
        self.db.execute('DELETE FROM sessions WHERE expires < ?', (now(),))
        return token

    def user_of(self, token):
        if not token:
            raise AccountError(401, 'Nicht angemeldet')
        row = self.db.execute('SELECT user, expires FROM sessions WHERE token=?', (_h(token),)).fetchone()
        if not row or row[1] < now():
            raise AccountError(401, 'Anmeldung abgelaufen – bitte neu anmelden')
        if row[1] - now() < SESSION_TTL - 86400:         # höchstens einmal am Tag verlängern
            self.db.execute('UPDATE sessions SET expires=? WHERE token=?', (now() + SESSION_TTL, _h(token)))
        u = self.db.execute('SELECT id, email, name, verified, e2e, created FROM users WHERE id=?', (row[0],)).fetchone()
        if not u:
            raise AccountError(401, 'Konto gibt es nicht mehr')
        return {'id': u[0], 'email': u[1], 'name': u[2], 'verified': bool(u[3]), 'e2e': bool(u[4]), 'created': u[5] * 1000}

    # -- Aktionen --
    def register(self, b, ip):
        email = norm_email(b.get('email'))
        pw = check_new_pw(b.get('password'))
        name = (b.get('name') or '').strip()[:40] if isinstance(b.get('name'), str) else ''
        row = self.db.execute('SELECT id, verified FROM users WHERE email=?', (email,)).fetchone()
        if row and row[1]:
            raise AccountError(409, 'Für diese E-Mail gibt es schon ein Konto – bitte anmelden')
        if row:      # noch nicht bestätigt: Angaben erneuern, neuen Code schicken
            self.db.execute('UPDATE users SET pw=?, name=?, e2e=? WHERE id=?', (hash_pw(pw), name, 1 if b.get('e2e') else 0, row[0]))
        else:
            self.db.execute('INSERT INTO users (id, email, name, pw, verified, e2e, created) VALUES (?,?,?,?,0,?,?)',
                            ('u' + secrets.token_urlsafe(12), email, name, hash_pw(pw), 1 if b.get('e2e') else 0, now()))
        self.send_code(email, 'verify', ip)
        return {'ok': True, 'email': email}

    def resend(self, b, ip):
        email = norm_email(b.get('email'))
        row = self.db.execute('SELECT verified FROM users WHERE email=?', (email,)).fetchone()
        if row and not row[0]:
            self.send_code(email, 'verify', ip)
        return {'ok': True}           # nicht verraten, ob es die Adresse gibt

    def verify(self, b):
        email = norm_email(b.get('email'))
        self.use_code(email, 'verify', b.get('code'))
        row = self.db.execute('SELECT id FROM users WHERE email=?', (email,)).fetchone()
        if not row:
            raise AccountError(404, 'Konto nicht gefunden')
        self.db.execute('UPDATE users SET verified=1 WHERE id=?', (row[0],))
        return {'token': self.new_session(row[0], b.get('device', '')), 'user': self.user_of_id(row[0])}

    def user_of_id(self, uid):
        u = self.db.execute('SELECT id, email, name, verified, e2e, created FROM users WHERE id=?', (uid,)).fetchone()
        return {'id': u[0], 'email': u[1], 'name': u[2], 'verified': bool(u[3]), 'e2e': bool(u[4]), 'created': u[5] * 1000}

    def login(self, b, ip):
        self.limit('login_ip', ip)
        email = norm_email(b.get('email'))
        pw = b.get('password') if isinstance(b.get('password'), str) else ''
        row = self.db.execute('SELECT id, pw, verified FROM users WHERE email=?', (email,)).fetchone()
        if row:
            self.blocked('login_acc', row[0])
        if not row or not check_pw(pw, row[1]):
            if row:
                self.limit('login_acc', row[0])
            raise AccountError(403, 'E-Mail oder Passwort falsch')
        if not row[2]:
            self.send_code(email, 'verify', ip)
            raise AccountError(409, 'E-Mail noch nicht bestätigt – wir haben dir einen neuen Code geschickt')
        return {'token': self.new_session(row[0], b.get('device', '')), 'user': self.user_of_id(row[0])}

    def logout(self, token):
        self.db.execute('DELETE FROM sessions WHERE token=?', (_h(token or ''),))
        return {'ok': True}

    def reset_request(self, b, ip):
        email = norm_email(b.get('email'))
        row = self.db.execute('SELECT verified FROM users WHERE email=?', (email,)).fetchone()
        if row and row[0]:
            self.send_code(email, 'reset', ip)
        return {'ok': True}           # nicht verraten, ob es die Adresse gibt

    def reset_confirm(self, b):
        email = norm_email(b.get('email'))
        pw = check_new_pw(b.get('password'))
        self.use_code(email, 'reset', b.get('code'))
        row = self.db.execute('SELECT id FROM users WHERE email=?', (email,)).fetchone()
        if not row:
            raise AccountError(404, 'Konto nicht gefunden')
        self.db.execute('UPDATE users SET pw=? WHERE id=?', (hash_pw(pw), row[0]))
        self.db.execute('DELETE FROM sessions WHERE user=?', (row[0],))      # überall abmelden
        return {'token': self.new_session(row[0], b.get('device', '')), 'user': self.user_of_id(row[0])}

    def change_password(self, user, b):
        self.blocked('login_acc', user['id'])
        row = self.db.execute('SELECT pw FROM users WHERE id=?', (user['id'],)).fetchone()
        if not check_pw(b.get('old') if isinstance(b.get('old'), str) else '', row[0]):
            self.limit('login_acc', user['id'])
            raise AccountError(403, 'Altes Passwort falsch')
        self.db.execute('UPDATE users SET pw=? WHERE id=?', (hash_pw(check_new_pw(b.get('new'))), user['id']))
        return {'ok': True}

    def rename(self, user, b):
        name = (b.get('name') or '').strip()[:40] if isinstance(b.get('name'), str) else ''
        self.db.execute('UPDATE users SET name=? WHERE id=?', (name, user['id']))
        return self.user_of_id(user['id'])

    def delete(self, user, b):
        self.blocked('login_acc', user['id'])
        row = self.db.execute('SELECT pw FROM users WHERE id=?', (user['id'],)).fetchone()
        if not check_pw(b.get('password') if isinstance(b.get('password'), str) else '', row[0]):
            self.limit('login_acc', user['id'])
            raise AccountError(403, 'Passwort falsch')
        self.db.execute('DELETE FROM sessions WHERE user=?', (user['id'],))
        self.db.execute('DELETE FROM users WHERE id=?', (user['id'],))
        self.db.execute('DELETE FROM account_members WHERE user=?', (user['id'],))
        if self.on_delete:
            self.on_delete(user['id'])
        return {'ok': True}

    def check(self, user, b):
        # nur prüfen, ob das Passwort stimmt (z. B. bevor die Cloud-Schlüssel neu verpackt werden)
        self.blocked('login_acc', user['id'])
        row = self.db.execute('SELECT pw FROM users WHERE id=?', (user['id'],)).fetchone()
        if not check_pw(b.get('password') if isinstance(b.get('password'), str) else '', row[0]):
            self.limit('login_acc', user['id'])
            raise AccountError(403, 'Passwort falsch')
        return {'ok': True}

    # -- Klassen-Kennung des Kontos (dieselbe auf allen angemeldeten Geräten) --
    def get_member(self, uid):
        row = self.db.execute('SELECT mid, token FROM account_members WHERE user=?', (uid,)).fetchone()
        return {'id': row[0], 'token': row[1]} if row else None

    def set_member(self, uid, mid, token):
        self.db.execute('INSERT OR REPLACE INTO account_members VALUES (?,?,?,?)', (uid, mid, token, now()))

    def sessions(self, user):
        rows = self.db.execute('SELECT created, expires, device FROM sessions WHERE user=? ORDER BY created DESC', (user['id'],)).fetchall()
        return {'sessions': [{'created': r[0] * 1000, 'device': r[2]} for r in rows]}

    # -- Weiterleitung der Anfragen --
    def route(self, method, p, body, token, ip):
        """p = Pfad nach /api/account. Gibt (status, antwort) zurück."""
        if method == 'POST' and p == ['register']:
            return 201, self.register(body(), ip)
        if method == 'POST' and p == ['resend']:
            return 200, self.resend(body(), ip)
        if method == 'POST' and p == ['verify']:
            return 200, self.verify(body())
        if method == 'POST' and p == ['login']:
            return 200, self.login(body(), ip)
        if method == 'POST' and p == ['reset']:
            return 200, self.reset_request(body(), ip)
        if method == 'POST' and p == ['reset', 'confirm']:
            return 200, self.reset_confirm(body())
        if method == 'POST' and p == ['logout']:
            return 200, self.logout(token)
        user = self.user_of(token)
        if method == 'GET' and p == []:
            return 200, user
        if method == 'PUT' and p == []:
            return 200, self.rename(user, body())
        if method == 'POST' and p == ['password']:
            return 200, self.change_password(user, body())
        if method == 'GET' and p == ['sessions']:
            return 200, self.sessions(user)
        if method == 'POST' and p == ['check']:
            return 200, self.check(user, body())
        if method == 'POST' and p == ['delete']:
            return 200, self.delete(user, body())
        raise AccountError(404, 'Nicht gefunden')
