# EchoWP-Texter – Hinweise für Claude

- Zuerst `HANDOFF.md` lesen, dann `git log -3`.
- Sprache: Deutsch (Code-Kommentare, Oberfläche, Commits).
- Stack: Electron (Hauptprozess `src/main`, CommonJS) + Oberfläche `src/renderer` (ES-Module, mit esbuild gebündelt nach `dist/renderer`).
  - Anzeige/Kommentare/Formulare: pdf.js (`pdfjs-dist`, PDFViewer-Komponente).
  - Bearbeiten (Seiten, Schwärzen, Text/Bild, Passwort, Metadaten): PDFium als WebAssembly (`@embedpdf/pdfium`) in `src/main/engine/ops.cjs`. Jede Operation: Bytes rein → Bytes raus.
  - Die Engine läuft nie im Hauptprozess, sondern im Hilfsprozess `src/main/engine/worker.cjs`; Aufruf nur über `engine.call(...)` (`src/main/engine/host.cjs`: Neustart nach PDFium-Abbruch, Zeitgrenze). Neue Engine-Funktionen dort eintragen.
  - KI: `src/main/ai.cjs`, offizielles Anthropic-SDK, Modell `claude-opus-5-5`, Fallback `fallbacks: "default"`.
- Tests: `npm test` (Kern, ohne Fenster), `npm run test:e2e` (echtes Fenster; unter Linux mit `xvfb-run`). Neue Funktionen bekommen Tests.
- Build: GitHub Actions (`.github/workflows/build.yml`, Windows-Runner) baut `EchoWP-Texter-Setup-<version>.exe`.
- Lizenzen: nur MIT/Apache/BSD-Bibliotheken. Kein MuPDF/PyMuPDF/Ghostscript (AGPL). Neue Abhängigkeit → in `LIZENZEN.md` eintragen.
- API-Schlüssel nie in Dateien/Logs; er liegt verschlüsselt (Electron safeStorage/DPAPI) im Benutzerprofil.
- Symbole: `node tool/make-icons.mjs` erzeugt `branding/` und `build/` neu.
