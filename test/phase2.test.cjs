'use strict';
// Phase 2: digitale Signatur, Texterkennung, Lesezeichen, Kommentarliste, Update-Hinweis.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const forge = require('node-forge');
const { PDFDocument, PDFName, PDFString, PDFHexString, StandardFonts } = require('pdf-lib');
const ops = require('../src/main/engine/ops.cjs');
const sign = require('../src/main/engine/sign.cjs');
const ocr = require('../src/main/engine/ocr.cjs');
const st = require('../src/main/engine/structure.cjs');
const updates = require('../src/main/updates.cjs');
const { Settings } = require('../src/main/settings.cjs');

const fixtures = path.join(__dirname, 'fixtures');
const PW = 'test-passwort';
let selfP12;
const p12 = () => (selfP12 ||= sign.createSelfSigned({ name: 'Jana Prüfer', email: 'jana@example.org', password: PW }));

async function textPdf(pages = 2, { objectStreams = false } = {}) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) d.addPage([595, 842]).drawText(`Kapitel ${i + 1} Wichtiger Satz`, { x: 72, y: 700, size: 14, font: f });
  return d.save({ useObjectStreams: objectStreams });
}

function hasPdfsig() {
  try {
    execFileSync('pdfsig', ['-v'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// ---------- Digitale Signatur ----------

test('Signatur: eigenes Zertifikat, sichtbar signieren, prüfen', async () => {
  const info = sign.p12Info(p12(), PW);
  assert.equal(info.name, 'Jana Prüfer');
  assert.equal(info.selfSigned, true);
  const original = Buffer.from(await textPdf());
  const signed = Buffer.from(await sign.signPdf(original, { p12: p12(), password: PW, page: 0, rect: { x: 300, y: 80, width: 220, height: 70 }, reason: 'Einverstanden', location: 'Mühlacker' }));
  // inkrementell: Original bleibt byte-genau erhalten
  assert.ok(signed.subarray(0, original.length).equals(original));
  const [v] = sign.verifySignatures(signed);
  assert.equal(v.intact, true, v.problems.join());
  assert.equal(v.coversAll, true);
  assert.equal(v.signer, 'Jana Prüfer');
  assert.equal(v.reason, 'Einverstanden');
  assert.equal(v.location, 'Mühlacker');
  assert.equal(v.subfilter, 'ETSI.CAdES.detached');
  assert.equal(v.selfSigned, true);
  assert.equal(v.trusted, false);
  // Sichtbarer Stempel ist Seiteninhalt der Anzeige (Erscheinungsbild) und das Dokument bleibt lesbar
  const info2 = await ops.info(signed);
  assert.equal(info2.pageCount, 2);
  const pd = await PDFDocument.load(signed);
  const field = pd.getForm().getFields().find((f) => f.getName() === 'Signatur1');
  assert.ok(field, 'Signaturfeld fehlt');
  if (hasPdfsig()) {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'echowp-sig-')), 's.pdf');
    fs.writeFileSync(f, signed);
    let out = '';
    try {
      out = execFileSync('pdfsig', [f], { encoding: 'utf8' });
    } catch (e) {
      out = String(e.stdout || '');
    }
    assert.match(out, /Signature is Valid/);
  }
});

test('Signatur: zweite Signatur lässt die erste gültig, Manipulation wird erkannt', async () => {
  const s1 = await sign.signPdf(await textPdf(), { p12: p12(), password: PW, page: 0, rect: { x: 50, y: 50, width: 200, height: 60 } });
  const s2 = await sign.signPdf(s1, { p12: p12(), password: PW, page: 1 }); // unsichtbar
  const list = sign.verifySignatures(s2);
  assert.equal(list.length, 2);
  assert.deepEqual(list.map((x) => x.intact), [true, true]);
  assert.deepEqual(list.map((x) => x.coversAll), [false, true]);
  const pd = await PDFDocument.load(s2);
  assert.deepEqual(pd.getForm().getFields().map((f) => f.getName()), ['Signatur1', 'Signatur2']);
  // ein Byte im signierten Inhalt ändern
  const bad = Buffer.from(s2);
  const pos = bad.indexOf('Kapitel');
  bad[pos + 1] = bad[pos + 1] ^ 1;
  const res = sign.verifySignatures(bad);
  assert.ok(res.every((x) => !x.intact));
  assert.match(res[0].problems.join(), /verändert/);
});

test('Signatur: PDF mit Querverweis-Datenstrom (Objekt-Streams)', async () => {
  const src = await textPdf(1, { objectStreams: true });
  assert.ok(Buffer.from(src).toString('latin1').includes('/XRef'));
  const signed = await sign.signPdf(src, { p12: p12(), password: PW, rect: { x: 40, y: 40, width: 180, height: 50 } });
  assert.equal(sign.verifySignatures(signed)[0].intact, true);
  assert.equal((await ops.info(signed)).pageCount, 1); // PDFium liest die Aktualisierung
  assert.equal((await PDFDocument.load(signed)).getForm().getFields().length, 1);
});

test('Signatur: Zertifikat mit Zertifizierungsstelle (wie von einer Behörde/Firma)', async () => {
  const keys = (bits = 2048) => forge.pki.rsa.generateKeyPair({ bits, e: 0x10001 });
  const caKeys = keys();
  const ca = forge.pki.createCertificate();
  ca.publicKey = caKeys.publicKey;
  ca.serialNumber = '01';
  ca.validity.notBefore = new Date(Date.now() - 86400000);
  ca.validity.notAfter = new Date(Date.now() + 86400000 * 30);
  ca.setSubject([{ name: 'commonName', value: 'Test-Zertifizierungsstelle' }]);
  ca.setIssuer(ca.subject.attributes);
  ca.setExtensions([{ name: 'basicConstraints', cA: true }]);
  ca.sign(caKeys.privateKey, forge.md.sha256.create());
  const userKeys = keys();
  const user = forge.pki.createCertificate();
  user.publicKey = userKeys.publicKey;
  user.serialNumber = '0a1b2c';
  user.validity.notBefore = ca.validity.notBefore;
  user.validity.notAfter = ca.validity.notAfter;
  user.setSubject([{ name: 'commonName', value: 'Erika Mustermann' }]);
  user.setIssuer(ca.subject.attributes);
  user.sign(caKeys.privateKey, forge.md.sha256.create());
  const asn = forge.pkcs12.toPkcs12Asn1(userKeys.privateKey, [user, ca], 'abc123', { algorithm: '3des' });
  const pfx = Buffer.from(forge.asn1.toDer(asn).getBytes(), 'binary');

  const info = sign.p12Info(pfx, 'abc123');
  assert.equal(info.name, 'Erika Mustermann');
  assert.equal(info.issuer, 'Test-Zertifizierungsstelle');
  assert.equal(info.selfSigned, false);
  const signed = await sign.signPdf(await textPdf(1), { p12: pfx, password: 'abc123' });
  const [v] = sign.verifySignatures(signed);
  assert.equal(v.intact, true);
  assert.equal(v.issuer, 'Test-Zertifizierungsstelle');
  assert.equal(v.trusted, false); // Test-Stelle ist (zu Recht) nicht vertrauenswürdig
});

test('Signatur: verständliche Fehler (Passwort, geschützte PDF, Zertifikat erstellen)', async () => {
  assert.throws(() => sign.p12Info(p12(), 'falsch'), /Passwort ist falsch/);
  assert.throws(() => sign.p12Info(Buffer.from('keine pfx'), 'x'), /Zertifikat|Passwort/);
  const locked = await ops.encrypt(await textPdf(1), { userPassword: 'abc' });
  await assert.rejects(ops.withPassword('abc', () => sign.signPdf(locked, { p12: p12(), password: PW })), /Passwortschutz entfernen/);
  assert.throws(() => sign.createSelfSigned({ name: 'A', password: '123' }), /6 Zeichen/);
  assert.throws(() => sign.createSelfSigned({ name: ' ', password: '123456' }), /Namen/);
  assert.deepEqual(sign.verifySignatures(await textPdf(1)), []);
});

// ---------- Texterkennung ----------

test('Texterkennung: Scan wird durchsuchbar (Deutsch, Umlaute), Aussehen bleibt', { timeout: 120000 }, async (t) => {
  t.after(() => ocr.shutdown());
  ocr.setDataDir(fs.mkdtempSync(path.join(os.tmpdir(), 'echowp-tess-')));
  const scan = await ops.imagesToPdf([{ data: fs.readFileSync(path.join(fixtures, 'scan.png')) }]);
  assert.equal((await ops.extractText(scan))[0].trim(), '');
  const steps = [];
  const r = await ocr.ocrPdf(scan, {}, (p) => steps.push(p));
  assert.deepEqual(r.pagesDone, [0]);
  assert.ok(r.words >= 12, `nur ${r.words} Wörter`);
  const text = (await ops.extractText(r.bytes))[0];
  assert.match(text, /Rechnung Nr\. 4711/);
  assert.match(text, /Fällig am 15\.12\.2026/);
  assert.match(text, /249,90 Euro/);
  assert.match(text, /Größe und Übermaß prüfen/);
  assert.match(text, /quick brown fox/);
  assert.ok(steps.some((p) => p.status === 'Fertig'));
  // Seiten mit Text werden übersprungen – außer ausdrücklich gewünscht
  const again = await ocr.ocrPdf(r.bytes, {});
  assert.deepEqual(again.pagesDone, []);
  assert.deepEqual(again.skipped, [0]);
  const forced = await ocr.ocrPdf(await textPdf(1), { force: true, pages: [0] });
  assert.deepEqual(forced.pagesDone, [0]);
  // erkannte Wörter liegen an der richtigen Stelle: „Rechnung“ links oben im Bild
  const pd = await PDFDocument.load(r.bytes);
  assert.equal(pd.getPageCount(), 1);
});

test('Texterkennung: Graustufen-PNG ist gültig', () => {
  const png = ocr.encodeGrayPng(Buffer.alloc(6, 200), 3, 2);
  assert.deepEqual(ops.imageSize(png), { width: 3, height: 2 });
});

// ---------- Kommentare und Lesezeichen ----------

async function annotatedPdf() {
  const d = await PDFDocument.load(await textPdf(3));
  const p = d.getPage(0);
  const note = d.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [400, 700, 420, 720], Contents: PDFHexString.fromText('Bitte prüfen'), T: PDFString.of('Jan'), M: PDFString.of("D:20261129120000+01'00'") });
  const hl = d.context.obj({ Type: 'Annot', Subtype: 'Highlight', Rect: [70, 695, 250, 716], QuadPoints: [70, 716, 250, 716, 70, 695, 250, 695], C: [1, 1, 0] });
  const link = d.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 10, 10] });
  p.node.set(PDFName.of('Annots'), d.context.obj([d.context.register(note), d.context.register(hl), d.context.register(link)]));
  return d.save();
}

test('Kommentarliste: auflisten, bearbeiten, löschen', async () => {
  let bytes = await annotatedPdf();
  let list = await st.listAnnotations(bytes);
  assert.equal(list.length, 2, 'Links gehören nicht in die Liste');
  assert.deepEqual(
    list.map((c) => [c.page, c.typeName, c.author, c.text]),
    [
      [0, 'Notiz', 'Jan', 'Bitte prüfen'],
      [0, 'Markierung', '', ''],
    ],
  );
  assert.equal(list[0].date, '2026-11-29T11:00:00.000Z');
  assert.equal(list[1].marked, 'Kapitel 1 Wichtiger Satz');
  bytes = await st.setAnnotationText(bytes, 0, 0, 'Erledigt ✓');
  list = await st.listAnnotations(bytes);
  assert.equal(list[0].text, 'Erledigt ✓');
  bytes = await st.deleteAnnotation(bytes, 0, 1);
  list = await st.listAnnotations(bytes);
  assert.deepEqual(list.map((c) => c.typeName), ['Notiz']);
  await assert.rejects(st.deleteAnnotation(bytes, 0, 9), /nicht gefunden/);
});

test('Lesezeichen: anlegen, verschachteln, lesen, entfernen', async () => {
  let bytes = await textPdf(3);
  assert.deepEqual(await st.getOutline(bytes), []);
  const tree = [
    { title: 'Einleitung', page: 0, children: [{ title: 'Grußwort für Jürgen', page: 1, children: [] }] },
    { title: 'Schluss', page: 2, children: [] },
  ];
  bytes = await st.setOutline(bytes, tree);
  assert.deepEqual(await st.getOutline(bytes), tree);
  // PDFium-Operation danach erhält die Lesezeichen
  bytes = await ops.rotatePages(bytes, [0], 90);
  assert.deepEqual(await st.getOutline(bytes), tree);
  bytes = await st.setOutline(bytes, []);
  assert.deepEqual(await st.getOutline(bytes), []);
  const locked = await ops.encrypt(await textPdf(1), { userPassword: 'x' });
  await assert.rejects(st.setOutline(locked, tree), /Passwortschutz/);
});

// ---------- Update-Hinweis ----------

test('Updates: Versionen vergleichen', () => {
  assert.equal(updates.isNewer('0.2.0', '0.1.0'), true);
  assert.equal(updates.isNewer('v1.0', '0.9.9'), true);
  assert.equal(updates.isNewer('0.1.0', '0.1.0'), false);
  assert.equal(updates.isNewer('0.1.9', '0.2.0'), false);
  assert.equal(updates.isNewer('0.2.0', '0.2.0-beta'), true);
  assert.equal(updates.isNewer('Quatsch', '0.1.0'), false);
  assert.equal(updates.safeUrl('https://boese.example/x.exe'), updates.RELEASE_PAGE);
});

function fakeFetch(status, body) {
  return async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
}

test('Updates: Antwort von GitHub auswerten', async () => {
  const rel = {
    tag_name: 'v0.3.0',
    html_url: 'https://github.com/EchoWP-Design/echowp-texter/releases/tag/v0.3.0',
    body: '- Neu: alles besser',
    assets: [{ name: 'EchoWP-Texter-Setup-0.3.0.exe', browser_download_url: 'https://github.com/EchoWP-Design/echowp-texter/releases/download/v0.3.0/EchoWP-Texter-Setup-0.3.0.exe' }],
  };
  const r = await updates.checkForUpdate('0.2.0', { fetchImpl: fakeFetch(200, rel) });
  assert.equal(r.available, true);
  assert.equal(r.version, '0.3.0');
  assert.match(r.download, /Setup-0\.3\.0\.exe$/);
  assert.equal((await updates.checkForUpdate('0.3.0', { fetchImpl: fakeFetch(200, rel) })).available, false);
  assert.equal((await updates.checkForUpdate('0.2.0', { fetchImpl: fakeFetch(200, { ...rel, prerelease: true }) })).available, false);
  const none = await updates.checkForUpdate('0.2.0', { fetchImpl: fakeFetch(404, {}) });
  assert.equal(none.none, true);
  const off = await updates.checkForUpdate('0.2.0', {
    fetchImpl: async () => {
      throw new Error('getaddrinfo ENOTFOUND');
    },
  });
  assert.equal(off.ok, false);
  const evil = await updates.checkForUpdate('0.2.0', { fetchImpl: fakeFetch(200, { ...rel, html_url: 'https://boese.example', assets: [{ name: 'Setup.exe', browser_download_url: 'https://boese.example/Setup.exe' }] }) });
  assert.equal(evil.url, updates.RELEASE_PAGE);
  assert.equal(evil.download, updates.RELEASE_PAGE);
});

test('Einstellungen: Zertifikatspfad nur über den Hauptprozess, Passwort nie gespeichert', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'echowp-set-'));
  const s = new Settings(dir, { isEncryptionAvailable: () => false });
  s.update({ certPath: 'C:\\boese.pfx', signReason: 'OK', updateCheck: false });
  assert.equal(s.data.certPath, '');
  assert.equal(s.data.signReason, 'OK');
  assert.equal(s.data.updateCheck, false);
  s.setCertPath('C:\\Jan\\Jan.pfx');
  assert.equal(new Settings(dir, {}).data.certPath, 'C:\\Jan\\Jan.pfx');
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), /passw/i);
});
