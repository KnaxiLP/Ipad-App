#!/usr/bin/env python3
"""Geteilte Diagramme (Personenkonstellationen, Schaubilder, Vergleiche) vom Orbit-Server
zurückholen – z. B. nachdem die App auf dem iPad gelöscht wurde.

Der Server speichert von jedem geteilten Diagramm den vollständigen Inhalt. Dieses Skript macht
daraus eine Datei, die man in Orbit über Info → „Sicherung laden“ einliest. Dabei werden nur
Notizen HINZUGEFÜGT – Einstellungen, Noten usw. bleiben unverändert.

Auf dem Raspberry Pi im Ordner des Servers:

    python3 wiederherstellen.py                      # zeigt alle Diagramme auf dem Server
    python3 wiederherstellen.py --owner ID           # nur die einer Person (Orbit-Kennung)
    python3 wiederherstellen.py --owner ID --serve   # … und zum Herunterladen anbieten

Mit --serve läuft kurz ein kleiner Webserver: die angezeigte Adresse in Safari auf dem iPad
öffnen, die Datei laden („In Dateien sichern“), dann in Orbit Info → „Sicherung laden“.
Beenden mit Strg+C.
"""
import argparse
import http.server
import json
import os
import socket
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
KINDS = {'kmap', 'cmp'}


def main():
    ap = argparse.ArgumentParser(description='Geteilte Diagramme vom Orbit-Server zurückholen')
    ap.add_argument('--data', default=os.environ.get('ORBIT_DATA', os.path.join(HERE, 'orbit-data.json')),
                    help='Datendatei des Servers (Standard: orbit-data.json neben diesem Skript)')
    ap.add_argument('--owner', help='nur Diagramme dieser Orbit-Kennung (z. B. m…)')
    ap.add_argument('--name', help='nur Diagramme, deren Ersteller-Name das enthält')
    ap.add_argument('--out', default='Orbit-Wiederherstellung.json', help='Ausgabedatei')
    ap.add_argument('--serve', action='store_true', help='Datei kurz im Netzwerk zum Herunterladen anbieten')
    ap.add_argument('--port', type=int, default=8765)
    a = ap.parse_args()

    if not os.path.exists(a.data):
        sys.exit(f'Datendatei nicht gefunden: {a.data}\n(Pfad mit --data angeben, z. B. den aus ORBIT_DATA)')
    with open(a.data, encoding='utf-8') as f:
        db = json.load(f)
    docs = list((db.get('docs') or {}).values())
    if a.owner:
        docs = [d for d in docs if d.get('owner') == a.owner]
    if a.name:
        docs = [d for d in docs if a.name.lower() in str(d.get('ownerName', '')).lower()]
    docs = [d for d in docs if d.get('kind') in KINDS and isinstance(d.get('data'), dict)]
    docs.sort(key=lambda d: d.get('updated', 0))

    if not docs:
        sys.exit('Keine passenden Diagramme gefunden.')
    print(f'{len(docs)} Diagramm(e):')
    for d in docs:
        when = time.strftime('%d.%m.%Y %H:%M', time.localtime(d.get('updated', 0) / 1000))
        art = 'Vergleich' if d['kind'] == 'cmp' else ('Schaubild' if d['data'].get('flavor') == 'free' else 'Konstellation')
        print(f"  – {d.get('title') or '(ohne Titel)'}  [{art}, {d.get('ownerName', '?')}, zuletzt {when}, Kennung {d.get('owner')}]")

    now = int(time.time() * 1000)
    notes = []
    for d in docs:
        notes.append({
            'id': 'r' + str(d['id']),
            'title': d.get('title') or '',
            'kind': d['kind'],
            d['kind']: d['data'],
            'paper': 'grid',
            'pages': [{'strokes': []}],
            'created': d.get('created', now),
            'updated': d.get('updated', now),
        })
    out = {'app': 'Orbit', 'backup': 1, 'notesOnly': True,
           'date': time.strftime('%Y-%m-%dT%H:%M:%S'), 'local': {}, 'notes': notes}
    path = os.path.join(HERE, a.out) if not os.path.isabs(a.out) else a.out
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False)
    print(f'\nGespeichert: {path}')

    if a.serve:
        name = os.path.basename(path)
        body = open(path, 'rb').read()

        class H(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Disposition', f'attachment; filename="{name}"')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.connect(('10.255.255.255', 1))
            ip = s.getsockname()[0]
            s.close()
        except OSError:
            ip = 'IP-DES-PI'
        print(f'\nIm Safari auf dem iPad öffnen:  http://{ip}:{a.port}/{name}')
        print('(iPad und Pi im selben WLAN) – danach Strg+C zum Beenden')
        http.server.HTTPServer(('0.0.0.0', a.port), H).serve_forever()


if __name__ == '__main__':
    main()
