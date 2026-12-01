'use strict';
// Export: Seiten als Bild (PNG; JPEG macht der Hauptprozess über Electron) und als Word-Datei (.docx).
// Word: Absätze mit Schriftgröße, fett/kursiv, Farbe und Einzug, Bilder an ihrer Stelle, ein Seitenumbruch je PDF-Seite.
// Die .docx (ZIP mit XML) wird ohne Zusatzbibliothek erzeugt.

const zlib = require('node:zlib');
const { withDoc, PdfiumError } = require('./pdfium.cjs');
const { readTextObjects, groupBlocks, OBJ_IMAGE, objBounds } = require('./textedit.cjs');

// ---------- PNG ----------

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}

/** BGRA/BGRx-Puffer → PNG (RGB oder RGBA). */
function encodePng(bgra, width, height, { alpha = false, stride = width * 4 } = {}) {
  const ch = alpha ? 4 : 3;
  const row = width * ch + 1;
  const raw = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    let s = y * stride;
    let d = y * row + 1;
    for (let x = 0; x < width; x++, s += 4) {
      raw[d++] = bgra[s + 2];
      raw[d++] = bgra[s + 1];
      raw[d++] = bgra[s];
      if (alpha) raw[d++] = bgra[s + 3];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = alpha ? 6 : 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Bitmap aus dem WASM-Speicher kopieren (BGRA). */
function copyBitmap(m, bmp) {
  const width = m.FPDFBitmap_GetWidth(bmp);
  const height = m.FPDFBitmap_GetHeight(bmp);
  const stride = m.FPDFBitmap_GetStride(bmp);
  const format = m.FPDFBitmap_GetFormat(bmp); // 1 Gray, 2 BGR, 3 BGRx, 4 BGRA
  const ptr = m.FPDFBitmap_GetBuffer(bmp);
  const src = m.pdfium.HEAPU8.subarray(ptr, ptr + stride * height);
  const out = Buffer.alloc(width * height * 4);
  const bpp = format === 1 ? 1 : format === 2 ? 3 : 4;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const s = y * stride + x * bpp;
      const d = (y * width + x) * 4;
      if (bpp === 1) out[d] = out[d + 1] = out[d + 2] = src[s];
      else {
        out[d] = src[s];
        out[d + 1] = src[s + 1];
        out[d + 2] = src[s + 2];
      }
      out[d + 3] = format === 4 ? src[s + 3] : 255;
    }
  }
  return { width, height, bgra: out, alpha: format === 4 };
}

/** Seite rendern: { width, height, bgra } (weißer Hintergrund, Kommentare sichtbar). */
function renderPageBgra(doc, page, dpi) {
  const m = doc.m;
  const scale = dpi / 72;
  const width = Math.max(1, Math.round(m.FPDF_GetPageWidthF(page) * scale));
  const height = Math.max(1, Math.round(m.FPDF_GetPageHeightF(page) * scale));
  if (width * height > 80e6) throw new PdfiumError('Die Seite ist für diese Auflösung zu groß. Bitte eine kleinere Auflösung wählen.');
  const bmp = m.FPDFBitmap_Create(width, height, 0);
  if (!bmp) throw new PdfiumError('Nicht genug Speicher für das Bild');
  try {
    m.FPDFBitmap_FillRect(bmp, 0, 0, width, height, 0xffffffff);
    m.FPDF_RenderPageBitmap(bmp, page, 0, 0, width, height, 0, 0x01 | 0x800);
    return copyBitmap(m, bmp);
  } finally {
    m.FPDFBitmap_Destroy(bmp);
  }
}

/**
 * Seiten als Bilder. Ruft onPage({ index, width, height, bgra, png? }) je Seite auf (spart Speicher).
 * opts: { pages: [Index], dpi = 150, png = true }
 */
async function renderPages(bytes, { pages = null, dpi = 150, png = true } = {}, onPage) {
  const d = Math.max(36, Math.min(600, Number(dpi) || 150));
  return withDoc(bytes, async (doc) => {
    const list = (pages && pages.length ? pages : [...Array(doc.pageCount).keys()]).filter((i) => i >= 0 && i < doc.pageCount);
    for (const index of list) {
      const img = doc.withPage(index, (pg) => renderPageBgra(doc, pg, d));
      if (png) img.png = encodePng(img.bgra, img.width, img.height);
      await onPage({ index, ...img });
    }
    return list.length;
  });
}

/** Eine Seite als PNG (für Tests und kleine Exporte). */
async function pageToPng(bytes, index, dpi = 150) {
  let out = null;
  await renderPages(bytes, { pages: [index], dpi }, (p) => (out = p.png));
  return out;
}

// ---------- ZIP (für .docx) ----------

function dosTime(d = new Date()) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

/** Einfaches ZIP (Deflate). files: [{ name, data }] */
function zip(files) {
  const { time, date } = dosTime();
  const local = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, 'utf8');
    const comp = zlib.deflateRawSync(data, { level: 6 });
    const crc = zlib.crc32(data) >>> 0;
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x0800, 6); // UTF-8-Namen
    h.writeUInt16LE(8, 8);
    h.writeUInt16LE(time, 10);
    h.writeUInt16LE(date, 12);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(comp.length, 18);
    h.writeUInt32LE(data.length, 22);
    h.writeUInt16LE(name.length, 26);
    h.writeUInt16LE(0, 28);
    local.push(h, name, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(8, 10);
    c.writeUInt16LE(time, 12);
    c.writeUInt16LE(date, 14);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(comp.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, end]);
}

/** ZIP lesen (für Tests): { name: Buffer } */
function unzip(buf) {
  const out = {};
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Kein ZIP');
  let p = buf.readUInt32LE(e + 16);
  const n = buf.readUInt16LE(e + 10);
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nl = buf.readUInt16LE(p + 28);
    const xl = buf.readUInt16LE(p + 30);
    const cl = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    const lnl = buf.readUInt16LE(off + 26);
    const lxl = buf.readUInt16LE(off + 28);
    const data = buf.subarray(off + 30 + lnl + lxl, off + 30 + lnl + lxl + csize);
    out[name] = method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data);
    p += 46 + nl + xl + cl;
  }
  return out;
}

// ---------- Word (.docx) ----------

const xmlEsc = (s) =>
  String(s)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const tw = (pt) => Math.max(0, Math.round(pt * 20)); // Punkte → Twips
const emu = (pt) => Math.max(1, Math.round(pt * 12700)); // Punkte → EMU
const FONTS = { sans: 'Arial', serif: 'Times New Roman', mono: 'Courier New' };

function runXml(text, b) {
  const props = [
    `<w:rFonts w:ascii="${FONTS[b.family]}" w:hAnsi="${FONTS[b.family]}" w:cs="${FONTS[b.family]}"/>`,
    b.bold ? '<w:b/>' : '',
    b.italic ? '<w:i/>' : '',
    b.color && b.color !== '#000000' ? `<w:color w:val="${b.color.slice(1)}"/>` : '',
    `<w:sz w:val="${Math.max(2, Math.round(b.size * 2))}"/>`,
  ].join('');
  const parts = String(text).split('\n');
  const body = parts.map((p, i) => `${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${xmlEsc(p)}</w:t>`).join('');
  return `<w:r><w:rPr>${props}</w:rPr>${body}</w:r>`;
}

function paragraphXml(b, { indent, before, align }) {
  const spacing = `<w:spacing w:before="${tw(before)}" w:after="0" w:line="${Math.round(Math.max(b.lineHeight || b.size * 1.2, b.size) * 20)}" w:lineRule="atLeast"/>`;
  const ind = indent > 2 ? `<w:ind w:left="${tw(indent)}"/>` : '';
  const jc = align ? `<w:jc w:val="${align}"/>` : '';
  return `<w:p><w:pPr>${spacing}${ind}${jc}</w:pPr>${runXml(b.text, b)}</w:p>`;
}

function imageXml(id, rel, wPt, hPt, indent, before) {
  const cx = emu(wPt);
  const cy = emu(hPt);
  return (
    `<w:p><w:pPr><w:spacing w:before="${tw(before)}" w:after="0"/>${indent > 2 ? `<w:ind w:left="${tw(indent)}"/>` : ''}</w:pPr><w:r><w:drawing>` +
    `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Bild ${id}"/>` +
    '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="bild${id}.png"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rel}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>` +
    '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
  );
}

/** Bilder einer Seite (als PNG), ohne winzige Schmuckbilder und ohne Scan-Hintergründe mit OCR-Text. */
function pageImages(doc, page, hasHiddenText, pageW, pageH, tmp) {
  const m = doc.m;
  const out = [];
  const n = m.FPDFPage_CountObjects(page);
  for (let i = 0; i < n; i++) {
    const obj = m.FPDFPage_GetObject(page, i);
    if (!obj || m.FPDFPageObj_GetType(obj) !== OBJ_IMAGE) continue;
    const b = objBounds(doc, obj, tmp);
    if (!b) continue;
    const w = b.r - b.l;
    const h = b.t - b.b;
    if (w < 16 || h < 16) continue;
    if (hasHiddenText && w * h > pageW * pageH * 0.6) continue;
    const bmp = m.FPDFImageObj_GetRenderedBitmap(doc.ptr, page, obj);
    if (!bmp) continue;
    try {
      const img = copyBitmap(m, bmp);
      if (img.width * img.height > 25e6) continue;
      out.push({ l: b.l, t: b.t, width: w, height: h, png: encodePng(img.bgra, img.width, img.height, { alpha: img.alpha }) });
    } finally {
      m.FPDFBitmap_Destroy(bmp);
    }
  }
  return out;
}

function hasInvisibleText(doc, page) {
  const m = doc.m;
  const n = m.FPDFPage_CountObjects(page);
  for (let i = 0; i < n; i++) {
    const obj = m.FPDFPage_GetObject(page, i);
    if (obj && m.FPDFPageObj_GetType(obj) === 1 && m.FPDFTextObj_GetTextRenderMode(obj) === 3) return true;
  }
  return false;
}

/** OCR-Text (unsichtbar) für Word lesbar machen: Seiten ohne sichtbaren Text bekommen den erkannten Text als Absätze. */
function invisibleTextBlocks(doc, page) {
  const m = doc.m;
  const tp = m.FPDFText_LoadPage(page);
  try {
    const n = m.FPDFText_CountChars(tp);
    if (n <= 0) return [];
    const buf = doc.malloc((n + 1) * 2);
    try {
      m.FPDFText_GetText(tp, 0, n, buf);
      const text = m.pdfium.UTF16ToString(buf);
      return text
        .split(/\r?\n\s*\r?\n|\r\n(?=\s*\r\n)/)
        .map((t) => t.replace(/\s*\r?\n\s*/g, ' ').trim())
        .filter(Boolean)
        .map((t) => ({ text: t, size: 11, family: 'sans', lineHeight: 14, rect: { x: 0, y: 0, width: 0, height: 0 }, color: '#000000' }));
    } finally {
      doc.free(buf);
    }
  } finally {
    m.FPDFText_ClosePage(tp);
  }
}

/** PDF → .docx (Buffer). */
async function toDocx(bytes, { title = '' } = {}) {
  return withDoc(bytes, (doc) => {
    const m = doc.m;
    const media = [];
    const body = [];
    let first = null;
    let imgId = 1;
    const tmp = doc.malloc(32);
    try {
      for (let p = 0; p < doc.pageCount; p++) {
        doc.withPage(p, (page) => {
          const pageW = m.FPDF_GetPageWidthF(page);
          const pageH = m.FPDF_GetPageHeightF(page);
          let blocks = groupBlocks(readTextObjects(doc, page));
          const hidden = hasInvisibleText(doc, page);
          const images = pageImages(doc, page, hidden, pageW, pageH, tmp);
          if (!blocks.length && hidden) blocks = invisibleTextBlocks(doc, page);
          const margin = Math.max(18, Math.min(90, Math.min(...blocks.map((b) => b.rect.x).filter((x) => x > 0), ...images.map((i) => i.l), 72)));
          if (!first) first = { w: pageW, h: pageH, margin };
          if (p > 0) body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
          const items = [
            ...blocks.map((b) => ({ kind: 'text', top: b.rect.y + b.rect.height, bottom: b.rect.y, left: b.rect.x, b })),
            ...images.map((im) => ({ kind: 'img', top: im.t, bottom: im.t - im.height, left: im.l, im })),
          ].sort((a, b) => b.top - a.top || a.left - b.left);
          let prevBottom = pageH - margin;
          for (const it of items) {
            const before = Math.max(0, Math.min(72, prevBottom - it.top));
            const indent = Math.max(0, it.left - margin);
            if (it.kind === 'text') {
              const b = it.b;
              const center = b.rect.width && Math.abs(b.rect.x + b.rect.width / 2 - pageW / 2) < 12 && b.rect.x > margin + 40;
              body.push(paragraphXml(b, { indent: center ? 0 : indent, before, align: center ? 'center' : '' }));
            } else {
              const maxW = Math.max(36, (first.w - 2 * first.margin) - indent);
              const s = Math.min(1, maxW / it.im.width);
              const rel = `rIdImg${imgId}`;
              media.push({ name: `word/media/bild${imgId}.png`, data: it.im.png, rel });
              body.push(imageXml(imgId, rel, it.im.width * s, it.im.height * s, indent, before));
              imgId++;
            }
            prevBottom = Math.min(prevBottom, it.bottom);
          }
          if (!items.length) body.push('<w:p/>');
        });
      }
    } finally {
      doc.free(tmp);
    }
    const pg = first || { w: 595.28, h: 841.89, margin: 72 };
    const landscape = pg.w > pg.h;
    const sect = `<w:sectPr><w:pgSz w:w="${tw(pg.w)}" w:h="${tw(pg.h)}"${landscape ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="${tw(pg.margin)}" w:right="${tw(pg.margin)}" w:bottom="${tw(pg.margin)}" w:left="${tw(pg.margin)}" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>`;
    const documentXml =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
      'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
      'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      `<w:body>${body.join('')}${sect}</w:body></w:document>`;
    const rels =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      media.map((x) => `<Relationship Id="${x.rel}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${x.name.split('/').pop()}"/>`).join('') +
      '</Relationships>';
    const styles =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial" w:eastAsia="Arial"/><w:sz w:val="22"/><w:lang w:val="de-DE"/></w:rPr></w:rPrDefault>' +
      '<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Standard"><w:name w:val="Normal"/></w:style></w:styles>';
    const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    const core =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      `<dc:title>${xmlEsc(title)}</dc:title><dc:creator>EchoWP-Texter</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`;
    const types =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Default Extension="png" ContentType="image/png"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>';
    const rootRels =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>';
    return zip([
      { name: '[Content_Types].xml', data: types },
      { name: '_rels/.rels', data: rootRels },
      { name: 'docProps/core.xml', data: core },
      { name: 'word/document.xml', data: documentXml },
      { name: 'word/styles.xml', data: styles },
      { name: 'word/_rels/document.xml.rels', data: rels },
      ...media.map((x) => ({ name: x.name, data: x.png || x.data })),
    ]);
  });
}

module.exports = { encodePng, renderPages, pageToPng, toDocx, zip, unzip };
