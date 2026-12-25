"""Störungen: merkt sich Fehler des Servers und der Backups, damit sie nicht unbemerkt bleiben.

Im Datenordner:  fehler.log        alle Fehler mit den technischen Angaben (fehler.alt.log = ältere)
                 stoerungen.json   was der Admin in der App noch sehen muss
                 laeuft.txt        liegt nur da, solange der Server läuft; so fällt ein Absturz beim nächsten Start auf
Bewusst nicht in der Datenbank: ist sie das Problem, muss der Fehler trotzdem festgehalten werden.
"""
import json, os, sys, threading, time, traceback

LOG_SIZE = 1_000_000     # bytes, then fehler.log becomes fehler.alt.log
KEEP = 50                # messages kept for the app
QUIET = 600              # the same error is written to the file at most every 10 minutes
STUCK = 1800             # a backup running longer than this is reported
# These describe a state: they stay until it works again and cannot be marked as read.
LASTING = ("backup", "backup-kopie", "automatik")


def clock(t):
    return time.strftime("%d.%m.%Y %H:%M", time.localtime(t))


class Stoerungen:
    def __init__(self, folder):
        self.folder, self.lock = folder, threading.Lock()
        self.items, self.good, self.written = [], {}, {}
        self.next_id, self.busy, self.copy, self.running = 1, None, False, False

    # ---------- start and end of the server ----------
    def start(self, copy=False):
        """Call once the data folder exists. Reports when the last run did not end properly."""
        self.copy = copy
        try:
            state = json.loads((self.folder / "stoerungen.json").read_text(encoding="utf-8"))
            self.items, self.good = list(state["meldungen"]), dict(state["gut"])
            self.next_id = max((m["id"] for m in self.items), default=0) + 1
        except FileNotFoundError:
            pass
        except (OSError, ValueError, KeyError, TypeError):
            self.items, self.good = [], {}
        marker = self.folder / "laeuft.txt"
        try:
            seen = marker.stat().st_mtime
        except OSError:
            seen = None
        if seen:
            self.report("absturz", "Der Server wurde nicht normal beendet (Absturz, Stromausfall, PC ausgeschaltet oder Fenster einfach geschlossen). "
                                   f"Er lief bis etwa {clock(seen)} und wurde am {clock(time.time())} wieder gestartet.")
        try:
            marker.write_text("Der Server läuft. Diese Datei verschwindet beim normalen Beenden.\n", encoding="utf-8")
        except OSError as e:
            self.report("fehler", "In den Datenordner kann nicht geschrieben werden.", e)
        self.running = True
        threading.excepthook = lambda a: a.exc_type is SystemExit or self.report("fehler", "Ein Teil des Servers ist abgestürzt.", a.exc_value)
        threading.Thread(target=self.heartbeat, daemon=True).start()

    def heartbeat(self):
        while self.running:
            try:
                os.utime(self.folder / "laeuft.txt")
            except OSError:
                pass
            time.sleep(30)

    def stop(self):
        self.running = False
        try:
            (self.folder / "laeuft.txt").unlink(missing_ok=True)
        except OSError:
            pass

    # ---------- reporting ----------
    def report(self, kind, text, error=None, where=""):
        """Writes an error to fehler.log and shows it to the admin. Never raises: it is called while handling errors."""
        now = time.time()
        technical = ""
        if error is not None:
            frames = traceback.extract_tb(error.__traceback__)
            technical = " · ".join(x for x in (where, f"{type(error).__name__}: {error}"[:300],
                                               f"{os.path.basename(frames[-1].filename)}:{frames[-1].lineno}" if frames else "") if x)
        with self.lock:
            same = next((m for m in self.items if m["art"] == kind and (kind in LASTING or (m["text"], m["technisch"]) == (text, technical))), None)
            if same:
                same.update(text=text, technisch=technical, letztes=now, anzahl=same["anzahl"] + 1)
            else:
                self.items.append({"id": self.next_id, "art": kind, "text": text, "technisch": technical, "erstes": now, "letztes": now, "anzahl": 1})
                self.next_id += 1
                if len(self.items) > KEEP:   # the oldest goes, but never a lasting one
                    self.items.remove(next((m for m in self.items if m["art"] not in LASTING), self.items[0]))
            if now - self.written.get((kind, text, technical), 0) > QUIET:
                if len(self.written) > 1000:
                    self.written.clear()
                self.written[(kind, text, technical)] = now
                details = "".join(traceback.format_exception(type(error), error, error.__traceback__)) if error is not None else ""
                self.write(f"{clock(now)}  {text}" + (f"  [{technical}]" if technical else "") + "\n" + details)
            self.save()

    def works(self, kind, when=None):
        """It works (again): the message disappears. "when" is remembered as the last success."""
        with self.lock:
            left = [m for m in self.items if m["art"] != kind]
            if len(left) == len(self.items) and (when is None or self.good.get(kind) == when):
                return
            if len(left) < len(self.items):
                self.write(f"{clock(time.time())}  Funktioniert wieder: {kind}\n")
                self.written = {k: t for k, t in self.written.items() if k[0] != kind}
            self.items = left
            if when is not None:
                self.good[kind] = when
            self.save()

    def write(self, text):
        try:
            print(text, end="", file=sys.stderr, flush=True)
        except (OSError, ValueError, AttributeError):   # started without a window
            pass
        try:
            file = self.folder / "fehler.log"
            if file.exists() and file.stat().st_size > LOG_SIZE:
                os.replace(file, self.folder / "fehler.alt.log")
            with file.open("a", encoding="utf-8") as f:
                f.write(text)
        except OSError:   # e.g. disk full: the message is still in memory and shown in the app
            pass

    def save(self):
        try:
            part = self.folder / "stoerungen.part"
            part.write_text(json.dumps({"meldungen": self.items, "gut": self.good}, ensure_ascii=False), encoding="utf-8")
            os.replace(part, self.folder / "stoerungen.json")
        except OSError:
            pass

    # ---------- for the app ----------
    def overview(self):
        with self.lock:
            items = [{**m, "dauernd": m["art"] in LASTING} for m in self.items]
            busy, now = self.busy, time.time()
            if busy and now - busy > STUCK:
                items.append({"id": 0, "art": "backup", "text": f"Das Backup hängt seit {clock(busy)}. Ist der Speicherort noch erreichbar?",
                              "technisch": "", "erstes": busy, "letztes": now, "anzahl": 1, "dauernd": True})
            items.sort(key=lambda m: (not m["dauernd"], -m["letztes"]))
            return {"meldungen": items, "backup": self.good.get("backup"), "kopie": self.good.get("backup-kopie"), "kopie_aktiv": self.copy}

    def mark_read(self, seen):
        """"seen" = {id: count} as shown to the admin, so that something that happened since then stays."""
        with self.lock:
            read = [m for m in self.items if m["art"] not in LASTING and seen.get(str(m["id"])) == m["anzahl"]]
            self.items = [m for m in self.items if m not in read]
            self.save()
            return len(read)
