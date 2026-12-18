# Orbit-Klassenserver auf dem Raspberry Pi

Der Server speichert **Klassen, geteilte Hausaufgaben und Schulaufgaben**. Alles liegt in **einer einzigen Datei** (`orbit-data.json`). Es gibt keine Datenbank-Software und nichts zu installieren außer dem Skript selbst. Python 3 ist auf dem Raspberry Pi schon dabei.

Untis läuft weiter über den Cloudflare-Worker. Dieser Server hat damit nichts zu tun.

---

## 1. Skript auf den Pi bringen

Auf dem Pi ein Terminal öffnen (oder per `ssh pi@raspberrypi.local`):

```bash
mkdir -p ~/orbit && cd ~/orbit
curl -fsSLO https://raw.githubusercontent.com/KnaxiLP/Ipad-App/claude/exciting-cray-gdxnse/orbit-server/orbit_server.py
```

Alternativ die Datei per USB-Stick kopieren.

Kurz testen:

```bash
python3 orbit_server.py
```

Es erscheint `Orbit-Server läuft auf Port 8787 …`. In einem zweiten Terminal:

```bash
curl http://localhost:8787/api/ping
# → {"ok": true, "app": "Orbit", "version": 1}
```

Mit **Strg+C** beenden.

## 2. Automatisch starten (auch nach einem Neustart)

```bash
sudo nano /etc/systemd/system/orbit.service
```

Diesen Inhalt einfügen (`pi` durch deinen Benutzernamen ersetzen, falls er anders heißt):

```ini
[Unit]
Description=Orbit-Klassenserver
After=network-online.target

[Service]
User=pi
WorkingDirectory=/home/pi/orbit
ExecStart=/usr/bin/python3 /home/pi/orbit/orbit_server.py
Environment=ORBIT_PORT=8787
Environment=ORBIT_ORIGINS=https://knaxilp.github.io
Restart=always

[Install]
WantedBy=multi-user.target
```

Speichern mit Strg+O, Enter, Strg+X. Dann:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now orbit
systemctl status orbit        # sollte „active (running)“ zeigen
```

`ORBIT_ORIGINS` ist die Adresse, unter der die App läuft (ohne `/Ipad-App/` am Ende). Nur von dort nimmt der Server Anfragen an. Mehrere Adressen trennst du mit Kommas.

## 3. Von überall erreichbar machen (HTTPS)

Die App läuft über **https**, also muss auch der Server über https erreichbar sein. Sonst blockiert der Browser die Verbindung. Außerdem sollen die anderen aus der Klasse auch von zu Hause darauf zugreifen können. Am einfachsten geht das ohne Router-Einstellungen über **Tailscale Funnel**. Das ist kostenlos und gibt dem Server eine feste Adresse.

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up                 # Link öffnen und kostenlos anmelden
sudo tailscale funnel --bg 8787
```

Beim ersten Mal zeigt `tailscale funnel` einen Link. Damit schaltest du Funnel für dein Konto frei, danach den Befehl noch einmal ausführen. Am Ende steht die Adresse da, etwa:

```
https://raspberrypi.tail1234.ts.net
```

Diese Adresse ist dein **Klassen-Server**. Prüfen kannst du sie im Browser: `https://raspberrypi.tail1234.ts.net/api/ping`.

**Nur zum Ausprobieren** geht auch ein Cloudflare-Schnelltunnel. Die Adresse ändert sich dabei aber bei jedem Start:

```bash
cloudflared tunnel --url http://localhost:8787
```

## 4. In der App

**Einstellungen → Klassen-Server**: Adresse eintragen, deinen Namen eingeben, dann auf **Speichern & testen** tippen.

Danach geht es unter **Klasse** weiter:
- **Klasse erstellen:** Du bekommst einen 6-stelligen Code und schickst ihn den anderen („Einladen“).
- **Klasse beitreten:** Den Code eingeben.

Beim Eintragen einer Hausaufgabe oder Schulaufgabe wählst du **👥 Klasse** oder **🔒 Nur für mich**.

---

## Die Datendatei

Alles steht in `~/orbit/orbit-data.json`. Die Datei ist lesbar, aber bitte nicht bearbeiten, während der Server läuft. Aufbau (gekürzt):

```json
{
  "version": 1,
  "classes": {
    "fBjeTScL7xw9": {
      "id": "fBjeTScL7xw9",
      "name": "10b",
      "code": "K7XM2Q",
      "created": 1792127635815,
      "members": {
        "mAbc…": { "name": "Max", "token": "<sha256>", "role": "owner", "joined": 1792…, "seen": 1792… }
      },
      "homework": {
        "sXyz…": { "su": "M", "suLong": "Mathematik", "text": "S. 42 Nr. 3", "due": "2026-10-19", "assigned": "2026-10-16",
                   "author": "mAbc…", "authorName": "Max", "created": 1792…, "updated": 1792…, "deleted": false }
      },
      "exams": {
        "sQrs…": { "su": "M", "kind": "Schulaufgabe", "title": "1. Schulaufgabe", "date": "2026-10-21", "topics": "Brüche",
                   "author": "mAbc…", "authorName": "Max", "created": 1792…, "updated": 1792…, "deleted": false }
      }
    }
  }
}
```

- Zeiten sind Millisekunden seit 1970, Daten im Format `JJJJ-MM-TT`.
- **„Erledigt“ wird nicht gespeichert.** Das bleibt auf jedem Gerät persönlich.
- Gelöschte Einträge bleiben 60 Tage als `"deleted": true` stehen, damit alle Geräte das Löschen mitbekommen. Danach verschwinden sie.
- Die Geräte-Schlüssel (`token`) werden nur als Prüfsumme (SHA-256) gespeichert.

### Sicherung

Der Server legt **jeden Tag automatisch** eine Kopie in `~/orbit/backups/` an und behält die letzten 14. Zum Zurückspielen:

```bash
sudo systemctl stop orbit
cp ~/orbit/backups/orbit-data-2026-10-16.json ~/orbit/orbit-data.json
sudo systemctl start orbit
```

## Rechte

| | Mitglied | Ersteller der Klasse |
|---|---|---|
| Einträge sehen und abhaken | ✓ | ✓ |
| Eigene Einträge ändern und löschen | ✓ | ✓ |
| Fremde Einträge ändern und löschen | – (nur für sich ausblenden) | ✓ |
| Code erneuern, umbenennen, Mitglieder entfernen | – | ✓ |

Verlässt der Ersteller die Klasse, übernimmt das am längsten dabei gewesene Mitglied.

### Geteilte Diagramme (Personenkonstellation, Vergleich)

Ab App-Version 9.3 kann man Diagramme über den Server teilen – unabhängig von Klassen. Sie liegen in derselben Datei unter `"docs"`.

| | Link „Nur lesen“ | Link „Mitbearbeiten“ | wer freigegeben hat |
|---|---|---|---|
| Ansehen, durchblättern, exportieren | ✓ | ✓ | ✓ |
| Ändern (kommt bei allen an) | – | ✓ | ✓ |
| Link erneuern (alter wird ungültig), Freigabe beenden | – | – | ✓ |

Die Links enthalten einen langen geheimen Schlüssel; auf dem Server stehen nur Prüfsummen davon. Höchstens 200 Freigaben pro Gerät, je Diagramm bis 2 MB.

## Datenschutz

- Gespeichert werden nur Vornamen bzw. Spitznamen, Hausaufgaben und Prüfungstermine. Keine Noten, keine Passwörter, kein Untis.
- Wer den Code kennt, kann beitreten. Wenn der Code die Runde gemacht hat: **Neuer Code**. Wer schon drin ist, bleibt drin, Unbekannte entfernst du als Ersteller.
- Gegen Code-Raten sind pro Internet-Adresse höchstens 10 Beitrittsversuche pro Minute erlaubt.

## Probleme

| Meldung in der App | Lösung |
|---|---|
| „Server nicht erreichbar“ | Läuft der Dienst? `systemctl status orbit`. Funktioniert `…/api/ping` im Browser? |
| Ping geht im Browser, aber nicht in der App | `ORBIT_ORIGINS` passt nicht zur App-Adresse → in `orbit.service` anpassen, dann `sudo systemctl restart orbit`. |
| „Code nicht gefunden“ | Tippfehler, oder der Code wurde erneuert. |
| „Du bist nicht (mehr) in dieser Klasse“ | Du wurdest entfernt. Mit dem Code neu beitreten. |

Log ansehen: `journalctl -u orbit -f`

## Server aktualisieren (ein Befehl)

Im Server-Ordner auf dem Pi:

```bash
cd ~/orbit
bash update.sh
```

Das Skript sichert zuerst `orbit-data.json` (nach `backups/vor-update-…json`), holt die neuesten
Server-Dateien, prüft sie, startet den Dienst neu und testet ihn. Beim allerersten Mal das Skript
selbst holen:

```bash
cd ~/orbit && curl -fsSLO https://raw.githubusercontent.com/KnaxiLP/Ipad-App/claude/exciting-cray-gdxnse/orbit-server/update.sh && bash update.sh
```

## Geteilte Diagramme zurückholen (z. B. nach Löschen der App)

Der Server speichert den vollständigen Inhalt jedes geteilten Diagramms (Konstellation, Schaubild,
Vergleich). Mit `wiederherstellen.py` macht man daraus eine Datei für Orbit:

```sh
cd ~/orbit-server            # Ordner, in dem orbit_server.py liegt
python3 wiederherstellen.py                         # alle Diagramme anzeigen (mit Kennung)
python3 wiederherstellen.py --owner DEINE-KENNUNG --serve
```

Mit `--serve` zeigt das Skript eine Adresse (`http://…:8765/…`). Die in **Safari auf dem iPad**
öffnen (gleiches WLAN), die Datei „In Dateien sichern“, dann in Orbit **Info → „Sicherung laden“**.
Es werden nur Notizen hinzugefügt – Einstellungen und vorhandene Notizen bleiben. Danach Strg+C.
Liegt die Datendatei woanders (ORBIT_DATA), den Pfad mit `--data /pfad/orbit-data.json` angeben.

## Konten: Mailversand einrichten (für E-Mail-Bestätigung und „Passwort vergessen“)

Der Server verschickt 6-stellige Codes über ein Postfach deiner Domain (z. B. bei Strato
`noreply@knaxi.eu`). Im Server-Ordner die Datei `orbit-mail.conf` anlegen:

```bash
cd ~/orbit
nano orbit-mail.conf
```

```ini
ORBIT_SMTP_HOST=smtp.strato.de
ORBIT_SMTP_PORT=465
ORBIT_SMTP_USER=noreply@knaxi.eu
ORBIT_SMTP_PASS=DAS-POSTFACH-PASSWORT
ORBIT_MAIL_FROM=Orbit <noreply@knaxi.eu>
```

Dann nur für dich lesbar machen und den Server neu starten:

```bash
chmod 600 orbit-mail.conf
sudo systemctl restart orbit
journalctl -u orbit -n 5      # sollte „Konten: an, Mailversand bereit“ zeigen
```

Das Passwort gehört **nur** in diese Datei auf dem Pi – nie ins Repo, nie in einen Chat.
Die Konten liegen in `orbit-accounts.db` (SQLite) neben `orbit-data.json`; täglich wird eine Kopie
nach `backups/` gelegt (die letzten 14 bleiben).


## Cloud-Sicherung (cloud.py)

Wer ein Orbit-Konto hat, kann in der App unter Einstellungen → Cloud-Sicherung seine Notizen,
Seitenbilder und Einstellungen auf diesem Server sichern – mit Versionen zum Zurückholen.

- Die Daten liegen im Ordner `cloud/` neben `orbit-data.json`, das Verzeichnis dazu in
  `orbit-accounts.db` (wird täglich nach `backups/` kopiert; der Ordner `cloud/` selbst nicht).
- Bei **Ende-zu-Ende**-Konten ist alles auf dem Gerät verschlüsselt. Der Server sieht nur
  Kennungen, Größen, Zeiten und die Zahl der Notizen – keine Titel, keine Inhalte. Auch das
  Passwort selbst bekommt der Server nie, nur einen daraus abgeleiteten Prüfwert.
- Speicher je Konto: 2048 MB. Ändern mit `Environment=ORBIT_CLOUD_QUOTA_MB=…` in der systemd-Unit.
  Ist die Platte fast voll (unter 5 GB frei), nimmt der Server nichts mehr an.
- Alte Versionen werden automatisch ausgedünnt (die letzten 10, dann je Tag/Woche/Monat eine).
- **Geräte-Abgleich** (ab App 11.39): Jedes Gerät eines Kontos lädt seine Änderungen als neue Version hoch und
  holt sich die neueste. Dafür fragt die App alle ~30 s `GET /api/cloud/head` (nur die neueste Version, sehr klein).
  Eine neue Version schickt die App mit `parent` (der Version, auf der sie aufbaut); ist inzwischen eine andere
  die neueste, antwortet der Server mit 409 und die App gleicht erst ab. Ältere Server ohne `head`/`parent`
  funktionieren weiter, nur ohne diesen Schutz bei gleichzeitigem Hochladen.
- Wird ein Konto gelöscht, wird seine Cloud-Sicherung mitgelöscht.
- Beim Start steht im Log: `Cloud-Sicherung: an`.

## Live-Notizen (livenotes.py)

Notizen lassen sich in der App über „… → Teilen & gemeinsam schreiben“ freigeben. Es gibt zwei
Links: „Nur lesen“ und „Mitbearbeiten“. Zum Öffnen braucht man **kein Konto** – nur den Link.
Mehrere Leute schreiben gleichzeitig; fremde Striche erscheinen nach etwa einer halben Sekunde.

- Daten: `orbit-live.db` neben `orbit-data.json` (nur für den Dienst lesbar), täglich nach
  `backups/orbit-live-JJJJ-MM-TT.db` gesichert (die letzten 7 bleiben).
- Die Links selbst stehen nirgends auf dem Server, nur ihre Prüfsummen. „Neu“ in der App macht
  einen Link ungültig, „Freigabe beenden“ löscht die Notiz vom Server (die Notiz auf den Geräten bleibt).
- Grenzen: 200 freigegebene Notizen je Person, 400 MB je Notiz (inkl. PDF-Seiten), 5 GB Plattenreserve.
- Live-Notizen sind **nicht** Ende-zu-Ende verschlüsselt – der Server muss sie lesen können, damit
  andere ohne Konto mitschreiben können.
- Beim Start steht im Log: `Live-Notizen: an`.

## Pakete (pakete.py) – Notizen per Code weitergeben

In der App: Notiz-Menü → „Kopie verschicken“. Entweder als `.orbit`-Datei (geht ohne Server) oder per
8-stelligem Code (z. B. `ABCD-EFGH`) über diesen Server – einmal, mehrmals (2–100) oder dauerhaft.
Absicherung wahlweise: keine, 2-stelliger Bestätigungscode (5 Fehlversuche → gesperrt, bis der Absender
freigibt) oder „Absender bestätigt jede Anfrage“ (beide sehen dieselbe 2-stellige Zahl).

- Ende-zu-Ende: Aus dem Code macht die App Kennung + Schlüssel (PBKDF2). Der Server sieht nur die Kennung
  und verschlüsselte Bytes – keinen Titel, keinen Inhalt, keine Namen der Absender.
- Ablage: Ordner `pakete/` (chmod 700), je Paket eine `.json` (Verwaltung) und eine `.bin` (Inhalt).
- Grenzen: 150 MB je Paket, 6 GB insgesamt, 5 GB müssen frei bleiben, 30 neue Freigaben pro Stunde je IP,
  60 Code-Abfragen je 10 Minuten je IP (gegen Durchprobieren).
- Aufräumen: Einmal-Pakete sind nach dem Abholen weg, sonst nach Ablauf (1/7/30 Tage); dauerhafte nach
  einem Jahr ohne Nutzung.

## Datei-Eingang (inbox.py) – „In Orbit importieren“ auf dem iPad

Home-Bildschirm-Apps können auf dem iPad nicht im Teilen-Menü erscheinen. Der Umweg: Ein Kurzbefehl
schickt die Datei an diesen Server, Orbit holt sie beim nächsten Öffnen ab und importiert sie.

- Liegt `inbox.py` neben `orbit_server.py`, ist der Eingang an (Log: `Datei-Eingang: an`).
- Dateien liegen in `inbox/` (Ordner nur für den Orbit-Dienst lesbar, chmod 700), je Gerät ein Unterordner
  (Name = Hash des geheimen Schlüssels aus der App – der Schlüssel selbst wird nicht gespeichert).
- Alles wird nach dem Abholen gelöscht, spätestens nach 48 Stunden.
- Grenzen: 150 MB je Datei, 25 Dateien / 400 MB je Gerät, 4 GB insgesamt, 5 GB müssen auf dem Pi frei bleiben,
  60 Uploads pro Stunde je IP.
- Einrichten des Kurzbefehls: in der App unter Einstellungen → „Dateien importieren (iPad)“ – dort stehen alle
  Schritte und die persönliche Adresse zum Kopieren.
