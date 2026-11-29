'use strict';
// Prüft das fertig gepackte Programm (asar, ausgeschlossene Dateien): Texterkennung, Signieren, Lesezeichen.
// Aufruf: ECHOWP_PACKAGED_EXE=<Pfad zur EXE> node --test test/packaged.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const ops = require('../src/main/engine/ops.cjs');
const sign = require('../src/main/engine/sign.cjs');

const exe = process.env.ECHOWP_PACKAGED_EXE;

/** Erstes Dokumentfenster (nicht die Tableiste) finden. */
async function docWindow(app) {
  await app.firstWindow();
  for (let i = 0; i < 300; i++) {
    const w = app.windows().find((p) => p.url().endsWith('/index.html'));
    if (w) return w;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Kein Dokumentfenster gefunden');
}

test('Gepacktes Programm: Texterkennung, Signieren, Lesezeichen', { skip: !exe && 'ECHOWP_PACKAGED_EXE nicht gesetzt', timeout: 180000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'echowp-pack-'));
  const file = path.join(tmp, 'scan.pdf');
  fs.writeFileSync(file, await ops.imagesToPdf([{ data: fs.readFileSync(path.join(__dirname, 'fixtures', 'scan.png')) }]));
  const userdata = path.join(tmp, 'userdata');
  fs.mkdirSync(userdata);
  const cert = path.join(tmp, 'test.pfx');
  fs.writeFileSync(cert, sign.createSelfSigned({ name: 'Paket Test', password: '123456' }));
  fs.writeFileSync(path.join(userdata, 'settings.json'), JSON.stringify({ certPath: cert }));
  const app = await electron.launch({
    executablePath: exe,
    args: process.platform === 'linux' ? ['--no-sandbox'] : [],
    env: { ...process.env, ECHOWP_TEST: '1', ECHOWP_USERDATA: userdata, ECHOWP_OPEN: file },
  });
  try {
    const win = await docWindow(app);
    await win.waitForFunction(() => window.__echoReady === true, null, { timeout: 60000 });
    const r = await win.evaluate(async () => {
      const b = await window.__echo.currentBytes();
      const o = await window.echo.ocr(b, {}, '');
      if (!o.ok) return { step: 'ocr', o };
      const s = await window.echo.signPdf(o.result.bytes, { password: '123456', page: 0, rect: { x: 50, y: 50, width: 200, height: 60 } });
      if (!s.ok) return { step: 'sign', s };
      const t = await window.echo.op('extractText', [s.result]);
      const v = await window.echo.op('verifySignatures', [s.result]);
      const ol = await window.echo.op('setOutline', [s.result, [{ title: 'A', page: 0 }]]);
      return { words: o.result.words, text: t.result[0], intact: v.result.map((x) => x.intact), outline: ol.ok };
    });
    assert.ok(r.words >= 12, JSON.stringify(r));
    assert.match(r.text, /Rechnung Nr\. 4711/);
    assert.deepEqual(r.intact, [true]);
    assert.equal(r.outline, true);
  } finally {
    await app.close().catch(() => {});
  }
});
