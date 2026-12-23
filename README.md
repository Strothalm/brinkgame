# Brinkgame

Quizshow für eure Runde: Ein Moderator leitet, alle anderen buzzern und antworten im Sprachchat.
Board mit Kategorien und Punktwerten, Risiko-Felder, Finale, Teams und Einzelspieler gemischt,
Kamera-Leiste, vier Designs, 13 Fragenpakete mit 2600 Fragen und ein Paket-Editor.

```
client/   Windows-App (Electron) und Web-Oberfläche
server/   Spielserver (Node.js, WebSocket)
deploy/   Docker-Dateien für den eigenen Server (Spielserver, TLS, TURN)
tools/    Testlauf mit mehreren Clients, Icon-Erzeugung
poker-mod/ Texas Hold'em als Fabric-Mod für Minecraft 1.21.10, siehe poker-mod/README.md
```

## 1. Die App bauen (Windows-exe)

Voraussetzung: [Node.js 20 oder neuer](https://nodejs.org).

```bash
cd client
npm install
npm run dist
```

Danach liegen in `client/release/`:

- `Brinkgame-1.0.0-portable.exe`: eine einzelne Datei, startet ohne Installation.
- `Brinkgame-1.0.0-win-x64.zip`: entpackter Ordner, startet schneller als die portable Datei.

Die exe ist nicht signiert. Windows zeigt beim ersten Start „Der Computer wurde durch Windows
geschützt“. Mit „Weitere Informationen“ und „Trotzdem ausführen“ geht es weiter. Wer das
vermeiden will, braucht ein Code-Signing-Zertifikat.

Zum Entwickeln: `npm start` baut und öffnet die App direkt.

## Weitere Downloads

- **Brinkgame.exe (nevercrash.de):** https://nevercrash.de/share/yu9yAw2i
  Das ist nur die Programmhülle von Electron (211 MB, Version 1.0.0.0, Stand 13.11.). Ihr fehlt die Datei
  `resources/app.asar` mit dem Spiel, **allein startet sie das Spiel nicht**. Zum Spielen die portable
  Datei `Brinkgame-1.7.0-portable.exe` vom Branch `windows-exe` nehmen. Der Link läuft über einen
  eigenen Server und kann ablaufen.

## 2. Den Server starten

### Schnell zum Ausprobieren (ein PC im Heimnetz)

```bash
cd client && npm install && npm run build   # baut auch die Web-Oberfläche
cd ../server && npm install && npm start
```

Der Server hört auf Port 8787. In der App als Adresse `IP-des-PCs:8787` eintragen.
Im selben Netz funktionieren Voice und Kamera ohne weitere Einrichtung.

### Dauerhaft auf einem Server: ein Befehl

Auf einem Linux-Server (egal bei welchem Anbieter) den Quellcode entpacken, in den Ordner
wechseln und eingeben:

```bash
sudo bash install-server.sh
```

Das Skript installiert Docker, erkennt die IP-Adresse, erzeugt alle Schlüssel, öffnet die
Ports auf dem Server (wenn dort eine Firewall läuft), startet alles und schreibt am Ende die
**Verbindungsdaten** in die Konsole und in die Datei `VERBINDUNG.txt`. Es muss nichts
konfiguriert werden. Das erste Mal dauert es einige Minuten, weil der Server gebaut wird.

Danach in der App unter „Server hinzufügen" die angezeigte Adresse eintragen.

Optionen: `--domain brink.example.de` (HTTPS), `--no-domain`, `--password GEHEIM`,
`--name "Mein Server"`, `--remove` (stoppt und entfernt den Server). Erneut ausführen ist
ungefährlich, Einstellungen und Schlüssel bleiben erhalten.

Wichtig: Eine Firewall **beim Anbieter** (zum Beispiel im Webpanel) kann das Skript nicht
ändern. Die offenen Ports stehen in der Ausgabe des Skripts.

Wer lieber von Hand arbeitet, findet die einzelnen Schritte hier:

### Dauerhaft auf einem Server von Hand (Docker, mit oder ohne Domain)

Gilt für jeden Linux-Server, egal bei welchem Anbieter (Hetzner, NovaCloud, eigener Rechner).
Ein kleiner Server reicht (2 vCPU, 4 GB RAM). Voice und Kamera laufen direkt zwischen den
Spielern. Der Server vermittelt nur, und über TURN läuft der Verkehr der Spieler, die sich nicht
direkt erreichen.

**Eine Domain ist nicht nötig.** Die Windows-App verbindet sich auch direkt mit der IP-Adresse
des Servers. Eine Domain mit HTTPS braucht man nur, wenn jemand im **Browser** (z. B. iPad) mit
Mikrofon und Kamera spielen soll, denn Browser erlauben beides nur über HTTPS.

1. Linux-Server mit Docker: `curl -fsSL https://get.docker.com | sh`
2. Firewall (beim Anbieter oder `ufw`) öffnen:

   | Port | Protokoll | Zweck | Wann |
   |---|---|---|---|
   | 8787 | TCP | Spielserver | ohne Domain |
   | 80, 443 | TCP | Spielserver mit HTTPS | mit Domain |
   | 3478 | TCP und UDP | TURN (Sprache und Kamera) | immer |
   | 49160 bis 49400 | UDP | TURN-Medienports | immer |

3. Projekt auf den Server kopieren und Einstellungen anlegen:

   ```bash
   cd deploy
   cp .env.example .env
   openssl rand -hex 32     # Ausgabe als TURN_SECRET verwenden
   nano .env                # PUBLIC_IP und TURN_SECRET eintragen
   ```

4. Starten, **ohne Domain**:

   ```bash
   docker compose up -d --build
   ```

   In der App als Server nur die IP eintragen, z. B. `203.0.113.10`. Der Port 8787 wird
   automatisch ergänzt. Im Browser läuft die Oberfläche dann unter `http://203.0.113.10:8787`,
   dort ohne Mikrofon und Kamera.

   **Mit Domain (HTTPS):** Die Domain per A-Eintrag auf die IP zeigen lassen. In `.env` die
   Zeilen `DOMAIN=…` und `HTTP_BIND=127.0.0.1` einkommentieren und ausfüllen, dann starten mit:

   ```bash
   docker compose --profile https up -d --build
   ```

   In der App als Server die Domain eintragen, z. B. `brink.example.de`. Caddy holt das
   Zertifikat selbst. Im Browser gehen dann auch Mikrofon und Kamera.

Prüfen: `docker compose ps` zeigt die laufenden Dienste, `docker compose logs brinkgame` das
Protokoll. Im Browser gibt es kein Anti-Cheat.

Mehrere Server: Jeder Server ist unabhängig. In der App lassen sich beliebig viele eintragen.

Einstellungen des Servers (Umgebungsvariablen): `PORT`, `SERVER_NAME`, `SERVER_PASSWORD`,
`MAX_LOBBIES`, `STUN_URLS`, `TURN_URLS`, `TURN_SECRET` (oder `TURN_USER` und `TURN_PASS`).

## 2b. iPhone und iPad

Eine native iOS-App gibt es nicht (dafür bräuchte man einen Mac mit Xcode und ein Apple-Entwicklerkonto).
Stattdessen läuft Brinkgame im Safari-Browser und lässt sich wie eine App auf den Home-Bildschirm legen.

1. Server mit **Domain und HTTPS** betreiben (siehe oben, `install-server.sh` mit Domain). Safari erlaubt
   Mikrofon und Kamera nur über HTTPS. Ohne HTTPS kann man mitspielen, aber weder sprechen noch senden.
2. Auf dem iPhone oder iPad die Adresse des Servers in **Safari** öffnen.
3. Teilen-Symbol, dann **Zum Home-Bildschirm**. Brinkgame startet danach im Vollbild mit eigenem Symbol.
4. Beim ersten Beitritt Mikrofon und Kamera erlauben. Ton startet erst nach dem ersten Tippen
   (Einschränkung von iOS).

Das Layout passt sich Handy und Tablet im Hochformat an: Das Board scrollt seitlich, Spieler und Regeln
stehen untereinander, die Kameras laufen als Leiste unten. Geprüft ist das mit iPhone- und iPad-Emulation
(`node tools/e2e-mobile.cjs`), nicht auf einem echten Gerät. Anti-Cheat gibt es im Browser nicht. Der
Moderator sieht in der Lobby, wer im Browser spielt.

## 3. So läuft eine Runde

1. Namen eingeben, Server wählen, Lobby erstellen. Wer die Lobby erstellt, moderiert.
2. Die anderen treten mit dem fünfstelligen Code bei. Die App bleibt verbunden, solange man in der
   Lobby ist, und verbindet sich nach einem Abbruch von selbst neu. Der Platz bleibt reserviert.
3. Der Moderator wählt Pakete (und auf Wunsch einzelne Kategorien), stellt die Regeln ein und
   startet. Mit „Board ansehen“ kann er vorher Kategorien und einzelne Fragen austauschen.
4. Wer dran ist, wählt ein Feld. Der Moderator liest vor und gibt die Antwort frei (Taste `B`).
5. **Wer das Feld wählt, antwortet** (Standard). Das wählende Team, oder die einzelne Spielerin,
   beantwortet die Frage selbst. Es gibt kein Buzzer-Rennen. Danach ist reihum das nächste Team
   dran, nicht automatisch der Gewinner. Antwortet das Team falsch, dürfen die anderen klauen:
   Dann buzzern sie mit der Leertaste, der Server entscheidet, wer zuerst war, und gleicht dabei
   unterschiedliche Verbindungszeiten aus. Wer zu früh drückt, ist kurz gesperrt. Das lässt sich
   ausschalten („Nach einer falschen Antwort dürfen die anderen klauen"). In den Regeln gibt es
   auch die klassische Variante „Wer zuerst buzzert": Alle buzzern, wer zuerst ist, antwortet.
6. Wer antwortet, bleibt laut. Alle anderen dürfen weiterreden, werden aber leiser gestellt
   (Standard 20 %). Jeder stellt diesen Wert für sich ein: Einstellungen → Sprachchat.
7. Der Moderator sieht die Lösung und drückt `R` (richtig) oder `F` (falsch). Punkte werden
   automatisch verteilt. `Rückgängig` nimmt den letzten Schritt zurück.

**Teams:** Im Modus „Teams und Einzelspieler“ kann jeder ein Team gründen, einem beitreten oder
allein bleiben. Teams und Einzelspieler stehen in derselben Wertung. Im Modus „Jeder für sich“
gibt es keine Teams. Der Sprachkanal ist immer für alle offen.

**Voreinstellungen:** Regeln und Paketauswahl lassen sich unter einem Namen speichern und später
mit einem Klick laden.

### Der Dümmste fliegt

Eine Spielart für zwischendurch, einzuschalten in der Lobby unter **Regeln, Spielart**. Wer ausscheidet, schaut nur noch zu.
Wer am Ende übrig bleibt, gewinnt. Das Finale entfällt. Es gibt drei Arten, rauszufliegen:

**Abstimmung (Standard)**
- Jeder bekommt **Leben**. Wie viele (1 bis 5, normal 2), stellt der Moderator vor dem Start ein.
- Alle werden **strikt der Reihe nach** drangenommen. Wer an der Reihe ist, wählt ein Feld und beantwortet es selbst, der Moderator
  bewertet. Eine **Runde** besteht aus zwei Fragen pro Spieler: bei A, B, C also A, B, C, A, B, C. Klauen gibt es nicht.
- Nach jeder Runde **stimmen alle Spieler ab**, wer der Dümmste war. Niemand stimmt für sich selbst (oder das eigene Team).
  Beim Abstimmen sehen alle, wie jeder in dieser Runde abgeschnitten hat, und können die Fragen der Runde aufklappen.
- Der Moderator wertet die Abstimmung aus. Wer die meisten Stimmen hat, verliert ein Leben. Bei Gleichstand verliert, wer
  weniger Punkte hat, und bei gleichen Punkten verlieren alle Beteiligten. Ohne eine einzige Stimme passiert nichts.
  Wer noch nicht abgestimmt hat, zählt nicht mit. Stimmen sind erst nach der Auswertung sichtbar, dann auch, wer wen gewählt hat.

**Falsche Antwort**
- Wie oben, aber ohne Abstimmung: Eine **falsche Antwort kostet ein Leben**, eine richtige gibt die Punkte.

**Wenigste Punkte**
- Nach einer festen Zahl von Fragen scheidet das Team oder der Spieler mit den **wenigsten Punkten** aus. Die Zahl (2 bis 10)
  stellt der Moderator ein oder lässt sie auf **Automatisch** (bei drei Teilnehmern alle 6 Fragen, bei 20 alle 3).
- **Gleichstand:** Es fliegt, wer weniger richtig geantwortet hat, danach, wer mehr falsch geantwortet hat. Ist es dann noch
  gleich, fliegt diesmal niemand, und die nächste Frage entscheidet.

**In allen Arten**
- Wer ausgeschieden ist, kann nicht mehr wählen, buzzern, klauen oder abstimmen. Kamera und Sprache bleiben an. Wer nicht möchte,
  dass Ausgeschiedene weiter mitreden, kann in der Kameraleiste auf den Spieler klicken und **Für alle stummschalten** wählen.
- Bei den Arten mit Leben bleibt die Reihenfolge auch beim Wechsel auf das nächste Board gleich. Der Moderator kann Leben im Tab
  **Punkte** korrigieren (mindestens ein Leben bleibt). „Rückgängig“ nimmt auch eine Auswertung oder einen Rauswurf zurück.
- Ein Spieler, der nach dem Start vom Moderator zum Spieler gemacht wird, oder wer mitten im Spiel das Team wechselt, zählt
  als ausgeschieden.
- Mindestens zwei Spieler oder Teams sind nötig.

### Online ohne Sprachchat: Antworten tippen

In der Lobby unter **Regeln, Buzzer und Wertung** gibt es **Antworten tippen statt sprechen**. Das ist für Runden ohne Sprachchat,
zum Beispiel online ohne Discord. Der Moderator stellt es vor dem Start ein, alle sehen es in der Zusammenfassung.

- Wer antworten darf (bei einem Team alle Mitglieder), bekommt ein Eingabefeld und schickt die Antwort mit Enter ab. Bis der
  Moderator bewertet, lässt sich die Antwort ändern, die letzte zählt.
- Der **Moderator sieht die Antwort sofort** neben den Knöpfen Richtig und Falsch und bewertet wie sonst auch (Tasten `R` und `F`).
- Die anderen Spieler sehen zuerst nur „Die Antwort ist eingegangen“. Nach der Bewertung steht die getippte Antwort für alle da,
  auch die falschen Versuche beim Klauen.
- Schließt der Moderator eine Frage mit „Auflösen“, ohne zu bewerten, wird die getippte Antwort verworfen.
- Die Sprachfunktion der App bleibt daneben bestehen und lässt sich stummschalten. Das Mikrofon wird beim Betreten der Lobby
  weiterhin angefragt.
- Funktioniert in allen Spielarten, auch bei Risiko-Feldern. Das Finale hat seine eigene getippte Antwort.

### Facematch (Duell-Abstimmung mit Bildern)

Eine zweite Spielart neben der Quizshow, nach dem Vorbild der alten Facemash-Seite. In der Lobby wählt der Moderator oben im
rechten Feld **Spiel: Facematch**. Alle Spieler sind dabei, die Quizregeln und Pakete gelten dann nicht.

1. **Bilder ablegen** (nur der Moderator): bis zu **200** Bilder. Viele auf einmal in das Feld oder irgendwo auf die Seite ziehen,
   per Klick mehrere Dateien auswählen oder mit **Strg+V** einfügen. Die Bilder werden im Browser verkleinert (höchstens 640 px,
   dazu eine kleine Vorschau für die Listen) und vier gleichzeitig hochgeladen, ein Fortschrittsbalken zeigt den Stand. 200 Bilder
   brauchen im Test wenige Sekunden. Passen nicht alle, steht da, wie viele übrig blieben.
2. **Namen sind freiwillig.** Ein Bild ohne Namen heißt „Bild 17“ (die Nummer bleibt, auch wenn andere gelöscht werden). Der Name
   lässt sich in jedem Feld eintragen oder ändern, auch während der Abstimmung und **nach dem Ergebnis**: Im Ergebnis hat jedes Bild
   ohne Namen ein Namensfeld (nur beim Moderator), und der neue Name steht sofort bei allen in der Wertung. Löschen einzelner Bilder
   und „Alle löschen“ brauchen einen zweiten Klick.
3. **Duelle pro Person** (Moderator, vor dem Start): Automatisch (12 bei kleinen Gruppen, bei großen etwa eins pro Bild, höchstens 100),
   oder 12, 25, 50, 100, 200. Nie mehr, als es Paare gibt.
4. **Abstimmung starten.** Jeder (alle Spieler und der Moderator) bekommt Duelle mit zwei Bildern und tippt auf das bessere oder
   drückt `←` und `→`. Jedes Paar kommt pro Person höchstens einmal. Die Auswahl zeigt zuerst die Bilder, die diese Person am
   seltensten gesehen hat, und nimmt davon möglichst ausgeglichene Paare. Bei 200 Bildern und 100 Duellen sieht also jeder alle 200
   genau einmal. Zuschauer stimmen nicht ab.
5. **Ergebnis zeigen** (der Moderator, mit zweitem Klick zur Sicherheit): Alle sehen Podest mit den ersten drei, die gesamte
   Elo-Wertung (Start 1500, K-Faktor 32, mit Siegen und Niederlagen) und wer wen auf Platz 1 gesetzt hat. Bis dahin sieht niemand
   die Stimmen der anderen, auch nicht in den Daten, die der Server schickt.
6. **Neue Runde:** Die Bilder und Namen bleiben, nur die Stimmen werden gelöscht. Oder zurück zur Quizshow umschalten.

Technik und Grenzen: Der **Server** hält Bilder, Namen, Stimmzettel und Ergebnis, nicht die App. Die Bilder liegen nur im
Arbeitsspeicher der Lobby und verschwinden mit ihr: höchstens 450 KB je Bild und **64 MB je Lobby zusammen**. Die App zielt auf
etwa 160 KB je Bild, 200 Bilder brauchen also rund 30 MB. Die Bilder werden unter `/fm/<Lobbycode>/<Bild>?k=<Schlüssel>` ausgeliefert
(mit `&s=t` die kleine Vorschau, die Listen und die Wertung benutzen). Den Schlüssel bekommen nur Mitglieder der Lobby, der Server liefert
nur JPG, PNG, GIF und WebP (anhand der ersten Bytes geprüft). Wer neu verbindet, behält seinen Stimmzettel. Lade nur Bilder hoch, bei
denen die Abgebildeten einverstanden sind: Alle Mitspieler sehen die Bilder.

Der Server nimmt pro Verbindung höchstens 80 Nachrichten pro Sekunde an. Früher wurde alles darüber **stumm verworfen**, jetzt
antwortet er „zu schnell“ (`rate`), und die App wartet kurz und versucht es noch einmal. Ohne das wären beim Hochladen vieler Bilder
einzelne verloren gegangen. Auch zu große Nachrichten bekommen jetzt eine Antwort (`too_big`) statt Schweigen.

### Tests

- `node tools/e2e-elim.cjs "" points`, `"" lives`: Browser-Test der beiden Rauswurf-Arten.
- `node tools/e2e-online.cjs`: Browser-Test mit getippten Antworten und Abstimmung bis zum Sieger.
- `node tools/e2e-facematch.cjs` (mit `PHONE=1` spielt eine Person auf einem iPhone): Browser-Test von Facematch mit 60 Bildern auf einmal (Dateiauswahl und Ablegen), Einfügen, Namen später, Abstimmung, Ergebnis und neuer Runde.
- `node tools/e2e-facematch-200.cjs`: 205 Bilder auf einmal (200 passen), 100 Duelle, Ergebnis mit 200 Zeilen. Dauert gut zwei Minuten.
- `node tools/fuzz-game.mjs 1500 vote` (auch `lives`, `points`, `off`): Zufallsprüfung der Spiellogik ohne Netzwerk. Tausende
  Spiele mit zufälligen Aktionen, nach jedem Schritt werden feste Regeln geprüft (Reihenfolge, Leben, Rückgängig stellt den
  Zustand exakt her, keine Abstürze). Mit gesteuerter Uhr, also wiederholbar: Dieselbe Zahl liefert dasselbe Spiel.

## 3b. Aussehen

Unter Einstellungen → Design wählt jeder für sich:

- ein **Design**: Schlicht (Standard, ruhig und grau), Neon, Studio, Papier oder Arcade,
- einen **Hintergrund**: Wald, Berge, Strand, Stadt bei Nacht, Sternenhimmel oder ein eigenes Bild
  von deinem PC. „Nur Farbe" schaltet das Foto aus. Abdunkeln und Unschärfe sind einstellbar.

Die Fotos stammen von Unsplash (Unsplash-Lizenz: frei nutzbar, keine Namensnennung nötig).
Fotografen, soweit bekannt, stehen unter dem Reiter in der App.

**Schwierigkeit:** Der Moderator wählt sie je Paket (Gemischt, Leicht, Mittel, Schwer) oder für
alle Pakete auf einmal. Gemischt steigert sich von einfach (100) bis schwer (500). Bei Leicht sind
alle fünf Zeilen eher einfach, bei Schwer durchgehend schwer. Die Punktwerte bleiben 100 bis 500.

## 4. Fragenpakete

Mitgeliefert: YouTuber, Streamer & Twitch, Influencer & Social Media, Orte & Sehenswürdigkeiten,
Welt & Geografie, Flaggen, Allgemeinwissen, Film & Serien, Musik, Gaming, Sport,
Wissenschaft & Natur, Historische Personen. Je 200 Fragen in 10 Kategorien.

Unter „Fragenpakete“ in der App:

- Suchleiste über Frage, Antwort und Kategorie, dazu Filter nach Wert und Status.
- Einzelne Fragen ausschalten, ändern oder löschen. Die Treffer einer Suche lassen sich auf
  einmal ausschalten oder löschen.
- Eigene Fragen und Kategorien hinzufügen, auch mit Bild.
- Neue Pakete anlegen, Pakete kopieren, als Datei exportieren und importieren.
- Mitgelieferte Pakete lassen sich jederzeit zurücksetzen.

Viele Fragen auf einmal: „Als Text einfügen“ nimmt Zeilen in diesem Format an.

```
# Hauptstädte
1 | Die Hauptstadt von Frankreich. | Paris
2 | Die Hauptstadt von Kanada. | Ottawa | nicht Toronto
```

Die erste Zahl ist der Wert (1 bis 5 für 100 bis 500), der letzte Teil ein optionaler Hinweis
für den Moderator. Eine Kategorie ist spielbar, sobald sie für jeden Wert mindestens eine aktive
Frage hat. Die mitgelieferten Pakete liegen im selben Format in `client/packs/`.

Die Fragen wurden von Hand geschrieben und geprüft, bei 2600 Stück können trotzdem Fehler dabei
sein, vor allem bei Creatorn, deren Zahlen sich schnell ändern. Der Moderator hat immer das
letzte Wort und kann Punkte korrigieren.

### Tonfragen („Wie heißt der Song?“)

Im Paket Musik gibt es die Kategorie **Wie heißt der Song?** mit 31 Songs. Bei 21 davon gibt es zwei Fragen:
mal wird der **Titel** gefragt („Wie heißt dieser Song?“), mal der **Künstler** („Wer singt diesen Song?“).
Derselbe Song kommt nie zweimal auf ein Board. Bei diesen Fragen spielt die
App allen Spielern gleichzeitig einen 30-Sekunden-Ausschnitt vor. Die Ausschnitte liegen **nicht** im Projekt:
Im Paket steht nur die Deezer-Titelnummer, der **Server** holt beim Spielen einen frischen Vorschau-Link
(`/audio/dz/<Nummer>`) und leitet die App dorthin. Dafür muss der Server das Internet erreichen.
Ein Ausschnitt lässt sich mit „Nochmal hören“ wiederholen, die Lautstärke steht in den Einstellungen.

Schreibweise in einer Paketdatei:

```
3 | [snd:dz:846446152] Wie heißt dieser Song? | GTA | Künstler: Standart Skill
2! | [snd:dz:3090545901] Wie heißt dieser Song? | Photoshop | Künstler: ApoRed
```

Ein `!` hinter der Stufe hält die Frage **immer in ihrer Zeile** (hier Stufe 2, also 200 Punkte), egal welche
Schwierigkeit gewählt ist. So bleibt „Photoshop“ immer bei 200. Die Songs sind Studioversionen und eher keine
Superhits. Welcher Song zu welcher Stufe gehört, ist meine Einschätzung und lässt sich in der Datei
`client/packs/09-musik-mehr-songs.txt` ändern. Auf dem Handy startet der Ton nur nach einem Tippen.

## 5. Anti-Cheat

Der Moderator schaltet es in den Regeln ein. Jeder Spieler bekommt dann eine Erklärung und muss
zustimmen. Wer ablehnt, schaut zu.

Während einer laufenden Runde sendet die App alle 2,5 Sekunden an den Server:

- die Titel der offenen Fenster und die Namen der Programme dazu,
- ob das Spielfenster im Vordergrund ist und welches Fenster stattdessen vorn liegt,
- die Anzahl der Bildschirme.

Nur der Moderator sieht das: live im Reiter „Anti-Cheat“ und als Protokoll, das sich als Datei
speichern lässt. Ereignisse während einer offenen Frage sind markiert. Bildschirminhalte,
Tastatureingaben und Dateien werden nicht übertragen. In der Lobby und nach dem Spiel wird nichts
gesendet. Der Server speichert das Protokoll nur im Arbeitsspeicher, bis die Lobby endet.

Grenzen: Ein Handy neben der Tastatur sieht niemand. Browser zeigen nur den Titel des aktiven
Tabs. Wer im Browser statt in der App spielt, wird nicht überwacht, das zeigt die Lobby an.
Es ist eine Abschreckung und eine Entscheidungshilfe für den Moderator, kein Beweis.

## 6. Technik in Kürze

- Der Server ist die einzige Wahrheit für Punkte, Buzzer und Zeiten. Die Antworten stehen nur
  beim Moderator und auf dem Server, nie bei den Spielern.
- Voice und Kamera: WebRTC direkt zwischen allen Teilnehmern. Bei vielen Spielern senkt die App
  Auflösung und Bildrate der Kamera automatisch. Bei 15 bis 20 Kameras braucht jeder eine
  ordentliche Leitung (etwa 2 Mbit/s Upload). Ton allein ist deutlich genügsamer.
- Tests: `cd server && npm test` prüft die Spiellogik. `node tools/e2e.cjs` spielt mit sechs
  Browsern eine Runde durch und legt Screenshots ab (braucht `npm install playwright`).
