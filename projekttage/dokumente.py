"""PDF- und CSV-Dateien aus Tabellen."""
import csv
import io
import os
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Table, TableStyle

# Eigene Schrift, damit auch Namen wie Şahin oder Łukasz richtig erscheinen.
ORDNER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fonts")
pdfmetrics.registerFont(TTFont("Text", os.path.join(ORDNER, "DejaVuSans.ttf")))
pdfmetrics.registerFont(TTFont("Fett", os.path.join(ORDNER, "DejaVuSans-Bold.ttf")))
ZELLE = ParagraphStyle("zelle", fontName="Text", fontSize=8.5, leading=11)
KOPF = ParagraphStyle("kopf", parent=ZELLE, fontName="Fett")
TITEL = ParagraphStyle("titel", fontName="Fett", fontSize=16, leading=20, spaceAfter=3 * mm)
UNTER = ParagraphStyle("unter", parent=ZELLE, spaceAfter=4 * mm)


def csv_zelle(wert):
    """Verhindert, dass Excel Eingaben als Formel ausführt."""
    wert = "" if wert is None else str(wert)
    return "'" + wert if wert[:1] in ("=", "+", "-", "@", "\t", "\r") else wert


def csv_datei(kopf, zeilen):
    aus = io.StringIO()
    w = csv.writer(aus, delimiter=";")
    w.writerow(kopf)
    w.writerows([csv_zelle(v) for v in z] for z in zeilen)
    return ("\ufeff" + aus.getvalue()).encode()


def pdf_datei(fuss, abschnitte, quer=False):
    """abschnitte: Liste aus (titel, untertitel, kopf, zeilen, spaltenanteile), je auf neuer Seite."""
    aus = io.BytesIO()
    doc = SimpleDocTemplate(aus, pagesize=landscape(A4) if quer else A4, title=fuss,
                            leftMargin=15 * mm, rightMargin=15 * mm, topMargin=15 * mm, bottomMargin=18 * mm)

    def absatz(text, stil):
        return Paragraph(escape("" if text is None else str(text)), stil)

    def fusszeile(c, d):
        c.setFont("Text", 7.5)
        c.drawString(15 * mm, 10 * mm, fuss)
        c.drawRightString(d.pagesize[0] - 15 * mm, 10 * mm, f"Seite {d.page}")

    inhalt = []
    for i, (titel, unter, kopf, zeilen, anteile) in enumerate(abschnitte):
        if i:
            inhalt.append(PageBreak())
        inhalt += [absatz(titel, TITEL), absatz(unter, UNTER)]
        daten = [[absatz(k, KOPF) for k in kopf]] + [[absatz(v, ZELLE) for v in z] for z in zeilen]
        t = Table(daten, colWidths=[doc.width * a / sum(anteile) for a in anteile], repeatRows=1)
        t.setStyle(TableStyle([
            ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#b8bec6")),
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e6eaef")),
            ("VALIGN", (0, 0), (-1, -1), "TOP")]))
        inhalt.append(t)
    doc.build(inhalt, onFirstPage=fusszeile, onLaterPages=fusszeile)
    return aus.getvalue()
