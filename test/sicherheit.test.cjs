'use strict';
// Sicherheit: Signaturprüfung (Vertrauenskette, Gültigkeit) und der überwachte Hilfsprozess der PDF-Engine.
const test = require('node:test');
const assert = require('node:assert/strict');
const forge = require('node-forge');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const sign = require('../src/main/engine/sign.cjs');
const { EngineHost } = require('../src/main/engine/host.cjs');

const PW = 'abc123';
const DAY = 864e5;

async function textPdf() {
  const pd = await PDFDocument.create();
  const f = await pd.embedFont(StandardFonts.Helvetica);
  pd.addPage([595, 842]).drawText('Vertrag', { x: 50, y: 780, size: 20, font: f });
  return Buffer.from(await pd.save({ useObjectStreams: false }));
}

/** Zertifikat ausstellen. issuer = { cert, key } oder null (selbst signiert). */
function makeCert(cn, issuer, { ca = false, from = new Date(Date.now() - DAY), to = new Date(Date.now() + 365 * DAY) } = {}) {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = String(1000 + Math.floor(Math.random() * 1e9));
  cert.validity.notBefore = from;
  cert.validity.notAfter = to;
  const subject = [{ name: 'commonName', value: cn }];
  cert.setSubject(subject);
  cert.setIssuer(issuer ? issuer.cert.subject.attributes : subject);
  cert.setExtensions([
    { name: 'basicConstraints', cA: ca, critical: true },
    ca ? { name: 'keyUsage', keyCertSign: true, cRLSign: true } : { name: 'keyUsage', digitalSignature: true },
  ]);
  cert.sign(issuer ? issuer.key : keys.privateKey, forge.md.sha256.create());
  return { cert, key: keys.privateKey };
}

const pfx = (leaf, chain) =>
  Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(leaf.key, [leaf.cert, ...chain.map((c) => c.cert)], PW, { algorithm: '3des' })).getBytes(), 'binary');

test('Signaturprüfung: Kette nur über echte Zertifizierungsstellen, Gültigkeit, angehängter Inhalt', async (t) => {
  const root = makeCert('Test-Stammstelle', null, { ca: true });
  sign.setTrustRoots([forge.pki.certificateToPem(root.cert)]);
  t.after(() => sign.setTrustRoots(null));
  const pdf = await textPdf();

  // 1) Ordentliche Kette: Stammstelle → Zwischenstelle (CA) → Person
  const inter = makeCert('Test-Zwischenstelle', root, { ca: true });
  const person = makeCert('Erika Mustermann', inter);
  const good = Buffer.from(await sign.signPdf(pdf, { p12: pfx(person, [inter, root]), password: PW }));
  let [v] = sign.verifySignatures(good);
  assert.equal(v.intact, true, v.problems.join());
  assert.equal(v.trusted, true);
  assert.equal(v.certState, 'ok');
  assert.equal(v.coversAll, true);

  // 2) Fälschung: ein gewöhnliches Zertifikat ohne CA-Recht (wie ein Webseiten-Zertifikat) stellt ein Zertifikat auf fremden Namen aus
  const web = makeCert('irgendeine-domain.example', root, { ca: false });
  const fake = makeCert('Bundesnotarkammer', web);
  [v] = sign.verifySignatures(await sign.signPdf(pdf, { p12: pfx(fake, [web, root]), password: PW }));
  assert.equal(v.intact, true);
  assert.equal(v.trusted, false, 'Kette über ein Zertifikat ohne CA-Recht darf nicht vertrauenswürdig sein');

  // 3) Selbst signiert bleibt „nicht geprüft“, auch wenn es sich „Stammstelle“ nennt
  const self = makeCert('Test-Stammstelle', null, { ca: true });
  [v] = sign.verifySignatures(await sign.signPdf(pdf, { p12: pfx(self, []), password: PW }));
  assert.equal(v.trusted, false);

  // 4) Zwischenstelle abgelaufen → Kette nicht vertrauenswürdig
  const oldInter = makeCert('Alte Zwischenstelle', root, { ca: true, from: new Date('2015-01-01'), to: new Date('2016-01-01') });
  const p2 = makeCert('Max Beispiel', oldInter);
  [v] = sign.verifySignatures(await sign.signPdf(pdf, { p12: pfx(p2, [oldInter, root]), password: PW }));
  assert.equal(v.trusted, false);

  // 5) Nach dem Signieren etwas angehängt: Signatur bleibt rechnerisch intakt, deckt aber nicht mehr alles ab
  const appended = Buffer.concat([good, Buffer.from('\n% nachträglich angehängt\n')]);
  [v] = sign.verifySignatures(appended);
  assert.equal(v.intact, true);
  assert.equal(v.coversAll, false);

  // 6) Inhalt im signierten Bereich verändert → ungültig
  const broken = Buffer.from(good);
  broken[60] ^= 1;
  [v] = sign.verifySignatures(broken);
  assert.equal(v.intact, false);
});

// --- Hilfsprozess ---

function rawPdf(objs) {
  let s = '%PDF-1.7\n';
  const off = [];
  objs.forEach((x, i) => {
    off.push(s.length);
    s += `${i + 1} 0 obj\n${x}\nendobj\n`;
  });
  const xr = s.length;
  s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${off.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xr}\n%%EOF\n`;
  return Buffer.from(s, 'latin1');
}
const stream = (dict, body) => `<< ${dict} /Length ${body.length} >>\nstream\n${body}\nendstream`;
const PAGES = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'];

test('Hilfsprozess: normale Aufrufe, Passwort, Rückmeldungen', async (t) => {
  const host = new EngineHost();
  t.after(() => host.shutdown());
  const pdf = await textPdf();
  const info = await host.call('op', 'info', [pdf]);
  assert.equal(info.pageCount, 1);
  const rotated = await host.call('op', 'rotatePages', [pdf, [0], 90]);
  assert.ok(rotated instanceof Uint8Array && rotated.length > 100);
  // Fehler aus der Engine kommen mit Meldung und Code an
  await assert.rejects(host.call('op', 'info', [Buffer.from('kein PDF')]), (e) => e.code === 'OPEN' && /keine gültige PDF/.test(e.message));
  await assert.rejects(host.call('op', 'gibtEsNicht', []), /Unbekannte Funktion/);
  await assert.rejects(host.call('__proto__', 'toString', []), /Unbekannte Funktion/);
  // Passwort wird durchgereicht
  const enc = await host.call('op', 'encrypt', [pdf, { userPassword: 'geheim', ownerPassword: 'geheim2' }]);
  await assert.rejects(host.call('op', 'info', [enc]), (e) => e.code === 'PASSWORD');
  assert.equal((await host.call('op', 'info', [enc], { password: 'geheim' })).pageCount, 1);
  // Seiten kommen als Ereignisse (Bildexport)
  const pages = [];
  const n = await host.call('export', 'renderPages', [pdf, { dpi: 36, png: true }], { onEvent: (p) => pages.push(p) });
  assert.equal(n, 1);
  assert.equal(pages.length, 1);
  assert.ok(pages[0].png.length > 50 && pages[0].bgra.length === pages[0].width * pages[0].height * 4);
  // Signieren über die Prozessgrenze (Zertifikat als Bytes)
  const p12 = await host.call('sign', 'createSelfSigned', [{ name: 'Host Test', password: PW }]);
  const signed = await host.call('sign', 'signPdf', [pdf, { p12, password: PW }]);
  const [v] = await host.call('op', 'verifySignatures', [signed]);
  assert.equal(v.intact, true);
  assert.equal(host.restarts, 0);
});

test('Hilfsprozess: bösartige Datei bricht PDFium ab – danach läuft die Engine wieder', { timeout: 120000 }, async (t) => {
  const host = new EngineHost();
  t.after(() => host.shutdown());
  // Formular-Objekt, das sich selbst dreifach aufruft (unter 1 KB, sprengt den Speicher von PDFium)
  const evil = rawPdf([
    ...PAGES,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 5 0 R /Resources << /XObject << /F 4 0 R >> >> >>',
    stream('/Type /XObject /Subtype /Form /BBox [0 0 595 842] /Resources << /XObject << /F 4 0 R >> >>', '/F Do /F Do /F Do'),
    stream('', '/F Do'),
  ]);
  await assert.rejects(host.call('op', 'extractText', [evil]), (e) => e.code === 'ENGINE' && /überfordert/.test(e.message));
  assert.equal(host.restarts, 1);
  // Frischer Worker: normale Dateien funktionieren sofort wieder
  assert.equal((await host.call('op', 'info', [await textPdf()])).pageCount, 1);
});

test('Hilfsprozess: Zeitgrenze bricht hängende Operation ab, ohne den Aufrufer zu blockieren', { timeout: 120000 }, async (t) => {
  const host = new EngineHost({ idleMs: 1500 });
  t.after(() => host.shutdown());
  await host.call('op', 'info', [await textPdf()]); // Worker ist gestartet
  // Seite mit 200.000 Textstücken: „Text bearbeiten“ braucht dafür Minuten
  const body = Array.from({ length: 200000 }, (_, i) => `BT /F1 8 Tf ${i % 500} ${(i * 7) % 800} Td (w${i}) Tj ET`).join('\n');
  const heavy = rawPdf([
    ...PAGES,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>',
    stream('', body),
  ]);
  let ticks = 0;
  const timer = setInterval(() => ticks++, 50);
  const t0 = Date.now();
  await assert.rejects(host.call('op', 'listTextBlocks', [heavy, 0]), (e) => e.code === 'TIMEOUT');
  clearInterval(timer);
  assert.ok(Date.now() - t0 < 15000, 'Abbruch kommt zeitnah');
  assert.ok(ticks > 10, 'der aufrufende Prozess lief währenddessen weiter');
  assert.equal((await host.call('op', 'info', [await textPdf()])).pageCount, 1);
});
