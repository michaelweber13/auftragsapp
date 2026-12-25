#!/usr/bin/env python3
"""Auftragstracker: eigenständiger Server (nur Python-Standardbibliothek).

  python3 server.py start --cert cert.pem --key key.pem   HTTPS direkt
  python3 server.py start --proxy                          hinter einem HTTPS-Proxy (nur 127.0.0.1)
  python3 server.py start --test                           nur auf diesem PC, ohne HTTPS
  python3 server.py start --heimnetz                       zum Ausprobieren mit dem Handy im eigenen WLAN, ohne HTTPS
  python3 server.py backup                                 sofort sichern
  python3 server.py pruefen [datei]                        Backup probeweise wiederherstellen
  python3 server.py wiederherstellen <datei>               Server vorher stoppen
  python3 server.py passwort <login>                       neues Einmal-Passwort
  python3 server.py scanner-laden                          Kamera-Scanner (jsQR) herunterladen
"""
import argparse, base64, csv, datetime, hashlib, hmac, io, ipaddress, json, os, re, secrets, shutil, signal, socket, sqlite3, ssl, sys, tempfile, threading, time, zipfile
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from xml.sax.saxutils import escape
import materialimport, materialkosten
from stoerungen import Stoerungen

BASE = Path(__file__).resolve().parent
STATIC = BASE / "static"
DATA = Path(os.environ.get("AUFTRAG_DATEN", BASE / "daten"))
DB = DATA / "auftraege.db"
BACKUPS = DATA / "backups"


def program():
    """Fingerprint of the program files on the disk."""
    return hashlib.sha256(b"".join(f.read_bytes() for f in sorted(BASE.glob("*.py")))).hexdigest()


RUNNING = program()   # when the files are replaced later, this server is outdated until it is started again
KEEP_DAYS = 30
SESSION_HOURS = 12
ITERATIONS = 600_000
MAX_BODY = 1_000_000         # bytes per request; the largest allowed offer (200 items of 2000 characters) must fit
MAX_IMPORT = 7_000_000       # the price list from Excel (5 MB, a third more as text), only for those who may change prices
MAX_LOGIN = 2_000            # nobody is signed in yet, so only what a name and a password need
STATIONS = ["lasern", "kanten", "schweissen", "entgraten", "zusammenbauen", "grundieren", "verzinken", "pulvern", "bohren", "gewinde",
            "scheren", "trowalisieren", "walzen", "saegen"]
ROLES = ["admin", "buero", "werkstatt", "buchhaltung"]
STATION_NAMES = dict(zip(STATIONS, ["Lasern", "Kanten", "Schweissen", "Entgraten", "Zusammenbauen", "Grundieren", "Verzinken", "Pulverbeschichten", "Bohren/Senken",
                                     "Gewindeschneiden", "Scheren", "Trowalisieren", "Walzen", "Sägen"]))
STATION_OPTIONS = {"kanten": ("kanten_art", ["K40", "K250", "K320", "K1000"]), "schweissen": ("schweissen_art", ["Laser"]),
                   "entgraten": ("entgraten_art", ["Weber", "Von Hand"]), "walzen": ("walzen_art", ["Gross", "Klein"])}   # chosen per order
STATION_TEXTS = {"grundieren": ("grundieren_farbe", "Farbe Grundieren"), "verzinken": ("verzinkerei_offerte", "Angebot Verzinkerei"),
                 "pulvern": ("pulver_farbe", "Farbe Pulverbeschichten")}   # free text per order
SCANMODES = ["", "1", "2"]
STORE_PLACES = ["Halle 1", "Halle 2", "Kleinteile H1", "Kleinteile H2", "Draussen"]
PACKAGING = ["Paletten", "Palette klein", "Verschlag", "Schachtel", "Lose", "Auf Holz"]
NEEDS_SIZE = ["Verschlag", "Auf Holz"]
TEXT_FIELDS = ["offerte", "kunde", "beschrieb", "menge", "termin", "lasertermin", "adresse", "telefon"]   # "telefon" holds the contact person
CONTACT_FIELDS = ["name", "funktion", "telefon", "email"]
# Done by another company: station -> (key of the trip in the order, key of the planned date, who does it).
OUTSIDE = {"verzinken": ("verzinker", "verzinken_termin", "Verzinker"), "pulvern": ("beschichter", "pulver_termin", "Beschichter")}
DELIVERY = ["Liefern", "Abholung"]
MATERIAL_STATIONS = ["scheren", "saegen"]   # material is recorded when these are finished
EXTRA = "nachtrag"       # in place of the station: material added in the recalculation
ADDED = "nachgetragen"   # times.auto: hours added in the recalculation
FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/server-client.js": ("server-client.js", "text/javascript; charset=utf-8"),
    "/qr.js": ("qr.js", "text/javascript; charset=utf-8"),
    "/jsQR.js": ("jsQR.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/manifest.webmanifest": ("manifest.webmanifest", "application/manifest+json"),
    "/icon-192.png": ("icon-192.png", "image/png"),
    "/icon-512.png": ("icon-512.png", "image/png"),
}
MATERIAL_TYPES = ["Stahl", "CNS", "Alu"]
# Price list of materials ("Material" in the menu); same values in static/server-client.js.
MATERIAL_GROUPS = [*MATERIAL_TYPES, "Schrauben/Normteile", "Verbrauchsmaterial", "Anderes"]
MATERIAL_UNITS = ["kg", "100 kg", "t", "m", "m²", "Stk", "Tafel", "Stange", "Liter"]
LOCK = threading.Lock()      # serialises all changes
LOGIN_FAILS, LOGIN_WAIT = 5, 900   # after 5 failed attempts a name is locked for 15 minutes
TROUBLE = Stoerungen(DATA)   # errors of the server and the backups, shown to the admin


class Fail(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status, self.message = status, message


# ---------- database ----------
def connect(path=None):
    con = sqlite3.connect(path or DB, timeout=10)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    con.execute("PRAGMA synchronous=NORMAL")   # safe together with WAL and faster
    return con


class database:
    """with database() as con: commit on success, always close."""
    def __enter__(self):
        self.con = connect()
        return self.con

    def __exit__(self, kind, *_):
        if kind is None:
            self.con.commit()
        self.con.close()


def init_db():
    DATA.mkdir(parents=True, exist_ok=True)
    BACKUPS.mkdir(exist_ok=True)
    if os.name == "posix":
        os.chmod(DATA, 0o700)
    with database() as con:
        con.executescript("""
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
          role TEXT NOT NULL, salt BLOB NOT NULL, hash BLOB NOT NULL, active INTEGER NOT NULL DEFAULT 1, must_change INTEGER NOT NULL DEFAULT 1);
        CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS login_fails(login TEXT NOT NULL, ts REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY, data TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS log(id INTEGER PRIMARY KEY, ts TEXT NOT NULL, login TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT NOT NULL);
        CREATE TRIGGER IF NOT EXISTS log_no_update BEFORE UPDATE ON log BEGIN SELECT RAISE(ABORT,'Protokoll ist unveraenderlich'); END;
        CREATE TRIGGER IF NOT EXISTS log_no_delete BEFORE DELETE ON log BEGIN SELECT RAISE(ABORT,'Protokoll ist unveraenderlich'); END;
        CREATE TABLE IF NOT EXISTS customers(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
          adresse TEXT NOT NULL DEFAULT '', telefon TEXT NOT NULL DEFAULT '');
        CREATE TABLE IF NOT EXISTS times(id INTEGER PRIMARY KEY, order_id TEXT NOT NULL, station TEXT NOT NULL, name TEXT NOT NULL,
          start REAL NOT NULL, stop REAL, void INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS offers(id INTEGER PRIMARY KEY, nr INTEGER NOT NULL UNIQUE, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS confirmations(id INTEGER PRIMARY KEY, nummer TEXT NOT NULL UNIQUE, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS materials(id INTEGER PRIMARY KEY, data TEXT NOT NULL);
        """)
        migrate(con)
    unify_timestamps()


def unify_timestamps():
    """Orders once stored their times in milliseconds, now everything is in seconds. Runs at every start, because
    only old values are touched (a second value this large would be after the year 5000), and saves a backup first."""
    def seconds(entry, *keys):
        found = [k for k in keys if isinstance(entry.get(k), (int, float)) and entry[k] > 1e11]
        for k in found:
            entry[k] /= 1000
        return bool(found)

    with database() as con:
        con.execute("BEGIN IMMEDIATE")   # nobody may write between the backup and the change
        changed = {}
        for row in con.execute("SELECT id,data FROM orders"):
            data = json.loads(row["data"])
            found = [seconds(data, "erstellt"), seconds(data.get("ausgeliefert") or {}, "zeit"),
                     *(seconds(step, "start", "ende") for step in (data.get("st") or {}).values()),
                     *(seconds(note, "zeit") for note in data.get("notizen") or [])]
            if any(found):
                changed[row["id"]] = data
        if not changed:
            return
        safety = backup(name=f"vor-umstellung-{datetime.datetime.now():%Y%m%d-%H%M%S-%f}.db")
        for oid, data in changed.items():
            save_order(con, oid, data)
        log(con, "konsole", "Zeiten auf Sekunden umgestellt", f"{len(changed)} " + ("Auftrag" if len(changed) == 1 else "Aufträge"), {"backup": safety.name})
    print(f"Aufträge mit Zeiten auf Sekunden umgestellt: {len(changed)}. Vorheriger Stand liegt in {safety}", flush=True)


def migrate(con):
    """Brings a database of an earlier version up to date without losing anything."""
    columns = [r["name"] for r in con.execute("PRAGMA table_info(users)")]
    if "scanmode" not in columns:
        con.execute("ALTER TABLE users ADD COLUMN scanmode TEXT NOT NULL DEFAULT '2'")
    if "station" not in columns:
        con.execute("ALTER TABLE users ADD COLUMN station TEXT NOT NULL DEFAULT ''")
        con.execute("ALTER TABLE users ADD COLUMN locked INTEGER NOT NULL DEFAULT 0")
        # So far "buero" managed the users. The first such account becomes the admin.
        con.execute("UPDATE users SET role='admin' WHERE id=(SELECT id FROM users WHERE role='buero' AND active=1 "
                    "ORDER BY login!='admin', id LIMIT 1)")
    if "stations" not in columns:
        # Several fixed stations per user; so far there was only one.
        con.execute("ALTER TABLE users ADD COLUMN stations TEXT NOT NULL DEFAULT ''")
        con.execute("UPDATE users SET stations=station WHERE locked=1")
    if "kontakte" not in [r["name"] for r in con.execute("PRAGMA table_info(customers)")]:
        # Several contact persons per customer; the single phone field becomes the first contact.
        con.execute("ALTER TABLE customers ADD COLUMN kontakte TEXT NOT NULL DEFAULT '[]'")
        for r in con.execute("SELECT id, telefon FROM customers WHERE telefon!=''").fetchall():
            con.execute("UPDATE customers SET kontakte=? WHERE id=?", (json.dumps([{"telefon": r["telefon"]}], ensure_ascii=False), r["id"]))
    if not con.execute("SELECT 1 FROM customers").fetchone():
        # Customers so far only existed as names in the orders.
        for r in con.execute("SELECT data FROM orders WHERE deleted=0").fetchall():
            name = json.loads(r["data"]).get("kunde", "").strip()
            if name:
                con.execute("INSERT OR IGNORE INTO customers(name) VALUES(?)", (name,))
    if "edited" not in [r["name"] for r in con.execute("PRAGMA table_info(times)")]:
        con.execute("ALTER TABLE times ADD COLUMN edited INTEGER NOT NULL DEFAULT 0")
    if "dauer" not in [r["name"] for r in con.execute("PRAGMA table_info(times)")]:  # corrected working time in seconds
        con.execute("ALTER TABLE times ADD COLUMN dauer REAL")
    if "auto" not in [r["name"] for r in con.execute("PRAGMA table_info(times)")]:
        # What ended the time automatically: "pause", "feierabend" or nothing.
        con.execute("ALTER TABLE times ADD COLUMN auto TEXT NOT NULL DEFAULT ''")
    if "offertenkreis" not in columns:
        # First digit of the person's offer numbers: 1 = 26-1000, 2 = 26-2000; 0 = not decided yet.
        con.execute("ALTER TABLE users ADD COLUMN offertenkreis INTEGER NOT NULL DEFAULT 0")
    if "nummer" not in [r["name"] for r in con.execute("PRAGMA table_info(offers)")]:
        # The number people see. Older offers keep theirs; "nr" only counts on and gives the order in the list.
        con.execute("ALTER TABLE offers ADD COLUMN nummer TEXT NOT NULL DEFAULT ''")
        con.execute("UPDATE offers SET nummer=CAST(nr AS TEXT)")
    con.execute("CREATE UNIQUE INDEX IF NOT EXISTS offers_nummer ON offers(nummer)")


# ---------- settings ----------
WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"]
SETTINGS = {
    "abkuerzungen": [{"kurz": "VKR", "lang": "Vierkantrohr"}],   # written out before materials are compared
    # Switched off until the admin has entered the real times. "tage": 0 = Monday; an empty "feierabend" means none on that day.
    "automatik": {"aktiv": False, "weiter": True, "feierabend": ["17:00"] * 5 + ["", ""],
                  "pausen": [{"von": "09:00", "bis": "09:15", "tage": [0, 1, 2, 3, 4]}, {"von": "12:00", "bis": "13:00", "tage": [0, 1, 2, 3, 4]}]},
    "etikett": {"breite": 62, "hoehe": 100},   # label size in mm
    # Cost of one hour in CHF for the recalculation: person + machine. "allgemein" is for people without a rate of their own.
    "ansaetze": {"allgemein": None, "arbeiter": {}, "maschinen": {}},
    "automatik_stand": None,                   # breaks and closing times up to this moment are done
}


def get_setting(con, key):
    row = con.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return json.loads(row["value"]) if row else SETTINGS[key]


def set_setting(con, key, value):
    con.execute("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)", (key, json.dumps(value, ensure_ascii=False)))


def clean_automation(body):
    def clock(value):
        if not isinstance(value, str) or not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", value):
            raise Fail(400, "Bitte Uhrzeiten wie 12:00 angeben.")
        return value
    ends, breaks = body.get("feierabend"), body.get("pausen")
    if not isinstance(ends, list) or len(ends) != 7 or not isinstance(breaks, list) or len(breaks) > 10:
        raise Fail(400, "Ungültige Einstellungen.")
    out = {"aktiv": bool(body.get("aktiv")), "weiter": bool(body.get("weiter")), "feierabend": [clock(t) if t else "" for t in ends], "pausen": []}
    for b in breaks:
        days = b.get("tage") if isinstance(b, dict) else None
        if not isinstance(days, list) or not days or any(type(d) is not int or not 0 <= d <= 6 for d in days):
            raise Fail(400, "Bitte bei jeder Pause mindestens einen Wochentag ankreuzen.")
        item = {"von": clock(b.get("von")), "bis": clock(b.get("bis")), "tage": sorted(set(days))}
        if item["von"] >= item["bis"]:
            raise Fail(400, "Eine Pause muss nach ihrem Beginn enden.")
        for other in out["pausen"]:
            if set(other["tage"]) & set(item["tage"]) and item["von"] <= other["bis"] and other["von"] <= item["bis"]:
                raise Fail(400, f"Die Pausen {other['von']}–{other['bis']} und {item['von']}–{item['bis']} überschneiden sich.")
        out["pausen"].append(item)
    out["pausen"].sort(key=lambda b: b["von"])
    return out


def clean_label(body):
    out = {}
    for k in ("breite", "hoehe"):
        v = body.get(k)
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not 25 <= v <= 210:
            raise Fail(400, "Etikettengrösse: zwischen 25 und 210 mm.")
        out[k] = round(v, 1)
    return out


# ---------- automatic break and closing time ----------
def automation_events(config, first, last):
    """All breaks and closing times after "first" up to "last", in order: (moment, kind, end of the break)."""
    out = []
    if not config["aktiv"]:
        return out
    day, end = datetime.date.fromtimestamp(first), datetime.date.fromtimestamp(last)
    def moment(clock):
        return datetime.datetime.combine(day, datetime.time.fromisoformat(clock)).timestamp()
    while day <= end:
        if config["feierabend"][day.weekday()]:
            out.append((moment(config["feierabend"][day.weekday()]), "feierabend", None))
        out += [(moment(b["von"]), "pause", moment(b["bis"])) for b in config["pausen"] if day.weekday() in b["tage"]]
        day += datetime.timedelta(1)
    return sorted((e for e in out if first < e[0] <= last), key=lambda e: e[0])


def automation_log(con, action, moment, names):
    if names:
        log(con, "automatik", action, f"{len(names)} " + ("Zeit" if len(names) == 1 else "Zeiten"), {"zeitpunkt": stamp(moment), "betrifft": names})


def stop_running(con, moment, kind, until):
    names = []
    for row in con.execute("SELECT * FROM times WHERE stop IS NULL AND void=0 AND start<?", (moment,)).fetchall():
        con.execute("UPDATE times SET stop=?, auto=? WHERE id=?", (moment, kind, row["id"]))
        order = con.execute("SELECT data FROM orders WHERE id=?", (row["order_id"],)).fetchone()
        data = json.loads(order["data"]) if order else {}
        step = data.get("st", {}).get(row["station"], {})
        if step.get("start") and not step.get("ende"):
            step |= {"pause": True, "auto": kind}
            if until:
                step |= {"auto_bis": until, "auto_wer": row["name"]}
            save_order(con, row["order_id"], data)
        names.append(f"Auftrag {data.get('nr', '?')}, {STATION_NAMES.get(row['station'], row['station'])}, {row['name']}")
    automation_log(con, "Automatische Pause" if kind == "pause" else "Automatischer Feierabend", moment, names)


def resume_paused(con, before, closing=False):
    """Continues what an automatic break interrupted, once the break is over.
    closing: whatever is still waiting stays paused, because the working day is over."""
    resumed = {}
    for row in con.execute("""SELECT id,data FROM orders WHERE deleted=0 AND data LIKE '%"auto_bis"%'""").fetchall():
        data, changed = json.loads(row["data"]), False
        for station, step in data["st"].items():
            until = step.get("auto_bis")
            if not until or (until >= before and not closing):
                continue
            name, changed = step.pop("auto_wer"), True
            del step["auto_bis"]
            if until >= before:
                step["auto"] = "feierabend"
            elif station in data["route"]:
                step["pause"] = False
                del step["auto"]
                con.execute("INSERT INTO times(order_id,station,name,start) VALUES(?,?,?,?)", (row["id"], station, name, until))
                resumed.setdefault(until, []).append(f"Auftrag {data['nr']}, {STATION_NAMES[station]}, {name}")
        if changed:
            save_order(con, row["id"], data)
    for until, names in sorted(resumed.items()):
        automation_log(con, "Nach Pause automatisch weiter", until, names)


def run_automation(con, now=None):
    """Applies all breaks and closing times that are due. Also catches up after the server was off,
    always with the planned time and not with the moment of catching up."""
    now = now or time.time()
    config, done = get_setting(con, "automatik"), get_setting(con, "automatik_stand")
    events = automation_events(config, done, now) if done else []
    for moment, kind, until in events:
        resume_paused(con, moment, closing=kind == "feierabend")
        stop_running(con, moment, kind, until if config["weiter"] else None)
    resume_paused(con, now)
    if events or not done:
        set_setting(con, "automatik_stand", now)


def stop_removed(con, login, oid, data, removed):
    """Ends the times still running at stations that were taken out of an order."""
    now, names = time.time(), []
    for station in removed:
        step = data["st"].get(station, {})
        step.pop("auto_bis", None)
        step.pop("auto_wer", None)
        for row in con.execute("SELECT * FROM times WHERE order_id=? AND station=? AND stop IS NULL AND void=0", (oid, station)).fetchall():
            con.execute("UPDATE times SET stop=? WHERE id=?", (now, row["id"]))
            step["pause"] = True   # if the station is added again it waits for "Weiter"
            names.append(f"{STATION_NAMES[station]}, {row['name']}")
    if names:
        log(con, login, "Zeit beendet (Station entfernt)", data["nr"], {"betrifft": names})


def automation_loop():
    while True:
        try:
            with LOCK, database() as con:
                run_automation(con)
            TROUBLE.works("automatik")
        except Exception as e:  # keep serving, try again
            TROUBLE.report("automatik", "Die automatische Pause funktioniert nicht. Laufende Zeiten werden nicht angehalten.", e)
        time.sleep(10)


def track_time(con, user, oid, station, action, now):
    key = (oid, station)
    if action == "start":
        if not con.execute("SELECT 1 FROM times WHERE order_id=? AND station=? AND stop IS NULL AND void=0", key).fetchone():
            con.execute("INSERT INTO times(order_id,station,name,start) VALUES(?,?,?,?)", (*key, user["name"], now))
    elif action == "reset":  # stays visible for accounting, but no longer counts
        con.execute("UPDATE times SET void=1, stop=COALESCE(stop,?) WHERE order_id=? AND station=?", (now, *key))
    else:
        con.execute("UPDATE times SET stop=? WHERE order_id=? AND station=? AND stop IS NULL", (now, *key))


def stamp(t):
    return datetime.datetime.fromtimestamp(t).strftime("%d.%m.%Y %H:%M") if t else ""


def worked(row):
    """Seconds that count for an entry: the corrected working time, otherwise what was recorded."""
    return row["dauer"] if row["dauer"] is not None else (row["stop"] or time.time()) - row["start"]


def whole_minutes(seconds):
    return int(seconds / 60 + 0.5)


def unusual(row):
    """Longer than 12 hours and nobody has looked at it yet: probably forgotten to stop."""
    return not row["void"] and not row["edited"] and worked(row) > 43200


def clean_correction(body):
    """The time really needed in minutes and why it is entered by hand."""
    reason = str(body.get("grund", "")).strip()
    if not 3 <= len(reason) <= 300:
        raise Fail(400, "Bitte einen Grund für die Korrektur angeben.")
    minutes = body.get("minuten")
    if isinstance(minutes, bool) or not isinstance(minutes, int) or not 0 <= minutes <= 99 * 60:
        raise Fail(400, "Bitte die gebrauchte Zeit in Stunden und Minuten angeben (höchstens 99 Stunden).")
    return minutes, reason


def clock_text(minutes):
    return f"{minutes // 60}:{minutes % 60:02d} h"


def correct_time(con, login, entry_id, body):
    """Somebody enters the time really needed. Start and end stay as recorded; old and new go into the log."""
    row = con.execute("SELECT * FROM times WHERE id=?", (entry_id,)).fetchone()
    if not row:
        raise Fail(404, "Zeiteintrag nicht gefunden.")
    if row["void"]:
        raise Fail(400, "Verworfene Zeiten lassen sich nicht korrigieren.")
    minutes, reason = clean_correction(body)
    before = worked(row)
    # The same time again is only useful to confirm an unusually long one.
    if row["stop"] is not None and minutes == whole_minutes(before) and not unusual(row):
        raise Fail(400, "Es wurde nichts geändert.")
    con.execute("UPDATE times SET dauer=?, stop=COALESCE(stop,?), edited=1 WHERE id=?", (minutes * 60, time.time(), entry_id))
    order = con.execute("SELECT data FROM orders WHERE id=?", (row["order_id"],)).fetchone()
    data = json.loads(order["data"]) if order else {}
    nr = data.get("nr", "")
    step = data.get("st", {}).get(row["station"], {})
    # Correcting a running time ends it, like a pause pressed afterwards: the station shows "Pausiert" and can be continued.
    if row["stop"] is None and step.get("start") and not step.get("ende") and not step.get("pause"):
        data["st"][row["station"]] = step | {"pause": True}
        save_order(con, row["order_id"], data)
    log(con, login, "Zeit korrigiert", nr, {"station": STATION_NAMES.get(row["station"], row["station"]), "mitarbeiter": row["name"], "grund": reason,
                                            "erfasst": [stamp(row["start"]), stamp(row["stop"]) or "läuft"],
                                            "vorher": clock_text(whole_minutes(before)), "nachher": clock_text(minutes)})


def add_time(con, login, oid, data, body):
    """Hours nobody recorded, added in the recalculation. "start" and "stop" only tell when they were added, "auto" marks them."""
    need_open_calculation(data)
    station, name = body.get("station"), body.get("name")
    if station not in STATIONS or station in OUTSIDE:
        raise Fail(400, "Bitte die Station wählen.")
    if name not in {p["name"] for p in rate_people(con)}:
        raise Fail(400, "Bitte die Person wählen.")
    minutes, reason = clean_correction(body)
    if not minutes:
        raise Fail(400, "Bitte die gebrauchte Zeit eingeben.")
    now = time.time()
    con.execute("INSERT INTO times(order_id,station,name,start,stop,dauer,edited,auto) VALUES(?,?,?,?,?,?,1,?)", (oid, station, name, now, now, minutes * 60, ADDED))
    log(con, login, "Zeit nachgetragen", data["nr"], {"station": STATION_NAMES[station], "mitarbeiter": name, "zeit": clock_text(minutes), "grund": reason})


def recorded(row):
    """Start and end for the Excel files. Hours added later have none."""
    return ("", "") if row["auto"] == ADDED else (stamp(row["start"]), stamp(row["stop"]))


def time_hint(row):
    """Remark on a recorded time, for the Excel files."""
    if row["void"]:
        return "verworfen, zählt nicht"
    if not row["stop"]:
        return "läuft noch"
    if row["auto"] == ADDED:
        return f"nachgetragen am {datetime.datetime.fromtimestamp(row['start']).strftime('%d.%m.%Y')}"
    return ", ".join(x for x in ("über 12 h, bitte prüfen" if unusual(row) else "", "korrigiert" if row["edited"] else "",
                                 {"pause": "automatische Pause", "feierabend": "automatischer Feierabend"}.get(row["auto"], "")) if x)


def is_away(data, station):
    """Sent to the galvanizer or powder coater and not back yet."""
    step = data["st"].get(station, {})
    return station in OUTSIDE and station in data["route"] and bool(step.get("start")) and not step.get("ende") and bool(data.get(OUTSIDE[station][0]))


def finished(data):
    """All stations done and the storage recorded."""
    return bool(data.get("route")) and all_done(data) and bool(data.get("lager"))


def time_rows(con, query, status=None):
    """status: "fertig" only finished orders, "laufend" only unfinished ones, otherwise all."""
    params = parse_qs(query)
    status = status or params.get("status", [""])[0]
    def day(key, add):
        value = params.get(key, [""])[0]
        if not value:
            return None
        try:
            return datetime.datetime.combine(datetime.date.fromisoformat(value) + datetime.timedelta(add), datetime.time()).timestamp()
        except (ValueError, OverflowError):
            raise Fail(400, "Ungültiges Datum.")
    first, end = day("from", 0), day("to", 1)
    orders = {r["id"]: json.loads(r["data"]) for r in con.execute("SELECT id,data FROM orders")}
    deleted = {r["id"] for r in con.execute("SELECT id FROM orders WHERE deleted=1")}
    out = []
    for r in con.execute("SELECT * FROM times ORDER BY start"):
        if (first and r["start"] < first) or (end and r["start"] >= end):
            continue
        o = orders.get(r["order_id"], {})
        done = r["order_id"] not in deleted and finished(o)
        if (status == "fertig" and not done) or (status == "laufend" and (done or r["order_id"] in deleted)):
            continue
        out.append({"finished": done, "termin": o.get("termin", ""), "lagerort": ", ".join(dict.fromkeys(x["ort"] for x in o.get("lager") or [])),
                    "material": o.get("material") or {}, "verzinkerei": o.get("verzinkerei_offerte", ""), "ausgeliefert": (o.get("ausgeliefert") or {}).get("zeit"), "entry": r["id"], "edited": bool(r["edited"]), "auto": r["auto"], "id": "" if r["order_id"] in deleted else r["order_id"], "nr": o.get("nr", ""), "offerte": o.get("offerte", ""), "kunde": o.get("kunde", ""),
                    "station": STATION_NAMES.get(r["station"], r["station"]), "name": r["name"], "start": r["start"],
                    "stop": r["stop"], "dauer": r["dauer"], "seconds": worked(r), "void": bool(r["void"]), "pruefen": unusual(r),
                    "beschrieb": o.get("beschrieb", ""), "menge": o.get("menge", ""),
                    "art": o.get(STATION_OPTIONS[r["station"]][0], "") if r["station"] in STATION_OPTIONS else ""})
    return out


def csv_file(filename, head, rows):
    out = io.StringIO()
    writer = csv.writer(out, delimiter=";", quoting=csv.QUOTE_ALL)
    writer.writerow(head)
    for row in rows:
        # Cells starting like a formula are defused for Excel.
        writer.writerow(["'" + c if isinstance(c, str) and c and c[0] in "=+-@\t\r" else c for c in row])
    return 200, ("\ufeff" + out.getvalue()).encode(), "text/csv; charset=utf-8", [("Content-Disposition", f'attachment; filename="{filename}"')]


def log(con, login, action, target="", detail=None):
    con.execute("INSERT INTO log(ts,login,action,target,detail) VALUES(?,?,?,?,?)",
                (datetime.datetime.now().astimezone().isoformat(timespec="seconds"), login, action, target,
                 json.dumps(detail or {}, ensure_ascii=False)))


# ---------- passwords and users ----------
def hash_pw(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode(), salt, ITERATIONS)


def check_new_pw(password):
    if not isinstance(password, str) or not 10 <= len(password) <= 200:
        raise Fail(400, "Das Passwort braucht mindestens 10 Zeichen.")


def set_password(con, user_id, password, must_change):
    salt = secrets.token_bytes(16)
    con.execute("UPDATE users SET salt=?, hash=?, must_change=? WHERE id=?", (salt, hash_pw(password, salt), must_change, user_id))
    con.execute("DELETE FROM sessions WHERE user_id=?", (user_id,))
    # A new password lifts the lock, otherwise "passwort admin" would not help right away.
    con.execute("DELETE FROM login_fails WHERE login=(SELECT login FROM users WHERE id=?)", (user_id,))


def check_stations(station, stations, locked):
    """station: the default after signing in. stations: the fixed ones, used when locked. Returns the values to store."""
    if not isinstance(stations, list) or any(k not in STATIONS for k in stations) or len(set(stations)) != len(stations):
        raise Fail(400, "Unbekannte Station.")
    if station and station not in STATIONS:
        raise Fail(400, "Unbekannte Station.")
    if locked:
        if not stations:
            raise Fail(400, "Für eine feste Zuteilung mindestens eine Station wählen.")
        if station not in stations:
            station = stations[0]
    stations = [k for k in STATIONS if k in stations]   # standard order
    return station, ",".join(stations), int(bool(locked))


def allowed_stations(user):
    """The stations a user may book at, or None for all."""
    if user["role"] == "admin" or not user["locked"]:
        return None
    return [k for k in (user["stations"] or user["station"]).split(",") if k in STATIONS]


def create_user(con, name, role, password, station="", locked=False, scanmode="2", stations=None):
    if not re.fullmatch(r"[\w .'-]{2,40}", name):
        raise Fail(400, "Name: 2 bis 40 Zeichen, Buchstaben, Zahlen, Leerzeichen, Punkt, Strich.")
    login = name.casefold()
    station, stations, locked = check_stations(station, [station] if stations is None and station else stations or [], locked)
    if role not in ROLES or scanmode not in SCANMODES:
        raise Fail(400, "Unbekannte Rolle oder Scan-Einstellung.")
    if con.execute("SELECT 1 FROM users WHERE login=?", (login,)).fetchone():
        raise Fail(400, "Diesen Namen gibt es schon.")
    cur = con.execute("INSERT INTO users(login,name,role,salt,hash,station,stations,locked,scanmode) VALUES(?,?,?,?,?,?,?,?,?)",
                      (login, name, role, b"", b"", station, stations, locked, scanmode))
    set_password(con, cur.lastrowid, password, 1)


# ---------- orders ----------
def clean_route(route):
    if not isinstance(route, list) or not route or any(k not in STATIONS for k in route) or len(set(route)) != len(route):
        raise Fail(400, "Ungültige Reihenfolge der Stationen.")
    return route


def clean_fields(body):
    out = {}
    for k in TEXT_FIELDS:
        if k in body:
            if not isinstance(body[k], str) or len(body[k]) > 300:
                raise Fail(400, "Ein Feld ist ungültig oder zu lang.")
            out[k] = body[k].strip()
    if "express" in body:
        out["express"] = bool(body["express"])
    for _, key, _ in OUTSIDE.values():
        if key in body:
            if not isinstance(body[key], str):
                raise Fail(400, "Ungültiger Termin.")
            out[key] = body[key].strip()
    for k in ["termin", "lasertermin"] + [key for _, key, _ in OUTSIDE.values()]:
        if out.get(k) and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", out[k]):
            raise Fail(400, "Ungültiger Termin.")
    for station, (key, choices) in STATION_OPTIONS.items():
        if key in body:
            if body[key] not in choices + [""]:
                raise Fail(400, f"{STATION_NAMES[station]}: {' oder '.join(choices)} wählen.")
            out[key] = body[key]
    for key, label in STATION_TEXTS.values():
        if key in body:
            if not isinstance(body[key], str) or len(body[key].strip()) > 100:
                raise Fail(400, f"{label}: höchstens 100 Zeichen.")
            out[key] = body[key].strip()
    if "lieferart" in body:
        if body["lieferart"] not in DELIVERY + [""]:
            raise Fail(400, "Bitte «Liefern» oder «Abholung» wählen.")
        out["lieferart"] = body["lieferart"]
    if "kunde" in out and not out["kunde"]:
        raise Fail(400, "Der Kunde ist Pflicht.")
    return out


def visible_order(user, data):
    """What a user may see of an order: transport and trips to other companies are for the office and accounting.
    The workshop sees that an order is away, and the dates only where the person may book, to send it on time."""
    if user["role"] != "werkstatt":
        return data
    data.pop("transport", None)
    data.pop("nachkalkulation", None)
    data.pop("materialkosten", None)
    (data.get("material") or {}).pop(EXTRA, None)
    for station, (trip, planned, _) in OUTSIDE.items():
        if allowed_stations(user) is not None and station not in allowed_stations(user):
            data.pop(planned, None)
            if data.get(trip):
                data[trip] = {"versand": "", "erwartet": ""}
    return data


def clean_shipping(body):
    """Dates of the trip to the galvanizer or powder coater: sent on, expected back on (optional)."""
    out = {"versand": str(body.get("versand") or ""), "erwartet": str(body.get("erwartet") or "")}
    for k, v in out.items():
        try:
            if v or k == "versand":
                datetime.datetime.strptime(v, "%Y-%m-%d")
        except ValueError:
            raise Fail(400, "Bitte ein gültiges Versanddatum angeben." if k == "versand" else "Ungültiges Rückgabedatum.")
    if out["versand"] > datetime.date.today().isoformat():
        raise Fail(400, "Das Versanddatum liegt in der Zukunft.")
    if out["erwartet"] and out["erwartet"] < out["versand"]:
        raise Fail(400, "Zurück erwartet: Das Datum liegt vor dem Versand.")
    return out


OFFER_STATUS = ["offen", "angenommen", "abgelehnt"]
# Added later: "pauschal" is an offer with one free text and one price instead of items. Older offers have none of these fields.
OFFER_DEFAULTS = {"art": "positionen", "freitext": "", "gesamtpreis": None, "inkl_mwst": False}


def number(v, low=0.0, high=1e9, message="Menge und Preis müssen Zahlen sein."):
    try:
        v = float(re.sub(r"['’\s]", "", str(v)).replace(",", ".") or 0)
    except ValueError:
        raise Fail(400, message)
    if not (low <= v <= high):
        raise Fail(400, "Eine Zahl ist ausserhalb des erlaubten Bereichs.")
    return round(v, 4)


def optional(v, low=0.0, high=1e9, message="Menge und Preis müssen Zahlen sein."):
    """Left empty is not the same as 0: an item without quantity has a fixed price, without price it is only text."""
    return None if v is None or not str(v).strip() else number(v, low, high, message)


def clean_document(body, texts, dates):
    """What offers and order confirmations have in common: customer, items or one text with a total price, VAT.
    texts: further text fields with their longest length; dates: further dates."""
    def text(k, limit):
        v = body.get(k, "")
        if not isinstance(v, str) or len(v) > limit:
            raise Fail(400, "Ein Feld ist ungültig oder zu lang.")
        return v.strip()
    out = {k: text(k, n) for k, n in (("kunde", 300), ("adresse", 300), ("kontakt", 300), ("betreff", 300), ("einleitung", 3000),
                                       ("schluss", 3000), ("freitext", 10000), ("datum", 10), *texts, *((d, 10) for d in dates))}
    if not out["kunde"]:
        raise Fail(400, "Der Kunde ist Pflicht.")
    for k in ("datum", *dates):
        if out[k] and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", out[k]):
            raise Fail(400, "Ungültiges Datum.")
    items = body.get("positionen", [])
    if not isinstance(items, list) or len(items) > 200:
        raise Fail(400, "Zu viele Positionen.")
    out["positionen"] = []
    for it in items:
        if not isinstance(it, dict):
            raise Fail(400, "Ungültige Position.")
        words, unit = it.get("text", ""), it.get("einheit", "")
        if not isinstance(words, str) or not isinstance(unit, str) or len(words) > 2000 or len(unit) > 20:
            raise Fail(400, "Eine Position ist zu lang.")
        line = {"text": words.strip(), "einheit": unit.strip(), "menge": optional(it.get("menge", 0)), "preis": optional(it.get("preis", 0), -1e9)}
        if line["text"] or line["preis"]:
            out["positionen"].append(line)
    out["rabatt"], out["mwst"] = number(body.get("rabatt", 0), 0, 100), number(body.get("mwst", 8.1), 0, 100)
    out["art"], out["inkl_mwst"] = body.get("art", "positionen"), body.get("inkl_mwst", False)
    if out["art"] not in ("positionen", "pauschal") or not isinstance(out["inkl_mwst"], bool):
        raise Fail(400, "Ungültige Preisangabe.")
    out["gesamtpreis"] = optional(body.get("gesamtpreis"))
    return out


HOURS_WRONG = "Geplante Stunden bitte als Zahl eingeben, z. B. 12.5."


def clean_offer(body):
    out = clean_document(body, [("auftrag", 20)], ["gueltig"])
    if body.get("status", "offen") not in OFFER_STATUS:
        raise Fail(400, "Ungültiger Status.")
    out["status"] = body.get("status", "offen")
    out["stunden"] = optional(body.get("stunden"), 0, 99999, HOURS_WRONG)   # planned working hours, never printed
    return out


def clean_confirmation(body):
    """An order confirmation: like an offer, with the delivery date and the numbers of the order and the offer it belongs to."""
    out = clean_document(body, [("auftrag", 100), ("offerte", 100)], ["liefertermin"])
    out["lieferart"] = body.get("lieferart", "")
    if out["lieferart"] not in ("", *DELIVERY):
        raise Fail(400, "Ungültige Auslieferung.")
    return out


def next_confirmation_number(con):
    """One count for everybody, with letters so that nobody takes it for an offer: 26-AB001, 26-AB002 …"""
    start = datetime.date.today().strftime("%y") + "-AB"
    last = max((int(r["nummer"][len(start):]) for r in con.execute("SELECT nummer FROM confirmations WHERE nummer LIKE ?", (start + "%",))), default=0)
    return f"{start}{last + 1:03d}"


def offer_range(con, user, year):
    """The person's first digit for offer numbers. Without one they get the lowest free digit, if possible one unused this year."""
    if user["offertenkreis"]:
        return user["offertenkreis"]
    taken = {r["offertenkreis"] for r in con.execute("SELECT offertenkreis FROM users")}
    used = {int(r["nummer"][3]) for r in con.execute("SELECT nummer FROM offers WHERE nummer LIKE ?", (year + "-%",))}
    free = sorted(set(range(1, 10)) - taken, key=lambda k: (k in used, k))
    if not free:
        raise Fail(400, "Alle neun Nummernkreise für Offerten sind vergeben. Der Admin kann unter «Benutzer» einen frei machen.")
    con.execute("UPDATE users SET offertenkreis=? WHERE id=?", (free[0], user["id"]))
    log(con, user["login"], "Offertennummern zugeteilt", user["name"], {"offertennummern": f"{free[0]}000"})
    return free[0]


def next_offer_number(con, user):
    """Year and the person's own count: 26-1000, 26-1001 … After 26-1999 comes 26-10000, so the first digit always shows the person."""
    year = datetime.date.today().strftime("%y")
    first = offer_range(con, user, year)
    last = max((int(r["nummer"][3:]) for r in con.execute("SELECT nummer FROM offers WHERE nummer LIKE ?", (f"{year}-{first}%",))), default=first * 1000 - 1)
    following = last + 1
    if last >= first * 1000 and str(following)[0] != str(first):
        following = first * 10 ** len(str(last))
    return f"{year}-{following}"


def offer_total(o):
    """Net, VAT and total in CHF, the total rounded to 5 Rappen."""
    if o["art"] == "pauschal":
        net = (o["gesamtpreis"] or 0) * (1 - o["rabatt"] / 100)
        if o["inkl_mwst"]:
            net /= 1 + o["mwst"] / 100
    else:
        net = sum((1 if p["menge"] is None else p["menge"]) * (p["preis"] or 0) for p in o["positionen"]) * (1 - o["rabatt"] / 100)
    vat = net * o["mwst"] / 100
    return round(net, 2), round(vat, 2), round(round((net + vat) * 20) / 20, 2)


# ---------- recalculation: hours used and costs against the offer ----------
HOUR_UNITS = ["h", "std", "std.", "stunde", "stunden"]
CALC_FIELDS = {"betrag": "Offertbetrag", "material": "Material", "fremd": "Fremdarbeiten"}


def machines():
    """What an hour can be spent on: every station of our own, and its machines where the order names one, as (key, station, name)."""
    return [(k + (f":{art}" if art else ""), k, art) for k in STATIONS if k not in OUTSIDE for art in ["", *(STATION_OPTIONS[k][1] if k in STATION_OPTIONS else [])]]


def hour_rates(con):
    """The rates as they are now. Before, a station had one rate for person and machine together; the machine gets what is above the general rate."""
    rates = get_setting(con, "ansaetze")
    if "stationen" in rates:
        rates = {"allgemein": rates["allgemein"], "arbeiter": {}, "maschinen": {k: max(0, round(v - (rates["allgemein"] or 0), 4)) for k, v in rates["stationen"].items()}}
    return rates


def rate_people(con):
    """Everybody who books times, and everybody who has done so: [{"name", "rolle", "aktiv"}]."""
    people = {r["name"]: {"name": r["name"], "rolle": r["role"], "aktiv": bool(r["active"])} for r in con.execute("SELECT name,role,active FROM users")}
    booked = {r["name"] for r in con.execute("SELECT DISTINCT name FROM times")}
    for name in booked - people.keys():
        people[name] = {"name": name, "rolle": "", "aktiv": False}
    shown = [p for p in people.values() if p["name"] in booked or (p["aktiv"] and p["rolle"] != "buchhaltung")]
    return sorted(shown, key=lambda p: (not p["aktiv"], p["rolle"] != "werkstatt", p["name"].casefold()))


def clean_rates(con, body):
    """Cost of one hour in CHF: in general, for single people and for machines. Empty fields are left out."""
    def part(key, known, message):
        values = body.get(key, {})
        if not isinstance(values, dict) or values.keys() - known:
            raise Fail(400, message)
        return {k: v for k, v in ((k, optional(x, 0, 10000, wrong)) for k, x in values.items()) if v is not None}
    wrong = "Stundenansätze bitte als Zahl eingeben, z. B. 95."
    return {"allgemein": optional(body.get("allgemein"), 0, 10000, wrong),
            "arbeiter": part("arbeiter", {p["name"] for p in rate_people(con)}, "Unbekannte Person. Bitte die Seite neu öffnen."),
            "maschinen": part("maschinen", {key for key, _, _ in machines()}, "Unbekannte Maschine.")}


def rates_to_keep(con, oid):
    """The rates a closed recalculation keeps: of the people only those who worked on the order."""
    rates, names = hour_rates(con), {r["name"] for r in con.execute("SELECT DISTINCT name FROM times WHERE order_id=? AND void=0", (oid,))}
    return rates | {"arbeiter": {k: v for k, v in rates["arbeiter"].items() if k in names}}


def work_costs(data, times, rates):
    """Hours and cost per station and person. times: {station: rows}. An hour costs the rate of the person plus that of the machine;
    without any rate for the person the cost is None. The minutes of the people always add up to those of the station."""
    out = []
    for k in sorted(times, key=STATIONS.index):
        art = data.get(STATION_OPTIONS[k][0], "") if k in STATION_OPTIONS else ""
        if "stationen" in rates:   # closed with the rates of an earlier version: person and machine in one
            machine, person = 0, lambda name: rates["stationen"].get(k, rates["allgemein"])
        else:
            machine = rates["maschinen"].get(f"{k}:{art}", rates["maschinen"].get(k))
            person = lambda name: rates["arbeiter"].get(name, rates["allgemein"])
        unclear = machine is None and not art and any(key.startswith(k + ":") for key in rates.get("maschinen", {}))
        machine = machine or 0
        people, seconds, done = [], 0, 0
        for name in dict.fromkeys(r["name"] for r in times[k]):
            seconds += sum(worked(r) for r in times[k] if r["name"] == name)
            minutes, done = whole_minutes(seconds) - done, whole_minutes(seconds)
            rate = person(name)
            people.append({"name": name, "minuten": minutes, "ansatz": rate, "kosten": round(minutes / 60 * (rate + machine), 2) if rate is not None else None if minutes else 0,
                           "eintraege": [{"entry": r["id"], "start": r["start"], "stop": r["stop"], "seconds": worked(r), "auto": r["auto"], "edited": bool(r["edited"]), "pruefen": unusual(r)}
                                         for r in times[k] if r["name"] == name]})
        out.append({"key": k, "name": STATION_NAMES[k], "art": art, "minuten": done, "maschine": machine, "maschine_unklar": unclear, "personen": people,
                    "kosten": None if any(p["kosten"] is None for p in people) else round(sum(p["kosten"] for p in people), 2), "pruefen": any(unusual(r) for r in times[k])})
    return out


def price_list(con):
    return [{"id": r["id"], **json.loads(r["data"])} for r in con.execute("SELECT * FROM materials ORDER BY id")]


class CostList(list):
    """The price list for the material costs. "expand" writes out the abbreviations, which "voll" of every entry already has."""
    def __init__(self, con):
        self.expand = materialkosten.expander(get_setting(con, "abkuerzungen"))
        super().__init__(m | {"voll": self.expand(m["bezeichnung"])} for m in price_list(con))


def price_pieces(entry, items):
    """Reads the material text of a station and adds the price of each piece where exactly one entry of the price list fits best."""
    pieces = materialkosten.read_pieces(entry, items.expand)
    for p in pieces:
        found = materialkosten.prices(p, items)
        if len(found) == 1:
            p["preis"] = found[0]
    return pieces


def read_as(kind, text, items):
    """One piece of material whose kind was chosen by hand."""
    return price_pieces({"arten": [kind], "text": text}, items)[0] | {"art_hand": kind}


def material_costs(data, items):
    """Material of an order as {station: pieces}. A price found once stays with the order, later changes of the price list leave it alone.
    The office can take the new price by hand. Pieces without a price are looked up again until the recalculation is closed."""
    stored, closed, out = data.get("materialkosten") or {}, bool((data.get("nachkalkulation") or {}).get("abgeschlossen")), {}
    for station, entry in (data.get("material") or {}).items():
        pieces = stored.get(station)
        if not closed:
            fresh = price_pieces(entry, items)
            def again(old, new):   # still without a price; the kind chosen by hand stays
                return new if not old.get("art_hand") else read_as(old["art_hand"], new["text"], items)
            # Orders of an earlier version have nothing stored yet.
            pieces = [old if old.get("preis") else again(old, new) for old, new in zip(pieces, fresh)] if pieces and [p["text"] for p in pieces] == [p["text"] for p in fresh] else fresh
        if pieces:
            out[station] = pieces
    return out


def by_hand(piece):
    """The amount was typed instead of taken from the price list."""
    return bool((piece.get("preis") or {}).get("hand"))


def shown_costs(data, items):
    """The same for the page: one list of pieces with a readable description and the entries to choose from."""
    closed = bool((data.get("nachkalkulation") or {}).get("abgeschlossen"))
    return [{"station": station, "nr": i, "text": p["text"], "art": p.get("art_hand") or p.get("art", ""),
             "fehler": "" if by_hand(p) else p.get("fehler", ""), "beschrieb": "" if "fehler" in p else materialkosten.describe(p),
             "ohne_stueck": "fehler" not in p and p["stueck"] is None and not by_hand(p), "preis": p.get("preis"), "auswahl": [] if closed else materialkosten.prices(p, items)}
            for station, pieces in material_costs(data, items).items() for i, p in enumerate(pieces)]


def choose_prices(data, choices, items):
    """Keeps the prices with the order. choices: [{"station", "nr", "id"}], picked where several entries of the price list fit."""
    costs = material_costs(data, items)
    if not isinstance(choices, list) or len(choices) > 200:
        raise Fail(400, "Ungültige Auswahl beim Material.")
    for c in choices:
        try:
            piece = costs[c["station"]][int(c["nr"])]
            piece["preis"] = next(x for x in [*materialkosten.prices(piece, items), piece.get("preis")] if x and x["id"] == c["id"])
        except (KeyError, IndexError, TypeError, ValueError, StopIteration):
            raise Fail(400, "Das Material oder der Preis hat sich inzwischen geändert. Bitte die Seite neu öffnen.")
    return costs


def need_open_calculation(data):
    if not finished(data):
        raise Fail(400, "Die Nachkalkulation gibt es erst, wenn der Auftrag fertig ist und einen Lagerort hat.")
    if (data.get("nachkalkulation") or {}).get("abgeschlossen"):
        raise Fail(400, "Diese Nachkalkulation ist abgeschlossen. Bitte zuerst wieder öffnen.")


def change_piece(con, login, oid, data, body):
    """Adds, corrects or removes one piece of material in the recalculation. "nr" missing: a new one; "text" empty: remove it.
    "betrag" is the amount for the whole line, empty means from the price list. "alt" is the text the page showed."""
    need_open_calculation(data)
    items, nr, text, kind = CostList(con), body.get("nr"), body.get("text"), body.get("art") or ""
    costs, station = material_costs(data, items), EXTRA if nr is None else body.get("station")
    material = data.setdefault("material", {})
    if nr is None:
        pieces, old = costs.setdefault(EXTRA, []), None
    else:
        pieces = costs.get(station) if isinstance(station, str) else None
        if not pieces or isinstance(nr, bool) or not isinstance(nr, int) or not 0 <= nr < len(pieces) or pieces[nr]["text"] != body.get("alt"):
            raise Fail(400, "Das Material hat sich inzwischen geändert. Bitte die Seite neu öffnen.")
        old = pieces[nr]
    if not isinstance(text, str) or len(text.strip()) > 200 or len(pieces) >= 100 and nr is None:
        raise Fail(400, "Material: höchstens 200 Zeichen.")
    if kind and kind not in MATERIAL_TYPES:
        raise Fail(400, "Unbekannte Materialart.")
    amount, text, new = optional(body.get("betrag"), 0, 1e7, "Betrag: Bitte eine Zahl eingeben."), text.strip(), None
    entry = material.get(station)
    kinds = entry.get("arten") or [] if isinstance(entry, dict) else []
    if text:
        read = [read_as(kind, text, items)] if kind and len(price_pieces({"text": text}, items)) == 1 else price_pieces({"arten": kinds, "text": text}, items)
        if len(read) != 1:
            raise Fail(400, "Bitte jedes Material einzeln eintragen, ohne «;» und «+».")
        new = read[0]
        if amount is not None:
            new["preis"] = {"id": None, "hand": True, "kosten": round(amount, 2)}
        elif old and old["text"] == new["text"] and old.get("art") == new.get("art") and old.get("preis") and not by_hand(old):
            new["preis"] = old["preis"]   # found earlier, stays with the order
    elif nr is None:
        raise Fail(400, "Bitte das Material eingeben.")
    pieces[len(pieces) if nr is None else nr:len(pieces) if nr is None else nr + 1] = [new] if new else []
    if pieces:
        material[station] = {"arten": kinds, "text": "\n".join(p["text"] for p in pieces)}
    else:
        material.pop(station, None)
        costs.pop(station)
    data["materialkosten"] = costs
    save_order(con, oid, data)
    log(con, login, "Material " + ("nachgetragen" if nr is None else "korrigiert" if new else "entfernt"), data["nr"], {"vorher": old, "nachher": new})


def save_calculation(con, user, oid, data, body):
    """What is typed by hand for one order. An empty amount or empty hours mean: as in the offer.
    Closing keeps the hourly rates of that day, so later changes of the rates leave the result alone."""
    if not finished(data):
        raise Fail(400, "Die Nachkalkulation gibt es erst, wenn der Auftrag fertig ist und einen Lagerort hat.")
    before = data.get("nachkalkulation")
    entry = {k: optional(body.get(k), 0, 1e9, f"{name}: Bitte eine Zahl eingeben.") for k, name in CALC_FIELDS.items()}
    entry["stunden"] = optional(body.get("stunden"), 0, 99999, HOURS_WRONG)
    entry["bemerkung"] = body.get("bemerkung", "")
    if not isinstance(entry["bemerkung"], str) or len(entry["bemerkung"]) > 1000:
        raise Fail(400, "Bemerkung: höchstens 1000 Zeichen.")
    entry["bemerkung"] = entry["bemerkung"].strip()
    closed = (before or {}).get("abgeschlossen")
    if not closed:
        costs = choose_prices(data, body.get("materialwahl", []), CostList(con))
        if costs:
            data["materialkosten"] = costs
        else:
            data.pop("materialkosten", None)
    if body.get("abgeschlossen"):
        entry["abgeschlossen"] = closed or {"zeit": time.time(), "wer": user["name"], "ansaetze": rates_to_keep(con, oid)}
    data["nachkalkulation"] = entry
    save_order(con, oid, data)
    now = entry.get("abgeschlossen")
    log(con, user["login"], "Nachkalkulation " + ("abgeschlossen" if now and not closed else "wieder geöffnet" if closed and not now else "gespeichert"),
        data["nr"], {"vorher": before, "nachher": entry, "materialkosten": data.get("materialkosten") or {}})


def calculations(con):
    """All finished orders with the hours used per station and person, what they cost and the offer they belong to. Never for the workshop."""
    orders = {r["id"]: json.loads(r["data"]) for r in con.execute("SELECT id,data FROM orders WHERE deleted=0")}
    offers = {r["nummer"]: OFFER_DEFAULTS | json.loads(r["data"]) for r in con.execute("SELECT nummer,data FROM offers ORDER BY nr")}
    ordered = {o["auftrag"]: nr for nr, o in offers.items() if o.get("auftrag")}   # order number -> offer it was made from
    offer_of = {oid: o["offerte"] if o.get("offerte") in offers else ordered.get(o["nr"]) for oid, o in orders.items()}
    confirmed = {}
    for r in con.execute("SELECT nummer,data FROM confirmations ORDER BY id"):
        c = json.loads(r["data"])
        if c.get("auftrag") and offer_total(c)[0]:
            confirmed[c["auftrag"]] = {"nr": r["nummer"], "netto": offer_total(c)[0]}   # the latest one counts
    times, items, current = {}, CostList(con), hour_rates(con)
    for r in con.execute("SELECT * FROM times WHERE void=0"):
        times.setdefault(r["order_id"], {}).setdefault(r["station"], []).append(r)
    out = []
    for oid, o in orders.items():
        if not finished(o):
            continue
        offer, own, values = None, times.get(oid, {}), o.get("nachkalkulation") or {}
        work = work_costs(o, own, (values.get("abgeschlossen") or {}).get("ansaetze") or current)
        total = None if any(s["kosten"] is None for s in work) or not any(s["minuten"] for s in work) else round(sum(s["kosten"] for s in work), 2)
        if offer_of[oid]:
            nr = offer_of[oid]
            x = offers[nr]
            planned = x.get("stunden")
            if planned is None and x["art"] == "positionen":
                planned = sum(p["menge"] or 0 for p in x["positionen"] if p["einheit"].lower() in HOUR_UNITS) or None
            offer = {"nr": nr, "netto": offer_total(x)[0] or None, "stunden": planned,
                     "auftraege": sorted(orders[k]["nr"] for k, n in offer_of.items() if n == nr and k != oid)}
        out.append({"id": oid, **{k: o.get(k, "") for k in ("nr", "kunde", "beschrieb", "menge", "termin", "offerte")},
                    "route": o["route"], "vorlage": offer, "ab": confirmed.get(o["nr"]), "werte": values, "arbeit": total,
                    "stationen": work,
                    "ohne_zeit": [STATION_NAMES[k] for k in o["route"] if k not in OUTSIDE and k not in own],
                    "extern": [STATION_NAMES[k] for k in o["route"] if k in OUTSIDE],
                    "materialkosten": shown_costs(o, items),
                    "material": " / ".join(filter(None, map(material_text, (o.get("material") or {}).values())))})
    return out


def contact_text(c):
    return " · ".join(c[k] for k in CONTACT_FIELDS if c.get(k))


def clean_contacts(items):
    if not isinstance(items, list) or len(items) > 30:
        raise Fail(400, "Ungültige Kontakte.")
    out = []
    for c in items:
        if not isinstance(c, dict) or any(not isinstance(c.get(k, ""), str) or len(c.get(k, "")) > 100 for k in CONTACT_FIELDS):
            raise Fail(400, "Ein Kontaktfeld ist ungültig oder zu lang.")
        c = {k: c.get(k, "").strip() for k in CONTACT_FIELDS if c.get(k, "").strip()}
        if c:
            out.append(c)
    return out


def customer_dict(row):
    return {"id": row["id"], "name": row["name"], "adresse": row["adresse"], "kontakte": json.loads(row["kontakte"] or "[]")}


def save_customer(con, login, name, adresse=None, kontakt=None, kontakte=None):
    """Creates the customer or updates it. kontakt: the contact typed in an order, remembered if new.
    kontakte: the whole list, from the customer window. Changes go into the log."""
    name = name.strip()
    if not name:
        return
    row = con.execute("SELECT * FROM customers WHERE name=?", (name,)).fetchone()
    kontakt = (kontakt or "").strip()
    if not row:
        people = kontakte if kontakte is not None else ([{"name": kontakt}] if kontakt else [])
        con.execute("INSERT INTO customers(name,adresse,kontakte) VALUES(?,?,?)", (name, (adresse or "").strip(), json.dumps(people, ensure_ascii=False)))
        log(con, login, "Kunde erfasst", name, {"adresse": adresse or "", "kontakte": [contact_text(c) for c in people]})
        return
    old = customer_dict(row)
    people = old["kontakte"]
    if kontakte is not None:
        people = kontakte
    elif kontakt and kontakt not in [contact_text(c) for c in people]:
        people = people + [{"name": kontakt}]
    new = {}
    if isinstance(adresse, str) and adresse.strip() != row["adresse"]:
        new["adresse"] = adresse.strip()
    if people != old["kontakte"]:
        new["kontakte"] = json.dumps(people, ensure_ascii=False)
    if new:
        con.execute("UPDATE customers SET " + ", ".join(f"{k}=?" for k in new) + " WHERE id=?", (*new.values(), row["id"]))
        log(con, login, "Kunde geändert", row["name"], {"adresse": [row["adresse"], new.get("adresse", row["adresse"])],
                                                        "kontakte": [[contact_text(c) for c in old["kontakte"]], [contact_text(c) for c in people]]})

def clean_material(body):
    """One entry of the price list. "preis" is None when no price is known, "stand" is the day the price is from."""
    out = {}
    for k, limit in (("bezeichnung", 200), ("gruppe", 30), ("artikelnr", 60), ("lieferant", 100), ("einheit", 20), ("stand", 10), ("bemerkung", 500)):
        v = body.get(k, "")
        if not isinstance(v, str) or len(v) > limit:
            raise Fail(400, "Ein Feld ist ungültig oder zu lang.")
        out[k] = v.strip()
    if not out["bezeichnung"]:
        raise Fail(400, "Bitte eine Bezeichnung angeben.")
    if out["gruppe"] not in MATERIAL_GROUPS:
        raise Fail(400, "Bitte eine Materialgruppe wählen.")
    if out["einheit"] not in MATERIAL_UNITS:
        raise Fail(400, "Bitte eine Einheit wählen.")
    price = re.sub(r"['’\s]", "", str(body.get("preis") if body.get("preis") is not None else "")).replace(",", ".")
    if price and not re.fullmatch(r"\d{1,7}(\.\d{1,4})?", price):
        raise Fail(400, "Der Preis muss eine Zahl sein, zum Beispiel 2.45.")
    out["preis"] = float(price) if price else None
    if out["preis"] is None:
        out["stand"] = ""
    else:
        out["stand"] = out["stand"] or datetime.date.today().isoformat()
        try:
            if datetime.date.fromisoformat(out["stand"]).isoformat() != out["stand"]:
                raise ValueError
        except ValueError:
            raise Fail(400, "Ungültiges Datum beim Preis.")
    return out


def save_material(con, login, data, mid=None):
    """Adds an entry to the price list or changes it. The same material may be listed once per supplier, or once per article number."""
    expand = materialkosten.expander(get_setting(con, "abkuerzungen"))
    same = lambda m: (materialimport.name_key(m["bezeichnung"], expand), m["lieferant"].casefold())
    number = lambda m: m["artikelnr"].casefold()
    items = {m.pop("id"): m for m in price_list(con)}
    old = items.pop(mid, None)
    # A new price must be possible even if a later abbreviation made two entries the same.
    renamed = not old or (same(old), number(old)) != (same(data), number(data))
    for other in items.values():
        if renamed and same(other) == same(data) and (not number(other) or not number(data) or number(other) == number(data)):
            raise Fail(400, "Dieses Material gibt es bei diesem Lieferanten schon.")
    if mid is None:
        mid = con.execute("INSERT INTO materials(data) VALUES(?)", (json.dumps(data, ensure_ascii=False),)).lastrowid
        log(con, login, "Material erfasst", data["bezeichnung"], data)
        return mid
    if old is None:
        raise Fail(404, "Material nicht gefunden.")
    diff = {k: {"vorher": old.get(k), "nachher": v} for k, v in data.items() if old.get(k) != v}
    if diff:
        con.execute("UPDATE materials SET data=? WHERE id=?", (json.dumps(old | data, ensure_ascii=False), mid))
        log(con, login, "Material geändert", data["bezeichnung"], diff)
    return mid


def clean_abbreviations(items):
    """[{"kurz", "lang"}]: short words that mean the same as the long one."""
    if not isinstance(items, list) or len(items) > 200:
        raise Fail(400, "Zu viele Abkürzungen.")
    out = []
    for it in items:
        short, long = (re.sub(r"\s+", " ", str(it.get(k, ""))).strip() for k in ("kurz", "lang")) if isinstance(it, dict) else ("", "")
        if not re.fullmatch(r"[^\W_][\w .\-/]{1,19}", short) or not re.search(r"[^\W\d_]", short):
            raise Fail(400, f"Abkürzung «{short[:30]}»: 2 bis 20 Zeichen, mit mindestens einem Buchstaben.")
        if not 2 <= len(long) <= 60:
            raise Fail(400, f"Bitte angeben, was «{short}» bedeutet (höchstens 60 Zeichen).")
        if short.lower() in {*materialimport.UNIT_NAMES, "mm", "cm"}:
            raise Fail(400, f"«{short}» ist eine Einheit und kann keine Abkürzung sein.")
        if materialkosten.expander([{"kurz": short, "lang": ""}])(long) != long:
            raise Fail(400, f"Die Bedeutung von «{short}» darf die Abkürzung nicht selber enthalten.")
        if short.lower() in (o["kurz"].lower() for o in out):
            raise Fail(400, f"«{short}» kommt mehrmals vor.")
        out.append({"kurz": short, "lang": long})
    return sorted(out, key=lambda o: o["kurz"].casefold())


def import_materials(con, login, body, sheets):
    """Price list from a file: shows first what would change, "uebernehmen" does it. sheets: see materialimport.read_file."""
    def whole(value, low, high):
        if type(value) is not int or not low <= value <= high:
            raise Fail(400, "Ungültige Auswahl.")
        return value
    index = materialimport.choose_sheet(sheets) if body.get("blatt") is None else whole(body["blatt"], 0, len(sheets) - 1)
    rows = sheets[index][1]
    heading, columns = materialimport.find_heading(rows)
    if body.get("kopf") is not None:
        heading = whole(body["kopf"], 0, 1_048_576)
        columns = materialimport.find_columns(rows.get(heading, {}))
    if body.get("spalten") is not None:
        if not isinstance(body["spalten"], dict) or body["spalten"].keys() - set(materialimport.FIELDS):
            raise Fail(400, "Ungültige Auswahl.")
        columns = {k: whole(v, 0, materialimport.MAX_COLUMNS) for k, v in body["spalten"].items() if v is not None}
    # The defaults for what the file does not say are checked like a material typed by hand.
    given = clean_material({"bezeichnung": "x", "preis": 1, "gruppe": body.get("gruppe") or "Anderes", "einheit": body.get("einheit") or "kg",
                            "lieferant": body.get("lieferant", ""), "stand": body.get("stand", "")})
    data_rows = [rows[r] for r in sorted(rows) if r > heading]
    out = {"blaetter": [name for name, _ in sheets], "blatt": index, "kopf": heading, "spalten": columns,
           "titel": [{"spalte": c, "titel": materialimport.text(rows.get(heading, {}).get(c, "")),
                      "beispiel": next((materialimport.text(r[c]) for r in data_rows if c in r), "")[:40]}
                     for c in sorted({c for r in rows.values() for c in r})]}
    missing = [name for k, name in (("bezeichnung", "Bezeichnung"), ("preis", "Preis")) if k not in columns]
    if missing:
        out["fehlt"] = "Bitte die Spalte wählen: " + " und ".join(missing) + "."
    elif "lieferant" not in columns and not given["lieferant"]:
        out["fehlt"] = "Bitte den Lieferanten angeben, von dem die Preise sind."
    if "fehlt" in out:
        if body.get("uebernehmen"):
            raise Fail(400, out["fehlt"])
        return out
    result = materialimport.compare(rows, price_list(con), heading, columns, MATERIAL_GROUPS, given["lieferant"], given["einheit"], given["gruppe"], given["stand"],
                                    materialkosten.expander(get_setting(con, "abkuerzungen")))
    # Marks what was shown, so that only this is taken over even if somebody changes the list in between.
    result["pruefzahl"] = hashlib.sha256(json.dumps(result, sort_keys=True).encode()).hexdigest()
    if not body.get("uebernehmen"):
        return out | result
    if body["uebernehmen"] != result["pruefzahl"]:
        raise Fail(409, "Das Materialverzeichnis hat sich inzwischen geändert. Bitte die Vorschau nochmals prüfen.")
    for entry in result["neu"]:
        con.execute("INSERT INTO materials(data) VALUES(?)", (json.dumps(entry["daten"], ensure_ascii=False),))
    for entry in result["geaendert"]:
        con.execute("UPDATE materials SET data=? WHERE id=?", (json.dumps(entry["vorher"] | entry["nachher"], ensure_ascii=False), entry["id"]))
    if result["neu"] or result["geaendert"]:
        # One entry for the whole file, with every old and new price.
        log(con, login, "Material aus Datei übernommen", str(body.get("name", ""))[:200], {
            "neu": [e["daten"] for e in result["neu"]],
            "geaendert": [{"bezeichnung": e["vorher"]["bezeichnung"], "lieferant": e["vorher"]["lieferant"],
                           **{k: {"vorher": e["vorher"].get(k), "nachher": v} for k, v in e["nachher"].items()}} for e in result["geaendert"]]})
    return {"ok": True, "neu": len(result["neu"]), "geaendert": len(result["geaendert"])}


def material_workbook(con):
    """The price list as Excel. Also the form to fill in: the app reads the same file back."""
    items = sorted(price_list(con), key=lambda m: (MATERIAL_GROUPS.index(m["gruppe"]), m["bezeichnung"].casefold(), m["lieferant"].casefold()))
    fields = [("Bezeichnung", "bezeichnung", 38), ("Artikelnummer", "artikelnr", 18), ("Lieferant", "lieferant", 20), ("Gruppe", "gruppe", 20),
              ("Preis CHF", "preis", 12), ("Einheit", "einheit", 10), ("Bemerkung", "bemerkung", 34)]
    rows = [[(name, 2) for name, _, _ in fields]] + [[(m[k], 3) for _, k, _ in fields] for m in items]
    help_rows = [[("So wird die Liste ausgefüllt", 1)], ["Pro Zeile ein Material. Nötig sind Bezeichnung, Lieferant und Preis exkl. MWST, z. B. «Blech S235 3 mm», «stürmsfs», 1.45."],
                 ["Ist beim Lieferanten eine Artikelnummer bekannt, bitte eintragen: Daran erkennt die App das Material wieder."],
                 ["Was hier fehlt oder gelöscht wird, bleibt in der App bestehen."], [], [("Mögliche Einheiten", 2)], *[[u] for u in MATERIAL_UNITS],
                 [], [("Mögliche Gruppen", 2)], *[[g] for g in MATERIAL_GROUPS]]
    return xlsx([("Material", [w for _, _, w in fields], rows), ("Hinweise", [100], help_rows)])


def add_note(data, user, text):
    """Notes are only added, never changed, so the history of an order stays readable."""
    if not isinstance(text, str) or not text.strip() or len(text.strip()) > 1000:
        raise Fail(400, "Bitte eine Notiz mit höchstens 1000 Zeichen eingeben.")
    note = {"zeit": time.time(), "wer": user["name"], "text": text.strip()}
    data.setdefault("notizen", []).append(note)
    return note


def material_text(value):
    """Material of one station as text, e.g. "Stahl, CNS · Blech 3 mm". Older entries are plain text."""
    if not value or isinstance(value, str):
        return value or ""
    return " · ".join(x for x in (", ".join(value.get("arten", [])), value.get("text", "")) if x)


def get_order(con, oid):
    row = con.execute("SELECT data FROM orders WHERE id=? AND deleted=0", (oid,)).fetchone()
    if not row:
        raise Fail(404, "Auftrag nicht gefunden.")
    return json.loads(row["data"])


def next_number(con):
    """Highest number ever used plus one. Deleted orders count too, so numbers are never reused."""
    used = [json.loads(r["data"]).get("nr", "") for r in con.execute("SELECT data FROM orders")]
    return str(max((int(n) for n in used if re.fullmatch(r"[0-9]{1,12}", n)), default=0) + 1)


def all_done(data):
    return all(data["st"].get(k, {}).get("ende") for k in data["route"])


def clean_storage(items):
    def size(value, required):
        if value in (None, "") and not required:
            return None
        try:
            number = float(str(value).replace(",", "."))
        except ValueError:
            number = 0
        if not 0 < number <= 100:
            raise Fail(400, "Bitte die Grösse in Metern angeben.")
        return round(number, 2)

    if not isinstance(items, list) or not 1 <= len(items) <= 20:
        raise Fail(400, "Bitte Lagerort und Verpackung angeben.")
    out = []
    for item in items:
        if not isinstance(item, dict) or item.get("ort") not in STORE_PLACES or item.get("verpackung") not in PACKAGING:
            raise Fail(400, "Bitte Lagerort und Verpackung wählen.")
        count = str(item.get("anzahl", ""))
        if not re.fullmatch(r"[0-9]{1,5}", count) or int(count) < 1:
            raise Fail(400, "Bitte die Anzahl angeben.")
        row = {"ort": item["ort"], "verpackung": item["verpackung"], "anzahl": int(count)}
        if row["verpackung"] in NEEDS_SIZE:
            row |= {"laenge": size(item.get("laenge"), True), "breite": size(item.get("breite"), True), "hoehe": size(item.get("hoehe"), False)}
        out.append(row)
    return out


def storage_text(row):
    text = f"{row['anzahl']} x {row['verpackung']}, {row['ort']}"
    if row.get("laenge"):
        text += ", " + " x ".join(f"{row[k]:g}" for k in ("laenge", "breite", "hoehe") if row.get(k)) + " m"
    return text


# ---------- Excel ----------
def xlsx(sheets):
    """Small .xlsx writer. sheets: [(name, column widths, rows)], a cell is a value or (value, style[, formula])."""
    def column(i):
        return chr(65 + i)

    def cell(ref, value):
        style, formula = 0, None
        if isinstance(value, tuple):
            value, style, *rest = value
            formula = rest[0] if rest else None
        if formula:
            return f'<c r="{ref}" s="{style}"><f>{escape(formula)}</f><v>{value}</v></c>'
        if isinstance(value, (int, float)):
            return f'<c r="{ref}" s="{style}"><v>{value}</v></c>'
        # Text is stored as text, so Excel never runs it as a formula.
        text = re.sub(r"[^\t\n\r\x20-\ud7ff\ue000-\ufffd\U00010000-\U0010ffff]", "", str(value or ""))
        return f'<c r="{ref}" s="{style}" t="inlineStr"><is><t xml:space="preserve">{escape(text)}</t></is></c>'

    main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    kind = "application/vnd.openxmlformats-officedocument.spreadsheetml"
    border = '<border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/><diagonal/></border>'
    # styles: 0 plain, 1 title, 2 table head, 3 cell, 4 duration, 5 total label, 6 total duration, 7 total number
    xf = lambda num, font, fill, line: f'<xf numFmtId="{num}" fontId="{font}" fillId="{fill}" borderId="{line}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="top" wrapText="{line}"/></xf>'
    styles = (f'<styleSheet xmlns="{main}"><numFmts count="1"><numFmt numFmtId="164" formatCode="[h]:mm"/></numFmts>'
              '<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
              '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
              '<fill><patternFill patternType="solid"><fgColor rgb="FFD9E5F0"/><bgColor indexed="64"/></patternFill></fill></fills>'
              f'<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>{border}</borders>'
              '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="8">'
              + xf(0, 0, 0, 0) + xf(0, 1, 0, 0) + xf(0, 2, 2, 1) + xf(0, 0, 0, 1) + xf(164, 0, 0, 1) + xf(0, 2, 2, 1) + xf(164, 2, 2, 1) + xf(1, 2, 2, 1)
              + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>')
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as z:
        overrides = "".join(f'<Override PartName="/xl/worksheets/sheet{i}.xml" ContentType="{kind}.worksheet+xml"/>' for i in range(1, len(sheets) + 1))
        z.writestr("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                   '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
                   f'<Override PartName="/xl/workbook.xml" ContentType="{kind}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="{kind}.styles+xml"/>{overrides}</Types>')
        z.writestr("_rels/.rels", f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>')
        z.writestr("xl/workbook.xml", f'<workbook xmlns="{main}" xmlns:r="{rel}"><sheets>'
                   + "".join(f'<sheet name="{escape(n)}" sheetId="{i}" r:id="rId{i}"/>' for i, (n, _, _) in enumerate(sheets, 1)) + "</sheets></workbook>")
        z.writestr("xl/_rels/workbook.xml.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   + "".join(f'<Relationship Id="rId{i}" Type="{rel}/worksheet" Target="worksheets/sheet{i}.xml"/>' for i in range(1, len(sheets) + 1))
                   + f'<Relationship Id="rId{len(sheets) + 1}" Type="{rel}/styles" Target="styles.xml"/></Relationships>')
        z.writestr("xl/styles.xml", styles)
        for i, (_, widths, rows) in enumerate(sheets, 1):
            cols = "".join(f'<col min="{c}" max="{c}" width="{w}" customWidth="1"/>' for c, w in enumerate(widths, 1))
            body = "".join(f'<row r="{r}">' + "".join(cell(f"{column(c)}{r}", v) for c, v in enumerate(row)) + "</row>" for r, row in enumerate(rows, 1))
            z.writestr(f"xl/worksheets/sheet{i}.xml", f'<worksheet xmlns="{main}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><cols>{cols}</cols><sheetData>{body}</sheetData>'
                       '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="portrait" fitToHeight="0"/></worksheet>')
    return buffer.getvalue()


def order_workbook(con, oid, data):
    entries = list(con.execute("SELECT * FROM times WHERE order_id=? ORDER BY start", (oid,)))
    date = "".join(reversed(re.split("(-)", data.get("termin", "")))).replace("-", ".")
    rows = [[(f"Zeiterfassung Auftrag {data['nr']}", 1)], []]
    for label, value in [("Kunde", data["kunde"]), ("Offertennummer", data.get("offerte")), ("Beschrieb", data.get("beschrieb")),
                         ("Stückzahl", data.get("menge")), ("Lasertermin", ".".join(reversed(data.get("lasertermin", "").split("-")))),
                         ("Liefertermin", date), ("Auslieferung", data.get("lieferart"))] + [(STATION_NAMES[k], data.get(key, "")) for k, (key, _) in STATION_OPTIONS.items() if k in data["route"]]:
        rows.append([(label, 5), (value or "", 3)])
    for k, value in (data.get("material") or {}).items():
        rows.append([("Material nachgetragen" if k == EXTRA else f"Material {STATION_NAMES.get(k, k)}", 5), (material_text(value), 3)])
    for key, label in STATION_TEXTS.values():
        if data.get(key):
            rows.append([(label, 5), (data[key], 3)])
    for k, (trip, planned, who) in OUTSIDE.items():
        for label, value in ((f"Termin {STATION_NAMES[k]}", data.get(planned)), (f"Versand {who}", (data.get(trip) or {}).get("versand"))):
            if k in data["route"] and value:
                rows.append([(label, 5), (".".join(reversed(value.split("-"))), 3)])
    rows += [[], [(h, 2) for h in ("Station", "Mitarbeiter", "Minuten", "Zeit (h:mm)", "Status")]]
    first = len(rows) + 1
    stations = data["route"] + [k for k in STATIONS if k not in data["route"] and any(e["station"] == k and not e["void"] for e in entries)]
    total = 0
    for k in stations:
        mine = [e for e in entries if e["station"] == k and not e["void"]]
        value = whole_minutes(sum(worked(e) for e in mine))
        total += value
        step = data["st"].get(k, {})
        status = "Fertig" if step.get("ende") else f"Beim {OUTSIDE[k][2]}" if is_away(data, k) else "Pausiert" if step.get("pause") else "Läuft" if step.get("start") else "Offen"
        n = len(rows) + 1
        rows.append([(STATION_NAMES[k], 3), (", ".join(dict.fromkeys(e["name"] for e in mine)), 3), (value, 3),
                     (value / 1440, 4, f"C{n}/1440"), (status, 3)])
    last = len(rows)
    rows.append([("Total", 5), ("", 5), (total, 7, f"SUM(C{first}:C{last})"), (total / 1440, 6, f"SUM(D{first}:D{last})"), ("", 5)])
    if data.get("lager"):
        rows += [[], [("Lagerung", 5)]] + [[(storage_text(r), 0)] for r in data["lager"]]
    if data.get("ausgeliefert"):
        rows += [[], [("Ausgeliefert", 5), (f"{stamp(data['ausgeliefert']['zeit'])} {data['ausgeliefert']['wer']}", 3)]]
    if data.get("notizen"):
        rows += [[], [("Notizen", 5)]] + [[(f"{stamp(n['zeit'])} {n['wer']}: {n['text']}", 0)] for n in data["notizen"]]
    detail = [[(h, 2) for h in ("Station", "Mitarbeiter", "Start", "Ende", "Minuten", "Hinweis")]]
    for e in entries:
        detail.append([(STATION_NAMES.get(e["station"], e["station"]), 3), (e["name"], 3), *((x, 3) for x in recorded(e)),
                       (whole_minutes(worked(e)), 3),
                       (time_hint(e), 3)])
    return xlsx([("Übersicht", [20, 30, 11, 13, 12], rows), ("Einträge", [18, 24, 18, 18, 10, 34], detail)])


def save_order(con, oid, data):
    con.execute("UPDATE orders SET data=? WHERE id=?", (json.dumps(data, ensure_ascii=False), oid))


# ---------- backups ----------
def verify(path):
    """Restores the backup into a temporary file and reads it. Returns the row counts."""
    with tempfile.TemporaryDirectory() as tmp:
        copy = Path(tmp) / "probe.db"
        shutil.copyfile(path, copy)
        con = connect(copy)
        try:
            if con.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise RuntimeError("Datei ist beschädigt")
            counts = {t: con.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in ("users", "orders", "log")}
            for row in con.execute("SELECT data FROM orders"):
                json.loads(row["data"])
            return counts
        finally:
            con.close()


def backup(copy_to=None, name=None):
    BACKUPS.mkdir(parents=True, exist_ok=True)
    target = BACKUPS / (name or f"auftraege-{datetime.date.today().isoformat()}.db")
    part = target.with_suffix(".part")
    source, dest = connect(), sqlite3.connect(part)
    try:
        source.backup(dest)
        dest.execute("DELETE FROM sessions")       # no valid logins inside backups
        dest.commit()
        dest.execute("PRAGMA journal_mode=DELETE")  # one self-contained file
    finally:
        dest.close()
        source.close()
    verify(part)
    os.replace(part, target)
    if copy_to:
        copy_backup(target, copy_to)
    remove_old(BACKUPS)
    return target


def copy_backup(target, copy_to):
    folder = Path(copy_to)
    folder.mkdir(parents=True, exist_ok=True)
    part = folder / (target.stem + ".part")   # an interrupted copy must not look like a good one
    shutil.copyfile(target, part)
    verify(part)
    os.replace(part, folder / target.name)
    remove_old(folder)


def remove_old(folder):
    limit = (datetime.date.today() - datetime.timedelta(days=KEEP_DAYS)).isoformat()
    for old in folder.glob("auftraege-????-??-??.db"):
        if old.stem[-10:] < limit:
            old.unlink()


def daily_backup(copy_to):
    """One round of backup_loop: makes what is still missing today. The second place is tried again by itself."""
    target = BACKUPS / f"auftraege-{datetime.date.today().isoformat()}.db"
    TROUBLE.busy = time.time()
    try:
        try:
            # Never overwrite today's backup after a restart: it may be the last good state.
            if not target.exists():
                print("Backup erstellt und geprüft:", backup(), flush=True)
            TROUBLE.works("backup", target.stat().st_mtime)
        except Exception as e:  # keep serving, try again in an hour
            return TROUBLE.report("backup", "Das tägliche Backup ist fehlgeschlagen. Der Server versucht es jede Stunde wieder.", e)
        if not copy_to:
            return TROUBLE.works("backup-kopie")
        try:
            copy = Path(copy_to) / target.name
            if not copy.exists():
                copy_backup(target, copy_to)
            TROUBLE.works("backup-kopie", copy.stat().st_mtime)
        except Exception as e:
            TROUBLE.report("backup-kopie", f"Das Backup konnte nicht am zweiten Ort abgelegt werden ({copy_to}). Der Server versucht es jede Stunde wieder.", e)
    finally:
        TROUBLE.busy = None


def backup_loop(copy_to):
    while True:
        daily_backup(copy_to)
        time.sleep(3600)


def restore(path):
    counts = verify(path)
    init_db()
    safety = backup(name=f"vor-wiederherstellung-{datetime.datetime.now():%Y%m%d-%H%M%S}.db")
    source, dest = connect(path), connect()
    try:
        source.backup(dest)
    finally:
        source.close()
        dest.close()
    with database() as con:
        con.execute("DELETE FROM sessions")
        log(con, "konsole", "Backup wiederhergestellt", Path(path).name)
    init_db()   # the backup may come from an earlier version
    return counts, safety


# ---------- HTTP ----------
class Handler(BaseHTTPRequestHandler):
    server_version = "Auftragstracker"
    sys_version = ""
    secure = True
    behind_proxy = False
    timeout = 30

    def log_message(self, *args):
        pass

    def send(self, status, body, ctype="application/json", extra=()):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        headers = [("Content-Type", ctype), ("Content-Length", str(len(body))), ("Cache-Control", "no-store"),
                   ("X-Content-Type-Options", "nosniff"), ("X-Frame-Options", "DENY"), ("Referrer-Policy", "no-referrer"),
                   ("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
                                               "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"),
                   ("Permissions-Policy", "camera=(self)")]
        if self.secure:
            headers.append(("Strict-Transport-Security", "max-age=31536000"))
        for k, v in headers + list(extra):
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def cookie(self, value, age):
        return ("Set-Cookie", f"sid={value}; Path=/; HttpOnly; SameSite=Strict; Max-Age={age}" + ("; Secure" if self.secure else ""))

    def token_hash(self):
        jar = SimpleCookie()
        try:
            jar.load(self.headers.get("Cookie", ""))
        except Exception:
            return ""
        return hashlib.sha256(jar["sid"].value.encode()).hexdigest() if "sid" in jar else ""

    def user(self, con):
        row = con.execute("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.active=1",
                          (self.token_hash(), time.time())).fetchone()
        if not row:
            raise Fail(401, "Bitte anmelden.")
        return row

    def body(self, limit=MAX_BODY):
        # The custom header cannot be sent by a foreign website without permission (CSRF protection).
        if self.headers.get("X-App") != "1":
            raise Fail(403, "Anfrage abgelehnt.")
        try:
            size = int(self.headers.get("Content-Length") or 0)
            if not 0 <= size <= limit:
                raise Fail(413, "Anfrage zu gross.")
            data = json.loads(self.rfile.read(size) or b"{}")
        except ValueError:
            raise Fail(400, "Ungültige Anfrage.")
        if not isinstance(data, dict):
            raise Fail(400, "Ungültige Anfrage.")
        return data

    def handle_request(self):
        try:
            path = urlsplit(self.path).path
            if self.command in ("GET", "HEAD") and path in FILES:
                name, ctype = FILES[path]
                file = STATIC / name
                if not file.is_file():
                    raise Fail(404, "Nicht gefunden.")
                return self.send(200, file.read_bytes(), ctype)
            if path == "/api/login" and self.command == "POST":
                return self.login(self.body(MAX_LOGIN))
            importing = path == "/api/materials/import" and self.command == "POST" and self.may_import()
            body = self.body(MAX_IMPORT if importing else MAX_BODY) if self.command in ("POST", "PUT", "PATCH", "DELETE") else {}
            if importing:
                # Reading a large file takes a moment and must not hold the lock.
                try:
                    body["blaetter"] = materialimport.read_file(str(body.get("name", "")), base64.b64decode(str(body.pop("datei", "")), validate=True))
                except ValueError as e:
                    raise Fail(400, "Die Datei ist unvollständig angekommen." if type(e) is not ValueError else str(e))
            with LOCK, database() as con:
                result = self.api(con, self.user(con), path, body)
            self.send(*result)
        except Fail as e:
            self.send(e.status, {"error": e.message})
        except (BrokenPipeError, ConnectionError):
            pass
        except Exception as e:
            TROUBLE.report("fehler", "Eine Aktion in der App ist fehlgeschlagen.", e, f"{self.command} {'/'.join(urlsplit(self.path).path.split('/')[:3])[:60]}")
            self.send(500, {"error": "Serverfehler."})

    def may_import(self):
        with LOCK, database() as con:
            return self.user(con)["role"] in ("admin", "buero", "buchhaltung")

    do_GET = do_HEAD = do_POST = do_PUT = do_PATCH = do_DELETE = handle_request

    def login(self, body):
        login, password = str(body.get("login", "")).strip().casefold()[:60], str(body.get("password", ""))[:200]
        now = time.time()
        with LOCK, database() as con:
            # Kept in the database so that a restart does not lift a lock. abs(): a clock that was wrong must not lock for years.
            con.execute("DELETE FROM login_fails WHERE abs(?-ts)>=?", (now, LOGIN_WAIT))
            if con.execute("SELECT COUNT(*) FROM login_fails WHERE login=?", (login,)).fetchone()[0] >= LOGIN_FAILS:
                raise Fail(429, "Zu viele Fehlversuche. Bitte 15 Minuten warten.")
            con.execute("INSERT INTO login_fails VALUES(?,?)", (login, now))   # counts as failed until proven otherwise, so parallel attempts are limited too
            user = con.execute("SELECT * FROM users WHERE login=? AND active=1", (login,)).fetchone()
        # Hashing is slow on purpose and must not hold the lock, otherwise every login would stop the whole workshop.
        # Hash even for unknown logins so the response time does not reveal which logins exist.
        digest = hash_pw(password, user["salt"] if user else b"0" * 16)
        good = bool(user) and hmac.compare_digest(digest, user["hash"])
        token = secrets.token_urlsafe(32)
        with LOCK, database() as con:
            # The account may have been blocked or given a new password in the meantime.
            good = good and con.execute("SELECT 1 FROM users WHERE id=? AND active=1 AND hash=?", (user["id"], user["hash"])).fetchone()
            if good:
                con.execute("DELETE FROM login_fails WHERE login=?", (login,))
                con.execute("DELETE FROM sessions WHERE expires<?", (now,))
                con.execute("INSERT INTO sessions VALUES(?,?,?)", (hashlib.sha256(token.encode()).hexdigest(), user["id"], now + SESSION_HOURS * 3600))
            log(con, login or "-", "Angemeldet" if good else "Anmeldung fehlgeschlagen")
        if not good:
            raise Fail(401, "Name oder Passwort falsch.")
        self.send(200, {"ok": True}, extra=[self.cookie(token, SESSION_HOURS * 3600)])

    def api(self, con, user, path, body):
        method, login, office = self.command, user["login"], user["role"] in ("admin", "buero")

        def need_office():
            if not office:
                raise Fail(403, "Dafür fehlt dir die Berechtigung.")

        if path == "/api/me" and method == "GET":
            return 200, {"veraltet": program() != RUNNING, "login": login, "name": user["name"], "role": user["role"], "mustChange": bool(user["must_change"]),
                         "etikett": get_setting(con, "etikett"), "station": user["station"], "scanmode": user["scanmode"], "locked": allowed_stations(user) is not None,
                         "stations": allowed_stations(user) or []}
        if path == "/api/logout" and method == "POST":
            con.execute("DELETE FROM sessions WHERE token=?", (self.token_hash(),))
            log(con, login, "Abgemeldet")
            return 200, {"ok": True}, "application/json", [self.cookie("", 0)]
        if path == "/api/password" and method == "POST":
            if not hmac.compare_digest(hash_pw(str(body.get("old", ""))[:200], user["salt"]), user["hash"]):
                raise Fail(400, "Das bisherige Passwort stimmt nicht.")
            check_new_pw(body.get("new"))
            if body["new"] == body.get("old"):
                raise Fail(400, "Das neue Passwort muss anders sein.")
            set_password(con, user["id"], body["new"], 0)
            log(con, login, "Passwort geändert", login)
            return 200, {"ok": True}, "application/json", [self.cookie("", 0)]
        if user["must_change"]:
            raise Fail(403, "Bitte zuerst das Passwort ändern.")

        if path == "/api/orders" and method == "GET":
            rows = con.execute("SELECT id,data FROM orders WHERE deleted=0 ORDER BY id")
            return 200, [{"id": r["id"], **visible_order(user, json.loads(r["data"]))} for r in rows]

        m = re.fullmatch(r"/api/orders/(a-[a-z0-9]{8})(/book|/restore|/storage|/material|/verzinkerei|/versand|/notiz|/delivered|/transport|/nachkalkulation|/zeit|/stueck|/times\.xlsx)?", path)
        if m:
            oid, sub = m.groups()
            if sub == "/book" and method == "POST":
                if user["role"] == "buchhaltung":
                    raise Fail(403, "Die Buchhaltung kann nicht buchen.")
                run_automation(con)
                data = get_order(con, oid)
                station, action = body.get("station"), body.get("action")
                if station not in data["route"] or action not in ("start", "pause", "done", "reset"):
                    raise Fail(400, "Diese Station gehört nicht zum Auftrag.")
                if allowed_stations(user) is not None and station not in allowed_stations(user):
                    raise Fail(403, "Du kannst nur an deinen Stationen buchen.")
                before = data["st"].get(station, {})
                if action == "pause" and (not before.get("start") or before.get("ende")):
                    raise Fail(400, "Diese Station läuft nicht.")
                if action == "pause" and is_away(data, station):
                    raise Fail(400, f"Der Auftrag ist beim {OUTSIDE[station][2]}.")
                now = time.time()
                entry = {"wer": user["name"],
                         "start": None if action == "reset" else before.get("start") or now,
                         "ende": now if action == "done" else None,
                         "pause": action == "pause"}
                data["st"][station] = entry
                shipped = station in OUTSIDE and action == "start"
                if shipped:
                    # Started means sent away today. Taking back a "done" keeps the original date.
                    data.setdefault(OUTSIDE[station][0], {"versand": datetime.date.today().isoformat(), "erwartet": ""})
                elif station in OUTSIDE and action == "reset":
                    data.pop(OUTSIDE[station][0], None)
                if not all_done(data) and data.pop("lager", None):
                    data.pop("ausgeliefert", None)
                    log(con, login, "Lagerung verworfen (Auftrag wieder offen)", data["nr"])
                save_order(con, oid, data)
                # Away at another company nobody of ours is working on it: no time is recorded.
                track_time(con, user, oid, station, "pause" if shipped else action, now)
                log(con, login, f"Zum {OUTSIDE[station][2]} geschickt" if shipped else {"start": "Station gestartet", "pause": "Station pausiert", "done": "Station fertig",
                                 "reset": "Station zurückgesetzt"}[action],
                    data["nr"], {"station": station, "vorher": before, "nachher": entry})
                return 200, {"ok": True}
            if sub == "/storage" and method == "POST":
                data = get_order(con, oid)
                if user["role"] == "buchhaltung" or (allowed_stations(user) is not None and not set(allowed_stations(user)) & set(data["route"])):
                    raise Fail(403, "Dafür fehlt dir die Berechtigung.")
                if not all_done(data):
                    raise Fail(400, "Der Auftrag ist noch nicht fertig.")
                before, data["lager"] = data.get("lager"), clean_storage(body.get("lager"))
                save_order(con, oid, data)
                log(con, login, "Lagerung erfasst", data["nr"], {"vorher": before, "nachher": data["lager"]})
                return 200, {"ok": True}
            if sub == "/material" and method == "POST":
                data = get_order(con, oid)
                station, text, kinds = body.get("station"), body.get("text", ""), body.get("arten", [])
                if station not in MATERIAL_STATIONS or station not in data["route"]:
                    raise Fail(400, "Für diese Station wird kein Material erfasst.")
                if user["role"] == "buchhaltung" or (allowed_stations(user) is not None and station not in allowed_stations(user)):
                    raise Fail(403, "Dafür fehlt dir die Berechtigung.")
                if not isinstance(text, str) or len(text.strip()) > 500:
                    raise Fail(400, "Material: höchstens 500 Zeichen.")
                if not isinstance(kinds, list) or any(k not in MATERIAL_TYPES for k in kinds):
                    raise Fail(400, "Unbekannte Materialart.")
                material = data.setdefault("material", {})
                before = material_text(material.get(station))
                entry = {"arten": [k for k in MATERIAL_TYPES if k in kinds], "text": text.strip()}
                if entry["arten"] or entry["text"]:
                    material[station] = entry
                else:
                    material.pop(station, None)
                costs = data.setdefault("materialkosten", {})
                # What the office set by hand stays as long as the text of the piece does.
                kept = {p["text"]: p for p in costs.get(station) or [] if by_hand(p) or p.get("art_hand")}
                pieces = costs[station] = [kept.get(p["text"], p) for p in price_pieces(entry, CostList(con))]
                if not pieces:
                    costs.pop(station)
                save_order(con, oid, data)
                log(con, login, "Material erfasst", data["nr"], {"station": STATION_NAMES[station], "vorher": before, "nachher": material_text(material.get(station)), "kosten": pieces})
                # Everybody may know the weight, but the prices are not for the workshop.
                return 200, {"ok": True, "teile": [p["fehler"] if "fehler" in p else materialkosten.describe(p) for p in pieces]}
            if sub == "/verzinkerei" and method == "POST":
                data = get_order(con, oid)
                if "verzinken" not in data["route"]:
                    raise Fail(400, "Dieser Auftrag wird nicht verzinkt.")
                if user["role"] == "buchhaltung" or (allowed_stations(user) is not None and "verzinken" not in allowed_stations(user) and not office):
                    raise Fail(403, "Dafür fehlt dir die Berechtigung.")
                number = body.get("offerte")
                if not isinstance(number, str) or len(number.strip()) > 100:
                    raise Fail(400, "Offertennummer: höchstens 100 Zeichen.")
                before, data["verzinkerei_offerte"] = data.get("verzinkerei_offerte", ""), number.strip()
                save_order(con, oid, data)
                log(con, login, "Angebotsnummer Verzinkerei erfasst", data["nr"], {"vorher": before, "nachher": data["verzinkerei_offerte"]})
                return 200, {"ok": True}
            if sub == "/versand" and method == "POST":
                data = get_order(con, oid)
                station = body.get("station", "verzinken")
                if station not in OUTSIDE or station not in data["route"]:
                    raise Fail(400, "Diese Station gehört nicht zum Auftrag.")
                (trip, _, who), step = OUTSIDE[station], data["st"].get(station, {})
                if user["role"] == "buchhaltung" or (allowed_stations(user) is not None and station not in allowed_stations(user) and not office):
                    raise Fail(403, "Dafür fehlt dir die Berechtigung.")
                if step.get("ende"):
                    raise Fail(400, f"Der Auftrag ist schon vom {who} zurück.")
                before, now = data.get(trip), time.time()
                data[trip] = clean_shipping(body)
                data["st"][station] = {"wer": user["name"], "start": step.get("start") or now, "ende": None, "pause": False}
                save_order(con, oid, data)
                track_time(con, user, oid, station, "pause", now)
                log(con, login, f"Versand {who} geändert" if before else f"Zum {who} geschickt", data["nr"], {"vorher": before, "nachher": data[trip]})
                return 200, {"ok": True}
            if sub in ("/delivered", "/transport") and method == "POST":
                if user["role"] == "buchhaltung":
                    raise Fail(403, "Dafür fehlt dir die Berechtigung.")
                if sub == "/transport":
                    need_office()
                data = get_order(con, oid)
                if sub == "/delivered":
                    # Delivered orders go to the archive; taking it back is possible and logged too.
                    if body.get("ausgeliefert"):
                        if not finished(data):
                            raise Fail(400, "Nur fertige Aufträge mit Lagerort können ausgeliefert werden.")
                        before, data["ausgeliefert"] = None, {"zeit": time.time(), "wer": user["name"]}
                        action = "Ausgeliefert"
                    else:
                        before, action = data.pop("ausgeliefert", None), "Auslieferung zurückgenommen"
                    save_order(con, oid, data)
                    log(con, login, action, data["nr"], {"vorher": before, "nachher": data.get("ausgeliefert")})
                    return 200, {"ok": True}
                plan = {"datum": str(body.get("datum") or ""), "bemerkung": str(body.get("bemerkung") or "").strip()}
                if plan["datum"] and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", plan["datum"]):
                    raise Fail(400, "Ungültiges Transportdatum.")
                if len(plan["bemerkung"]) > 200:
                    raise Fail(400, "Bemerkung: höchstens 200 Zeichen.")
                before = data.get("transport")
                if before and before.get("pos"):
                    plan["pos"] = before["pos"]   # keeps its place in the day's order
                if plan["datum"] or plan["bemerkung"] or plan.get("pos"):
                    data["transport"] = plan
                else:
                    data.pop("transport", None)
                save_order(con, oid, data)
                log(con, login, "Transport geplant", data["nr"], {"vorher": before, "nachher": data.get("transport")})
                return 200, {"ok": True}
            if sub == "/notiz" and method == "POST":
                data = get_order(con, oid)
                note = add_note(data, user, body.get("text"))
                save_order(con, oid, data)
                log(con, login, "Notiz hinzugefügt", data["nr"], note)
                return 200, {"ok": True}
            if sub == "/nachkalkulation" and method == "PUT":
                if user["role"] == "werkstatt":
                    raise Fail(403, "Die Nachkalkulation sehen nur Büro, Buchhaltung und Admin.")
                save_calculation(con, user, oid, get_order(con, oid), body)
                return 200, {"ok": True}
            if sub in ("/zeit", "/stueck") and method == "POST":
                if user["role"] == "werkstatt":
                    raise Fail(403, "Die Nachkalkulation sehen nur Büro, Buchhaltung und Admin.")
                (add_time if sub == "/zeit" else change_piece)(con, login, oid, get_order(con, oid), body)
                return 200, {"ok": True}
            if sub == "/times.xlsx" and method == "GET":
                if user["role"] not in ("admin", "buchhaltung"):
                    raise Fail(403, "Zeiten sieht nur die Buchhaltung.")
                data = get_order(con, oid)
                name = re.sub(r"[^A-Za-z0-9_-]", "_", data["nr"])
                return (200, order_workbook(con, oid, data), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        [("Content-Disposition", f'attachment; filename="Zeiten_Auftrag_{name}.xlsx"')])
            need_office()
            if sub == "/restore" and method == "POST":
                row = con.execute("SELECT data FROM orders WHERE id=? AND deleted=1", (oid,)).fetchone()
                if not row:
                    raise Fail(404, "Auftrag nicht gefunden.")
                data = json.loads(row["data"])
                con.execute("UPDATE orders SET deleted=0 WHERE id=?", (oid,))
                log(con, login, "Auftrag wiederhergestellt", data["nr"])
                return 200, {"ok": True}
            if sub is None and method == "PUT":
                if con.execute("SELECT 1 FROM orders WHERE id=?", (oid,)).fetchone():
                    raise Fail(400, "Auftrag besteht schon.")
                data = {k: "" for k in TEXT_FIELDS} | {"express": False} | clean_fields(body)
                if not data["kunde"]:
                    raise Fail(400, "Der Kunde ist Pflicht.")
                data["nr"] = next_number(con)
                data |= {"route": clean_route(body.get("route")), "st": {}, "erstellt": time.time()}
                if str(body.get("notiz") or "").strip():
                    add_note(data, user, body["notiz"])
                con.execute("INSERT INTO orders(id,data) VALUES(?,?)", (oid, json.dumps(data, ensure_ascii=False)))
                log(con, login, "Auftrag erstellt", data["nr"], data)
                save_customer(con, login, data["kunde"], data["adresse"], data["telefon"])
                return 200, {"ok": True}
            if sub is None and method == "PATCH":
                data = get_order(con, oid)
                changes = clean_fields(body)
                if "route" in body:
                    changes["route"] = clean_route(body["route"])
                diff = {k: [data.get(k), v] for k, v in changes.items() if data.get(k) != v}
                if diff:
                    nr, removed = data["nr"], [k for k in data["route"] if k not in changes.get("route", data["route"])]
                    data |= changes
                    stop_removed(con, login, oid, data, removed)
                    if not all_done(data):
                        data.pop("lager", None)
                    save_order(con, oid, data)
                    log(con, login, "Auftrag geändert", nr, diff)
                    if {"kunde", "adresse", "telefon"} & diff.keys():
                        save_customer(con, login, data["kunde"], data.get("adresse"), data.get("telefon"))
                return 200, {"ok": True}
            if sub is None and method == "DELETE":
                data = get_order(con, oid)
                for step in data["st"].values():   # a restored order must not continue a break of long ago
                    step.pop("auto_bis", None)
                    step.pop("auto_wer", None)
                save_order(con, oid, data)
                con.execute("UPDATE orders SET deleted=1 WHERE id=?", (oid,))
                con.execute("UPDATE times SET stop=? WHERE order_id=? AND stop IS NULL", (time.time(), oid))
                log(con, login, "Auftrag gelöscht", data["nr"], data)
                return 200, {"ok": True}

        if path == "/api/transport-reihenfolge" and method == "POST":
            # The orders of one day in the order they are delivered.
            need_office()
            ids = body.get("ids")
            if not isinstance(ids, list) or not 1 <= len(ids) <= 200 or not all(isinstance(i, str) for i in ids):
                raise Fail(400, "Ungültige Reihenfolge.")
            numbers = []
            for pos, oid in enumerate(ids, 1):
                data = get_order(con, oid)
                data["transport"] = {"datum": "", "bemerkung": ""} | (data.get("transport") or {}) | {"pos": pos}
                save_order(con, oid, data)
                numbers.append(data["nr"])
            log(con, login, "Transportreihenfolge geändert", ", ".join(numbers))
            return 200, {"ok": True}

        if path.startswith("/api/offers"):
            # Offers: office writes them, accounting may look at them.
            if user["role"] not in ("admin", "buero", "buchhaltung"):
                raise Fail(403, "Offerten sehen nur Büro, Buchhaltung und Admin.")
            if method != "GET":
                need_office()
            if path == "/api/offers" and method == "GET":
                return 200, [{"id": r["id"], "nr": r["nummer"], **json.loads(r["data"])} for r in con.execute("SELECT * FROM offers ORDER BY nr DESC")]
            m = re.fullmatch(r"/api/offers(?:/(\d+))?", path)
            if m and method in ("POST", "PATCH") and bool(m.group(1)) == (method == "PATCH"):
                data = clean_offer(body)
                if method == "POST":
                    nr = next_offer_number(con, user)
                    data |= {"erstellt": time.time(), "von": user["name"]}
                    cur = con.execute("INSERT INTO offers(nr,nummer,data) VALUES((SELECT COALESCE(MAX(nr),0)+1 FROM offers),?,?)", (nr, json.dumps(data, ensure_ascii=False)))
                    log(con, login, "Offerte erstellt", f"Offerte {nr}", {"kunde": data["kunde"], "total": offer_total(data)[2]})
                    save_customer(con, login, data["kunde"], data["adresse"] or None, data["kontakt"])
                    return 200, {"ok": True, "id": cur.lastrowid, "nr": nr}
                row = con.execute("SELECT * FROM offers WHERE id=?", (int(m.group(1)),)).fetchone()
                if not row:
                    raise Fail(404, "Offerte nicht gefunden.")
                old = OFFER_DEFAULTS | json.loads(row["data"])
                data = {k: v for k, v in old.items() if k not in data} | data
                diff = {k: {"vorher": old.get(k), "nachher": v} for k, v in data.items() if old.get(k) != v}
                con.execute("UPDATE offers SET data=? WHERE id=?", (json.dumps(data, ensure_ascii=False), row["id"]))
                if diff:
                    log(con, login, "Offerte geändert", f"Offerte {row['nummer']}", diff)
                if {"kunde", "adresse", "kontakt"} & diff.keys():
                    save_customer(con, login, data["kunde"], data["adresse"] or None, data["kontakt"])
                return 200, {"ok": True, "id": row["id"], "nr": row["nummer"]}
            raise Fail(404, "Unbekannte Adresse.")

        if path in ("/api/nachkalkulation", "/api/ansaetze"):
            if user["role"] == "werkstatt":
                raise Fail(403, "Die Nachkalkulation sehen nur Büro, Buchhaltung und Admin.")
            if path == "/api/nachkalkulation" and method == "GET":
                return 200, calculations(con)
            if path == "/api/ansaetze" and method != "GET" and user["role"] == "buero":
                raise Fail(403, "Stundenansätze ändern nur Admin und Buchhaltung.")
            before = hour_rates(con)
            if path == "/api/ansaetze" and method == "GET":
                return 200, {**before, "personen": rate_people(con), "geraete": [{"key": key, "station": k, "name": art or STATION_NAMES[k], "teil": bool(art)} for key, k, art in machines()]}
            if path == "/api/ansaetze" and method == "PUT":
                rates = clean_rates(con, body)
                set_setting(con, "ansaetze", rates)
                if rates != before:
                    log(con, login, "Stundenansätze geändert", "Nachkalkulation", {"vorher": before, "nachher": rates})
                return 200, {"ok": True}
            raise Fail(404, "Unbekannte Adresse.")

        if path in ("/api/times", "/api/times.csv") and method == "GET":
            if user["role"] not in ("admin", "buchhaltung"):
                raise Fail(403, "Zeiten sieht nur die Buchhaltung.")
            # Accounting only sees finished orders.
            rows = time_rows(con, urlsplit(self.path).query, "fertig" if user["role"] == "buchhaltung" else None)
            if path == "/api/times":
                return 200, rows
            return csv_file("Zeiten.csv", ["Auftragsnummer", "Offertennummer", "Kunde", "Station", "Mitarbeiter", "Start", "Ende", "Stunden", "Hinweis"],
                            [[r["nr"], r["offerte"], r["kunde"], r["station"], r["name"], *recorded(r),
                              "" if r["void"] or not r["stop"] else f"{r['seconds'] / 3600:.2f}",
                              time_hint(r)]
                             for r in rows])

        m = re.fullmatch(r"/api/times/(\d+)", path)
        if m and method == "PATCH":
            if user["role"] == "werkstatt":
                raise Fail(403, "Zeiten korrigieren nur Admin, Büro und Buchhaltung.")
            if user["role"] == "buero":   # sees the times in the recalculation only
                row = con.execute("SELECT o.data FROM times t JOIN orders o ON o.id=t.order_id WHERE t.id=? AND o.deleted=0", (int(m.group(1)),)).fetchone()
                if not row or not finished(json.loads(row["data"])):
                    raise Fail(403, "Das Büro korrigiert Zeiten nur bei fertigen Aufträgen, in der Nachkalkulation.")
            correct_time(con, login, int(m.group(1)), body)
            return 200, {"ok": True}

        if path.startswith("/api/settings"):
            if user["role"] != "admin":
                raise Fail(403, "Die Einstellungen ändert nur der Admin.")
            if path == "/api/settings" and method == "GET":
                return 200, {k: get_setting(con, k) for k in ("automatik", "etikett")}
            m = re.fullmatch(r"/api/settings/(automatik|etikett)", path)
            if not m or method != "PUT":
                raise Fail(404, "Nicht gefunden.")
            key = m.group(1)
            value, before = (clean_automation if key == "automatik" else clean_label)(body), get_setting(con, key)
            if key == "automatik":
                run_automation(con)                                  # what was due until now still follows the old times
                set_setting(con, "automatik_stand", time.time())     # the new ones apply from now on
            set_setting(con, key, value)
            log(con, login, "Einstellungen geändert", "Pause und Feierabend" if key == "automatik" else "Etikett", {"vorher": before, "nachher": value})
            return 200, {"ok": True}

        m = re.fullmatch(r"/api/confirmations(?:/(\d+))?", path)
        if m:
            # Order confirmations: office and accounting write them.
            if user["role"] not in ("admin", "buero", "buchhaltung"):
                raise Fail(403, "Auftragsbestätigungen sehen nur Büro, Buchhaltung und Admin.")
            if method == "GET" and not m.group(1):
                return 200, [{"id": r["id"], "nr": r["nummer"], **json.loads(r["data"])} for r in con.execute("SELECT * FROM confirmations ORDER BY id DESC")]
            if method not in ("POST", "PATCH") or bool(m.group(1)) != (method == "PATCH"):
                raise Fail(404, "Unbekannte Adresse.")
            data = clean_confirmation(body)
            if method == "POST":
                nr = next_confirmation_number(con)
                data |= {"erstellt": time.time(), "von": user["name"]}
                cid = con.execute("INSERT INTO confirmations(nummer,data) VALUES(?,?)", (nr, json.dumps(data, ensure_ascii=False))).lastrowid
                log(con, login, "Auftragsbestätigung erstellt", nr, {"kunde": data["kunde"], "total": offer_total(data)[2], "auftrag": data["auftrag"], "offerte": data["offerte"]})
                diff = data
            else:
                row = con.execute("SELECT * FROM confirmations WHERE id=?", (int(m.group(1)),)).fetchone()
                if not row:
                    raise Fail(404, "Auftragsbestätigung nicht gefunden.")
                cid, nr, old = row["id"], row["nummer"], json.loads(row["data"])
                data = old | data
                diff = {k: {"vorher": old.get(k), "nachher": v} for k, v in data.items() if old.get(k) != v}
                if diff:
                    con.execute("UPDATE confirmations SET data=? WHERE id=?", (json.dumps(data, ensure_ascii=False), cid))
                    log(con, login, "Auftragsbestätigung geändert", nr, diff)
            # The customer list belongs to the office; accounting does not change it.
            if office and {"kunde", "adresse", "kontakt"} & diff.keys():
                save_customer(con, login, data["kunde"], data["adresse"] or None, data["kontakt"])
            return 200, {"ok": True, "id": cid, "nr": nr}

        if path == "/api/abkuerzungen" and method in ("GET", "PUT"):
            if user["role"] not in ("admin", "buero", "buchhaltung"):
                raise Fail(403, "Abkürzungen sehen nur Büro, Buchhaltung und Admin.")
            before = get_setting(con, "abkuerzungen")
            if method == "GET":
                return 200, before
            value = clean_abbreviations(body.get("abkuerzungen"))
            if value != before:
                set_setting(con, "abkuerzungen", value)
                log(con, login, "Abkürzungen geändert", "Material", {"vorher": before, "nachher": value})
            return 200, {"ok": True}

        m = re.fullmatch(r"/api/materials(?:/(\d+)|/import|\.xlsx)?", path)
        if m:
            # Price list: office and accounting keep it, only the office deletes.
            if user["role"] not in ("admin", "buero", "buchhaltung"):
                raise Fail(403, "Materialpreise sehen nur Büro, Buchhaltung und Admin.")
            if path.endswith("/import") and method == "POST":
                return 200, import_materials(con, login, body, body["blaetter"])
            if path.endswith(".xlsx") and method == "GET":
                return (200, material_workbook(con), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        [("Content-Disposition", 'attachment; filename="Material.xlsx"')])
            if path != "/api/materials" and not m.group(1):
                raise Fail(404, "Unbekannte Adresse.")
            mid = int(m.group(1)) if m.group(1) else None
            if method == "GET" and mid is None:
                return 200, sorted(price_list(con), key=lambda r: (MATERIAL_GROUPS.index(r["gruppe"]), r["bezeichnung"].casefold(), r["lieferant"].casefold()))
            if (method == "POST" and mid is None) or (method == "PATCH" and mid is not None):
                return 200, {"ok": True, "id": save_material(con, login, clean_material(body), mid)}
            if method == "DELETE" and mid is not None:
                need_office()
                row = con.execute("SELECT data FROM materials WHERE id=?", (mid,)).fetchone()
                if not row:
                    raise Fail(404, "Material nicht gefunden.")
                con.execute("DELETE FROM materials WHERE id=?", (mid,))
                data = json.loads(row["data"])
                log(con, login, "Material gelöscht", data["bezeichnung"], data)   # everything stays readable in the log
                return 200, {"ok": True}
            raise Fail(404, "Unbekannte Adresse.")

        if path.startswith("/api/users") and user["role"] != "admin":
            if user["role"] != "buchhaltung" or path != "/api/users":
                raise Fail(403, "Bestehende Benutzer ändert nur der Admin." if user["role"] == "buchhaltung" else "Benutzer verwalten nur Admin und Buchhaltung.")
            if method == "POST" and body.get("role") == "admin":   # otherwise accounting could give itself all rights
                raise Fail(403, "Einen Admin kann nur ein Admin anlegen.")
        if not path.startswith("/api/users") and not (path == "/api/customers" and method == "GET" and user["role"] == "buchhaltung"):
            need_office()   # accounting only reads the customers, for the order confirmations
        if path == "/api/customers" and method == "GET":
            return 200, [customer_dict(r) for r in con.execute("SELECT * FROM customers ORDER BY name COLLATE NOCASE")]
        if path == "/api/customers" and method == "POST":
            name = str(body.get("name", "")).strip()
            if not 1 <= len(name) <= 300:
                raise Fail(400, "Bitte den Namen des Kunden angeben.")
            if con.execute("SELECT 1 FROM customers WHERE name=?", (name,)).fetchone():
                raise Fail(400, "Diesen Kunden gibt es schon.")
            fields = clean_fields({"adresse": body.get("adresse", "")})
            save_customer(con, login, name, fields["adresse"], kontakte=clean_contacts(body.get("kontakte", [])))
            return 200, {"ok": True}
        m = re.fullmatch(r"/api/customers/(\d+)", path)
        if m and method == "PATCH":
            row = con.execute("SELECT name FROM customers WHERE id=?", (int(m.group(1)),)).fetchone()
            if not row:
                raise Fail(404, "Kunde nicht gefunden.")
            fields = clean_fields({k: body[k] for k in ("adresse",) if k in body})
            save_customer(con, login, row["name"], fields.get("adresse"), kontakte=clean_contacts(body["kontakte"]) if "kontakte" in body else None)
            return 200, {"ok": True}
        if path.startswith("/api/log") and user["role"] != "admin":
            raise Fail(403, "Das Protokoll sieht nur der Admin.")
        if path == "/api/log" and method == "GET":
            rows = con.execute("SELECT ts,login,action,target,detail FROM log ORDER BY id DESC LIMIT 300")
            return 200, [dict(r) for r in rows]
        if path == "/api/log.csv" and method == "GET":
            return csv_file("Protokoll.csv", ["Zeit", "Login", "Aktion", "Auftrag/Benutzer", "Details"],
                            [list(r) for r in con.execute("SELECT ts,login,action,target,detail FROM log ORDER BY id")])
        if path.startswith("/api/stoerungen"):
            if user["role"] != "admin":
                raise Fail(403, "Die Störungen sieht nur der Admin.")
            if path == "/api/stoerungen" and method == "GET":
                return 200, TROUBLE.overview()
            if path == "/api/stoerungen/gelesen" and method == "POST" and isinstance(body.get("gesehen"), dict):
                if TROUBLE.mark_read(body["gesehen"]):
                    log(con, login, "Störungen als erledigt markiert")
                return 200, {"ok": True}
            raise Fail(404, "Nicht gefunden.")
        if path == "/api/deleted" and method == "GET":
            rows = con.execute("SELECT id,data FROM orders WHERE deleted=1")
            return 200, [{"id": r["id"], **visible_order(user, json.loads(r["data"]))} for r in rows]
        if path == "/api/users" and method == "GET":
            rows = con.execute("SELECT id,login,name,role,active,station,stations,locked,scanmode,offertenkreis FROM users ORDER BY login")
            return 200, [dict(r) | {"stations": [k for k in r["stations"].split(",") if k]} for r in rows]
        if path == "/api/users" and method == "POST":
            name = str(body.get("name", "")).strip()
            role, station, locked = body.get("role"), body.get("station") or "", bool(body.get("locked"))
            check_new_pw(body.get("password"))
            create_user(con, name, role, body["password"], station, locked, body.get("scanmode", "2"))
            log(con, login, "Benutzer erstellt", name, {"rolle": role, "station": station, "fest": locked})
            return 200, {"ok": True}
        m = re.fullmatch(r"/api/users/(\d+)", path)
        if m and method == "PATCH":
            other = con.execute("SELECT * FROM users WHERE id=?", (int(m.group(1)),)).fetchone()
            if not other:
                raise Fail(404, "Benutzer nicht gefunden.")
            if other["id"] == user["id"] and ({"role", "active", "password"} & body.keys()):
                raise Fail(400, "Rolle und Sperre des eigenen Kontos kann nur ein anderer Admin ändern.")
            if "role" in body:
                if body["role"] not in ROLES:
                    raise Fail(400, "Unbekannte Rolle.")
                con.execute("UPDATE users SET role=? WHERE id=?", (body["role"], other["id"]))
                log(con, login, "Rolle geändert", other["name"], {"rolle": [other["role"], body["role"]]})
            if "scanmode" in body:
                if body["scanmode"] not in SCANMODES:
                    raise Fail(400, "Unbekannte Scan-Einstellung.")
                con.execute("UPDATE users SET scanmode=? WHERE id=?", (body["scanmode"], other["id"]))
                if other["id"] != user["id"]:
                    con.execute("DELETE FROM sessions WHERE user_id=?", (other["id"],))
                log(con, login, "Scan-Einstellung geändert", other["name"], {"beim_scannen": [other["scanmode"], body["scanmode"]]})
            if "offertenkreis" in body:
                first = body["offertenkreis"]
                if type(first) is not int or not 0 <= first <= 9:
                    raise Fail(400, "Ungültiger Nummernkreis für Offerten.")
                holder = first and con.execute("SELECT name FROM users WHERE offertenkreis=? AND id!=?", (first, other["id"])).fetchone()
                if holder:
                    raise Fail(400, f"Die Offertennummern ab {first}000 hat schon {holder['name']}.")
                con.execute("UPDATE users SET offertenkreis=? WHERE id=?", (first, other["id"]))
                log(con, login, "Offertennummern geändert", other["name"], {"offertennummern": [other["offertenkreis"] * 1000, first * 1000]})
            if {"station", "stations", "locked"} & body.keys():
                old = [k for k in other["stations"].split(",") if k]
                station, stations, locked = check_stations(body.get("station", other["station"]) or "", body.get("stations", old),
                                                           bool(body.get("locked", other["locked"])))
                con.execute("UPDATE users SET station=?, stations=?, locked=? WHERE id=?", (station, stations, locked, other["id"]))
                if other["id"] != user["id"]:
                    con.execute("DELETE FROM sessions WHERE user_id=?", (other["id"],))  # applies immediately
                log(con, login, "Station geändert", other["name"], {"standard": [other["station"], station], "feste_stationen": [other["stations"], stations],
                                                                    "fest": [bool(other["locked"]), bool(locked)]})
            if "active" in body:
                con.execute("UPDATE users SET active=? WHERE id=?", (int(bool(body["active"])), other["id"]))
                con.execute("DELETE FROM sessions WHERE user_id=?", (other["id"],))
                log(con, login, "Benutzer aktiviert" if body["active"] else "Benutzer gesperrt", other["name"])
            if "password" in body:
                check_new_pw(body["password"])
                set_password(con, other["id"], body["password"], 1)
                log(con, login, "Passwort zurückgesetzt", other["name"])
            return 200, {"ok": True}
        raise Fail(404, "Nicht gefunden.")


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != "nt"   # on Windows it would let two servers share one port
    context = None
    local_only = False

    def verify_request(self, request, address):
        # Home network mode has no encryption: never answer an address from the internet.
        return not self.local_only or ipaddress.ip_address(address[0]).is_private

    def finish_request(self, request, address):
        # TLS handshake in the worker thread so one slow client cannot block the others.
        if self.context:
            request.settimeout(30)
            try:
                request = self.context.wrap_socket(request, server_side=True)
            except (ssl.SSLError, OSError):
                return
        super().finish_request(request, address)

    def handle_error(self, request, address):
        error = sys.exc_info()[1]
        if not isinstance(error, (ConnectionError, TimeoutError, ssl.SSLError)):   # a lost connection is nothing unusual
            TROUBLE.report("fehler", "Eine Anfrage konnte nicht beantwortet werden.", error)


def lan_address():
    # A UDP "connect" sends nothing; it only shows which own address leads into the network.
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1", 9))
            address = s.getsockname()[0]
        except OSError:
            return None
    return None if address.startswith(("127.", "0.")) else address


def start(args):
    if args.heimnetz and (args.cert or args.key or args.proxy or args.test):
        sys.exit("--heimnetz wird allein verwendet, ohne --test, --proxy, --cert oder --key.")
    if bool(args.cert) != bool(args.key):
        sys.exit("--cert und --key gehören zusammen.")
    if not (args.cert or args.proxy or args.test or args.heimnetz):
        sys.exit("Ohne HTTPS startet der Server nicht. Nutze --cert/--key, --proxy oder zum Ausprobieren --test.")
    host = "127.0.0.1" if (args.proxy or args.test) and not args.cert else args.host
    port = args.port or (8443 if args.cert else 8080)
    Handler.secure = not (args.heimnetz or (args.test and not args.cert))
    try:
        server = Server((host, port), Handler)
    except OSError:
        sys.exit(f"\nPort {port} ist besetzt. Läuft die App schon in einem anderen Fenster? Dieses zuerst schliessen (Ctrl + C).")
    server.local_only = args.heimnetz
    # Only now: as long as an older server is still running it must find its data unchanged.
    DATA.mkdir(parents=True, exist_ok=True)
    TROUBLE.start(bool(args.backup_kopie))
    if threading.current_thread() is threading.main_thread():
        signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))   # stopped by the system: a normal end
    try:
        serve(server, args, host, port)
    except KeyboardInterrupt:
        print("Server beendet.", flush=True)
    except Exception as e:
        TROUBLE.report("absturz", "Der Server ist abgestürzt.", e)
        sys.exit("Der Server ist abgestürzt. Einzelheiten stehen in " + str(DATA / "fehler.log"))
    finally:
        TROUBLE.stop()


def serve(server, args, host, port):
    init_db()
    with database() as con:
        if not con.execute("SELECT 1 FROM users").fetchone():
            password = secrets.token_urlsafe(12)
            create_user(con, "Admin", "admin", password)
            log(con, "konsole", "Benutzer erstellt", "admin")
            print(f"\nErster Start. Anmelden mit  Login: admin  Passwort: {password}\n(wird nur jetzt angezeigt)\n", flush=True)
    if args.cert:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.load_cert_chain(args.cert, args.key)
        server.context = context
    threading.Thread(target=automation_loop, daemon=True).start()
    threading.Thread(target=backup_loop, args=(args.backup_kopie,), daemon=True).start()
    if args.heimnetz:
        address = lan_address()
        print("\nHeimnetz-Testmodus: unverschlüsselt, nur zu Hause und mit Testdaten verwenden.")
        print(f"Auf dem PC und auf dem Handy diese Adresse öffnen:  http://{address or '<IP-Adresse dieses PCs>'}:{port}")
        print("Beenden mit Ctrl + C.\n", flush=True)
    else:
        print(f"Läuft auf {'https' if args.cert else 'http'}://{host}:{port}", flush=True)
    server.serve_forever()


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("befehl", choices=["start", "backup", "pruefen", "wiederherstellen", "passwort", "scanner-laden"])
    p.add_argument("wert", nargs="?")
    p.add_argument("--host", default="0.0.0.0")
    p.add_argument("--port", type=int)
    p.add_argument("--cert")
    p.add_argument("--key")
    p.add_argument("--proxy", action="store_true")
    p.add_argument("--test", action="store_true")
    p.add_argument("--heimnetz", action="store_true")
    p.add_argument("--backup-kopie", help="zweiter Ablageort für Backups, z. B. Netzlaufwerk")
    args = p.parse_args()

    if args.befehl == "start":
        start(args)
    elif args.befehl == "backup":
        init_db()
        print("Backup erstellt und geprüft:", backup(args.backup_kopie))
    elif args.befehl == "pruefen":
        files = [Path(args.wert)] if args.wert else sorted(BACKUPS.glob("auftraege-*.db"))[-1:]
        if not files:
            sys.exit("Kein Backup gefunden.")
        c = verify(files[0])
        print(f"{files[0].name} lässt sich wiederherstellen: {c['orders']} Aufträge, {c['users']} Benutzer, {c['log']} Protokolleinträge.")
    elif args.befehl == "wiederherstellen":
        if not args.wert or not Path(args.wert).is_file():
            sys.exit("Backup-Datei angeben.")
        counts, safety = restore(args.wert)
        print(f"Wiederhergestellt: {counts['orders']} Aufträge. Vorheriger Stand liegt in {safety}")
    elif args.befehl == "passwort":
        init_db()
        password = secrets.token_urlsafe(12)
        with database() as con:
            user = con.execute("SELECT id FROM users WHERE login=?", ((args.wert or "").casefold(),)).fetchone()
            if not user:
                sys.exit("Login nicht gefunden.")
            set_password(con, user["id"], password, 1)
            con.execute("UPDATE users SET active=1 WHERE id=?", (user["id"],))
            log(con, "konsole", "Passwort zurückgesetzt", args.wert)
        print("Neues Einmal-Passwort:", password)
    else:
        import urllib.request
        url = "https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js"
        with urllib.request.urlopen(url, timeout=30) as response:
            (STATIC / "jsQR.js").write_bytes(response.read())
        print("Kamera-Scanner gespeichert.")


if __name__ == "__main__":
    main()
