"""Backups: erstellen, prüfen, aufräumen und wiederherstellen."""
import contextlib, datetime, io, sqlite3, time
from unittest import mock

from tests.helpers import AppTest, server


class RoundDone(Exception):
    """Ends the endless backup loop after one round."""


class BackupTest(AppTest):
    def customers(self, path=None):
        return [r[0] for r in self.rows("SELECT json_extract(data,'$.kunde') FROM orders WHERE deleted=0 ORDER BY id", path)]

    def one_round(self, copy_to=None):
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(time, "sleep", side_effect=RoundDone), contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            with self.assertRaises(RoundDone):
                server.backup_loop(copy_to)

    def damaged(self, path):
        content = bytearray(path.read_bytes())
        content[4096:] = b"\x55" * (len(content) - 4096)   # the header stays, everything after it is rubbish
        path.write_bytes(content)
        return path


class Creating(BackupTest):
    def test_contains_everything(self):
        """Das Backup enthält alle Aufträge, Benutzer und das Protokoll und lässt sich lesen."""
        self.new_order(kunde="Alpha")
        self.new_order(kunde="Beta")
        file = server.backup()
        self.assertEqual(file.name, f"auftraege-{datetime.date.today().isoformat()}.db")
        self.assertEqual(self.customers(file), ["Alpha", "Beta"])
        self.assertEqual(server.verify(file), {t: self.rows(f"SELECT COUNT(*) FROM {t}")[0][0] for t in ("users", "orders", "log")})

    def test_no_sessions_inside(self):
        """Im Backup sind keine gültigen Anmeldungen, im Betrieb bleiben alle angemeldet."""
        self.assertEqual(self.rows("SELECT COUNT(*) FROM sessions", server.backup()), [(0,)])
        self.ok(self.admin, "GET", "/api/me")

    def test_second_place(self):
        """Mit einem zweiten Ablageort liegt dort dieselbe Datei."""
        second = self.data.parent / "netzlaufwerk" / "auftragsapp"
        file = server.backup(second)
        self.assertEqual((second / file.name).read_bytes(), file.read_bytes())

    def test_damaged_file_is_noticed(self):
        """Ein beschädigtes Backup wird beim Prüfen erkannt."""
        with self.assertRaises((sqlite3.DatabaseError, RuntimeError)):
            server.verify(self.damaged(server.backup()))

    def test_failed_backup_keeps_the_last_good_one(self):
        """Schlägt ein Backup fehl, bleibt das letzte gute unverändert."""
        file = server.backup()
        good = file.read_bytes()
        self.new_order()
        with mock.patch.object(server, "verify", side_effect=RuntimeError("Datei ist beschädigt")), self.assertRaises(RuntimeError):
            server.backup()
        self.assertEqual(file.read_bytes(), good)

    def test_cleaning_up(self):
        """Nur tägliche Backups über 30 Tage werden gelöscht, an beiden Orten. Sicherungen «vor-…» bleiben immer."""
        second = self.data.parent / "netzlaufwerk"
        second.mkdir()
        day = lambda n: f"auftraege-{(datetime.date.today() - datetime.timedelta(n)).isoformat()}.db"
        for folder in (server.BACKUPS, second):
            for name in (day(29), day(32), "vor-umstellung-20200101-000000-000000.db", "vor-wiederherstellung-20200101-000000.db"):
                (folder / name).touch()
        server.backup(second)
        for folder in (server.BACKUPS, second):
            self.assertEqual({f.name for f in folder.glob("*.db")},
                             {day(0), day(29), "vor-umstellung-20200101-000000-000000.db", "vor-wiederherstellung-20200101-000000.db"})

    def test_daily_backup(self):
        """Der Server erstellt das tägliche Backup von selber, überschreibt aber nach einem Neustart keines vom selben Tag."""
        self.new_order(kunde="Alpha")
        self.one_round()
        file = server.BACKUPS / f"auftraege-{datetime.date.today().isoformat()}.db"
        self.assertEqual(self.customers(file), ["Alpha"])
        self.new_order(kunde="Beta")
        self.one_round()
        self.assertEqual(self.customers(file), ["Alpha"])

    def test_failure_does_not_stop_the_daily_backup(self):
        """Ein fehlgeschlagenes tägliches Backup wird später nochmals versucht."""
        with mock.patch.object(server, "backup", side_effect=OSError("Netzlaufwerk fehlt")):
            self.one_round()   # reaches the waiting time instead of ending with the error


class Restoring(BackupTest):
    def test_restore(self):
        """Nach dem Wiederherstellen ist der alte Stand zurück, und der vorherige liegt als Sicherung daneben."""
        self.new_order(kunde="Alpha")
        file = server.backup(name="gestern.db")
        self.new_order(kunde="Beta")
        counts, safety = server.restore(file)
        self.assertEqual(counts["orders"], 1)
        self.assertEqual(self.customers(), ["Alpha"])
        self.assertEqual(self.customers(safety), ["Alpha", "Beta"])
        self.assertTrue(safety.name.startswith("vor-wiederherstellung-"), safety.name)   # never overwrites or replaces a daily backup

    def test_everybody_signs_in_again(self):
        """Nach dem Wiederherstellen müssen sich alle neu anmelden, die Passwörter gelten weiter."""
        server.restore(server.backup())
        self.refused(401, self.admin, "GET", "/api/me")
        self.assertEqual(self.admin.login("Anna"), 200)
        self.assertIn("Backup wiederhergestellt", [r["action"] for r in self.ok(self.admin, "GET", "/api/log")])

    def test_damaged_file_changes_nothing(self):
        """Ein beschädigtes Backup wird nicht eingespielt, die aktuellen Daten bleiben."""
        file = self.damaged(server.backup(name="kaputt.db"))
        self.new_order(kunde="Alpha")
        with self.assertRaises((sqlite3.DatabaseError, RuntimeError)):
            server.restore(file)
        self.assertEqual(self.customers(), ["Alpha"])

    def test_backup_of_an_earlier_version(self):
        """Ein Backup einer älteren Version (Zeiten in Millisekunden, fehlende Spalten) wird beim Einspielen angepasst."""
        oid = self.new_order(kunde="Alpha")
        self.book(oid, "start")
        file = server.backup(name="alt.db")
        old = sqlite3.connect(file)
        old.execute("UPDATE orders SET data=json_set(data,'$.erstellt',?,'$.st.lasern.start',?)", (self.now * 1000, self.now * 1000))
        for column in ("dauer", "auto", "edited"):
            old.execute(f"ALTER TABLE times DROP COLUMN {column}")
        old.commit()
        old.close()
        with contextlib.redirect_stdout(io.StringIO()):
            server.restore(file)
        self.assertEqual(self.admin.login("Anna"), 200)
        order = self.order(oid)
        self.assertEqual((order["erstellt"], order["st"]["lasern"]["start"]), (self.now, self.now))
        self.assertEqual(len(self.times()), 1)
        self.assertEqual(len(list(server.BACKUPS.glob("vor-umstellung-*.db"))), 1)
