# Auftragstracker Metallbau

Privates Testprojekt: Web-App, mit der eine Metallbaufirma ihre Aufträge durch die Werkstatt-Stationen verfolgt.
Mit mir (Michael) bitte auf Deutsch sprechen, Schweizer Schreibweise (kein ß). Alle Texte in der App ebenso.
Ich bin kein Programmierer: Änderungen kurz und verständlich erklären.

## Aufbau
- `server.py` – der ganze Server, **nur Python-Standardbibliothek** (Python 3.10+), keine Pakete installieren.
  HTTP-Server, SQLite, Logins, Rollen, Backups, Excel-Export (xlsx von Hand gebaut).
- `materialkosten.py` – liest Masse aus dem Materialtext, rechnet Gewicht und sucht den Preis (reine Funktionen, ohne Datenbank);
  Tests: `python -m unittest tests.test_materialkosten`
- `materialimport.py` – liest Preislisten (.xlsx, .csv), erkennt Spalten und vergleicht mit dem Materialverzeichnis (reine Funktionen, ohne Datenbank);
  Tests: `python -m unittest tests.test_materialimport`
- `stoerungen.py` – Störungen merken und in `daten/fehler.log` schreiben (`TROUBLE` in server.py); bewusst nicht in der Datenbank
- `tests/` – automatische Tests: `python -m unittest tests.test_stoerungen`
- `static/` – Oberfläche (PWA, kein Build-Schritt)
  - `index.html`, `style.css`, `manifest.webmanifest`, Icons
  - `app.js` – Rahmen (`go`, `page`, `leave`), Auftragslisten (`drawResults`), Formular, geöffneter Auftrag, Scannen, Etikett
  - `server-client.js` – Aufrufe an `/api/...`, Anmeldung, Menü und Menü-Seiten (Transport, Zeiten, Offerten, Auftragsbestätigungen, Kunden, Benutzer …)
  - `qr.js` – QR-Codes erzeugen; `jsQR.js` – QR-Codes lesen (fremde Bibliothek, nicht ändern; wird mit `scanner-laden` geholt)
- `daten/` – `auftraege.db` (SQLite) und `backups/`. **Echte Daten: nie löschen, nie überschreiben, nicht ins Git.**
  Pfad lässt sich mit der Umgebungsvariable `AUFTRAG_DATEN` ändern – für Experimente einen eigenen Datenordner nehmen.
- Keine Versionsnummer nachführen: Der Server vergleicht beim Laden seine Programmdateien mit dem Stand beim Start (`program`, `RUNNING`) und meldet `veraltet`.
- `ANLEITUNG.md` – Anleitung für Benutzer. Bei Änderungen am Verhalten mit nachführen.
- `tests/` – automatische Tests: Nummern, Rechte und Anmeldung, Login-Sperre, Zeiten, Backups (`helpers.py` startet dafür einen echten Server)
- `Caddyfile` – Beispiel für HTTPS mit Caddy.

Datenbank-Tabellen: `users` (`station` = Standard, `stations` = feste Stationen bei `locked`), `sessions`, `login_fails` (Fehlversuche beim Anmelden, überstehen einen Neustart), `orders` (Auftrag als JSON in `data`, `deleted` als Papierkorb), `log` (Änderungsprotokoll, nur anhängen), `times` (Zeiterfassung), `offers` (Offerten), `confirmations` (Auftragsbestätigungen), `settings` (Einstellungen als JSON: `automatik`, `etikett`, `ansaetze`, `automatik_stand`), `materials` (Materialverzeichnis, alles als JSON in `data`), `customers` (Name, Adresse, `kontakte` als JSON-Liste; wird beim Speichern eines Auftrags nachgeführt; im Auftrag steht die Kontaktperson in `telefon`).
Material von Scheren/Sägen steht im Auftrag unter `material`.
Zeitpunkte überall in Sekunden seit 1970 speichern (`time.time()`, mit Nachkommastellen), nie in Millisekunden; die Oberfläche rechnet erst beim Anzeigen um (`fmtTime`, `nowSeconds` in app.js).
Ältere Aufträge rechnet `unify_timestamps()` bei jedem Start um, falls noch Millisekunden vorkommen (vorher Backup `vor-umstellung-….db`, wird nie automatisch gelöscht). Alte Protokolleinträge behalten die Millisekunden, das Protokoll ist unveränderlich.
Neue Spalten nur über `migrate()` in `server.py`, damit bestehende Datenbanken weiter funktionieren.

## Starten (Windows: `python` statt `python3`)
    python server.py scanner-laden        # einmalig, braucht Internet
    python server.py start --test         # nur dieser PC, http://127.0.0.1:8080
    python server.py start --heimnetz     # PC + Handy im WLAN, unverschlüsselt, nur Testdaten
    python server.py pruefen              # Backup probeweise wiederherstellen
    python server.py passwort admin       # neues Einmal-Passwort

Automatische Tests (`tests/`, nur Standardbibliothek, eigener temporärer Datenordner, nie `daten/`):

    python -m unittest                    # alle, rund 10 Sekunden
    python -m unittest -v tests.test_zeiten   # nur ein Bereich, mit Beschreibung jeder Prüfung

GitHub führt sie bei jedem Pull Request und auf `main` aus (`.github/workflows/tests.yml`, Linux und Windows).
Bei Änderungen am Server passende Tests ergänzen; ändern sich Rechte, die Tabelle `RIGHTS` in `tests/test_rechte.py` und die in `ANLEITUNG.md` anpassen.

Zum Testen eigener Änderungen von Hand: `AUFTRAG_DATEN` auf einen temporären Ordner setzen und `--test` mit anderem `--port` verwenden.
Ohne `--test`/`--heimnetz` startet der Server nur mit HTTPS (`--cert/--key` oder `--proxy`) – so lassen.

## Fachliche Regeln
- Stationen in Standardreihenfolge (so von Michael gewünscht): Lasern, Kanten, Schweissen, Entgraten, Zusammenbauen, Grundieren, Verzinken, Pulverbeschichten (`pulvern`), Bohren/Senken, Gewindeschneiden, Scheren, Trowalisieren, Walzen, Sägen
- Pro Auftrag: Kanten K40/K250/K320/K1000 (`kanten_art`), Schweissen «Laser» (`schweissen_art`), Entgraten «Weber»/«Von Hand» (`entgraten_art`),
  Walzen «Gross»/«Klein» (`walzen_art`), Grundieren Farbe (`grundieren_farbe`), Pulverbeschichten Farbe RAL (`pulver_farbe`), Lasertermin (`lasertermin`).
  Optionen beim Erfassen immer sichtbar, eckige Kästchen (nur eines pro Station); Pflicht nur bei Entgraten und Walzen
- Offerten: Tabelle `offers` (`nummer` = sichtbare Nummer, `nr` nur interne Reihenfolge, Rest als JSON in `data`: Kunde, Positionen, Rabatt, MWST 8.1 %, Status, `auftrag`);
  Nummer = Jahr + eigener Nummernkreis pro Person (`users.offertenkreis` 1–9: 26-1000, 26-2000; nach 26-1999 folgt 26-10000), nie doppelt, ältere behalten ihre;
  `art` «positionen» oder «pauschal» (nur `freitext` + `gesamtpreis`, `inkl_mwst` ja/nein; ältere Offerten ohne diese Felder = Positionen);
  bei Positionen heisst `menge` null = fester Preis, `menge` und `preis` null = reine Textzeile;
  Admin/Büro schreiben, Buchhaltung liest; Total auf 5 Rappen gerundet; «Auftrag daraus erstellen» füllt neuen Auftrag vor
- Auftragsbestätigungen (AB): Tabelle `confirmations`, Aufbau wie Offerten (gemeinsames Formular `showPapers`, Unterschiede in `PAPERS`; Server `clean_document`),
  dazu `liefertermin`, `lieferart`, `auftrag`, `offerte` (Nummern als Text), ohne Status; `erstellt` in Sekunden. Nummer 26-AB001, ein Nummernkreis für alle.
  Admin, Büro und Buchhaltung schreiben; aus Auftrag (Preise aus dessen Offerte), aus Offerte oder leer. Speichert die Buchhaltung, bleibt die Kundenliste unverändert
- Nachkalkulation (`calculations`, `save_calculation` in server.py, `showCalc` in server-client.js): Admin, Büro, Buchhaltung; nur fertige Aufträge, alles ohne MWST.
  Von Hand Eingetragenes im Auftrag unter `nachkalkulation` = {betrag, stunden, material, fremd, bemerkung, abgeschlossen}, null = nicht eingetragen (bei betrag/stunden: aus der Offerte);
  geplante Stunden in der Offerte `stunden` (nie drucken), sonst Summe der Positionen mit Einheit Std/h. Gilt eine Offerte für mehrere Aufträge, wird kein Betrag vorgegeben.
  Kosten pro Stunde in den Einstellungen `ansaetze` = {allgemein, arbeiter: {Name: CHF}, maschinen: {"kanten" oder "kanten:K250": CHF}} (eigene Seite `showRates`, von Michael gewünscht); Stunde = Person + Maschine (`work_costs`),
  immer mit `hour_rates()` lesen (rechnet das alte Format mit `stationen` um). «Abschliessen» friert sie im Auftrag ein. Ansätze und Namen sehen Admin, Buchhaltung und Büro (von Michael erlaubt), ändern dürfen nur Admin und Buchhaltung; die Werkstatt bekommt nichts davon (Löhne!) (`visible_order`)
- Materialkosten (von Michael gewünscht): aus dem Text bei Scheren/Sägen, pro Zeile ein Stück, gespeichert im Auftrag unter `materialkosten` = {station: [{text, art, form, masse, laenge, stueck, kg, preis}]}, nicht für die Werkstatt;
  Bleche nach Gewicht/Fläche/Tafel, Rohre und Stangen anteilig nach Länge (Preis pro Stk/Stange = 6 m, so von Michael hinterlegt). Nie raten: Unklares gibt einen Hinweis statt einer Zahl; `nachkalkulation.material` von Hand geht vor
- Nachtragen in der Nachkalkulation (von Michael gewünscht, auch durch das Büro): nur solange nicht abgeschlossen. Stunden (`add_time`) als Zeile in `times` mit `dauer` und `auto` = «nachgetragen»;
  Material (`change_piece`) ändert den Text der Station, neues steht unter der Station `nachtrag` in `material`/`materialkosten`; `preis.hand` = Betrag von Hand, `art_hand` = Materialart von Hand
- Materialverzeichnis (Menü «Material», `showMaterials`, Tabelle `materials`): bezeichnung, gruppe, lieferant, artikelnr, preis (null = ohne Preis, exkl. MWST), einheit, stand (Tag des Preises), bemerkung;
  Admin, Büro und Buchhaltung erfassen und ändern, löschen nur Admin/Büro, Werkstatt sieht nichts. Gleiche Bezeichnung pro Lieferant nur mit verschiedenen Artikelnummern. Abgleich mit stürmsfs gewünscht (Shop mit Login), Weg noch offen;
  Artikelnummer + Lieferant sind dafür der Schlüssel. Nicht zu verwechseln mit `material` im Auftrag (verwendetes Material bei Scheren/Sägen)
- Material aus Excel (von Michael gewünscht, `showMaterialImport`, `import_materials`): immer zuerst Vorschau, `pruefzahl` stellt sicher, dass genau das Gezeigte übernommen wird. Neues dazu, Vorhandenes angepasst, nie löschen;
  Unklare Zeilen auslassen und nennen, nie raten. `/api/materials.xlsx` ist Export und Vorlage zugleich
- Abkürzungen (von Michael gewünscht): Einstellung `abkuerzungen` = [{kurz, lang}], `expander()` in materialkosten.py schreibt sie vor jedem Vergleich aus (Suche: `expand` in `showMaterials`); gespeichert bleibt immer der eingegebene Text
- Protokoll sieht nur der Admin; Schalter Hell/Dunkel pro Gerät (`localStorage` «theme»)
- Aufbau (von Michael am 23.12.2026 anhand von Bildern gewählt): am PC Menü links, am Handy Leiste unten (Aufträge, Scannen, Mehr). Listen Laufend, Ausser Haus,
  Fertig im Lager, Archiv; laufende nach Termin gruppiert, Express zuoberst in der Gruppe; Lasertermin nur im geöffneten Auftrag. Menüpunkte sind Seiten (`page`), nur kurze Eingaben sind Fenster (`dialog`)
- Nur ein gescannter QR-Code bucht, eine getippte Auftragsnummer öffnet den Auftrag nur
- Verzinken: Angebotsnummer der Verzinkerei (`verzinkerei_offerte` im Auftrag), schon beim Erfassen
- Notizen pro Auftrag (`notizen`, nur anhängen), jede Rolle kann eine Notiz hinzufügen
- Ausgeliefert (`ausgeliefert` = {zeit, wer}) bringt den Auftrag ins Archiv; Transportplanung pro Auftrag in `transport` = {datum, bemerkung, pos} (`pos` = Reihenfolge am Tag, Buchhaltung nur lesen)
- Rollen: Admin, Büro, Werkstatt, Buchhaltung (Rechte-Tabelle in `ANLEITUNG.md`, Abschnitt 4)
- Benutzer: Die Buchhaltung legt neue an (von Michael gewünscht), aber nie einen Admin; bestehende ändert nur der Admin
- Auftragsnummer fortlaufend automatisch (höchste + 1), nicht änderbar
- Zeiterfassung: Start, Pause, Weiter, Fertig; Zeit zählt für die Person, die gestartet/fortgesetzt hat
- Zeiten korrigieren (von Michael gewünscht): nur die gebrauchte Zeit eingeben, keine Uhrzeiten. Steht in `times.dauer` (Sekunden, sonst NULL), `start`/`stop` bleiben wie gestoppt;
  Stunden immer mit `worked()` berechnen, nie `stop - start`
- Automatische Pause/Feierabend (`run_automation`): Zeiten stellt der Admin unter «Einstellungen» ein, Standard aus. Hält laufende Zeiten zur
  eingestellten Uhrzeit an (`times.auto`), nach der Pause geht es weiter (`st.<station>.auto_bis`/`auto_wer`), nach Feierabend nicht; holt nach, wenn der Server aus war
- Verzinken und Pulverbeschichten sind extern (`OUTSIDE` in server.py und app.js): `verzinker`/`beschichter` = {versand, erwartet}, geplanter Termin `verzinken_termin`/`pulver_termin` (freiwillig, beim Erfassen); «weg» solange die Station gestartet und nicht fertig ist; keine Zeiterfassung dabei. Reihenfolge der Stationen bleibt frei
- «Ausser Haus» und «Transport» sehen nur Admin, Büro und Buchhaltung, die Werkstatt nicht, auch nicht über die API (`visible_order`); planen dürfen nur Admin und Büro
- Etikett: festes Layout in `drawLabel` (app.js), Grösse in mm aus den Einstellungen, Druck über den Browser
- Ähnliche Kunden: nur Hinweis beim Tippen (`similarNames` in app.js), nie blockieren
- `lieferart` «Liefern»/«Abholung» im Auftrag, Pflicht beim Erfassen; ältere Aufträge ohne
- Lagerort vorgewählt: zuletzt Kanten oder Lasern fertig = Halle 2, sonst Halle 1
- Scan-Verhalten pro Benutzer, stellt nur der Admin unter «Benutzer» um (auf der Hauptseite für niemanden sichtbar)
- Excel pro Auftrag: alle Stationen, auf Minuten gerundet
- Nach der letzten Station: Lagerort (Halle 1, Halle 2, Kleinteile H1, Kleinteile H2, Draussen),
  Verpackung (Paletten, Palette klein, Verschlag, Schachtel, Lose, Auf Holz), Anzahl;
  bei Verschlag und Auf Holz zusätzlich Masse in m
- Störungen (nur Admin, `showTrouble`): Fehler im Server nie nur ausgeben, sondern mit `TROUBLE.report(art, text, fehler)` melden. `LASTING` (Backup, Kopie, Automatik) bleibt,
  bis `TROUBLE.works(art)` kommt; der Rest lässt sich als erledigt markieren. `daten/laeuft.txt` liegt nur, solange der Server läuft (erkennt Abstürze)
- Jede Anmeldung und Änderung kommt ins Protokoll; Sicherheit (Passwort-Hashing, Sperre nach Fehlversuchen, Sessions 12 h) nicht abschwächen

## Andere Versionen (getrennte Daten, nicht in diesem Ordner)
- PHP-Version (`index.html` + `api.php`): zurückgestellt, das Hosting von webermichael.ch führt kein PHP aus
- Tracker als Claude-Artefakt: https://claude.ai/artifact/MDEpuXdgY7cECPm25RUfeJ
- Testanleitung: https://claude.ai/artifact/65T4TF1pCxfGUspkN66kcU

## Offen
- Etikettendrucker: Modell noch unbekannt; danach allenfalls Direktdruck ohne Druckfenster (ZPL)
- Heimnetz-Modus mit echtem Handy testen (Foto-Scan)
- Vor echtem Firmeneinsatz: HTTPS einrichten, Prüfung durch IT
