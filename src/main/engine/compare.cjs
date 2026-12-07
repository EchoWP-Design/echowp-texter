'use strict';
// Zwei PDFs vergleichen (Textvergleich wie „Dateien vergleichen“ in Acrobat).
// Ergebnis ist eine neue PDF: Übersichtsseite mit allen Änderungen, danach je Seitenpaar
// alte und neue Seite nebeneinander, Gelöschtes rot, Neues grün markiert.

const { Doc, PdfiumError } = require('./pdfium.cjs');
const { FontPicker, layoutParagraph } = require('./textedit.cjs');

// ---------- Wörter mit Lage lesen ----------

function readWords(doc) {
  const m = doc.m;
  const words = [];
  const pages = [];
  const box = doc.malloc(32);
  try {
    for (let p = 0; p < doc.pageCount; p++) {
      doc.withPage(p, (page) => {
        pages.push({ width: m.FPDF_GetPageWidthF(page), height: m.FPDF_GetPageHeightF(page) });
        const tp = m.FPDFText_LoadPage(page);
        try {
          const n = m.FPDFText_CountChars(tp);
          let cur = null;
          let line = 0;
          const flush = () => {
            if (cur && cur.text) words.push(cur);
            cur = null;
          };
          const D = m.pdfium.HEAPF64;
          for (let i = 0; i < n; i++) {
            const c = m.FPDFText_GetUnicode(tp, i);
            if (c === 10 || c === 13) {
              flush();
              if (c === 10) line++;
              continue;
            }
            if (c <= 32 || c === 0xa0 || c === 0xfffe || c === 0xffff) {
              flush();
              continue;
            }
            const ch = String.fromCodePoint(c);
            let l = 0;
            let r = 0;
            let b = 0;
            let t = 0;
            if (m.FPDFText_GetCharBox(tp, i, box, box + 8, box + 16, box + 24)) {
              const k = box >> 3;
              [l, r, b, t] = [D[k], D[k + 1], D[k + 2], D[k + 3]];
            }
            if (!cur) cur = { text: '', page: p, line, l, r, b, t };
            cur.text += ch;
            if (r > l || t > b) {
              if (cur.r === cur.l && cur.t === cur.b) Object.assign(cur, { l, r, b, t });
              cur.l = Math.min(cur.l, l);
              cur.r = Math.max(cur.r, r);
              cur.b = Math.min(cur.b, b);
              cur.t = Math.max(cur.t, t);
            }
          }
          flush();
        } finally {
          m.FPDFText_ClosePage(tp);
        }
        sortReadingOrder(words, p);
      });
    }
  } finally {
    doc.free(box);
  }
  return { words, pages };
}

/**
 * Wörter einer Seite in Lesereihenfolge bringen (Zeilen von oben nach unten, links nach rechts).
 * Die Reihenfolge im Inhaltsstrom kann abweichen, z. B. nach „Text bearbeiten“ (neuer Text steht am Ende).
 */
function sortReadingOrder(words, page) {
  const start = words.findIndex((w) => w.page === page);
  if (start < 0) return;
  const list = words.slice(start);
  const lines = [];
  for (const w of [...list].sort((a, b) => b.t - a.t)) {
    const cy = (w.t + w.b) / 2;
    const h = Math.max(1, w.t - w.b);
    const line = lines.find((L) => Math.abs(L.cy - cy) < Math.max(h, L.h) * 0.5);
    if (line) line.words.push(w);
    else lines.push({ cy, h, words: [w] });
  }
  lines.sort((a, b) => b.cy - a.cy);
  const sorted = lines.flatMap((L) => L.words.sort((a, b) => a.l - b.l));
  words.splice(start, list.length, ...sorted);
}

// ---------- Diff (Myers, O((N+M)·D)) ----------

/** Liefert Operationen ['=', i, j] | ['-', i] | ['+', j]. Wirft bei zu vielen Unterschieden. */
function myers(a, b, maxD = 6000) {
  // gemeinsamer Anfang/Ende abschneiden
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length;
  let eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) {
    ea--;
    eb--;
  }
  const A = a.slice(s, ea);
  const B = b.slice(s, eb);
  const N = A.length;
  const M = B.length;
  const ops = [];
  for (let i = 0; i < s; i++) ops.push(['=', i, i]);
  if (N === 0 || M === 0) {
    for (let i = 0; i < N; i++) ops.push(['-', s + i]);
    for (let j = 0; j < M; j++) ops.push(['+', s + j]);
  } else {
    const max = N + M;
    const off = max + 1;
    const v = new Int32Array(2 * max + 4).fill(-1); // -1 = ungültig (außerhalb der Tabelle)
    v[off + 1] = 0;
    const trace = [];
    let found = -1;
    for (let d = 0; d <= max; d++) {
      if (d > maxD) throw new PdfiumError('Die Dokumente sind zu verschieden für einen sinnvollen Vergleich.');
      trace.push(v.slice(off - d - 1, off + d + 2));
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
        let y = x - k;
        if (x < 0 || y < 0 || x > N || y > M) {
          v[off + k] = -1;
          continue;
        }
        while (x < N && y < M && A[x] === B[y]) {
          x++;
          y++;
        }
        v[off + k] = x;
        if (x >= N && y >= M) {
          found = d;
          break;
        }
      }
      if (found >= 0) break;
    }
    // Rückweg
    const rev = [];
    let x = N;
    let y = M;
    for (let d = found; d > 0; d--) {
      const tv = trace[d]; // Zustand vor Schritt d, Index k ↦ k + d + 1
      const get = (k) => tv[k + d + 1];
      const k = x - y;
      const prevK = k === -d || (k !== d && get(k - 1) < get(k + 1)) ? k + 1 : k - 1;
      const prevX = get(prevK);
      const prevY = prevX - prevK;
      const down = prevK === k + 1; // Einfügung (y wächst), sonst Löschung (x wächst)
      const sx = down ? prevX : prevX + 1;
      const sy = down ? prevY + 1 : prevY;
      while (x > sx && y > sy) {
        rev.push(['=', s + x - 1, s + y - 1]);
        x--;
        y--;
      }
      if (down) rev.push(['+', s + sy - 1]);
      else rev.push(['-', s + sx - 1]);
      x = prevX;
      y = prevY;
    }
    while (x > 0 && y > 0) {
      rev.push(['=', s + x - 1, s + y - 1]);
      x--;
      y--;
    }
    ops.push(...rev.reverse());
  }
  for (let i = ea, j = eb; i < a.length; i++, j++) ops.push(['=', i, j]);
  return ops;
}

const norm = (w) => w.normalize('NFC').replace(/[‐‑–—]/g, '-').replace(/[„“”"]/g, '"').replace(/[‚‘’']/g, "'");

/** Wortweiser Vergleich → Änderungen [{ type, old: [Wort], new: [Wort] }] und gleiche Paare. */
function diffWords(oldWords, newWords) {
  const ids = new Map();
  const id = (w) => {
    const k = norm(w.text);
    if (!ids.has(k)) ids.set(k, ids.size);
    return ids.get(k);
  };
  const ops = myers(oldWords.map(id), newWords.map(id));
  const changes = [];
  const equal = [];
  let cur = null;
  for (const op of ops) {
    if (op[0] === '=') {
      if (cur) changes.push(cur);
      cur = null;
      equal.push([op[1], op[2]]);
      continue;
    }
    const w = op[0] === '-' ? oldWords[op[1]] : newWords[op[1]];
    const list = op[0] === '-' ? 'old' : 'new';
    // Änderungen nicht über Seitengrenzen hinweg zusammenfassen
    if (cur && cur[list].length && cur[list][cur[list].length - 1].page !== w.page) {
      changes.push(cur);
      cur = null;
    }
    if (!cur) cur = { old: [], new: [] };
    cur[list].push(w);
  }
  if (cur) changes.push(cur);
  for (const c of changes) c.type = c.old.length && c.new.length ? 'replace' : c.old.length ? 'delete' : 'insert';
  return { changes, equal };
}

/** Jede neue Seite bekommt die alte Seite, mit der sie die meisten gleichen Wörter teilt (monoton). */
function pairPages(equal, oldWords, newWords, oldCount, newCount) {
  const votes = Array.from({ length: newCount }, () => new Map());
  for (const [i, j] of equal) {
    const np = newWords[j].page;
    const op = oldWords[i].page;
    votes[np].set(op, (votes[np].get(op) || 0) + 1);
  }
  const pairs = [];
  let lastOld = -1;
  for (let n = 0; n < newCount; n++) {
    const best = [...votes[n].entries()].filter(([o]) => o > lastOld).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
    let o = best ? best[0] : null;
    // Ganz neu geschriebene Seite: nur dann der nächsten alten Seite zuordnen, wenn diese keiner späteren Seite gehört.
    if (o == null && !votes[n].size && lastOld + 1 < oldCount && !votes.slice(n + 1).some((v) => v.has(lastOld + 1))) o = lastOld + 1;
    if (o != null) {
      for (let k = lastOld + 1; k < o; k++) pairs.push({ old: k, new: null });
      pairs.push({ old: o, new: n });
      lastOld = o;
    } else pairs.push({ old: null, new: n });
  }
  for (let k = lastOld + 1; k < oldCount; k++) pairs.push({ old: k, new: null });
  return pairs;
}

// ---------- Bericht als PDF ----------

const RED = [225, 29, 72];
const GREEN = [22, 163, 74];
const GAP = 24;
/** Ab so vielen Seitenpaaren zeigt der Bericht nur noch Seiten mit Unterschieden. */
const MAX_PAIRS = 300;
const HEAD = 34;

function rectObj(m, x, y, w, h, rgb, alpha) {
  const o = m.FPDFPageObj_CreateNewRect(x, y, w, h);
  m.FPDFPageObj_SetFillColor(o, rgb[0], rgb[1], rgb[2], alpha);
  m.FPDFPath_SetDrawMode(o, 1, false);
  return o;
}

function strokeRect(m, x, y, w, h, rgb) {
  const o = m.FPDFPageObj_CreateNewRect(x, y, w, h);
  m.FPDFPageObj_SetStrokeColor(o, rgb[0], rgb[1], rgb[2], 255);
  m.FPDFPageObj_SetStrokeWidth(o, 0.75);
  m.FPDFPath_SetDrawMode(o, 0, true);
  return o;
}

function shorten(words, max = 160) {
  const s = words.map((w) => w.text).join(' ');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function summaryLines(changes, oldName, newName) {
  const out = [];
  changes.forEach((c, k) => {
    const op = c.old[0] ? c.old[0].page + 1 : null;
    const np = c.new[0] ? c.new[0].page + 1 : null;
    const where = `${k + 1}. ${np ? `Neu S. ${np}` : ''}${np && op ? ' · ' : ''}${op ? `Alt S. ${op}` : ''}`;
    if (c.type === 'replace') out.push({ head: `${where} – geändert`, body: `„${shorten(c.old)}“ → „${shorten(c.new)}“` });
    else if (c.type === 'delete') out.push({ head: `${where} – entfernt`, body: `„${shorten(c.old)}“` });
    else out.push({ head: `${where} – eingefügt`, body: `„${shorten(c.new)}“` });
  });
  return out;
}

async function compareDocs(oldBytes, newBytes, { oldName = 'Alt', newName = 'Neu', oldPassword, newPassword } = {}) {
  const A = await Doc.open(oldBytes, oldPassword);
  let B = null;
  let R = null;
  try {
    B = await Doc.open(newBytes, newPassword);
    const a = readWords(A);
    const b = readWords(B);
    if (!a.words.length && !b.words.length) throw new PdfiumError('Beide Dokumente enthalten keinen Text. Bitte zuerst „Text erkennen“ (OCR) ausführen.');
    const { changes, equal } = diffWords(a.words, b.words);
    const pairs = pairPages(equal, a.words, b.words, A.pageCount, B.pageCount);
    const stats = {
      changes: changes.length,
      inserted: changes.filter((c) => c.type === 'insert').length,
      deleted: changes.filter((c) => c.type === 'delete').length,
      replaced: changes.filter((c) => c.type === 'replace').length,
      oldPages: A.pageCount,
      newPages: B.pageCount,
    };

    // Große Dokumente: nebeneinander nur die Seiten mit Unterschieden zeigen (PDFium wird beim Zusammenbauen
    // sehr vieler Seiten überproportional langsam – 5.000 Seiten dauerten viele Minuten).
    const changedOld = new Set();
    const changedNew = new Set();
    for (const c of changes) {
      for (const w of c.old) changedOld.add(w.page);
      for (const w of c.new) changedNew.add(w.page);
    }
    const differs = (pr) => pr.old == null || pr.new == null || changedOld.has(pr.old) || changedNew.has(pr.new);
    const reduced = pairs.length > MAX_PAIRS;
    const differing = reduced ? pairs.filter(differs) : pairs;
    const shown = differing.slice(0, MAX_PAIRS);
    stats.pagesShown = shown.length;
    stats.pagesOmitted = pairs.length - shown.length;

    R = await Doc.create();
    const m = R.m;
    const tmp = R.malloc(32);
    const picker = new FontPicker(R);
    try {
      // Übersicht (A4, bei Bedarf mehrere Seiten)
      const items = summaryLines(changes, oldName, newName);
      const W = 595.28;
      const H = 841.89;
      let page = null;
      let y = 0;
      const newSummaryPage = () => {
        if (page) {
          m.FPDFPage_GenerateContent(page);
          m.FPDF_ClosePage(page);
        }
        page = m.FPDFPage_New(R.ptr, R.pageCount, W, H);
        y = H - 56;
      };
      const write = (text, opts = {}) => {
        const size = opts.size || 10;
        const est = Math.ceil((text.length * size * 0.5) / (W - 112)) * size * 1.3 + 4;
        if (y - est < 50) newSummaryPage();
        const r = layoutParagraph(R, page, picker, { x: 56, baseline: y, width: W - 112, text, size, lineHeight: size * 1.3, color: opts.color || '#000000', family: 'sans', bold: !!opts.bold, italic: false }, tmp);
        y = r.last - size * 1.3 - (opts.after ?? 2);
      };
      newSummaryPage();
      write('Vergleich zweier PDF-Dokumente', { size: 20, bold: true, after: 8 });
      write(`Alt: ${oldName} (${A.pageCount} Seiten)`, { size: 11, color: '#E11D48' });
      write(`Neu: ${newName} (${B.pageCount} Seiten)`, { size: 11, color: '#16A34A', after: 8 });
      write(
        changes.length
          ? `${changes.length} Änderung${changes.length === 1 ? '' : 'en'}: ${stats.replaced} geändert, ${stats.inserted} eingefügt, ${stats.deleted} entfernt.`
          : 'Keine Textunterschiede gefunden.',
        { size: 12, bold: true, after: 4 },
      );
      write('Rot = nur in der alten Fassung, grün = nur in der neuen Fassung. Verglichen wird der Text (nicht Bilder oder Layout).', { size: 9, color: '#555555', after: 12 });
      if (reduced) {
        const more = differing.length - shown.length;
        write(
          `Großes Dokument: Nebeneinander gezeigt werden nur die ${shown.length} Seiten mit Unterschieden${more > 0 ? ` (weitere ${more} Seiten mit Unterschieden wurden ausgelassen)` : ''}; unveränderte Seiten fehlen.`,
          { size: 9, color: '#555555', after: 12 },
        );
      }
      const MAX = 400;
      for (const it of items.slice(0, MAX)) {
        write(it.head, { size: 10, bold: true, after: 0 });
        write(it.body, { size: 10, after: 6 });
      }
      if (items.length > MAX) write(`… und ${items.length - MAX} weitere Änderungen (in den folgenden Seiten markiert).`, { size: 10, italic: true });
      m.FPDFPage_GenerateContent(page);
      m.FPDF_ClosePage(page);

      // Seiten nebeneinander
      const marks = { old: new Map(), new: new Map() };
      const add = (map, w, kind) => {
        if (!map.has(w.page)) map.set(w.page, []);
        map.get(w.page).push({ w, kind });
      };
      for (const c of changes) {
        for (const w of c.old) add(marks.old, w, c.type);
        for (const w of c.new) add(marks.new, w, c.type);
      }
      for (const pr of shown) {
        const ow = pr.old != null ? a.pages[pr.old] : null;
        const nw = pr.new != null ? b.pages[pr.new] : null;
        const leftW = (ow || nw).width;
        const width = GAP + leftW + GAP + (nw || ow).width + GAP;
        const height = HEAD + Math.max(ow ? ow.height : 0, nw ? nw.height : 0) + GAP;
        const pg = m.FPDFPage_New(R.ptr, R.pageCount, width, height);
        const place = (src, index, x, size, markList, color, label) => {
          const top = height - HEAD;
          const y0 = top - size.height;
          layoutParagraph(R, pg, picker, { x, baseline: height - 22, width: size.width, text: label, size: 10, color: color === RED ? '#E11D48' : '#16A34A', family: 'sans', bold: true }, tmp);
          if (index == null) {
            const e = strokeRect(m, x, y0, size.width, size.height, [200, 200, 200]);
            m.FPDFPage_InsertObject(pg, e);
            return;
          }
          const xo = m.FPDF_NewXObjectFromPage(R.ptr, src.ptr, index);
          if (xo) {
            const fo = m.FPDF_NewFormObjectFromXObject(xo);
            m.FPDFPageObj_Transform(fo, 1, 0, 0, 1, x, y0);
            m.FPDFPage_InsertObject(pg, fo);
            m.FPDF_CloseXObject(xo);
          }
          m.FPDFPage_InsertObject(pg, strokeRect(m, x, y0, size.width, size.height, [160, 160, 160]));
          for (const { w } of markList.get(index) || []) {
            if (!(w.r > w.l && w.t > w.b)) continue;
            const o = rectObj(m, x + w.l - 1, y0 + w.b - 1.5, w.r - w.l + 2, w.t - w.b + 3, color, 90);
            m.FPDFPageObj_SetBlendMode(o, 'Multiply');
            m.FPDFPage_InsertObject(pg, o);
          }
        };
        place(A, pr.old, GAP, ow || nw, marks.old, RED, pr.old != null ? `Alt · Seite ${pr.old + 1}` : 'Alt · (keine Seite)');
        place(B, pr.new, GAP + leftW + GAP, nw || ow, marks.new, GREEN, pr.new != null ? `Neu · Seite ${pr.new + 1}` : 'Neu · (Seite entfernt)');
        m.FPDFPage_GenerateContent(pg);
        m.FPDF_ClosePage(pg);
      }
    } finally {
      R.free(tmp);
    }
    const title = R.wstr(`Vergleich: ${oldName} ↔ ${newName}`);
    m.EPDF_SetMetaText?.(R.ptr, 'Title', title);
    R.free(title);
    return {
      bytes: R.save(),
      stats,
      changes: changes.slice(0, 2000).map((c) => ({
        type: c.type,
        old: c.old.map((w) => w.text).join(' '),
        new: c.new.map((w) => w.text).join(' '),
        oldPage: c.old[0]?.page ?? null,
        newPage: c.new[0]?.page ?? null,
      })),
    };
  } finally {
    R?.close();
    B?.close();
    A.close();
  }
}

module.exports = { compareDocs, myers, diffWords, readWords };
