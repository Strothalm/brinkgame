"""Erzeugt Texturen und JSON-Dateien der Poker-Mod. Aufruf: python3 tools/make_assets.py (braucht Pillow)."""
import json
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


def noise(size, base, spread, seed, stripes=False):
    rnd = random.Random(seed)
    img = Image.new("RGBA", (size, size))
    for y in range(size):
        row = rnd.randint(-spread, spread) if stripes else 0
        for x in range(size):
            d = row + rnd.randint(-spread, spread) // (2 if stripes else 1)
            img.putpixel((x, y), tuple(max(0, min(255, c + d)) for c in base) + (255,))
    return img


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
    wood = noise(16, (92, 58, 30), 9, 1, True)
    wood.save(block / "poker_table_wood.png")
    felt = noise(16, (35, 121, 74), 5, 2)
    for i in range(16):
        for j in (0, 1, 14, 15):
            felt.putpixel((i, j), wood.getpixel((i, j)))
            felt.putpixel((j, i), wood.getpixel((i, j)))
    stamp(felt, SMALL[0], 4, 4, (24, 88, 53, 255))
    felt.save(block / "poker_table_top.png")
    icon = Image.new("RGBA", (64, 64), (35, 121, 74, 255))
    for rank, suit, x in ((12, 0, 7), (11, 1, 33)):
        icon.alpha_composite(cards.crop((rank * 24, suit * 34, rank * 24 + 24, suit * 34 + 34)), (x, 15))
    icon.resize((128, 128), Image.NEAREST).save(ASSETS / "icon.png")


def box(start, end, faces):
    return {"from": start, "to": end, "faces": {side: {"texture": tex} for side, tex in faces.items()}}


def models():
    sides = {s: "#wood" for s in ("north", "south", "east", "west")}
    write(ASSETS / "blockstates/poker_table.json", {"variants": {"": {"model": "brinkpoker:block/poker_table"}}})
    write(ASSETS / "items/poker_table.json",
          {"model": {"type": "minecraft:model", "model": "brinkpoker:block/poker_table"}})
    write(ASSETS / "models/block/poker_table.json", {
        "parent": "minecraft:block/block",
        "textures": {"particle": "#wood", "wood": "brinkpoker:block/poker_table_wood",
                     "top": "brinkpoker:block/poker_table_top"},
        "elements": [
            box([0, 11, 0], [16, 15, 16], {**sides, "down": "#wood", "up": "#top"}),
            box([6, 2, 6], [10, 11, 10], sides),
            box([3, 0, 3], [13, 2, 13], {**sides, "down": "#wood", "up": "#wood"}),
        ]})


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
        "pools": [{"rolls": 1, "conditions": [{"condition": "minecraft:survives_explosion"}],
                   "entries": [{"type": "minecraft:item", "name": "brinkpoker:poker_table"}]}]})
    write(DATA / "minecraft/tags/block/mineable/axe.json", {"values": ["brinkpoker:poker_table"]})


# Schlüssel: (Deutsch, Englisch)
TEXTS = {
    "block.brinkpoker.poker_table": ("Pokertisch", "Poker Table"),
    "brinkpoker.your_turn_far": ("Du bist am Zug! Öffne den Pokertisch.", "Your turn! Open the poker table."),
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
