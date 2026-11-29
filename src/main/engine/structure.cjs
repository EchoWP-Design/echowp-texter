'use strict';
// Kommentarliste und Lesezeichen (Inhaltsverzeichnis).

const { PDFDocument, PDFName, PDFDict, PDFNumber, PDFHexString, PDFArray, PDFNull } = require('pdf-lib');
const { withDoc, PdfiumError } = require('./pdfium.cjs');

// PDFium-Kommentartypen (FPDF_ANNOT_*), die in der Liste erscheinen
const TYPES = {
  1: 'Notiz',
  3: 'Textfeld',
  4: 'Linie',
  5: 'Rechteck',
  6: 'Kreis',
  7: 'Vieleck',
  8: 'Linienzug',
  9: 'Markierung',
  10: 'Unterstrichen',
  11: 'Wellenlinie',
  12: 'Durchgestrichen',
  13: 'Stempel',
  14: 'Einfügezeichen',
  15: 'Freihand',
  17: 'Dateianhang',
  28: 'Schwärzung (vorgemerkt)',
};

function readUtf16(doc, call) {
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

function annotString(doc, a, key) {
  return readUtf16(doc, (p, n) => doc.m.FPDFAnnot_GetStringValue(a, key, p, n));
}

function annotRect(doc, a) {
  const p = doc.malloc(16);
  try {
    if (!doc.m.FPDFAnnot_GetRect(a, p)) return null;
    const F = doc.m.pdfium.HEAPF32;
    const [l, t, r, b] = [F[p >> 2], F[(p >> 2) + 1], F[(p >> 2) + 2], F[(p >> 2) + 3]];
    return { x: Math.min(l, r), y: Math.min(t, b), width: Math.abs(r - l), height: Math.abs(t - b) };
  } finally {
    doc.free(p);
  }
}

function textInRect(doc, tp, r) {
  const m = doc.m;
  const n = m.FPDFText_GetBoundedText(tp, r.x, r.y + r.height, r.x + r.width, r.y, 0, 0);
  if (n <= 1) return '';
  const p = doc.malloc((n + 1) * 2);
  try {
    m.FPDFText_GetBoundedText(tp, r.x, r.y + r.height, r.x + r.width, r.y, p, n);
    return m.pdfium.UTF16ToString(p).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  } finally {
    doc.free(p);
  }
}

function parseDate(s) {
  const m = /D:(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?([Z+-])?(\d{2})?'?(\d{2})?/.exec(s || '');
  if (!m) return null;
  const [, y, mo, d, h = '00', mi = '00', se = '00', z, oh = '00', om = '00'] = m;
  const t = new Date(`${y}-${mo}-${d}T${h}:${mi}:${se}${z && z !== 'Z' ? `${z}${oh}:${om}` : 'Z'}`);
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
}

/** Alle Kommentare: [{ page, index, type, typeName, author, text, marked, date, rect }] */
async function listAnnotations(bytes) {
  return withDoc(bytes, (doc) => {
    const m = doc.m;
    const out = [];
    for (let i = 0; i < doc.pageCount; i++) {
      doc.withPage(i, (page) => {
        const n = m.FPDFPage_GetAnnotCount(page);
        let tp = 0;
        for (let k = 0; k < n; k++) {
          const a = m.FPDFPage_GetAnnot(page, k);
          if (!a) continue;
          try {
            const type = m.FPDFAnnot_GetSubtype(a);
            if (!TYPES[type]) continue;
            const rect = annotRect(doc, a);
            const item = {
              page: i,
              index: k,
              type,
              typeName: TYPES[type],
              author: annotString(doc, a, 'T'),
              text: annotString(doc, a, 'Contents'),
              date: parseDate(annotString(doc, a, 'M') || annotString(doc, a, 'CreationDate')),
              rect,
            };
            if ([9, 10, 11, 12].includes(type) && rect) {
              if (!tp) tp = m.FPDFText_LoadPage(page);
              item.marked = textInRect(doc, tp, rect);
            }
            out.push(item);
          } finally {
            m.FPDFPage_CloseAnnot(a);
          }
        }
        if (tp) m.FPDFText_ClosePage(tp);
      });
    }
    return out;
  });
}

function withAnnot(doc, page, index, fn) {
  return doc.withPage(page, (pg) => {
    const a = doc.m.FPDFPage_GetAnnot(pg, index);
    if (!a) throw new PdfiumError('Kommentar nicht gefunden');
    try {
      return fn(a, pg);
    } finally {
      doc.m.FPDFPage_CloseAnnot(a);
    }
  });
}

/** Kommentar löschen (inkl. zugehörigem Popup-Fenster). */
async function deleteAnnotation(bytes, page, index) {
  return withDoc(bytes, (doc) => {
    doc.withPage(page, (pg) => {
      if (index < 0 || index >= doc.m.FPDFPage_GetAnnotCount(pg)) throw new PdfiumError('Kommentar nicht gefunden');
      if (!doc.m.FPDFPage_RemoveAnnot(pg, index)) throw new PdfiumError('Kommentar konnte nicht gelöscht werden');
    });
    return doc.save();
  });
}

/** Notiztext eines Kommentars ändern. */
async function setAnnotationText(bytes, page, index, text) {
  return withDoc(bytes, (doc) => {
    withAnnot(doc, page, index, (a) => {
      const p = doc.wstr(String(text ?? ''));
      try {
        if (!doc.m.FPDFAnnot_SetStringValue(a, 'Contents', p)) throw new PdfiumError('Text konnte nicht gespeichert werden');
      } finally {
        doc.free(p);
      }
    });
    return doc.save();
  });
}

// ---------- Lesezeichen ----------

/** Lesezeichen als Baum: [{ title, page (0-basiert oder -1), children }] */
async function getOutline(bytes) {
  return withDoc(bytes, (doc) => {
    const m = doc.m;
    const seen = new Set();
    const walk = (parent, depth) => {
      const out = [];
      let bm = m.FPDFBookmark_GetFirstChild(doc.ptr, parent);
      while (bm && !seen.has(bm) && out.length < 5000) {
        seen.add(bm);
        const title = readUtf16(doc, (p, n) => m.FPDFBookmark_GetTitle(bm, p, n));
        let pageIndex = -1;
        const dest = m.FPDFBookmark_GetDest(doc.ptr, bm);
        if (dest) pageIndex = m.FPDFDest_GetDestPageIndex(doc.ptr, dest);
        else {
          const act = m.FPDFBookmark_GetAction(bm);
          if (act && m.FPDFAction_GetType(act) === 1) {
            const d = m.FPDFAction_GetDest(doc.ptr, act);
            if (d) pageIndex = m.FPDFDest_GetDestPageIndex(doc.ptr, d);
          }
        }
        out.push({ title, page: pageIndex, children: depth < 30 ? walk(bm, depth + 1) : [] });
        bm = m.FPDFBookmark_GetNextSibling(doc.ptr, bm);
      }
      return out;
    };
    return walk(0, 0);
  });
}

/** Lesezeichen komplett neu schreiben (Baum wie bei getOutline). */
async function setOutline(bytes, tree) {
  let doc;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    if (/encrypt/i.test(e.message)) throw new PdfiumError('Lesezeichen in geschützten PDFs: bitte zuerst den Passwortschutz entfernen.');
    throw new PdfiumError(`PDF kann nicht gelesen werden: ${e.message}`);
  }
  const ctx = doc.context;
  const pages = doc.getPages();
  const catalog = doc.catalog;
  const items = (tree || []).filter((t) => t && String(t.title || '').trim());
  if (!items.length) {
    catalog.delete(PDFName.of('Outlines'));
    if (catalog.get(PDFName.of('PageMode'))?.toString() === '/UseOutlines') catalog.delete(PDFName.of('PageMode'));
    return doc.save({ useObjectStreams: false });
  }
  const rootRef = ctx.nextRef();
  const build = (list, parentRef) => {
    const refs = list.map(() => ctx.nextRef());
    let total = 0;
    list.forEach((it, k) => {
      const d = PDFDict.withContext(ctx);
      d.set(PDFName.of('Title'), PDFHexString.fromText(String(it.title).trim().slice(0, 500)));
      d.set(PDFName.of('Parent'), parentRef);
      if (k > 0) d.set(PDFName.of('Prev'), refs[k - 1]);
      if (k < list.length - 1) d.set(PDFName.of('Next'), refs[k + 1]);
      const p = Number.isInteger(it.page) && it.page >= 0 && it.page < pages.length ? pages[it.page] : null;
      if (p) {
        const dest = PDFArray.withContext(ctx);
        dest.push(p.ref);
        dest.push(PDFName.of('XYZ'));
        dest.push(PDFNull);
        dest.push(PDFNull);
        dest.push(PDFNull);
        d.set(PDFName.of('Dest'), dest);
      }
      const kids = (it.children || []).filter((c) => c && String(c.title || '').trim());
      if (kids.length) {
        const sub = build(kids, refs[k]);
        d.set(PDFName.of('First'), sub.first);
        d.set(PDFName.of('Last'), sub.last);
        d.set(PDFName.of('Count'), PDFNumber.of(it.open === false ? -sub.count : sub.count));
        total += it.open === false ? 0 : sub.count;
      }
      ctx.assign(refs[k], d);
      total += 1;
    });
    return { first: refs[0], last: refs[refs.length - 1], count: total };
  };
  const top = build(items, rootRef);
  const root = PDFDict.withContext(ctx);
  root.set(PDFName.of('Type'), PDFName.of('Outlines'));
  root.set(PDFName.of('First'), top.first);
  root.set(PDFName.of('Last'), top.last);
  root.set(PDFName.of('Count'), PDFNumber.of(top.count));
  ctx.assign(rootRef, root);
  catalog.set(PDFName.of('Outlines'), rootRef);
  catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  return doc.save({ useObjectStreams: false });
}

module.exports = { listAnnotations, deleteAnnotation, setAnnotationText, getOutline, setOutline, TYPES };
