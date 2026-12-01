'use strict';
// Vorhandenen Text direkt im Absatz bearbeiten (wie in Acrobat „Text bearbeiten“).
// PDFium liest die Textobjekte einer Seite, fasst sie zu Zeilen und Absätzen zusammen.
// Beim Bearbeiten werden genau diese Objekte entfernt und der neue Text im gleichen
// Bereich mit Zeilenumbruch neu gesetzt (Schriftgröße, Farbe und Schriftart bleiben ähnlich).

const { withDoc, PdfiumError } = require('./pdfium.cjs');
const { loadUnicodeFont } = require('./fonts.cjs');

const OBJ_TEXT = 1;
const OBJ_IMAGE = 3;

// ---------- Lesen ----------

function objBounds(doc, obj, tmp) {
  if (!doc.m.FPDFPageObj_GetBounds(obj, tmp, tmp + 4, tmp + 8, tmp + 12)) return null;
  const F = doc.m.pdfium.HEAPF32;
  const i = tmp >> 2;
  return { l: F[i], b: F[i + 1], r: F[i + 2], t: F[i + 3] };
}

function objMatrix(doc, obj, tmp) {
  if (!doc.m.FPDFPageObj_GetMatrix(obj, tmp)) return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const F = doc.m.pdfium.HEAPF32;
  const i = tmp >> 2;
  return { a: F[i], b: F[i + 1], c: F[i + 2], d: F[i + 3], e: F[i + 4], f: F[i + 5] };
}

function readStr(doc, call) {
  const n = call(0, 0);
  if (n <= 2) return '';
  const p = doc.malloc(n);
  try {
    call(p, n);
    return doc.m.pdfium.UTF16ToString(p);
  } finally {
    doc.free(p);
  }
}

function fontInfo(doc, obj) {
  const m = doc.m;
  const font = m.FPDFTextObj_GetFont(obj);
  if (!font) return { name: '', bold: false, italic: false };
  let name = '';
  const n = m.FPDFFont_GetBaseFontName(font, 0, 0);
  if (n > 1) {
    const p = doc.malloc(n);
    try {
      m.FPDFFont_GetBaseFontName(font, p, n);
      name = m.pdfium.UTF8ToString(p);
    } finally {
      doc.free(p);
    }
  }
  const weight = m.FPDFFont_GetWeight(font);
  const flags = m.FPDFFont_GetFlags(font);
  const clean = name.replace(/^[A-Z]{6}\+/, '');
  return {
    name: clean,
    bold: weight >= 600 || /bold|black|heavy|semibold|demi/i.test(clean),
    italic: !!(flags & 64) || /italic|oblique/i.test(clean),
    serif: !!(flags & 2) || /times|serif|roman|georgia|garamond|cambria|book/i.test(clean) && !/sans/i.test(clean),
    mono: !!(flags & 1) || /courier|mono|consol/i.test(clean),
  };
}

/** Alle sichtbaren, waagerechten Textobjekte einer Seite mit Lage, Größe, Farbe und Schrift. */
function readTextObjects(doc, page) {
  const m = doc.m;
  const tp = m.FPDFText_LoadPage(page);
  const tmp = doc.malloc(32);
  const out = [];
  try {
    const n = m.FPDFPage_CountObjects(page);
    for (let i = 0; i < n; i++) {
      const obj = m.FPDFPage_GetObject(page, i);
      if (!obj || m.FPDFPageObj_GetType(obj) !== OBJ_TEXT) continue;
      if (m.FPDFTextObj_GetTextRenderMode(obj) === 3) continue; // unsichtbar (z. B. OCR-Schicht)
      const text = readStr(doc, (p, len) => m.FPDFTextObj_GetText(obj, tp, p, len));
      if (!text || !text.trim()) continue;
      const mx = objMatrix(doc, obj, tmp);
      if (Math.abs(mx.b) > 0.01 * Math.abs(mx.a) || Math.abs(mx.c) > 0.01 * Math.abs(mx.d) || mx.a <= 0) continue; // gedreht/gespiegelt
      const bounds = objBounds(doc, obj, tmp);
      if (!bounds) continue;
      let size = 12;
      if (m.FPDFTextObj_GetFontSize(obj, tmp)) size = m.pdfium.HEAPF32[tmp >> 2];
      size = Math.round(size * Math.sqrt(Math.abs(mx.a * mx.d - mx.b * mx.c)) * 10) / 10 || 12;
      const r = m.pdfium.HEAPU32;
      let color = '#000000';
      if (m.FPDFPageObj_GetFillColor(obj, tmp, tmp + 4, tmp + 8, tmp + 12)) {
        const k = tmp >> 2;
        color = `#${[r[k], r[k + 1], r[k + 2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
      }
      out.push({ index: i, text, size, color, font: fontInfo(doc, obj), baseline: mx.f, x: mx.e, ...bounds });
    }
  } finally {
    doc.free(tmp);
    m.FPDFText_ClosePage(tp);
  }
  return out;
}

/** Textobjekte → Zeilen (gleiche Grundlinie, nah beieinander) → Absätze. */
function groupBlocks(objs) {
  const sorted = [...objs].sort((a, b) => b.baseline - a.baseline || a.l - b.l);
  const lines = [];
  for (const o of sorted) {
    const tol = Math.max(1.5, o.size * 0.35);
    let line = null;
    for (let k = lines.length - 1; k >= 0 && k >= lines.length - 6; k--) {
      const L = lines[k];
      if (Math.abs(L.baseline - o.baseline) > tol) continue;
      const gap = Math.max(o.l - L.r, L.l - o.r);
      if (gap < Math.max(L.size, o.size) * 2.2) {
        line = L;
        break;
      }
    }
    if (!line) {
      line = { objs: [], baseline: o.baseline, size: o.size, l: o.l, r: o.r, b: o.b, t: o.t };
      lines.push(line);
    }
    line.objs.push(o);
    line.l = Math.min(line.l, o.l);
    line.r = Math.max(line.r, o.r);
    line.b = Math.min(line.b, o.b);
    line.t = Math.max(line.t, o.t);
    line.size = Math.max(line.size, o.size);
  }
  for (const L of lines) {
    L.objs.sort((a, b) => a.l - b.l);
    let s = '';
    let prev = null;
    for (const o of L.objs) {
      if (prev && !/\s$/.test(s) && !/^\s/.test(o.text) && o.l - prev.r > o.size * 0.15) s += ' ';
      s += o.text;
      prev = o;
    }
    L.text = s.replace(/\s+/g, ' ').trim();
  }
  lines.sort((a, b) => b.baseline - a.baseline || a.l - b.l);

  const blocks = [];
  for (const L of lines) {
    let blk = null;
    for (let k = blocks.length - 1; k >= 0 && k >= blocks.length - 4; k--) {
      const B = blocks[k];
      const last = B.lines[B.lines.length - 1];
      const step = last.baseline - L.baseline;
      const sameSize = Math.abs(last.size - L.size) <= Math.max(1, last.size * 0.2);
      const overlap = Math.min(B.r, L.r) - Math.max(B.l, L.l);
      if (sameSize && step > 0 && step < last.size * 1.9 && overlap > -last.size && Math.abs(L.l - B.l) < Math.max(B.r - B.l, 40)) {
        blk = B;
        break;
      }
    }
    if (!blk) {
      blk = { lines: [], l: L.l, r: L.r, b: L.b, t: L.t };
      blocks.push(blk);
    }
    blk.lines.push(L);
    blk.l = Math.min(blk.l, L.l);
    blk.r = Math.max(blk.r, L.r);
    blk.b = Math.min(blk.b, L.b);
    blk.t = Math.max(blk.t, L.t);
  }
  return blocks.map((B) => finishBlock(B));
}

function finishBlock(B) {
  const objs = B.lines.flatMap((L) => L.objs);
  const first = B.lines[0].objs[0];
  // häufigste Größe/Farbe im Absatz
  const freq = (key) => {
    const c = new Map();
    for (const o of objs) c.set(key(o), (c.get(key(o)) || 0) + o.text.length);
    return [...c.entries()].sort((a, b) => b[1] - a[1])[0][0];
  };
  const size = freq((o) => o.size);
  const width = B.r - B.l;
  // Absatztext: Zeilen fließen ineinander, kurze Zeilen enden mit festem Umbruch (Adressen, Absatzende)
  let text = '';
  B.lines.forEach((L, k) => {
    if (k === 0) text = L.text;
    else {
      const prev = B.lines[k - 1];
      // Fester Umbruch, wenn das erste Wort der nächsten Zeile noch in die vorige gepasst hätte,
      // oder bei schmalen Blöcken (Adressen, Listen).
      const nextWord = (L.text.split(' ')[0] || '').length * L.size * 0.5;
      const hard = width < 200 || prev.r - B.l + L.size * 0.3 + nextWord < width * 0.97;
      if (hard) text += `\n${L.text}`;
      else if (/[A-Za-zÄÖÜäöüß]-$/.test(text) && /^[a-zäöüß]/.test(L.text)) text = text.slice(0, -1) + L.text;
      else text += ` ${L.text}`;
    }
  });
  const steps = [];
  for (let k = 1; k < B.lines.length; k++) steps.push(B.lines[k - 1].baseline - B.lines[k].baseline);
  const lineHeight = steps.length ? steps.sort((a, b) => a - b)[Math.floor(steps.length / 2)] : size * 1.2;
  return {
    text,
    size,
    color: freq((o) => o.color),
    bold: first.font.bold,
    italic: first.font.italic,
    family: first.font.mono ? 'mono' : first.font.serif ? 'serif' : 'sans',
    fontName: first.font.name,
    lineHeight: Math.round(lineHeight * 100) / 100,
    lineCount: B.lines.length,
    baseline: B.lines[0].baseline,
    x: Math.min(...B.lines.map((L) => L.objs[0].x)),
    rect: { x: B.l, y: B.b, width, height: B.t - B.b },
    objects: objs.map((o) => o.index).sort((a, b) => a - b),
    check: objs
      .slice()
      .sort((a, b) => a.index - b.index)
      .map((o) => o.text)
      .join('\u0001'),
  };
}

/** Absätze einer Seite: [{ text, size, color, bold, italic, family, rect, objects, check, … }] */
async function listTextBlocks(bytes, page) {
  return withDoc(bytes, (doc) => doc.withPage(page, (pg) => groupBlocks(readTextObjects(doc, pg))));
}

// ---------- Schreiben ----------

const STD = {
  sans: ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique'],
  serif: ['Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic'],
  mono: ['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique'],
};

// WinAnsi (Standardschriften ohne Einbettung): Latin-1 plus die üblichen Sonderzeichen
const WINANSI_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
function fitsWinAnsi(s) {
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (c === 10 || c === 13 || (c >= 32 && c <= 126) || (c >= 160 && c <= 255) || WINANSI_EXTRA.includes(ch)) continue;
    return false;
  }
  return true;
}

/** Schrift für neuen Text. Standardschrift, wenn WinAnsi reicht (klein, keine Einbettung), sonst Unicode-Schrift. */
class FontPicker {
  constructor(doc) {
    this.doc = doc;
    this.cache = new Map();
  }

  get({ family = 'sans', bold = false, italic = false, text = '' }) {
    if (!fitsWinAnsi(text)) {
      if (!this.cache.has('uni')) this.cache.set('uni', loadUnicodeFont(this.doc));
      const f = this.cache.get('uni');
      if (f) return { font: f, std: null };
    }
    const name = (STD[family] || STD.sans)[(bold ? 1 : 0) + (italic ? 2 : 0)];
    if (!this.cache.has(name)) this.cache.set(name, this.doc.m.FPDFText_LoadStandardFont(this.doc.ptr, name));
    return { font: this.cache.get(name), std: name };
  }
}

function makeTextObj(doc, font, size, text, color) {
  const m = doc.m;
  const obj = m.FPDFPageObj_CreateTextObj(doc.ptr, font, size);
  const p = doc.wstr(text);
  m.FPDFText_SetText(obj, p);
  doc.free(p);
  const [r, g, b] = color;
  m.FPDFPageObj_SetFillColor(obj, r, g, b, 255);
  return obj;
}

/** Breite eines Textes in Punkten (über ein Probeobjekt). */
function measure(doc, font, size, text, tmp) {
  if (!text) return 0;
  const obj = makeTextObj(doc, font, size, text, [0, 0, 0]);
  try {
    const b = objBounds(doc, obj, tmp);
    return b ? b.r - b.l : text.length * size * 0.5;
  } finally {
    doc.m.FPDFPageObj_Destroy(obj);
  }
}

/** Text in Zeilen mit maximaler Breite umbrechen. Feste Umbrüche (\n) bleiben. */
function wrapText(doc, font, size, text, maxWidth, tmp) {
  const out = [];
  for (const para of String(text).split(/\r?\n/)) {
    const words = para.split(/ +/).filter((w, i, a) => w || a.length === 1);
    if (!maxWidth || maxWidth <= 0) {
      out.push(para);
      continue;
    }
    let line = '';
    for (const w of words) {
      const cand = line ? `${line} ${w}` : w;
      if (!line || measure(doc, font, size, cand, tmp) <= maxWidth) {
        line = cand;
        continue;
      }
      out.push(line);
      line = w;
    }
    // sehr lange Wörter hart trennen
    while (line && measure(doc, font, size, line, tmp) > maxWidth * 1.02 && line.length > 1) {
      let k = line.length - 1;
      while (k > 1 && measure(doc, font, size, line.slice(0, k), tmp) > maxWidth) k--;
      out.push(line.slice(0, k));
      line = line.slice(k);
    }
    out.push(line);
  }
  return out;
}

function hexColor(c) {
  const m = /^#?([0-9a-f]{6})$/i.exec(c || '');
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Text als Absatz setzen: obere Grundlinie `baseline`, links `x`, umbrechen bei `width`.
 * Gibt die Grundlinie der letzten Zeile zurück.
 */
function layoutParagraph(doc, page, picker, { x, baseline, width, text, size, lineHeight, color, family, bold, italic }, tmp) {
  const m = doc.m;
  const { font } = picker.get({ family, bold, italic, text });
  if (!font) throw new PdfiumError('Schrift konnte nicht geladen werden');
  const lines = wrapText(doc, font, size, text, width, tmp);
  const lh = lineHeight || size * 1.2;
  const rgb = hexColor(color);
  lines.forEach((line, k) => {
    if (!line) return;
    const obj = makeTextObj(doc, font, size, line, rgb);
    m.FPDFPageObj_Transform(obj, 1, 0, 0, 1, x, baseline - k * lh);
    m.FPDFPage_InsertObject(page, obj);
  });
  return { lines: lines.length, last: baseline - (lines.length - 1) * lh };
}

/**
 * Absatz ersetzen.
 * edit: { page, objects, check, text, size?, color?, bold?, italic?, family? } – objects/check aus listTextBlocks.
 */
async function editTextBlock(bytes, edit) {
  return withDoc(bytes, (doc) => {
    const m = doc.m;
    return doc.withPage(edit.page, (page) => {
      const blocks = groupBlocks(readTextObjects(doc, page));
      const blk = blocks.find((b) => b.check === edit.check && b.objects.join() === (edit.objects || []).join());
      if (!blk) throw new PdfiumError('Der Absatz wurde inzwischen verändert. Bitte erneut anklicken.');
      for (const i of [...blk.objects].sort((a, b) => b - a)) {
        const obj = m.FPDFPage_GetObject(page, i);
        if (obj && m.FPDFPage_RemoveObject(page, obj)) m.FPDFPageObj_Destroy(obj);
      }
      const tmp = doc.malloc(32);
      try {
        const text = String(edit.text ?? '');
        if (text.trim()) {
          const size = Number(edit.size) || blk.size;
          const pageW = m.FPDF_GetPageWidthF(page);
          // Einzeilige Absätze (Überschriften, Felder) dürfen bis zum Seitenrand wachsen.
          const width = blk.lineCount > 1 ? Math.max(blk.rect.width, size * 4) : Math.max(blk.rect.width, pageW - blk.x - 36);
          layoutParagraph(
            doc,
            page,
            new FontPicker(doc),
            {
              x: blk.x,
              baseline: blk.baseline,
              width,
              text,
              size,
              lineHeight: blk.lineCount > 1 ? blk.lineHeight * (size / blk.size) : size * 1.2,
              color: edit.color || blk.color,
              family: edit.family || blk.family,
              bold: edit.bold ?? blk.bold,
              italic: edit.italic ?? blk.italic,
            },
            tmp,
          );
        }
      } finally {
        doc.free(tmp);
      }
      m.FPDFPage_GenerateContent(page);
      return doc.save();
    });
  });
}

module.exports = {
  OBJ_TEXT,
  OBJ_IMAGE,
  readTextObjects,
  groupBlocks,
  listTextBlocks,
  editTextBlock,
  FontPicker,
  wrapText,
  measure,
  layoutParagraph,
  fitsWinAnsi,
  objBounds,
  hexColor,
};
