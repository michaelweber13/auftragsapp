# Auftragstracker – eigenständige Version

Braucht nur Python 3.10 oder neuer. Unter Windows `python` statt `python3` schreiben.
Alle Befehle im Ordner `auftragsapp` ausführen.

## So ist die App aufgebaut
- **Am PC** steht das Menü links: Aufträge, Offerten, Auftragsbestätigungen, Kunden, Material, Transport, Zeiten, Nachkalkulation, Stundenansätze und «Verwaltung» (Benutzer, Einstellungen,
  Protokoll, Störungen, Gelöschte Aufträge). Jede Person sieht nur, was ihre Rolle erlaubt. Unten im Menü: Hell/Dunkel, Passwort, Abmelden.
- **Am Handy** ist unten eine Leiste mit «Aufträge», «Scannen» und «Mehr» (das ganze Menü).
- **Aufträge** hat vier Listen: Laufend, Ausser Haus, Fertig im Lager, Archiv. Die laufenden sind nach Termin gruppiert:
  Überfällig, Diese und nächste Woche, Später. Express steht in jeder Gruppe zuoberst. Fehlt nach der letzten Station der Lagerort, steht der Auftrag ganz oben.
- Der Balken zeigt die Stationen: grün fertig, gelb läuft, gestrichelt ausser Haus, grau offen.
- Ist eine **Station** gewählt, heissen die Gruppen «Jetzt hier», «Kommt noch» und «Hier erledigt» (zum Aufklappen).
- **Suche:** ein Feld für alles, es sucht auch im Lager und im Archiv. Der Handscanner funktioniert auf jeder Seite.
  Eine eingetippte Auftragsnummer mit Enter öffnet den Auftrag, gebucht wird nur beim Scannen des QR-Codes.
- **Im Auftrag** steht zuoberst, was jetzt zu tun ist. Andere Stationen bucht man unter «Stationen» mit einem Klick auf die Zeile.
- Wer eine Seite mit nicht gespeicherten Eingaben (Auftrag, Offerte, Auftragsbestätigung) verlässt, wird vorher gefragt.

## 1. Auf dem eigenen PC ausprobieren
    python3 server.py scanner-laden      # einmalig, braucht Internet (für den Kamera-Scanner)
    python3 server.py start --test
Beim ersten Start erscheint das Passwort für `admin`. Dann http://127.0.0.1:8080 öffnen.
`--test` ist nur auf diesem PC erreichbar. Fürs Handy siehe den nächsten Abschnitt.

## Mit dem Handy im Heimnetz ausprobieren
Nur zu Hause und mit Testdaten: Die Verbindung ist **nicht verschlüsselt**, wer im selben WLAN ist,
könnte Passwörter mitlesen. Nie in öffentlichen oder Gäste-WLANs, keine Portweiterleitung im Router.

    python3 server.py scanner-laden      # einmalig, sonst erkennt «Scannen» nichts
    python3 server.py start --heimnetz

1. Das Fenster zeigt eine Adresse wie `http://192.168.1.23:8080`.
2. Fragt die Firewall, den Zugriff für **private Netzwerke** erlauben.
3. **Auch am PC diese Adresse öffnen** (nicht 127.0.0.1), damit die QR-Codes auf dem Handy funktionieren.
4. Handy ins gleiche WLAN, Adresse eintippen, anmelden.
5. Am PC einen Auftrag öffnen, dort «Etikett mit QR-Code» aufklappen, auf dem Handy Station wählen, «Scannen» und den Code am Bildschirm aufnehmen.

Die Live-Kamera gibt es nur mit HTTPS, sonst macht «Scannen» ein Foto. Ändert sich die Adresse des PCs, zeigen früher gedruckte
Etiketten auf die alte Adresse (in der App fotografiert funktionieren sie trotzdem).

## 2. Richtiger Betrieb mit HTTPS
Ohne HTTPS startet der Server nicht (ausser im Testmodus).

**Online (empfohlen für Zugriff von unterwegs):** kleiner Linux-Server bei einem Anbieter
(Standort Schweiz/EU), eigene Domain, [Caddy](https://caddyserver.com) davor (siehe `Caddyfile`).

    python3 server.py start --proxy
    caddy run

**Nur in der Firma:** Caddy mit `tls internal` (siehe `Caddyfile`), oder ein Zertifikat eurer IT:

    python3 server.py start --cert firma.pem --key firma.key      # https://servername:8443

Der Server muss dauerhaft laufen (Windows: Aufgabenplanung «beim Systemstart»; Linux: systemd-Dienst).

## 3. Auf dem Handy als App
Seite öffnen. iPhone (Safari): Teilen → «Zum Home-Bildschirm». Android (Chrome): Menü → «App installieren».

## 4. Benutzer, Rollen und Stationen
Als Admin unter «Verwaltung» auf «Benutzer» (in der Buchhaltung steht «Benutzer» direkt im Menü), dann «Neuer Benutzer»: Name und Passwort eingeben, Rolle und Station wählen.
Angemeldet wird mit dem Namen. Beim ersten Anmelden wählt jede Person ein eigenes Passwort.
Die Buchhaltung kann neue Benutzer anlegen, aber keinen Admin. Bestehende Benutzer ändern, sperren oder ein neues Passwort setzen kann nur der Admin.

- **Station fest:** Die Person sieht und bucht nur an dieser Station. Ändern kann das nur der Admin.
- **Ohne Häkchen:** Die Station ist nur der Startwert nach dem Anmelden und kann gewechselt werden.
- **Mehrere feste Stationen:** In der Benutzerliste die Person aufklappen, «Stationen ändern», «Fest zugeteilt»
  ankreuzen, die Stationen ankreuzen und eine davon als «Standard» wählen. Nach dem Anmelden steht die Person
  auf der Standard-Station und kann zwischen ihren Stationen wechseln, aber nur dort buchen.
  Mit «Alle meine Stationen» sieht sie die Aufträge aller ihrer Stationen auf einmal.

| | Admin | Büro | Werkstatt | Buchhaltung |
|---|---|---|---|---|
| Aufträge sehen und suchen | ja | ja | ja | ja |
| Buchen (Start, Pause, Fertig) | ja | ja | ja | nein |
| Erfassen, ändern, löschen | ja | ja | nein | nein |
| Protokoll ansehen | ja | nein | nein | nein |
| Störungen (Server, Backup) sehen | ja | nein | nein | nein |
| Offerten schreiben | ja | ja | nein | nein (nur ansehen) |
| Auftragsbestätigungen schreiben | ja | ja | nein | ja |
| Material erfassen und ändern | ja | ja | nein | ja |
| Material aus Excel übernehmen, Abkürzungen ändern | ja | ja | nein | ja |
| Material löschen | ja | ja | nein | nein |
| Zeiten ansehen | ja (alle) | nein | nein | ja (nur fertige Aufträge) |
| Zeiten korrigieren | ja | ja (nur in der Nachkalkulation, bei fertigen Aufträgen) | nein | ja |
| Nachkalkulation, Stunden und Material nachtragen | ja | ja | nein | ja |
| Stundenansätze pro Arbeiter und Maschine | ja | nein (nur ansehen) | nein | ja |
| Transportplan und «Ausser Haus» ansehen | ja | ja | nein | ja |
| Transport planen, Reihenfolge ändern | ja | ja | nein | nein (nur ansehen) |
| Zum Verzinker oder Beschichter schicken, zurückmelden | ja | ja | ja (mit dieser Station) | nein (nur ansehen) |
| Etikett drucken | ja | ja | ja | ja |
| Benutzer ansehen und neue anlegen | ja | nein | nein | ja (keinen Admin) |
| Benutzer und Stationen ändern, sperren, Passwort setzen | ja | nein | nein | nein |
| Einstellungen (Pause, Feierabend, Etikett) | ja | nein | nein | nein |

Passwort des Admins vergessen: `python3 server.py passwort admin`.
Eine Anmeldung gilt 12 Stunden. Nach 5 Fehlversuchen ist ein Name 15 Minuten gesperrt,
auch wenn der Server dazwischen neu startet. Ein neues Passwort hebt die Sperre sofort auf.

## Zeiterfassung
Dafür stellt der Admin beim Benutzer «Scan: Start, dann Fertig» ein. «Pause» und «Weiter» gibt es beim Auftrag.
Die Zeit zählt für die Person, die gestartet bzw. fortgesetzt hat. Ohne die Automatik (siehe unten)
müssen Pausen gedrückt werden, sonst läuft die Zeit weiter (auch über Nacht). «1 Scan = Fertig» erfasst keine Zeit.
«Zurücksetzen» nimmt die Zeit aus dem Total; sie bleibt als «verworfen» sichtbar.

**Automatische Pause und Feierabend** («Verwaltung» → «Einstellungen», nur Admin): Pausen mit Von, Bis und Wochentagen sowie den
Feierabend pro Wochentag eintragen und «Automatik einschalten» ankreuzen. Am Anfang ist sie ausgeschaltet.
- Zu Beginn einer Pause werden alle laufenden Zeiten angehalten, am Ende laufen sie für dieselbe Person weiter
  (abschaltbar mit «Nach der Pause automatisch weiterlaufen lassen»).
- Am Feierabend werden alle laufenden Zeiten angehalten. Am nächsten Tag drückt man beim Auftrag «Weiter» oder scannt.
- Wer in der Pause oder nach Feierabend weiterarbeitet, drückt «Weiter». Diese Zeit läuft dann bis zur nächsten
  eingestellten Pause oder zum nächsten Feierabend, also **Überstunden selber beenden**.
- War der Server aus, holt er alles nach, mit der eingestellten Uhrzeit. Die Uhr des Server-PCs muss stimmen.
- Bei den Zeiten steht «automatische Pause» oder «automatischer Feierabend» als Hinweis, im Protokoll das Login «automatik».

Unter **«Zeiten»** steht pro Auftrag eine Zeile mit den Stunden je Station und dem Total, gruppiert nach Lagerort (Halle 1, Halle 2,
Kleinteile H1, Kleinteile H2, Draussen), ausgelieferte zuunterst. Umstellbar auf Liefertermin, Auftragsnummer, Kunde oder Stunden, dazu ein
Zeitraum. Dabei zählt, wann eine Zeit begonnen hat. Das Suchfeld findet Auftrag, Offerte, Kunde, Lagerort, Mitarbeiter und Station.
Zuoberst unter **«Bitte prüfen»** stehen Aufträge mit einer Zeit über 12 Stunden, bei der vermutlich das Beenden vergessen ging.
Ein Klick auf den Auftrag zeigt die Einträge jeder Station, die Stunden pro Mitarbeiter, Status, Lagerort und Material.
Die Buchhaltung sieht nur fertige Aufträge (alle Stationen fertig und Lagerort erfasst); der Admin kann umschalten.

**Zeiten korrigieren** (Admin und Buchhaltung, das Büro in der Nachkalkulation): beim Auftrag unter «Zeiten» auf den Stift klicken, die **gebrauchte Zeit** in Stunden und
Minuten eingeben und einen Grund angeben. Es zählt dann diese Zeit; Start und Ende bleiben sichtbar, wie sie gestoppt wurden, auch in den
Excel-Dateien. Alte und neue Zeit und der Grund kommen ins Protokoll, der Eintrag ist als «korrigiert» markiert. Stimmt eine Zeit über
12 Stunden doch, dieselbe Zeit mit Grund speichern, dann verschwindet sie aus «Bitte prüfen». Wird eine noch laufende Zeit korrigiert,
endet sie, und die Station steht auf «Pausiert» und kann mit «Weiter» fortgesetzt werden. Verworfene Zeiten lassen sich nicht korrigieren.

## Nachkalkulation
Menü **«Nachkalkulation»** (Admin, Büro und Buchhaltung): vergleicht bei jedem fertigen Auftrag die gebrauchten Stunden und die Kosten mit
der Offerte. Alle Beträge sind ohne MWST. Aufträge erscheinen unter «Zu prüfen», sobald sie fertig sind und einen Lagerort haben.

1. **Einmalig Menü «Stundenansätze»** (Admin und Buchhaltung, das Büro kann sie ansehen): was eine Stunde die Firma kostet, pro Arbeiter und pro Maschine.
   Eine Stunde kostet Arbeiter + Maschine, z. B. 85 + 75 = 160 CHF. Wer keinen eigenen Ansatz hat, zählt mit «Alle ohne eigenen Ansatz».
   Bei Kanten, Schweissen, Entgraten und Walzen gilt der Ansatz der im Auftrag angekreuzten Maschine (z. B. K250), sonst jener der Station.
   Wer wie lange woran gearbeitet hat, nimmt die App aus der Zeiterfassung. Ohne Ansatz werden nur die Stunden verglichen.
2. **Beim Schreiben der Offerte** unten «Geplante Stunden» eintragen. Sie sind nur intern und werden nicht gedruckt. Leer lassen, wenn die
   Stunden als Positionen mit der Einheit «Std» oder «h» in der Offerte stehen, dann zählt die App diese zusammen.
3. **Auftrag anklicken:** Offertbetrag, geplante und gebrauchte Stunden stehen schon da. Materialkosten rechnet die App selber aus, wenn sie
   Masse und Preis kennt (siehe unten), sonst wie die Fremdarbeiten (z. B. Verzinken) und andere Kosten von Hand eintragen. Ergebnis = Offerte − Arbeit − Material − Fremdarbeiten. Solange Kosten fehlen, steht «vorläufig» dabei.
4. **«Abschliessen»**, wenn alles stimmt. Der Auftrag wechselt zu «Abgeschlossen» und behält die Stundenansätze von diesem Tag. Spätere
   Korrekturen an den Zeiten oder an der Offerte wirken sich weiterhin aus. «Wieder öffnen» geht jederzeit.

**Etwas vergessen?** Admin, Büro und Buchhaltung können es direkt in der Nachkalkulation nachtragen, das Ergebnis rechnet sich sofort neu:

- **Stunden:** «Stunden nachtragen», dann Station, Person und gebrauchte Zeit wählen. Zum Korrigieren auf den Namen klicken. Es braucht einen
  Grund. Nachgetragene Stunden stehen auch unter «Zeiten» und in den Excel-Dateien, mit dem Hinweis «nachgetragen» und ohne Start und Ende.
- **Material:** «Material nachtragen» und wie unten beschrieben mit Grösse und Stückzahl eingeben. Schrauben und Ähnliches aus dem
  Materialverzeichnis wählen und die Menge eintippen, oder einfach Text und Betrag eingeben. Mit dem Stift lässt sich jedes Material
  korrigieren oder entfernen, auch was die Werkstatt erfasst hat. Ein eingetippter Betrag gilt für die ganze Zeile.
- Ist die Nachkalkulation abgeschlossen, zuerst «Wieder öffnen». Alles kommt ins Protokoll. Die Werkstatt sieht nachgetragenes Material nicht.

**Materialkosten automatisch:** Schreibt die Werkstatt bei Scheren oder Sägen die Masse dazu, rechnet die App Gewicht und Kosten aus und
speichert beides beim Auftrag. Jedes Material auf eine eigene Zeile, Stahl, CNS oder Alu ankreuzen:

| So schreiben | So rechnet die App |
|---|---|
| `Blech 3 mm 2000 x 1300 mm, 2 Stück` | Gewicht × Preis pro kg (auch pro 100 kg oder t), Fläche × Preis pro m², oder Preis pro Tafel bei genau dieser Grösse |
| `Rohr 40x40x3 2500 mm, 4 Stück` | anteilig nach Länge: Ein Preis pro «Stk» oder «Stange» gilt für 6 m, 2 m kosten also einen Drittel. Auch Preise pro m oder kg gehen |

- Flachstahl, Rund- und Vierkantmaterial, Winkel, IPE, HEA, UNP usw. rechnet die App wie Rohre. Bei Winkeln und Trägern kennt sie das Gewicht nicht.
- **Im Materialverzeichnis** muss die Bezeichnung die Masse nennen: `Blech S235 3 mm`, `Rohr 40x40x3`. Hat eine Stange nicht 6 m, die Länge
  dazuschreiben: `Rohr 40x40x3 12 m`. Ein Eintrag ohne Dicke, z. B. `Blech S235` pro kg, gilt für alle Bleche ohne eigenen Eintrag.
- Fehlt die Stückzahl, rechnet die App mit 1 Stück und weist darauf hin. Verschnitt ist nicht eingerechnet.
- Passen mehrere Einträge (z. B. zwei Lieferanten), wählt man in der Nachkalkulation einen aus. Kann die App etwas nicht lesen oder fehlt der
  Preis, steht das rot dabei, und der Betrag lässt sich mit dem Stift eintragen. Steht rechts bei «Material CHF» ein Betrag, gilt nur dieser.
- Der gefundene Preis bleibt beim Auftrag. Ändert er sich später im Verzeichnis, kann man den neuen in der Nachkalkulation übernehmen.
- Gewichte: Stahl 7.85, CNS 7.9, Alu 2.7 kg/dm³. Die Werkstatt sieht beim Speichern das Gewicht, aber keine Preise.

- Die Offerte wird über die Offertennummer im Auftrag gefunden. Ist sie nicht in der App, Betrag und geplante Stunden selber eintragen.
  Eingetragene Werte gehen immer vor.
- Gehören mehrere Aufträge zur selben Offerte, trägt man bei jedem seinen Anteil ein, damit nicht jeder mit dem ganzen Betrag rechnet.
- Gelbe Hinweise zeigen, was fehlt: Stationen ohne erfasste Zeit, Zeiten über 12 Stunden oder ein anderer Betrag in der Auftragsbestätigung.
- Admin, Büro und Buchhaltung sehen beim Auftrag, wer wie lange woran gearbeitet hat und was es kostet. Die Werkstatt sieht nichts davon.
- Änderungen an Nachkalkulation und Stundenansätzen kommen ins Protokoll.

## Auftragsnummer, Scannen, Lagerung
- Die Auftragsnummer wird fortlaufend vergeben (höchste bisherige Zahl + 1) und kann nicht geändert werden.
- Bei «Bearbeiten» lassen sich auch die Stationen und ihre Reihenfolge ändern.
- **Kunden:** Beim Erfassen schlägt das Feld «Kunde» bekannte Kunden vor. Wird einer gewählt, wird die
  Lieferadresse übernommen, und das Feld «Kontaktperson» schlägt die Kontakte dieses Kunden vor.
  Unter «Kunden» (Admin und Büro) lassen sich Kunden anlegen und pro Kunde mehrere Kontaktpersonen
  (Name, Funktion, Telefon, E-Mail) erfassen. Neue Kunden, Adressen und Kontaktpersonen aus Aufträgen werden gemerkt.
- **Ähnlicher Kunde:** Gleicht der eingetippte Name einem bekannten Kunden (z. B. «Müller AG» und «Mueller Metallbau AG»),
  erscheint ein gelber Hinweis. Ein Klick auf den Namen übernimmt den bekannten Kunden. Speichern geht trotzdem.
- **Liefern oder Abholung:** Beim Erfassen eines Auftrags wählen (Pflicht). Aufträge zum Abholen stehen in der
  Transportplanung nicht in der Tour, sondern unten unter «Wird abgeholt», sobald sie fertig sind.
- **Material:** Wird Scheren oder Sägen als fertig gemeldet, öffnet sich ein Fenster für das verwendete Material:
  Stahl, CNS oder Alu ankreuzen, genauer beschreiben ist freiwillig («Später eintragen» geht auch, dann beim
  Auftrag unter «Angaben für die Werkstatt»). Das Material steht in der Excel-Datei der Zeiten.
- Bei der Lagerung ist die Anzahl schon auf 1 gesetzt. Als Lagerort ist «Halle 2» vorgewählt, wenn der Auftrag beim
  Kanten oder Lasern fertig wurde, sonst «Halle 1». Beides lässt sich ändern.
- **Notizen:** Beim Erfassen kann eine erste Notiz mitgegeben werden. Danach kann jede Person beim Auftrag bei
  «Notizen» mit «Hinzufügen» weitere anfügen. Notizen bleiben mit Zeit und Name beim Auftrag stehen, auch wenn er fertig ist,
  und lassen sich nicht löschen. Die neueste steht auch in der Auftragsliste und alle stehen im Stunden-Excel.
- **Verzinken:** Direkt daneben steht immer das Feld «Angebotsnummer Verzinkerei».
  Sie lässt sich auch später beim Auftrag eingeben oder ändern.
  Sie ist über die Suche auffindbar und steht im Stunden-Excel.
- **Termin Verzinken und Pulverbeschichten:** Beim Erfassen steht neben diesen Stationen «Muss weg am» (freiwillig, später mit «Bearbeiten» änderbar). Der Termin steht in der Auftragsliste,
  bis der Auftrag weg ist, und wird rot, wenn er vorbei ist.
- **Was die Werkstatt sieht:** «Ausser Haus» und «Transport» fehlen dort. Beim Auftrag steht nur, dass er gerade
  extern ist. Termin und Versanddatum sieht, wer an der Station Verzinken bzw. Pulverbeschichten buchen darf.
- **Ausser Haus:** Gilt für Verzinken und Pulverbeschichten (dort heissen die Knöpfe «Zum Beschichter» und «Zurück vom Beschichter»). Beim Auftrag «Zum Verzinker» drücken, Versanddatum und freiwillig «Zurück erwartet» angeben.
  Der Auftrag zeigt dann «Beim Verzinker seit …» und steht in der Liste «Ausser Haus» (oben bei den Aufträgen), das älteste
  Versanddatum zuerst; überfällige sind rot. Darunter steht unter «Muss noch weg», was eingeplant ist, nach Termin. «Zurück vom Verzinker» meldet die Station fertig. Ein Scan bei einer dieser
  Stationen schickt den Auftrag mit dem heutigen Datum weg, der zweite meldet ihn zurück. Solange er weg ist, zählt keine Arbeitszeit.
- **Etikett drucken:** Knopf oben beim Auftrag. Festes Layout mit Auftragsnummer, Kunde, Liefertermin, Lasertermin und QR-Code.
  Die Grösse stellt der Admin unter «Einstellungen» ein (am Anfang 62 × 100 mm). Im Druckfenster den Etikettendrucker und
  dieselbe Papiergrösse wählen, Ränder «Keine», Skalierung 100 %. Mit «Als PDF speichern» entsteht ein PDF.
- **Station entfernen:** Läuft an einer Station, die aus dem Auftrag gelöscht wird, noch eine Zeit, wird sie in diesem Moment beendet.
- Stationen: Lasern, Kanten, Schweissen, Entgraten, Zusammenbauen, Grundieren, Verzinken, Pulverbeschichten, Bohren/Senken,
  Gewindeschneiden, Scheren, Trowalisieren, Walzen, Sägen. Für die Reihenfolge ab 10 die zweistellige Zahl eintippen.
- **Optionen neben den Stationen** (immer sichtbar, eckige Kästchen, pro Station nur eines ankreuzbar):
  Kanten «K40», «K250», «K320» oder «K1000»; Schweissen «Laser»; Entgraten «Weber» oder «Von Hand» (Pflicht);
  Walzen «Gross» oder «Klein» (Pflicht); bei Grundieren und Pulverbeschichten (RAL) ein Feld für die Farbe. Wer eine Option ankreuzt oder
  etwas einträgt, kreuzt die Station automatisch mit an. Die Wahl steht danach bei der Station,
  z. B. «Kanten (K250)», «Schweissen (Laser)», «Walzen (Gross)», und im Stunden-Excel.
- **Lasertermin:** Beim Erfassen angeben. Er steht im geöffneten Auftrag unter «Angaben für die Werkstatt» und auf dem Etikett.
- Was beim Scannen passiert, stellt der Admin pro Benutzer unter «Benutzer» ein (auch für sich selbst).
- Die Buchhaltung sieht beim Start die fertigen Aufträge, gruppiert nach Lagerort.
- **Ausgeliefert und Archiv:** Bei einem fertigen Auftrag (mit Lagerort) gibt es den Knopf «Ausgeliefert». Der Auftrag
  verschwindet dann aus «Fertig im Lager» und steht im Archiv (nach Monat gruppiert) mit Datum und Name. Mit
  «Auslieferung zurücknehmen» geht er zurück ins Lager. Beides kommt ins Protokoll.
- **Transportplanung** (Menü «Transport», nicht für die Werkstatt): zeigt alles, was noch nicht ausgeliefert ist und
  bereit ist oder in den nächsten 14 Tagen geliefert werden muss, nach Tag gruppiert, mit Adresse, Kontakt und
  Lagerplatz. Mit «Planen» (bzw. «Ändern») lassen sich pro Auftrag Transportdatum und Bemerkung (Fahrzeug, Uhrzeit) festlegen und «Ausgeliefert»
  melden. Die Fahrten eines Tages sind nummeriert (1, 2, 3 …); mit den Pfeilen ändert man die Reihenfolge, sie wird
  gespeichert und kommt ins Protokoll. Die Buchhaltung sieht den Plan nur an (keine Knöpfe).
  «Drucken» gibt eine Tourenliste ohne Knöpfe in dieser Reihenfolge aus.
- **Offerten** (Menü «Offerten»; Admin und Büro schreiben, Buchhaltung sieht sie an): «Neue Offerte», Kunde
  wählen (Adresse und Kontakt werden übernommen), Betreff und dann eine von zwei Arten:
  «Positionen mit Preisen» (Beschreibung, Menge, Einheit, Preis) oder «Nur Text mit Gesamtpreis» (freier Text und ein
  einziger Preis, wahlweise exkl. oder inkl. MWST). Bei den Positionen darf die Menge leer bleiben, dann gilt der Preis fest
  für die ganze Position; «+ Textzeile» fügt eine Zeile ohne Menge und Preis ein, z. B. einen Zwischentitel.
  Rabatt und MWST (Standard 8.1 %) lassen sich anpassen; das Total wird auf 5 Rappen gerundet.
  Die Nummer beginnt mit dem Jahr, und jede Person hat ihre eigenen: z. B. 26-1000, 26-1001 … für die erste und 26-2000,
  26-2001 … für die zweite. Zugeteilt wird bei der ersten Offerte, die jemand speichert; der Admin kann es unter
  «Benutzer» bei der Person («Offertennummern») ändern. Im neuen Jahr geht es wieder bei 27-1000 bzw. 27-2000 los.
  Ältere Offerten behalten ihre Nummer. «Drucken / PDF» gibt die Offerte als Brief aus, oben bleibt Platz für das Firmen-Briefpapier.
  «Auftrag daraus erstellen» öffnet einen neuen Auftrag mit Kunde, Adresse, Kontakt und Offertennummer;
  nach dem Speichern steht die Offerte auf «Angenommen» mit der Auftragsnummer. Alles kommt ins Protokoll.
- **Auftragsbestätigungen** (Menü «Auftragsbestätigungen»; Admin, Büro und Buchhaltung): «Neue Auftragsbestätigung», dann
  einen Auftrag oder eine Offerte wählen oder «Ohne Vorlage beginnen». Es geht auch direkt aus einem geöffneten Auftrag
  («Auftragsbestätigung», am Handy das Blatt-Symbol) oder aus einer Offerte («Auftragsbestätigung daraus erstellen»).
  Übernommen werden Kunde, Adresse, Kontakt, Betreff, Liefertermin und die Nummern. Die Preise kommen aus der Offerte; steht im Auftrag keine
  Offertennummer aus der App, trägt man sie selber ein. Ohne Preis druckt es kein Total, darauf weist ein roter Text hin.
  Ausfüllen und drucken wie bei den Offerten. Alles lässt sich vor und nach dem Speichern ändern; Auftrag und Offerte bleiben dabei, wie sie sind.
  Die Nummern heissen 26-AB001, 26-AB002 … und zählen für alle gemeinsam, im neuen Jahr ab 27-AB001.
  Gibt es für einen Auftrag oder eine Offerte schon eine, bietet die App an, diese zu öffnen. Alles kommt ins Protokoll.
  Neue Kunden und Adressen merkt sich die App nur, wenn Admin oder Büro speichern, nicht bei der Buchhaltung.
- **Materialverzeichnis** (Menü «Material»; Admin, Büro und Buchhaltung führen es, löschen können nur Admin und Büro, die Werkstatt sieht es nicht): Pro Material
  Bezeichnung, Gruppe, Lieferant, Artikelnummer, Preis in CHF exkl. MWST, Einheit (z. B. kg, 100 kg, m, Tafel) und Bemerkung.
  Ein Klick auf die Zeile öffnet das Material zum Ändern oder Löschen. Wird der Preis geändert, setzt die App «Preis vom» auf heute;
  das Datum lässt sich anpassen. Der Preis darf leer bleiben. Dasselbe Material kann es bei mehreren Lieferanten geben, beim selben Lieferanten nur mit verschiedenen Artikelnummern.
  Jede Änderung steht mit altem und neuem Preis im Protokoll. Einen direkten Abgleich mit einem Lieferanten gibt es nicht, Preislisten lassen sich aber aus Excel übernehmen.
- **Material aus Excel übernehmen** («Material» → «Aus Excel übernehmen»; Admin, Büro und Buchhaltung): Datei (.xlsx oder .csv) und Lieferant wählen.
  Die App zeigt zuerst eine **Vorschau** mit allem, was neu ist, sich ändert oder ausgelassen wird. Gespeichert wird erst mit «Einträge übernehmen».
  - Vorhandenes Material bekommt den neuen Preis, neues kommt dazu. Was in der Datei fehlt, bleibt unverändert; gelöscht wird nie etwas.
  - Wiedererkannt wird Material an Lieferant und Artikelnummer, sonst an Lieferant und Bezeichnung. Die Bezeichnung in der App bleibt, wie sie ist.
  - Die Spalten erkennt die App an den Überschriften, auch wenn darüber ein Briefkopf steht. Stimmt etwas nicht oder fehlt eine Spalte, unter «Spalten der Datei» wählen.
  - Zeilen ohne Preis oder mit unbekannter Einheit werden ausgelassen und mit Grund aufgeführt. Weicht ein Preis stark ab oder ist die Einheit anders, steht das rot zuoberst.
  - Preise in Euro, inkl. MWST oder vor Rabatt rechnet die App nicht um, sie weist nur darauf hin.
  - «Jetzige Liste als Excel herunterladen» gibt die Liste als Datei aus. Sie dient auch als Vorlage: ändern, ergänzen und wieder hochladen.
  - Im Protokoll steht pro Datei ein Eintrag mit allen alten und neuen Preisen. Alte Excel-Dateien (.xls) zuerst in Excel als .xlsx speichern.
- **Abkürzungen** («Material» → «Abkürzungen»; Admin, Büro und Buchhaltung): Dort steht, was dasselbe bedeutet, z. B. VKR = Vierkantrohr. Das gilt bei der Suche im
  Materialverzeichnis, beim Übernehmen aus Excel und wenn die App zum Text der Werkstatt den Materialpreis sucht. Gross- und Kleinschreibung spielt keine Rolle.
- **Hell / Dunkel:** Der Schalter unten im Menü, am Handy unter «Mehr». Die Wahl gilt für dieses Gerät.
- Nach der letzten Station öffnet sich die Lager-Seite. Ohne Angabe bleibt der Auftrag bei den laufenden («Lagerort fehlt»).
- Zeiterfassung pro Auftrag als Excel: beim Auftrag oder unter «Zeiten» (Admin und Buchhaltung).

## Neue Version einspielen
1. App beenden (`Ctrl` + `C`) und das Fenster schliessen. Läuft noch die alte Version, meldet die App
   «Der Server läuft noch mit einer alten Version».
2. Neues ZIP entpacken.
3. Den Ordner `daten` aus dem alten Ordner in den neuen kopieren (dort liegen alle Aufträge und Benutzer).
4. `python3 server.py scanner-laden`, dann wie gewohnt starten.

## 5. Backups
- Jeden Tag automatisch nach `daten/backups/`, 30 Tage lang. Jedes Backup wird nach dem Erstellen geprüft.
- **Zweiter Ort (wichtig, falls der Server ausfällt):**
  `python3 server.py start ... --backup-kopie /pfad/zum/netzlaufwerk`
  Auch die Kopie wird geprüft. Ist der zweite Ort nicht erreichbar, versucht es der Server jede Stunde wieder und holt die heutige Kopie nach.
- Schlägt ein Backup fehl, sieht der Admin in der App eine rote Meldung (siehe «Störungen»).
- Probe: `python3 server.py pruefen`
- Wiederherstellen (Server vorher stoppen):
  `python3 server.py wiederherstellen daten/backups/auftraege-JJJJ-MM-TT.db`
- Ab Version 20 speichert die App alle Zeiten in Sekunden. Ältere Daten rechnet sie beim Start selbst um, auch aus einem
  alten Backup. Vorher legt sie ein Backup `vor-umstellung-….db` in `daten/backups/` ab, das nicht automatisch gelöscht wird.
  Danach nicht mehr mit einer älteren Version auf denselben Daten arbeiten, sie würde falsche Zeiten anzeigen.

Backups enthalten Kundendaten und Passwort-Prüfwerte: nur geschützt ablegen.
**Einmal vor dem Start und danach etwa halbjährlich eine Wiederherstellung durchspielen.**

## 6. Protokoll
Jede Anmeldung und Änderung wird mit Zeit und Login festgehalten und lässt sich in der App nicht
ändern. Ansehen und herunterladen kann es nur der Admin. Wer Zugriff auf den Server selbst hat, kann die Datenbankdatei trotzdem verändern.

## 7. Störungen
Geht etwas schief, sieht der **Admin** auf jeder Seite oben eine rote Meldung, spätestens nach einer Minute. «Ansehen» oder «Verwaltung» →
«Störungen» zeigt die Einzelheiten, dazu wann das letzte Backup und die letzte Kopie am zweiten Ort gemacht wurden. Gemeldet werden:
- **Backup fehlgeschlagen**, Kopie am zweiten Ort nicht möglich oder Backup hängt. Diese Meldungen verschwinden erst, wenn es wieder klappt.
- **Server nicht normal beendet:** Absturz, Stromausfall, PC ausgeschaltet oder das Fenster einfach geschlossen. Die Meldung erscheint nach dem
  nächsten Start, mit der Zeit, bis zu der er lief. Den Server darum immer mit `Ctrl` + `C` beenden, sonst kommt sie jedes Mal.
- **Fehler in der App** («Serverfehler») und Probleme mit der automatischen Pause.

«Als erledigt markieren» räumt gelesene Meldungen weg. Alles steht weiterhin in `daten/fehler.log` (ältere Fehler in `fehler.alt.log`); diese Datei
hilft bei der Fehlersuche. Solange der Server aus ist, kann er nichts melden: Dann zeigt die App «Keine Verbindung zum Server».

## Vor dem echten Einsatz
- Jemand mit IT-Kenntnissen soll Installation, Firewall, Updates und Backups prüfen.
- Mitarbeiter informieren, was erfasst wird.
- Die Etiketten aus dem Prototyp gelten hier nicht; Aufträge neu erfassen und Etiketten neu drucken.
