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
  const win = await docWindow(app);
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

  // Falscher GitHub-Server mit einer neueren Version und einem (unechten) Setup
  const setupBytes = Buffer.alloc(300000, 7);
  const setupSha = require('node:crypto').createHash('sha256').update(setupBytes).digest('hex');
  const server = http.createServer((req, res) => {
    if (req.url === '/setup.exe') {
      res.writeHead(200, { 'content-length': setupBytes.length });
      return res.end(setupBytes);
    }
    const base = `http://127.0.0.1:${server.address().port}`;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      tag_name: 'v9.9.9',
      html_url: 'https://github.com/EchoWP-Design/echowp-texter/releases/tag/v9.9.9',
      body: 'Alles neu',
      assets: [{ name: 'EchoWP-Texter-Setup.exe', browser_download_url: `${base}/setup.exe`, size: setupBytes.length, digest: `sha256:${setupSha}` }],
    }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const updDir = path.join(os.tmpdir(), 'EchoWP-Texter-Update');
  fs.rmSync(updDir, { recursive: true, force: true });

  const s = await launch({ ECHOWP_OPEN: file, ECHOWP_USERDATA: userdata, ECHOWP_UPDATE_URL: `http://127.0.0.1:${server.address().port}/latest`, ECHOWP_UPDATE_DRYRUN: '1', TMPDIR: os.tmpdir() });
  const { win, app } = s;
  try {
    await win.waitForSelector('.page[data-page-number="1"] canvas', { timeout: 30000 });

    // Versionsnummer gut sichtbar (oben neben dem Logo und in der Statusleiste)
    const version = require('../package.json').version;
    assert.equal(await win.locator('#verChip').textContent(), `v${version}`);
    assert.equal(await win.locator('#verChip').isVisible(), true);
    assert.match(await win.locator('#statusVer').textContent(), new RegExp(version.replace(/\./g, '\\.')));

    // Update-Laufband (wie EchoWP-Mail)
    await win.waitForSelector('#updateTicker:not([hidden])', { timeout: 15000 });
    assert.match(await win.locator('#updateTicker').textContent(), /Update verfügbar: Version 9\.9\.9/);
    await shot(win, '10-update-laufband');
    // ✕ blendet bis zur nächsten Version aus
    await win.click('#updateTicker [data-u="close"]');
    assert.equal(await win.locator('#updateTicker').isHidden(), true);
    assert.equal(await win.evaluate(() => window.__echo.state.settings.skippedVersion), '9.9.9');
    // „Nach Updates suchen“ zeigt es wieder; Anklicken lädt das Setup und würde es installieren
    await win.evaluate(() => window.__echo.checkUpdates(true));
    await win.waitForSelector('#updateTicker:not([hidden])', { timeout: 15000 });
    await win.click('#updateTicker [data-u="go"]');
    await win.waitForFunction(() => window.__echo.updateState().phase === 'installing', null, { timeout: 30000 });
    assert.match(await win.locator('#updateTicker').textContent(), /wird installiert/);
    await shot(win, '10b-update-installiert');
    const started = path.join(updDir, 'EchoWP-Texter-Setup.exe.start');
    assert.equal(fs.readFileSync(started, 'utf8'), '/S --updated --force-run');
    assert.deepEqual(fs.readFileSync(path.join(updDir, 'EchoWP-Texter-Setup.exe')), setupBytes);
    // Echt würde das Programm jetzt neu starten; für die weiteren Schritte das Laufband wieder entfernen,
    // damit die Seite an derselben Stelle steht wie ohne Update (kleines Fenster auf dem Windows-Runner)
    await win.evaluate(() => {
      document.querySelector('#updateTicker').hidden = true;
      document.body.classList.remove('has-ticker');
    });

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

test('Tabs: zweites PDF als Tab, umsortieren, lösen, zurückziehen, schließen', { timeout: 120000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'echowp-tabs-'));
  const a = path.join(tmp, 'Alpha.pdf');
  const b = path.join(tmp, 'Beta.pdf');
  await makePdf(a, 1);
  await makePdf(b, 2);
  const s = await launch({ ECHOWP_OPEN: a });
  const { app, win } = s;
  const hosts = () =>
    app.evaluate(() => [...global.__echoTabs.hosts].map((h) => ({ tabs: h.tabs.map((t) => t.label), active: h.active?.label })));
  const until = async (fn, ok) => {
    for (let i = 0; i < 100; i++) {
      const v = await fn();
      if (ok(v)) return v;
      await new Promise((r) => setTimeout(r, 100));
    }
    return fn();
  };
  try {
    await win.waitForFunction(() => window.__echo.state.pdf?.numPages === 1);

    // Zweites PDF über „Öffnen“ landet als Tab im selben Fenster
    await win.evaluate((f) => window.echo.openTab(f), b);
    let h = await until(hosts, (v) => v[0]?.tabs[1] === 'Beta.pdf');
    assert.deepEqual(h, [{ tabs: ['Alpha.pdf', 'Beta.pdf'], active: 'Beta.pdf' }]);

    // Gleiche Datei noch einmal: kein doppelter Tab
    await win.evaluate((f) => window.echo.openTab(f), b);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal((await hosts())[0].tabs.length, 2);

    // Tableiste zeigt beide Tabs, Klick wechselt
    const strip = app.windows().find((w) => w.url().endsWith('tabs.html'));
    assert.ok(strip, 'Tableiste fehlt');
    await strip.waitForFunction(() => document.querySelectorAll('.t').length === 2);
    await strip.locator('.t', { hasText: 'Alpha.pdf' }).dispatchEvent('mousedown', { button: 0 });
    h = await until(hosts, (v) => v[0].active === 'Alpha.pdf');
    assert.equal(h[0].active, 'Alpha.pdf');
    await shot(strip, '20-tableiste');

    // Umsortieren per Ziehen in der Tableiste
    await strip.locator('.t', { hasText: 'Beta.pdf' }).dragTo(strip.locator('.t', { hasText: 'Alpha.pdf' }), {
      targetPosition: { x: 5, y: 10 },
    });
    h = await until(hosts, (v) => v[0].tabs[0] === 'Beta.pdf');
    assert.deepEqual(h[0].tabs, ['Beta.pdf', 'Alpha.pdf']);

    // Aus der Leiste gezogen und außerhalb losgelassen: eigenes Fenster
    await app.evaluate(() => {
      const m = global.__echoTabs;
      const host = [...m.hosts][0];
      const t = host.tabs.find((x) => x.label === 'Beta.pdf');
      m.dragStart(host.strip.webContents, t.id);
      m.dragEnd('none', { x: 400, y: 300 });
    });
    h = await until(hosts, (v) => v.length === 2);
    assert.deepEqual(h.map((x) => x.tabs), [['Alpha.pdf'], ['Beta.pdf']]);

    // Das gelöste Dokument ist unverändert da (gleiche Ansicht, nicht neu geladen)
    const beta = app.windows().find((w) => w.url().endsWith('index.html') && w !== win);
    assert.equal(await beta.evaluate(() => window.__echo.state.pdf?.numPages), 2);

    // In die Tableiste des ersten Fensters zurückziehen: Fenster werden wieder eins
    await app.evaluate(() => {
      const m = global.__echoTabs;
      const [first, second] = [...m.hosts];
      m.dragStart(second.strip.webContents, second.tabs[0].id);
      m.drop(first.strip.webContents, 0);
      m.dragEnd('move', { x: 0, y: 0 });
    });
    h = await until(hosts, (v) => v.length === 1 && v[0].tabs.length === 2);
    assert.deepEqual(h, [{ tabs: ['Beta.pdf', 'Alpha.pdf'], active: 'Beta.pdf' }]);

    // Tab schließen über das ×
    const strip2 = app.windows().find((w) => w.url().endsWith('tabs.html') && !w.isClosed());
    await strip2.locator('.t', { hasText: 'Beta.pdf' }).locator('.x').click();
    h = await until(hosts, (v) => v[0]?.tabs.length === 1);
    assert.deepEqual(h, [{ tabs: ['Alpha.pdf'], active: 'Alpha.pdf' }]);
    assert.deepEqual(s.errors, []);
  } finally {
    await app.close().catch(() => {});
  }
});

test('Phase 3: Text im Absatz bearbeiten, Formularfeld anlegen, Vergleichen, Export Word/Bild, KI-Vorschläge', { timeout: 180000 }, async () => {
  const ops = require('../src/main/engine/ops.cjs');
  const forms = require('../src/main/engine/forms.cjs');
  const ex = require('../src/main/engine/export.cjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'echowp-p3-'));
  const pd = await PDFDocument.create();
  const f = await pd.embedFont(StandardFonts.Helvetica);
  const fb = await pd.embedFont(StandardFonts.HelveticaBold);
  const p = pd.addPage([595, 842]);
  p.drawText('Mietvertrag', { x: 60, y: 770, size: 24, font: fb });
  ['Die monatliche Miete beträgt 800 Euro und ist jeweils bis zum', 'dritten Werktag eines Monats auf das Konto des Vermieters zu', 'überweisen.'].forEach((l, i) =>
    p.drawText(l, { x: 60, y: 720 - i * 16, size: 12, font: f }),
  );
  p.drawText('Name des Mieters:', { x: 60, y: 600, size: 12, font: f });
  const file = path.join(tmp, 'Mietvertrag.pdf');
  const original = await pd.save();
  fs.writeFileSync(file, original);

  const s = await launch({ ECHOWP_OPEN: file });
  const { win, app } = s;
  const textNow = () => win.evaluate(async () => (await window.echo.op('extractText', [window.__echo.state.bytes])).result[0]);
  try {
    await win.waitForSelector('.page[data-page-number="1"] canvas', { timeout: 30000 });
    await app.evaluate(({ shell }) => {
      shell.showItemInFolder = () => {};
      shell.openPath = async () => '';
    });

    // 1. Text im Absatz bearbeiten
    await win.click('.tab[data-tab="bearbeiten"]');
    await win.click('#ribbon .rpanel:not([hidden]) [data-cmd="edittext"]');
    await win.waitForSelector('.tblock', { timeout: 15000 });
    assert.equal(await win.locator('.page[data-page-number="1"] .tblock').count(), 3);
    await win.locator('.page[data-page-number="1"] .tblock').nth(1).dispatchEvent('pointerdown');
    await win.waitForSelector('.tedit textarea');
    assert.match(await win.inputValue('.tedit textarea'), /^Die monatliche Miete beträgt 800 Euro .* Vermieters zu überweisen\.$/);
    await win.fill('.tedit textarea', 'Die monatliche Miete beträgt 850 Euro und ist jeweils bis zum dritten Werktag eines Monats auf das Konto des Vermieters zu überweisen. Nebenkosten werden jährlich abgerechnet.');
    await shot(win, '20-text-bearbeiten');
    await win.press('.tedit textarea', 'Control+Enter');
    await win.waitForFunction(() => /Text geändert/.test(document.querySelector('#statusMsg').textContent), null, { timeout: 20000 });
    const t1 = (await textNow()).replace(/\s+/g, ' ');
    assert.match(t1, /850 Euro/);
    assert.match(t1, /Nebenkosten werden jährlich abgerechnet/);
    assert.doesNotMatch(t1, /800 Euro/);
    assert.equal(await win.evaluate(() => window.__echo.state.tool), 'edittext', 'Werkzeug bleibt aktiv');
    await win.waitForSelector('.tblock', { timeout: 15000 });
    await win.keyboard.press('Escape');
    assert.equal(await win.locator('.tblock').count(), 0);

    // 2. Formularfeld anlegen (Bereich aufziehen)
    await win.click('#ribbon .rpanel:not([hidden]) [data-cmd="formfield"]');
    await win.evaluate(() => (document.querySelector('#viewerContainer').scrollTop = 0));
    await win.waitForTimeout(200);
    await win.evaluate(() => {
      const pv = window.__echo.viewer.getPageView(0);
      const [x0, y0] = pv.viewport.convertToViewportPoint(170, 615);
      const [x1, y1] = pv.viewport.convertToViewportPoint(400, 593);
      window.__band = { x0, y0, x1, y1 };
    });
    const box = await win.locator('.page[data-page-number="1"]').boundingBox();
    const band = await win.evaluate(() => window.__band);
    await win.mouse.move(box.x + band.x0, box.y + band.y0);
    await win.mouse.down();
    await win.mouse.move(box.x + band.x1, box.y + band.y1, { steps: 5 });
    await win.mouse.up();
    await win.waitForSelector('dialog #f_type');
    await win.fill('#f_name', 'Mieter');
    await shot(win, '21-feld-anlegen');
    await win.click('dialog [data-act="ok"]');
    await win.waitForFunction(() => /Formularfeld angelegt/.test(document.querySelector('#statusMsg').textContent), null, { timeout: 20000 });
    await win.waitForSelector('.page[data-page-number="1"] .annotationLayer input', { timeout: 15000 });
    await win.keyboard.press('Escape');
    await win.fill('.page[data-page-number="1"] .annotationLayer input', 'Jana Muster');
    const bytes1 = Buffer.from(await win.evaluate(async () => [...(await window.__echo.currentBytes())]));
    const fl = await forms.listFormFields(bytes1);
    assert.equal(fl.length, 1);
    assert.equal(fl[0].name, 'Mieter');
    assert.equal(fl[0].value, 'Jana Muster');
    assert.match(fl[0].label, /Name des Mieters/);

    // Felder verwalten
    await win.click('#ribbon .rpanel:not([hidden]) [data-cmd="fieldlist"]');
    await win.waitForSelector('dialog .ftable');
    assert.match(await win.locator('dialog .ftable').textContent(), /Mieter.*Textfeld/s);
    await shot(win, '22-felder-verwalten');
    await win.click('dialog [data-act="close"]');

    // 3. KI-Vorschläge prüfen (Dialog; die Claude-Anfrage selbst ist im Kerntest geprüft)
    const reviewed = win.evaluate(() =>
      window.__echo.phase3._test.reviewValues(
        [
          { name: 'Mieter', type: 'text', page: 0, label: 'Name des Mieters:', options: [] },
          { name: 'Haustiere', type: 'checkbox', page: 0, label: 'Haustiere erlaubt', options: [] },
        ],
        { values: [{ feld: 'Mieter', wert: 'Jana Muster', hinweis: 'aus deinen Angaben' }, { feld: 'Haustiere', wert: 'nein', hinweis: 'nicht erwähnt' }], fragen: ['Geburtsdatum des Mieters'] },
      ),
    );
    await win.waitForSelector('dialog .ftable');
    await shot(win, '23-ki-formular');
    await win.locator('dialog [data-use="1"]').uncheck();
    await win.click('dialog button[type="submit"]');
    assert.deepEqual(await reviewed, { Mieter: 'Jana Muster' });

    // 4. Export nach Word und als Bilder
    const docxFile = path.join(tmp, 'Mietvertrag.docx');
    const imgDir = path.join(tmp, 'bilder');
    fs.mkdirSync(imgDir);
    await app.evaluate(({ dialog }, { docxFile, imgDir }) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: docxFile });
      dialog.showOpenDialog = async (_w, o) => ({ canceled: false, filePaths: [imgDir] });
    }, { docxFile, imgDir });
    await win.click('#ribbon .rpanel:not([hidden]) [data-cmd="exportword"]');
    await win.waitForFunction(() => /Gespeichert: Mietvertrag\.docx/.test(document.querySelector('#toasts')?.textContent || ''), null, { timeout: 20000 });
    const xml = ex.unzip(fs.readFileSync(docxFile))['word/document.xml'].toString();
    assert.match(xml, /Mietvertrag/);
    assert.match(xml, /Nebenkosten werden jährlich abgerechnet/);
    await win.click('#ribbon .rpanel:not([hidden]) [data-cmd="exportimages"]');
    await win.fill('#f_range', '1');
    await win.selectOption('#f_dpi', '72');
    await win.click('dialog [data-act="ok"]');
    await win.waitForFunction(() => /1 Bild gespeichert/.test(document.querySelector('#toasts')?.textContent || ''), null, { timeout: 20000 });
    const png = fs.readFileSync(path.join(imgDir, 'Mietvertrag_Seite-001.png'));
    assert.equal(png.readUInt32BE(16), 595);

    // 5. Vergleichen mit der Originalfassung → Ergebnis im neuen Tab
    await app.evaluate(({ dialog }, f) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] });
    }, file);
    await win.click('#ribbon .rpanel:not([hidden]) [data-cmd="compare"]');
    await win.waitForSelector('dialog #f_order');
    await win.click('dialog [data-act="ok"]');
    await win.waitForFunction(() => /Änderung(en)? gefunden/.test(document.querySelector('#toasts')?.textContent || ''), null, { timeout: 30000 });
    const tabsNow = () => app.evaluate(() => [...global.__echoTabs.tabs.values()].map((t) => t.title));
    for (let i = 0; i < 100 && !(await tabsNow()).some((t) => /Vergleich/.test(t)); i++) await new Promise((r) => setTimeout(r, 200));
    assert.ok((await tabsNow()).some((t) => /Vergleich Mietvertrag - Mietvertrag/.test(t)), JSON.stringify(await tabsNow()));
    const cmpWin = app.windows().find((w) => w !== win && w.url().endsWith('/index.html'));
    await cmpWin.waitForSelector('.page[data-page-number="2"] canvas', { timeout: 30000 });
    const report = await cmpWin.evaluate(async () => (await window.echo.op('extractText', [window.__echo.state.bytes])).result);
    assert.match(report[0], /„800“ → „850“/);
    assert.match(report[0], /Nebenkosten/);
    assert.doesNotMatch(report[0], /Mieters/, 'unveränderter Text gilt nicht als geändert');
    await cmpWin.evaluate(() => (window.__echo.viewer.currentPageNumber = 2));
    await cmpWin.waitForTimeout(500);
    await shot(cmpWin, '24-vergleich');

    const bad = s.errors.filter((e) => !/Autofill|DevTools|Electron Security Warning/.test(e));
    assert.deepEqual(bad, []);
  } finally {
    await app.close().catch(() => {});
  }
});

test('Drucken: eigener Druckdialog mit Seitenvorschau', { timeout: 120000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'echowp-druck-'));
  const file = path.join(tmp, 'Druck.pdf');
  const pd = await PDFDocument.create();
  const f = await pd.embedFont(StandardFonts.HelveticaBold);
  for (let i = 1; i <= 4; i++) {
    const p = pd.addPage(i === 3 ? [842, 595] : [595, 842]);
    p.drawText(`Seite ${i}`, { x: 60, y: p.getHeight() - 120, size: 60, font: f });
  }
  fs.writeFileSync(file, await pd.save());
  const s = await launch({ ECHOWP_OPEN: file });
  const { win } = s;
  try {
    await win.setViewportSize?.({ width: 1400, height: 900 });
    await win.waitForSelector('.page[data-page-number="1"] canvas', { timeout: 30000 });
    await win.keyboard.press('Control+p');
    await win.waitForSelector('dialog.printdlg');
    await win.waitForFunction(() => document.querySelector('dialog.printdlg')?.dataset.previewPage === '1');
    assert.equal(await win.locator('#p_printer option').count() >= 1, true);
    assert.match(await win.locator('#p_sum').textContent(), /4 Seiten · 4 Blatt/);
    await shot(win, '30-druckvorschau');

    // Seitenbereich mit Querformat-Seite: Vorschau blättern, automatische Drehung
    await win.selectOption('#p_mode', 'range');
    await win.fill('#p_range', '9');
    assert.match(await win.locator('#p_err').textContent(), /nur 4 Seiten/);
    assert.equal(await win.locator('#p_ok').isDisabled(), true);
    await win.fill('#p_range', '2-3');
    await win.fill('#p_copies', '2');
    assert.match(await win.locator('#p_sum').textContent(), /2 Seiten × 2 Kopien · 4 Blatt/);
    await win.click('#p_next');
    await win.waitForFunction(() => document.querySelector('dialog.printdlg').dataset.previewPage === '3');
    assert.match(await win.locator('#p_pos').textContent(), /2 von 2/);
    await win.selectOption('#p_orient', 'landscape');
    assert.equal(await win.locator('#p_paper.land').count(), 1);
    await win.waitForTimeout(300);
    await shot(win, '31-druckvorschau-quer');

    // Drucken auf den Testdrucker (schreibt das Druckbild als PDF)
    await win.selectOption('#p_printer', 'EchoWP-Testdrucker');
    await win.click('#p_ok');
    await win.waitForSelector('dialog.printdlg', { state: 'detached' });
    const ud = await s.app.evaluate(({ app }) => app.getPath('userData'));
    const pdfFile = path.join(ud, 'testdruck.pdf');
    for (let i = 0; i < 100 && !fs.existsSync(pdfFile); i++) await new Promise((r) => setTimeout(r, 100));
    const printed = await PDFDocument.load(fs.readFileSync(pdfFile));
    assert.equal(printed.getPageCount(), 2);
    const sz = printed.getPage(0).getSize();
    assert.ok(sz.width > sz.height, 'Querformat');
    const opts = JSON.parse(fs.readFileSync(path.join(ud, 'testdruck.json'), 'utf8'));
    assert.equal(opts.copies, 2);
    assert.equal(opts.silent, true);
    assert.equal(opts.landscape, true);
    assert.deepEqual(s.errors, []);
  } finally {
    await s.app.close().catch(() => {});
  }
});
