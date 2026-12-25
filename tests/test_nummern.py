"""Auftragsnummern, Offertennummern und Nummern der Auftragsbestätigungen."""
import datetime, threading

from tests.helpers import OFFICE, AppTest, server

YEAR = datetime.date.today().strftime("%y")


class OrderNumbers(AppTest):
    def number(self, oid):
        return self.order(oid)["nr"]

    def test_count_up(self):
        """Auftragsnummern beginnen bei 1 und zählen fortlaufend."""
        self.assertEqual([self.number(self.new_order()) for _ in range(3)], ["1", "2", "3"])

    def test_highest_plus_one(self):
        """Die nächste Nummer ist die höchste bisherige plus 1, als Zahl verglichen (9, 10, 11)."""
        oid = self.new_order()
        for old, following in (("9", "10"), ("10", "11"), ("4711", "4712")):
            with server.database() as con:
                server.save_order(con, oid, server.get_order(con, oid) | {"nr": old})
                self.assertEqual(server.next_number(con), following)

    def test_deleted_number_is_not_reused(self):
        """Die Nummer eines gelöschten Auftrags wird nicht nochmals vergeben."""
        self.new_order()
        deleted = self.new_order()
        self.ok(self.admin, "DELETE", f"/api/orders/{deleted}")
        self.assertEqual(self.number(self.new_order()), "3")
        self.ok(self.admin, "POST", f"/api/orders/{deleted}/restore")
        self.assertEqual(self.number(deleted), "2")

    def test_cannot_be_chosen_or_changed(self):
        """Die Auftragsnummer lässt sich weder beim Erfassen wählen noch später ändern."""
        oid = self.new_order(nr="500")
        self.assertEqual(self.number(oid), "1")
        self.ok(self.admin, "PATCH", f"/api/orders/{oid}", {"nr": "500", "beschrieb": "Geländer"})
        self.assertEqual((self.number(oid), self.order(oid)["beschrieb"]), ("1", "Geländer"))

    def test_same_moment(self):
        """Werden viele Aufträge gleichzeitig erfasst, bekommt jeder eine eigene Nummer."""
        threads = [threading.Thread(target=self.new_order) for _ in range(20)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        numbers = sorted(int(o["nr"]) for o in self.ok(self.admin, "GET", "/api/orders"))
        self.assertEqual(numbers, list(range(1, 21)))

    def test_existing_order_is_not_overwritten(self):
        """Ein bestehender Auftrag kann nicht durch einen neuen überschrieben werden."""
        oid = self.new_order(beschrieb="Original")
        self.refused(400, self.admin, "PUT", f"/api/orders/{oid}", {"kunde": "Andere AG", "route": ["lasern"]})
        self.assertEqual(self.order(oid)["beschrieb"], "Original")


class PaperNumbers(AppTest):
    def offer(self, client):
        return self.ok(client, "POST", "/api/offers", {"kunde": "Muster AG"})["nr"]

    def test_own_range_per_person(self):
        """Jede Person hat ihren eigenen Nummernkreis für Offerten."""
        office = self.person("Beat", OFFICE)
        self.assertEqual([self.offer(c) for c in (self.admin, office, self.admin, office)],
                         [f"{YEAR}-1000", f"{YEAR}-2000", f"{YEAR}-1001", f"{YEAR}-2001"])

    def test_after_1999(self):
        """Nach 1999 folgt 10000, nicht 2000 aus dem Nummernkreis der nächsten Person."""
        self.offer(self.admin)
        with server.database() as con:
            con.execute("UPDATE offers SET nummer=?", (f"{YEAR}-1999",))
        self.assertEqual([self.offer(self.admin) for _ in range(2)], [f"{YEAR}-10000", f"{YEAR}-10001"])

    def test_new_year(self):
        """Im neuen Jahr beginnen Offerten und Auftragsbestätigungen wieder von vorne."""
        self.offer(self.admin)
        self.ok(self.admin, "POST", "/api/confirmations", {"kunde": "Muster AG"})
        with server.database() as con:
            con.execute("UPDATE offers SET nummer='20-1500'")
            con.execute("UPDATE confirmations SET nummer='20-AB077'")
        self.assertEqual(self.offer(self.admin), f"{YEAR}-1000")
        self.assertEqual(self.ok(self.admin, "POST", "/api/confirmations", {"kunde": "Muster AG"})["nr"], f"{YEAR}-AB001")

    def test_range_belongs_to_one_person(self):
        """Der Admin kann einen Nummernkreis nicht zweimal vergeben."""
        self.offer(self.admin)
        self.add_user("Beat", OFFICE)
        beat = next(u["id"] for u in self.ok(self.admin, "GET", "/api/users") if u["name"] == "Beat")
        self.refused(400, self.admin, "PATCH", f"/api/users/{beat}", {"offertenkreis": 1})

    def test_confirmations_share_one_range(self):
        """Auftragsbestätigungen zählen für alle gemeinsam."""
        office = self.person("Beat", OFFICE)
        self.assertEqual([self.ok(c, "POST", "/api/confirmations", {"kunde": "Muster AG"})["nr"] for c in (self.admin, office)],
                         [f"{YEAR}-AB001", f"{YEAR}-AB002"])
