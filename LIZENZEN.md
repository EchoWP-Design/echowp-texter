# Verwendete Bibliotheken und Lizenzen

EchoWP-Texter ist ein privates Programm (Jan und Familie, keine Weitergabe). Trotzdem sind nur Bibliotheken mit
freizügigen Lizenzen eingebaut – keine „Copyleft“-Lizenz wie AGPL/GPL, damit es später keine Überraschungen gibt.

| Bibliothek | Zweck | Lizenz |
|---|---|---|
| Electron | Programmfenster (Chromium + Node.js) | MIT (Chromium-Teile: BSD u. a., siehe `LICENSES.chromium.html` im Programmordner) |
| pdf.js (`pdfjs-dist`, Mozilla) | Anzeige, Suche, Kommentare, Formulare | Apache 2.0 |
| PDFium (Google/Foxit) über `@embedpdf/pdfium` | Seiten bearbeiten, Schwärzen, Text/Bild, Passwortschutz | BSD-3-Clause / Apache 2.0; Paket MIT |
| Anthropic SDK (`@anthropic-ai/sdk`) | KI-Hilfe über die Claude API | MIT |
| pdf-lib | Signatur-Felder, Lesezeichen schreiben | MIT |
| node-forge | Zertifikate (.pfx) lesen/erstellen, Signatur-Datenstruktur | BSD-3-Clause (wahlweise GPL-2.0 – wir nutzen BSD-3) |
| tesseract.js + tesseract.js-core | Texterkennung (OCR), offline | Apache 2.0 |
| Tesseract-Sprachdaten Deutsch/Englisch (`@tesseract.js-data/deu`, `/eng`, Modell „best_int“) | Texterkennung | Apache 2.0 (Daten), Paket MIT |
| Hilfspakete von tesseract.js (bmp-js, is-url, node-fetch, regenerator-runtime, wasm-feature-detect, zlibjs, idb-keyval) | – | MIT / Apache 2.0 |
| esbuild, electron-builder, Playwright | nur zum Bauen/Testen, nicht im Programm | MIT / Apache 2.0 |

Bewusst **nicht** verwendet: MuPDF/PyMuPDF und Ghostscript (AGPL), iText (AGPL).

Vertrauenswürdige Zertifizierungsstellen für die Signaturprüfung: Mozilla-Liste, die in Node.js/Electron enthalten ist.

Schriften: Für eingefügten Text nutzt das Programm Arial aus dem Windows-Schriftenordner (wird nur in die eigene PDF eingebettet).

## Android-App (`mobile/`)

| Bibliothek | Zweck | Lizenz |
|---|---|---|
| Flutter (Engine, Framework, `material_ui`) | Oberfläche | BSD-3-Clause |
| pdfrx + pdfrx_engine, pdfium_flutter | PDF-Anzeige, Suche, Inhaltsverzeichnis | MIT; PDFium selbst BSD-3-Clause / Apache 2.0 |
| file_picker | PDF auswählen | MIT |
| share_plus | PDF teilen | BSD-3-Clause |
| flutter_secure_storage | API-Schlüssel verschlüsselt (Android-Keystore) | BSD-3-Clause |
| http, shared_preferences, path_provider | KI-Anfragen, Einstellungen, Ablage | BSD-3-Clause |
| weitere indirekte Pakete (u. a. archive, image, rxdart, uuid, xml, url_launcher) | Hilfspakete der obigen | MIT / BSD-3-Clause / Apache 2.0 |

`dbus` (MPL-2.0) steht nur als Linux-Teil von file_picker/flutter_secure_storage in der Paketliste und ist in der Android-App nicht enthalten.
