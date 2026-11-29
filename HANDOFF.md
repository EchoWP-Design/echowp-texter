# Übergabe

## Ziel der Sitzung
Version 1.0.1: Tabs wie bei Adobe (lösbar per Ziehen), kleinerer Installer. Davor: Phase 2 von EchoWP-Texter (digitale Signatur, Texterkennung, Lesezeichen, Kommentarliste, Update-Hinweis), Version 1.0.0,
kleinerer Installer, Android-App.

## Erledigt
- 1.0.1 Tabs (`src/main/tabs.cjs`): BaseWindow + eine WebContentsView je Dokument, Tableiste `src/renderer/tabs.html/.js`
  (eigene Preload `tabs-preload.cjs`). Lösen/Verschieben bewegt die Ansicht, Dokumentzustand bleibt. Fenster schließen fragt
  Tabs nacheinander (`app:cancelClose` bricht ab). Tests: e2e „Tabs“ (Ziehen aus der Leiste wird über TabManager simuliert).
- 1.0.1 kleiner: `tool/after-pack.cjs` entfernt SwiftShader/Vulkan; nur relaxedsimd-Kern von tesseract, kein zlibjs, keine SDK-.mjs.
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
- Installer verkleinert (Programmpaket 83 → 36 MB); `test/packaged.test.cjs` prüft das gepackte Programm in CI.
- Android-App `mobile/` (Flutter 3.50, pdfrx): Anzeige, Suche, Inhaltsverzeichnis, Passwort, Teilen, „Öffnen mit“ (Kanal
  `echowp/intent` in `tool/patch_android.py`), KI wie Windows (HTTP, Schlüssel im Keystore), Update-Hinweis über Release-Asset
  `EchoWP-Texter.apk`. CI `.github/workflows/android.yml`: getrennte APKs, R8, komprimierte .so → arm64-APK 12 MB. 18 Flutter-Tests.
- Tests: 29 Kern/Unit (inkl. `test/phase2.test.cjs`) + 2 Ende-zu-Ende; gepacktes Linux-Programm (asar) zusätzlich von Hand geprüft.

## Offen / nächster Schritt
- Jan testet 1.0.0 unter Windows; erstes GitHub-Release `v1.0.0` anlegen (Anleitung in README), damit Update-Hinweise greifen.
- Android-Signatur: eigener Schlüssel (PKCS12, bei Jan `E:\Nextcloud\echowp-texter-android.p12`), Secrets gesetzt, Zertifikat SHA-256 4856…f385. Nie wechseln.
- Jan testet die APK am Handy (Öffnen mit, Teilen, KI); Kotlin-Teil ist nur im CI-Build geprüft.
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
Branch `claude/project-thread-txwtye`, PR #2 (Windows- und Android-Build grün).
