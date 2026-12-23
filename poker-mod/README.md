# Brinkgame Poker: Texas Hold'em für Minecraft

Fabric-Mod für **Minecraft 1.21.10**. Ein Pokertisch für bis zu acht Spieler oder Bots, gespielt wird um
Spielchips ohne Gegenwert.

## Installieren

1. [Fabric Loader](https://fabricmc.net/use/installer/) für 1.21.10 installieren.
2. [Fabric API](https://modrinth.com/mod/fabric-api/versions?g=1.21.10) für 1.21.10 in den Ordner `mods` legen.
3. `brinkgame-poker-1.21.10-1.1.0.jar` dazulegen.

Im Mehrspieler brauchen der Server **und** alle, die mitspielen, die Mod.

## Spielen

Rezept: oben drei grüne Teppiche, in der Mitte drei beliebige Bretter, unten links und rechts ein Stock.
Im Kreativmodus liegt der Pokertisch unter „Funktionale Blöcke“.

- Der Tisch braucht 3 x 2 Blöcke Platz.
- Rechtsklick auf den Tisch, dann **Platz nehmen**. Jeder startet mit 2000 Chips, Blinds sind 10/20.
- Mit **+ Bot** und **- Bot** Gegner hinzufügen oder entfernen. Ab zwei Spielern geht es von selbst los.
- Pro Zug sind 30 Sekunden Zeit. Danach wird geschoben oder gepasst, beim zweiten Mal in Folge steht man auf.
- Esc schließt nur die Ansicht, man bleibt sitzen. Wer sich mehr als acht Blöcke entfernt, steht auf.
- Wer keine Chips mehr hat, holt sich mit **Neue Chips** wieder 2000.

Gespielt wird No-Limit nach den üblichen Regeln, mit Side-Pots und geteilten Pots. Der Server mischt und
rechnet, fremde Karten schickt er erst beim Aufdecken. Der Spielstand wird nicht gespeichert.

## Bauen

Voraussetzung: JDK 21.

```bash
./gradlew build
```

Die Mod liegt danach in `build/libs/`. `./gradlew runClient` startet Minecraft direkt mit der Mod.

- `src/main/java/.../engine`: Spielregeln und Bots, ohne Minecraft, mit Tests in `src/test`
- `src/main/java`: Block, Netzwerk, Verbindung zum Spiel
- `src/client/java`: Oberfläche
- `src/gametest`: `./gradlew runClientGameTest` spielt in einem echten Client eine Runde und macht Screenshots
- `tools/make_assets.py`: erzeugt Texturen, Texte und Rezept
