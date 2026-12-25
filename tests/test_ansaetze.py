"""Stundenansätze pro Arbeiter und Maschine und die Arbeitskosten in der Nachkalkulation."""
import json

from tests.helpers import ACCOUNTING, OFFICE, SHOP, STORAGE, AppTest, server


class Rates(AppTest):
    def setUp(self):
        super().setUp()
        self.lars, self.vera = self.person("Lars", SHOP), self.person("Vera", SHOP)
        self.books, self.office = self.person("Bruno", ACCOUNTING), self.person("Bea", OFFICE)

    def work(self, oid, station, client, minutes, last="done"):
        self.book(oid, "start", station, client)
        self.now += minutes * 60
        self.book(oid, last, station, client)

    def store(self, oid):
        self.ok(self.admin, "POST", f"/api/orders/{oid}/storage", {"lager": STORAGE})

    def rates(self, **values):
        self.ok(self.books, "PUT", "/api/ansaetze", values)

    def calc(self, oid, client=None):
        return next(x for x in self.ok(client or self.books, "GET", "/api/nachkalkulation") if x["id"] == oid)

    def shared_order(self):
        """Lars laser-cuts for 1 h, at the K250 Vera bends for 30 min and Lars for 15 min."""
        oid = self.new_order(["lasern", "kanten"], kanten_art="K250")
        self.work(oid, "lasern", self.lars, 60)
        self.work(oid, "kanten", self.vera, 30, "pause")
        self.work(oid, "kanten", self.lars, 15)
        self.store(oid)
        return oid

    def test_person_plus_machine(self):
        """Eine Stunde kostet Arbeiter + Maschine; die App erkennt beides aus der Zeiterfassung."""
        oid = self.shared_order()
        self.rates(allgemein="80", arbeiter={"Lars": "100", "Vera": ""}, maschinen={"lasern": "60", "kanten": "10", "kanten:K250": "40"})
        x = self.calc(oid)
        self.assertEqual([(s["name"], s["minuten"], s["maschine"], s["kosten"]) for s in x["stationen"]], [("Lasern", 60, 60, 160), ("Kanten", 45, 40, 95)])
        self.assertEqual([(p["name"], p["minuten"], p["ansatz"], p["kosten"]) for p in x["stationen"][1]["personen"]], [("Vera", 30, 80, 60), ("Lars", 15, 100, 35)])
        self.assertEqual(x["arbeit"], 255)

    def test_missing_rate(self):
        """Fehlt der Ansatz einer Person, gibt es keine Summe statt einer zu tiefen."""
        oid = self.shared_order()
        self.rates(arbeiter={"Lars": 100}, maschinen={"lasern": 60})
        x = self.calc(oid)
        self.assertIsNone(x["arbeit"])
        self.assertEqual([s["kosten"] for s in x["stationen"]], [160, None])

    def test_machine_of_the_order(self):
        """Ohne Ansatz der Maschine gilt jener der Station; ist die Maschine im Auftrag nicht bekannt, wird darauf hingewiesen."""
        oid = self.new_order(["kanten"])
        self.work(oid, "kanten", self.lars, 60)
        self.store(oid)
        self.rates(allgemein=80, maschinen={"kanten:K40": 20})
        self.assertEqual([(s["maschine"], s["maschine_unklar"]) for s in self.calc(oid)["stationen"]], [(0, True)])
        self.rates(allgemein=80, maschinen={"kanten:K40": 20, "kanten": 5})
        self.assertEqual([(s["maschine"], s["maschine_unklar"]) for s in self.calc(oid)["stationen"]], [(5, False)])

    def test_minutes_add_up(self):
        """Die Minuten der Personen ergeben zusammen immer die Minuten der Station."""
        oid = self.new_order()
        self.work(oid, "lasern", self.lars, 10.5, "pause")
        self.work(oid, "lasern", self.vera, 10.5)
        self.store(oid)
        s = self.calc(oid)["stationen"][0]
        self.assertEqual((s["minuten"], sum(p["minuten"] for p in s["personen"])), (21, 21))

    def test_office_sees_no_names_or_rates(self):
        """Das Büro sieht nur die Summe, weil Ansätze auf Löhne schliessen lassen, auch nicht im Auftrag oder im Papierkorb."""
        oid = self.shared_order()
        self.rates(allgemein=80, arbeiter={"Lars": 123.45}, maschinen={"lasern": 61.5})
        self.ok(self.office, "PUT", f"/api/orders/{oid}/nachkalkulation", {"abgeschlossen": True})
        x = self.calc(oid, self.office)
        self.assertEqual(x["arbeit"], self.calc(oid)["arbeit"])
        self.assertEqual([(s["name"], s["minuten"]) for s in x["stationen"]], [("Lasern", 60), ("Kanten", 45)])
        seen = [x, self.order(oid, self.office)]
        self.ok(self.office, "DELETE", f"/api/orders/{oid}")
        seen.append(self.ok(self.office, "GET", "/api/deleted"))
        for text in map(json.dumps, seen):
            for secret in ("123.45", "61.5", "ansaetze", "personen"):
                self.assertNotIn(secret, text)
        self.assertNotIn("Vera", json.dumps(x))

    def test_closed_keeps_rates(self):
        """Eine abgeschlossene Nachkalkulation behält ihre Ansätze, aber nur von Personen, die am Auftrag waren."""
        oid = self.new_order()
        self.work(oid, "lasern", self.lars, 60)
        self.store(oid)
        self.rates(allgemein=80, arbeiter={"Lars": 100, "Vera": 90})
        self.ok(self.books, "PUT", f"/api/orders/{oid}/nachkalkulation", {"abgeschlossen": True})
        self.rates(allgemein=1)
        x = self.calc(oid)
        self.assertEqual((x["arbeit"], x["werte"]["abgeschlossen"]["ansaetze"]["arbeiter"]), (100, {"Lars": 100}))

    def test_rates_of_earlier_version(self):
        """Ansätze der vorherigen Version (pro Station, alles in einem) ergeben weiterhin die gleichen Kosten."""
        oid, old = self.shared_order(), {"allgemein": 95, "stationen": {"lasern": 160}}
        with server.database() as con:
            server.set_setting(con, "ansaetze", old)
        self.assertEqual(self.calc(oid)["arbeit"], 160 + 71.25)
        self.assertEqual(self.ok(self.books, "GET", "/api/ansaetze")["maschinen"], {"lasern": 65})
        with server.database() as con:
            data = server.get_order(con, oid)
            data["nachkalkulation"] = {"abgeschlossen": {"zeit": 1, "wer": "Bruno", "ansaetze": old}}
            server.save_order(con, oid, data)
        self.rates(allgemein=1)
        self.assertEqual(self.calc(oid)["arbeit"], 160 + 71.25)

    def test_invalid(self):
        """Unbekannte Personen und Maschinen und falsche Zahlen werden abgelehnt."""
        for body in ({"arbeiter": {"Niemand": 5}}, {"maschinen": {"verzinken": 5}}, {"maschinen": {"kanten:K9": 5}}, {"allgemein": "viel"}, {"arbeiter": [1]}, {"arbeiter": {"Lars": -1}}):
            self.refused(400, self.books, "PUT", "/api/ansaetze", body)
