# Übergabe

## Ziel der Sitzung
Versionsnummer gut sichtbar machen und den Update-Ablauf von EchoWP-Mail übernehmen (Version 1.2.1,
Windows und Android).

## Erledigt
- Windows: Versionsschild `v1.2.1` oben neben dem Logo (`#verChip`) und rechts in der Statusleiste (`#statusVer`),
  beides öffnet „Info“ (zeigt Version groß und ggf. verfügbares Update).
- `src/main/updates.cjs`: Release auswerten (Tag `v1.2.3` oder `v1.2.3-build-N`), Setup `EchoWP-Texter-Setup.exe`,
  Download mit Fortschritt, Größe + SHA-256 (GitHub-`digest`, sonst `<setup>.sha256`/`SHA256SUMS.txt`; ohne Prüfsumme
  Abbruch wie Mail), nur von `github.com/EchoWP-Design/echowp-texter/releases/download/`.
- `main.cjs`: ein gemeinsamer Update-Zustand für alle Tabs/Fenster (`updates:state` wird an alle Tabs gesendet),
  GitHub höchstens alle 10 Min. gefragt. Installieren: laden → alle Fenster schließen (Speichern-Rückfrage je Tab) →
  bei `will-quit` Setup mit `/S --updated --force-run` starten (NSIS startet die App neu, mit `--updated` → Toast).
  Bricht der Nutzer das Schließen ab, bleibt das Update geladen (Laufband „ist geladen – Anklicken zum Installieren“).
  Selbst-Update nur, wenn `Uninstall EchoWP-Texter.exe` neben der EXE liegt; sonst Browser-Download.
- Oberfläche: gelbes Laufband ganz oben (`#updateTicker`, Laufschrift, steht bei „Bewegung reduzieren“ still),
  „Was ist neu?“, ✕ = bis zur nächsten Version ausblenden (`skippedVersion`), tägliche Prüfung.
- Android (`mobile/lib/updater.dart`): `UpdateController` + `UpdateTickerFrame` + `Marquee` wie Mail, Laufband auf allen
  Bildschirmen, Antippen öffnet die passende APK (arm64 / 32-Bit) im Browser, Versionsschild in der Kopfleiste,
  Einstellungen mit „Nach Updates suchen“/„Jetzt updaten“ und Version groß. Build-Nummer per `TEXTER_BUILD`.
- CI: Windows-Release hängt zusätzlich `EchoWP-Texter-Setup.exe.sha256` an; Android-Build setzt `TEXTER_BUILD`.
- Tests: `test/updates.test.cjs` (6, u. a. Prüfsumme falsch/fehlt, Versionen gleich in package.json/pubspec/updater.dart/README),
  e2e prüft Versionsschild, Laufband, ✕, Laden + Installationsstart (`ECHOWP_UPDATE_DRYRUN=1`).
  Flutter: 22 Tests grün, `flutter analyze` ohne Befund (lokal Flutter 3.50.1).

## Offen / nächster Schritt
- Release `v1.2.0` wurde vor dem Merge angelegt und ist aus dem alten Stand (bc6ef7c) gebaut – ohne Versionsschild
  und Laufband. Deshalb Version 1.2.1: PR mergen, dann Release `v1.2.1` anlegen. Das Update 1.2.0 → 1.2.1 läuft noch
  über den alten Hinweis (Browser-Download), ab 1.2.1 installiert die App selbst.
- Jan testet unter Windows mit dem ersten Release nach 1.2.1 (z. B. 1.2.2) das stille Installieren + Neustart.
- Phase 4: eigene Code-Signatur.

## Entscheidungen
- Windows lädt und installiert in der App (wie Mail unter Windows), Android lädt über den Browser (wie Mail: keine
  Installationsberechtigung, sonst Play Protect). Kein electron-updater (Teil-Updates hatte Jan abgelehnt).
- Tags bleiben `v1.2.3`; `-build-N` wird nur toleriert.

## Bekannte Probleme
- Stilles Setup installiert in den bisherigen Ordner (aus der Registry); auf echtem Windows noch nicht ausprobiert.
- Mehrere Fenster: bricht man das Schließen in einem ab, sind die anderen schon zu.

## Zustand
Branch `claude/project-thread-w9sjeo`, Version 1.2.1. Kern-Tests und e2e lokal (Linux, xvfb) grün.
