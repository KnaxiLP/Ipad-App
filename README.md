# Orbit – die Schul-App für iPad und Surface

Eine einfache Website, die sich auf dem iPad wie eine echte App anfühlt
(Progressive Web App): eigenes Icon auf dem Home-Bildschirm, Vollbild ohne
Safari-Leisten, funktioniert offline und speichert Daten auf dem Gerät.

**Inhalt:** Startseite mit Uhr, Aufgabenliste, **Notenrechner**, **Notizen zum
Schreiben mit dem Apple Pencil**, **Klammern zum Kopieren**, **Python-Editor**, Zähler und Info-Seite.
Auf dem iPad mit Seitenleiste, auf schmalen Bildschirmen (iPhone, Split View)
mit Tab-Leiste unten. Hell- und Dunkelmodus automatisch.

## Online stellen (GitHub Pages)

Die Seite muss über **HTTPS** erreichbar sein. Am einfachsten:

1. Auf GitHub: **Settings → Pages**
2. Unter *Source* „Deploy from a branch“ wählen, den Branch und `/ (root)` auswählen, speichern
3. Nach ~1 Minute ist die App unter `https://<benutzername>.github.io/Ipad-App/` erreichbar

## Auf dem iPad installieren

1. Die URL in **Safari** öffnen
2. Auf **Teilen** tippen (Quadrat mit Pfeil nach oben)
3. **„Zum Home-Bildschirm“** wählen → **Hinzufügen**

Jetzt startet die Seite vom Home-Bildschirm aus wie eine App.

## Notenrechner

- Fächer anlegen (oder mit einem Tipp die Standard-Fächer hinzufügen)
- Noten 1–6 mit Tendenz: `2+` = 1,75 · `2` = 2,0 · `2-` = 2,25
- Schriftlich und mündlich getrennt; Gewichtung pro Fach einstellbar (Tippen auf den Fachnamen)
- Schnitt pro Fach und Gesamtschnitt (auch auf der Startseite)
- Tippen auf eine Note löscht sie

## Notizen

- Schreiben mit dem **Apple Pencil**: glatte Linien mit Druckstärke, leichte Glättung gegen Zittern
- Füller (reagiert auf Druck), Kugelschreiber (gleichmäßig), Textmarker und Radierer; 5 Farben und 3 Stärken; Rückgängig und Wiederholen
- Papier: blanko, liniert, kariert oder gepunktet; beliebig viele Seiten
- **☝️-Schalter:** Ohne Pencil zeichnet der Finger (zum Scrollen zwei Finger nehmen).
  Sobald der Pencil benutzt wird, schaltet die App automatisch um: Dann schreibt nur
  noch der Stift und der Finger scrollt. So stört der Handballen nicht.
- Mehrere Notizen (📒), Titel oben eingeben
- **Formen erkennen** wie in Goodnotes: Strich zeichnen und den Stift am Ende kurz stillhalten → gerade Linie, Kreis/Ellipse, Dreieck, Rechteck oder Winkel; danach ohne Absetzen weiterziehen = größer/kleiner
- Handballen wird ignoriert, solange der Stift schreibt oder in der Nähe ist
- Radiergummi-Ende oder Seitentaste am Stift (z. B. Surface Pen) radiert
- Läuft auf iPad **und** Windows-Tablets wie dem Surface (dort übernimmt die App Finger-Scrollen und Zoomen selbst)
- **Zoomen** mit zwei Fingern (oder − / + in der Leiste, Tippen auf die Prozentzahl = 100 %)
- **Textfelder** (T-Werkzeug): tippen = neues Feld oder vorhandenes bearbeiten, ziehen = verschieben; Farbe/Größe aus der Leiste; kommt als echter Text ins PDF
- **Import** (⋯ → „PDF oder Bild importieren“): PDFs werden zu einer neuen Notiz, auf der man schreiben kann; Bilder kommen als neue Seite dazu. **`.goodnotes`-Dateien** lassen sich direkt importieren (siehe unten).
- Alles ist **Vektorgrafik (SVG)**: Schrift bleibt in jeder Größe gestochen scharf
- Export als **PDF (Vektor)**, ideal zum Import in Goodnotes, oder als Bild (⋯ → Teilen). Am iPad öffnet sich das Teilen-Menü, am Surface/Windows ein „Speichern unter“-Fenster (sonst landet die Datei in „Downloads“)
- Alles wird nur auf dem Gerät gespeichert

## Voreinstellungen (`config.js`)

In `config.js` stehen die Adressen für die Schule: Klassen-Server `https://orbit.knaxi.eu`, WebUntis `ak-gym-schwabach.webuntis.com` und Schule `ak-gym-schwabach`. Sie werden auf jedem Gerät automatisch eingetragen, solange das Feld leer ist. **Benutzername, Passwort und Name** gibt jeder selbst ein. Wer schon eigene Werte eingetragen hat, behält sie.

## Klasse (Orbit-Server)

Mit einem eigenen kleinen Server, z. B. auf einem **Raspberry Pi**, kann eine Klasse Hausaufgaben und Schulaufgaben teilen. Einrichtung: [`orbit-server/ANLEITUNG.md`](orbit-server/ANLEITUNG.md). Die „Datenbank“ ist eine einzige JSON-Datei.

- **Klasse → Klasse erstellen:** Du bekommst einen 6-stelligen Code. Über **Einladen** schickst du ihn an die anderen.
- **Klasse beitreten:** Code eingeben. Man kann in mehreren Klassen bzw. Kursen sein.
- Beim Eintragen von Hausaufgaben (auch direkt im Stundenplan) und Schulaufgaben wählst du **👥 Klasse** oder **🔒 Nur für mich**.
- Geteilte Einträge zeigen „👥 10b · von Max“. Ändern und löschen kann nur, wer es eingetragen hat (oder der Ersteller der Klasse). Alle anderen können fremde Einträge für sich ausblenden.
- **Erledigt** ist immer persönlich: Wenn du abhakst, ändert sich bei den anderen nichts.
- Abgleich alle 2 Minuten, beim Öffnen und beim Zurückkehren in die App. Ohne Internet wartet alles in einer Warteschlange und wird später gesendet.

### Einladungslink (mit Installation)

Unter **Klasse → Einladen** bzw. **Link kopieren** gibt es einen Link wie `…/Ipad-App/?install&klasse=K7XM2Q`. Wer ihn öffnet:

- **iPad/iPhone:** bekommt eine Schritt-für-Schritt-Anleitung (Teilen → „Zum Home-Bildschirm“ → „Hinzufügen“). Die installierte App startet mit dem Code und tritt automatisch bei. Falls das einmal nicht klappt, ist der Code schon kopiert: in Orbit unter **Klasse** auf 📋 tippen.
- **Surface/Windows, Android:** bekommt einen Knopf **„Orbit installieren“**. Nach dem Installieren tritt Orbit beim ersten Start der Klasse bei.
- **Ohne Installieren beitreten** geht auch, dann einfach im Browser.

Eine Webseite kann Apps nie ganz von selbst auf den Home-Bildschirm legen, auf iPad und iPhone erlaubt Apple das nicht. Den letzten Tipp macht man deshalb immer selbst.

## Schulaufgaben-Planer

Bereich **Schulaufgaben**: Fach, Art (Schulaufgabe, Kurzarbeit, Stegreifaufgabe, Test, Referat, Abgabe, KASL …), Datum, Titel und Stoff eintragen, privat oder mit der Klasse geteilt.

- Nach Monaten sortiert, mit Countdown („in 5 Tagen“). Prüfungen in den nächsten 3 Tagen erscheinen rot.
- Im **Stundenplan** trägt die Stunde des Fachs an dem Tag ein rotes Kürzel (SA, KA, Ex …).
- Die Startseite zeigt die nächste Prüfung.
- Vergangene Prüfungen liegen eingeklappt unten.

## Untis-Stundenplan

Der Bereich **Stundenplan** zeigt deinen Plan live aus WebUntis: Fächer in den Untis-Farben, **Entfall** (rot, durchgestrichen), **Änderungen** wie Vertretung oder Raumwechsel (orange, alter Lehrer/Raum durchgestrichen) und die laufende Stunde (blau umrandet). Eine Stunde antippen zeigt alle Infos. Mit ‹ › blätterst du durch die Wochen. Solange die App offen ist, aktualisiert sie sich etwa alle 15 Minuten; ↻ lädt sofort neu. Ohne Internet siehst du den zuletzt geladenen Stand. Auf der Startseite steht die aktuelle bzw. nächste Stunde.

### Hausaufgaben

Eine Stunde antippen → unten **Hausaufgabe eintragen**. Die Fälligkeit steht automatisch auf der **nächsten Stunde desselben Fachs** laut Untis (fällt die aus, auf der danach); bei Bedarf das Datum ändern. Am iPad kann man mit dem Pencil direkt ins Feld schreiben (Kritzeln), am Surface mit dem Stift.

- Stunden, in denen etwas fällig ist, tragen im Plan ein **HA**.
- Die Hausaufgaben stehen auch unter **Aufgaben** (mit Fach und Fälligkeit, Überfälliges rot).
- Die Startseite zeigt, was **bis zum nächsten Schultag** fällig ist – freitags also bis Montag.

### Hausaufgaben-Übersicht

Eigener Bereich **Hausaufgaben** in der Seitenleiste:

- Gruppiert nach Fälligkeit: **Überfällig** (rot), **Heute**, **Morgen**, die nächsten Tage, **Später**. Der farbige Streifen zeigt das Fach in der Untis-Farbe.
- Oben schnell eintragen: Text, Fach wählen (aus deinem Stundenplan) – die Fälligkeit springt automatisch auf die nächste Stunde des Fachs. „Anderes Fach …“ für Fächer, die nicht im Plan stehen.
- **Filter** nach Fach (mit Anzahl offener Aufgaben).
- Antippen = bearbeiten (Text, Fach, Datum, löschen); Kreis = erledigt. Erledigte sind unten eingeklappt und lassen sich gesammelt löschen.
- Die Karte auf der Startseite führt direkt hierher.

### Notiz zum Fach

Im Stunden-Fenster **„📝 Notiz zu …“**: öffnet die heutige Notiz im Ordner des Fachs (z. B. „Physik“) oder legt eine neue an („Physik 12.10.“). Den Ordner legt die App beim ersten Mal selbst an.

### Änderungen und Mitteilungen

Bei jeder Aktualisierung vergleicht die App mit dem letzten Stand. Neue **Ausfälle, Vertretungen, Raumänderungen und Hinweise** erscheinen oben im Stundenplan („Neu im Plan“) und auf der Startseite. Mit **Einstellungen → Mitteilungen bei Änderungen** kommen sie zusätzlich als Mitteilung – solange die App geöffnet ist oder im Hintergrund läuft (am iPad nur als installierte App ab iPadOS 16.4). Ist die App ganz geschlossen, prüft niemand den Plan; die Änderungen erscheinen dann beim nächsten Öffnen.

### Einrichten

**1. Proxy anlegen (einmalig, kostenlos).** Browser dürfen WebUntis nicht direkt abfragen. Ein kleiner eigener Cloudflare-Worker leitet die Anfragen weiter:

1. Auf [cloudflare.com](https://dash.cloudflare.com/sign-up) ein kostenloses Konto anlegen.
2. **Workers & Pages → Create → Create Worker**, Name z. B. `untis-proxy`, **Deploy**.
3. **Edit code**, den Inhalt von [`untis-proxy/worker.js`](untis-proxy/worker.js) komplett hineinkopieren, **Deploy**.
4. Läuft die App nicht unter `https://knaxilp.github.io`, oben in `ALLOWED_ORIGINS` die eigene Adresse eintragen.
5. Die Adresse des Workers kopieren, z. B. `https://untis-proxy.dein-name.workers.dev`.

Der Worker leitet nur an `*.webuntis.com` weiter, nur für deine App, und speichert nichts.

**2. In der App:** Einstellungen → **Untis-Stundenplan**: Server (z. B. `mese.webuntis.com`), Schule (steht in der WebUntis-Adresse hinter `school=`), Benutzer, Passwort und die Proxy-Adresse eintragen → **Speichern & testen**.

### Datenschutz

- Die Zugangsdaten liegen nur auf deinem Gerät. Das Passwort kommt **nicht** in die Sicherungsdatei (Info → Sicherung) und muss nach einem Wiederherstellen auf einem neuen Gerät neu eingegeben werden.
- Bei jeder Aktualisierung meldet sich die App an, holt die Woche und meldet sich wieder ab. Passwort und Stundenplan laufen dabei über deinen eigenen Worker.
- **Zugangsdaten nie ins Repository hochladen** (z. B. eine `untis_config.json`).
- „Abmelden“ löscht Zugangsdaten und gespeicherten Plan vom Gerät.

## Goodnotes-Import

In Goodnotes die Notiz teilen → **Exportieren → Goodnotes** (`.goodnotes`-Datei), dann hier ⋯ → „PDF oder Bild importieren“ (als Seiten oder als neue Notiz).

- Übernommen werden: Titel, Seiten, PDF-Hintergründe (z. B. eingescannte Blätter), Handschrift in Farbe und Dicke, Textmarker und Linien-Formen – aus älteren und neueren Goodnotes-Versionen. Danach kann man normal weiterschreiben, radieren, mit dem Lasso verschieben usw.
- Goodnotes-Seiten sind oft schmaler als A4. Sie werden ganz auf die Seite eingepasst.
- Noch nicht übernommen: getippte Textfelder und eingefügte Bilder. Die App sagt nach dem Import, wie viele Elemente fehlen. Für solche Seiten den Umweg über Goodnotes → Exportieren → PDF nehmen.
- Das Goodnotes-Format ist nicht offen dokumentiert. Der Import wurde an echten Dateien nachgebaut.
- Braucht iPadOS 16.4 oder neuer. Für PDF-Hintergründe braucht der Import beim ersten Mal Internet.

## Klammern (für Goodnotes)

- Geschweifte Zusammenfassungs-Klammern: nach oben offen ︸, nach unten offen ︷, links `{`, rechts `}`
- Länge, Dicke und Farbe einstellbar; durchsichtiger Hintergrund
- **📋 Kopieren** und in Goodnotes einfügen, oder per Split View hinüberziehen
- Die Länge wird beim Erzeugen gesetzt, dadurch verzerrt die Strichdicke nicht

## Python

- Python-Programme schreiben und direkt auf dem iPad ausführen (mit [Pyodide](https://pyodide.org))
- Beim ersten Öffnen werden ca. 10 MB geladen, danach funktioniert es auch offline
- `input()` funktioniert: Die Eingabe erscheint direkt in der Ausgabe
- `matplotlib` für Diagramme, `numpy` usw. werden bei `import` automatisch geladen
- Zeilennummern, Fehlerzeile wird rot markiert, automatisches Einrücken nach `:`
- Leiste mit Sonderzeichen (`: ( ) " [ ]` …), die auf der iPad-Tastatur umständlich sind
- ⏹ Stopp beendet auch Endlosschleifen
- Mehrere Programme speicherbar, Beispiele: Zahlenraten, Einmaleins, Funktionsgraph …

**Technischer Hinweis:** Python läuft in einem Hintergrund-Worker. Bei `input()` wird
das Programm angehalten und nach der Eingabe neu gestartet. Bis zu dieser Stelle wird
alles unsichtbar „vorgespult“ (gleicher Zufalls-Seed, `sleep` wird übersprungen).
Programme, die z. B. von der Uhrzeit abhängen, können sich dadurch in Einzelfällen
anders verhalten als in normalem Python.

## Lokal testen

```bash
python3 -m http.server 8000
# dann http://localhost:8000 öffnen
```

## Dateien

| Datei | Zweck |
|---|---|
| `index.html` | Aufbau der App + iOS-Meta-Tags für den App-Modus |
| `style.css` | iOS-ähnliches Design |
| `app.js` | Logik (Navigation, Aufgaben, Zähler, Speichern) |
| `grades.js` | Notenrechner |
| `notes.js` | Notizen mit Stift |
| `goodnotes.js` | Import von `.goodnotes`-Dateien |
| `untis.js` | Stundenplan aus WebUntis |
| `homework.js` | Hausaufgaben-Übersicht |
| `exams.js` | Schulaufgaben-Planer |
| `orbit.js` | Klassen: Beitreten, Teilen, Abgleich mit dem Orbit-Server |
| `invite.js` | Einladungslink: Installations-Anleitung und automatisches Beitreten |
| `orbit-server/` | Server für den Raspberry Pi (Python, eine JSON-Datei) + Anleitung |
| `untis-proxy/worker.js` | Proxy für WebUntis (Cloudflare Worker) |
| `braces.js` | Klammern-Generator zum Kopieren |
| `python.js` | Python-Editor (Oberfläche) |
| `py-worker.js` | Führt Python im Hintergrund aus (Pyodide) |
| `manifest.webmanifest` | App-Name, Farben, Icons |
| `sw.js` | Service Worker für Offline-Nutzung |
| `icons/` | App-Icons (aus `icon.svg` erzeugt) |

> Neue Dateien müssen in `sw.js` in die `FILES`-Liste. Nach jeder Änderung die Version
> hochzählen (siehe „Versionen“), sonst bekommen die Geräte das Update nicht.

## Updates & Datensicherung

- **Info → „Nach Update suchen“** lädt die neueste Version. Offene Änderungen werden vorher gespeichert.
- Liegt eine neue Version bereit, erscheint unten **„Version … ist bereit – Jetzt aktualisieren“**.
- **Info → Version** zeigt die Version, die gerade wirklich läuft; ist auf dem Server eine neuere, steht darunter „Neueste Version … – Update verfügbar“.
- Notizen, Noten, Aufgaben und Python-Programme bleiben bei Updates erhalten, weil sie getrennt von den App-Dateien gespeichert sind.
- **„Sicherung speichern“** erzeugt eine JSON-Datei mit allen Daten. **„Sicherung laden“** spielt diese Datei wieder ein. Mach das, bevor du die App vom Home-Bildschirm löschst.

## Versionen

Die Versionsnummer steht an genau einer Stelle: `APP_VERSION` in `sw.js`, nach
[Semantic Versioning](https://semver.org/lang/de/): **MAJOR.MINOR.PATCH**, dazu optional ein
Zusatz für Vorabversionen (z. B. `11.2.1-beta`).

- **MAJOR** – etwas verträgt sich nicht mehr mit vorher (z. B. alte Daten gehen nicht mehr)
- **MINOR** – neue Funktion, alles Alte geht weiter
- **PATCH** – nur Fehler behoben
- **-beta** – im Einsatz und nutzbar, aber noch in Entwicklung (in der App als „Beta“ angezeigt)

```sh
scripts/version.sh fix       # 11.2.1-beta → 11.2.2-beta
scripts/version.sh feature   # 11.2.2-beta → 11.3.0-beta
scripts/version.sh major     # 11.3.0-beta → 12.0.0-beta
scripts/version.sh stable    # Zusatz entfernen: 12.0.0-beta → 12.0.0
scripts/version.sh beta      # Zusatz setzen
```

Bis Version 11.0 wurde einfach bei jedem Update um 0,1 hochgezählt; seit 11.1.0 gilt Semantic Versioning.

Jede Version hat einen eigenen, vollständigen Speicher im Service Worker. Die App-Dateien
kommen immer aus dem Speicher der laufenden Version – es läuft nie eine Mischung aus alten
und neuen Dateien.

## Werkzeugleiste

Die Werkzeuge sind in Gruppen sortiert. Der Knopf einer Gruppe zeigt das zuletzt benutzte Werkzeug (kleines ▾ unten rechts):

- **Schreiben:** Füller, Kugelschreiber, Textmarker, Text
- **Auswählen:** Lasso, Pfeil, Bild einfügen
- **Mathe:** Formel, Koordinatensystem, Kurve, Lineal (ein Punkt am Knopf zeigt: Lineal ist an)
- Einzeln: Side Notes, Radierer, Formerkennung

Antippen wählt das zuletzt benutzte Werkzeug der Gruppe. Ist die Gruppe schon aktiv, öffnet Antippen das Menü mit allen Werkzeugen der Gruppe.

## Bilder einfügen

- **Als Element** über den Bild-Knopf in der Werkzeugleiste, mit **Strg+V** oder per Ziehen auf die Seite: Das Bild liegt frei auf der aktuellen Seite.
  - Ziehen verschiebt das Bild, die Ecken ändern seine Größe, „Löschen“ entfernt es.
  - Mit dem **Auswahl-Werkzeug** (Pfeil) lässt es sich später wieder auswählen.
  - Der Radierer lässt Bilder stehen.
- **Als Seiten** über **⋯ → „PDF oder Bild als Seiten einfügen“**. Die Seiten kommen hinter die Seite, die du gerade siehst.
- **Als neue Notiz** über **⋯ → „PDF als neue Notiz importieren“**.

## Lasso

- Mit dem Lasso kreist du Handschrift, Text und Bilder ein.
- Ziehen verschiebt die Auswahl, die Ecken ändern ihre Größe.
- Im Menü: Löschen, Duplizieren und Farbe ändern.
- Mit dem Auswahl-Pfeil wählst du ein einzelnes Element durch Antippen aus.

## Ordner

- In **Meine Notizen** legst du mit **„＋ Ordner“** einen Ordner an, zum Beispiel für ein Fach.
- Über das Ordner-Symbol neben einer Notiz verschiebst du sie in einen Ordner.
- Neue Notizen landen in dem Ordner, den du gerade offen hast.
- Oben in der Liste kannst du nach Notizen suchen.

## Lineal

- Das Lineal schaltest du über das Lineal-Symbol ein und aus.
- Mit Finger oder Maus verschiebst du es. Drehen geht mit zwei Fingern, mit dem runden Knopf oder mit dem Mausrad.
- Bei 0°, 45°, 90° und so weiter rastet es ein.
- Ein Strich, der nah an einer Kante beginnt, läuft exakt gerade an der Kante entlang.

## Koordinatensystem

- Wähle das Achsen-Symbol und zieh ein Rechteck auf. Die Achsen bekommen Pfeile, Skala und Zahlen und liegen genau auf den Kästchen.
- Nur antippen ergibt ein System mit 16 × 16 Kästchen.
- Im Menü wählst du **4 Quadranten** oder **1. Quadrant** und als Einheit **1 cm** oder **1 Kästchen**.
- Beim Verschieben rastet das System auf den Kästchen ein.

## Textfelder

Beim Bearbeiten erscheint oben eine Format-Leiste:

- **Fett, kursiv, unterstrichen** (auch mit Strg+B, Strg+I, Strg+U).
- **Farben** für einzelne Wörter: Text markieren und eine Farbe wählen.
- **Schriftgröße** mit A− und A+, Überschrift mit Ü.
- **Listen** über die Knöpfe oder durch Tippen von „- “ bzw. „1. “. Ein leerer Punkt und Enter beendet die Liste.
- **Ausrichtung** links, mittig oder rechts.
- **Hintergrundfarbe**, **Rahmen** und **Rechtschreibprüfung**.
- Mit dem Griff rechts oben änderst du die **Breite** des Feldes.

Schnell-Ersetzen beim Tippen:

| Eingabe | Ergebnis |
|---|---|
| `->`, `<-`, `<->`, `=>` | → ← ↔ ⇒ |
| `<=`, `>=`, `!=`, `+-`, `~=` | ≤ ≥ ≠ ± ≈ |
| `^2`, `_2` | ² ₂ |
| `\pi`, `\alpha`, `\Delta`, `\sqrt`, `\inf` | π α Δ √ ∞ |

Im PDF-Export bleiben Sonderzeichen erhalten.

## Formeln

- Wähle das √x-Symbol und tippe auf die Seite. Es öffnet sich ein Formel-Fenster mit Vorschau und Tasten für Bruch, Wurzel, Hoch- und Tiefzahl, griechische Buchstaben und Zeichen.
- Kurzschreibweise:

| Eingabe | Ergebnis |
|---|---|
| `a/b` oder `(a+b)/(c+d)` | Bruch |
| `x^2`, `x_1` | Hochzahl, Tiefzahl |
| `sqrt(x)`, `root(3)(x)` | Wurzel, n-te Wurzel |
| `pi`, `alpha`, `Delta` | griechische Buchstaben |
| `<=`, `->`, `+-` | ≤, →, ± |

- Eine vorhandene Formel antippen öffnet sie zum Bearbeiten.

## Radierer

Bei aktivem Radierer wählst du in der Leiste aus:
- **Ganzer Strich:** löscht den ganzen Strich.
- **Teil:** löscht nur das Stück unter dem Radierer.

## Side Notes

Side Notes sind Anmerkungen an Stellen der Seite, zum Beispiel Stilmittel oder eine alternative Übersetzung.

**Markieren**
- Mit dem Side-Notes-Werkzeug (Sprechblasen-Symbol) unter Wörter ziehen oder einen Bereich aufziehen.
- Oder mit dem Lasso auswählen und **„Side Note“** wählen.
- Jeder Schlüssel hat eine Farbe und einen eigenen Strich:

| Schlüssel | Strich |
|---|---|
| Stilmittel | gewellt |
| Grammatik | doppelt |
| Übersetzung | Textmarker |
| Wichtig | gerade |

Der Stil lässt sich im Ebenen-Dialog umstellen (gerade, doppelt, wellig, gepunktet, Textmarker).

**Nur markieren:** Der Umschalter **„mit Notiz / Nur Strich“** neben dem Schlüssel legt fest, was beim Unterstreichen passiert. Bei „Nur Strich“ entsteht nur die farbige Markierung, ohne Panel und ohne Eingabe. Antippen zeigt **„Notiz schreiben“** oder **„Entfernen“**.

**Inhalt ansehen:** Eine Markierung kurz antippen, mit Stift, Finger oder Maus, egal welches Werkzeug gerade aktiv ist (außer Radierer). Die Sprechblase zeigt den Inhalt, **„Bearbeiten“** öffnet das Panel. Ziehen über eine Markierung schreibt ganz normal.

**Panel:** Es liegt neben der Seite bzw. unten. Getippt wird oben, darunter schreibst du mit Stift, Farbe und Dicke aus der Leiste. Alles wird sofort gespeichert. Es gibt Vorlagen je Schlüssel, und mit **„＋ Stelle“** hängst du weitere Stellen an. Bei offener Notiz verbinden Linien ihre Stellen.

**Ebenen-Dialog:** Schlüssel global oder nur für diese Notiz, ein- und ausblenden, Farbe, Stil, Name, Vorlagen. Dazu Abfrage-Modus und die Übersicht aller Side Notes.

**Export** (⋯ → „Side Notes im Export“): Aus, Markiert oder Mit Liste. Bei „Mit Liste“ stehen kleine Zahlen an den Stellen. Ausgeblendete Ebenen werden nicht exportiert.

## Einstellungen

Erreichbar über **Einstellungen** in der Seitenleiste oder in einer Notiz über **⋯ → „Einstellungen“**.

| Bereich | Einstellungen |
|---|---|
| Allgemein | Design (automatisch/hell/dunkel), Ansicht beim Öffnen |
| Stift & Schreiben | Druckempfindlichkeit, Glättung, Finger zeichnet, Handballen-Erkennung, Formerkennung und Haltedauer, Radierer-Modus |
| Papier & Lineal | Papier für neue Notizen, Lineal rastet ein |
| Text | Rechtschreibprüfung, Schnell-Ersetzen |
| Side Notes | Anzeigen, Spalte, Verbindungslinien, Export |
| Werkzeugleiste | Knöpfe ein- und ausblenden |

## Seitenübersicht

Das Vier-Kästchen-Symbol oben neben dem Titel öffnet alle Seiten als Vorschaubilder.
- **Antippen** springt zur Seite, **Ziehen** verschiebt sie.
- **⧉** doppelt die Seite, **＋** fügt danach eine leere Seite ein, **🗑** löscht sie.

## Stift-Favoriten

- **☆** in der Werkzeugleiste merkt sich den aktuellen Stift (Werkzeug, Farbe, Dicke). Es gibt bis zu 4 Favoriten.
- Antippen schaltet auf den Favoriten um. Lange drücken oder Rechtsklick entfernt ihn.

## Rückgängig

Rückgängig und Wiederholen gelten auch für Seiten-Aktionen (einfügen, verschieben, doppeln, löschen, PDF-Seiten) und für Side Notes. Eine Bearbeitung im Panel ist ein Schritt.

## Kurven-Werkzeug

1. Mit dem Koordinaten-Werkzeug ein Koordinatensystem aufziehen.
2. Das Kurven-Werkzeug wählen (Kurve mit Punkten) und Punkte ins System tippen. Sie rasten auf die Kästchen ein. Einen Punkt ziehen verschiebt ihn, kurz antippen entfernt ihn. Am iPad zieht man mit dem Pencil.
3. Eine gestrichelte Vorschau zeigt die Kurve. Oben wählst du:
   - **Automatisch:** die einfachste Funktionsart, die genau passt
   - **Gerade**, **Parabel**, **3. Grades**, **Exponential**
   - **Glatt:** eine weiche Kurve durch alle Punkte
4. Markieren lassen:
   - **Nullstellen** (N), **Extrempunkte** (H/T) und **Schnittpunkte** (S) mit den anderen Kurven im selben System
   - **Fläche** zwischen Kurve und x-Achse schraffieren, „von“/„bis“ einstellbar, mit „A ≈ … FE“
   - **Tabelle:** Wertetabelle, um Punkte genau als Zahlen einzugeben (auch mit Komma, Enter fügt hinzu)
5. **„f(x) zeigen“** schreibt die Gleichung dazu (f, g, h … untereinander). **„Punkte zeigen“** markiert die Punkte mit ×.
6. **„Übernehmen“** zeichnet die Kurve in der aktuellen Farbe und Dicke. Eine fertige Kurve antippen öffnet ihre Punkte wieder.

Bei genau 3 Punkten wählt „Automatisch“ die Parabel. Für Exponentialfunktionen „Exponential“ wählen oder 4 Punkte setzen.
