"""Projekttage: Projektwahl mit Anmeldung über die Schul-E-Mail.

Befehle (auf dem Server auszuführen):
  python app.py admin-anlegen <email>     Admin anlegen oder Passwort neu setzen
  python app.py admin-entfernen <email>   Admin löschen und sofort abmelden
  python app.py testserver                Lokaler Testlauf, Codes erscheinen in der Konsole
"""
import getpass
import hashlib
import hmac
import os
import re
import secrets
import smtplib
import sqlite3
import ssl
import sys
import time
from contextlib import contextmanager
from datetime import datetime
from email.message import EmailMessage
from functools import wraps
from zoneinfo import ZoneInfo

from flask import (Flask, Response, abort, current_app, flash, g, redirect,
                   render_template, request, session, url_for)
from werkzeug.datastructures import MultiDict
from werkzeug.exceptions import SecurityError
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.security import check_password_hash, generate_password_hash

from dokumente import csv_datei, pdf_datei
from einteilung import SCHWIERIG_AB, empfehlen, jahrgang

TZ = ZoneInfo("Europe/Berlin")
PLAETZE = 5
CODE_GUELTIG = 10 * 60
CODE_VERSUCHE = 5
SITZUNG = {"schueler": 60 * 60, "admin": 30 * 60}  # Abmeldung nach Inaktivität
SITZUNG_MAX = 8 * 60 * 60
MIN_PASSWORT = 12
HINWEISE = {
    "ungeeignet": "Für Projekt nicht geeignet",
    "ruecksprache": "Rücksprache nötig",
    "betreuung": "Engere Betreuung nötig",
    "sonstiges": "Sonstiges",
}
EMAIL_RE = re.compile(r"[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?@[a-z0-9-]+(?:\.[a-z0-9-]+)+")
NAME_RE = re.compile(r"[^\W\d_](?:[^\W\d_]|[ .'’-]){1,79}")
DUMMY_HASH = generate_password_hash(secrets.token_hex(16))

SCHEMA = """
CREATE TABLE IF NOT EXISTS schueler(
  id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT, klasse TEXT,
  erstellt INTEGER NOT NULL, geaendert INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS admins(
  id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, passwort TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS projekte(
  id INTEGER PRIMARY KEY, titel TEXT NOT NULL, kurz TEXT NOT NULL, beschreibung TEXT NOT NULL,
  leitung TEXT NOT NULL, ort TEXT NOT NULL, mitbringen TEXT NOT NULL,
  plaetze INTEGER NOT NULL, aktiv INTEGER NOT NULL DEFAULT 1,
  schwierigkeit INTEGER NOT NULL DEFAULT 1 CHECK(schwierigkeit BETWEEN 1 AND 5));
CREATE TABLE IF NOT EXISTS wahlen(
  schueler_id INTEGER NOT NULL REFERENCES schueler(id) ON DELETE CASCADE,
  rang INTEGER NOT NULL CHECK(rang BETWEEN 1 AND 5),
  projekt_id INTEGER NOT NULL REFERENCES projekte(id) ON DELETE RESTRICT,
  PRIMARY KEY(schueler_id, rang), UNIQUE(schueler_id, projekt_id));
CREATE TABLE IF NOT EXISTS hinweise(
  id INTEGER PRIMARY KEY,
  schueler_id INTEGER NOT NULL REFERENCES schueler(id) ON DELETE CASCADE,
  projekt_id INTEGER REFERENCES projekte(id) ON DELETE CASCADE,
  art TEXT NOT NULL, notiz TEXT NOT NULL, admin TEXT NOT NULL, erstellt INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS codes(
  id TEXT PRIMARY KEY, art TEXT NOT NULL, email TEXT NOT NULL, hash TEXT NOT NULL,
  versuche INTEGER NOT NULL DEFAULT 0, bis INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sitzungen(
  hash TEXT PRIMARY KEY, art TEXT NOT NULL, konto_id INTEGER NOT NULL,
  erstellt INTEGER NOT NULL, zuletzt INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS drossel(schluessel TEXT NOT NULL, zeit INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS drossel_idx ON drossel(schluessel, zeit);
CREATE TABLE IF NOT EXISTS protokoll(
  id INTEGER PRIMARY KEY, zeit INTEGER NOT NULL, admin TEXT NOT NULL, aktion TEXT NOT NULL);
-- admin ist leer, solange der Platz nur eine Empfehlung des Programms ist
CREATE TABLE IF NOT EXISTS einteilung(
  schueler_id INTEGER PRIMARY KEY REFERENCES schueler(id) ON DELETE CASCADE,
  projekt_id INTEGER REFERENCES projekte(id) ON DELETE RESTRICT, admin TEXT);
CREATE TABLE IF NOT EXISTS staende(
  id INTEGER PRIMARY KEY, zeit INTEGER NOT NULL, admin TEXT NOT NULL, name TEXT NOT NULL,
  pdf BLOB NOT NULL, csv BLOB NOT NULL);
CREATE TRIGGER IF NOT EXISTS staende_fest BEFORE UPDATE ON staende
  BEGIN SELECT RAISE(ABORT, 'Gespeicherte Stände sind unveränderlich'); END;
"""


# ---------- Datenbank ----------

def verbinden(pfad):
    con = sqlite3.connect(pfad, timeout=15, isolation_level=None)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    con.execute("PRAGMA secure_delete=ON")
    return con


def db():
    if "db" not in g:
        g.db = verbinden(current_app.config["DATENBANK"])
    return g.db


@contextmanager
def transaktion():
    db().execute("BEGIN IMMEDIATE")
    try:
        yield db()
    except BaseException:
        db().execute("ROLLBACK")
        raise
    db().execute("COMMIT")


# ---------- Hilfen ----------

def jetzt():
    return int(time.time())


def mac(text):
    return hmac.new(current_app.secret_key.encode(), text.encode(), hashlib.sha256).hexdigest()


def gedrosselt(name, limit, sekunden):
    """Zählt einen Versuch und meldet, ob das Limit überschritten ist."""
    key, t = mac("drossel:" + name), jetzt()
    with transaktion() as con:
        con.execute("DELETE FROM drossel WHERE zeit < ?", (t - 86400,))
        n = con.execute("SELECT count(*) FROM drossel WHERE schluessel=? AND zeit>?",
                        (key, t - sekunden)).fetchone()[0]
        if n >= limit:
            return True
        con.execute("INSERT INTO drossel VALUES(?,?)", (key, t))
    return False


def protokoll(aktion):
    db().execute("INSERT INTO protokoll(zeit,admin,aktion) VALUES(?,?,?)",
                 (jetzt(), g.konto["email"], aktion))


def klasse_key(k):
    m = re.match(r"(\d+)(.*)", k or "")
    return (0, int(m[1]), m[2].lower()) if m else (1 if k else 2, 0, (k or "").lower())


def wahl_offen():
    schluss = current_app.config["ANMELDESCHLUSS"]
    return schluss is None or datetime.now(TZ) < schluss


def feld(name, maximum, pflicht=True, mehrzeilig=False):
    wert = request.form.get(name, "").replace("\r\n", "\n").strip()
    if not mehrzeilig:
        wert = " ".join(wert.split())
    if (pflicht and not wert) or len(wert) > maximum:
        abort(400, "Bitte alle Pflichtfelder ausfüllen und die Längen beachten.")
    return wert


def mail_senden(an, code):
    cfg = current_app.config
    if cfg["TESTMODUS"]:
        cfg["TESTMAILS"].append((an, code))
        print(f"\n  [TESTMODUS] Code für {an}: {code}\n", flush=True)
        return
    msg = EmailMessage()
    msg["Subject"] = "Dein Anmeldecode für die Projekttage"
    msg["From"] = cfg["SMTP_VON"]
    msg["To"] = an
    msg.set_content(
        f"Dein Anmeldecode lautet: {code}\n\n"
        "Er gilt 10 Minuten und nur in dem Browser, in dem du ihn angefordert hast.\n"
        "Gib den Code niemandem weiter. Falls du dich nicht anmelden wolltest, "
        "kannst du diese E-Mail löschen.\n")
    tls = ssl.create_default_context()
    if cfg["SMTP_SICHERHEIT"] == "ssl":
        verbindung = smtplib.SMTP_SSL(cfg["SMTP_HOST"], cfg["SMTP_PORT"], timeout=15, context=tls)
    else:
        verbindung = smtplib.SMTP(cfg["SMTP_HOST"], cfg["SMTP_PORT"], timeout=15)
    with verbindung as smtp:
        if cfg["SMTP_SICHERHEIT"] != "ssl":
            smtp.starttls(context=tls)
        if cfg["SMTP_BENUTZER"]:
            smtp.login(cfg["SMTP_BENUTZER"], cfg["SMTP_PASSWORT"])
        smtp.send_message(msg)


# ---------- Anmeldung ----------

def code_starten(art, email):
    """Schickt einen Code. Er ist an diesen Browser gebunden. False = nicht verschickt."""
    if gedrosselt(f"code:{art}:{email}", 5, 15 * 60):
        flash("Für diese Adresse wurden zu viele Codes angefordert. Bitte warte 15 Minuten.", "fehler")
        return False
    code, cid = f"{secrets.randbelow(10**8):08d}", secrets.token_urlsafe(24)
    db().execute("DELETE FROM codes WHERE bis < ?", (jetzt(),))
    db().execute("INSERT INTO codes(id,art,email,hash,bis) VALUES(?,?,?,?,?)",
                 (cid, art, email, mac(f"code:{cid}:{code}"), jetzt() + CODE_GUELTIG))
    try:
        mail_senden(email, code)
    except (OSError, smtplib.SMTPException):
        current_app.logger.exception("E-Mail-Versand fehlgeschlagen")
        db().execute("DELETE FROM codes WHERE id=?", (cid,))
        flash("Die E-Mail konnte nicht verschickt werden. Bitte versuche es später erneut.", "fehler")
        return False
    session["code_id"], session["code_art"] = cid, art
    return True


def code_pruefen(art, eingabe):
    """Gibt bei richtigem Code die E-Mail zurück. Jeder Code gilt genau einmal."""
    cid = session.get("code_id", "")
    with transaktion() as con:
        # Der Versuch wird gezählt, bevor verglichen wird: paralleles Raten bringt nichts.
        n = con.execute("UPDATE codes SET versuche=versuche+1 WHERE id=? AND art=? AND versuche<? AND bis>?",
                        (cid, art, CODE_VERSUCHE, jetzt())).rowcount
        if not n:
            return None
        zeile = con.execute("SELECT * FROM codes WHERE id=?", (cid,)).fetchone()
        code = re.sub(r"\s", "", eingabe)
        if not hmac.compare_digest(zeile["hash"], mac(f"code:{cid}:{code}")):
            return None
        con.execute("DELETE FROM codes WHERE id=?", (cid,))
        return zeile["email"]


def sitzung_starten(art, konto_id):
    abmelden()
    token = secrets.token_urlsafe(32)
    db().execute("DELETE FROM sitzungen WHERE erstellt < ?", (jetzt() - SITZUNG_MAX,))
    db().execute("INSERT INTO sitzungen VALUES(?,?,?,?,?)",
                 (mac("sitzung:" + token), art, konto_id, jetzt(), jetzt()))
    session["token"] = token


def abmelden():
    if token := session.get("token"):
        db().execute("DELETE FROM sitzungen WHERE hash=?", (mac("sitzung:" + token),))
    session.clear()


def konto_laden():
    g.konto = g.art = None
    token = session.get("token")
    if not token:
        return
    h, t = mac("sitzung:" + token), jetzt()
    s = db().execute("SELECT * FROM sitzungen WHERE hash=?", (h,)).fetchone()
    if not s or t - s["zuletzt"] > SITZUNG[s["art"]] or t - s["erstellt"] > SITZUNG_MAX:
        return abmelden()
    tabelle = "admins" if s["art"] == "admin" else "schueler"
    g.konto = db().execute(f"SELECT * FROM {tabelle} WHERE id=?", (s["konto_id"],)).fetchone()
    if not g.konto:
        return abmelden()
    g.art = s["art"]
    db().execute("UPDATE sitzungen SET zuletzt=? WHERE hash=?", (t, h))


def nur(art):
    def deko(f):
        @wraps(f)
        def innen(*a, **k):
            if g.art != art:
                return redirect(url_for("admin_login" if art == "admin" else "login"))
            if art == "schueler" and not g.konto["name"] and request.endpoint != "profil":
                return redirect(url_for("profil"))
            return f(*a, **k)
        innen.zugriff = art
        return innen
    return deko


# ---------- App ----------

def konfiguration(env):
    cfg = {
        "SCHULE": env.get("SCHULE", "Unsere Schule"),
        "DATENBANK": env.get("DATENBANK", "data/projekttage.db"),
        "SCHUL_DOMAINS": [d.strip().lower() for d in env.get("SCHUL_DOMAINS", "").split(",") if d.strip()],
        "KLASSEN": [k.strip() for k in env.get("KLASSEN", "").split(",") if k.strip()],
        "KONTAKT": env.get("KONTAKT", ""),
        "SMTP_HOST": env.get("SMTP_HOST", ""),
        "SMTP_PORT": int(env.get("SMTP_PORT") or 587),
        "SMTP_SICHERHEIT": env.get("SMTP_SICHERHEIT", "starttls"),
        "SMTP_BENUTZER": env.get("SMTP_BENUTZER", ""),
        "SMTP_PASSWORT": env.get("SMTP_PASSWORT", ""),
        "SMTP_VON": env.get("SMTP_VON", ""),
        "HOST": env.get("HOST", ""),
        "SECRET_KEY": env.get("SECRET_KEY", ""),
    }
    schluss = env.get("ANMELDESCHLUSS", "").strip()
    cfg["ANMELDESCHLUSS"] = datetime.fromisoformat(schluss).replace(tzinfo=TZ) if schluss else None
    return cfg


def create_app(env=None, testmodus=False):
    app = Flask(__name__)
    app.config.update(konfiguration(os.environ if env is None else env))
    app.config.update(
        TESTMODUS=testmodus, TESTMAILS=[],
        MAX_CONTENT_LENGTH=256 * 1024,
        SESSION_COOKIE_NAME="projekttage" if testmodus else "__Host-projekttage",
        SESSION_COOKIE_SECURE=not testmodus, SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax", SESSION_COOKIE_PATH="/")
    cfg = app.config
    fehlt = [k for k in ("SCHUL_DOMAINS", "KLASSEN") if not cfg[k]]
    if not testmodus:
        fehlt += [k for k in ("SMTP_HOST", "SMTP_VON", "HOST") if not cfg[k]]
        # Genau ein Reverse Proxy (Caddy) steht davor.
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1)
        cfg["TRUSTED_HOSTS"] = [cfg["HOST"]]
    if len(cfg["SECRET_KEY"] or "") < 32:
        fehlt.append("SECRET_KEY (mindestens 32 Zeichen)")
    if cfg["SMTP_SICHERHEIT"] not in ("starttls", "ssl"):
        fehlt.append("SMTP_SICHERHEIT (starttls oder ssl)")
    if fehlt:
        raise RuntimeError("Einstellungen fehlen oder sind ungültig: " + ", ".join(fehlt))

    os.umask(0o077)  # Datenbankdateien nur für den Dienst lesbar
    os.makedirs(os.path.dirname(os.path.abspath(cfg["DATENBANK"])), exist_ok=True)
    con = verbinden(cfg["DATENBANK"])
    con.execute("PRAGMA journal_mode=WAL")
    con.executescript(SCHEMA)
    con.execute("BEGIN IMMEDIATE")  # ältere Datenbanken ergänzen
    if "schwierigkeit" not in [z["name"] for z in con.execute("PRAGMA table_info(projekte)")]:
        con.execute("ALTER TABLE projekte ADD COLUMN schwierigkeit INTEGER NOT NULL DEFAULT 1 "
                    "CHECK(schwierigkeit BETWEEN 1 AND 5)")
    con.execute("COMMIT")
    con.close()

    @app.teardown_appcontext
    def schliessen(_):
        if con := g.pop("db", None):
            con.close()

    @app.before_request
    def vorher():
        if request.endpoint == "static":
            g.konto = g.art = None
            return
        g.konto = g.art = None
        if request.method == "POST":
            a, b = session.get("csrf", ""), request.form.get("csrf", "")
            if not a or not hmac.compare_digest(a.encode(), b.encode()):
                abort(400, "Die Seite ist abgelaufen. Bitte geh zurück, lade sie neu und versuche es noch einmal.")
        konto_laden()

    @app.after_request
    def kopfzeilen(r):
        r.headers["Content-Security-Policy"] = (
            "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; "
            "base-uri 'none'; frame-ancestors 'none'")
        r.headers["X-Content-Type-Options"] = "nosniff"
        r.headers["X-Frame-Options"] = "DENY"
        r.headers["Referrer-Policy"] = "same-origin"
        if not testmodus:
            r.headers["Strict-Transport-Security"] = "max-age=31536000"
        if request.endpoint != "static":
            r.headers["Cache-Control"] = "no-store"
        return r

    @app.context_processor
    def vorlagen():
        def csrf():
            return session.setdefault("csrf", secrets.token_urlsafe(32))
        return dict(csrf=csrf, cfg=cfg, konto=g.get("konto"), art=g.get("art"),
                    HINWEISE=HINWEISE, PLAETZE=PLAETZE, offen=wahl_offen())

    @app.template_filter("zeit")
    def zeit(t):
        return datetime.fromtimestamp(t, TZ).strftime("%d.%m.%Y, %H:%M")

    @app.errorhandler(400)
    @app.errorhandler(404)
    @app.errorhandler(405)
    @app.errorhandler(413)
    @app.errorhandler(429)
    @app.errorhandler(500)
    def fehler(e):
        texte = {404: "Diese Seite gibt es nicht.", 405: "Das geht hier nicht.",
                 413: "Die Eingabe ist zu groß.", 500: "Auf dem Server ist ein Fehler aufgetreten."}
        try:
            request.host  # wirft bei einer fremden Host-Kopfzeile, dann geht auch keine Vorlage
        except SecurityError:
            return "Unbekannte Adresse.", 400
        return render_template("fehler.html", text=texte.get(e.code, e.description)), e.code

    schueler_routen(app)
    admin_routen(app)
    return app


# ---------- Seiten für Schüler ----------

def meine_wahl():
    return {z["rang"]: z for z in db().execute(
        "SELECT w.rang, p.* FROM wahlen w JOIN projekte p ON p.id=w.projekt_id WHERE schueler_id=?",
        (g.konto["id"],))}


def schueler_routen(app):
    @app.route("/anmelden", methods=["GET", "POST"])
    def login():
        if g.art == "schueler":
            return redirect(url_for("start"))
        if request.method == "POST":
            email = request.form.get("email", "").strip().lower()
            domains = app.config["SCHUL_DOMAINS"]
            if not EMAIL_RE.fullmatch(email) or email.split("@")[1] not in domains:
                flash("Bitte gib deine eigene Schul-E-Mail-Adresse ein (@" + " oder @".join(domains) + ").", "fehler")
            # Hoch angesetzt, weil in der Schule alle dieselbe IP-Adresse haben.
            elif gedrosselt(f"ip:{request.remote_addr}", 600, 3600):
                flash("Gerade gibt es zu viele Anmeldungen. Bitte versuche es später erneut.", "fehler")
            elif code_starten("schueler", email):
                return redirect(url_for("code"))
        return render_template("login.html")

    @app.route("/code", methods=["GET", "POST"])
    def code():
        art = session.get("code_art")
        if not art:
            return redirect(url_for("login"))
        if request.method == "POST":
            email = code_pruefen(art, request.form.get("code", ""))
            if email and art == "schueler":
                t = jetzt()
                db().execute("INSERT INTO schueler(email,erstellt,geaendert) VALUES(?,?,?) "
                             "ON CONFLICT(email) DO NOTHING", (email, t, t))
                konto = db().execute("SELECT id FROM schueler WHERE email=?", (email,)).fetchone()
                sitzung_starten("schueler", konto["id"])
                return redirect(url_for("start"))
            if email:
                konto = db().execute("SELECT id FROM admins WHERE email=?", (email,)).fetchone()
                if konto:
                    sitzung_starten("admin", konto["id"])
                    return redirect(url_for("admin"))
            flash("Der Code ist falsch oder abgelaufen. Nach fünf Versuchen brauchst du einen neuen.", "fehler")
        return render_template("code.html", code_art=art)

    @app.post("/abmelden")
    def logout():
        ziel = "admin_login" if g.art == "admin" else "login"
        abmelden()
        return redirect(url_for(ziel))

    @app.route("/profil", methods=["GET", "POST"])
    @nur("schueler")
    def profil():
        if request.method == "POST":
            if not wahl_offen():
                abort(400, "Die Projektwahl ist geschlossen.")
            name = " ".join(request.form.get("name", "").split())
            klasse = request.form.get("klasse", "")
            if not NAME_RE.fullmatch(name) or " " not in name:
                flash("Bitte gib deinen Vor- und Nachnamen ein.", "fehler")
            elif klasse not in app.config["KLASSEN"]:
                flash("Bitte wähle deine Klasse aus.", "fehler")
            else:
                db().execute("UPDATE schueler SET name=?, klasse=?, geaendert=? WHERE id=?",
                             (name, klasse, jetzt(), g.konto["id"]))
                return redirect(url_for("start"))
        return render_template("profil.html")

    @app.get("/")
    @nur("schueler")
    def start():
        projekte = db().execute("SELECT * FROM projekte WHERE aktiv=1 ORDER BY titel COLLATE NOCASE").fetchall()
        wahl = meine_wahl()
        return render_template("start.html", projekte=projekte, wahl=wahl,
                               raenge={p["id"]: r for r, p in wahl.items()})

    @app.get("/projekt/<int:pid>")
    @nur("schueler")
    def projekt(pid):
        p = db().execute("SELECT * FROM projekte WHERE id=? AND aktiv=1", (pid,)).fetchone() or abort(404)
        return render_template("projekt.html", p=p, wahl=meine_wahl())

    @app.post("/projekt/<int:pid>/waehlen")
    @nur("schueler")
    def waehlen(pid):
        rang = request.form.get("rang", type=int)
        if not wahl_offen() or rang not in range(1, PLAETZE + 1):
            abort(400, "Diese Wahl ist nicht möglich.")
        sid = g.konto["id"]
        with transaktion() as con:
            if not con.execute("SELECT 1 FROM projekte WHERE id=? AND aktiv=1", (pid,)).fetchone():
                abort(404)
            alt = con.execute("SELECT rang FROM wahlen WHERE schueler_id=? AND projekt_id=?", (sid, pid)).fetchone()
            belegt = con.execute("SELECT projekt_id FROM wahlen WHERE schueler_id=? AND rang=?", (sid, rang)).fetchone()
            con.execute("DELETE FROM wahlen WHERE schueler_id=? AND (projekt_id=? OR rang=?)", (sid, pid, rang))
            con.execute("INSERT INTO wahlen VALUES(?,?,?)", (sid, rang, pid))
            if alt and belegt and belegt["projekt_id"] != pid:  # Plätze tauschen
                con.execute("INSERT INTO wahlen VALUES(?,?,?)", (sid, alt["rang"], belegt["projekt_id"]))
            con.execute("UPDATE schueler SET geaendert=? WHERE id=?", (jetzt(), sid))
        flash(f"Gespeichert auf Platz {rang}.", "ok")
        return redirect(url_for("start"))

    @app.post("/wahl/<int:rang>/entfernen")
    @nur("schueler")
    def wahl_entfernen(rang):
        if not wahl_offen():
            abort(400, "Die Projektwahl ist geschlossen.")
        db().execute("DELETE FROM wahlen WHERE schueler_id=? AND rang=?", (g.konto["id"], rang))
        db().execute("UPDATE schueler SET geaendert=? WHERE id=?", (jetzt(), g.konto["id"]))
        return redirect(url_for("start"))


# ---------- Verwaltung ----------

def schuelerliste(a):
    """Alle Schüler mit Wahl und Hinweisen, gefiltert und sortiert nach den URL-Parametern."""
    liste = {z["id"]: dict(z, wahl={}, hinweise=[]) for z in db().execute("SELECT * FROM schueler")}
    for w in db().execute("SELECT w.*, p.titel FROM wahlen w JOIN projekte p ON p.id=w.projekt_id"):
        if w["schueler_id"] in liste:
            liste[w["schueler_id"]]["wahl"][w["rang"]] = w
    for h in db().execute("SELECT h.*, p.titel FROM hinweise h LEFT JOIN projekte p ON p.id=h.projekt_id ORDER BY h.id"):
        if h["schueler_id"] in liste:
            liste[h["schueler_id"]]["hinweise"].append(h)
    zeilen = list(liste.values())
    for z in zeilen:
        z["konflikte"] = {h["projekt_id"] for h in z["hinweise"] if h["art"] == "ungeeignet" and h["projekt_id"]}

    if q := a.get("q", "").strip().lower():
        zeilen = [z for z in zeilen if q in (z["name"] or "").lower() or q in z["email"]]
    if k := a.get("klasse"):
        zeilen = [z for z in zeilen if z["klasse"] == k]
    if p := a.get("projekt", type=int):
        rang = a.get("rang", type=int)
        zeilen = [z for z in zeilen
                  if any(w["projekt_id"] == p and (not rang or r == rang) for r, w in z["wahl"].items())]
    h = a.get("hinweis")
    if h == "alle":
        zeilen = [z for z in zeilen if z["hinweise"]]
    elif h == "keine":
        zeilen = [z for z in zeilen if not z["hinweise"]]
    elif h == "konflikt":
        zeilen = [z for z in zeilen if any(w["projekt_id"] in z["konflikte"] for w in z["wahl"].values())]
    elif h in HINWEISE:
        zeilen = [z for z in zeilen if any(x["art"] == h for x in z["hinweise"])]
    if a.get("status") == "fertig":
        zeilen = [z for z in zeilen if len(z["wahl"]) == PLAETZE]
    elif a.get("status") == "offen":
        zeilen = [z for z in zeilen if len(z["wahl"]) < PLAETZE]

    def name(z):  # Nachname zuerst
        teile = (z["name"] or "").lower().split()
        return (not teile, teile[-1:], teile)

    schluessel = {
        "name": name,
        "email": lambda z: z["email"],
        "klasse": lambda z: (klasse_key(z["klasse"]), name(z)),
        "geaendert": lambda z: z["geaendert"],
        "hinweise": lambda z: (-len(z["hinweise"]), name(z)),
    }
    for r in range(1, PLAETZE + 1):
        schluessel[f"wahl{r}"] = lambda z, r=r: (r not in z["wahl"], z["wahl"][r]["titel"].lower() if r in z["wahl"] else "", name(z))
    zeilen.sort(key=schluessel.get(a.get("sort"), schluessel["klasse"]), reverse=a.get("ab") == "1")
    return zeilen


def datei(inhalt, name, art):
    typ = {"pdf": "application/pdf", "csv": "text/csv; charset=utf-8"}[art]
    return Response(inhalt, content_type=typ,
                    headers={"Content-Disposition": f"attachment; filename={name}.{art}"})


# ---------- Einteilung ----------

def empfehlung_berechnen(con):
    """Verteilt alle, die kein Admin fest eingeteilt hat, und speichert das Ergebnis."""
    con.execute("DELETE FROM einteilung WHERE admin IS NULL")
    fest = {z["schueler_id"]: z["projekt_id"] for z in con.execute("SELECT * FROM einteilung")}
    projekte = {z["id"]: {"frei": z["plaetze"], "schwierigkeit": z["schwierigkeit"]}
                for z in con.execute("SELECT * FROM projekte WHERE aktiv=1")}
    for pid in fest.values():
        if pid in projekte:
            projekte[pid]["frei"] -= 1
    gesperrt = {(z["schueler_id"], z["projekt_id"]) for z in con.execute(
        "SELECT schueler_id, projekt_id FROM hinweise WHERE art='ungeeignet'")}
    # Das Los hängt fest an der Person: Neu berechnen würfelt nicht neu.
    schueler = {z["id"]: {"jahrgang": jahrgang(z["klasse"]), "wuensche": [], "los": mac(f"los:{z['email']}")}
                for z in con.execute("SELECT * FROM schueler WHERE name IS NOT NULL") if z["id"] not in fest}
    for w in con.execute("SELECT * FROM wahlen ORDER BY rang"):
        sid, pid = w["schueler_id"], w["projekt_id"]
        if sid in schueler and (sid, pid) not in gesperrt and (sid, None) not in gesperrt:
            schueler[sid]["wuensche"].append(pid)
    ergebnis = empfehlen(schueler, projekte)
    con.executemany("INSERT INTO einteilung VALUES(?,?,NULL)", ergebnis.items())
    return ergebnis


def einteilung_laden():
    """Projekte mit ihren Schülern und alle Schüler mit Projekt und Wunschnummer."""
    projekte = [dict(p, schueler=[]) for p in db().execute("SELECT * FROM projekte ORDER BY titel COLLATE NOCASE")]
    nach_id = {p["id"]: p for p in projekte}
    ein = {z["schueler_id"]: z for z in db().execute("SELECT * FROM einteilung")}
    zeilen = schuelerliste(MultiDict())
    for z in zeilen:
        e = ein.get(z["id"])
        z["projekt_id"] = e["projekt_id"] if e else None
        z["fest"] = e["admin"] if e else None
        z["projekt"] = nach_id.get(z["projekt_id"])
        z["wunsch"] = next((r for r, w in z["wahl"].items() if w["projekt_id"] == z["projekt_id"]), None)
        if z["projekt"]:
            z["projekt"]["schueler"].append(z)
    return projekte, zeilen


def einteilung_dateien(name):
    """PDF ohne E-Mails und Hinweise, damit es ausgehängt werden kann. Die CSV enthält die E-Mails."""
    projekte, zeilen = einteilung_laden()
    projekte = [p for p in projekte if p["aktiv"] or p["schueler"]]
    ohne = [z for z in zeilen if not z["projekt"]]
    abschnitte = [("Einteilung der Projekttage", f"{name}, {len(zeilen)} Schüler, davon {len(ohne)} ohne Projekt",
                   ["Projekt", "Leitung", "Ort", "Schwierigkeit", "Belegt"],
                   [[p["titel"], p["leitung"], p["ort"], f"{p['schwierigkeit']} von 5",
                     f"{len(p['schueler'])} von {p['plaetze']}"] for p in projekte], [4, 3, 3, 2.7, 2])]
    for p in projekte:
        if not p["schueler"]:
            continue
        abschnitte.append((p["titel"], f"Leitung: {p['leitung']}" + (f", Ort: {p['ort']}" if p["ort"] else ""),
                           ["Nr.", "Name", "Klasse"],
                           [[i, z["name"], z["klasse"]] for i, z in enumerate(p["schueler"], 1)], [1, 7, 2]))
    if ohne:
        abschnitte.append(("Ohne Projekt", "Diese Schüler sind noch nicht eingeteilt.", ["Nr.", "Name", "Klasse"],
                           [[i, z["name"] or z["email"], z["klasse"]] for i, z in enumerate(ohne, 1)], [1, 7, 2]))
    fuss = f"{current_app.config['SCHULE']}, Stand {zeit_text(jetzt())}"
    tabelle = csv_datei(["Name", "Klasse", "E-Mail", "Projekt", "Wunsch", "Eingeteilt von"],
                        [[z["name"], z["klasse"], z["email"], z["projekt"]["titel"] if z["projekt"] else "",
                          z["wunsch"], "Admin" if z["fest"] else "Programm" if z["projekt"] else ""] for z in zeilen])
    return pdf_datei(fuss, abschnitte), tabelle


def admin_routen(app):
    @app.route("/admin/anmelden", methods=["GET", "POST"])
    def admin_login():
        if g.art == "admin":
            return redirect(url_for("admin"))
        if request.method == "POST":
            email = request.form.get("email", "").strip().lower()[:254]
            if gedrosselt(f"admin:{email}:{request.remote_addr}", 10, 900) or gedrosselt(f"admin:{email}", 60, 3600):
                flash("Zu viele Versuche. Bitte warte 15 Minuten.", "fehler")
            else:
                konto = db().execute("SELECT * FROM admins WHERE email=?", (email,)).fetchone()
                # Auch bei unbekannter Adresse wird gerechnet, damit die Antwortzeit nichts verrät.
                ok = check_password_hash(konto["passwort"] if konto else DUMMY_HASH,
                                         request.form.get("passwort", "")[:1000])
                if not (konto and ok):
                    flash("E-Mail oder Passwort ist falsch.", "fehler")
                elif code_starten("admin", email):
                    return redirect(url_for("code"))
        return render_template("admin/login.html")

    @app.get("/admin")
    @nur("admin")
    def admin():
        a = request.args
        gesamt = db().execute("SELECT count(*) FROM schueler").fetchone()[0]
        projekte = db().execute("SELECT id,titel FROM projekte ORDER BY titel COLLATE NOCASE").fetchall()
        filter_ = {k: v for k, v in a.items() if k in ("q", "klasse", "projekt", "rang", "hinweis", "status") and v}
        klassen = sorted(set(app.config["KLASSEN"]) | {z[0] for z in db().execute(
            "SELECT DISTINCT klasse FROM schueler WHERE klasse IS NOT NULL")}, key=klasse_key)
        return render_template("admin/liste.html", zeilen=schuelerliste(a), gesamt=gesamt, projekte=projekte,
                               klassen=klassen, a=a, filter_=filter_, sort=a.get("sort", "klasse"),
                               ab=a.get("ab") == "1")

    @app.get("/admin/export.<any(csv,pdf):art>")
    @nur("admin")
    def export(art):
        kopf = ["Name", "Klasse", "E-Mail"] + [f"Wahl {r}" for r in range(1, PLAETZE + 1)] + ["Hinweise"]
        liste = []
        for z in schuelerliste(request.args):
            hinweise = " | ".join(HINWEISE[h["art"]] + (f" ({h['titel']})" if h["titel"] else "") +
                                  (f": {h['notiz']}" if h["notiz"] else "") for h in z["hinweise"])
            liste.append([z["name"], z["klasse"], z["email"]] +
                         [z["wahl"][r]["titel"] if r in z["wahl"] else "" for r in range(1, PLAETZE + 1)] + [hinweise])
        protokoll(f"Schülerliste als {art.upper()} exportiert ({len(liste)} Zeilen)")
        if art == "csv":
            return datei(csv_datei(kopf, liste), "projektwahl", art)
        fuss = f"{app.config['SCHULE']}, Stand {zeit_text(jetzt())}, vertraulich"
        return datei(pdf_datei(fuss, [("Projektwahl", f"{len(liste)} Schüler", kopf, liste,
                                       [3, 1.3, 4, 2.3, 2.3, 2.3, 2.3, 2.3, 3])], quer=True), "projektwahl", art)

    @app.route("/admin/einteilung", methods=["GET", "POST"])
    @nur("admin")
    def einteilung():
        if request.method == "POST":
            geaendert = 0
            with transaktion() as con:
                gueltig = {z["id"] for z in con.execute("SELECT id FROM projekte")}
                bekannt = {z["id"] for z in con.execute("SELECT id FROM schueler")}
                for feldname, neu in request.form.items():
                    # Nur was dieser Admin wirklich umgestellt hat, wird gespeichert.
                    if not re.fullmatch(r"p\d{1,12}", feldname) or neu == request.form.get("a" + feldname[1:]):
                        continue
                    sid = int(feldname[1:])
                    if sid not in bekannt:
                        continue
                    con.execute("DELETE FROM einteilung WHERE schueler_id=?", (sid,))
                    if neu != "programm":
                        pid = int(neu) if neu.isdecimal() and len(neu) < 13 else None
                        if neu != "kein" and pid not in gueltig:
                            abort(400, "Dieses Projekt gibt es nicht mehr.")
                        con.execute("INSERT INTO einteilung VALUES(?,?,?)", (sid, pid, g.konto["email"]))
                    geaendert += 1
                if geaendert:
                    protokoll(f"Einteilung von Hand geändert ({geaendert} Schüler)")
            flash(f"{geaendert} Änderungen gespeichert." if geaendert != 1 else "1 Änderung gespeichert.", "ok")
            return redirect(url_for("einteilung", **request.args))
        projekte, zeilen = einteilung_laden()
        zahlen = {r: sum(z["wunsch"] == r for z in zeilen) for r in range(1, PLAETZE + 1)}
        ohne = sum(not z["projekt"] for z in zeilen)
        a = request.args
        if a.get("projekt") == "ohne":
            sicht = [z for z in zeilen if not z["projekt"]]
        elif pid := a.get("projekt", type=int):
            sicht = [z for z in zeilen if z["projekt_id"] == pid]
        else:
            sicht = zeilen
        staende = db().execute("SELECT id,zeit,admin,name FROM staende ORDER BY id DESC").fetchall()
        berechnet = db().execute("SELECT count(*) FROM einteilung").fetchone()[0]
        return render_template("admin/einteilung.html", projekte=projekte, zeilen=sicht, gesamt=len(zeilen), ohne=ohne,
                               zahlen=zahlen, staende=staende, a=a, berechnet=berechnet, ab=SCHWIERIG_AB)

    @app.post("/admin/einteilung/empfehlen")
    @nur("admin")
    def einteilung_empfehlen():
        with transaktion() as con:
            ergebnis = empfehlung_berechnen(con)
            protokoll(f"Empfehlung berechnet ({len(ergebnis)} Schüler)")
        flash("Empfehlung berechnet. Von Hand eingeteilte Schüler sind geblieben, wo sie waren.", "ok")
        return redirect(url_for("einteilung"))

    @app.post("/admin/stand/neu")
    @nur("admin")
    def stand_neu():
        name = feld("name", 80)
        pdf, tabelle = einteilung_dateien(name)
        db().execute("INSERT INTO staende(zeit,admin,name,pdf,csv) VALUES(?,?,?,?,?)",
                     (jetzt(), g.konto["email"], name, pdf, tabelle))
        protokoll(f"Stand gespeichert: {name}")
        flash("Stand gespeichert. Er bleibt so, auch wenn du die Einteilung später änderst.", "ok")
        return redirect(url_for("einteilung"))

    @app.get("/admin/stand/<int:nr>.<any(csv,pdf):art>")
    @nur("admin")
    def stand(nr, art):
        z = db().execute(f"SELECT {art} FROM staende WHERE id=?", (nr,)).fetchone() or abort(404)
        protokoll(f"Stand-Nr. {nr} als {art.upper()} geladen")
        return datei(z[0], f"einteilung-{nr}", art)

    @app.post("/admin/stand/<int:nr>/loeschen")
    @nur("admin")
    def stand_weg(nr):
        db().execute("DELETE FROM staende WHERE id=?", (nr,))
        protokoll(f"Stand-Nr. {nr} gelöscht")
        flash("Stand gelöscht.", "ok")
        return redirect(url_for("einteilung"))

    @app.get("/admin/schueler/<int:sid>")
    @nur("admin")
    def admin_schueler(sid):
        s = db().execute("SELECT * FROM schueler WHERE id=?", (sid,)).fetchone() or abort(404)
        wahl = db().execute("SELECT w.rang,p.id,p.titel FROM wahlen w JOIN projekte p ON p.id=w.projekt_id "
                            "WHERE schueler_id=? ORDER BY rang", (sid,)).fetchall()
        hinweise = db().execute("SELECT h.*,p.titel FROM hinweise h LEFT JOIN projekte p ON p.id=h.projekt_id "
                                "WHERE schueler_id=? ORDER BY h.id", (sid,)).fetchall()
        projekte = db().execute("SELECT id,titel FROM projekte ORDER BY titel COLLATE NOCASE").fetchall()
        return render_template("admin/schueler.html", s=s, wahl=wahl, hinweise=hinweise, projekte=projekte)

    @app.post("/admin/schueler/<int:sid>/hinweis")
    @nur("admin")
    def hinweis_neu(sid):
        s = db().execute("SELECT * FROM schueler WHERE id=?", (sid,)).fetchone() or abort(404)
        art, pid = request.form.get("art"), request.form.get("projekt", type=int)
        if art not in HINWEISE:
            abort(400, "Bitte wähle eine Art aus.")
        if pid and not db().execute("SELECT 1 FROM projekte WHERE id=?", (pid,)).fetchone():
            abort(404)
        db().execute("INSERT INTO hinweise(schueler_id,projekt_id,art,notiz,admin,erstellt) VALUES(?,?,?,?,?,?)",
                     (sid, pid, art, feld("notiz", 300, pflicht=False), g.konto["email"], jetzt()))
        protokoll(f"Hinweis angelegt bei Schüler-Nr. {s['id']}")
        return redirect(url_for("admin_schueler", sid=sid))

    @app.post("/admin/hinweis/<int:hid>/entfernen")
    @nur("admin")
    def hinweis_weg(hid):
        h = db().execute("SELECT * FROM hinweise WHERE id=?", (hid,)).fetchone() or abort(404)
        db().execute("DELETE FROM hinweise WHERE id=?", (hid,))
        protokoll(f"Hinweis entfernt bei Schüler-Nr. {h['schueler_id']}")
        return redirect(url_for("admin_schueler", sid=h["schueler_id"]))

    @app.post("/admin/schueler/<int:sid>/loeschen")
    @nur("admin")
    def schueler_weg(sid):
        if request.form.get("sicher") != "ja":
            abort(400, "Bitte setze zur Bestätigung den Haken.")
        with transaktion() as con:
            con.execute("DELETE FROM sitzungen WHERE art='schueler' AND konto_id=?", (sid,))
            con.execute("DELETE FROM schueler WHERE id=?", (sid,))
            protokoll(f"Schüler-Nr. {sid} gelöscht")
        staende = db().execute("SELECT count(*) FROM staende").fetchone()[0]
        flash("Die Person wurde gelöscht." + (" In gespeicherten Ständen steht ihr Name noch. "
              "Lösche diese Stände bei Bedarf unter „Einteilung“." if staende else ""), "ok")
        return redirect(url_for("admin"))

    @app.get("/admin/projekte.<any(csv,pdf):art>")
    @nur("admin")
    def projekte_export(art):
        kopf = ["Projekt", "Leitung", "Ort", "Schwierigkeit", "Max. Schüler", "Mitbringen"]
        liste = [[p["titel"], p["leitung"], p["ort"], p["schwierigkeit"], p["plaetze"], p["mitbringen"]]
                 for p in db().execute("SELECT * FROM projekte ORDER BY titel COLLATE NOCASE")]
        if art == "csv":
            return datei(csv_datei(kopf, liste), "projekte", art)
        fuss = f"{app.config['SCHULE']}, Stand {zeit_text(jetzt())}"
        return datei(pdf_datei(fuss, [("Projekte", f"{len(liste)} Projekte", kopf, liste, [4, 3, 3, 2.2, 2.2, 4])], quer=True),
                     "projekte", art)

    @app.get("/admin/projekte")
    @nur("admin")
    def admin_projekte():
        projekte = db().execute(
            "SELECT p.*, count(w.rang) AS gesamt, coalesce(sum(w.rang=1),0) AS erst FROM projekte p "
            "LEFT JOIN wahlen w ON w.projekt_id=p.id GROUP BY p.id ORDER BY p.titel COLLATE NOCASE").fetchall()
        return render_template("admin/projekte.html", projekte=projekte)

    @app.route("/admin/projekt/neu", methods=["GET", "POST"])
    @app.route("/admin/projekt/<int:pid>", methods=["GET", "POST"])
    @nur("admin")
    def admin_projekt(pid=None):
        p = None
        if pid:
            p = db().execute("SELECT * FROM projekte WHERE id=?", (pid,)).fetchone() or abort(404)
        if request.method == "POST":
            plaetze = request.form.get("plaetze", type=int)
            if not plaetze or not 1 <= plaetze <= 999:
                abort(400, "Bitte gib eine Schüleranzahl zwischen 1 und 999 an.")
            stufe = request.form.get("schwierigkeit", type=int)
            if stufe not in range(1, 6):
                abort(400, "Bitte wähle einen Schwierigkeitsgrad von 1 bis 5.")
            werte = (feld("titel", 100), feld("kurz", 160), feld("beschreibung", 4000, mehrzeilig=True),
                     feld("leitung", 100), feld("ort", 100, pflicht=False),
                     feld("mitbringen", 300, pflicht=False), plaetze, int(request.form.get("aktiv") == "ja"), stufe)
            if pid:
                db().execute("UPDATE projekte SET titel=?,kurz=?,beschreibung=?,leitung=?,ort=?,mitbringen=?,"
                             "plaetze=?,aktiv=?,schwierigkeit=? WHERE id=?", werte + (pid,))
            else:
                db().execute("INSERT INTO projekte(titel,kurz,beschreibung,leitung,ort,mitbringen,plaetze,aktiv,"
                             "schwierigkeit) VALUES(?,?,?,?,?,?,?,?,?)", werte)
            protokoll(f"Projekt gespeichert: {werte[0]}")
            flash("Projekt gespeichert.", "ok")
            return redirect(url_for("admin_projekte"))
        return render_template("admin/projekt.html", p=p)

    @app.post("/admin/projekt/<int:pid>/loeschen")
    @nur("admin")
    def projekt_weg(pid):
        try:
            db().execute("DELETE FROM projekte WHERE id=?", (pid,))
            protokoll(f"Projekt-Nr. {pid} gelöscht")
            flash("Projekt gelöscht.", "ok")
        except sqlite3.IntegrityError:
            flash("Das Projekt wurde schon gewählt oder eingeteilt und kann nicht gelöscht werden. Du kannst es ausblenden.", "fehler")
        return redirect(url_for("admin_projekte"))

    @app.route("/admin/daten", methods=["GET", "POST"])
    @nur("admin")
    def admin_daten():
        if request.method == "POST":
            if request.form.get("bestaetigung") != "ALLES LÖSCHEN":
                flash("Es wurde nichts gelöscht: Die Bestätigung stimmt nicht.", "fehler")
            else:
                with transaktion() as con:
                    con.execute("DELETE FROM sitzungen WHERE art='schueler'")
                    con.execute("DELETE FROM codes WHERE art='schueler'")
                    con.execute("DELETE FROM schueler")
                    con.execute("DELETE FROM staende")
                    protokoll("Alle Schülerdaten gelöscht")
                db().execute("PRAGMA wal_checkpoint(TRUNCATE)")
                flash("Alle Schülerdaten und gespeicherten Stände wurden gelöscht. Die Projekte sind noch da.", "ok")
            return redirect(url_for("admin_daten"))
        log = db().execute("SELECT * FROM protokoll ORDER BY id DESC LIMIT 200").fetchall()
        return render_template("admin/daten.html", log=log)


def zeit_text(t):
    return datetime.fromtimestamp(t, TZ).strftime("%d.%m.%Y %H:%M")


# ---------- Befehle ----------

def admin_anlegen(pfad, email, passwort):
    email = email.strip().lower()
    if not EMAIL_RE.fullmatch(email):
        raise ValueError("Ungültige E-Mail-Adresse.")
    if len(passwort) < MIN_PASSWORT:
        raise ValueError(f"Das Passwort braucht mindestens {MIN_PASSWORT} Zeichen.")
    con = verbinden(pfad)
    con.execute("INSERT INTO admins(email,passwort) VALUES(?,?) ON CONFLICT(email) DO UPDATE SET passwort=excluded.passwort",
                (email, generate_password_hash(passwort)))
    con.execute("DELETE FROM sitzungen WHERE art='admin' AND konto_id=(SELECT id FROM admins WHERE email=?)", (email,))
    con.close()


def admin_entfernen(pfad, email):
    con = verbinden(pfad)
    con.execute("DELETE FROM sitzungen WHERE art='admin' AND konto_id=(SELECT id FROM admins WHERE email=?)", (email.lower(),))
    n = con.execute("DELETE FROM admins WHERE email=?", (email.lower(),)).rowcount
    con.close()
    return n


def testumgebung():
    env = dict(os.environ)
    env.setdefault("SCHUL_DOMAINS", "schule.example")
    env.setdefault("KLASSEN", "5a,5b,6a,6b,7a,7b,8a,8b,9a,9b,10a,10b")
    env.setdefault("DATENBANK", "data/test.db")
    env.setdefault("SECRET_KEY", secrets.token_hex(32))
    return env


def main(argv):
    befehl = argv[1] if len(argv) > 1 else ""
    if befehl == "testserver":
        app = create_app(testumgebung(), testmodus=True)
        pfad = app.config["DATENBANK"]
        con = verbinden(pfad)
        if not con.execute("SELECT 1 FROM admins").fetchone():
            passwort = secrets.token_urlsafe(12)
            admin_anlegen(pfad, "admin@schule.example", passwort)
            print(f"\n  [TESTMODUS] Admin: admin@schule.example  Passwort: {passwort}")
        con.close()
        app.run("127.0.0.1", 8000)
    elif befehl in ("admin-anlegen", "admin-entfernen") and len(argv) == 3:
        pfad = create_app().config["DATENBANK"]
        if befehl == "admin-entfernen":
            print("Entfernt." if admin_entfernen(pfad, argv[2]) else "Diesen Admin gibt es nicht.")
            return 0
        passwort = getpass.getpass(f"Neues Passwort (mindestens {MIN_PASSWORT} Zeichen): ")
        if passwort != getpass.getpass("Passwort wiederholen: "):
            print("Die Passwörter stimmen nicht überein.")
            return 1
        try:
            admin_anlegen(pfad, argv[2], passwort)
        except ValueError as e:
            print(e)
            return 1
        print("Admin gespeichert.")
    else:
        print(__doc__)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
