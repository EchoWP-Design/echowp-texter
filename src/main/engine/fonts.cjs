'use strict';
// Schriften für Text, der ins PDF geschrieben wird.
const fs = require('node:fs');

const FONT_CANDIDATES = [
  process.env.WINDIR && `${process.env.WINDIR}\\Fonts\\arial.ttf`,
  'C:\\Windows\\Fonts\\arial.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
].filter(Boolean);

/** Unicode-fähige Schrift (Arial unter Windows) einbetten. 0 = keine gefunden. */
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

/** Standardschrift Helvetica (nicht eingebettet, deckt Deutsch ab). */
function loadStandardFont(doc, name = 'Helvetica') {
  return doc.m.FPDFText_LoadStandardFont(doc.ptr, name);
}

module.exports = { loadUnicodeFont, loadStandardFont };
