"""Empfehlung für die Verteilung der Schüler auf die Projekte.

Jeder Schüler fragt zuerst bei seinem Erstwunsch an. Hat ein Projekt mehr Anfragen als Plätze,
behält es die mit dem höchsten Vorrang, die anderen fragen beim nächsten Wunsch an. Vorrang haben

- bei schwierigen Projekten (Stufe 4 und 5) ältere Jahrgänge, dann der höhere Wunsch, dann das Los,
- bei allen anderen Projekten der höhere Wunsch, dann das Los.

Reichen die Plätze, spielt das Alter also keine Rolle.
"""
import re

SCHWIERIG_AB = 4
OBERSTUFE = {"E": 11, "EF": 11, "E1": 11, "E2": 11, "Q1": 12, "Q2": 13, "Q3": 13, "Q4": 13,
             "J1": 12, "J2": 13, "K1": 12, "K2": 13, "KS1": 12, "KS2": 13}


def jahrgang(klasse):
    klasse = (klasse or "").strip().upper()
    if m := re.match(r"\d+", klasse):
        return int(m[0])
    return OBERSTUFE.get(klasse, 0)


def empfehlen(schueler, projekte):
    """schueler: {id: {jahrgang, wuensche: [projekt_id nach Rang], los}}
    projekte: {id: {frei, schwierigkeit}}. Gibt {schueler_id: projekt_id oder None} zurück."""
    def vorrang(pid, sid):
        s = schueler[sid]
        rang = s["wuensche"].index(pid)
        alter = -s["jahrgang"] if projekte[pid]["schwierigkeit"] >= SCHWIERIG_AB else 0
        return (alter, rang, s["los"])

    belegt = {pid: [] for pid in projekte}
    naechster = dict.fromkeys(schueler, 0)
    offen = list(schueler)
    while offen:
        sid = offen.pop()
        wuensche = schueler[sid]["wuensche"]
        if naechster[sid] >= len(wuensche):
            continue
        pid = wuensche[naechster[sid]]
        naechster[sid] += 1
        if pid not in projekte:
            offen.append(sid)
            continue
        belegt[pid].append(sid)
        if len(belegt[pid]) > max(0, projekte[pid]["frei"]):
            belegt[pid].sort(key=lambda x: vorrang(pid, x))
            offen.append(belegt[pid].pop())
    ergebnis = dict.fromkeys(schueler)
    for pid, liste in belegt.items():
        ergebnis.update(dict.fromkeys(liste, pid))
    return ergebnis
