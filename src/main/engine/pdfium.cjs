'use strict';
// Dünne, sichere Hülle um PDFium (WebAssembly, @embedpdf/pdfium, MIT/BSD).
// Alles hier läuft im Hauptprozess (Node), damit es ohne Fenster testbar ist.

const fs = require('node:fs');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');

// Passwort des gerade bearbeiteten Dokuments (für geschützte PDFs), siehe withPassword().
const passwordStore = new AsyncLocalStorage();

function withPassword(password, fn) {
  return passwordStore.run(password || '', fn);
}

let modPromise = null;

function wasmPath() {
  // Im gepackten Programm liegt die .wasm-Datei außerhalb des asar-Archivs.
  const p = require.resolve('@embedpdf/pdfium/pdfium.wasm');
  return p.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
}

async function getPdfium() {
  if (!modPromise) {
    modPromise = (async () => {
      const { init } = require('@embedpdf/pdfium');
      const wasmBinary = fs.readFileSync(wasmPath());
      const m = await init({ wasmBinary });
      m.PDFiumExt_Init();
      return m;
    })();
  }
  return modPromise;
}

class PdfiumError extends Error {}

const ERRORS = {
  1: 'Unbekannter Fehler',
  2: 'Datei nicht gefunden oder nicht lesbar',
  3: 'Die Datei ist keine gültige PDF-Datei oder beschädigt',
  4: 'Passwort falsch oder erforderlich',
  5: 'Sicherheitsverfahren wird nicht unterstützt',
  6: 'Seite nicht gefunden',
};

/** Ein geöffnetes Dokument. Immer mit close() freigeben (oder withDoc nutzen). */
class Doc {
  constructor(m, ptr, bufPtr) {
    this.m = m;
    this.ptr = ptr;
    this._buf = bufPtr;
    this._extraBufs = [];
  }

  static async open(bytes, password) {
    if (password === undefined || password === null) password = passwordStore.getStore() || '';
    const m = await getPdfium();
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const buf = m.pdfium.wasmExports.malloc(data.length);
    m.pdfium.HEAPU8.set(data, buf);
    const ptr = m.FPDF_LoadMemDocument(buf, data.length, password || '');
    if (!ptr) {
      const code = m.FPDF_GetLastError();
      m.pdfium.wasmExports.free(buf);
      const e = new PdfiumError(ERRORS[code] || `PDF konnte nicht geöffnet werden (${code})`);
      e.code = code === 4 ? 'PASSWORD' : 'OPEN';
      throw e;
    }
    return new Doc(m, ptr, buf);
  }

  static async create() {
    const m = await getPdfium();
    return new Doc(m, m.FPDF_CreateNewDocument(), 0);
  }

  get pageCount() {
    return this.m.FPDF_GetPageCount(this.ptr);
  }

  malloc(n) {
    return this.m.pdfium.wasmExports.malloc(n);
  }

  free(p) {
    if (p) this.m.pdfium.wasmExports.free(p);
  }

  /** UTF-16LE-String mit Nullterminator in den WASM-Speicher legen. */
  wstr(s) {
    const bytes = 2 * (s.length + 1);
    const p = this.malloc(bytes);
    this.m.pdfium.stringToUTF16(s, p, bytes);
    return p;
  }

  withPage(index, fn) {
    if (index < 0 || index >= this.pageCount) throw new PdfiumError(`Seite ${index + 1} gibt es nicht`);
    const page = this.m.FPDF_LoadPage(this.ptr, index);
    if (!page) throw new PdfiumError(`Seite ${index + 1} konnte nicht geladen werden`);
    try {
      return fn(page);
    } finally {
      this.m.FPDF_ClosePage(page);
    }
  }

  pageSize(index) {
    const p = this.malloc(8);
    try {
      this.m.FPDF_GetPageSizeByIndexF(this.ptr, index, p);
      const h = this.m.pdfium.HEAPF32;
      return { width: h[p >> 2], height: h[(p >> 2) + 1] };
    } finally {
      this.free(p);
    }
  }

  save() {
    const m = this.m;
    const w = m.PDFiumExt_OpenFileWriter();
    try {
      if (!m.PDFiumExt_SaveAsCopy(this.ptr, w)) throw new PdfiumError('Speichern fehlgeschlagen');
      const size = m.PDFiumExt_GetFileWriterSize(w);
      const p = this.malloc(size);
      try {
        m.PDFiumExt_GetFileWriterData(w, p, size);
        return Uint8Array.from(m.pdfium.HEAPU8.subarray(p, p + size));
      } finally {
        this.free(p);
      }
    } finally {
      m.PDFiumExt_CloseFileWriter(w);
    }
  }

  close() {
    if (this.ptr) this.m.FPDF_CloseDocument(this.ptr);
    this.free(this._buf);
    for (const b of this._extraBufs) this.free(b);
    this.ptr = 0;
    this._buf = 0;
    this._extraBufs = [];
  }
}

async function withDoc(bytes, fn, password) {
  const doc = await Doc.open(bytes, password);
  try {
    return await fn(doc);
  } finally {
    doc.close();
  }
}

module.exports = { getPdfium, Doc, withDoc, withPassword, PdfiumError };
