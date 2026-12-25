"""Materialpreise aus einer Excel- oder CSV-Datei übernehmen."""
import base64, io, unittest, zipfile

import materialimport as mi, materialkosten
from tests.helpers import ACCOUNTING, AppTest, server

GROUPS = server.MATERIAL_GROUPS


def table(*rows):
    return {r: {c: float(v) if isinstance(v, (int, float)) else v for c, v in enumerate(row) if v != ""} for r, row in enumerate(rows, 1) if any(v != "" for v in row)}


def compare(rows, existing=(), **options):
    heading, columns = mi.find_heading(rows)
    return mi.compare(rows, list(existing), heading, columns, GROUPS, **{"supplier": "Händler", "unit_name": "kg", "group_name": "Anderes", "day": "2026-03-02"} | options)


def entry(**fields):
    return {"id": 1, "bezeichnung": "Blech S235 3 mm", "gruppe": "Stahl", "artikelnr": "", "lieferant": "Händler", "einheit": "kg", "stand": "2026-01-01", "bemerkung": "", "preis": 1.4} | fields


class Reading(unittest.TestCase):
    def test_numbers(self):
        """Preise in allen üblichen Schreibweisen."""
        for text, value in (("CHF 1'250.50", 1250.5), ("12,50", 12.5), ("1.250,50", 1250.5), ("1,250.50", 1250.5), ("Fr. 12.-", 12), ("12.50 CHF", 12.5),
                            ("auf Anfrage", None), ("", None), ("12 / 14", None), ("-3", -3)):
            self.assertEqual(mi.number(text), value, text)

    def test_units(self):
        """Einheiten, auch pro 100 kg, und unbekannte."""
        for text, value in (("KG", (1, "kg")), ("100 kg", (100, "kg")), ("% kg", (100, "kg")), ("/ 100kg", (100, "kg")), ("Stück", (1, "Stk")), ("m2", (1, "m²")),
                            ("lfm", (1, "m")), ("To.", (1, "t")), ("CHF/kg", (1, "kg")), ("Rolle", None), ("100", None), ("0 kg", None)):
            self.assertEqual(mi.unit(text), value, text)

    def test_csv(self):
        """CSV aus Excel: Strichpunkte und Umlaute in der alten Kodierung."""
        rows = mi.read_file("liste.csv", "Bezeichnung;Preis\r\n\r\nRöhre;\"12,5\"\r\n".encode("cp1252"))[0][1]
        self.assertEqual(rows, {1: {0: "Bezeichnung", 1: "Preis"}, 3: {0: "Röhre", 1: "12,5"}})

    def test_refused_files(self):
        """Falsche, kaputte und gefährliche Dateien geben eine verständliche Meldung."""
        def workbook(content):
            out = io.BytesIO()
            with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
                z.writestr("xl/_rels/workbook.xml.rels", content)
            return out.getvalue()
        for name, data in (("a.xls", b"\xd0\xcf\x11\xe0abc"), ("a.pdf", b"%PDF"), ("a.xlsx", b"PK\x03\x04kaputt"), ("a.xlsx", b""), ("a.csv", b"\n\n"),
                           ("a.xlsx", workbook("<x/>")), ("a.xlsx", workbook('<!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>')), ("a.xlsx", workbook(" " * (mi.MAX_PART + 5)))):
            with self.subTest(name, data=data[:10]), self.assertRaises(ValueError) as e:
                mi.read_file(name, data)
            self.assertIs(type(e.exception), ValueError)


class Comparing(unittest.TestCase):
    def test_finds_headings_below_letterhead(self):
        """Briefkopf über der Tabelle, Netto- vor Listenpreis, «Preiseinheit» ist eine Einheit."""
        rows = table(["Muster Stahl AG"], ["Preisliste", "2026"], [""], ["Art.-Nr.", "Artikelbezeichnung", "Listenpreis", "Nettopreis CHF", "Preis pro", "Preiseinheit"])
        self.assertEqual(mi.find_heading(rows), (4, {"artikelnr": 0, "bezeichnung": 1, "preis": 3, "menge": 4, "einheit": 5}))

    def test_new_and_changed(self):
        """Artikelnummer geht vor Bezeichnung; der eigene Name und was in der Datei fehlt bleiben."""
        old = [entry(artikelnr="A1", bezeichnung="Mein Blech 3 mm"), entry(id=2, bezeichnung="Rohr 40x40x3", einheit="m", preis=9), entry(id=3, bezeichnung="Fehlt in der Datei")]
        out = compare(table(["Artikelnummer", "Bezeichnung", "Preis", "Einheit"], [" a1 ", "Blech roh", 1.5, "kg"], ["R7", "rohr 40X40x3", 9, "m"], ["N1", "Blech 1.4301 2 mm", "4,20", "kg"]), old)
        self.assertEqual([(g["id"], g["nachher"]) for g in out["geaendert"]], [(1, {"preis": 1.5, "einheit": "kg", "stand": "2026-03-02"}), (2, {"artikelnr": "R7"})])
        self.assertEqual([n["daten"] for n in out["neu"]], [{"bezeichnung": "Blech 1.4301 2 mm", "gruppe": "CNS", "artikelnr": "N1", "lieferant": "Händler", "einheit": "kg",
                                                              "stand": "2026-03-02", "bemerkung": "", "preis": 4.2}])

    def test_other_supplier_is_another_material(self):
        """Dasselbe Material bei einem anderen Lieferanten bleibt unberührt."""
        out = compare(table(["Material", "Preis"], ["Blech S235 3 mm", 2]), [entry(lieferant="Anderer")])
        self.assertEqual((len(out["neu"]), out["geaendert"]), (1, []))

    def test_price_units(self):
        """Preis pro 100 kg, pro 100 Stück, pro Tonne und Einheit aus der Überschrift."""
        out = compare(table(["Bezeichnung", "Preis", "Preis pro", "ME"], ["Blech", 145, 100, "KG"], ["Schraube M8", 18, 100, "Stk"], ["Träger", 1200, 1000, "kg"], ["Profil", 90, 10, "100 kg"]))
        self.assertEqual([(n["daten"]["preis"], n["daten"]["einheit"]) for n in out["neu"]], [(145, "100 kg"), (0.18, "Stk"), (1200, "t"), (90, "t")])
        out = compare(table(["Bezeichnung", "Preis CHF/100 kg"], ["Blech", 145]))
        self.assertEqual(out["neu"][0]["daten"]["einheit"], "100 kg")

    def test_without_unit(self):
        """Steht keine Einheit in der Datei, behält vorhandenes Material seine, neues bekommt die gewählte."""
        out = compare(table(["Bezeichnung", "Preis"], ["Blech S235 3 mm", 1.5], ["Neu", 7]), [entry(einheit="m")], unit_name="Stk")
        self.assertEqual((out["geaendert"][0]["nachher"]["einheit"], out["neu"][0]["daten"]["einheit"]), ("m", "Stk"))

    def test_warns(self):
        """Stark abweichende Preise und andere Einheiten fallen auf, kg gegen 100 kg wird umgerechnet."""
        rows = lambda price, unit: table(["Bezeichnung", "Preis", "Einheit"], ["Blech S235 3 mm", price, unit])
        for price, unit, warning in ((1.5, "kg", None), (150, "100 kg", None), (150, "kg", "grosser Unterschied"), (1.4, "100 kg", "grosser Unterschied"), (1.5, "m", "andere Einheit")):
            self.assertEqual(compare(rows(price, unit), [entry()])["geaendert"][0].get("achtung"), warning, (price, unit))
        self.assertEqual(compare(rows(1.4, "kg"), [entry()])["gleich"], 1)
        self.assertEqual(len(compare(table(["Bezeichnung", "Rabatt", "Preis EUR inkl. MWST"], ["x", 5, 1]))["hinweise"]), 3)

    def test_left_out(self):
        """Unklare Zeilen werden ausgelassen und mit Grund genannt, nie geraten."""
        out = compare(table(["Bezeichnung", "Preis", "Einheit"], ["Bleche"], ["A", "auf Anfrage", "kg"], ["B", 0, "kg"], ["C", 2, "Rolle"], ["", 5, "kg"], ["D", 1, "kg"], ["D", 1, "kg"], ["D", 2, "kg"]))
        self.assertEqual([n["daten"]["bezeichnung"] for n in out["neu"]], ["D"])
        self.assertEqual([a["zeile"] for a in out["ausgelassen"]], [2, 3, 4, 5, 6, 9])
        self.assertEqual(len(compare(table(["Bezeichnung", "Preis"], ["Blech S235 3 mm", 2]), [entry(artikelnr="1"), entry(id=2, artikelnr="2")])["ausgelassen"]), 1)

    def test_same_name_different_numbers(self):
        """Gleiche Bezeichnung mit verschiedenen Artikelnummern sind verschiedene Artikel."""
        out = compare(table(["Artikelnummer", "Bezeichnung", "Abmessung", "Preis"], [100, "Rohr", "40x40", 5], [101, "Rohr", "50x50", 6], [102, "Rohr", "50x50", 7]))
        self.assertEqual([(n["daten"]["artikelnr"], n["daten"]["bezeichnung"]) for n in out["neu"]], [("100", "Rohr 40x40"), ("101", "Rohr 50x50"), ("102", "Rohr 50x50")])


    def test_grade_belongs_to_name(self):
        """Die Stahlsorte aus einer eigenen Spalte steht im Namen, eine gewöhnliche Gruppe nicht."""
        out = compare(table(["Bezeichnung", "Werkstoff", "Abmessung", "Preis"], ["Blech", "1.4301", "2 mm", 5], ["Blech", "1.4571", "2 mm", 7], ["Blech", "Alu", "2 mm", 6]))
        self.assertEqual([(n["daten"]["bezeichnung"], n["daten"]["gruppe"]) for n in out["neu"]], [("Blech 1.4301 2 mm", "CNS"), ("Blech 1.4571 2 mm", "CNS"), ("Blech 2 mm", "Alu")])


    def test_steel_with_suffix(self):
        """S235JR ist Stahl; als Rohrtext gilt die Zahl darin nicht als Länge, und S355MC bekommt nicht den Preis von S235."""
        self.assertEqual((mi.group("S235JR", GROUPS), mi.group("S355MC", GROUPS)), ("Stahl", "Stahl"))
        piece = materialkosten.read_pieces("Rohr S235JR 40x40x3 2500 mm")[0]
        self.assertEqual((piece["art"], piece["laenge"]), ("Stahl", 2500))
        item = {"id": 1, "bezeichnung": "Rohr S235 40x40x3", "gruppe": "Stahl", "lieferant": "", "preis": 10, "einheit": "m", "stand": ""}
        self.assertEqual([len(materialkosten.prices(p, [item])) for p in materialkosten.read_pieces("Rohr S235JR 40x40x3 2500 mm\nRohr S355MC 40x40x3 2500 mm")], [1, 0])


class Importing(AppTest):
    def send(self, name, data, client=None, **options):
        return (client or self.admin).request("POST", "/api/materials/import", {"name": name, "datei": base64.b64encode(data).decode(), **options})

    def test_preview_then_take_over(self):
        """Die Vorschau speichert nichts, «Übernehmen» schon, mit altem und neuem Preis im Protokoll."""
        client = self.person("Carla", ACCOUNTING)
        self.ok(self.admin, "POST", "/api/materials", {"bezeichnung": "Blech S235 3 mm", "gruppe": "Stahl", "lieferant": "Händler", "einheit": "kg", "preis": 1.4, "bemerkung": "bleibt"})
        file = "Bezeichnung;Artikelnummer;Preis;Einheit\nBlech S235 3 mm;B3;1.55;kg\nRohr 40x40x3;R4;12;m\n".encode()
        status, shown = self.send("preise.csv", file, client, lieferant="Händler")
        self.assertEqual((status, len(shown["neu"]), len(shown["geaendert"])), (200, 1, 1), shown)
        self.assertEqual(len(self.ok(client, "GET", "/api/materials")), 1)
        self.assertEqual(self.send("preise.csv", file, client, lieferant="Händler", uebernehmen=shown["pruefzahl"]), (200, {"ok": True, "neu": 1, "geaendert": 1}))
        self.assertEqual([(m["bezeichnung"], m["preis"], m["artikelnr"], m["bemerkung"]) for m in self.ok(client, "GET", "/api/materials")],
                         [("Blech S235 3 mm", 1.55, "B3", "bleibt"), ("Rohr 40x40x3", 12, "R4", "")])
        entry = self.ok(self.admin, "GET", "/api/log")[0]
        self.assertEqual((entry["login"], entry["target"]), ("carla", "preise.csv"))
        self.assertIn('"preis": {"vorher": 1.4, "nachher": 1.55}', entry["detail"])
        self.assertEqual(self.send("preise.csv", file, client, lieferant="Händler")[1]["gleich"], 2)

    def test_changed_in_between(self):
        """Ändert jemand die Liste nach der Vorschau, wird nichts übernommen."""
        file = b"Bezeichnung;Preis\nBlech;2\n"
        mark = self.send("a.csv", file, lieferant="Händler")[1]["pruefzahl"]
        self.ok(self.admin, "POST", "/api/materials", {"bezeichnung": "Blech", "gruppe": "Stahl", "lieferant": "Händler", "einheit": "kg", "preis": 1})
        self.assertEqual(self.send("a.csv", file, lieferant="Händler", uebernehmen=mark)[0], 409)
        self.assertEqual([m["preis"] for m in self.ok(self.admin, "GET", "/api/materials")], [1])

    def test_own_list_as_excel(self):
        """Die heruntergeladene Liste lässt sich unverändert wieder einlesen, auch die leere Vorlage."""
        self.assertEqual(self.send("Material.xlsx", self.ok(self.admin, "GET", "/api/materials.xlsx"))[1]["neu"], [])
        self.ok(self.admin, "POST", "/api/materials", {"bezeichnung": "Blech & <Rest> 1'000 mm", "gruppe": "Alu", "lieferant": "Händler", "artikelnr": "0012", "einheit": "100 kg", "preis": 145.25, "bemerkung": "gut"})
        answer = self.send("Material.xlsx", self.ok(self.admin, "GET", "/api/materials.xlsx"))[1]
        self.assertEqual((answer["gleich"], answer["neu"], answer["geaendert"], answer["ausgelassen"]), (1, [], [], []))

    def test_asks_for_what_is_missing(self):
        """Ohne erkannte Spalten oder Lieferant wird nachgefragt; die Auswahl von Hand gilt."""
        file = b"Was;Wieviel\nBlech;2\n"
        self.assertIn("Bezeichnung und Preis", self.send("a.csv", file)[1]["fehlt"])
        columns = {"bezeichnung": 0, "preis": 1}
        self.assertIn("Lieferant", self.send("a.csv", file, spalten=columns)[1]["fehlt"])
        self.assertEqual(self.send("a.csv", file, spalten=columns, uebernehmen="x")[0], 400)
        self.assertEqual(len(self.send("a.csv", file, spalten=columns, lieferant="Händler")[1]["neu"]), 1)

    def test_bad_requests(self):
        """Unsinnige Angaben werden abgelehnt, ohne Störung zu melden."""
        for options in ({"blatt": 5}, {"kopf": "x"}, {"spalten": {"fremd": 1}}, {"spalten": {"preis": -1}}, {"einheit": "Rolle"}, {"stand": "gestern"}, {"lieferant": 5}):
            self.assertEqual(self.send("a.csv", b"Material;Preis\nx;1\n", **options)[0], 400, options)
        self.refused(400, self.admin, "POST", "/api/materials/import", {"name": "a.csv", "datei": "???"})
        self.refused(400, self.admin, "POST", "/api/materials/import", {})


class Abbreviations(AppTest):
    def test_writes_out(self):
        """Nur ganze Wörter, Gross/klein egal, auch direkt neben einer Zahl."""
        expand = materialkosten.expander([{"kurz": "VKR", "lang": "Vierkantrohr"}, {"kurz": "VK", "lang": "Vierkant"}])
        for text, value in (("VKR 40x40x3", "Vierkantrohr 40x40x3"), ("2 vkr40x40", "2 Vierkantrohr 40x40"), ("VK-Stahl", "Vierkant-Stahl"), ("VKRX", "VKRX"), ("Vierkantrohr", "Vierkantrohr")):
            self.assertEqual(expand(text), value)

    def test_checks(self):
        """Einheiten, Leeres, Doppeltes und Abkürzungen in der eigenen Bedeutung gehen nicht."""
        for items in (None, ["VKR"], [{"kurz": "mm", "lang": "Meter"}], [{"kurz": "Stk", "lang": "Stange"}], [{"kurz": "V", "lang": "Vierkant"}], [{"kurz": "40", "lang": "Rohr"}], [{"kurz": "VKR", "lang": ""}],
                      [{"kurz": "Rohr", "lang": "Rohr rund"}], [{"kurz": "VKR", "lang": "Rohr"}, {"kurz": "vkr", "lang": "Winkel"}]):
            self.refused(400, self.admin, "PUT", "/api/abkuerzungen", {"abkuerzungen": items})
        self.assertEqual(self.ok(self.admin, "GET", "/api/abkuerzungen"), [{"kurz": "VKR", "lang": "Vierkantrohr"}])

    def test_import_and_list(self):
        """«VKR» in der Datei ist dasselbe wie «Vierkantrohr» in der App, auch beim Erfassen von Hand."""
        tube = {"bezeichnung": "Vierkantrohr 40x40x3", "gruppe": "Stahl", "lieferant": "Händler", "einheit": "m", "preis": 9}
        self.ok(self.admin, "POST", "/api/materials", tube)
        self.refused(400, self.admin, "POST", "/api/materials", tube | {"bezeichnung": "VKR 40 x 40 × 3"})
        file = {"name": "a.csv", "datei": base64.b64encode("Bezeichnung;Preis\nVKR 40 x 40 x 3;10\n".encode()).decode(), "lieferant": "Händler"}
        shown = self.ok(self.admin, "POST", "/api/materials/import", file)
        self.assertEqual((shown["neu"], [g["vorher"]["bezeichnung"] for g in shown["geaendert"]]), ([], ["Vierkantrohr 40x40x3"]))
        # A later abbreviation that makes two entries the same does not stop a new price.
        other = self.ok(self.admin, "POST", "/api/materials", tube | {"bezeichnung": "QR 40x40x3"})["id"]
        self.ok(self.admin, "PUT", "/api/abkuerzungen", {"abkuerzungen": [{"kurz": "QR", "lang": "Vierkantrohr"}]})
        self.ok(self.admin, "PATCH", f"/api/materials/{other}", tube | {"bezeichnung": "QR 40x40x3", "preis": 11})

    def test_material_costs(self):
        """Der Text der Werkstatt findet den Preis über die Abkürzung; ein schon gefundener Preis bleibt beim Auftrag."""
        self.ok(self.admin, "POST", "/api/materials", {"bezeichnung": "Vierkantrohr 40x40x3", "gruppe": "Stahl", "lieferant": "Händler", "einheit": "m", "preis": 10})
        oid = self.new_order(["saegen"])
        self.ok(self.admin, "POST", f"/api/orders/{oid}/material", {"station": "saegen", "arten": ["Stahl"], "text": "VKR 40x40x3 2500 mm, 2 Stk"})
        piece = self.order(oid)["materialkosten"]["saegen"][0]
        self.assertEqual((piece["text"], piece["preis"]["kosten"]), ("VKR 40x40x3 2500 mm, 2 Stk", 50))
