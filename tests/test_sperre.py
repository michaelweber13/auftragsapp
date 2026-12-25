"""Nach 5 Fehlversuchen ist ein Name 15 Minuten gesperrt, auch über einen Neustart des Servers hinweg."""
import contextlib, importlib.util, io, re, threading
from unittest import mock

from tests.helpers import PASSWORD, SHOP, AppTest, Client, server


class LoginLock(AppTest):
    def setUp(self):
        super().setUp()
        self.add_user("Beat", SHOP)

    def wrong(self, count, client=None):
        return [(client or self.client()).login("Beat", "falsch") for _ in range(count)]

    def restarted(self):
        """A client of a freshly loaded server on the same data: whatever was only in memory is gone, as after a restart."""
        spec = importlib.util.spec_from_file_location("server_neu", server.__file__)
        fresh = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(fresh)
        fresh.DATA, fresh.DB, fresh.BACKUPS, fresh.ITERATIONS = server.DATA, server.DB, server.BACKUPS, server.ITERATIONS
        fresh.Handler.secure = False
        fresh.init_db()
        http = fresh.Server(("127.0.0.1", 0), fresh.Handler)
        thread = threading.Thread(target=http.serve_forever, args=(0.01,), daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(http.server_close)
        self.addCleanup(http.shutdown)
        return Client(http.server_port)

    def test_lock_survives_restart(self):
        """Die Sperre bleibt nach einem Neustart bestehen."""
        self.wrong(5)
        self.assertEqual(self.restarted().login("Beat"), 429)

    def test_count_survives_restart(self):
        """Angefangene Fehlversuche zählen nach einem Neustart weiter."""
        self.wrong(3)
        self.assertEqual(self.wrong(3, self.restarted()), [401, 401, 429])

    def test_new_password_lifts_lock(self):
        """«passwort» in der Konsole hebt die Sperre sofort auf."""
        self.wrong(5)
        self.assertEqual(self.client().login("Beat"), 429)
        out = io.StringIO()
        with mock.patch("sys.argv", ["server.py", "passwort", "Beat"]), contextlib.redirect_stdout(out):
            server.main()
        self.assertEqual(self.client().login("Beat", re.search(r"Passwort: (\S+)", out.getvalue())[1]), 200)

    def test_wrong_clock_does_not_lock_for_long(self):
        """Ging die Uhr des PCs beim Fehlversuch ein Jahr vor, bleibt der Name nicht so lange gesperrt."""
        self.now += 365 * 86400
        self.wrong(5)
        self.now -= 365 * 86400
        self.assertEqual(self.client().login("Beat", PASSWORD), 200)
