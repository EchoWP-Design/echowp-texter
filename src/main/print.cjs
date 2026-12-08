'use strict';
// Drucken: Druckerliste und Druckauftrag für den eigenen Druckdialog (mit Seitenvorschau).
// Die Oberfläche legt die Seiten als Bilder in den Druckbereich; hier wird nur noch ohne
// Windows-Dialog an den gewählten Drucker geschickt (oder auf Wunsch der Windows-Dialog geöffnet).

const fs = require('node:fs');
const path = require('node:path');

/** Name des Testdruckers (nur mit ECHOWP_TEST): schreibt eine PDF-Datei statt zu drucken. */
const TEST_PRINTER = 'EchoWP-Testdrucker';
const DUPLEX = ['simplex', 'longEdge', 'shortEdge'];

/** Druckerliste vereinfachen: Name, Anzeigename, Standarddrucker zuerst. */
function simplifyPrinters(list) {
  const out = (list || [])
    .filter((p) => p && typeof p.name === 'string' && p.name)
    .map((p) => ({ name: p.name, label: p.displayName || p.name, isDefault: !!p.isDefault }));
  out.sort((a, b) => (b.isDefault - a.isDefault) || a.label.localeCompare(b.label, 'de'));
  return out;
}

/** Optionen aus der Oberfläche prüfen und in Electron-Druckoptionen übersetzen. */
function printOptions(o = {}, printers = []) {
  const known = printers.map((p) => p.name);
  const deviceName = typeof o.deviceName === 'string' && known.includes(o.deviceName) ? o.deviceName : undefined;
  const copies = Math.min(999, Math.max(1, Math.floor(Number(o.copies)) || 1));
  const opts = {
    silent: !o.system,
    printBackground: true,
    color: o.color !== false,
    landscape: !!o.landscape,
    copies,
    collate: o.collate !== false,
    margins: { marginType: 'none' },
  };
  if (deviceName) opts.deviceName = deviceName;
  if (DUPLEX.includes(o.duplex)) opts.duplexMode = o.duplex;
  return opts;
}

function register(ipcMain, { isTest, userData }) {
  const listPrinters = async (wc) => {
    let list = [];
    try {
      list = await wc.getPrintersAsync();
    } catch {
      list = [];
    }
    const out = simplifyPrinters(list);
    if (isTest) out.push({ name: TEST_PRINTER, label: TEST_PRINTER, isDefault: !out.length });
    return out;
  };

  ipcMain.handle('print:printers', (e) => listPrinters(e.sender));

  ipcMain.handle('print:run', async (e, o) => {
    const wc = e.sender;
    const printers = await listPrinters(wc);
    const opts = printOptions(o, printers);
    if (isTest && opts.deviceName === TEST_PRINTER) {
      // Test: Druckbild als PDF ablegen, damit Seitenzahl und Ausrichtung prüfbar sind.
      const pdf = await wc.printToPDF({ printBackground: true, landscape: opts.landscape, margins: { marginType: 'none' }, preferCSSPageSize: true });
      const file = path.join(userData, 'testdruck.pdf');
      fs.writeFileSync(file, pdf);
      fs.writeFileSync(path.join(userData, 'testdruck.json'), JSON.stringify(opts));
      return { ok: true };
    }
    return new Promise((resolve) => {
      wc.print(opts, (success, reason) => {
        if (success) resolve({ ok: true });
        else if (reason === 'Print job canceled' || reason === 'cancelled') resolve({ ok: false, canceled: true });
        else resolve({ ok: false, error: `Drucken fehlgeschlagen${reason ? `: ${reason}` : ''}` });
      });
    });
  });
}

module.exports = { register, printOptions, simplifyPrinters, TEST_PRINTER };
