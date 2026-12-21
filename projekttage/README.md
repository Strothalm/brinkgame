# Projekttage

Website für die Projektwahl. Schüler melden sich mit einem Code an, der an ihre Schul-E-Mail geht,
geben Name und Klasse an, lesen die Projektbeschreibungen und speichern ihre Top 5.
Die Verwaltung unter `/admin` zeigt alle Schüler sortier- und filterbar, schlägt eine Einteilung vor
und speichert alles als PDF oder Tabelle (CSV).

## Einteilung

Jedes Projekt hat eine maximale Schüleranzahl und einen Schwierigkeitsgrad von 1 bis 5. Unter „Einteilung“
schlägt das Programm vor, wer in welches Projekt kommt:

- Jeder bekommt möglichst seinen höchsten Wunsch.
- Bei zu vielen Anfragen kommen in Projekten ab Stufe 4 ältere Jahrgänge zuerst. In den anderen zählt der
  höhere Wunsch, danach das Los. Das Los steht pro Person fest, neu berechnen würfelt also nicht neu.
- „Für Projekt nicht geeignet“ schließt das Projekt aus. Ohne Projektangabe schließt es alle aus.

Admins können jeden Platz von Hand ändern, auch über die Kapazität hinaus. Diese Plätze bleiben bei
jeder neuen Berechnung bestehen. Ein gespeicherter Stand (PDF und Tabelle) ist danach unveränderlich,
er lässt sich nur löschen.

## Ausprobieren

```bash
pip install -r requirements.txt
```

```bash
python app.py testserver
```

Dann http://127.0.0.1:8000 öffnen. Codes und das zufällige Admin-Passwort stehen in der Konsole.
Es werden keine E-Mails verschickt. Den Testserver nicht mit echten Daten benutzen.

## Auf dem Schulserver einrichten

Nötig sind Docker, eine Adresse (z. B. `projekttage.meine-schule.de`), die auf den Server zeigt,
und die Zugangsdaten eines Mail-Kontos der Schule.

1. `.env.example` nach `.env` kopieren und ausfüllen. Danach `chmod 600 .env`.
2. Starten:

   ```bash
   docker compose up -d --build
   ```

3. Admin anlegen. Das Passwort wird verdeckt abgefragt:

   ```bash
   docker compose exec app python app.py admin-anlegen name@meine-schule.de
   ```

4. `https://<HOST>/admin` öffnen und die Projekte eintragen.

Caddy holt das HTTPS-Zertifikat selbst, wenn der Server aus dem Internet erreichbar ist.
Bei einem rein internen Server muss die IT ein eigenes Zertifikat im `Caddyfile` eintragen.
Läuft schon ein Webserver, kann er Caddy ersetzen. Er muss `X-Forwarded-For` und
`X-Forwarded-Proto` selbst setzen, und die App darf nur über ihn erreichbar sein.

Die Datenbank liegt im Docker-Volume `daten`. Sie entsteht beim ersten Start automatisch.

## Sicherheit

- Code: acht Ziffern, 10 Minuten gültig, einmal nutzbar, fünf Versuche, nur im anfordernden Browser.
- Admin: Passwort (mindestens 12 Zeichen) und E-Mail-Code. Es gibt kein Standardkonto, und im Browser
  lassen sich keine Admins anlegen. Wer Zugriff auf den Server hat, kann es.
- Passwörter, Codes und Sitzungen stehen nur als Hash in der Datenbank. Die übrigen Daten sind dort
  lesbar, deshalb sollte die Festplatte des Servers verschlüsselt sein.
- Die Seiten kommen ohne JavaScript aus, der Browser blockiert es zusätzlich.
- Änderungen, Löschungen und Exporte der Admins stehen im Protokoll unter „Daten“.

Tests (brauchen zusätzlich `pip install pypdf`): `python -m unittest discover tests`

## Datenschutz

Vor dem Start mit Schulleitung und Datenschutzbeauftragten klären. Hinweise zu Schülern sachlich
formulieren: Betroffene haben ein Auskunftsrecht (Art. 15 DSGVO). Nach den Projekttagen unter
„Daten“ alle Schülerdaten samt gespeicherten Ständen löschen, ebenso heruntergeladene Exporte und Backups.
