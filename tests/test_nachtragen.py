"""Vergessene Stunden und vergessenes Material in der Nachkalkulation nachtragen und korrigieren."""
import json

from tests.helpers import ACCOUNTING, OFFICE, SHOP, STORAGE, AppTest


class Added(AppTest):
    def setUp(self):
        super().setUp()
        self.lars, self.vera = self.person("Lars", SHOP), self.person("Vera", SHOP)
        self.books, self.office = self.person("Bruno", ACCOUNTING), self.person("Bea", OFFICE)
        self.oid = self.new_order(["scheren", "kanten"], kanten_art="K250")
        for station in ("scheren", "kanten"):
            self.book(self.oid, "start", station, self.lars)
            self.now += 3600
            self.book(self.oid, "done", station, self.lars)
        self.ok(self.lars, "POST", f"/api/orders/{self.oid}/material", {"station": "scheren", "arten": ["Stahl"], "text": "Blech 3mm 2000x1000\nBlech 5mm 1000x1000"})
        self.ok(self.admin, "POST", f"/api/orders/{self.oid}/storage", {"lager": STORAGE})
        self.ok(self.admin, "PUT", "/api/ansaetze", {"allgemein": 80, "arbeiter": {"Vera": 100}, "maschinen": {"kanten:K250": 40}})
        self.price("Blech 3 mm", 2)
        self.price("Blech 5 mm", 1)

    def price(self, name, price, **more):
        self.ok(self.admin, "POST", "/api/materials", {"bezeichnung": name, "gruppe": "Stahl", "lieferant": "", "artikelnr": "", "preis": price, "einheit": "kg", "stand": "2026-03-01", "bemerkung": "", **more})

    def calc(self):
        return next(x for x in self.ok(self.office, "GET", "/api/nachkalkulation") if x["id"] == self.oid)

    def costs(self):
        return [(p["station"], p["text"], p["preis"] and p["preis"]["kosten"]) for p in self.calc()["materialkosten"]]

    def time(self, client=None, **change):
        return client or self.office, "POST", f"/api/orders/{self.oid}/zeit", {"station": "kanten", "name": "Vera", "minuten": 30, "grund": "Vergessen"} | change

    def piece(self, client=None, **body):
        return client or self.office, "POST", f"/api/orders/{self.oid}/stueck", body

    def close(self, yes=True):
        self.ok(self.office, "PUT", f"/api/orders/{self.oid}/nachkalkulation", {"abgeschlossen": yes})

    def test_hours(self):
        """Nachgetragene Stunden zählen mit dem Ansatz der Person und der Maschine und sind als nachgetragen erkennbar."""
        before = self.calc()["arbeit"]
        self.ok(*self.time())
        x = self.calc()
        self.assertEqual(x["arbeit"], before + 70)
        entry = x["stationen"][0]["personen"][1]["eintraege"][0]
        self.assertEqual((entry["auto"], entry["seconds"]), ("nachgetragen", 1800))
        self.assertIn(b"nachgetragen am", self.ok(self.books, "GET", "/api/times.csv"))
        self.ok(self.office, "PATCH", f"/api/times/{entry['entry']}", {"minuten": 60, "grund": "Doch länger"})
        self.assertEqual(self.calc()["arbeit"], before + 140)

    def test_wrong_hours(self):
        """Ohne Person, Station, Zeit oder Grund wird nichts nachgetragen, auch nicht beim Verzinker."""
        for change in ({"name": "Niemand"}, {"station": "verzinken"}, {"station": None}, {"minuten": 0}, {"minuten": "5"}, {"grund": ""}):
            self.refused(400, *self.time(**change))

    def test_office_only_finished(self):
        """Das Büro korrigiert Zeiten nur bei fertigen Aufträgen."""
        oid = self.new_order()
        self.book(oid, "start")
        entry = next(t["entry"] for t in self.times() if t["id"] == oid)
        self.refused(403, self.office, "PATCH", f"/api/times/{entry}", {"minuten": 5, "grund": "Test"})
        self.refused(400, self.office, "POST", f"/api/orders/{oid}/zeit", {"station": "lasern", "name": "Vera", "minuten": 5, "grund": "Test"})

    def test_add_material(self):
        """Neues Material wird wie jenes der Werkstatt gerechnet, oder es gilt der eingetippte Betrag."""
        self.ok(*self.piece(text="Blech 3mm 1000x1000", art="Stahl"))
        self.ok(*self.piece(text="Schrauben M12, 20 Stk", betrag="7.50"))
        self.assertEqual(self.costs()[2:], [("nachtrag", "Blech 3mm 1000x1000", 47.1), ("nachtrag", "Schrauben M12, 20 Stk", 7.5)])
        self.assertNotIn("Schrauben", json.dumps(self.order(self.oid, self.lars)))
        self.assertIn("Schrauben", json.dumps(self.order(self.oid)))

    def test_correct_material(self):
        """Korrigieren und Entfernen betrifft nur diese Zeile, die anderen behalten ihren Preis."""
        self.ok(*self.piece(station="scheren", nr=1, alt="Blech 5mm 1000x1000", text="Blech 5mm 1000x1000", betrag=99))
        self.ok(*self.piece(station="scheren", nr=0, alt="Blech 3mm 2000x1000", text="Blech 3mm 1000x1000"))
        self.assertEqual(self.costs(), [("scheren", "Blech 3mm 1000x1000", 47.1), ("scheren", "Blech 5mm 1000x1000", 99)])
        self.ok(self.lars, "POST", f"/api/orders/{self.oid}/material", {"station": "scheren", "arten": ["Stahl"], "text": "Blech 5mm 1000x1000\nBlech 3mm 1000x1000"})
        self.assertEqual([c for _, _, c in self.costs()], [99, 47.1])
        self.ok(*self.piece(station="scheren", nr=0, alt="Blech 5mm 1000x1000", text="Blech 5mm 1000x1000", betrag=""))
        self.assertEqual(self.costs()[0][2], 39.25)
        self.ok(*self.piece(station="scheren", nr=0, alt="Blech 5mm 1000x1000", text=""))
        self.ok(*self.piece(station="scheren", nr=0, alt="Blech 3mm 1000x1000", text=""))
        self.assertEqual((self.costs(), self.order(self.oid)["material"]), ([], {}))

    def test_kind_by_hand(self):
        """Die gewählte Materialart geht der angekreuzten vor und bleibt, auch wenn der Preis erst später kommt."""
        self.ok(*self.piece(station="scheren", nr=0, alt="Blech 3mm 2000x1000", text="Blech 3mm 2000x1000", art="CNS"))
        self.assertIsNone(self.costs()[0][2])
        self.price("Blech 3 mm", 10, gruppe="CNS", lieferant="Edelstahl AG")
        self.assertEqual(self.costs()[0][2], 474)

    def test_wrong_material(self):
        """Veralteter Text, mehrere Materialien in einer Zeile und falsche Beträge werden abgelehnt."""
        for body in ({"text": ""}, {"text": "Blech; Rohr"}, {"text": "x", "betrag": "viel"}, {"text": "x", "betrag": -1}, {"text": "x", "art": "Holz"}, {"text": 5}, {},
                     {"station": "scheren", "nr": 0, "alt": "anders", "text": "x"}, {"station": "scheren", "nr": 9, "alt": "x", "text": "x"}, {"station": [], "nr": 0, "alt": "x", "text": "x"}):
            self.refused(400, *self.piece(**body))
        self.assertEqual(len(self.costs()), 2)

    def test_closed(self):
        """Abgeschlossen lässt sich nichts nachtragen, nach dem Wiederöffnen schon."""
        self.close()
        self.refused(400, *self.time())
        self.refused(400, *self.piece(text="Schrauben", betrag=5))
        self.close(False)
        self.ok(*self.time())
        self.ok(*self.piece(text="Schrauben", betrag=5))
