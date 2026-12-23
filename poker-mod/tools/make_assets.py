"""Erzeugt Texturen und JSON-Dateien der Poker-Mod. Aufruf: python3 tools/make_assets.py (braucht Pillow)."""
import json
import math
import random
from pathlib import Path

from PIL import Image

RES = Path(__file__).resolve().parent.parent / "src/main/resources"
ASSETS = RES / "assets/brinkpoker"
DATA = RES / "data"

GLYPHS = {
    "2": "01110 10001 00001 00110 01000 10000 11111", "3": "11110 00001 00001 01110 00001 00001 11110",
    "4": "00010 00110 01010 10010 11111 00010 00010", "5": "11111 10000 11110 00001 00001 10001 01110",
    "6": "00110 01000 10000 11110 10001 10001 01110", "7": "11111 00001 00010 00100 00100 01000 01000",
    "8": "01110 10001 10001 01110 10001 10001 01110", "9": "01110 10001 10001 01111 00001 00010 01100",
    "10": "1001110 1010001 1010001 1010001 1010001 1010001 1001110",
    "J": "00111 00010 00010 00010 00010 10010 01100", "Q": "01110 10001 10001 10001 10101 10010 01101",
    "K": "10001 10010 10100 11000 10100 10010 10001", "A": "01110 10001 10001 11111 10001 10001 10001",
}
RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"]
SMALL = [  # 7x7: Pik, Herz, Karo, Kreuz
    "0001000 0011100 0111110 1111111 1111111 0101010 0011100",
    "0110110 1111111 1111111 1111111 0111110 0011100 0001000",
    "0001000 0011100 0111110 1111111 0111110 0011100 0001000",
    "0011100 0011100 1101011 1111111 1101011 0001000 0011100",
]
BIG = [  # 13x13
    "0000001000000 0000011100000 0000111110000 0001111111000 0011111111100 0111111111110 1111111111111 "
    "1111111111111 1111111111111 0111101011110 0011001001100 0000011100000 0000111110000",
    "0011100011100 0111110111110 1111111111111 1111111111111 1111111111111 1111111111111 0111111111110 "
    "0011111111100 0001111111000 0000111110000 0000011100000 0000001000000 0000000000000",
    "0000001000000 0000011100000 0000111110000 0001111111000 0011111111100 0111111111110 1111111111111 "
    "0111111111110 0011111111100 0001111111000 0000111110000 0000011100000 0000001000000",
    "0000011100000 0000111110000 0000111110000 0000111110000 0011011101100 0111111111110 1111111111111 "
    "1111111111111 1111101011111 0111001001110 0000001000000 0000011100000 0000111110000",
]
BLACK, RED = (28, 30, 38, 255), (200, 32, 44, 255)
PAPER, EDGE = (250, 248, 240, 255), (120, 116, 108, 255)


def stamp(img, pattern, x, y, color):
    for dy, row in enumerate(pattern.split()):
        for dx, bit in enumerate(row):
            if bit == "1":
                img.putpixel((x + dx, y + dy), color)


def blank(w, h, fill):
    img = Image.new("RGBA", (w, h), fill)
    for x in range(w):
        for y in range(h):
            if x in (0, w - 1) or y in (0, h - 1):
                img.putpixel((x, y), EDGE)
    for corner in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)):
        img.putpixel(corner, (0, 0, 0, 0))
    return img


def back(w, h):
    img = blank(w, h, PAPER)
    for x in range(2, w - 2):
        for y in range(2, h - 2):
            img.putpixel((x, y), (206, 60, 66, 255) if (x + y) % 4 == 0 or (x - y) % 4 == 0 else (150, 28, 38, 255))
    return img


def sheet(w, h, face):
    img = Image.new("RGBA", (13 * w, 5 * h), (0, 0, 0, 0))
    for suit in range(4):
        for rank in range(13):
            card = blank(w, h, PAPER)
            face(card, RANKS[rank], suit, RED if suit in (1, 2) else BLACK)
            img.paste(card, (rank * w, suit * h))
    img.paste(back(w, h), (0, 4 * h))
    return img


def big_face(card, rank, suit, color):
    stamp(card, GLYPHS[rank], 3, 3, color)
    stamp(card, SMALL[suit], 14, 3, color)
    stamp(card, BIG[suit], 6, 15, color)


def small_face(card, rank, suit, color):
    stamp(card, GLYPHS[rank], 3 if rank == "10" else 4, 2, color)
    stamp(card, SMALL[suit], 4, 11, color)


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def textures():
    gui, block = ASSETS / "textures/gui", ASSETS / "textures/block"
    gui.mkdir(parents=True, exist_ok=True)
    block.mkdir(parents=True, exist_ok=True)
    cards = sheet(24, 34, big_face)
    cards.save(gui / "cards.png")
    sheet(14, 20, small_face).save(gui / "cards_small.png")
    table_texture().save(block / "poker_table.png")
    icon = Image.new("RGBA", (64, 64), (35, 121, 74, 255))
    for rank, suit, x in ((12, 0, 7), (11, 1, 33)):
        icon.alpha_composite(cards.crop((rank * 24, suit * 34, rank * 24 + 24, suit * 34 + 34)), (x, 15))
    icon.resize((128, 128), Image.NEAREST).save(ASSETS / "icon.png")


# --- Tisch ---------------------------------------------------------------------------------
# Der Tisch ist 48 x 32 Einheiten groß (3 x 2 Blöcke) und wird Pixel für Pixel aus Schichten gebaut.
# Die Textur hat zwei Pixel pro Einheit: oben links die Aufsicht, darunter Materialproben.
TABLE_W, TABLE_D = 48, 32
SWATCH = {"leather": (0, 64), "wood": (32, 64), "metal": (64, 64),
          "chip_red": (96, 0), "chip_blue": (96, 32), "chip_black": (96, 64), "chip_white": (96, 96), "deck": (64, 96)}
RAIL, TRACK = 4, 7  # Breite des Polsters und Ende der Holzbahn, vom Rand gemessen
CUPS = [(16, 5.5), (32, 5.5), (16, 26.5), (32, 26.5), (5.5, 16), (42.5, 16)]


def depth(x, z):
    """Abstand zum ovalen Tischrand, innen positiv."""
    return 16 - math.hypot(x - min(max(x, 16), 32), z - 16)


def shade(color, factor):
    return tuple(max(0, min(255, round(c * factor))) for c in color) + (255,)


def table_texture():
    rnd = random.Random(5)
    img = Image.new("RGBA", (128, 128), (0, 0, 0, 255))
    for px in range(96):
        for pz in range(64):
            x, z = px / 2 + 0.25, pz / 2 + 0.25
            d = depth(x, z)
            grain = rnd.uniform(-1, 1)
            if d < RAIL:  # Leder, in der Mitte des Polsters heller
                color = shade((62, 34, 30), 0.8 + 0.55 * math.sin(math.pi * max(0, min(1, d / RAIL))) + 0.05 * grain)
            elif d < RAIL + 0.5 or TRACK <= d < TRACK + 0.5:
                color = shade((214, 168, 74), 1 + 0.06 * grain)
            elif d < TRACK:  # Holzbahn mit Maserung entlang des Tisches
                color = shade((122, 74, 38), 1 + 0.12 * math.sin(pz * 1.9 + math.sin(px / 9) * 2) + 0.04 * grain)
            else:
                color = shade((24, 112, 66), 0.86 + 0.028 * (d - TRACK) + 0.045 * grain)
                if 9.5 <= d < 10:
                    color = shade((120, 190, 140), 1)
            for cx, cz in CUPS:
                r = math.hypot(x - cx, z - cz)
                if r < 0.95:
                    color = shade((26, 26, 30), 1)
                elif r < 1.5:
                    color = shade((190, 194, 200), 1.1 if z < cz else 0.8)
            img.putpixel((px, pz), color)
    # Aufgedruckte Plätze für die fünf Gemeinschaftskarten
    line = (150, 208, 166, 255)
    for i in range(5):
        x0, z0 = 27 + i * 9 - 1, 27
        for dx in range(7):
            for dz in range(10):
                if dx in (0, 6) or dz in (0, 9):
                    if not (dx in (0, 6) and dz in (0, 9)):
                        img.putpixel((x0 + dx, z0 + dz), line)

    def swatch(name, size, fn):
        ox, oy = SWATCH[name]
        for x in range(size):
            for y in range(size):
                img.putpixel((ox + x, oy + y), fn(x, y))

    swatch("leather", 32, lambda x, y: shade((62, 34, 30), 1.05 - 0.05 * min(y, 8) + 0.05 * rnd.uniform(-1, 1)))
    swatch("wood", 32, lambda x, y: shade((104, 62, 32), 1 + 0.13 * math.sin(x * 1.7 + math.sin(y / 5) * 1.5)
                                          + 0.04 * rnd.uniform(-1, 1)))
    swatch("metal", 32, lambda x, y: shade((214, 168, 74), 1.05 - 0.04 * min(y, 8)))
    for name, base in (("chip_red", (196, 42, 46)), ("chip_blue", (44, 84, 176)), ("chip_black", (46, 46, 54)),
                       ("chip_white", (226, 222, 210))):
        mark = (240, 236, 224) if name != "chip_white" else (60, 96, 180)

        def chip(x, y, base=base, mark=mark):
            if y < 16:  # Seite: jede Pixelzeile ein halber Chip, mit hellen Kerben
                return shade(mark if x % 4 == 1 else base, 1 if y % 2 == 0 else 0.72)
            # Oberseite: heller Ring aus vier Kerben am Rand, dunklere Mitte
            notch = (x in (0, 5) and y in (18, 19)) or (y in (16, 21) and x in (2, 3))
            return shade(mark if notch else base, 0.75 if 1 < x < 4 and 17 < y < 20 else 1.05)

        swatch(name, 32, chip)
    red = lambda x, y: (150, 28, 38, 255) if 0 < x < 5 and 16 < y < 23 else (244, 240, 230, 255)
    swatch("deck", 32, lambda x, y: red(x, y) if y >= 16 else shade((236, 232, 220), 1 if y % 2 else 0.85))
    return img


def rectangles(mask):
    """Zerlegt eine Menge von Einheitsfeldern in möglichst große Rechtecke."""
    rest = set(mask)
    while rest:
        x0, z0 = min(rest, key=lambda c: (c[1], c[0]))
        x1 = x0
        while (x1 + 1, z0) in rest:
            x1 += 1
        z1 = z0
        while all((x, z1 + 1) in rest for x in range(x0, x1 + 1)):
            z1 += 1
        rest -= {(x, z) for x in range(x0, x1 + 1) for z in range(z0, z1 + 1)}
        yield x0, z0, x1 + 1, z1 + 1


def uv(px, py, w, h):
    return [round(v / 8, 4) for v in (px, py, px + w, py + h)]


def table_elements(x_from, z_from):
    """Alle Quader des 16 x 16 großen Ausschnitts ab (x_from, z_from), in Tischkoordinaten."""
    cells = [(x, z) for x in range(x_from, x_from + 16) for z in range(z_from, z_from + 16)]

    def ring(low, high):
        return lambda x, z: low <= depth(x + 0.5, z + 0.5) < high

    def rect(x0, z0, x1, z1):
        return lambda x, z: x0 <= x < x1 and z0 <= z < z1

    def leg(grow):
        return lambda x, z: any(rect(cx - 2 - grow, 13 - grow, cx + 2 + grow, 19 + grow)(x, z) for cx in (14, 34))

    layers = [  # Fläche, Unterkante, Oberkante, Material der Seiten
        (ring(0, 1), 11.5, 14, "leather"), (ring(1, 3), 11, 15, "leather"), (ring(3, RAIL), 11, 14.25, "leather"),
        (ring(RAIL, 99), 11, 13, "wood"), (ring(2, 99), 9, 11, "wood"),
        (leg(0), 2, 9, "wood"), (leg(1), 1, 2, "metal"), (leg(2), 0, 1, "wood"),
        (rect(16, 15, 32, 17), 3, 5, "wood"),
    ]
    elements = []
    for inside, y0, y1, material in layers:
        sx, sy = SWATCH[material]
        for x0, z0, x1, z1 in rectangles(c for c in cells if inside(*c)):
            w, d, h = x1 - x0, z1 - z0, y1 - y0
            faces = {}
            top = uv(x0 * 2, z0 * 2, w * 2, d * 2) if y1 > 11 else uv(sx, sy, w * 2, d * 2)
            if y1 != 11:
                faces["up"] = top
            faces["down"] = uv(sx, sy, w * 2, d * 2)
            sides = {"north": (w, [(x, z0 - 1) for x in range(x0, x1)]), "south": (w, [(x, z1) for x in range(x0, x1)]),
                     "west": (d, [(x0 - 1, z) for z in range(z0, z1)]), "east": (d, [(x1, z) for z in range(z0, z1)])}
            for side, (length, neighbours) in sides.items():
                if not all(inside(*n) for n in neighbours):
                    faces[side] = uv(sx, sy, length * 2, h * 2)
            elements.append(((x0, y0, z0), (x1, y1, z1), faces))

    stacks = [("chip_red", 10, 10, 2), ("chip_blue", 9, 18, 3), ("chip_black", 12.5, 20, 1.5),
              ("chip_white", 27, 20, 1), ("chip_blue", 34, 9, 1.5), ("chip_red", 36.5, 12, 3), ("chip_black", 35, 19, 2.5),
              ("chip_red", 19, 8.5, 1.5), ("chip_white", 22.5, 8, 2.5)]
    for name, x, z, h in stacks:
        if x_from <= x < x_from + 16 and z_from <= z < z_from + 16:
            sx, sy = SWATCH[name]
            for ax, az, bx, bz in ((0.5, 0, 2.5, 3), (0, 0.5, 0.5, 2.5), (2.5, 0.5, 3, 2.5)):
                faces = {"up": uv(sx + ax * 2, sy + 16 + az * 2, (bx - ax) * 2, (bz - az) * 2)}
                for side, start, length in (("north", ax, bx - ax), ("south", ax, bx - ax), ("west", az, bz - az), ("east", az, bz - az)):
                    faces[side] = uv(sx + start * 2, sy, length * 2, h * 2)
                elements.append(((x + ax, 13, z + az), (x + bx, 13 + h, z + bz), faces))
    if (x_from, z_from) == (16, 0):  # Kartenstapel des Dealers
        sx, sy = SWATCH["deck"]
        faces = {"up": uv(sx, sy + 16, 6, 8), "north": uv(sx, sy, 6, 2), "south": uv(sx, sy, 6, 2),
                 "west": uv(sx, sy, 8, 2), "east": uv(sx, sy, 8, 2)}
        elements.append(((27, 13, 8), (30, 14, 12), faces))
    return elements


def as_json(elements, dx, dz):
    return [{"from": [a[0] + dx, a[1], a[2] + dz], "to": [b[0] + dx, b[1], b[2] + dz],
             "faces": {side: {"uv": coords, "texture": "#table"} for side, coords in faces.items()}}
            for a, b, faces in elements]


def models():
    textures = {"particle": "brinkpoker:block/poker_table", "table": "brinkpoker:block/poker_table"}
    everything = []
    variants = {}
    for part in range(6):  # Spalte 0-2 von links, Zeile 0 vorn beim Spieler, Zeile 1 hinten
        column, row = part % 3, part // 3
        x, z = column * 16, 16 - row * 16
        elements = table_elements(x, z)
        everything += elements
        write(ASSETS / f"models/block/poker_table_{part}.json",
              {"parent": "minecraft:block/block", "textures": textures, "elements": as_json(elements, -x, -z)})
        for turn, facing in enumerate(("north", "east", "south", "west")):
            variant = {"model": f"brinkpoker:block/poker_table_{part}"}
            if turn:
                variant["y"] = turn * 90
            variants[f"facing={facing},part={part}"] = variant
    write(ASSETS / "blockstates/poker_table.json", {"variants": variants})
    write(ASSETS / "models/item/poker_table.json", {
        "parent": "minecraft:block/block", "textures": textures,
        "display": {
            "gui": {"rotation": [35, 205, 0], "translation": [0, -1, 0], "scale": [0.34, 0.34, 0.34]},
            "ground": {"translation": [0, 2, 0], "scale": [0.2, 0.2, 0.2]},
            "fixed": {"rotation": [-90, 0, 0], "translation": [0, 0, -4], "scale": [0.33, 0.33, 0.33]},
            "thirdperson_righthand": {"rotation": [75, 45, 0], "translation": [0, 2.5, 0], "scale": [0.2, 0.2, 0.2]},
            "firstperson_righthand": {"rotation": [0, 45, 0], "translation": [0, 2, 0], "scale": [0.22, 0.22, 0.22]},
            "firstperson_lefthand": {"rotation": [0, 225, 0], "translation": [0, 2, 0], "scale": [0.22, 0.22, 0.22]}},
        "elements": as_json(everything, -16, -8)})
    write(ASSETS / "items/poker_table.json",
          {"model": {"type": "minecraft:model", "model": "brinkpoker:item/poker_table"}})


def data():
    write(DATA / "brinkpoker/recipe/poker_table.json", {
        "type": "minecraft:crafting_shaped", "category": "misc",
        "key": {"C": "minecraft:green_carpet", "P": "#minecraft:planks", "S": "minecraft:stick"},
        "pattern": ["CCC", "PPP", "S S"], "result": {"id": "brinkpoker:poker_table"}})
    write(DATA / "brinkpoker/advancement/recipes/misc/poker_table.json", {
        "parent": "minecraft:recipes/root",
        "criteria": {
            "has_carpet": {"trigger": "minecraft:inventory_changed",
                           "conditions": {"items": [{"items": "minecraft:green_carpet"}]}},
            "has_the_recipe": {"trigger": "minecraft:recipe_unlocked",
                               "conditions": {"recipe": "brinkpoker:poker_table"}}},
        "requirements": [["has_the_recipe", "has_carpet"]],
        "rewards": {"recipes": ["brinkpoker:poker_table"]}})
    write(DATA / "brinkpoker/loot_table/blocks/poker_table.json", {
        "type": "minecraft:block",
        "pools": [{"rolls": 1, "conditions": [
            {"condition": "minecraft:survives_explosion"},
            # Nur das Teil mit dem Spielstand lässt den Tisch fallen, sonst gäbe es sechs Stück.
            {"condition": "minecraft:block_state_property", "block": "brinkpoker:poker_table", "properties": {"part": "1"}}],
                   "entries": [{"type": "minecraft:item", "name": "brinkpoker:poker_table"}]}]})
    write(DATA / "minecraft/tags/block/mineable/axe.json", {"values": ["brinkpoker:poker_table"]})


# Schlüssel: (Deutsch, Englisch)
TEXTS = {
    "block.brinkpoker.poker_table": ("Pokertisch", "Poker Table"),
    "brinkpoker.your_turn_far": ("Du bist am Zug! Öffne den Pokertisch.", "Your turn! Open the poker table."),
    "brinkpoker.no_space": ("Der Pokertisch braucht 3 x 2 Blöcke Platz", "The poker table needs 3 x 2 blocks of space"),
    "brinkpoker.blinds": ("Texas Hold'em  %s/%s", "Texas Hold'em  %s/%s"),
    "brinkpoker.pot": ("Pot: %s", "Pot: %s"),
    "brinkpoker.waiting": ("Warte auf Mitspieler", "Waiting for players"),
    "brinkpoker.starting": ("Gleich geht es los", "Starting soon"),
    "brinkpoker.empty": ("frei", "empty"),
    "brinkpoker.bet_amount": ("Einsatz: %s", "Bet: %s"),
    "brinkpoker.button.sit": ("Platz nehmen", "Take a seat"),
    "brinkpoker.button.stand_up": ("Aufstehen", "Stand up"),
    "brinkpoker.button.add_bot": ("+ Bot", "+ Bot"),
    "brinkpoker.button.remove_bot": ("- Bot", "- Bot"),
    "brinkpoker.button.rebuy": ("Neue Chips", "New chips"),
    "brinkpoker.button.fold": ("Passen", "Fold"),
    "brinkpoker.button.check": ("Schieben", "Check"),
    "brinkpoker.button.call": ("Mitgehen (%s)", "Call (%s)"),
    "brinkpoker.button.bet": ("Setzen", "Bet"),
    "brinkpoker.button.raise": ("Erhöhen", "Raise"),
    "brinkpoker.button.half_pot": ("1/2 Pot", "1/2 Pot"),
    "brinkpoker.button.pot": ("Pot", "Pot"),
    "brinkpoker.button.all_in": ("All-in", "All-in"),
    "brinkpoker.action.small_blind": ("Blind", "Blind"),
    "brinkpoker.action.big_blind": ("Blind", "Blind"),
    "brinkpoker.action.fold": ("Passt", "Fold"),
    "brinkpoker.action.check": ("Check", "Check"),
    "brinkpoker.action.call": ("Call", "Call"),
    "brinkpoker.action.bet": ("Setzt", "Bet"),
    "brinkpoker.action.raise": ("Erhöht", "Raise"),
    "brinkpoker.action.all_in": ("All-in", "All-in"),
    "brinkpoker.log.join": ("%s setzt sich", "%s sits down"),
    "brinkpoker.log.leave": ("%s steht auf", "%s stands up"),
    "brinkpoker.log.hand": ("Hand %s", "Hand %s"),
    "brinkpoker.log.small_blind": ("%s: Small Blind %s", "%s: small blind %s"),
    "brinkpoker.log.big_blind": ("%s: Big Blind %s", "%s: big blind %s"),
    "brinkpoker.log.fold": ("%s passt", "%s folds"),
    "brinkpoker.log.check": ("%s schiebt", "%s checks"),
    "brinkpoker.log.call": ("%s geht mit (%s)", "%s calls %s"),
    "brinkpoker.log.bet": ("%s setzt %s", "%s bets %s"),
    "brinkpoker.log.raise": ("%s erhöht auf %s", "%s raises to %s"),
    "brinkpoker.log.all_in": ("%s ist all-in (%s)", "%s is all-in (%s)"),
    "brinkpoker.log.flop": ("Flop", "Flop"),
    "brinkpoker.log.turn": ("Turn", "Turn"),
    "brinkpoker.log.river": ("River", "River"),
    "brinkpoker.log.win": ("%s gewinnt %s", "%s wins %s"),
    "brinkpoker.log.win_with": ("%s gewinnt %s: %s", "%s wins %s: %s"),
    "brinkpoker.hand.0": ("Höchste Karte", "High card"),
    "brinkpoker.hand.1": ("Ein Paar", "Pair"),
    "brinkpoker.hand.2": ("Zwei Paare", "Two pair"),
    "brinkpoker.hand.3": ("Drilling", "Three of a kind"),
    "brinkpoker.hand.4": ("Straße", "Straight"),
    "brinkpoker.hand.5": ("Flush", "Flush"),
    "brinkpoker.hand.6": ("Full House", "Full house"),
    "brinkpoker.hand.7": ("Vierling", "Four of a kind"),
    "brinkpoker.hand.8": ("Straight Flush", "Straight flush"),
    "brinkpoker.hand.9": ("Royal Flush", "Royal flush"),
}

if __name__ == "__main__":
    textures()
    models()
    data()
    for index, language in enumerate(("de_de", "en_us")):
        write(ASSETS / f"lang/{language}.json", {key: texts[index] for key, texts in TEXTS.items()})
