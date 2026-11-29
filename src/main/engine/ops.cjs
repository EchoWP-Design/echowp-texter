'use strict';
// PDF-Operationen. Jede Funktion bekommt die PDF-Bytes und liefert neue Bytes.
// Koordinaten sind PDF-Punkte (1/72 Zoll), Ursprung links unten wie im PDF.

const fs = require('node:fs');
const { Doc, withDoc, withPassword, PdfiumError } = require('./pdfium.cjs');

const ANNOT_REDACT = 28;
// FPDF_ENCRYPT-Rechte (PDF-Spezifikation, Tabelle 22)
const PERM = { print: 4, modify: 8, copy: 16, annotate: 32, forms: 256, assemble: 1024, printHigh: 2048 };

function uniqSorted(list, count) {
  const s = [...new Set(list.map(Number))].filter((i) => Number.isInteger(i) && i >= 0 && i < count);
  return s.sort((a, b) => a - b);
}

function setRectF(doc, ptr, l, t, r, b) {
  const H = doc.m.pdfium.HEAPF32;
  const i = ptr >> 2;
  H[i] = l;
  H[i + 1] = t;
  H[i + 2] = r;
  H[i + 3] = b;
}

function parseColor(c, fallback = [0, 0, 0]) {
  if (Array.isArray(c)) return c;
  const m = /^#?([0-9a-f]{6})$/i.exec(c || '');
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

async function info(bytes, password) {
  return withDoc(
    bytes,
    (doc) => {
      const pages = [];
      for (let i = 0; i < doc.pageCount; i++) {
        const s = doc.pageSize(i);
        pages.push({ width: s.width, height: s.height });
      }
      return {
        pageCount: doc.pageCount,
        pages,
        encrypted: !!doc.m.EPDF_IsEncrypted(doc.ptr),
        title: getMeta(doc, 'Title'),
        author: getMeta(doc, 'Author'),
        subject: getMeta(doc, 'Subject'),
        keywords: getMeta(doc, 'Keywords'),
      };
    },
    password,
  );
}

function getMeta(doc, key) {
  const m = doc.m;
  const n = m.FPDF_GetMetaText(doc.ptr, key, 0, 0);
  if (n <= 2) return '';
  const p = doc.malloc(n);
  try {
    m.FPDF_GetMetaText(doc.ptr, key, p, n);
    return m.pdfium.UTF16ToString(p);
  } finally {
    doc.free(p);
  }
}

async function setMetadata(bytes, meta) {
  return withDoc(bytes, (doc) => {
    for (const key of ['Title', 'Author', 'Subject', 'Keywords']) {
      const v = meta[key.toLowerCase()];
      if (v === undefined) continue;
      const p = doc.wstr(String(v));
      try {
        doc.m.EPDF_SetMetaText(doc.ptr, key, p);
      } finally {
        doc.free(p);
      }
    }
    return doc.save();
  });
}

/** delta in Grad (90, -90, 180). */
async function rotatePages(bytes, indices, delta) {
  return withDoc(bytes, (doc) => {
    const steps = Math.round(delta / 90);
    for (const i of uniqSorted(indices, doc.pageCount)) {
      doc.withPage(i, (page) => {
        const r = (((doc.m.FPDFPage_GetRotation(page) + steps) % 4) + 4) % 4;
        doc.m.FPDFPage_SetRotation(page, r);
      });
    }
    return doc.save();
  });
}

async function deletePages(bytes, indices) {
  return withDoc(bytes, (doc) => {
    const list = uniqSorted(indices, doc.pageCount);
    if (list.length >= doc.pageCount) throw new PdfiumError('Mindestens eine Seite muss übrig bleiben');
    for (const i of list.reverse()) doc.m.FPDFPage_Delete(doc.ptr, i);
    return doc.save();
  });
}

/** Leere Seite an Position `at` (0 = vor der ersten Seite). Größe wie Nachbarseite oder A4. */
async function insertBlankPage(bytes, at, size) {
  return withDoc(bytes, (doc) => {
    const n = doc.pageCount;
    const pos = Math.max(0, Math.min(n, at));
    const ref = n ? doc.pageSize(Math.min(pos, n - 1)) : { width: 595.28, height: 841.89 };
    const s = size || ref;
    const page = doc.m.FPDFPage_New(doc.ptr, pos, s.width, s.height);
    doc.m.FPDF_ClosePage(page);
    return doc.save();
  });
}

/** Seiten `indices` vor die Seite `dest` (Index im Ergebnis) verschieben. */
async function movePages(bytes, indices, dest) {
  return withDoc(bytes, (doc) => {
    const list = uniqSorted(indices, doc.pageCount);
    const p = doc.malloc(4 * list.length);
    try {
      list.forEach((v, k) => doc.m.pdfium.HEAP32.set([v], (p >> 2) + k));
      const max = doc.pageCount - list.length;
      if (!doc.m.FPDF_MovePages(doc.ptr, p, list.length, Math.max(0, Math.min(max, dest)))) {
        throw new PdfiumError('Seiten konnten nicht verschoben werden');
      }
    } finally {
      doc.free(p);
    }
    return doc.save();
  });
}

/** Seitenbereich-Text ("1,3-5") → 0-basierte Indizes. */
function parseRange(text, count) {
  const out = [];
  for (const part of String(text || '').split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d+)?\s*-\s*(\d+)?$/.exec(part);
    if (m) {
      const a = m[1] ? +m[1] : 1;
      const b = m[2] ? +m[2] : count;
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.push(i - 1);
    } else if (/^\d+$/.test(part)) out.push(+part - 1);
    else throw new PdfiumError(`Seitenangabe „${part}“ verstehe ich nicht (Beispiel: 1,3-5)`);
  }
  return out.filter((i) => i >= 0 && i < count);
}

/** Seiten aus einer anderen PDF an Position `at` einfügen. indices = null → alle. */
async function insertFrom(bytes, otherBytes, at, indices = null, otherPassword) {
  const src = await Doc.open(otherBytes, otherPassword);
  try {
    return await withDoc(bytes, (doc) => {
      const list = indices ? uniqSorted(indices, src.pageCount) : [...Array(src.pageCount).keys()];
      const p = doc.malloc(4 * Math.max(1, list.length));
      try {
        list.forEach((v, k) => doc.m.pdfium.HEAP32.set([v], (p >> 2) + k));
        const pos = Math.max(0, Math.min(doc.pageCount, at));
        if (!doc.m.FPDF_ImportPagesByIndex(doc.ptr, src.ptr, p, list.length, pos)) {
          throw new PdfiumError('Seiten konnten nicht eingefügt werden');
        }
      } finally {
        doc.free(p);
      }
      return doc.save();
    });
  } finally {
    src.close();
  }
}

/** Mehrere PDFs zu einer zusammenfügen. */
async function merge(list) {
  if (!list.length) throw new PdfiumError('Keine Dateien zum Zusammenführen');
  let out = list[0];
  for (let i = 1; i < list.length; i++) {
    const n = (await info(out)).pageCount;
    out = await insertFrom(out, list[i], n);
  }
  return out;
}

/** Ausgewählte Seiten als neues Dokument. */
async function extractPages(bytes, indices) {
  const src = await Doc.open(bytes);
  const dst = await Doc.create();
  try {
    const list = uniqSorted(indices, src.pageCount);
    if (!list.length) throw new PdfiumError('Keine Seiten ausgewählt');
    const p = dst.malloc(4 * list.length);
    list.forEach((v, k) => dst.m.pdfium.HEAP32.set([v], (p >> 2) + k));
    const ok = dst.m.FPDF_ImportPagesByIndex(dst.ptr, src.ptr, p, list.length, 0);
    dst.free(p);
    if (!ok) throw new PdfiumError('Seiten konnten nicht übernommen werden');
    return dst.save();
  } finally {
    dst.close();
    src.close();
  }
}

/** Teilen: alle `every` Seiten ein neues Dokument. */
async function split(bytes, every = 1) {
  const n = (await info(bytes)).pageCount;
  const step = Math.max(1, Math.floor(every));
  const parts = [];
  for (let s = 0; s < n; s += step) {
    const idx = [];
    for (let i = s; i < Math.min(n, s + step); i++) idx.push(i);
    parts.push({ from: s + 1, to: s + idx.length, bytes: await extractPages(bytes, idx) });
  }
  return parts;
}

/**
 * Echtes Schwärzen: Inhalte (Text, Bilder, Grafik) in den Bereichen werden aus dem
 * Seiteninhalt entfernt, danach wird ein schwarzer Kasten gezeichnet.
 * areas: [{ page, rects: [{ x, y, width, height }] }]
 */
async function redact(bytes, areas, { fill = '#000000' } = {}) {
  return withDoc(bytes, (doc) => {
    const m = doc.m;
    const [r, g, b] = parseColor(fill);
    const rp = doc.malloc(16);
    try {
      for (const area of areas) {
        const rects = (area.rects || []).filter((q) => q.width > 0 && q.height > 0);
        if (!rects.length) continue;
        doc.withPage(area.page, (page) => {
          for (const q of rects) {
            const a = m.EPDFPage_CreateAnnot(page, ANNOT_REDACT);
            if (!a) throw new PdfiumError('Schwärzung konnte nicht angelegt werden');
            setRectF(doc, rp, q.x, q.y + q.height, q.x + q.width, q.y);
            m.FPDFAnnot_SetRect(a, rp);
            m.FPDFPage_CloseAnnot(a);
          }
          if (!m.EPDFPage_ApplyRedactions(page)) throw new PdfiumError('Schwärzen fehlgeschlagen');
          for (const q of rects) {
            const box = m.FPDFPageObj_CreateNewRect(q.x, q.y, q.width, q.height);
            m.FPDFPageObj_SetFillColor(box, r, g, b, 255);
            m.FPDFPath_SetDrawMode(box, 1, false); // 1 = FPDF_FILLMODE_ALTERNATE
            m.FPDFPage_InsertObject(page, box);
          }
          m.FPDFPage_GenerateContent(page);
        });
      }
    } finally {
      doc.free(rp);
    }
    return doc.save();
  });
}

const FONT_CANDIDATES = [
  process.env.WINDIR && `${process.env.WINDIR}\\Fonts\\arial.ttf`,
  'C:\\Windows\\Fonts\\arial.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
].filter(Boolean);

function loadUnicodeFont(doc) {
  for (const f of FONT_CANDIDATES) {
    try {
      if (!fs.existsSync(f)) continue;
      const data = fs.readFileSync(f);
      const p = doc.malloc(data.length);
      doc.m.pdfium.HEAPU8.set(data, p);
      const font = doc.m.FPDFText_LoadFont(doc.ptr, p, data.length, 2, true); // 2 = TrueType, CID
      doc._extraBufs.push(p);
      if (font) return font;
    } catch {
      // nächste Schrift versuchen
    }
  }
  return 0;
}

/**
 * Text als echten Seiteninhalt einfügen (nicht als Kommentar).
 * items: [{ page, x, y, text, size, color }], y = Grundlinie der ersten Zeile.
 */
async function addText(bytes, items) {
  return withDoc(bytes, (doc) => {
    const m = doc.m;
    let font = 0;
    for (const it of items) {
      if (!font) font = loadUnicodeFont(doc);
      const size = it.size || 12;
      const [r, g, b] = parseColor(it.color);
      const lines = String(it.text || '').split(/\r?\n/);
      doc.withPage(it.page, (page) => {
        lines.forEach((line, k) => {
          const obj = font ? m.FPDFPageObj_CreateTextObj(doc.ptr, font, size) : m.FPDFPageObj_NewTextObj(doc.ptr, 'Helvetica', size);
          const p = doc.wstr(line);
          m.FPDFText_SetText(obj, p);
          doc.free(p);
          m.FPDFPageObj_SetFillColor(obj, r, g, b, 255);
          m.FPDFPageObj_Transform(obj, 1, 0, 0, 1, it.x, it.y - k * size * 1.2);
          m.FPDFPage_InsertObject(page, obj);
        });
        m.FPDFPage_GenerateContent(page);
      });
    }
    return doc.save();
  });
}

/**
 * Text ersetzen: Bereich echt entfernen (wie Schwärzen, aber mit Füllfarbe)
 * und neuen Text hineinschreiben.
 */
async function replaceText(bytes, { page, rect, text, size, color, background = '#FFFFFF' }) {
  const cleaned = await redact(bytes, [{ page, rects: [rect] }], { fill: background });
  const fs0 = size || Math.max(6, Math.min(48, rect.height * 0.75));
  return addText(cleaned, [{ page, x: rect.x + 1, y: rect.y + rect.height - fs0, text, size: fs0, color }]);
}

/** Bild (PNG oder JPEG) als Seiteninhalt einfügen. */
async function addImage(bytes, { page, x, y, width, height, data, type }) {
  return withDoc(bytes, (doc) => {
    const m = doc.m;
    const img = Buffer.from(data);
    imageSize(img); // wirft bei unbekanntem Format
    const isPng = type ? /png/i.test(type) : img[0] === 0x89;
    doc.withPage(page, (pg) => {
      const obj = m.FPDFPageObj_NewImageObj(doc.ptr);
      const p = doc.malloc(img.length);
      m.pdfium.HEAPU8.set(img, p);
      const ok = isPng ? m.EPDFImageObj_SetPng(pg, 0, obj, p, img.length) : m.EPDFImageObj_SetJpeg(pg, 0, obj, p, img.length);
      doc.free(p);
      if (!ok) {
        m.FPDFPageObj_Destroy(obj);
        throw new PdfiumError('Bild konnte nicht gelesen werden (nur PNG oder JPEG)');
      }
      m.FPDFPageObj_Transform(obj, width, 0, 0, height, x, y);
      m.FPDFPage_InsertObject(pg, obj);
      m.FPDFPage_GenerateContent(pg);
    });
    return doc.save();
  });
}

/** Kommentare und Formularfelder fest in die Seite einbrennen. */
async function flatten(bytes) {
  return withDoc(bytes, (doc) => {
    for (let i = 0; i < doc.pageCount; i++) doc.withPage(i, (pg) => doc.m.FPDFPage_Flatten(pg, 1)); // 1 = für Druck
    return doc.save();
  });
}

/** Passwortschutz (AES). permissions: Liste von Schlüsseln aus PERM. */
async function encrypt(bytes, { userPassword = '', ownerPassword, permissions = Object.keys(PERM) }) {
  if (!userPassword && !ownerPassword) throw new PdfiumError('Bitte ein Passwort angeben');
  return withDoc(bytes, (doc) => {
    const flags = permissions.reduce((acc, k) => acc | (PERM[k] || 0), 0);
    if (!doc.m.EPDF_SetEncryption(doc.ptr, userPassword, ownerPassword || userPassword, flags)) {
      throw new PdfiumError('Verschlüsselung nicht möglich (ist die Datei schon geschützt?)');
    }
    return doc.save();
  });
}

/** Passwortschutz entfernen (Passwort muss bekannt sein). */
async function decrypt(bytes, password) {
  return withDoc(
    bytes,
    (doc) => {
      if (doc.m.EPDF_IsEncrypted(doc.ptr)) {
        doc.m.EPDF_UnlockOwnerPermissions?.(doc.ptr, password);
        doc.m.EPDF_RemoveEncryption(doc.ptr);
      }
      return doc.save();
    },
    password,
  );
}

/** Text je Seite (für Suche, KI, Export). */
async function extractText(bytes, password, maxPages = Infinity) {
  return withDoc(
    bytes,
    (doc) => {
      const m = doc.m;
      const out = [];
      for (let i = 0; i < Math.min(doc.pageCount, maxPages); i++) {
        out.push(
          doc.withPage(i, (pg) => {
            const tp = m.FPDFText_LoadPage(pg);
            try {
              const n = m.FPDFText_CountChars(tp);
              if (n <= 0) return '';
              const buf = doc.malloc((n + 1) * 2);
              try {
                m.FPDFText_GetText(tp, 0, n, buf);
                return m.pdfium.UTF16ToString(buf);
              } finally {
                doc.free(buf);
              }
            } finally {
              m.FPDFText_ClosePage(tp);
            }
          }),
        );
      }
      return out;
    },
    password,
  );
}

/** Neues, leeres Dokument (A4 hoch). */
async function newDocument(pages = 1) {
  const doc = await Doc.create();
  try {
    for (let i = 0; i < Math.max(1, pages); i++) doc.m.FPDF_ClosePage(doc.m.FPDFPage_New(doc.ptr, i, 595.28, 841.89));
    return doc.save();
  } finally {
    doc.close();
  }
}

/** Pixelgröße aus PNG- oder JPEG-Kopf lesen (ohne Bildbibliothek). */
function imageSize(data) {
  const b = Buffer.from(data);
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = b[i + 1];
      const len = b.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      }
      i += 2 + len;
    }
  }
  throw new PdfiumError('Bildformat nicht erkannt (nur PNG oder JPEG)');
}

/** Bilder (z. B. Scans/Fotos) zu einer neuen PDF: je Bild eine A4-Seite, Bild eingepasst. */
async function imagesToPdf(images) {
  const A4 = { w: 595.28, h: 841.89 };
  const doc = await Doc.create();
  const placed = [];
  try {
    for (const im of images) {
      const px = imageSize(im.data);
      const landscape = px.width > px.height;
      const pw = landscape ? A4.h : A4.w;
      const ph = landscape ? A4.w : A4.h;
      const s = Math.min(pw / px.width, ph / px.height);
      const w = px.width * s;
      const h = px.height * s;
      placed.push({ x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
      doc.m.FPDF_ClosePage(doc.m.FPDFPage_New(doc.ptr, doc.pageCount, pw, ph));
    }
    let bytes = doc.save();
    for (let i = 0; i < images.length; i++) bytes = await addImage(bytes, { page: i, ...placed[i], data: images[i].data });
    return bytes;
  } finally {
    doc.close();
  }
}

module.exports = {
  PERM,
  withPassword,
  PdfiumError,
  parseRange,
  info,
  setMetadata,
  rotatePages,
  deletePages,
  insertBlankPage,
  movePages,
  insertFrom,
  merge,
  extractPages,
  split,
  redact,
  addText,
  replaceText,
  addImage,
  flatten,
  encrypt,
  decrypt,
  extractText,
  imagesToPdf,
  imageSize,
  newDocument,
};
