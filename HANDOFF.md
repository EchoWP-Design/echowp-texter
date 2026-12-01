# Übergabe

## Ziel der Sitzung
Phase 3 laut README umsetzen, Version 1.1.0: Text im Absatz bearbeiten, Formularfelder anlegen, zwei PDFs vergleichen,
Export nach Word/Bild, KI-Formular-Ausfüllhilfe.

## Erledigt
- `src/main/engine/textedit.cjs`: liest Textobjekte (PDFium), gruppiert Zeilen → Absätze (`listTextBlocks`).
  `editTextBlock` entfernt genau diese Objekte (geprüft über `check`) und setzt neuen Text mit Umbruch.
  Standardschriften (Helvetica/Times/Courier, fett/kursiv), Unicode-Schrift nur wenn WinAnsi nicht reicht.
- `forms.cjs` (pdf-lib): Felder anlegen/auflisten/löschen/ausfüllen; Beschriftung neben dem Feld über PDFium.
- `compare.cjs`: Wörter mit Lage, Lesereihenfolge je Seite, Myers-Diff, Seitenpaare; Bericht-PDF (Übersicht +
  alte/neue Seite nebeneinander über XObjects). Ergebnis öffnet als Tab ohne Datei (`TabManager.openBytes`, `pendingDoc`).
- `export.cjs`: PNG-Encoder, Seiten rendern, .docx (eigener ZIP-Schreiber, Absätze, Bilder, Seitenumbruch).
  JPEG im Hauptprozess über `nativeImage`.
- `ai.cjs` `formFill`: strukturierte Antwort (`output_config.format` json_schema), Antwort wird gegen Feldliste geprüft.
  „Meine Angaben“ verschlüsselt in `settings.formProfileEnc`.
- Oberfläche `src/renderer/phase3.js` (Werkzeuge `edittext`, `formfield`; Dialoge Felder/KI-Prüfung/Vergleich/Export),
  Menüband Bearbeiten (Text, Formulare, Export, Prüfen), Seiten → Vergleichen, KI → Formular ausfüllen.
- Tests: `test/phase3.test.cjs` (11), e2e „Phase 3“. Alle 43 Kern- und 4 e2e-Tests grün (Linux, xvfb).

## Offen / nächster Schritt
- PR prüfen und mergen, Windows-Build im CI abwarten, Release v1.1.0 anlegen.
- Jan testet unter Windows: Text bearbeiten an echten Briefen/Rechnungen, Word-Export in Word öffnen,
  KI-Ausfüllhilfe mit echtem Schlüssel (live nicht geprüft, nur mit ersetztem Client).
- Phase 4 laut README (Selbst-Update, Code-Signatur).

## Entscheidungen
- Text bearbeiten nutzt Standardschriften statt der eingebetteten Originalschrift (Teilmengen haben oft nicht alle Zeichen).
- Vergleich ist reiner Textvergleich (keine Bild-/Layoutunterschiede); Ergebnis ist eine neue PDF, nicht das Original.
- KI füllt nie direkt ein: immer Prüfdialog. Fehlende Angaben werden erfragt, nicht geraten.
- Word-Export ohne neue Abhängigkeit (keine Lizenzänderung).

## Bekannte Probleme
- Text bearbeiten: gedrehter Text, Text in Form-XObjects und OCR-Text (unsichtbar) sind nicht bearbeitbar.
  Längerer Text kann darunterliegenden Inhalt überlappen (wie bei Acrobat). Nur linksbündig.
- Nach dem Bearbeiten steht der neue Text am Ende des Inhaltsstroms (Kopieren/KI-Text in anderer Reihenfolge).
- Word-Export: keine Tabellen/Spalten-Erkennung; Formularfelder und Kommentare werden nicht übernommen.
- pdf-lib-Operationen (Felder) gehen nicht bei verschlüsselten PDFs (Meldung: Schutz zuerst entfernen).

## Zustand
Branch `claude/project-thread-dlwkui`, letzter Funktions-Commit 482144a (Phase 3, Version 1.1.0).
`git status` sauber nach diesem Commit. Letzter Build: `npm run build` lokal ok; Windows-Build über CI (workflow_dispatch).
