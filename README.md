![EchoWP-Texter](branding/echowp-banner.png)

# EchoWP-Texter

PDF-Programm für Windows und Android im EchoWP-Design: lesen, kommentieren, bearbeiten, schwärzen, unterschreiben –
mit Menüband wie in Office und KI-Hilfe über Claude. Privat für Jan und Familie.

**Aktuelle Version: 1.2.3**

## Installieren (Windows 10/11)

1. Auf GitHub unter **Actions → Build EchoWP-Texter** den neuesten grünen Lauf öffnen und unten das Artefakt
   **EchoWP-Texter-Setup** herunterladen (ZIP entpacken). Sobald es Releases gibt: unter **Releases** `EchoWP-Texter-Setup.exe`.
2. `EchoWP-Texter-Setup-….exe` starten. Windows SmartScreen meldet „Unbekannter Herausgeber“ (das Programm ist nicht
   kostenpflichtig signiert): **Weitere Informationen → Trotzdem ausführen**.
3. Installation läuft ohne Administratorrechte nur für dein Windows-Konto.

### Als Standard-PDF-Programm festlegen

Windows erlaubt das nur über die Einstellungen:
**Einstellungen → Apps → Standard-Apps** → oben `.pdf` eintippen → aktuelles Programm anklicken → **EchoWP-Texter** →
**Als Standard festlegen**. Im Programm führt **Ansicht → Als Standard** direkt dorthin.

### Neue Version veröffentlichen (damit das Update-Laufband erscheint)

Auf GitHub **Releases → Draft a new release** → bei „Choose a tag“ `v1.2.3` eintippen (immer `v` + Versionsnummer) →
Titel z. B. „EchoWP-Texter 1.2.3“ → in die Beschreibung, was neu ist → **Publish release**. Nach ca. 5 Minuten hängt
GitHub Actions `EchoWP-Texter-Setup.exe` (mit Prüfsumme) und die Android-APKs an.

### Updates (wie bei EchoWP-Mail)

Die Versionsnummer steht gut sichtbar oben neben dem Logo (z. B. **v1.2.3**) und rechts unten in der Statusleiste;
anklicken öffnet die Info. Das Programm fragt beim Start und danach einmal täglich GitHub nach einer neuen Version.
Gibt es eine, läuft oben ein **gelbes Laufband**. Anklicken lädt das Setup **im Programm** (mit Fortschritt und
SHA-256-Prüfung), schließt alle Fenster (fragt bei ungespeicherten Änderungen nach), installiert still und startet
EchoWP-Texter neu. **✕** blendet den Hinweis bis zur nächsten Version aus; **Datei → Nach Updates suchen** zeigt ihn
wieder. Das klappt ab Version 1.2.1 – ältere Versionen (auch das Release 1.2.0, das noch ohne diese Änderungen gebaut wurde) öffnen für dieses eine Update noch den Browser-Download.

### Digital signieren

Registerkarte **Schützen → Digital signieren**. Beim ersten Mal: vorhandenes Zertifikat (.pfx/.p12) wählen oder ein
eigenes erstellen (reicht für Familie und Bekannte; Behörden verlangen ein Zertifikat einer anerkannten Stelle).
Das Zertifikat-Passwort wird bei jeder Signatur abgefragt und nie gespeichert. Das signierte Dokument wird als neue
Datei gespeichert – danach nicht mehr ändern, sonst wird die Signatur ungültig.

### KI-Hilfe einrichten

Registerkarte **KI → API-Schlüssel**: eigenen Schlüssel von [console.anthropic.com](https://console.anthropic.com/settings/keys)
eintragen. Er wird verschlüsselt nur auf deinem PC gespeichert (an dein Windows-Konto gebunden) und nie ins Programm oder
nach GitHub geschrieben. Für die KI wird das geöffnete PDF an die Claude API gesendet; die Kosten laufen über deinen Schlüssel.

## Android-App

1. Am Handy unter **Releases** die Datei `EchoWP-Texter.apk` herunterladen (vor dem ersten Release: **Actions →
   Android-App EchoWP-Texter** → neuester grüner Lauf → Artefakt **EchoWP-Texter-Android**, ZIP entpacken).
   Nur für sehr alte 32-Bit-Handys: `EchoWP-Texter-alte-Geraete-32bit.apk`.
2. Öffnen → Installation aus dieser Quelle erlauben → bei Play Protect **Trotzdem installieren**.
3. PDFs öffnen über **PDF öffnen** in der App oder in einer anderen App (Mail, Dateien, WhatsApp) über
   **Öffnen mit / Teilen → EchoWP-Texter**.

Kann: anzeigen und zoomen, Suche mit Treffern, Inhaltsverzeichnis, Gehe zu Seite, Links, Passwort-PDFs, Teilen,
zuletzt geöffnete Dateien, KI-Hilfe (Zusammenfassen, Fristen & Beträge, einfach erklärt, Fragen; eigener
API-Schlüssel unter Einstellungen, verschlüsselt im Android-Keystore). Versionsnummer oben in der Kopfleiste;
bei neuer Version gelbes Laufband wie bei EchoWP-Mail: Antippen lädt die passende APK im Browser (32-/64-Bit),
danach Datei antippen → „Aktualisieren“. Einstellungen → „Nach Updates suchen“.
Bearbeiten, Schwärzen und Signieren gibt es nur in der Windows-Version.

**Updates ohne Neuinstallation** brauchen einen festen Signierschlüssel: im Repo unter **Settings → Secrets and
variables → Actions** die Secrets `ANDROID_KEYSTORE_B64` und `ANDROID_KEYSTORE_PASSWORD` anlegen (derselbe
EchoWP-Schlüssel wie bei Mail/Trainer). Ohne sie baut GitHub eine Testversion mit Debug-Signatur.
Den Text für `ANDROID_KEYSTORE_B64` erzeugt in PowerShell (Pfad anpassen, Ergebnis liegt danach in der Zwischenablage):
`[Convert]::ToBase64String([IO.File]::ReadAllBytes("E:\Nextcloud\echo-app.jks")) | Set-Clipboard`

## Funktionen

| Bereich | Was geht |
|---|---|
| Anzeigen | Schnelle Anzeige, Seitenleiste mit Vorschaubildern, Zoom (Strg+Mausrad), Einzel-/Doppelseite, Suche mit Treffern, Hell/Dunkel, **Drucken mit eigener Seitenvorschau** (Drucker, Kopien, Seitenbereich, Ausrichtung, Farbe, beidseitig), **Tabs** wie bei Adobe (weitere PDFs öffnen als Tab, Tab per Ziehen aus der Leiste in ein eigenes Fenster lösen und wieder zurückziehen) |
| Kommentieren | Textmarker, Freihand, Textfeld, Bild-Stempel, Farben, Kommentare einbrennen |
| Bearbeiten | **Vorhandenen Text direkt im Absatz bearbeiten** (Absatz anklicken, tippen, Text bricht neu um; Größe, Farbe, fett/kursiv), Text fest einfügen, Bereich ersetzen, Bild einfügen |
| Formulare | Ausfüllen, **Felder anlegen** (Textfeld ein-/mehrzeilig, Kontrollkästchen, Auswahlliste, Optionsfelder als Gruppe, Pflichtfeld), Felder verwalten (ansteuern, löschen), **mit KI ausfüllen** (Claude schlägt Werte aus deinen Angaben vor, du prüfst vor dem Eintragen; Angaben auf Wunsch verschlüsselt gemerkt) |
| Export | **Word (.docx)** mit Absätzen, Schriftgröße, fett/kursiv, Farben und Bildern · **Bilder** (PNG/JPEG, 72–300 dpi, Seitenauswahl) · Text |
| Vergleichen | Zwei Fassungen vergleichen: Übersicht aller Änderungen und alte/neue Seite nebeneinander, Entferntes rot, Neues grün (öffnet als neuer Tab) |
| Seiten | Drehen, löschen, leere Seite, aus anderer PDF einfügen, per Ziehen umsortieren, extrahieren, teilen, zusammenführen, Bilder → PDF |
| Schützen | **Echtes Schwärzen** (Text, Bilder und Grafik werden aus der Datei entfernt, nicht nur überdeckt): Bereich, markierter Text oder „Suchen & schwärzen“. Passwortschutz (AES) mit Rechten, Schutz entfernen, Metadaten |
| Unterschreiben | Unterschrift zeichnen (Maus/Stift/Touch), merken und auf der Seite platzieren |
| Digital signieren | Signatur mit Zertifikat (.pfx/.p12, PAdES), sichtbar mit Stempel oder unsichtbar; eigenes Zertifikat erstellen; Signaturen prüfen (unverändert? Aussteller vertrauenswürdig?) mit Anzeige in der Statusleiste |
| Scans | Texterkennung (OCR) Deutsch/Englisch komplett offline: Text liegt unsichtbar über dem Bild, danach suchen, kopieren, schwärzen, KI |
| Übersicht | Seitenleiste mit Seiten, Lesezeichen (anlegen, umbenennen, verschachteln, sortieren) und Kommentarliste (filtern, springen, bearbeiten, löschen) |
| Updates | Versionsnummer gut sichtbar (Kopfleiste, Statusleiste). Gelbes Laufband bei neuer Version: Anklicken lädt, prüft und installiert das Update in der App, Neustart von selbst (wie EchoWP-Mail) |
| KI (Claude) | Zusammenfassen, Fristen & Beträge als Tabelle, einfach erklärt, Fragen zum Dokument (Chat), markierten Text umformulieren / formeller / korrigieren / übersetzen |

Tastatur: Strg+O öffnen · Strg+S speichern · Strg+Umschalt+S speichern unter · Strg+P drucken · Strg+F suchen ·
Strg+Z/Y rückgängig/wiederholen · Strg +/−/0 Zoom · F11 Vollbild · Strg+Tab nächster Tab · Strg+W Tab schließen · Strg+T neuer Tab · Strg+N neues Fenster · Esc Werkzeug beenden · Entf löscht ausgewählte Seiten (Seitenleiste).

## Geplant

| Phase | Inhalt |
|---|---|
| ✓ 2 | Digitale Signatur mit Zertifikat (PAdES), OCR für Scans (Deutsch/Englisch, offline), Kommentarliste, Lesezeichen, Update-Hinweis |
| ✓ 2b | Android-App (Anzeige, Suche, Inhaltsverzeichnis, Teilen, KI) |
| ✓ 3 | Vorhandenen Text direkt im Absatz bearbeiten, Formularfelder anlegen, Vergleichen zweier PDFs, Export nach Word/Bild, KI-Formular-Ausfüllhilfe |
| ✓ 4a | Selbst-Update in der App (1.2.1), Versionsnummer gut sichtbar |
| 4 | Eigene Code-Signatur |

## Technik (für Entwickler)

Electron · pdf.js (Anzeige/Kommentare/Formulare) · PDFium als WebAssembly (Bearbeiten/Schwärzen/Passwort) ·
Anthropic SDK. Android: Flutter + pdfrx (PDFium) in `mobile/`, Build über `.github/workflows/android.yml`. Lizenzen: [LIZENZEN.md](LIZENZEN.md). Hinweise für Claude: [CLAUDE.md](CLAUDE.md).

```bash
npm ci
npm test            # Kern-Tests ohne Fenster
npm run test:e2e    # Ende-zu-Ende im echten Fenster (Linux: xvfb-run)
npm start           # Programm starten
npm run dist        # Windows-Installer (auf Windows)
```
