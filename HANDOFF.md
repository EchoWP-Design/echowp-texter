# Übergabe

## Ziel der Sitzung
Phase 1 von EchoWP-Texter: lauffähiges Windows-PDF-Programm mit Menüband, Bearbeiten, Schwärzen, KI, Installer.

## Erledigt
- Electron-App mit Office-Menüband (8 Registerkarten), Startseite, Datei-Ansicht, Seitenleiste, KI-Leiste.
- PDF-Kern mit PDFium (WASM): Seitenoperationen, echtes Schwärzen, Text/Bild einfügen, Text ersetzen, Passwort, Metadaten.
- pdf.js-Editoren: Textmarker, Freihand, Textfeld, Bild-Stempel; Formulare ausfüllen und speichern.
- KI über Anthropic SDK (claude-opus-5-5, Streaming, Fallback „default“), Schlüssel per safeStorage/DPAPI.
- NSIS-Installer mit .pdf-Zuordnung und Registrierung für „Standard-Apps“ (build/installer.nsh).
- Tests: 17 Kern/Unit + 1 Ende-zu-Ende (Playwright-Electron) – lokal grün unter Linux/xvfb.

## Offen / nächster Schritt
- Erster Windows-Build in GitHub Actions prüfen (Installer starten, Doppelklick auf PDF, Standard-App).
- Phase 2: digitale Signatur (PAdES, @signpdf), OCR (tesseract.js, deu+eng offline), Lesezeichen, Kommentarliste.

## Entscheidungen
- Electron statt Flutter: pdf.js + PDFium bringen fertige Anzeige/Editoren; alles MIT/Apache/BSD (kein AGPL-MuPDF).
- Schwärzen über Redact-Annotation + EPDFPage_ApplyRedactions, danach schwarze Kästen als Seiteninhalt.
- Strukturelle Rückgängig-Schritte als Byte-Stände (max. 25); pdf.js-Editoren haben eigenes Rückgängig.

## Bekannte Probleme
- „Suchen & schwärzen“ schätzt Zeichenbreiten (gleichmäßig) – Markierung vor dem Anwenden prüfen.
- Gescannte Seiten haben ohne OCR keinen Text (Suche/Schwärzen per Suche greifen nicht).
- Installer ist nicht signiert → SmartScreen-Hinweis.

## Zustand
Branch `claude/project-thread-txwtye`, PR nach `main` offen.
