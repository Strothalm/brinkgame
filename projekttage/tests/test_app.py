import os
import re
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import app as modul  # noqa: E402

PW = "ein-langes-passwort"
ENV = {"SCHUL_DOMAINS": "schule.example", "KLASSEN": "5a,10b", "SECRET_KEY": "x" * 40}


class Basis(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.app = modul.create_app({**ENV, "DATENBANK": self.tmp.name + "/t.db"}, testmodus=True)
        self.pfad = self.app.config["DATENBANK"]
        modul.admin_anlegen(self.pfad, "chef@schule.example", PW)
        self.sql("INSERT INTO projekte(titel,kurz,beschreibung,leitung,ort,mitbringen,plaetze) "
                 "VALUES " + ",".join(f"('P{i}','k','b','L','','',9)" for i in range(1, 7)))

    def sql(self, text, *werte):
        con = modul.verbinden(self.pfad)
        try:
            return con.execute(text, werte).fetchall()
        finally:
            con.close()

    def post(self, c, url, **daten):
        with c.session_transaction() as s:
            s.setdefault("csrf", "tok")
            daten["csrf"] = s["csrf"]
        return c.post(url, data=daten)

    def schueler(self, email="mia@schule.example", name="Mia Kurz", klasse="5a"):
        c = self.app.test_client()
        self.post(c, "/anmelden", email=email)
        self.post(c, "/code", code=self.app.config["TESTMAILS"][-1][1])
        self.post(c, "/profil", name=name, klasse=klasse)
        return c

    def admin(self):
        c = self.app.test_client()
        self.post(c, "/admin/anmelden", email="chef@schule.example", passwort=PW)
        self.post(c, "/code", code=self.app.config["TESTMAILS"][-1][1])
        return c


class Anmeldung(Basis):
    def test_nur_schuladressen(self):
        for email in ("a@gmail.com", "a@schule.example.evil.com", "a@sub.schule.example", "a+2@schule.example",
                      "a@schule.example\nBcc: b@x.de", "a@evil.com@schule.example", ""):
            r = self.post(self.app.test_client(), "/anmelden", email=email)
            self.assertEqual(r.status_code, 200, email)
        self.assertEqual(self.app.config["TESTMAILS"], [])

    def test_code_einmalig_begrenzt_und_browsergebunden(self):
        c, fremd = self.app.test_client(), self.app.test_client()
        self.post(c, "/anmelden", email="mia@schule.example")
        code = self.app.config["TESTMAILS"][-1][1]
        self.post(fremd, "/anmelden", email="tom@schule.example")
        self.assertEqual(self.post(fremd, "/code", code=code).status_code, 200)
        for _ in range(5):
            self.post(c, "/code", code="00000000" if code != "00000000" else "1")
        self.assertEqual(self.post(c, "/code", code=code).status_code, 200)  # nach 5 Versuchen gesperrt
        self.post(c, "/anmelden", email="mia@schule.example")
        with c.session_transaction() as s:
            alt = dict(s)
        code = self.app.config["TESTMAILS"][-1][1]
        self.assertEqual(self.post(c, "/code", code=code).status_code, 302)
        d = self.app.test_client()
        with d.session_transaction() as s:
            s.update(alt)
        self.assertEqual(self.post(d, "/code", code=code).status_code, 200)  # schon benutzt

    def test_code_laeuft_ab(self):
        c = self.app.test_client()
        self.post(c, "/anmelden", email="mia@schule.example")
        self.sql("UPDATE codes SET bis=1")
        self.assertEqual(self.post(c, "/code", code=self.app.config["TESTMAILS"][-1][1]).status_code, 200)

    def test_code_drossel(self):
        c = self.app.test_client()
        for _ in range(8):
            self.post(c, "/anmelden", email="mia@schule.example")
        self.assertEqual(len(self.app.config["TESTMAILS"]), 5)

    def test_admin_braucht_passwort_und_code(self):
        c = self.app.test_client()
        self.post(c, "/admin/anmelden", email="chef@schule.example", passwort="falsch")
        self.assertEqual(self.app.config["TESTMAILS"], [])
        self.post(c, "/admin/anmelden", email="chef@schule.example", passwort=PW)
        self.assertEqual(c.get("/admin").status_code, 302)
        self.assertEqual(self.admin().get("/admin").status_code, 200)

    def test_admin_adresse_als_schueler_gibt_keine_adminrechte(self):
        c = self.schueler("chef@schule.example", "Chef Test")
        self.assertEqual(c.get("/admin").status_code, 302)

    def test_admin_passwort_drossel(self):
        c = self.app.test_client()
        for _ in range(10):
            self.post(c, "/admin/anmelden", email="chef@schule.example", passwort="falsch")
        self.post(c, "/admin/anmelden", email="chef@schule.example", passwort=PW)
        self.assertEqual(self.app.config["TESTMAILS"], [])

    def test_abmelden_macht_altes_cookie_wertlos(self):
        c = self.admin()
        with c.session_transaction() as s:
            alt = dict(s)
        self.post(c, "/abmelden")
        d = self.app.test_client()
        with d.session_transaction() as s:
            s.update(alt)
        self.assertEqual(d.get("/admin").status_code, 302)

    def test_admin_entfernen_beendet_sitzung(self):
        c = self.admin()
        modul.admin_entfernen(self.pfad, "chef@schule.example")
        self.assertEqual(c.get("/admin").status_code, 302)


class Zugriff(Basis):
    def test_jede_route_ist_geschuetzt(self):
        offen = {"login", "code", "logout", "admin_login", "static"}
        for regel in self.app.url_map.iter_rules():
            if regel.endpoint in offen:
                continue
            erwartet = "admin" if regel.rule.startswith("/admin") else "schueler"
            self.assertEqual(getattr(self.app.view_functions[regel.endpoint], "zugriff", None), erwartet, regel.rule)

    def test_schueler_kommt_nicht_in_adminrouten(self):
        c = self.schueler()
        for regel in self.app.url_map.iter_rules():
            if regel.rule.startswith("/admin") and regel.endpoint != "admin_login":
                url = re.sub(r"<[^>]+>", "1", regel.rule)
                r = self.post(c, url, sicher="ja") if "GET" not in regel.methods else c.get(url)
                self.assertEqual((r.status_code, r.location), (302, "/admin/anmelden"), url)
        self.assertEqual(len(self.sql("SELECT * FROM schueler")), 1)

    def test_csrf(self):
        c = self.schueler()
        self.assertEqual(c.post("/projekt/1/waehlen", data={"rang": 1}).status_code, 400)
        self.assertEqual(c.post("/projekt/1/waehlen", data={"rang": 1, "csrf": "ü"}).status_code, 400)

    def test_kopfzeilen(self):
        r = self.app.test_client().get("/anmelden")
        self.assertIn("default-src 'none'", r.headers["Content-Security-Policy"])
        self.assertEqual(r.headers["Cache-Control"], "no-store")

    def test_echtbetrieb_verlangt_einstellungen_und_sichere_cookies(self):
        with self.assertRaises(RuntimeError):
            modul.create_app({**ENV, "DATENBANK": self.pfad})
        app = modul.create_app({**ENV, "DATENBANK": self.pfad, "HOST": "p.schule.example",
                                "SMTP_HOST": "m", "SMTP_VON": "p@schule.example"})
        c = app.test_client()
        r = c.get("/anmelden", base_url="https://p.schule.example")
        self.assertRegex(r.headers["Set-Cookie"], r"^__Host-projekttage=.*Secure; HttpOnly; Path=/; SameSite=Lax")
        self.assertEqual(c.get("/anmelden", base_url="https://evil.example").status_code, 400)


class Wahl(Basis):
    def wahl(self):
        return [tuple(z) for z in self.sql("SELECT rang,projekt_id FROM wahlen ORDER BY rang")]

    def test_waehlen_tauschen_ersetzen(self):
        c = self.schueler()
        for i in range(1, 6):
            self.post(c, f"/projekt/{i}/waehlen", rang=i)
        self.post(c, "/projekt/1/waehlen", rang=3)
        self.assertEqual(self.wahl(), [(1, 3), (2, 2), (3, 1), (4, 4), (5, 5)])
        self.post(c, "/projekt/6/waehlen", rang=1)
        self.post(c, "/projekt/6/waehlen", rang=1)
        self.assertEqual(self.wahl()[0], (1, 6))
        self.assertEqual(self.post(c, "/projekt/1/waehlen", rang=6).status_code, 400)
        self.assertEqual(self.post(c, "/projekt/99/waehlen", rang=1).status_code, 404)
        self.assertIn("Fertig", c.get("/").text)

    def test_nach_schluss_gesperrt(self):
        c = self.schueler()
        self.app.config["ANMELDESCHLUSS"] = modul.datetime(2020, 1, 1, tzinfo=modul.TZ)
        self.assertEqual(self.post(c, "/projekt/1/waehlen", rang=1).status_code, 400)
        self.assertEqual(self.post(c, "/profil", name="An Na", klasse="5a").status_code, 400)

    def test_ungueltiges_profil(self):
        c = self.schueler(name="<script>x</script>")
        self.assertEqual(c.get("/").location, "/profil")
        self.post(c, "/profil", name="Mia Kurz", klasse="99z")
        self.assertEqual(c.get("/").location, "/profil")


class Verwaltung(Basis):
    def setUp(self):
        super().setUp()
        self.mia = self.schueler()
        self.schueler("tom@schule.example", "Tom Ahrens", "10b")
        self.post(self.mia, "/projekt/2/waehlen", rang=1)
        self.a = self.admin()

    def namen(self, abfrage):
        return re.findall(r'/admin/schueler/\d+">([^<]+)', self.a.get("/admin?" + abfrage).text)

    def test_sortieren_und_filtern(self):
        self.assertEqual(self.namen(""), ["Mia Kurz", "Tom Ahrens"])  # 5a vor 10b
        self.assertEqual(self.namen("sort=name"), ["Tom Ahrens", "Mia Kurz"])
        self.assertEqual(self.namen("klasse=10b"), ["Tom Ahrens"])
        self.assertEqual(self.namen("projekt=2&rang=1"), ["Mia Kurz"])
        self.assertEqual(self.namen("projekt=2&rang=2"), [])
        self.assertEqual(self.namen("hinweis=alle"), [])
        self.post(self.a, "/admin/schueler/1/hinweis", art="ungeeignet", projekt=2, notiz="=1+1")
        for h in ("alle", "konflikt", "ungeeignet"):
            self.assertEqual(self.namen("hinweis=" + h), ["Mia Kurz"], h)
        self.assertEqual(self.namen("hinweis=keine"), ["Tom Ahrens"])
        self.assertNotIn("geeignet", self.mia.get("/").text)
        for s in ["email", "geaendert", "hinweise", "quatsch"] + [f"wahl{r}" for r in range(1, 6)]:
            self.assertEqual(len(self.namen("sort=" + s + "&ab=1")), 2)

    def test_export(self):
        self.assertEqual(modul.csv_zelle("=1+1"), "'=1+1")
        self.assertIn("Mia Kurz;5a;mia@schule.example;P2", self.a.get("/admin/export.csv?klasse=5a").text)

    def test_projekt_und_loeschen(self):
        self.post(self.a, "/admin/projekt/neu", titel="<b>Neu</b>", kurz="k", beschreibung="b", leitung="L",
                  plaetze=5, aktiv="ja")
        self.assertIn("&lt;b&gt;Neu", self.mia.get("/").text)
        self.post(self.a, "/admin/projekt/2/loeschen")
        self.assertEqual(len(self.sql("SELECT * FROM projekte WHERE id=2")), 1)  # gewählt, bleibt
        self.post(self.a, "/admin/daten", bestaetigung="nein")
        self.assertEqual(len(self.sql("SELECT * FROM schueler")), 2)
        self.post(self.a, "/admin/daten", bestaetigung="ALLES LÖSCHEN")
        for t in ("schueler", "wahlen", "hinweise"):
            self.assertEqual(self.sql(f"SELECT * FROM {t}"), [])
        self.assertEqual(self.mia.get("/").status_code, 302)


if __name__ == "__main__":
    unittest.main()
