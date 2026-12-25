"""Fehler von Server und Backup bleiben nicht unbemerkt.  Starten:  python -m unittest tests.test_stoerungen"""
import contextlib, http.cookiejar, io, json, os, re, signal, socket, subprocess, sys, tempfile, time, unittest, urllib.error, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from stoerungen import Stoerungen


class Merken(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        quiet = contextlib.redirect_stderr(io.StringIO())
        quiet.__enter__()
        self.addCleanup(quiet.__exit__, None, None, None)

    def trouble(self, t, kind="fehler", text="Kaputt"):
        try:
            raise ValueError("abc")
        except ValueError as e:
            t.report(kind, text, e)

    def test_same_error_is_counted_not_repeated(self):
        t = Stoerungen(self.folder)
        for _ in range(3):
            self.trouble(t)
        self.assertEqual([m["anzahl"] for m in t.overview()["meldungen"]], [3])
        text = (self.folder / "fehler.log").read_text(encoding="utf-8")
        self.assertEqual(text.count("Traceback"), 1)
        self.assertIn("ValueError: abc", text)

    def test_mark_read_keeps_lasting_and_newer(self):
        t = Stoerungen(self.folder)
        self.trouble(t)
        self.trouble(t, "backup", "Backup")
        seen = {str(m["id"]): m["anzahl"] for m in t.overview()["meldungen"]}
        self.trouble(t)                                       # happens again before the admin clicks
        self.assertEqual(t.mark_read(seen), 0)
        seen = {str(m["id"]): m["anzahl"] for m in t.overview()["meldungen"]}
        self.assertEqual(t.mark_read(seen), 1)
        self.assertEqual([m["art"] for m in t.overview()["meldungen"]], ["backup"])
        t.works("backup", 5)
        self.assertEqual(t.overview()["meldungen"], [])
        self.assertEqual(t.overview()["backup"], 5)

    def test_survives_restart_and_detects_crash(self):
        t = Stoerungen(self.folder)
        t.start()
        self.trouble(t)
        t.running = False                                  # no stop(): the process just disappeared
        t = Stoerungen(self.folder)
        t.start()
        self.assertEqual({m["art"] for m in t.overview()["meldungen"]}, {"fehler", "absturz"})
        t.stop()
        t = Stoerungen(self.folder)
        t.start()
        self.assertEqual(len(t.overview()["meldungen"]), 2)   # a normal end adds nothing
        t.stop()

    def test_hanging_backup(self):
        t = Stoerungen(self.folder)
        t.busy = time.time() - 7200
        self.assertIn("hängt", t.overview()["meldungen"][0]["text"])

    def test_unwritable_folder_still_reports(self):
        t = Stoerungen(self.folder / "gibtsnicht")
        self.trouble(t)
        self.assertEqual(len(t.overview()["meldungen"]), 1)

    def test_damaged_state_file(self):
        (self.folder / "stoerungen.json").write_text("{kaputt", encoding="utf-8")
        t = Stoerungen(self.folder)
        t.start()
        self.assertEqual(t.overview()["meldungen"], [])
        t.stop()


class ImServer(unittest.TestCase):
    """Startet den richtigen Server mit einem eigenen, leeren Datenordner."""
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name) / "daten"
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        self.process = None
        self.addCleanup(self.end)

    def end(self, kill=True):
        if self.process and self.process.poll() is None:
            self.process.kill() if kill else self.process.send_signal(signal.SIGINT)
            self.process.wait(10)
        if self.process:
            self.process.stdout.close()

    def run_server(self, *extra):
        self.process = subprocess.Popen([sys.executable, "server.py", "start", "--test", "--port", str(self.port), *extra], cwd=ROOT, text=True, encoding="utf-8",
                                        env={**os.environ, "AUFTRAG_DATEN": str(self.data), "PYTHONIOENCODING": "utf-8"}, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        password = None
        for line in self.process.stdout:
            if m := re.search(r"Passwort: (\S+)", line):
                password = m.group(1)
            if "Läuft auf" in line:
                return password
        self.fail("Server startet nicht")

    def call(self, method, path, body=None):
        r = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", method=method, data=None if body is None else json.dumps(body).encode(),
                                   headers={"X-App": "1", "Content-Type": "application/json"})
        try:
            with self.web.open(r, timeout=20) as answer:
                return answer.status, json.load(answer)
        except urllib.error.HTTPError as e:
            with e:
                return e.code, json.load(e)

    def sign_in(self, name, password):
        self.web = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        self.assertEqual(self.call("POST", "/api/login", {"login": name, "password": password})[0], 200)

    def first_sign_in(self, password):
        self.sign_in("admin", password)
        self.assertEqual(self.call("POST", "/api/password", {"old": password, "new": "ganz-geheim-1"})[0], 200)
        self.sign_in("admin", "ganz-geheim-1")

    def wait_for(self, test):
        for _ in range(100):
            state = self.call("GET", "/api/stoerungen")[1]
            if test(state):
                return state
            time.sleep(0.1)
        self.fail(f"Nicht eingetroffen: {state}")

    def test_second_place_fails_then_works_after_restart(self):
        place = self.data.parent / "netzlaufwerk"
        place.write_text("eine Datei statt eines Ordners")      # so nothing can be stored there
        self.first_sign_in(self.run_server("--backup-kopie", str(place)))
        state = self.wait_for(lambda s: s["meldungen"])
        self.assertEqual([m["art"] for m in state["meldungen"]], ["backup-kopie"])
        self.assertTrue(state["backup"])
        self.assertIsNone(state["kopie"])
        self.end()
        place.unlink()
        self.run_server("--backup-kopie", str(place))
        # Today's backup exists already; the copy must be made up for nevertheless.
        state = self.wait_for(lambda s: s["kopie"])
        self.assertEqual([m["art"] for m in state["meldungen"]], ["absturz"])
        self.assertEqual(len(list(place.glob("auftraege-*.db"))), 1)
        self.assertEqual(list(place.glob("*.part")), [])

    def test_backup_fails(self):
        self.data.mkdir()
        password = self.run_server()
        self.first_sign_in(password)
        self.wait_for(lambda s: s["backup"])
        self.end()
        for f in (self.data / "backups").iterdir():
            f.unlink()
        # A folder where the unfinished file should go makes the backup fail.
        (self.data / "backups" / f"auftraege-{time.strftime('%Y-%m-%d')}.part").mkdir()
        self.run_server()
        self.assertEqual(self.wait_for(lambda s: s["meldungen"] and s["meldungen"][0]["art"] == "backup")["meldungen"][0]["dauernd"], True)

    @unittest.skipIf(os.name == "nt", "Ctrl + C lässt sich unter Windows nicht so auslösen")
    def test_normal_end_is_no_trouble(self):
        self.first_sign_in(self.run_server())
        self.end(kill=False)
        self.assertEqual(self.process.returncode, 0)
        self.assertFalse((self.data / "laeuft.txt").exists())
        self.run_server()
        self.assertEqual(self.call("GET", "/api/stoerungen")[1]["meldungen"], [])

    def test_server_error_and_rights(self):
        self.first_sign_in(self.run_server())
        self.assertEqual(self.call("POST", "/api/users", {"name": "Bea", "role": "buero", "password": "noch-geheimer-1"})[0], 200)
        import sqlite3
        con = sqlite3.connect(self.data / "auftraege.db")
        con.execute("INSERT INTO orders VALUES('a-kaputt00','{kein json',0)")
        con.commit()
        con.close()
        self.assertEqual(self.call("GET", "/api/orders"), (500, {"error": "Serverfehler."}))
        m = self.call("GET", "/api/stoerungen")[1]["meldungen"][0]
        self.assertIn("GET /api/orders", m["technisch"])
        self.assertEqual(self.call("POST", "/api/stoerungen/gelesen", {"gesehen": {str(m["id"]): m["anzahl"]}})[0], 200)
        self.assertNotIn("fehler", [m["art"] for m in self.call("GET", "/api/stoerungen")[1]["meldungen"]])
        self.assertEqual(self.call("GET", "/api/log")[1][0]["action"], "Störungen als erledigt markiert")
        self.sign_in("bea", "noch-geheimer-1")
        self.call("POST", "/api/password", {"old": "noch-geheimer-1", "new": "ganz-geheim-2"})
        self.sign_in("bea", "ganz-geheim-2")
        self.assertEqual(self.call("GET", "/api/stoerungen")[0], 403)
        self.assertEqual(self.call("POST", "/api/stoerungen/gelesen", {"gesehen": {}})[0], 403)


if __name__ == "__main__":
    unittest.main()
