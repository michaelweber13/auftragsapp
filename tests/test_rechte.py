"""Wer darf was? Entspricht der Rechte-Tabelle in ANLEITUNG.md, Abschnitt 4. Dazu Anmeldung und Sitzungen."""
import sqlite3

from tests.helpers import ACCOUNTING, ADMIN, OFFICE, PASSWORD, SHOP, STORAGE, AppTest, server

EVERYBODY = {ADMIN, OFFICE, SHOP, ACCOUNTING}
OFFER, MATERIAL = {"kunde": "Muster AG"}, {"bezeichnung": "Blech 3 mm", "gruppe": "Stahl", "einheit": "kg"}
LABEL = {"breite": 62, "hoehe": 100}
AUTOMATION = {"aktiv": False, "weiter": True, "feierabend": [""] * 7, "pausen": []}

# (what, who may, method, address, content). {open}, {done}, {deleted} … are filled in with fresh examples for every role.
RIGHTS = [
    ("Aufträge sehen", EVERYBODY, "GET", "/api/orders", None),
    ("Notiz hinzufügen", EVERYBODY, "POST", "/api/orders/{open}/notiz", {"text": "Hallo"}),
    ("Buchen", {ADMIN, OFFICE, SHOP}, "POST", "/api/orders/{open}/book", {"station": "lasern", "action": "start"}),
    ("Lagerort erfassen", {ADMIN, OFFICE, SHOP}, "POST", "/api/orders/{done}/storage", {"lager": STORAGE}),
    ("Verwendetes Material erfassen", {ADMIN, OFFICE, SHOP}, "POST", "/api/orders/{open}/material", {"station": "saegen", "text": "Rohr"}),
    ("Angebotsnummer Verzinkerei", {ADMIN, OFFICE, SHOP}, "POST", "/api/orders/{open}/verzinkerei", {"offerte": "V-1"}),
    ("Zum Verzinker schicken", {ADMIN, OFFICE, SHOP}, "POST", "/api/orders/{open}/versand", {"station": "verzinken", "versand": "2026-03-02"}),
    ("Ausgeliefert melden", {ADMIN, OFFICE, SHOP}, "POST", "/api/orders/{done}/delivered", {"ausgeliefert": True}),
    ("Auftrag erfassen", {ADMIN, OFFICE}, "PUT", "/api/orders/{new}", {"kunde": "Muster AG", "route": ["lasern"]}),
    ("Auftrag ändern", {ADMIN, OFFICE}, "PATCH", "/api/orders/{open}", {"beschrieb": "Neu"}),
    ("Auftrag löschen", {ADMIN, OFFICE}, "DELETE", "/api/orders/{open}", {}),
    ("Papierkorb ansehen", {ADMIN, OFFICE}, "GET", "/api/deleted", None),
    ("Auftrag wiederherstellen", {ADMIN, OFFICE}, "POST", "/api/orders/{deleted}/restore", {}),
    ("Transport planen", {ADMIN, OFFICE}, "POST", "/api/orders/{open}/transport", {"datum": "2026-03-05"}),
    ("Transportreihenfolge", {ADMIN, OFFICE}, "POST", "/api/transport-reihenfolge", {"ids": ["{open}"]}),
    ("Offerten ansehen", {ADMIN, OFFICE, ACCOUNTING}, "GET", "/api/offers", None),
    ("Offerte schreiben", {ADMIN, OFFICE}, "POST", "/api/offers", OFFER),
    ("Offerte ändern", {ADMIN, OFFICE}, "PATCH", "/api/offers/{offer}", OFFER),
    ("Auftragsbestätigungen ansehen", {ADMIN, OFFICE, ACCOUNTING}, "GET", "/api/confirmations", None),
    ("Auftragsbestätigung schreiben", {ADMIN, OFFICE, ACCOUNTING}, "POST", "/api/confirmations", OFFER),
    ("Auftragsbestätigung ändern", {ADMIN, OFFICE, ACCOUNTING}, "PATCH", "/api/confirmations/{confirmation}", OFFER),
    ("Materialverzeichnis ansehen", {ADMIN, OFFICE, ACCOUNTING}, "GET", "/api/materials", None),
    ("Materialpreis erfassen", {ADMIN, OFFICE, ACCOUNTING}, "POST", "/api/materials", MATERIAL | {"bezeichnung": "Neu"}),
    ("Materialpreis ändern", {ADMIN, OFFICE, ACCOUNTING}, "PATCH", "/api/materials/{material}", MATERIAL),
    ("Materialliste als Excel", {ADMIN, OFFICE, ACCOUNTING}, "GET", "/api/materials.xlsx", None),
    ("Materialpreise aus Datei", {ADMIN, OFFICE, ACCOUNTING}, "POST", "/api/materials/import", {"name": "a.csv", "datei": "TWF0ZXJpYWw7UHJlaXMKQmxlY2g7Mw=="}),
    ("Abkürzungen ansehen", {ADMIN, OFFICE, ACCOUNTING}, "GET", "/api/abkuerzungen", None),
    ("Abkürzungen ändern", {ADMIN, OFFICE, ACCOUNTING}, "PUT", "/api/abkuerzungen", {"abkuerzungen": [{"kurz": "VKR", "lang": "Vierkantrohr"}]}),
    ("Materialpreis löschen", {ADMIN, OFFICE}, "DELETE", "/api/materials/{material}", {}),
    ("Kunden ansehen", {ADMIN, OFFICE, ACCOUNTING}, "GET", "/api/customers", None),
    ("Kunde erfassen", {ADMIN, OFFICE}, "POST", "/api/customers", {"name": "Neukunde"}),
    ("Kunde ändern", {ADMIN, OFFICE}, "PATCH", "/api/customers/1", {"adresse": "Weg 1"}),
    ("Nachkalkulation ansehen", {ADMIN, OFFICE, ACCOUNTING}, "GET", "/api/nachkalkulation", None),
    ("Nachkalkulation speichern", {ADMIN, OFFICE, ACCOUNTING}, "PUT", "/api/orders/{done}/nachkalkulation", {"material": 100}),
    ("Stunden nachtragen", {ADMIN, OFFICE, ACCOUNTING}, "POST", "/api/orders/{done}/zeit", {"station": "lasern", "name": "Anna", "minuten": 30, "grund": "Vergessen"}),
    ("Material nachtragen", {ADMIN, OFFICE, ACCOUNTING}, "POST", "/api/orders/{done}/stueck", {"text": "Schrauben", "betrag": 5}),
    ("Stundenansätze ansehen", {ADMIN, OFFICE, ACCOUNTING}, "GET", "/api/ansaetze", None),
    ("Stundenansätze ändern", {ADMIN, ACCOUNTING}, "PUT", "/api/ansaetze", {"allgemein": 95}),
    ("Zeiten ansehen", {ADMIN, ACCOUNTING}, "GET", "/api/times", None),
    ("Zeiten als CSV", {ADMIN, ACCOUNTING}, "GET", "/api/times.csv", None),
    ("Zeiten als Excel", {ADMIN, ACCOUNTING}, "GET", "/api/orders/{done}/times.xlsx", None),
    ("Zeit korrigieren", {ADMIN, OFFICE, ACCOUNTING}, "PATCH", "/api/times/{time}", {"minuten": 42, "grund": "Vergessen"}),
    ("Protokoll ansehen", {ADMIN}, "GET", "/api/log", None),
    ("Protokoll als CSV", {ADMIN}, "GET", "/api/log.csv", None),
    ("Benutzer ansehen", {ADMIN, ACCOUNTING}, "GET", "/api/users", None),
    ("Benutzer erstellen", {ADMIN, ACCOUNTING}, "POST", "/api/users", {"name": "Neu", "role": SHOP, "password": PASSWORD}),
    ("Admin erstellen", {ADMIN}, "POST", "/api/users", {"name": "Neu", "role": ADMIN, "password": PASSWORD}),
    ("Benutzer ändern", {ADMIN}, "PATCH", "/api/users/{user}", {"role": ADMIN}),
    ("Einstellungen ansehen", {ADMIN}, "GET", "/api/settings", None),
    ("Automatik einstellen", {ADMIN}, "PUT", "/api/settings/automatik", AUTOMATION),
    ("Etikett einstellen", {ADMIN}, "PUT", "/api/settings/etikett", LABEL),
]


def fill(value, examples):
    if isinstance(value, str):
        return value.format(**examples)
    if isinstance(value, list):
        return [fill(v, examples) for v in value]
    return {k: fill(v, examples) for k, v in value.items()} if isinstance(value, dict) else value


class Rights(AppTest):
    def examples(self):
        done, deleted = self.finished_order(), self.new_order()
        time = self.times()[-1]["entry"]
        self.ok(self.admin, "DELETE", f"/api/orders/{deleted}")
        with server.database() as con:
            con.execute("DELETE FROM materials")
            con.execute("DELETE FROM users WHERE name IN ('Zoe','Neu')")
            con.execute("DELETE FROM customers WHERE name='Neukunde'")
        self.add_user("Zoe", SHOP)
        return {"open": self.new_order(["lasern", "saegen", "verzinken"]), "done": done, "deleted": deleted, "time": time, "new": f"a-neu{done[-5:]}",
                "offer": self.ok(self.admin, "POST", "/api/offers", OFFER)["id"],
                "confirmation": self.ok(self.admin, "POST", "/api/confirmations", OFFER)["id"],
                "material": self.ok(self.admin, "POST", "/api/materials", MATERIAL)["id"],
                "user": next(u["id"] for u in self.ok(self.admin, "GET", "/api/users") if u["name"] == "Zoe")}

    def check_role(self, role):
        client = self.person("Testperson", role)
        for what, who, method, path, body in RIGHTS:
            with self.subTest(what, rolle=role):
                examples = self.examples()
                status, answer = client.request(method, fill(path, examples), fill(body, examples))
                self.assertEqual(status, 200 if role in who else 403, answer)

    def test_admin(self):
        """Rechte-Tabelle: Admin."""
        self.check_role(ADMIN)

    def test_office(self):
        """Rechte-Tabelle: Büro."""
        self.check_role(OFFICE)

    def test_shop(self):
        """Rechte-Tabelle: Werkstatt."""
        self.check_role(SHOP)

    def test_accounting(self):
        """Rechte-Tabelle: Buchhaltung."""
        self.check_role(ACCOUNTING)

    def test_not_signed_in(self):
        """Ohne Anmeldung ist gar nichts erreichbar."""
        examples = self.examples()
        for what, _, method, path, body in RIGHTS:
            with self.subTest(what):
                self.refused(401, self.client(), method, fill(path, examples), fill(body, examples))

    def test_shop_does_not_see_office_data(self):
        """Transport und Nachkalkulation werden der Werkstatt gar nicht erst geschickt."""
        oid = self.finished_order()
        self.ok(self.admin, "POST", f"/api/orders/{oid}/transport", {"datum": "2026-03-05"})
        self.ok(self.admin, "PUT", f"/api/orders/{oid}/nachkalkulation", {"betrag": 5000})
        secret = {"transport", "nachkalkulation"}
        self.assertEqual(secret & self.order(oid, self.person("Beat", OFFICE)).keys(), secret)
        self.assertEqual(secret & self.order(oid, self.person("Walter", SHOP)).keys(), set())

    def test_shop_dates_of_other_companies(self):
        """Termin und Versanddatum beim Verzinker sieht in der Werkstatt nur, wer dort buchen darf."""
        oid = self.new_order(["verzinken"], verzinken_termin="2026-03-04")
        self.ok(self.admin, "POST", f"/api/orders/{oid}/versand", {"versand": "2026-03-02", "erwartet": "2026-03-10"})
        inside = self.order(oid, self.person("Walter", SHOP, station="lasern", locked=True))
        self.assertNotIn("verzinken_termin", inside)
        self.assertEqual(inside["verzinker"], {"versand": "", "erwartet": ""})
        shipping = self.order(oid, self.person("Vera", SHOP, station="verzinken", locked=True))
        self.assertEqual((shipping["verzinken_termin"], shipping["verzinker"]["versand"]), ("2026-03-04", "2026-03-02"))

    def test_fixed_stations(self):
        """Wer fest zugeteilt ist, bucht nur an seinen Stationen."""
        oid = self.new_order(["lasern", "kanten", "saegen"])
        client = self.person("Walter", SHOP, stations=["lasern", "kanten"], locked=True)
        self.book(oid, "start", "lasern", client)
        self.book(oid, "start", "kanten", client)
        self.refused(403, client, "POST", f"/api/orders/{oid}/book", {"station": "saegen", "action": "start"})
        self.assertNotIn("saegen", self.order(oid)["st"])

    def test_accounting_sees_only_finished_times(self):
        """Die Buchhaltung sieht nur Zeiten von fertigen Aufträgen, auch wenn sie nach laufenden fragt."""
        running = self.new_order()
        self.book(running, "start")
        done, client = self.finished_order(), self.person("Carla", ACCOUNTING)
        self.assertEqual({t["id"] for t in self.times()}, {running, done})
        self.assertEqual({t["id"] for t in self.times(client)}, {done})
        self.assertEqual({t["id"] for t in self.ok(client, "GET", "/api/times?status=laufend")}, {done})

    def test_accounting_creates_users(self):
        """Die Buchhaltung legt Benutzer an (steht im Protokoll), aber keinen Admin, und ändert keine bestehenden."""
        client = self.person("Carla", ACCOUNTING)
        self.ok(client, "POST", "/api/users", {"name": "Neu", "role": SHOP, "password": PASSWORD, "station": "lasern", "locked": True})
        self.refused(403, client, "POST", "/api/users", {"name": "Chef", "role": ADMIN, "password": PASSWORD})
        users = {u["name"]: u for u in self.ok(client, "GET", "/api/users")}
        self.assertNotIn("Chef", users)
        self.assertEqual((users["Neu"]["role"], users["Neu"]["stations"]), (SHOP, ["lasern"]))
        for name in ("Neu", "Carla", "Anna"):
            for change in ({"role": ADMIN}, {"password": PASSWORD}, {"active": False}, {"station": "kanten"}):
                self.refused(403, client, "PATCH", f"/api/users/{users[name]['id']}", change)
        self.assertIn(("carla", "Neu"), [(e["login"], e["target"]) for e in self.ok(self.admin, "GET", "/api/log") if e["action"] == "Benutzer erstellt"])

    def test_admin_cannot_lock_themselves_out(self):
        """Der Admin kann sich nicht selber sperren oder die Rolle wegnehmen."""
        me = next(u["id"] for u in self.ok(self.admin, "GET", "/api/users") if u["name"] == "Anna")
        for change in ({"active": False}, {"role": SHOP}):
            self.refused(400, self.admin, "PATCH", f"/api/users/{me}", change)


class SigningIn(AppTest):
    def test_wrong_password(self):
        """Falsches Passwort oder unbekannter Name: keine Anmeldung, aber ein Eintrag im Protokoll."""
        client = self.client()
        self.assertEqual([client.login("Anna", "falsch"), client.login("Niemand")], [401, 401])
        self.refused(401, client, "GET", "/api/me")
        self.assertEqual([r["login"] for r in self.ok(self.admin, "GET", "/api/log") if r["action"] == "Anmeldung fehlgeschlagen"], ["niemand", "anna"])

    def test_locked_after_five_attempts(self):
        """Nach 5 Fehlversuchen ist der Name 15 Minuten gesperrt, auch mit richtigem Passwort."""
        client = self.client()
        self.assertEqual([client.login("Anna", "falsch") for _ in range(5)], [401] * 5)
        self.assertEqual(client.login("Anna"), 429)
        self.now += 14 * 60
        self.assertEqual(client.login("Anna"), 429)
        self.now += 2 * 60
        self.assertEqual(client.login("Anna"), 200)

    def test_session_ends_after_12_hours(self):
        """Eine Anmeldung gilt 12 Stunden."""
        self.now += 12 * 3600 - 60
        self.ok(self.admin, "GET", "/api/me")
        self.now += 120
        self.refused(401, self.admin, "GET", "/api/me")

    def test_logout(self):
        """Nach dem Abmelden ist die alte Sitzung ungültig."""
        old = self.admin.cookie
        self.ok(self.admin, "POST", "/api/logout", {})
        self.admin.cookie = old
        self.refused(401, self.admin, "GET", "/api/me")

    def test_blocked_user_is_out_at_once(self):
        """Wird ein Benutzer gesperrt, ist er sofort draussen und kommt nicht mehr hinein."""
        client = self.person("Walter", SHOP)
        walter = next(u["id"] for u in self.ok(self.admin, "GET", "/api/users") if u["name"] == "Walter")
        self.ok(self.admin, "PATCH", f"/api/users/{walter}", {"active": False})
        self.refused(401, client, "GET", "/api/orders")
        self.assertEqual(client.login("Walter"), 401)

    def test_first_password_must_be_changed(self):
        """Mit dem Einmal-Passwort geht nichts, bis ein eigenes gesetzt ist."""
        self.ok(self.admin, "POST", "/api/users", {"name": "Neu", "role": OFFICE, "password": PASSWORD})
        client = self.client()
        client.login("Neu")
        self.refused(403, client, "GET", "/api/orders")
        self.refused(400, client, "POST", "/api/password", {"old": PASSWORD, "new": "zu kurz"})
        self.ok(client, "POST", "/api/password", {"old": PASSWORD, "new": "Mein eigenes Passwort"})
        self.assertEqual(client.login("Neu", "Mein eigenes Passwort"), 200)
        self.ok(client, "GET", "/api/orders")

    def test_foreign_website(self):
        """Anfragen von fremden Webseiten (ohne den Zusatz der App) werden abgelehnt."""
        status, _ = self.admin.request("POST", "/api/customers", {"name": "Fremd"}, {"Cookie": self.admin.cookie})
        self.assertEqual(status, 403)
        self.assertEqual(self.ok(self.admin, "GET", "/api/customers"), [])

    def test_no_secrets_in_user_list(self):
        """Die Benutzerliste enthält keine Passwort-Daten."""
        self.assertEqual({"hash", "salt", "password"} & self.ok(self.admin, "GET", "/api/users")[0].keys(), set())

    def test_log_cannot_be_changed(self):
        """Das Protokoll lässt sich auch direkt in der Datenbank weder ändern noch löschen."""
        for command in ("UPDATE log SET login='x'", "DELETE FROM log"):
            with self.assertRaises(sqlite3.IntegrityError), server.database() as con:
                con.execute(command)
