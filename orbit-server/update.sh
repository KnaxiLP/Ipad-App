#!/bin/bash
# Orbit-Server auf dem Raspberry Pi aktualisieren – ein Befehl für alles:
#   1. Sicherung der Daten (orbit-data.json → backups/vor-update-…json)
#   2. neueste Server-Dateien von GitHub holen
#   3. prüfen, Dienst neu starten, testen
#
# Aufruf im Server-Ordner (z. B. ~/orbit):   bash update.sh
set -e
cd "$(dirname "$0")"
BRANCH="claude/exciting-cray-gdxnse"
RAW="https://raw.githubusercontent.com/KnaxiLP/Ipad-App/$BRANCH/orbit-server"
PORT="${ORBIT_PORT:-8787}"

echo "== 1/3 Sicherung"
mkdir -p backups
if [ -f orbit-data.json ]; then
  cp orbit-data.json "backups/vor-update-$(date +%F-%H%M).json"
  echo "   gesichert: backups/vor-update-$(date +%F-%H%M).json"
else
  echo "   (noch keine orbit-data.json – nichts zu sichern)"
fi

echo "== 2/3 Neueste Dateien holen"
for f in orbit_server.py accounts.py cloud.py livenotes.py inbox.py pakete.py wiederherstellen.py update.sh; do
  curl -fsSL "$RAW/$f" -o "$f.neu"
  mv "$f.neu" "$f"
  echo "   $f"
done
python3 -m py_compile orbit_server.py accounts.py cloud.py livenotes.py inbox.py pakete.py   # bricht ab, falls eine Datei kaputt angekommen ist

echo "== 3/3 Neu starten (fragt evtl. nach deinem Passwort)"
sudo systemctl restart orbit
sleep 2
if curl -fsS "http://localhost:$PORT/api/ping"; then
  echo
  echo "✓ Orbit-Server läuft wieder."
else
  echo
  echo "✗ Server antwortet nicht. Bitte diese Ausgabe schicken:"
  sudo systemctl status orbit --no-pager | tail -20
  exit 1
fi
