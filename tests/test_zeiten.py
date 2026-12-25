"""Zeiterfassung: Start, Pause, Weiter, Fertig, Korrekturen, automatische Pause und Feierabend."""
import io, zipfile

from tests.helpers import SHOP, AppTest, moment, server

WEEK = [0, 1, 2, 3, 4]
AUTOMATION = {"aktiv": True, "weiter": True, "feierabend": ["17:00"] * 5 + ["", ""],
              "pausen": [{"von": "09:00", "bis": "09:15", "tage": WEEK}, {"von": "12:00", "bis": "13:00", "tage": WEEK}]}


class TimeTest(AppTest):
    def at(self, clock, day=0):
        self.now = moment(day, clock)

    def minutes(self):
        """What counts, per person."""
        out = {}
        for t in self.times():
            if not t["void"]:
                out[t["name"]] = out.get(t["name"], 0) + t["seconds"] / 60
        return out


class Recording(TimeTest):
    def test_pause_does_not_count(self):
        """Start, Pause, Weiter, Fertig: gezählt wird nur die Arbeitszeit."""
        oid = self.new_order()
        for clock, action in (("08:00", "start"), ("08:30", "pause"), ("10:00", "start"), ("10:20", "done")):
            self.at(clock)
            self.book(oid, action)
        self.at("15:00")
        self.assertEqual(self.minutes(), {"Anna": 50})
        self.assertTrue(self.order(oid)["st"]["lasern"]["ende"])

    def test_counts_for_whoever_started(self):
        """Die Zeit zählt für die Person, die gestartet oder fortgesetzt hat, nicht für die, die beendet."""
        oid, walter = self.new_order(), self.person("Walter", SHOP)
        for clock, action, client in (("08:00", "start", walter), ("08:30", "pause", self.admin), ("09:00", "start", self.admin), ("09:10", "done", walter)):
            self.at(clock)
            self.book(oid, action, client=client)
        self.assertEqual(self.minutes(), {"Walter": 30, "Anna": 10})

    def test_start_twice(self):
        """Zweimal Start drücken zählt nicht doppelt."""
        oid = self.new_order()
        self.book(oid, "start")
        self.at("08:10")
        self.book(oid, "start")
        self.at("08:30")
        self.book(oid, "done")
        self.assertEqual(self.minutes(), {"Anna": 30})

    def test_reset(self):
        """Zurücksetzen nimmt die Zeit aus dem Total, sie bleibt aber als verworfen sichtbar."""
        oid = self.new_order()
        self.book(oid, "start")
        self.at("08:30")
        self.book(oid, "reset")
        self.assertEqual(self.minutes(), {})
        self.assertEqual([t["void"] for t in self.times()], [True])

    def test_pause_needs_a_running_station(self):
        """Pause geht nur bei einer laufenden Station."""
        oid = self.new_order()
        self.refused(400, self.admin, "POST", f"/api/orders/{oid}/book", {"station": "lasern", "action": "pause"})

    def test_removed_station_and_deleted_order(self):
        """Wird die Station entfernt oder der Auftrag gelöscht, läuft keine Zeit weiter."""
        first, second = self.new_order(["lasern", "kanten"]), self.new_order()
        self.book(first, "start")
        self.book(second, "start")
        self.at("08:20")
        self.ok(self.admin, "PATCH", f"/api/orders/{first}", {"route": ["kanten"]})
        self.ok(self.admin, "DELETE", f"/api/orders/{second}")
        self.at("11:00")
        self.assertEqual([t["seconds"] / 60 for t in self.times()], [20, 20])

    def test_outside_companies(self):
        """Solange ein Auftrag beim Verzinker oder Beschichter ist, wird keine Zeit erfasst."""
        oid = self.new_order(["verzinken", "pulvern"])
        for station in ("verzinken", "pulvern"):
            self.book(oid, "start", station)
            self.at("11:00")
            self.book(oid, "done", station)
        self.assertEqual(self.times(), [])

    def test_excel(self):
        """Das Excel pro Auftrag enthält die auf Minuten gerundete Zeit."""
        oid = self.new_order()
        self.book(oid, "start")
        self.now += 12 * 60 + 40
        self.book(oid, "done")
        with zipfile.ZipFile(io.BytesIO(self.ok(self.admin, "GET", f"/api/orders/{oid}/times.xlsx"))) as book:
            self.assertRegex(book.read("xl/worksheets/sheet1.xml").decode(), r"<f>SUM\(C\d+:C\d+\)</f><v>13</v>")


class Correcting(TimeTest):
    def recorded(self):
        oid = self.new_order()
        self.book(oid, "start")
        self.at("10:00")
        self.book(oid, "done")
        return self.times()[0]

    def correct(self, entry, minutes, reason="Pause vergessen"):
        return self.admin.request("PATCH", f"/api/times/{entry['entry']}", {"minuten": minutes, "grund": reason})[0]

    def test_corrected_time_counts(self):
        """Nach einer Korrektur zählt die eingegebene Zeit; Start und Ende bleiben, wie sie gestoppt wurden."""
        before = self.recorded()
        self.assertEqual(self.correct(before, 45), 200)
        after = self.times()[0]
        self.assertEqual(self.minutes(), {"Anna": 45})
        self.assertEqual((after["start"], after["stop"], after["edited"]), (before["start"], before["stop"], True))

    def test_goes_into_the_log(self):
        """Alte und neue Zeit und der Grund stehen im Protokoll."""
        self.correct(self.recorded(), 45)
        entry = next(r for r in self.ok(self.admin, "GET", "/api/log") if r["action"] == "Zeit korrigiert")
        for text in ("2:00 h", "0:45 h", "Pause vergessen"):
            self.assertIn(text, entry["detail"])

    def test_invalid(self):
        """Ohne Grund, mit unsinniger Zeit oder ohne Änderung wird nichts korrigiert."""
        entry = self.recorded()
        for minutes, reason in ((45, ""), (-1, "Grund"), (99 * 60 + 1, "Grund"), ("45", "Grund"), (120, "Grund")):
            with self.subTest(minuten=minutes, grund=reason):
                self.assertEqual(self.correct(entry, minutes, reason), 400)
        self.assertEqual(self.minutes(), {"Anna": 120})

    def test_running_time(self):
        """Wird eine laufende Zeit korrigiert, endet sie und die Station steht auf Pausiert."""
        oid = self.new_order()
        self.book(oid, "start")
        self.at("09:00")
        self.assertEqual(self.correct(self.times()[0], 30), 200)
        self.at("16:00")
        self.assertEqual(self.minutes(), {"Anna": 30})
        self.assertTrue(self.order(oid)["st"]["lasern"]["pause"])

    def test_forgotten_to_stop(self):
        """Eine Zeit über 12 Stunden steht unter «Bitte prüfen», bis sie jemand bestätigt."""
        self.book(self.new_order(), "start")
        self.now += 13 * 3600
        self.assertEqual(self.admin.login("Anna"), 200)
        self.assertTrue(self.times()[0]["pruefen"])
        self.assertEqual(self.correct(self.times()[0], 13 * 60, "Stimmt so"), 200)
        self.assertFalse(self.times()[0]["pruefen"])


class Automation(TimeTest):
    def setUp(self):
        super().setUp()
        self.ok(self.admin, "PUT", "/api/settings/automatik", AUTOMATION)

    def run_at(self, clock, day=0):
        self.at(clock, day)
        with server.database() as con:
            server.run_automation(con)

    def entries(self):
        with server.database() as con:
            return [(r["start"], r["stop"], r["auto"]) for r in con.execute("SELECT * FROM times ORDER BY start")]

    def test_break(self):
        """In der Pause steht die Zeit still, danach läuft sie von selber weiter."""
        oid = self.new_order()
        self.book(oid, "start")
        self.run_at("09:05")
        self.assertTrue(self.order(oid)["st"]["lasern"]["pause"])
        self.run_at("09:20")
        self.assertFalse(self.order(oid)["st"]["lasern"]["pause"])
        self.assertEqual(self.entries(), [(moment(0, "08:00"), moment(0, "09:00"), "pause"), (moment(0, "09:15"), None, "")])

    def test_break_without_continuing(self):
        """Ist das automatische Weiterlaufen ausgeschaltet, bleibt die Station nach der Pause angehalten."""
        self.ok(self.admin, "PUT", "/api/settings/automatik", AUTOMATION | {"weiter": False})
        self.book(self.new_order(), "start")
        self.run_at("11:00")
        self.assertEqual(self.entries(), [(moment(0, "08:00"), moment(0, "09:00"), "pause")])

    def test_server_was_off(self):
        """War der Server aus, wird alles mit den eingestellten Uhrzeiten nachgeholt; nach Feierabend läuft nichts weiter."""
        oid = self.new_order()
        self.book(oid, "start")
        self.run_at("07:00", day=1)
        self.assertEqual(self.entries(), [(moment(0, "08:00"), moment(0, "09:00"), "pause"), (moment(0, "09:15"), moment(0, "12:00"), "pause"),
                                          (moment(0, "13:00"), moment(0, "17:00"), "feierabend")])
        self.admin.login("Anna")
        self.assertTrue(self.order(oid)["st"]["lasern"]["pause"])

    def test_closing_during_break(self):
        """Fällt der Feierabend in die Pause, läuft nach der Pause nichts mehr an."""
        self.ok(self.admin, "PUT", "/api/settings/automatik", AUTOMATION | {"feierabend": ["12:30"] * 7})
        self.at("11:00")
        self.book(self.new_order(), "start")
        self.run_at("14:00")
        self.assertEqual(self.entries(), [(moment(0, "11:00"), moment(0, "12:00"), "pause")])

    def test_switched_off(self):
        """Ausgeschaltet greift die Automatik nicht ein."""
        self.ok(self.admin, "PUT", "/api/settings/automatik", AUTOMATION | {"aktiv": False})
        self.book(self.new_order(), "start")
        self.run_at("18:00")
        self.assertEqual(self.entries(), [(moment(0, "08:00"), None, "")])

    def test_weekend(self):
        """Am Samstag ohne eingestellte Zeiten läuft die Zeit durch."""
        self.at("08:00", day=5)
        self.admin.login("Anna")
        self.book(self.new_order(), "start")
        self.run_at("18:00", day=5)
        self.assertEqual(self.entries(), [(moment(5, "08:00"), None, "")])

    def test_finished_during_break(self):
        """Wird eine Station in der Pause fertig gemeldet, läuft sie nachher nicht wieder an."""
        oid = self.new_order()
        self.book(oid, "start")
        self.at("09:05")
        self.book(oid, "done")
        self.run_at("11:00")
        self.assertEqual(self.entries(), [(moment(0, "08:00"), moment(0, "09:00"), "pause")])
        self.assertTrue(self.order(oid)["st"]["lasern"]["ende"])
