"""Gewicht und Preis aus dem Materialtext. Starten: python -m unittest tests.test_materialkosten"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from materialkosten import prices, read_piece, read_pieces


def item(name, preis=2.0, einheit="kg", gruppe="Stahl", lieferant="", id=1):
    return {"id": id, "bezeichnung": name, "gruppe": gruppe, "preis": preis, "einheit": einheit, "lieferant": lieferant, "stand": "2026-12-01"}


class Lesen(unittest.TestCase):
    def test_lesbar(self):
        for text, masse, stueck in [
            ("Blech 3mm 2000x1300mm", [3, 1300, 2000], None),
            ("Blech 3 mm, 2 Tafeln 1500 × 3000", [3, 1500, 3000], 2),
            ("Blech 3 mm 2000 x 1300 mm, 2 Stück", [3, 1300, 2000], 2),
            ("3x2000x1300", [3, 1300, 2000], None),
            ("2x 2000x1300 3mm", [3, 1300, 2000], 2),
            ("2 x 2000 x 1300 mm, 3 mm", [3, 1300, 2000], 2),
            ("Blech 3mm 2000x1300 4x", [3, 1300, 2000], 4),
            ("Blech 1,5 mm 2'000 * 1'000", [1.5, 1000, 2000], None),
            ("Blech 3mm 2m x 1.3m", [3, 1300, 2000], None),
            ("Blech 3mm 2x1.3m", [3, 1300, 2000], None),
            ("Blech 1.4301 3 2000x1300", None, None),
            ("Blech 3 2000x1300", [3, 1300, 2000], None),
            ("S235 3mm 200cm x 130cm", [3, 1300, 2000], None),
            ("Stk: 3 Blech 3mm 2000x1300", [3, 1300, 2000], 3),
        ]:
            with self.subTest(text):
                p = read_piece(text, ["Stahl"])
                self.assertEqual((p.get("masse"), p.get("stueck")), (masse, stueck), p)

    def test_rohre_und_stangen(self):
        for text, masse, laenge, stueck in [
            ("Rohr 40x40x3 2500 mm", [3, 40, 40], 2500, None),
            ("Vierkantrohr 60x40x3 2.5m 4 Stk", [3, 40, 60], 2500, 4),
            ("Rohr 40x40x3 L=2500", [3, 40, 40], 2500, None),
            ("Rohr 40x40x3 2500", [3, 40, 40], 2500, None),
            ("Rohr 40x40x3x2500", [3, 40, 40], 2500, None),
            ("3x Rohr 40x40x3 2500 mm", [3, 40, 40], 2500, 3),
            ("3x 40x40x3 Rohr 2500 mm", [3, 40, 40], 2500, 3),
            ("Rohr 40x40x3 2x2500mm", [3, 40, 40], 2500, 2),
            ("Rohr 40x40 3mm 2500mm", [3, 40, 40], 2500, None),
            ("Rohr S235 40x40x3 6m, 2 Stück", [3, 40, 40], 6000, 2),
            ("Rundrohr Ø48,3x2,6 1200 mm", [2.6, 48.3], 1200, None),
            ("Rohr 48.3x2.6x1200", [2.6, 48.3], 1200, None),
            ("5 Stk. Flachstahl 50x8 2500mm", [8, 50], 2500, 5),
            ("Flachstahl 50x8x2500", [8, 50], 2500, None),
            ("Winkel 50x50x5 1000 mm", [5, 50, 50], 1000, None),
            ("L 50x50x5 1000 mm", [5, 50, 50], 1000, None),
            ("Vierkant 20 500mm", [20, 20], 500, None),
            ("Rundstahl Ø20 500mm", [20], 500, None),
            ("Rundstahl 20 2x500mm", [20], 500, 2),
            ("IPE 200 3m", [200], 3000, None),
            ("HEA120 3000 mm 2 Stk", [120], 3000, 2),
        ]:
            with self.subTest(text):
                p = read_piece(text, ["Stahl"])
                self.assertEqual((p.get("masse"), p.get("laenge"), p.get("stueck")), (masse, laenge, stueck), p)

    def test_nicht_geraten(self):
        for text in ["Blech 3 mm", "2000x1300", "2x 2000x1300", "Rohr 40x40x3", "Rohr 6000 mm", "Rohr 2 Zoll 6000 mm", "IPE 200", "Winkel 50x50x5", "Blech 3mm 2000x1300 für Rohrhalter", "Rohr 40x40x3 2500mm 1200mm",
                     "Rohr 40x40x30 2500mm", "Profil 40x40 2000 mm", "Blech 3mm 2000x1300 und 1000x500",
                     "Blech 3mm 4mm 2000x1300", "Lochblech 3mm 2000x1000", "Rest vom Lager", "Blech 3mm 2x1", "Blech 3mm 2000x1300 2 Stk 3 Tafeln", "Blech 3mm 90000x1300"]:
            with self.subTest(text):
                self.assertIn("fehler", read_piece(text, ["Stahl"]))

    def test_gewicht(self):
        for art, kg in (("Stahl", 61.23), ("CNS", 61.62), ("Alu", 21.06)):
            self.assertAlmostEqual(read_piece("Blech 3mm 2000x1300mm", [art])["kg"], kg)
        self.assertAlmostEqual(read_piece("Blech 3mm 2000x1300mm 2 Stk", ["Stahl"])["kg"], 122.46)

    def test_gewicht_rohre(self):
        for text, kg in (("Rohr 40x40x3 1m", 3.485), ("Rohr 48.3x2.6 1m", 2.930), ("Flachstahl 50x8 1m", 3.14), ("Rundstahl 20 1m", 2.466), ("IPE 200 1m", None)):
            self.assertEqual(read_piece(text, ["Stahl"])["kg"], kg)

    def test_materialart(self):
        self.assertIn("fehler", read_piece("Blech 3mm 2000x1300", []))
        self.assertIn("fehler", read_piece("Blech 3mm 2000x1300", ["Stahl", "Alu"]))
        self.assertEqual(read_piece("Alublech 3mm 2000x1300", ["Stahl", "Alu"])["art"], "Alu")
        self.assertEqual(read_piece("Blech Edelstahl 3mm 2000x1300", [])["art"], "CNS")

    def test_mehrere_zeilen(self):
        p = read_pieces({"arten": ["Stahl"], "text": "Blech 3mm 2000x1300\n2 Stk Blech 5mm 1000x500\n"})
        self.assertEqual([x["masse"][0] for x in p], [3, 5])
        self.assertEqual(read_pieces({"arten": ["Stahl"], "text": ""}), [])


class Preise(unittest.TestCase):
    piece = read_piece("Blech 3mm 2000x1300mm", ["Stahl"])

    def cost(self, *items, piece=None):
        return [p["kosten"] for p in prices(piece or self.piece, items)]

    def test_einheiten(self):
        for einheit, preis, chf in (("kg", 2, 122.46), ("100 kg", 200, 122.46), ("t", 2000, 122.46), ("m²", 50, 130)):
            self.assertEqual(self.cost(item("Blech S235 3 mm", preis, einheit)), [chf])
        self.assertEqual(self.cost(item("Blech 3 mm 2000x1300", 99, "Tafel")), [99])
        self.assertEqual(self.cost(item("Blech 3 mm 2500x1250", 99, "Tafel")), [])
        self.assertEqual(self.cost(item("Blech S235", 50, "m²"), item("Blech 3 mm", 5, "m")), [])

    def test_passt_nicht(self):
        self.assertEqual(self.cost(item("Blech 4 mm"), item("Blech 3 mm", None), item("Blech 3 mm", gruppe="CNS"), item("Rohr 3 mm"), item("Flachstahl 50x3"), item("Lochblech 3 mm")), [])

    def test_rohr_anteilig(self):
        p = read_piece("Rohr 40x40x3 2000 mm, 2 Stück", ["Stahl"])
        cost = lambda *a: self.cost(item(*a), piece=p)
        self.assertEqual(cost("Vierkantrohr 40x40x3", 60, "Stk"), [40])        # 4 m of 6 m
        self.assertEqual(cost("Vierkantrohr 40x40x3 6m", 60, "Stange"), [40])
        self.assertEqual(cost("Rohr 40x40x3 12 m", 60, "Stk"), [20])
        self.assertEqual(cost("Rohr 40x40x3", 10, "m"), [40])
        self.assertEqual(cost("Rohr 40x40x3", 2, "kg"), [27.88])
        for name in ("Rohr 40x40x4", "Rohr 40x30x3", "Rohr", "Rohr 40x3", "Winkel 40x40x3", "Blech 3 mm", "Stahl S235"):
            self.assertEqual(cost(name, 60, "Stk"), [], name)

    def test_genauer_geht_vor(self):
        self.assertEqual(self.cost(item("Blech S235", 1), item("Blech 3 mm", 2)), [122.46])
        self.assertEqual(self.cost(item("Blech S235", 1)), [61.23])

    def test_qualitaet(self):
        p = read_piece("Blech S355 3mm 2000x1300", ["Stahl"])
        self.assertEqual(self.cost(item("Blech S235 3 mm", 1), item("Blech S355 3 mm", 2), piece=p), [122.46])
        cns = read_piece("Blech 1.4301 3mm 2000x1300", ["CNS"])
        self.assertEqual(self.cost(item("Blech 1.4571 3 mm", 1, gruppe="CNS"), item("Blech 1.4301 3 mm", 2, gruppe="CNS"), piece=cns), [123.24])

    def test_mehrere_lieferanten(self):
        self.assertEqual(len(self.cost(item("Blech 3 mm", 1, lieferant="A"), item("Blech 3 mm", 2, lieferant="B"))), 2)


if __name__ == "__main__":
    unittest.main()
