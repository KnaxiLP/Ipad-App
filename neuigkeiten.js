// ---------- Update-Log ----------
// Bei JEDEM Versionssprung (scripts/version.sh) hier oben einen Eintrag ergänzen – der erste Eintrag
// ist immer die aktuelle Version (gleich APP_VERSION in sw.js). „neu“ = Funktionen, „fix“ = Fehler behoben.
// Nach einem Update zeigt die App einmal „Was ist neu“ mit allen Einträgen seit der letzten Version.

const CHANGELOG = [
  {
    v: '11.42.3-beta', date: '2026-12-21', title: 'Eigene Größe für markierten Text',
    fix: [
      'Schriftgröße für einzelne Textstellen: Text markieren, dann die Zahl zwischen A− und A+ antippen (oder A−/A+) – die Größe gilt nur für die Markierung, auch über mehrere Zeilen. Ist nichts markiert, gilt sie wie bisher fürs ganze Textfeld.',
      'Zeilen mit größerem Text werden so hoch wie nötig – auf liniertem Papier über ganze Linien, sodass die Schrift weiter genau auf den Linien steht. Gleich im Textfeld, auf der Seite, als Bild und im PDF.',
    ],
  },
  {
    v: '11.42.2-beta', date: '2026-12-21', title: 'Schriftgröße frei eintippen',
    fix: [
      'Textfeld: Die Zahl zwischen A− und A+ antippen – dann lässt sich jede Schriftgröße von 1 bis 200 eintippen, auch Zwischenwerte wie 21 oder 16,5 (mit − und + in 1er-Schritten). A− und A+ springen weiter in den festen Stufen.',
      'A−/A+ überspringen von einer eigenen Größe aus keine Stufe mehr (von 20 geht A+ auf 24, nicht auf 30).',
    ],
  },
  {
    v: '11.42.1-beta', date: '2026-12-21', title: 'Notizen mit Seitenleiste',
    fix: [
      '„Meine Notizen“ sieht jetzt aus wie die anderen Bereiche: Die Orbit-Seitenleiste bleibt links (auf dem Handy die Leiste unten) – statt Vollbild mit „‹ Orbit“. Über die Seitenleiste kommst du direkt zu Stundenplan, Noten usw.',
      'Beim Schreiben in einer Notiz bleibt alles wie bisher: volle Breite ohne Seitenleiste. „Zurück zur Notiz“ oder Esc schließt die Übersicht.',
    ],
  },
  {
    v: '11.42.0-beta', date: '2026-12-21', title: 'Fächer sortieren, Schulaufgaben nach der Stunde vorbei',
    neu: [
      'Noten: Fächer sortieren nach „Eigene“ (wie bisher, zum Ziehen), „Beste“ oder „Schlechteste“ zuerst (nach Schnitt) oder „A–Z“. Fächer ohne Noten stehen dabei am Ende. Die Wahl wird gemerkt und mit deinen Geräten abgeglichen.',
    ],
    fix: [
      'Schulaufgaben: Eine Prüfung gilt jetzt schon nach ihrer Stunde als vorbei – nicht erst am nächsten Tag. Sie wandert dann unter „Vergangen“, zeigt „vorbei“ und verschwindet aus „Nächste Prüfung“ auf der Startseite. Die Stunde kommt aus dem Stundenplan (bei Doppelstunden zählt das Ende); ohne Stunde dieses Fachs zählt das Ende des Schultags.',
      '„vor 1 Tagen“ heißt jetzt „gestern“.',
    ],
  },
  {
    v: '11.41.4-beta', date: '2026-12-21', title: 'Echter Tabulator im Textfeld',
    fix: [
      'Tab ist jetzt ein echter Tabulator mit festen Tab-Stopps (wie in Word): Text nach einem Tab steht in jeder Zeile an derselben Stelle – z. B. für Vokabellisten „Hund ⇥ dog“. Gleich im Textfeld, auf der Seite und im PDF.',
      'Umschalt+Tab nimmt den Tab vor dem Cursor weg, sonst den am Zeilenanfang – jetzt auch in der ersten Zeile und mitten im Wort (ging vorher auf dem iPad nicht).',
    ],
  },
  {
    v: '11.41.3-beta', date: '2026-12-21', title: 'Tab rückt im Textfeld ein',
    fix: [
      'Tab im Textfeld schloss bisher das Textfeld (die Tastatur sprang zum nächsten Element). Jetzt schreibt Tab einen Einzug (4 Leerzeichen) – auf der Seite und im PDF genauso wie beim Tippen.',
      'Umschalt+Tab rückt die Zeile wieder aus, egal wo der Cursor in der Zeile steht. Beides lässt sich mit ⌘Z rückgängig machen.',
    ],
  },
  {
    v: '11.41.2-beta', date: '2026-12-18', title: 'Große Notizen kommen vollständig an',
    fix: [
      'Abgleich auf dem Handy brach immer wieder mit „Verbindung abgebrochen“ ab: Der Server schnitt große Teile (z. B. Notizen mit Bildern, PDF-Seiten) nach 30 Sekunden ab, wenn die Verbindung langsamer war. Das behebt das Server-Update – danach kommen auch große Teile vollständig an.',
      'Kommt ein einzelnes Teil trotzdem nicht an, hält es den Rest nicht mehr auf: Alle anderen Notizen sind sofort da, unter Konto & Cloud steht „1 Teil kommt noch“, und Orbit holt es ein paar Sekunden später nach.',
      'Debug-Log: Bei einem Abbruch steht jetzt dabei, wie groß das Teil war und nach wie vielen Sekunden es abriss.',
    ],
  },
  {
    v: '11.41.1-beta', date: '2026-12-18', title: 'Abgleich übersteht Funklöcher',
    fix: [
      'Geräte-Abgleich brach mit „Failed to fetch“ ab, wenn beim Herunterladen kurz die Verbindung weg war (z. B. auf dem Handy beim ersten Abgleich mit vielen Notizen). Jetzt versucht Orbit jedes Teil bis zu 3× nochmal.',
      'Bricht ein Abgleich trotzdem ab, läuft er nach ein paar Sekunden von selbst weiter – und lädt dabei nur, was noch fehlt, statt wieder von vorne.',
      'Geht ein Teil schief, hören die anderen Downloads gleich auf, statt sinnlos weiterzuladen. Statt „Failed to fetch“ steht jetzt „Verbindung abgebrochen“ da.',
    ],
  },
  {
    v: '11.41.0-beta', date: '2026-12-18', title: 'Freigabe per Code',
    neu: [
      'Freigaben (gemeinsam schreiben oder ansehen) gehen jetzt auch per Code statt Link: Im Teilen-Fenster neben „Nur lesen“ und „Mitbearbeiten“ auf „Code“ tippen. Wer den Code eingibt, ist live dabei – wie mit dem Link.',
      'Wie bei Klassen-Codes: einmal (genau eine Person), mehrmals (z. B. eine Gruppe) oder dauerhaft. Absicherung nach Wahl: keine, 2-stelliger Bestätigungscode oder du bestätigst jede Anfrage (beide sehen dieselbe Zahl).',
      'Funktioniert für Live-Notizen und geteilte Diagramme (Konstellation, Vergleich). „Neu“ beim Link gibt auch den Codes den neuen Zugang, „Freigabe beenden“ beendet die Codes mit.',
      'Beitreten: ＋ Neu → „Mit Code empfangen“, „🔗 Link einfügen“ oder den Link öffnen. Alle Codes stehen unter „Meine Freigaben“.',
    ],
  },
  {
    v: '11.40.1-beta', date: '2026-12-18', title: 'Update-Erklärungen wieder da',
    fix: [
      '„Was ist neu“: Bei 11.39 (Geräte-Abgleich) und 11.40 (Kopie verschicken) stand nur die Überschrift – die Erklärungen fehlten. Jetzt sind sie wieder da.',
      'Kopie verschicken: Der Server prüft den Platz auch bei großen Uploads, bremst zu viele Uploads und räumt abgebrochene Uploads auf.',
    ],
  },
  {
    v: '11.40.0-beta', date: '2026-12-18', title: 'Kopie verschicken: .orbit-Datei und Codes',
    neu: [
      'Neues Dateiformat .orbit: Notizen mit allen Seiten, PDFs und Bildern in einer Datei – per AirDrop, Mail oder Nachrichten verschicken und in Orbit wieder öffnen (Bibliothek → Neu → Orbit-Datei öffnen, oder über den Kurzbefehl).',
      'Per Code verschicken (Notiz-Menü → Kopie verschicken): einmal, mehrmals oder dauerhaft wie ein Klassen-Code – bei „dauerhaft“ bekommen alle deine Änderungen als neue Version.',
      'Absicherung nach Wahl: keine, ein 2-stelliger Bestätigungscode, den du sagst, oder du bestätigst jede Anfrage selbst (beide sehen dieselbe Zahl).',
      'Ganze Ordner verschicken (Ordner-Menü). Empfangen: Neu → Mit Code empfangen, „Link einfügen“ oder den Link öffnen.',
      'Ende-zu-Ende verschlüsselt: Der Server sieht weder Titel noch Inhalt. „Meine Freigaben“ zeigt, wer was abgeholt hat – dort lässt sich jede Freigabe beenden.',
    ],
  },
  {
    v: '11.39.0-beta', date: '2026-12-18', title: 'Geräte-Abgleich: überall der neueste Stand',
    neu: [
      'Cloud wird zum Abgleich zwischen all deinen Geräten (iPad, Surface, Handy …): Beim Öffnen und laufend holt Orbit den neuesten Stand, Änderungen gehen kurz danach in die Cloud. Einschalten unter Einstellungen → Konto & Cloud.',
      'Einstellbar je Gerät, was abgeglichen wird: Notizen & PDFs, Noten, Aufgaben, Stundenplan-Einstellungen, Werkzeuge & Handschrift, Aussehen & Widgets, Python und – wenn du willst – das Studio-Projekt mit Videos.',
      'PDF-Seiten „beim Öffnen“ laden: spart Platz und Daten, z. B. auf dem Handy.',
      'Offene Notiz, die woanders geändert wurde, wird automatisch neu geladen (nicht, während du darin schreibst). Geänderte Einstellungen übernimmt Orbit, sobald gerade nichts passiert.',
      'Haben zwei Geräte dieselbe Notiz gleichzeitig geändert, gewinnt die neuere – die andere bleibt als „(Konflikt)“-Kopie erhalten. Viele Löschungen auf einmal hält Orbit an und fragt („Zurückholen“ oder „Ja, überall löschen“).',
      'Nie abgeglichen: Passwörter, Untis-Zugang und Geräte-Eigenheiten wie Handballen-Erkennung oder Finger-Einstellungen.',
    ],
  },
  {
    v: '11.38.4-beta', date: '2026-12-18', title: 'Kurzbefehl: „Immer erlauben“',
    fix: [
      'Datei aus dem Teilen-Menü kam erst nach Minuten an: Der Kurzbefehl wartete unsichtbar auf die Erlaubnis, den Orbit-Server zu erreichen. Die Anleitung in Einstellungen → „Dateien importieren“ sagt jetzt, dass man „Immer erlauben“ wählen soll, und erklärt, wie man es nachträglich umstellt.',
      'Debug-Log teilen legt keine zusätzliche „Text.txt“ mehr an.',
    ],
  },
  {
    v: '11.38.3-beta', date: '2026-12-18', title: 'Import aus dem Teilen-Menü sofort da',
    fix: [
      'Dateien vom Kurzbefehl „In Orbit importieren“ tauchten oft erst nach Minuten auf: Solange die Notiz-Bibliothek offen war, hat Orbit gar nicht nachgesehen. Jetzt erscheint die Datei ein paar Sekunden nach dem Zurückwechseln.',
      'Eine Anfrage, die beim Wechsel in die Kurzbefehle-App hängen blieb, blockiert das Nachsehen nicht mehr. Ist gerade ein anderes Fenster offen, kommt die Frage, sobald es zu ist.',
      '„Später“ gilt nur noch für die Dateien, die gerade da waren – neue Dateien werden sofort gemeldet.',
    ],
  },
  {
    v: '11.38.2-beta', date: '2026-12-18', title: 'Offenes Textfeld zoomt mit',
    fix: [
      'Zoomen, während ein Textfeld offen ist: Der Text behielt optisch die alte Größe (er wurde nur beim Schließen richtig). Jetzt zoomt er sofort mit – auch beim Drehen des iPads und mit der Seitenleiste.',
    ],
  },
  {
    v: '11.38.1-beta', date: '2026-12-18', title: 'Textfelder: kein Springen, Aufzählung sofort, Lösch-Schutz',
    fix: [
      'Textfeld antippen springt nicht mehr nach oben: Die Schreibmarke kommt dorthin, wo du tippst (statt ans Ende), und die Ansicht bleibt stehen – auch die Format-Leiste verschiebt die Seite nicht mehr.',
      'Aufzählung, Nummerierung, Überschrift und Ausrichtung erscheinen sofort im Textfeld – auf dem iPad wurden sie teils erst nach dem Verlassen angezeigt.',
    ],
    neu: [
      'Lösch-Schutz für große Textfelder (ab 5 Zeilen oder 200 Zeichen): Papierkorb und Auswahl → Löschen fragen nach. Wird der ganze Text gelöscht, fragt Orbit beim Schließen, ob das Feld wirklich weg soll – „Abbrechen“ behält den alten Text.',
    ],
  },
  {
    v: '11.38.0-beta', date: '2026-12-18', title: 'Debug-Log zur Fehlersuche',
    neu: [
      'Einstellungen → „Fehlersuche (Debug-Log)“: zeichnet auf Wunsch sehr genau auf, was in der App passiert – Fehler, Netz-Anfragen, jede Berührung mit Stift und Finger (und ob das Scrollen gesperrt wurde), Handballen-Entscheidungen, Zoom, Scrollen, Striche, Textfelder, Notizen, Live-Abgleich, Cloud, Werkzeugleiste und Ruckler.',
      'Genauigkeit „Normal“ oder „Ausführlich“ (jede einzelne Bewegung). Das Log bleibt auch nach einem Neustart oder Absturz erhalten (bis 30 000 Einträge).',
      'Ansehen mit Filtern nach Bereichen und Suche, als Textdatei teilen oder kopieren. Der rote ⚑-Knopf setzt eine Markierung „hier ist gerade etwas schiefgegangen“ samt aktuellem Zustand.',
      'Datenschutz: keine Passwörter, Schlüssel, Link-Tokens, keine Texte aus Notizen und keine getippten Buchstaben.',
    ],
  },
  {
    v: '11.37.4-beta', date: '2026-12-16', title: 'Text-Werkzeug verschiebt nur ausgewählte Felder',
    fix: [
      'Text-Werkzeug: Ziehen auf einem Textfeld verschiebt es nicht mehr aus Versehen – mit dem Finger scrollt die Seite, mit dem Stift passiert nichts. Verschieben wie bei allen anderen Werkzeugen: Feld antippen (ausgewählt) und am Rahmen ziehen, oder mit Lasso/Auswahl.',
    ],
  },
  {
    v: '11.37.3-beta', date: '2026-12-16', title: 'Zoomen springt nicht mehr',
    fix: [
      'Zoomen springt nicht mehr: Beim Loslassen sprang die Ansicht bisher oft um viele Zentimeter (vor allem beim schnellen Zoomen, am Seitenanfang/-ende und beim Rauszoomen). Jetzt bleibt genau das stehen, was man beim Zoomen sieht – in über 1000 Test-Gesten höchstens 1 Pixel Abweichung, auch auf dem Whiteboard.',
      'Beim Zoomen wachsen Rand und Abstand zwischen den Seiten mit (wie in anderen Notiz-Apps). Stößt man an den Rand, zeigt die Vorschau schon während der Geste, wo die Seite landet.',
      'Finger werden nicht mehr als Handballen gesperrt, wenn der Stift gerade nicht schreibt – das iPad meldet denselben Finger mal kleiner, mal größer. Direkt nach dem Schreiben sperrt nur noch eine große Fläche (Ballen).',
    ],
  },
  {
    v: '11.37.2-beta', date: '2026-12-16', title: 'Direkt nach dem Schreiben pannen und zoomen',
    fix: [
      'Nach dem Schreiben war jede Berührung noch knapp eine halbe Sekunde gesperrt (Handballen-Schutz). Jetzt entscheidet die Größe: Ein Finger darf schon 0,15 s nach dem Stift pannen und zoomen, der aufgelegte Handballen (große Fläche) bleibt gesperrt – auch länger danach.',
      'Ob eine Berührung der Ballen ist, wird beim Aufsetzen entschieden – ein schwebender Pencil bricht ein laufendes Pannen nicht mehr ab.',
    ],
  },
  {
    v: '11.37.1-beta', date: '2026-12-16', title: 'Zoomen mit zwei Fingern geht wieder',
    fix: [
      'Zoomen: Auf manchen iPads meldet Safari Finger mit großer Auflagefläche – Orbit hielt sie für den Handballen und hat das Zoomen ignoriert. Jetzt zählt ein Finger erst bei deutlich größerer Fläche als Handballen, und das Zoomen wird nur noch gesperrt, wenn gerade der Stift im Spiel ist.',
      'Farbe & Stärke legen sich jetzt schon früher zu einem Knopf zusammen, wenn die Leiste voll wird.',
      'Eingabe-Anzeige (Entwickler): zeigt jetzt auch die gemessene Fingergröße.',
    ],
  },
  {
    v: '11.37.0-beta', date: '2026-12-16', title: 'Aufgeräumte Leiste und Scrollen ohne Hänger',
    neu: [
      'Farbe & Stärke in einem Knopf: Wird die Werkzeugleiste zu voll, zeigt sie statt der Farbpunkte und Stärken nur noch einen Knopf (Farbpunkt mit Stärke darin). Antippen öffnet Farben und Stärken, „Mehr …“ das große Farb-Panel. Einstellbar unter Werkzeugleiste → „Farben & Stärke“: Automatisch, Einzeln oder Zusammen.',
      'Entwickler-Tools: „Eingabe-Anzeige“ zeigt in Notizen, was Orbit gerade für Stift, Finger, Handballen und Zoom hält – hilft bei Fehlerberichten.',
    ],
    fix: [
      'Scrollen ging manchmal gar nicht mehr (bis zum Neustart): Ein Strich oder ein Textfeld-Ziehen, dessen Loslassen verloren ging – z. B. weil in einer Live-Notiz die Seite gerade neu aufgebaut wurde –, sperrte jedes Scrollen. Jetzt löst die nächste Berührung den Hänger.',
    ],
  },
  {
    v: '11.36.0-beta', date: '2026-12-16', title: 'Form-Werkzeug und ruhigeres Scrollen & Zoomen',
    neu: [
      'Neues Werkzeug „Formen“ (neben Text): Linie, Pfeil, Doppelpfeil, Rechteck, Ellipse/Kreis, Dreieck, rechtwinkliges Dreieck, Raute und Stern einfach aufziehen – in Stiftfarbe und -stärke. Linien rasten bei 0°, 45° und 90° ein, fast quadratische Formen werden zu Quadrat bzw. Kreis. Welche Form, wählst du über den Knopf neben den Farben.',
      'Formen sind normale Striche: radieren, mit dem Lasso verschieben und skalieren, Rückgängig, PDF und Live-Notizen funktionieren wie gewohnt.',
    ],
    fix: [
      'Scrollen direkt nach dem Schreiben geht jetzt: Der schwebende Apple Pencil sperrte den Finger, solange man den Stift in der Hand hielt. Die Handballen-Sperre nach dem Schreiben ist außerdem kürzer (Normal).',
      '„Geisterfinger“: Wurde ein Finger über der Werkzeugleiste losgelassen, während die Hand auflag, merkte sich Orbit ihn weiter – danach scrollte und zoomte es sprunghaft. Behoben.',
      'Zoom springt nicht mehr: Handballen + Finger beim Ansetzen zum Schreiben zoomen nicht mehr, ein laufendes Zoomen ist fertig, bevor der Stift schreibt, und mit zwei Fingern wird nicht mehr doppelt gescrollt.',
      'Meine Handschrift: Das Schreibfeld ist deutlich kleiner.',
    ],
  },
  {
    v: '11.35.0-beta', date: '2026-12-16', title: 'Wiederherstellen mit Vorschau',
    neu: [
      'Sicherung laden und Cloud-Versionen („Ansehen“) zeigen jetzt erst eine Vorschau: alle Notizen der Sicherung mit ihren Seiten, dazu Aufgaben, Schulaufgaben, Noten, Ordner, Python-Programme, Startseite und Einstellungen.',
      'Nur zurückholen, was du brauchst: einzelne Notizen und Bereiche ankreuzen – alles andere auf dem Gerät bleibt, wie es ist. „Alles laden …“ geht weiterhin.',
      'Jede Notiz zeigt, ob sie auf dem Gerät fehlt, gleich, älter oder neuer ist. Gibt es sie schon, kommt die alte Fassung als Kopie daneben („… (Stand 12.12.)“) – oder ersetzt sie, wenn du das wählst.',
      'Fehlt der Ordner einer Notiz, kommt er mit. Seitenbilder (PDF-Seiten) werden in der Vorschau angezeigt und mit zurückgeholt.',
    ],
  },
  {
    v: '11.34.1-beta', date: '2026-12-15', title: 'Verschobene Textfelder bleiben, wo sie hin sollen',
    fix: [
      'Textfeld geöffnet, am Rahmen verschoben und wieder geschlossen: Es sprang zurück an die alte Stelle, wenn am Text nichts geändert wurde. Behoben.',
      'Live-Notizen: Hatte jemand ein Textfeld offen, während der andere es verschoben hat, sprang es beim Schließen für beide zurück. Behoben.',
    ],
  },
  {
    v: '11.34.0-beta', date: '2026-12-15', title: 'Text genau auf den Linien',
    neu: [
      'Textfelder schreiben jetzt genau auf den Linien: auf liniertem, kariertem und Punkte-Papier sitzt jede Zeile auf einer Linie – beim Tippen und im fertigen Feld. Das Feld kommt auf die erste Linie unter dem Finger, beim Verschieben springt es von Linie zu Linie.',
      'Eigener Linienabstand: im Notiz-Menü (…) unter „Papier“ den Abstand in Millimetern eingeben oder mit − / + ändern („Standard“ setzt zurück). Gilt für die Notiz, für neue Notizen, im PDF-Export und in geteilten Live-Notizen.',
      'Zeilen-Knopf in der Text-Leiste: „Genau auf den Linien“ an/aus, Text auf jede, jede 2. oder jede 3. Linie – oder ohne Linien ein freier Zeilenabstand (1 bis 2 oder eigener Wert).',
      'Kariert mit eigenem Abstand: das Koordinatensystem richtet sich nach den Kästchen.',
    ],
  },
  {
    v: '11.33.3-beta', date: '2026-12-15', title: 'Hausaufgaben sehen wieder normal aus',
    fix: [
      'Hausaufgaben: Jede Aufgabe stand plötzlich in einem großen Kasten – die Handschrift-Werkzeuge hatten aus Versehen das Aussehen der Liste verändert. Behoben.',
    ],
  },
  {
    v: '11.33.2-beta', date: '2026-12-14', title: 'Textfelder verschieben mit dem Finger',
    fix: [
      'Textfelder sprangen beim Verschieben mit dem Finger zurück (iPad, wenn „Mit dem Finger zeichnen“ aus ist): Safari hat die Geste als Scrollen abgebrochen – jetzt scrollt die Seite dabei nicht mehr, und ein abgebrochener Zug bleibt trotzdem an der neuen Stelle',
      'Live-Notizen: während jemand ein Textfeld oder eine Auswahl zieht, wartet der Abgleich kurz, damit nichts dazwischenkommt'
    ]
  },
  {
    v: '11.33.1-beta', date: '2026-12-11', title: 'Whiteboard wirklich unendlich',
    fix: [
      'Whiteboard wächst jetzt auch beim Schieben: einfach in irgendeine Richtung scrollen – am Rand kommt immer neuer Platz dazu, ganz ohne zu schreiben',
      'Whiteboard füllt den ganzen Bildschirm (kein Seitenrand mehr) und öffnet mitten auf der Fläche bzw. dort, wo dein Inhalt ist',
      'Ältere Whiteboards werden beim Öffnen automatisch auf die große Fläche umgestellt'
    ]
  },
  {
    v: '11.33.0-beta', date: '2026-12-11', title: 'Unendliches Whiteboard',
    neu: [
      'Das Whiteboard wächst jetzt in alle Richtungen: Schreibst du in die Nähe eines Rands – rechts, unten, links oder oben – kommt dort von selbst Platz dazu',
      'Nach links und oben rückt dabei der Inhalt mit, ohne dass die Ansicht springt; Rückgängig funktioniert weiter',
      'Breites Whiteboard: seitlich scrollen oder rauszoomen für den Überblick; PDF-Export und Vorschau zeigen die ganze Fläche'
    ]
  },
  {
    v: '11.32.0-beta', date: '2026-12-11', title: 'Querformat & Whiteboard',
    neu: [
      'Notizen im Querformat: Bibliothek → ＋ Neu → „▭ Notiz quer“; neue Seiten übernehmen das Format',
      'Notiz-Menü (…) → Seitenformat: die aktuelle Seite auf Hochkant oder Quer umstellen',
      'Whiteboard: eine große, gepunktete Fläche ohne Seitenumbrüche – wächst beim Schreiben nach unten von selbst mit (oder „＋ Mehr Platz“)',
      'Einstellungen → Notizen: Seitenformat für neue Notizen (Hochkant oder Quer)'
    ]
  },
  {
    v: '11.31.0-beta', date: '2026-12-11', title: 'Handschrift-Werkzeuge',
    neu: [
      'Meine Handschrift (Entwickler-Tools → Sonstiges): jedes Zeichen einmal oder öfter zwischen die Linien schreiben – danach wird getippter Text zu deiner Schrift, mit kleiner natürlicher Abwechslung',
      'In Notizen ein Textfeld auswählen → „✍︎ Handschrift“; im Lernvideo-Studio das Werkzeug ✍︎ – der Text wird im Video Buchstabe für Buchstabe geschrieben',
      'Handschrift auswählen → „✨ Verschönern“: Zittern weg, gleichmäßige Strichstärke, schräge Zeilen werden gerade gezogen (Rückgängig geht)',
      'Handschrift auswählen → „Aa → Text“: mit Handschrifterkennung, wo der Browser sie hat; auf dem iPad mit dem Pencil ins Feld schreiben (Kritzeln) oder tippen',
      'Lernvideo-Studio: Schalter „Schönschrift“ glättet Striche schon beim Schreiben'
    ]
  },
  {
    v: '11.30.0-beta', date: '2026-12-11', title: 'Lernvideo-Studio',
    neu: [
      'Aus dem Erklär-Video wird das Lernvideo-Studio (Entwickler-Tools → Sonstiges): Format quer 16:9 oder hochkant A4',
      'Folien: animierte Titel-Folie, leere Seite (kariert, liniert, Punkte), Notiz-Seiten (einzeln oder alle), Bilder – mit Spickzettel je Folie, den nur du siehst',
      'Beim Aufnehmen: Stift, Textmarker, Radierer, Pfeil/Linie/Rechteck/Kreis, Text, Zeiger, Rückgängig/Wiederholen, mit zwei Fingern zoomen und verschieben, Kamera-Bubble, Countdown, Pause, ★ Kapitel, ↺ Nochmal',
      'Schnitt: Teile teilen, kürzen, löschen, „Ab hier neu“, weiter aufnehmen; Kapitel als Einblendung, Untertitel (automatisch per Spracherkennung oder von Hand), Intro & Outro animiert',
      'Video erstellen: 1080p (MP4 auf dem iPad), Lautstärke-Ausgleich, Kapitel-Liste zum Kopieren; Striche erscheinen im Video so, wie sie geschrieben wurden',
      'Das Projekt bleibt gespeichert – auch nach einem Neustart weitermachen'
    ]
  },
  {
    v: '11.29.0-beta', date: '2026-12-11', title: 'Entwickler-Tools: Erklär-Video',
    neu: [
      'Entwickler-Tools: unter Info 7× auf „Version“ tippen – ausschalten unter Einstellungen → Allgemein → Entwickler',
      'Erklär-Video (unter „Sonstiges“, nur mit Entwickler-Tools): auf einer Notiz-Seite oder leeren Seite schreiben und dazu sprechen – wird als Video gespeichert oder geteilt',
      'Mit Stift, Textmarker, Zeiger (verschwindet wieder), Seiten blättern, Pause; die Striche lassen sich danach in die Notiz übernehmen'
    ]
  },
  {
    v: '11.28.0-beta', date: '2026-12-11', title: 'Chemie-Modus für Textfelder',
    neu: [
      'Textfeld → ⚗ einschalten: Formeln werden beim Tippen richtig gesetzt – Fe2O3 → Fe₂O₃, H3O+ → H₃O⁺, SO4^2- → SO₄²⁻, Mg2+ → Mg²⁺, Ca(OH)2 → Ca(OH)₂, 2e- → 2e⁻',
      'Knopf „OZ“: Oxidationszahl klein über ein Atom setzen (Schreibmarke hinter das Atom oder Atom markieren) – auch im PDF-Export',
      'Normale Wörter bleiben, wie sie sind; neue Textfelder merken sich, ob der Chemie-Modus an war'
    ]
  },
  {
    v: '11.27.0-beta', date: '2026-12-11', title: 'Gemeinsam in einem Textfeld schreiben',
    neu: [
      'Live-Notizen: Text erscheint bei den anderen schon beim Tippen, nicht erst nach dem Schließen des Textfelds',
      'Zwei (oder mehr) können gleichzeitig im selben Textfeld schreiben – die Änderungen werden zusammengeführt, die Schreibmarke bleibt, wo sie war'
    ],
    fix: [
      'Solange jemand ein Textfeld offen hatte, stand der ganze Abgleich still – Striche der anderen kommen jetzt trotzdem an',
      'Zeichen wie < > " kamen bei den anderen als Ersatzzeichen an (aus „->“ wurde „-＞“)',
      'Ein Textfeld schließen oder abbrechen nimmt keine Striche mehr weg, die andere in der Zwischenzeit gezeichnet haben',
      'Ein bearbeitetes Textfeld bleibt an seiner Stelle in der Reihenfolge (rutscht nicht mehr nach oben)'
    ]
  },
  {
    v: '11.26.0-beta', date: '2026-12-11', title: 'Goodnotes: Textfelder, Pfeile & alle Seiten',
    neu: [
      'Textfelder aus Goodnotes werden übernommen – mit Farben, fett, Schriftgröße und Zeilenabstand, danach ganz normal bearbeitbar',
      'Linien, Pfeile und gebogene Pfeile aus Goodnotes kommen mit',
      'PNG-Bilder bleiben verlustfrei (auch durchsichtige Stellen); für den PDF-Export gibt es automatisch eine JPEG-Fassung'
    ],
    fix: [
      'Goodnotes-Hefte mit mehreren Seiten auf demselben Papier (z. B. verlängerte Seiten): alle Seiten kommen in der richtigen Reihenfolge, nichts liegt mehr übereinander',
      'Leere Vorlagen-Seiten aus Goodnotes brauchen kein Internet mehr'
    ]
  },
  {
    v: '11.25.0-beta', date: '2026-12-11', title: 'Goodnotes-Import ohne Qualitätsverlust',
    neu: [
      'Goodnotes-Vorlagen (kariert, liniert …) kommen als Vektor rein – gestochen scharf in jeder Zoomstufe, auch im PDF-Export, und ohne Internet',
      'Eingefügte Bilder aus Goodnotes werden übernommen, als Original-JPEG ohne neues Komprimieren',
      'Striche exakt wie in Goodnotes: Kurven fein übernommen und nicht nochmal geglättet; Textmarker in der richtigen Farbe',
      'Seitenformat bleibt erhalten, neue Seiten bekommen dieselbe Vorlage',
      'Kurzbefehl-Anleitung: Schritt „URL öffnen“, damit sich Orbit nach dem Teilen gleich öffnet'
    ],
    fix: [
      'Gelöschte oder wegradierte Goodnotes-Elemente tauchen nicht mehr auf',
      'Reihenfolge stimmt: was in Goodnotes oben liegt (z. B. Abdeckbalken über Text), liegt auch in Orbit oben',
      'Gerade Linien aus Goodnotes haben keine Zacken zur Seitenecke mehr'
    ]
  },
  {
    v: '11.24.1-beta', date: '2026-12-11', title: 'Kurzbefehl-Anleitung korrigiert',
    fix: ['Anleitung für den Kurzbefehl: die Aktion heißt „Inhalte von URL abrufen“, und „Apps und 18 weitere“ auf Bilder, PDFs und Dateien einschränken']
  },
  {
    v: '11.24.0-beta', date: '2026-12-11', title: 'Dateien aus dem Teilen-Menü (iPad)',
    neu: [
      'Kurzbefehl „In Orbit importieren“ fürs iPad-Teilen-Menü – Einrichtung unter Einstellungen → „Dateien importieren (iPad)“ mit Schritt-für-Schritt-Anleitung und Adresse zum Kopieren',
      'Geteilte Dateien landen kurz auf deinem Orbit-Server; beim Öffnen fragt Orbit: neue Notiz, Seiten in die aktuelle Notiz, als Bild auf die Seite oder verwerfen',
      'Geht mit PDFs, Bildern und Goodnotes-Dateien; „Verbindung testen“ prüft, ob alles klappt',
      'Braucht das Server-Update (inbox.py) auf dem Raspberry Pi'
    ]
  },
  {
    v: '11.23.1-beta', date: '2026-12-11', title: 'Kugelschreiber als Standard',
    neu: [
      'Der Kugelschreiber ist jetzt der Standard-Stift: vorne in der Werkzeugleiste und in der Gruppe „Schreiben“',
      'Der Kugelschreiber bleibt immer sichtbar – den Füller kann man jetzt ausblenden'
    ]
  },
  {
    v: '11.23.0-beta', date: '2026-12-11', title: 'Listen, Favoriten & Werkzeugleiste',
    neu: [
      'Aufgaben: mehrere eigene Listen (z. B. Einkaufen, Sport) mit Farbe – „＋ Liste“, gewählte Liste nochmal antippen zum Umbenennen/Löschen, „Alle“ zeigt alles',
      'Aufgaben lassen sich in eine andere Liste verschieben',
      'Favoriten (☆) für jedes Werkzeug: Text mit Farbe und Größe, Radierer mit Größe und Art, Lasso, Laser, Formel …',
      'Bis zu 4, 6 oder 8 Favoriten',
      'Werkzeugleiste selbst anordnen (Einstellungen → Werkzeugleiste): Reihenfolge der Bereiche und Werkzeuge, Werkzeuge gruppiert oder einzeln, Knopfgröße kompakt/normal/groß, mittig oder links'
    ]
  },
  {
    v: '11.22.0-beta', date: '2026-12-11', title: 'Note direkt aus dem Stundenplan',
    neu: [
      'Im Stundenplan beim Antippen einer Stunde: „✏️ Note eintragen“ mit dem aktuellen Schnitt des Fachs',
      'Fach und Datum der Stunde sind schon gesetzt; war an dem Tag eine Prüfung im Planer, auch Art und Titel',
      'Gibt es das Fach bei den Noten noch nicht, wird es beim Speichern gleich angelegt'
    ]
  },
  {
    v: '11.21.0-beta', date: '2026-12-11', title: 'Noten wie am bayerischen Gymnasium',
    neu: [
      'Noten werden nach § 28 GSO berechnet: Schnitt der Schulaufgaben und Schnitt der kleinen Leistungsnachweise – bei 2 Schulaufgaben 1 : 1, bei mehr als 2 im Verhältnis 2 : 1, ohne Schulaufgaben zählen nur die kleinen',
      'Je Fach einstellbar: Anzahl der Schulaufgaben (keine bis 4) und – falls deine Schule abweicht – das Verhältnis',
      'Beim Eintragen die Art wählen: Schulaufgabe, Kurzarbeit, Ex, Test, Abfrage, Referat, Mündlich – mit Datum; kleine Nachweise auch halb oder doppelt gewichtet',
      'Neben dem Schnitt steht „Zeugnis ≈“ als Schätzung (gerundet wird erst am Ende)',
      'Noten antippen = bearbeiten, löschen oder in ein anderes Fach verschieben',
      'Fächer am ≡ ziehen, um die Reihenfolge zu ändern',
      'Erinnerung 2 Wochen nach einer Prüfung aus dem Schulaufgaben-Planer: „Note eintragen“, „Später“ (in 3 Tagen) oder „Keine Note“ – mit Zahl am Menüpunkt Noten'
    ]
  },
  {
    v: '11.20.3-beta', date: '2026-12-11', title: 'Radierer lässt Textfelder stehen',
    fix: ['Der Radierer löscht keine Textfelder mehr – löschen geht über den Papierkorb (Textfeld mit dem Finger antippen) oder das Lasso']
  },
  {
    v: '11.20.2-beta', date: '2026-12-11', title: 'Textfelder mit dem Finger auswählen',
    neu: ['Textfelder wählt man jetzt mit dem Finger aus (antippen) – egal welches Werkzeug gerade gewählt ist'],
    fix: ['Der Stift öffnet keine Textfelder mehr beim Antippen – er schreibt auf Textfeldern ganz normal']
  },
  {
    v: '11.20.1-beta', date: '2026-12-10', title: 'Textfelder antippen auf dem iPad',
    fix: [
      'Textfelder ließen sich auf dem iPad kaum antippen: Safari beendet kurze Tipper oft als „abgebrochen“ – das zählt jetzt auch als Tipp (außer es wurde gescrollt)',
      'Zusätzliches Sicherheitsnetz: Kommt vom iPad nur der Klick an, öffnet das Textfeld trotzdem'
    ]
  },
  {
    v: '11.20.0-beta', date: '2026-12-10', title: 'Navigation anpassen',
    neu: [
      'Die Navigation links lässt sich anpassen: unten „Bearbeiten“, dann am ≡ ziehen zum Sortieren und mit dem Auge Bereiche aus- oder einblenden',
      'Dasselbe unter Einstellungen → Darstellung → Navigation (auch für die Leiste unten auf schmalen Bildschirmen)',
      'Start und Einstellungen bleiben immer sichtbar'
    ],
    fix: [
      'Textfelder antippen klappt zuverlässiger: auch knapp daneben, auch bei einem langsameren Stift-Tipp',
      'Ein anderes Textfeld antippen, während eins offen ist, wechselt jetzt direkt dorthin'
    ]
  },
  {
    v: '11.19.0-beta', date: '2026-12-10', title: 'Übersichtliche Einstellungen',
    neu: [
      'Einstellungen als Übersicht mit Kategorien (Konto, Darstellung, Startseite, Stift, Werkzeugleiste, Papier & Text, Stundenplan, Klasse) – jede öffnet eine eigene Seite',
      'Farbthema als kompakte Reihe Farbpunkte statt großer Kacheln',
      'Textfelder mit jedem Stift oder dem Finger antippen = bearbeiten (nur Tippen – Schreiben und Scrollen bleiben wie immer)',
      'Textfelder löschen: Papierkorb in der Format-Leiste (Rückgängig holt es zurück)',
      'Seitenleiste: Notizen dort auch sortieren (gleiche Sortierung wie in der Bibliothek)'
    ],
    fix: ['Die Seitenübersicht war oben am iPad-Rand abgeschnitten']
  },
  {
    v: '11.18.0-beta', date: '2026-12-10', title: 'Textfelder verschieben & Aufgaben bearbeiten',
    neu: [
      'Textfelder beim Schreiben am Rand oder am blauen Griff oben anfassen und verschieben',
      'Die Format-Leiste (Fett, Farbe, Größe …) sitzt jetzt über oder unter dem Textfeld – nie darauf – und bleibt immer ganz auf dem Bildschirm, auch mit Tastatur',
      'Aufgaben antippen und direkt umbenennen – im Tab „Aufgaben“ und im Widget'
    ],
    fix: ['Auf der Startseite waren alle neuen Widgets automatisch an – jetzt nur noch die ursprünglichen, den Rest schaltest du in den Einstellungen ein']
  },
  {
    v: '11.17.0-beta', date: '2026-12-10', title: 'Startseite mit Widgets',
    neu: [
      'Die Startseite besteht jetzt aus Widgets – unter Einstellungen → „Startseite“ ein- und ausschalten, sortieren und Größe wählen',
      'Neu: Stundenplan heute (nach Schulschluss schon morgen), Schulschluss-Countdown mit Pausen',
      'Neu: Hausaufgaben zum direkten Abhaken, Prüfungs-Countdown, Woche im Blick (Tag antippen → Kalender)',
      'Neu: Zuletzt bearbeitete Notizen, private Aufgaben mit Schnell-Eingabe, Notizzettel',
      'Neu: Lern-Timer (25 min lernen, 5 min Pause) und Ferien-Countdown',
      'Die bisherigen Kacheln (Uhr, Nächste Stunde, Notenschnitt …) sind jetzt auch Widgets, teils mit mehr Infos in „Mittel“'
    ]
  },
  {
    v: '11.16.1-beta', date: '2026-12-10', title: 'Aufgaben und Hausaufgaben getrennt',
    neu: [
      '„Aufgaben“ ist jetzt nur noch für Privates – Hausaufgaben erscheinen dort nicht mehr',
      'Hausaufgaben stehen nur unter „Hausaufgaben“, im Stundenplan und in der Seitenleiste',
      'Der Zähler „offene Aufgaben“ auf der Startseite zählt nur private Aufgaben'
    ]
  },
  {
    v: '11.16.0-beta', date: '2026-12-10', title: 'Ordner sortieren & zusammenführen',
    neu: [
      'Ordner in der Notiz-Übersicht in eigene Reihenfolge bringen: kurz halten und ziehen (Maus: einfach ziehen)',
      'Ordner auf einen anderen Ordner ziehen führt beide zusammen – alle Notizen landen im Ziel',
      'Zusammenführen auch über ⋯ im Ordner → „Mit anderem Ordner zusammenführen …“',
      'Das ✕ oben rechts in der Übersicht heißt jetzt „Zurück“ und führt zur offenen Notiz'
    ]
  },
  {
    v: '11.15.0-beta', date: '2026-12-10', title: 'Update-Log',
    neu: [
      'Update-Log unter „Info“: was in jeder Version neu ist und welche Fehler behoben wurden',
      'Nach einem Update erscheint einmal „Was ist neu“'
    ]
  },
  {
    v: '11.14.0-beta', date: '2026-12-10', title: 'Kalender für Schulaufgaben',
    neu: [
      'Schulaufgaben als Monatskalender – oben rechts zwischen „Liste“ und „Kalender“ umschalten',
      'Prüfungen stehen als farbige Kürzel im Tag (z. B. „SA M“, „Ex E“) in der Farbe des Fachs',
      'Tag antippen zeigt die Prüfungen mit Stoff – und „＋ Prüfung am … eintragen“ mit fertigem Datum',
      'Monat wechseln mit ‹ › oder durch Wischen, „Heute“ springt zurück',
      'Auf schmalen Bildschirmen farbige Punkte statt Kürzel'
    ]
  },
  {
    v: '11.13.1-beta', date: '2026-12-10', title: 'Seitenleiste nach Fach',
    neu: [
      'Hausaufgaben in der Seitenleiste nach Fach – das Fach der offenen Notiz ist vorgewählt (erkannt an Ordner oder Titel)',
      'Bei „Alle“ nach Fach gruppiert, mit Farbe und Anzahl',
      'Neue Hausaufgabe direkt im gewählten Fach eintragen',
      'Notizen in der Seitenleiste wie in der Bibliothek: Ordner oben, gleiche Sortierung'
    ]
  },
  {
    v: '11.13.0-beta', date: '2026-12-10', title: 'Seitenleiste in Notizen',
    neu: [
      'Neue Seitenleiste links: mit dem Finger vom linken Rand reinwischen oder „…“ → Seitenleiste',
      'Hausaufgaben daneben sehen, abhaken, bearbeiten und neu eintragen',
      'Eine andere Notiz daneben ansehen – „Öffnen“ tauscht die beiden',
      'Breite am rechten Rand ziehen; die Notiz rückt zur Seite'
    ]
  },
  {
    v: '11.12.3-beta', date: '2026-12-10', title: 'Passwort einsetzen',
    neu: ['Einsetzen-Knopf und Auge zum Anzeigen in allen Passwortfeldern'],
    fix: ['Passwörter ließen sich auf dem iPad nicht ins Anmeldefeld einsetzen']
  },
  {
    v: '11.12.2-beta', date: '2026-12-10', title: 'Zurück in den Ordner',
    neu: [
      'Der Zurück-Pfeil in einer Notiz führt in den Ordner, in dem sie liegt',
      'Der Knopf „Alle Notizen“ neben dem Pfeil ist weg (der Pfeil macht das jetzt)'
    ]
  },
  {
    v: '11.12.1-beta', date: '2026-12-10', title: 'Farb-Panel schließt von selbst',
    neu: [
      '„Farbe & Stärke“ schließt beim Tippen daneben – mit 📌 bleibt es offen',
      'Escape schließt das Panel (Tastatur)'
    ],
    fix: ['Das ✕ in der Notiz-Übersicht hat ohne offene Notiz eine leere, unbenannte Notiz erzeugt']
  },
  {
    v: '11.12.0-beta', date: '2026-12-10', title: 'Geteilte Links in der App',
    neu: [
      'Geteilte Links fragen, ob sie in der App oder im Browser aufgehen sollen (merkbar)',
      '„Link einfügen“ in der Notiz-Übersicht öffnet einen kopierten Orbit-Link direkt in der App'
    ]
  },
  {
    v: '11.11.0-beta', date: '2026-12-09', title: 'Laserpointer & Lasso',
    neu: [
      'Laserpointer zum Zeigen (Spur oder Punkt) – verschwindet von selbst, wird nicht gespeichert',
      'Lasso-Optionen: nur Schrift, nur Bilder oder nur Text auswählen'
    ],
    fix: [
      'Das Panel „Farbe & Stärke“ war unten abgeschnitten',
      'Bilder in Live-Notizen kamen bei den anderen nicht an'
    ]
  },
  {
    v: '11.10.0-beta', date: '2026-12-09', title: 'Stifte wie in Goodnotes',
    neu: [
      'Jedes Werkzeug merkt sich seine eigene Stärke (Stift, Marker, Radierer)',
      'Neuer Pinselstift mit Strichstärke nach Druck',
      'Marker und Radierer als eigene Knöpfe, gerade Marker-Linien',
      'Radierer: „Ganz“, „Teil“ oder „Nur Marker“'
    ]
  },
  {
    v: '11.9.0-beta', date: '2026-12-09', title: 'Oberfläche näher an Goodnotes',
    neu: [
      'Das „…“-Menü ist jetzt ein übersichtliches Menü mit Abschnitten und Symbolen',
      'Seitenanzeige beim Blättern (z. B. „3 / 12“)',
      'Ordner in der Bibliothek als Kacheln',
      'Schönere Auswahlfelder und überarbeitete Seitenübersicht'
    ],
    fix: ['Schwarz war im Dunkelmodus als gewählte Farbe kaum zu sehen']
  }
];

const clEsc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clDate = (iso) => new Date(iso + 'T00:00').toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' });
const clVer = (v) => (typeof niceVersion === 'function' ? niceVersion(v) : v);
function clEntry(e, open) {
  const li = (arr, cls, label) => (arr && arr.length ? `<div class="cl-sec ${cls}"><span class="cl-tag">${label}</span><ul>${arr.map((t) => `<li>${clEsc(t)}</li>`).join('')}</ul></div>` : '');
  return `<details class="cl-entry"${open ? ' open' : ''}><summary><span class="cl-v">${clEsc(clVer(e.v))}</span><b>${clEsc(e.title)}</b><small>${clDate(e.date)}</small></summary>` +
    li(e.neu || e.new, 'neu', 'Neu') + li(e.fix, 'fix', 'Behoben') + '</details>';   // „new“ versehentlich statt „neu“ → trotzdem zeigen
}

// Fenster: alle Updates – oder nur die seit dem letzten Mal („Was ist neu“)
let clDlg = null;
function clShow(entries, title) {
  if (!clDlg) {
    clDlg = document.createElement('dialog');
    clDlg.id = 'cl-dialog';
    document.body.append(clDlg);
    clDlg.addEventListener('click', (e) => {
      if (e.target.closest('[data-clclose]')) clDlg.close();
      if (e.target.closest('[data-clall]')) clShow(CHANGELOG, 'Update-Log');
      const r = clDlg.getBoundingClientRect();
      if (e.target === clDlg && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) clDlg.close();
    });
  }
  const all = entries === CHANGELOG;
  clDlg.innerHTML = `<h3>${clEsc(title)}</h3><div class="cl-list">${entries.map((e, i) => clEntry(e, all ? i === 0 : true)).join('')}</div>` +
    `<div class="dlg-actions">${all ? '' : '<button type="button" class="btn link" data-clall>Alle Updates</button>'}<span class="spacer"></span><button type="button" class="btn primary" data-clclose autofocus>${all ? 'Fertig' : 'Los geht’s'}</button></div>`;
  if (!clDlg.open) clDlg.showModal();
  clDlg.querySelector('.cl-list').scrollTop = 0;
}

// Info-Seite: neuestes Update ausgeklappt, darunter „Alle Updates“
function clRenderInfo() {
  const box = document.getElementById('cl-latest');
  if (!box) return;
  box.innerHTML = clEntry(CHANGELOG[0], true);
}
document.getElementById('cl-all')?.addEventListener('click', () => clShow(CHANGELOG, 'Update-Log'));
clRenderInfo();

// Nach einem Update einmal zeigen, was neu ist (nicht beim allerersten Start)
(() => {
  const cur = CHANGELOG[0].v, seen = store.get('clSeen', null);
  if (seen === cur) return;
  store.set('clSeen', cur);
  let fresh;
  if (seen) {
    const i = CHANGELOG.findIndex((e) => e.v === seen);
    fresh = CHANGELOG.slice(0, i < 0 ? 3 : i);
  } else {
    // vor dem Update-Log gab es keine Merkstelle: Wer schon Daten hat, sieht die aktuelle Version
    const used = ['todos', 'exams', 'noteFolders', 'notePaper', 'account', 'palette'].some((k) => localStorage.getItem(k) != null);
    fresh = used ? CHANGELOG.slice(0, 1) : [];
  }
  if (!fresh.length) return;
  const tryShow = (n = 0) => {
    // nicht über einen offenen Dialog oder einen gerade geöffneten Link legen
    if (document.querySelector('dialog[open]') || window.linkGate) { if (n < 20) setTimeout(() => tryShow(n + 1), 1500); return; }
    clShow(fresh, fresh.length === 1 ? `Neu in Version ${clVer(cur)}` : 'Neu seit deinem letzten Update');
  };
  setTimeout(tryShow, 1200);
})();
