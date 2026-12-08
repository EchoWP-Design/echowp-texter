'use strict';
// Druckdialog: Seitenauswahl, Ausrichtung, Druckoptionen (ohne Fenster).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { printOptions, simplifyPrinters } = require('../src/main/print.cjs');

const core = () => import(pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'print-core.mjs')).href);

test('Seitenauswahl: alle, aktuell, Bereich, ungerade/gerade', async () => {
  const { selectPages } = await core();
  assert.deepEqual(selectPages('all', { count: 3 }).pages, [1, 2, 3]);
  assert.deepEqual(selectPages('current', { count: 3, current: 2 }).pages, [2]);
  assert.deepEqual(selectPages('range', { count: 10, text: '1-3, 5; 8-' }).pages, [1, 2, 3, 5, 8, 9, 10]);
  assert.deepEqual(selectPages('range', { count: 10, text: ' -2 ' }).pages, [1, 2]);
  assert.deepEqual(selectPages('odd', { count: 5 }).pages, [1, 3, 5]);
  assert.deepEqual(selectPages('even', { count: 5 }).pages, [2, 4]);
  assert.match(selectPages('even', { count: 1 }).error, /keine geraden/);
  assert.match(selectPages('range', { count: 3, text: '2-7' }).error, /nur 3 Seiten/);
  assert.match(selectPages('range', { count: 3, text: '3-1' }).error, /vor der letzten/);
  assert.match(selectPages('range', { count: 3, text: 'abc' }).error, /keine gültige/);
  assert.ok(selectPages('range', { count: 3, text: '' }).error);
});

test('Ausrichtung: automatisch dreht abweichende Seiten, fest gewählt nicht', async () => {
  const { layoutPages, sheetCount } = await core();
  const hoch = { width: 595, height: 842 };
  const quer = { width: 842, height: 595 };
  assert.deepEqual(layoutPages('auto', [hoch, quer]), { landscape: false, rotate: [0, 90] });
  assert.deepEqual(layoutPages('auto', [quer, hoch]), { landscape: true, rotate: [0, 90] });
  assert.deepEqual(layoutPages('landscape', [hoch, quer]), { landscape: true, rotate: [0, 0] });
  assert.deepEqual(layoutPages('portrait', [quer]), { landscape: false, rotate: [0] });
  assert.equal(sheetCount(5, 2, 'simplex'), 10);
  assert.equal(sheetCount(5, 2, 'longEdge'), 6);
});

test('Druckoptionen: nur bekannte Drucker, Kopien begrenzt, ohne Windows-Dialog', () => {
  const printers = simplifyPrinters([
    { name: 'B', displayName: 'Büro', isDefault: false },
    { name: 'HP', displayName: 'HP LaserJet', isDefault: true },
    { name: '' },
  ]);
  assert.deepEqual(printers.map((p) => p.name), ['HP', 'B']);
  const o = printOptions({ deviceName: 'HP', copies: '3', landscape: true, color: false, duplex: 'longEdge' }, printers);
  assert.equal(o.silent, true);
  assert.equal(o.deviceName, 'HP');
  assert.equal(o.copies, 3);
  assert.equal(o.landscape, true);
  assert.equal(o.color, false);
  assert.equal(o.duplexMode, 'longEdge');
  const bad = printOptions({ deviceName: '\\\\fremd\\drucker', copies: 1e9, duplex: 'quer' }, printers);
  assert.equal(bad.deviceName, undefined);
  assert.equal(bad.copies, 999);
  assert.equal(bad.duplexMode, undefined);
  assert.equal(printOptions({ system: true }, printers).silent, false);
});
