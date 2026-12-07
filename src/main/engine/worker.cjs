'use strict';
// Hilfsprozess (Worker-Thread) für die PDF-Engine. Alles Rechenintensive läuft hier statt im Hauptprozess:
// die Fenster bleiben bedienbar, und wenn eine beschädigte oder bösartige Datei PDFium zum Abbruch bringt,
// wird nur dieser Worker beendet und neu gestartet (siehe host.cjs).

const { parentPort, workerData } = require('node:worker_threads');
const ops = require('./ops.cjs');
const structure = require('./structure.cjs');
const sign = require('./sign.cjs');
const ocr = require('./ocr.cjs');
const textedit = require('./textedit.cjs');
const forms = require('./forms.cjs');
const compare = require('./compare.cjs');
const exporter = require('./export.cjs');

if (workerData?.ocrDir) ocr.setDataDir(workerData.ocrDir);

const MODULES = {
  // „op“: die PDF-Operationen aus dem Fenster (Whitelist dazu im Hauptprozess)
  op: {
    ...ops,
    ...structure,
    verifySignatures: sign.verifySignatures,
    listTextBlocks: textedit.listTextBlocks,
    editTextBlock: textedit.editTextBlock,
    ...forms,
  },
  sign,
  ocr,
  compare,
  export: exporter,
};

/** Über die Prozessgrenze kommen Buffer als Uint8Array an – für die Bibliotheken wieder Buffer daraus machen (ohne Kopie). */
function revive(v, depth = 0) {
  if (v instanceof Uint8Array) return Buffer.isBuffer(v) ? v : Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  if (depth > 3 || !v || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => revive(x, depth + 1));
  if (Object.getPrototypeOf(v) === Object.prototype) {
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = revive(x, depth + 1);
    return out;
  }
  return v;
}

/** PDFium (WebAssembly) ist nach so einem Fehler nicht mehr benutzbar – der Worker muss neu gestartet werden. */
function isFatal(e) {
  if (typeof WebAssembly !== 'undefined' && e instanceof WebAssembly.RuntimeError) return true;
  return /Aborted\(|memory access out of bounds|table index is out of bounds|Cannot enlarge memory|unreachable|out of memory|Array buffer allocation failed/i.test(String(e?.message));
}

parentPort.on('message', async (msg) => {
  const { id, mod, fn, args = [], password = '', cb = false } = msg;
  try {
    const f = Object.prototype.hasOwnProperty.call(MODULES, mod) ? MODULES[mod][fn] : null;
    if (typeof f !== 'function') throw new Error(`Unbekannte Funktion: ${mod}.${fn}`);
    const list = revive(args);
    // Funktionen mit Rückmeldung (Fortschritt, Seite fertig): Ereignisse an den Hauptprozess schicken
    if (cb) {
      list.push((data) => {
        try {
          parentPort.postMessage({ id, event: data });
        } catch {
          // nicht übertragbare Rückmeldung – ignorieren
        }
      });
    }
    const result = await ops.withPassword(password || '', () => f(...list));
    parentPort.postMessage({ id, ok: true, result });
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: String(e?.message || e), code: e?.code, fatal: isFatal(e) });
  }
});
