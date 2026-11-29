'use strict';
// Texterkennung (OCR) für gescannte Seiten – komplett offline.
// Seite mit PDFium rendern → tesseract.js (Apache-2.0, Sprachdaten Deutsch + Englisch) →
// erkannte Wörter als *unsichtbaren* Text exakt über das Bild legen. Danach lässt sich
// der Scan durchsuchen, markieren, kopieren, schwärzen und von der KI lesen.

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const zlib = require('node:zlib');
const { withDoc, PdfiumError } = require('./pdfium.cjs');
const { loadUnicodeFont, loadStandardFont } = require('./fonts.cjs');

const LANGS = ['deu', 'eng'];
let dataDir = path.join(os.tmpdir(), 'echowp-tessdata');
let workerPromise = null;
let progressFn = null;

/** Ordner für die Sprachdaten (Hauptprozess setzt ihn ins Benutzerprofil). */
function setDataDir(dir) {
  dataDir = dir;
}

function packageFile(lang) {
  // Kompakte, genaue LSTM-Modelle („best_int“), mitgeliefert im Programm
  const dir = path.dirname(require.resolve(`@tesseract.js-data/${lang}/package.json`));
  return path.join(dir, '4.0.0_best_int', `${lang}.traineddata.gz`);
}

function ensureData() {
  fs.mkdirSync(dataDir, { recursive: true });
  for (const lang of LANGS) {
    const target = path.join(dataDir, `${lang}.traineddata.gz`);
    const src = packageFile(lang);
    const data = fs.readFileSync(src); // funktioniert auch aus dem asar-Archiv
    if (!fs.existsSync(target) || fs.statSync(target).size !== data.length) fs.writeFileSync(target, data);
  }
  return dataDir;
}

async function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker, OEM } = require('tesseract.js');
      const langPath = ensureData();
      const worker = await createWorker(LANGS, OEM.LSTM_ONLY, {
        langPath, // lokal – niemals aus dem Internet laden
        gzip: true,
        cacheMethod: 'none',
        logger: (m) => progressFn?.(m),
        errorHandler: () => {},
      });
      await worker.setParameters({ preserve_interword_spaces: '1' });
      return worker;
    })().catch((e) => {
      workerPromise = null;
      throw e;
    });
  }
  return workerPromise;
}

async function shutdown() {
  if (!workerPromise) return;
  const p = workerPromise;
  workerPromise = null;
  try {
    await (await p).terminate();
  } catch {
    // egal
  }
}

// ---------- Bild ----------

/** Graustufen-PNG (8 Bit) ohne Bildbibliothek. */
function encodeGrayPng(gray, width, height) {
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0;
    gray.copy(raw, y * (width + 1) + 1, y * width, (y + 1) * width);
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // Bittiefe
  ihdr[9] = 0; // Graustufen
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 3 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Seite als Graustufenbild rendern (so, wie sie angezeigt wird, inkl. Drehung). */
function renderGray(doc, page, scale) {
  const m = doc.m;
  const width = Math.max(1, Math.round(m.FPDF_GetPageWidthF(page) * scale));
  const height = Math.max(1, Math.round(m.FPDF_GetPageHeightF(page) * scale));
  if (width * height > 60e6) throw new PdfiumError('Seite ist zu groß für die Texterkennung');
  const bmp = m.FPDFBitmap_Create(width, height, 0);
  if (!bmp) throw new PdfiumError('Nicht genug Speicher für die Texterkennung');
  try {
    m.FPDFBitmap_FillRect(bmp, 0, 0, width, height, 0xffffffff);
    m.FPDF_RenderPageBitmap(bmp, page, 0, 0, width, height, 0, 0x01 | 0x800); // Kommentare + Druckqualität
    const ptr = m.FPDFBitmap_GetBuffer(bmp);
    const stride = m.FPDFBitmap_GetStride(bmp);
    const heap = m.pdfium.HEAPU8;
    const gray = Buffer.alloc(width * height);
    for (let y = 0; y < height; y++) {
      let s = ptr + y * stride;
      let d = y * width;
      for (let x = 0; x < width; x++, s += 4, d++) gray[d] = (heap[s] * 29 + heap[s + 1] * 150 + heap[s + 2] * 77) >> 8; // BGRx
    }
    return { gray, width, height };
  } finally {
    m.FPDFBitmap_Destroy(bmp);
  }
}

function pageCharCount(doc, page) {
  const m = doc.m;
  const tp = m.FPDFText_LoadPage(page);
  try {
    let n = 0;
    const total = m.FPDFText_CountChars(tp);
    for (let i = 0; i < total; i++) if (m.FPDFText_GetUnicode(tp, i) > 32) n++;
    return n;
  } finally {
    m.FPDFText_ClosePage(tp);
  }
}

// ---------- Text über das Bild legen ----------

function deviceToPage(doc, page, w, h, dx, dy, tmp) {
  const m = doc.m;
  m.FPDF_DeviceToPage(page, 0, 0, w, h, 0, Math.round(dx), Math.round(dy), tmp, tmp + 8);
  const f = m.pdfium.HEAPF64;
  return [f[tmp >> 3], f[(tmp >> 3) + 1]];
}

function placeWords(doc, page, font, lines, img, tmp) {
  const m = doc.m;
  const { width: W, height: H } = img;
  let count = 0;
  for (const line of lines) {
    const words = line.words.filter((w) => w.text && w.text.trim() && w.confidence > 20);
    if (!words.length) continue;
    const bl = line.baseline && line.baseline.x1 > line.baseline.x0 ? line.baseline : { x0: line.bbox.x0, y0: line.bbox.y1, x1: line.bbox.x1, y1: line.bbox.y1 };
    const slope = (bl.y1 - bl.y0) / Math.max(1, bl.x1 - bl.x0);
    const baseAt = (x) => bl.y0 + (x - bl.x0) * slope;
    // Schriftgröße aus Oberkante der Zeile bis Grundlinie (≈ 75 % der Schriftgröße)
    const sizePx = Math.max(4, (baseAt(line.bbox.x0) - line.bbox.y0) / 0.75);
    words.forEach((w, k) => {
      const text = k < words.length - 1 ? `${w.text.trim()} ` : w.text.trim();
      const x0 = w.bbox.x0;
      const x1 = k < words.length - 1 ? Math.max(w.bbox.x1, words[k + 1].bbox.x0) : w.bbox.x1;
      // drei Punkte im Gerät → Seite: Grundlinie links/rechts, Oberkante links
      const p0 = deviceToPage(doc, page, W, H, x0, baseAt(x0), tmp);
      const p1 = deviceToPage(doc, page, W, H, x1, baseAt(x1), tmp);
      const pu = deviceToPage(doc, page, W, H, x0, baseAt(x0) - sizePx, tmp);
      const dir = [p1[0] - p0[0], p1[1] - p0[1]];
      const up = [pu[0] - p0[0], pu[1] - p0[1]];
      const sizePt = Math.hypot(up[0], up[1]);
      const len = Math.hypot(dir[0], dir[1]);
      if (sizePt < 1 || len < 1) return;
      const obj = m.FPDFPageObj_CreateTextObj(doc.ptr, font, 1);
      const p = doc.wstr(text);
      m.FPDFText_SetText(obj, p);
      doc.free(p);
      m.FPDFTextObj_SetTextRenderMode(obj, 3); // 3 = unsichtbar
      // natürliche Breite bei Schriftgröße 1
      const b = doc.malloc(16);
      m.FPDFPageObj_GetBounds(obj, b, b + 4, b + 8, b + 12);
      const F = m.pdfium.HEAPF32;
      const natural = Math.max(0.01, F[(b >> 2) + 2] - F[b >> 2]);
      doc.free(b);
      // Text-Achse x → Wortrichtung (gestreckt auf Wortbreite), y → nach oben (Schriftgröße)
      const sx = len / natural;
      m.FPDFPageObj_Transform(obj, (dir[0] / len) * sx, (dir[1] / len) * sx, up[0], up[1], p0[0], p0[1]);
      m.FPDFPage_InsertObject(page, obj);
      count++;
    });
  }
  return count;
}

/** Nur Zeichen außerhalb von WinAnsi (Deutsch/Englisch passt) brauchen eine eingebettete Schrift. */
function needsUnicode(data) {
  const WIN = /^[\x20-\x7E\xA0-\xFF\u20AC\u2018\u2019\u201A\u201C\u201D\u201E\u2013\u2014\u2026\u2022]*$/;
  return linesOf(data).some((l) => l.words.some((w) => !WIN.test(w.text || '')));
}

function linesOf(data) {
  const out = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) out.push(l);
  return out;
}

/**
 * Texterkennung. opts: { pages: [Index] | null (alle), dpi = 300, force = false (auch Seiten mit Text) }
 * onProgress({ page, done, total, status }) – optional.
 * Ergebnis: { bytes, pagesDone, skipped, words }
 */
async function ocrPdf(bytes, opts = {}, onProgress = () => {}) {
  const dpi = Math.max(100, Math.min(400, opts.dpi || 300));
  const scale = dpi / 72;
  const worker = await getWorker();
  return withDoc(bytes, async (doc) => {
    const m = doc.m;
    const all = [...Array(doc.pageCount).keys()];
    const pages = (opts.pages && opts.pages.length ? opts.pages : all).filter((i) => i >= 0 && i < doc.pageCount);
    let font = 0;
    let words = 0;
    const done = [];
    const skipped = [];
    const tmp = doc.malloc(16);
    try {
      for (let k = 0; k < pages.length; k++) {
        const i = pages[k];
        const page = m.FPDF_LoadPage(doc.ptr, i);
        if (!page) continue;
        try {
          if (!opts.force && pageCharCount(doc, page) > 3) {
            skipped.push(i);
            continue;
          }
          onProgress({ page: i, done: k, total: pages.length, status: 'Seite wird gelesen' });
          const img = renderGray(doc, page, scale);
          const png = encodeGrayPng(img.gray, img.width, img.height);
          progressFn = (msg) => msg.status === 'recognizing text' && onProgress({ page: i, done: k + msg.progress, total: pages.length, status: 'Text wird erkannt' });
          const { data } = await worker.recognize(png, {}, { blocks: true, text: false });
          progressFn = null;
          if (!font) font = needsUnicode(data) ? loadUnicodeFont(doc) : loadStandardFont(doc);
          if (!font) throw new PdfiumError('Keine Schrift für die Texterkennung gefunden');
          const n = placeWords(doc, page, font, linesOf(data), img, tmp);
          if (n) m.FPDFPage_GenerateContent(page);
          words += n;
          done.push(i);
        } finally {
          m.FPDF_ClosePage(page);
        }
      }
    } finally {
      doc.free(tmp);
      progressFn = null;
    }
    onProgress({ done: pages.length, total: pages.length, status: 'Fertig' });
    return { bytes: done.length ? doc.save() : Uint8Array.from(bytes), pagesDone: done, skipped, words };
  });
}

module.exports = { ocrPdf, setDataDir, shutdown, encodeGrayPng, LANGS };
