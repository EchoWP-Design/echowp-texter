# Verwendete Bibliotheken und Lizenzen

EchoWP-Texter ist ein privates Programm (Jan und Familie, keine Weitergabe). Trotzdem sind nur Bibliotheken mit
freizügigen Lizenzen eingebaut – keine „Copyleft“-Lizenz wie AGPL/GPL, damit es später keine Überraschungen gibt.

| Bibliothek | Zweck | Lizenz |
|---|---|---|
| Electron | Programmfenster (Chromium + Node.js) | MIT (Chromium-Teile: BSD u. a., siehe `LICENSES.chromium.html` im Programmordner) |
| pdf.js (`pdfjs-dist`, Mozilla) | Anzeige, Suche, Kommentare, Formulare | Apache 2.0 |
| PDFium (Google/Foxit) über `@embedpdf/pdfium` | Seiten bearbeiten, Schwärzen, Text/Bild, Passwortschutz | BSD-3-Clause / Apache 2.0; Paket MIT |
| Anthropic SDK (`@anthropic-ai/sdk`) | KI-Hilfe über die Claude API | MIT |
| esbuild, electron-builder, Playwright | nur zum Bauen/Testen, nicht im Programm | MIT / Apache 2.0 |
| pdf-lib | nur in Tests | MIT |

Bewusst **nicht** verwendet: MuPDF/PyMuPDF und Ghostscript (AGPL), iText (AGPL).

Schriften: Für eingefügten Text nutzt das Programm Arial aus dem Windows-Schriftenordner (wird nur in die eigene PDF eingebettet).
