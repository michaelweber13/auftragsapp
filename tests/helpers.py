"""Shared by all tests: a real server on a free port with an empty database in a temporary folder.

The real data in "daten/" is never touched: every test gets its own folder.
"""
import datetime, http.client, itertools, json, os, sqlite3, sys, tempfile, threading, time, unittest
from pathlib import Path
from unittest import mock

# Set before the import, so not even the default path is the real one. The folder is never created.
os.environ["AUFTRAG_DATEN"] = str(Path(tempfile.gettempdir()) / "auftragsapp-tests-unbenutzt")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import server  # noqa: E402

PASSWORD = "Werkstatt-2026"
STORAGE = [{"ort": "Halle 1", "verpackung": "Paletten", "anzahl": 1}]
SHOP, ACCOUNTING, OFFICE, ADMIN = "werkstatt", "buchhaltung", "buero", "admin"
_ids = itertools.count(1)


def moment(day, clock):
    """Seconds since 1970 for a local time in the test week. Day 0 is Monday, 2 March 2026."""
    return datetime.datetime.combine(datetime.date(2026, 3, 2) + datetime.timedelta(day), datetime.time.fromisoformat(clock)).timestamp()


class Client:
    """Somebody at a browser."""
    def __init__(self, port):
        self.port, self.cookie = port, ""

    def request(self, method, path, body=None, headers=None):
        """Returns (status, answer)."""
        con = http.client.HTTPConnection("127.0.0.1", self.port, timeout=20)
        try:
            con.request(method, path, None if body is None else json.dumps(body), {"X-App": "1", "Cookie": self.cookie} if headers is None else headers)
            answer = con.getresponse()
            data = answer.read()
            if answer.getheader("Set-Cookie"):
                self.cookie = answer.getheader("Set-Cookie").split(";")[0]
            return answer.status, json.loads(data) if answer.getheader("Content-Type") == "application/json" else data
        finally:
            con.close()

    def login(self, name, password=PASSWORD):
        return self.request("POST", "/api/login", {"login": name, "password": password})[0]


class AppTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Path(folder.name) / "daten"
        self.now = moment(0, "08:00")
        for patch in (mock.patch.multiple(server, DATA=self.data, DB=self.data / "auftraege.db", BACKUPS=self.data / "backups",
                                          ITERATIONS=1),                               # hashing is slow on purpose, the tests need not be
                      mock.patch.object(server.Handler, "secure", False),
                      mock.patch.object(time, "time", lambda: self.now)):              # the tests set the clock
            patch.start()
            self.addCleanup(patch.stop)
        getattr(server, "FAILS", {}).clear()   # older versions keep failed logins in memory instead of the database
        server.init_db()
        self.http = server.Server(("127.0.0.1", 0), server.Handler)
        thread = threading.Thread(target=self.http.serve_forever, args=(0.01,), daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.http.server_close)
        self.addCleanup(self.http.shutdown)
        self.admin = self.person("Anna", ADMIN)

    # ---------- people ----------
    def add_user(self, name, role, **options):
        with server.database() as con:
            server.create_user(con, name, role, PASSWORD, **options)
            con.execute("UPDATE users SET must_change=0 WHERE name=?", (name,))

    def client(self):
        return Client(self.http.server_port)

    def person(self, name, role, **options):
        """Creates a user and signs them in."""
        self.add_user(name, role, **options)
        client = self.client()
        self.assertEqual(client.login(name), 200)
        return client

    # ---------- requests ----------
    def ok(self, client, method, path, body=None):
        status, answer = client.request(method, path, body)
        self.assertEqual(status, 200, f"{method} {path}: {answer}")
        return answer

    def refused(self, status, client, method, path, body=None):
        got, answer = client.request(method, path, body)
        self.assertEqual(got, status, f"{method} {path}: {answer}")

    # ---------- orders ----------
    def new_order(self, route=("lasern",), client=None, **fields):
        oid = f"a-{next(_ids):08d}"
        self.ok(client or self.admin, "PUT", f"/api/orders/{oid}", {"kunde": "Muster AG", "route": list(route), **fields})
        return oid

    def order(self, oid, client=None):
        return next((o for o in self.ok(client or self.admin, "GET", "/api/orders") if o["id"] == oid), None)

    def book(self, oid, action, station="lasern", client=None):
        self.ok(client or self.admin, "POST", f"/api/orders/{oid}/book", {"station": station, "action": action})

    def finished_order(self, **fields):
        oid = self.new_order(**fields)
        self.book(oid, "start")
        self.book(oid, "done")
        self.ok(self.admin, "POST", f"/api/orders/{oid}/storage", {"lager": STORAGE})
        return oid

    def times(self, client=None):
        return self.ok(client or self.admin, "GET", "/api/times")

    def rows(self, query, path=None):
        con = sqlite3.connect(path or server.DB)
        try:
            return con.execute(query).fetchall()
        finally:
            con.close()
