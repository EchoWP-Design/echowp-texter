![EchoWP-Texter](branding/echowp-banner.png)

# EchoWP-Texter

PDF-Programm für Windows im EchoWP-Design: lesen, kommentieren, bearbeiten, schwärzen, unterschreiben –
mit Menüband wie in Office und KI-Hilfe über Claude. Privat für Jan und Familie.

**Aktuelle Version: 0.1.0** (Phase 1)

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

### KI-Hilfe einrichten

Registerkarte **KI → API-Schlüssel**: eigenen Schlüssel von [console.anthropic.com](https://console.anthropic.com/settings/keys)
eintragen. Er wird verschlüsselt nur auf deinem PC gespeichert (an dein Windows-Konto gebunden) und nie ins Programm oder
nach GitHub geschrieben. Für die KI wird das geöffnete PDF an die Claude API gesendet; die Kosten laufen über deinen Schlüssel.

## Funktionen

| Bereich | Was geht |
|---|---|
| Anzeigen | Schnelle Anzeige, Seitenleiste mit Vorschaubildern, Zoom (Strg+Mausrad), Einzel-/Doppelseite, Suche mit Treffern, Hell/Dunkel, Drucken, mehrere Fenster |
| Kommentieren | Textmarker, Freihand, Textfeld, Bild-Stempel, Farben, Kommentare einbrennen |
| Bearbeiten | Text fest einfügen, Text ersetzen (alter Text wird entfernt), Bild einfügen, Formulare ausfüllen, Text exportieren |
| Seiten | Drehen, löschen, leere Seite, aus anderer PDF einfügen, per Ziehen umsortieren, extrahieren, teilen, zusammenführen, Bilder → PDF |
| Schützen | **Echtes Schwärzen** (Text, Bilder und Grafik werden aus der Datei entfernt, nicht nur überdeckt): Bereich, markierter Text oder „Suchen & schwärzen“. Passwortschutz (AES) mit Rechten, Schutz entfernen, Metadaten |
| Unterschreiben | Unterschrift zeichnen (Maus/Stift/Touch), merken und auf der Seite platzieren |
| KI (Claude) | Zusammenfassen, Fristen & Beträge als Tabelle, einfach erklärt, Fragen zum Dokument (Chat), markierten Text umformulieren / formeller / korrigieren / übersetzen |

Tastatur: Strg+O öffnen · Strg+S speichern · Strg+Umschalt+S speichern unter · Strg+P drucken · Strg+F suchen ·
Strg+Z/Y rückgängig/wiederholen · Strg +/−/0 Zoom · F11 Vollbild · Esc Werkzeug beenden · Entf löscht ausgewählte Seiten (Seitenleiste).

## Geplant

| Phase | Inhalt |
|---|---|
| 2 | Digitale Signatur mit Zertifikat (PAdES), OCR für Scans (Deutsch/Englisch, offline), Kommentarliste, Lesezeichen/Inhaltsverzeichnis |
| 3 | Vorhandenen Text direkt im Absatz bearbeiten, Formularfelder anlegen, Vergleichen zweier PDFs, Export nach Word/Bild, KI-Formular-Ausfüllhilfe |
| 4 | Selbst-Update, eigene Code-Signatur |

## Technik (für Entwickler)

Electron · pdf.js (Anzeige/Kommentare/Formulare) · PDFium als WebAssembly (Bearbeiten/Schwärzen/Passwort) ·
Anthropic SDK. Lizenzen: [LIZENZEN.md](LIZENZEN.md). Hinweise für Claude: [CLAUDE.md](CLAUDE.md).

```bash
npm ci
npm test            # Kern-Tests ohne Fenster
npm run test:e2e    # Ende-zu-Ende im echten Fenster (Linux: xvfb-run)
npm start           # Programm starten
npm run dist        # Windows-Installer (auf Windows)
```
