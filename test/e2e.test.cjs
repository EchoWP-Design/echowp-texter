'use strict';
// Startet das echte Programm (Electron) und prüft die wichtigsten Abläufe.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { PDFDocument, StandardFonts } = require('pdf-lib');

const root = path.join(__dirname, '..');
const shots = process.env.ECHOWP_SHOTS || '';

async function makePdf(file, pages = 3) {
  const pd = await PDFDocument.create();
  const f = await pd.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const p = pd.addPage([595, 842]);
    p.drawText(`Seite ${i}`, { x: 50, y: 780, size: 28, font: f });
    p.drawText('Vertraulich: Kontonummer 12345678', { x: 50, y: 700, size: 16, font: f });
    p.drawText('Dieser Absatz bleibt sichtbar.', { x: 50, y: 650, size: 16, font: f });
  }
  // Formularfeld
  const form = pd.getForm();
  const tf = form.createTextField('name');
  tf.addToPage(pd.getPage(0), { x: 50, y: 560, width: 200, height: 24 });
  fs.writeFileSync(file, await pd.save());
}

async function launch(env = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'echowp-'));
  const app = await electron.launch({
    args: [root, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
    env: { ...process.env, ECHOWP_TEST: '1', ECHOWP_USERDATA: path.join(tmp, 'userdata'), ...env },
    executablePath: require('electron'),
  });
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  win.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await win.waitForFunction(() => window.__echoReady === true, null, { timeout: 30000 });
  return { app, win, tmp, errors };
}

async function shot(win, name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await win.screenshot({ path: path.join(shots, `${name}.png`) });
}

test('Startseite, Öffnen, Schwärzen, Seiten, Speichern', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'echowp-doc-'));
  const file = path.join(tmp, 'Test.pdf');
  await makePdf(file);

  // 1) Startseite ohne Dokument
  let s = await launch();
  await s.win.setViewportSize?.({ width: 1400, height: 900 });
  assert.equal(await s.win.locator('#welcome').isVisible(), true);
  assert.equal(await s.win.locator('.tab').count(), 8);
  await shot(s.win, '01-start');
  await s.app.close();

  // 2) Mit Datei starten (wie Doppelklick)
  s = await launch({ ECHOWP_OPEN: file });
  try {
    await mainFlow(s, file);
  } finally {
    await s.app.close().catch(() => {});
  }
});

async function mainFlow(s, file) {
  const { win } = s;
  await win.waitForSelector('.page[data-page-number="1"] canvas', { timeout: 30000 });
  await win.waitForSelector('.thumb canvas', { timeout: 30000 });
  assert.equal(await win.locator('#pageTotal').textContent(), '/ 3');
  assert.match(await win.locator('#docTitle').textContent(), /Test\.pdf/);
  await shot(win, '02-dokument');

  // Formularfeld ausfüllen
  await win.locator('.annotationLayer input').first().fill('Jan Muster');

  // Suche
  await win.fill('#findInput', 'Kontonummer');
  await win.press('#findInput', 'Enter');
  await win.waitForFunction(() => /von 3/.test(document.querySelector('#findCount').textContent), null, { timeout: 15000 });

  // Ribbon-Tabs durchklicken (Screenshots)
  for (const t of ['kommentieren', 'bearbeiten', 'seiten', 'schuetzen', 'ki', 'ansicht']) {
    await win.click(`.tab[data-tab="${t}"]`);
    await shot(win, `03-tab-${t}`);
  }

  // Suchen & schwärzen
  await win.click('.tab[data-tab="schuetzen"]');
  await win.click('[data-cmd="redactsearch"]');
  await win.fill('#f_q', '12345678');
  await win.click('dialog [data-act="ok"]');
  await win.waitForFunction(() => window.__echo.state.redactions.length === 3);
  await win.waitForSelector('.redmark');
  await shot(win, '04-schwaerzen-markiert');
  await win.click('[data-cmd="redactapply"]');
  await win.click('dialog [data-act="ok"]');
  await win.waitForFunction(() => window.__echo.state.redactions.length === 0 && window.__echo.state.undo.length === 1, null, { timeout: 20000 });
  await win.waitForSelector('.page[data-page-number="1"] canvas');
  await shot(win, '05-geschwaerzt');

  // Bereich schwärzen per Maus (Werkzeug)
  await win.click('[data-cmd="redact"]');
  await win.evaluate(() => (document.querySelector('#viewerContainer').scrollTop = 0));
  await win.waitForTimeout(300);
  const page = await win.locator('.page[data-page-number="1"]').boundingBox();
  await win.mouse.move(page.x + 40, page.y + 40);
  await win.mouse.down();
  await win.mouse.move(page.x + 200, page.y + 90, { steps: 5 });
  await win.mouse.up();
  assert.equal(await win.evaluate(() => window.__echo.state.redactions.length), 1);
  await win.click('[data-cmd="redactclear"]');
  await win.keyboard.press('Escape');

  // Seite drehen und löschen
  await win.click('.tab[data-tab="seiten"]');
  await win.click('[data-cmd="rotr"]');
  await win.waitForFunction(() => window.__echo.state.undo.length === 2, null, { timeout: 20000 });
  await win.click('[data-cmd="pagedel"]');
  await win.click('dialog [data-act="ok"]');
  await win.waitForFunction(() => document.querySelector('#pageTotal').textContent === '/ 2', null, { timeout: 20000 });

  // Rückgängig
  await win.click('#qat [data-cmd="undo"]');
  await win.waitForFunction(() => document.querySelector('#pageTotal').textContent === '/ 3', null, { timeout: 20000 });

  // Text einfügen über die Funktion (ohne Dialog-Klickerei)
  await win.evaluate(() => window.__echo.runOp('Text eingefügt', 'addText', [[{ page: 0, x: 50, y: 500, text: 'Grüße von EchoWP', size: 14 }]]));

  // KI-Leiste ohne Schlüssel → verständliche Meldung
  await win.click('.tab[data-tab="ki"]');
  await win.click('#ribbon .rpanel:not([hidden]) [data-cmd="aisummary"]');
  await win.waitForSelector('#aiPanel .err', { timeout: 20000 });
  assert.match(await win.locator('#aiPanel .err').textContent(), /Schlüssel/);
  await shot(win, '06-ki');

  // Speichern (Strg+S) → Datei geschrieben
  await win.evaluate(() => window.__echo.commands.save());
  await win.waitForFunction(() => window.__echo.state.dirty === false, null, { timeout: 20000 });
  const saved = fs.readFileSync(file);
  const pd = await PDFDocument.load(saved);
  assert.equal(pd.getPageCount(), 3);
  assert.equal(pd.getPage(0).getRotation().angle, 90);
  assert.equal(pd.getForm().getTextField('name').getText(), 'Jan Muster');

  // Inhalt prüfen: geschwärzte Nummer ist weg, eingefügter Text da
  const ops = require('../src/main/engine/ops.cjs');
  const text = await ops.extractText(saved);
  assert.doesNotMatch(text.join('\n'), /12345678/);
  assert.match(text[0], /Grüße von EchoWP/);
  assert.match(text[0], /bleibt sichtbar/);

  // Datei-Ansicht
  await win.click('.tab.filetab');
  await win.waitForSelector('#backstage:not([hidden])');
  await shot(win, '07-datei');
  await win.keyboard.press('Escape');

  // Dunkles Design
  await win.evaluate(() => window.__echo.commands.theme());
  await win.evaluate(() => window.__echo.commands.theme());
  await win.click('.tab[data-tab="start"]');
  await shot(win, '08-dunkel');

  const bad = s.errors.filter((e) => !/Autofill|DevTools|Electron Security Warning/.test(e));
  assert.deepEqual(bad, []);
}

// ---------- Phase 2 im echten Fenster ----------

test('Signieren, Texterkennung, Lesezeichen, Kommentare, Update-Hinweis', { timeout: 240000 }, async () => {
  const http = require('node:http');
  const sign = require('../src/main/engine/sign.cjs');
  const ops = require('../src/main/engine/ops.cjs');
  const { PDFName, PDFString, PDFHexString } = require('pdf-lib');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'echowp-p2-'));
  // Dokument: Seite 1 Text mit Notiz, Seite 2 eingescannt (nur Bild)
  const scan = await ops.imagesToPdf([{ data: fs.readFileSync(path.join(__dirname, 'fixtures', 'scan.png')) }]);
  const pd = await PDFDocument.create();
  const f = await pd.embedFont(StandardFonts.Helvetica);
  pd.addPage([595, 842]).drawText('Mietvertrag Seite 1', { x: 60, y: 760, size: 22, font: f });
  const [scanPage] = await pd.copyPages(await PDFDocument.load(scan), [0]);
  pd.addPage(scanPage);
  const note = pd.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [400, 740, 420, 760], Contents: PDFHexString.fromText('Bitte gegenlesen'), T: PDFString.of('Oma') });
  pd.getPage(0).node.set(PDFName.of('Annots'), pd.context.obj([pd.context.register(note)]));
  const file = path.join(tmp, 'Vertrag.pdf');
  fs.writeFileSync(file, await pd.save());

  // Zertifikat vorbereiten (wie nach „Eigenes Zertifikat erstellen“)
  const certFile = path.join(tmp, 'Test.pfx');
  fs.writeFileSync(certFile, sign.createSelfSigned({ name: 'Test Person', password: 'geheim12' }));
  const userdata = path.join(tmp, 'userdata');
  fs.mkdirSync(userdata, { recursive: true });
  fs.writeFileSync(path.join(userdata, 'settings.json'), JSON.stringify({ certPath: certFile }));

  // Falscher GitHub-Server mit einer neueren Version
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ tag_name: 'v9.9.9', html_url: 'https://github.com/EchoWP-Design/echowp-texter/releases/tag/v9.9.9', body: 'Alles neu', assets: [] }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));

  const s = await launch({ ECHOWP_OPEN: file, ECHOWP_USERDATA: userdata, ECHOWP_UPDATE_URL: `http://127.0.0.1:${server.address().port}/latest` });
  const { win, app } = s;
  try {
    await win.waitForSelector('.page[data-page-number="1"] canvas', { timeout: 30000 });

    // Update-Hinweis
    await win.waitForSelector('#updateBar:not([hidden])', { timeout: 15000 });
    assert.match(await win.locator('#updateBar').textContent(), /9\.9\.9/);
    await shot(win, '10-update-hinweis');
    await win.click('#updateBar [data-u="skip"]');
    assert.equal(await win.evaluate(() => window.__echo.state.settings.skippedVersion), '9.9.9');

    // Kommentarliste
    await win.click('.stab[data-side="comments"]');
    await win.waitForSelector('#commentsPane .citem', { timeout: 15000 });
    assert.match(await win.locator('#commentsPane .citem').first().textContent(), /Bitte gegenlesen/);
    await shot(win, '11-kommentare');

    // Lesezeichen anlegen (über die Seitenleiste)
    await win.click('.stab[data-side="outline"]');
    await win.waitForSelector('#outlinePane [data-a="add"]');
    await win.click('#outlinePane [data-a="add"]');
    await win.fill('#f_t', 'Vertragsbeginn');
    await win.click('dialog [data-act="ok"]');
    await win.waitForSelector('#outlinePane .bm', { timeout: 15000 });
    assert.match(await win.locator('#outlinePane .bm').first().textContent(), /Vertragsbeginn/);
    await shot(win, '12-lesezeichen');

    // Texterkennung für die eingescannte Seite
    await win.click('.tab[data-tab="bearbeiten"]');
    await win.click('#ribbon .rpanel:not([hidden]) [data-cmd="ocr"]');
    await win.click('dialog [data-act="ok"]');
    await win.waitForFunction(() => /Text erkannt/.test(document.querySelector('#toasts')?.textContent || ''), null, { timeout: 120000 });
    assert.match(await win.locator('#toasts').textContent(), /auf 1 Seite\(n\) · 1 Seite\(n\) hatten schon Text/);
    await win.fill('#findInput', 'Übermaß');
    await win.press('#findInput', 'Enter');
    await win.waitForFunction(() => /1 von 1/.test(document.querySelector('#findCount').textContent), null, { timeout: 20000 });
    await shot(win, '13-texterkennung');
    await win.fill('#findInput', '');

    // Speichern (vor dem Signieren), damit Lesezeichen + Text im Dokument stehen
    await win.evaluate(() => window.__echo.commands.save());
    await win.waitForFunction(() => window.__echo.state.dirty === false, null, { timeout: 20000 });

    // Digital signieren: Speichern-Dialog ersetzen, Bereich aufziehen, Passwort eingeben
    const signedFile = path.join(tmp, 'Vertrag (signiert).pdf');
    await app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
    }, signedFile);
    await win.click('.tab[data-tab="schuetzen"]');
    await win.click('#ribbon .rpanel:not([hidden]) [data-cmd="certsign"]');
    await win.evaluate(() => (document.querySelector('#viewerContainer').scrollTop = 0));
    await win.waitForTimeout(300);
    const box = await win.locator('.page[data-page-number="1"]').boundingBox();
    await win.mouse.move(box.x + box.width * 0.5, box.y + 300);
    await win.mouse.down();
    await win.mouse.move(box.x + box.width * 0.9, box.y + 400, { steps: 5 });
    await win.mouse.up();
    await win.fill('#f_pw', 'geheim12');
    await win.fill('#f_reason', 'Einverstanden');
    await win.click('dialog [data-act="ok"]');
    await win.waitForFunction(() => /signiert und gespeichert/.test(document.querySelector('#toasts')?.textContent || ''), null, { timeout: 30000 });
    await win.waitForSelector('#sigBadge:not([hidden])', { timeout: 15000 });
    assert.match(await win.locator('#sigBadge').textContent(), /Signiert/);
    await win.waitForSelector('.page[data-page-number="1"] canvas', { timeout: 30000 });
    await shot(win, '14-signiert');

    const signed = fs.readFileSync(signedFile);
    const [v] = sign.verifySignatures(signed);
    assert.equal(v.intact, true, (v.problems || []).join());
    assert.equal(v.signer, 'Test Person');
    assert.equal(v.reason, 'Einverstanden');
    const text = await ops.extractText(signed);
    assert.match(text[1], /Rechnung Nr\. 4711/);
    const st = require('../src/main/engine/structure.cjs');
    assert.deepEqual((await st.getOutline(signed)).map((b) => b.title), ['Vertragsbeginn']);

    // Signaturprüfung als Dialog
    await win.click('#sigBadge');
    await win.waitForSelector('dialog .sigrow');
    assert.match(await win.locator('dialog .sigrow').textContent(), /unverändert/);
    await shot(win, '15-signatur-pruefen');
    await win.click('dialog [data-act="ok"]');

    // Ändern eines signierten Dokuments → Warnung, Abbrechen ändert nichts
    await win.click('.tab[data-tab="seiten"]');
    await win.click('[data-cmd="rotr"]');
    await win.waitForSelector('dialog');
    assert.match(await win.locator('dialog').textContent(), /digital signiert/);
    await win.click('dialog [data-act="cancel"]');
    assert.equal(await win.evaluate(() => window.__echo.state.dirty), false);

    const bad = s.errors.filter((e) => !/Autofill|DevTools|Electron Security Warning/.test(e));
    assert.deepEqual(bad, []);
  } finally {
    await app.close().catch(() => {});
    server.close();
  }
});
