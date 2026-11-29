# Übergabe

## Ziel der Sitzung
Phase 2 von EchoWP-Texter: digitale Signatur, Texterkennung, Lesezeichen, Kommentarliste, Update-Hinweis (Version 1.0.0).

## Erledigt
- Phase 1 (PR #1) in `main` gemergt.
- Digitale Signatur (`src/main/engine/sign.cjs`): PAdES Baseline B (ETSI.CAdES.detached, signing-certificate-v2), inkrementell
  angehängt (klassische Querverweistabelle oder XRef-Stream wie im Original), sichtbarer Stempel oder unsichtbar, eigenes
  Zertifikat (RSA 3072, .pfx AES-256), Prüfung inkl. Vertrauenskette gegen Mozilla-Stammliste. Mit poppler `pdfsig` geprüft.
- Texterkennung (`ocr.cjs`): PDFium rendert 300 dpi Graustufen → tesseract.js (deu+eng, best_int, nur lokal) → unsichtbarer Text
  (Rendermodus 3) pro Wort, Helvetica wenn WinAnsi reicht. Seiten mit Text (>3 Zeichen) werden übersprungen.
- Kommentarliste + Lesezeichen (`structure.cjs`): PDFium liest/löscht/ändert Kommentare; Lesezeichen schreibt pdf-lib neu.
- Update-Hinweis (`src/main/updates.cjs`): GitHub-API „releases/latest“, nur Hinweis + Link, kein Auto-Install.
- Oberfläche: Seitenleiste mit Reitern (Seiten/Lesezeichen/Kommentare), Signatur-Plakette in der Statusleiste, Warnung vor
  Änderungen an signierten Dokumenten, Scan-Hinweis beim Öffnen, Update-Leiste.
- Tests: 29 Kern/Unit (inkl. `test/phase2.test.cjs`) + 2 Ende-zu-Ende; gepacktes Linux-Programm (asar) zusätzlich von Hand geprüft.

## Offen / nächster Schritt
- Jan testet 1.0.0 unter Windows; erstes GitHub-Release `v1.0.0` anlegen (Anleitung in README), damit Update-Hinweise greifen.
- Danach (Jans Wunsch): Android-APK als eigene schlanke App (Vorschlag Flutter wie EchoWP-Mail), Funktionsumfang vorher mit Jan abstimmen.
- Phase 3 laut README.

## Entscheidungen
- Signieren immer als neue Datei; jede Strukturänderung an signierten Dokumenten fragt vorher nach.
- Zertifikat-Passwort wird nie gespeichert, nur der Pfad zur .pfx (nur vom Hauptprozess setzbar).
- OCR-Daten werden ins Benutzerprofil (`userData/tessdata`) kopiert; tesseract.js darf nie aus dem Internet laden.

## Bekannte Probleme
- pdf-lib liest bei Objekt-Streams die inkrementelle Aktualisierung nicht immer (nur intern relevant; PDFium/poppler lesen korrekt).
- Signaturprüfung: keine Sperrlisten (CRL/OCSP), keine Zeitstempel; Windows-Zertifikatsspeicher wird nicht genutzt.
- Texterkennung bei schiefen oder sehr schlechten Scans ungenauer; gedrehte Seiten werden über die Seitenmatrix korrekt gelegt.

## Zustand
Branch `claude/project-thread-txwtye` (von `main` neu), PR für Phase 2.
