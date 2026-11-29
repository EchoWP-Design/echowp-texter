'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const ops = require('../src/main/engine/ops.cjs');

async function sample(pages = 3) {
  const pd = await PDFDocument.create();
  const f = await pd.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const p = pd.addPage([595, 842]);
    p.drawText(`Seite ${i}`, { x: 50, y: 780, size: 24, font: f });
    if (i === 1) {
      p.drawText('GEHEIM 4711', { x: 50, y: 700, size: 20, font: f });
      p.drawText('Oeffentlich', { x: 50, y: 600, size: 20, font: f });
      p.drawRectangle({ x: 300, y: 400, width: 50, height: 50, color: rgb(1, 0, 0) });
    }
  }
  return pd.save();
}

/** Alle (entpackten) Streams als Text – damit prüfen wir, ob etwas wirklich weg ist. */
function rawText(bytes) {
  const s = Buffer.from(bytes).toString('latin1');
  let all = s;
  const re = /stream\r?\n([\s\S]*?)endstream/g;
  let m;
  while ((m = re.exec(s))) {
    try {
      all += zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
    } catch {
      /* nicht komprimiert */
    }
  }
  // Hex-Strings <...> zusätzlich dekodieren
  return all + all.replace(/<([0-9A-Fa-f\s]{4,})>/g, (_, h) => Buffer.from(h.replace(/\s/g, ''), 'hex').toString('latin1'));
}

test('info liest Seitenzahl und Größe', async () => {
  const i = await ops.info(await sample(2));
  assert.equal(i.pageCount, 2);
  assert.equal(Math.round(i.pages[0].width), 595);
  assert.equal(i.encrypted, false);
});

test('Seitenbereich verstehen', () => {
  assert.deepEqual(ops.parseRange('1,3-4', 5), [0, 2, 3]);
  assert.deepEqual(ops.parseRange('4-', 5), [3, 4]);
  assert.deepEqual(ops.parseRange('9', 5), []);
  assert.throws(() => ops.parseRange('abc', 5));
});

test('Seiten drehen, löschen, einfügen, verschieben', async () => {
  let b = await sample(3);
  b = await ops.rotatePages(b, [0], 90);
  const pd = await PDFDocument.load(b);
  assert.equal(pd.getPage(0).getRotation().angle, 90);
  b = await ops.deletePages(b, [1]);
  const t = await ops.extractText(b);
  assert.equal(t.length, 2);
  assert.match(t[0], /Seite 1/);
  assert.match(t[1], /Seite 3/);
  b = await ops.insertBlankPage(b, 1);
  assert.equal((await ops.info(b)).pageCount, 3);
  assert.equal((await ops.extractText(b))[1], '');
  b = await ops.movePages(b, [2], 0);
  assert.match((await ops.extractText(b))[0], /Seite 3/);
  await assert.rejects(ops.deletePages(b, [0, 1, 2]));
});

test('Zusammenführen, Extrahieren, Teilen', async () => {
  const a = await sample(2);
  const c = await sample(3);
  const m = await ops.merge([a, c]);
  assert.equal((await ops.info(m)).pageCount, 5);
  const e = await ops.extractPages(m, [0, 4]);
  const t = await ops.extractText(e);
  assert.equal(t.length, 2);
  assert.match(t[1], /Seite 3/);
  const parts = await ops.split(m, 2);
  assert.deepEqual(parts.map((p) => [p.from, p.to]), [[1, 2], [3, 4], [5, 5]]);
});

test('Schwärzen entfernt Text wirklich aus der Datei', async () => {
  const b = await sample(1);
  assert.match(rawText(b), /GEHEIM/);
  const out = await ops.redact(b, [{ page: 0, rects: [{ x: 45, y: 690, width: 300, height: 30 }, { x: 290, y: 390, width: 70, height: 70 }] }]);
  const text = (await ops.extractText(out))[0];
  assert.doesNotMatch(text, /GEHEIM|4711/);
  assert.match(text, /Oeffentlich/);
  const raw = rawText(out);
  assert.doesNotMatch(raw, /GEHEIM|4711/);
  // Hex-kodierter Text darf auch nicht übrig sein
  assert.doesNotMatch(raw, /47454845494D/i);
});

test('Text einfügen mit Umlauten', async () => {
  const out = await ops.addText(await sample(1), [{ page: 0, x: 50, y: 500, text: 'Grüße aus Mühlacker\nZeile 2', size: 14, color: '#0A0A0A' }]);
  const text = (await ops.extractText(out))[0];
  assert.match(text, /Grüße aus Mühlacker/);
  assert.match(text, /Zeile 2/);
});

test('Text ersetzen entfernt alten Text', async () => {
  const out = await ops.replaceText(await sample(1), { page: 0, rect: { x: 45, y: 690, width: 300, height: 30 }, text: 'Neuer Text' });
  const text = (await ops.extractText(out))[0];
  assert.doesNotMatch(text, /GEHEIM/);
  assert.match(text, /Neuer Text/);
});

test('Bild einfügen und Bilder zu PDF', async () => {
  const png = fs.readFileSync(path.join(__dirname, 'fixtures', 'gelb.png'));
  const jpg = fs.readFileSync(path.join(__dirname, 'fixtures', 'schwarz.jpg'));
  assert.deepEqual(ops.imageSize(png), { width: 40, height: 30 });
  assert.deepEqual(ops.imageSize(jpg), { width: 40, height: 20 });
  const out = await ops.addImage(await sample(1), { page: 0, x: 10, y: 10, width: 100, height: 100, data: png });
  assert.match(rawText(out), /\/Subtype\s*\/Image/);
  const pdf = await ops.imagesToPdf([{ data: png }, { data: jpg }]);
  const i = await ops.info(pdf);
  assert.equal(i.pageCount, 2);
  // Querformat-Bild → Querformat-Seite (A4 quer)
  assert.ok(i.pages[1].width > i.pages[1].height);
  assert.match(rawText(pdf), /DCTDecode/);
  await assert.rejects(ops.addImage(await sample(1), { page: 0, x: 0, y: 0, width: 1, height: 1, data: Buffer.from('kein bild') }));
});

test('Passwortschutz setzen und wieder entfernen', async () => {
  const enc = await ops.encrypt(await sample(1), { userPassword: 'geheim', ownerPassword: 'chef' });
  await assert.rejects(ops.info(enc), (e) => e.code === 'PASSWORD');
  const i = await ops.info(enc, 'geheim');
  assert.equal(i.encrypted, true);
  // Bearbeiten einer geschützten Datei behält den Schutz
  const rot = await ops.withPassword('geheim', () => ops.rotatePages(enc, [0], 90));
  await assert.rejects(ops.info(rot), (e) => e.code === 'PASSWORD');
  assert.equal((await ops.info(rot, 'geheim')).pageCount, 1);
  const dec = await ops.decrypt(enc, 'chef');
  assert.equal((await ops.info(dec)).encrypted, false);
  assert.match((await ops.extractText(dec))[0], /GEHEIM/);
});

test('Metadaten schreiben', async () => {
  const out = await ops.setMetadata(await sample(1), { title: 'Mein Titel', author: 'Jan' });
  const i = await ops.info(out);
  assert.equal(i.title, 'Mein Titel');
  assert.equal(i.author, 'Jan');
});

test('Kaputte Datei gibt verständlichen Fehler', async () => {
  await assert.rejects(ops.info(Buffer.from('%PDF-1.7 kaputt')), /keine gültige PDF|beschädigt|Unbekannt/);
});

test('Neues leeres Dokument', async () => {
  const i = await ops.info(await ops.newDocument(2));
  assert.equal(i.pageCount, 2);
  assert.equal(Math.round(i.pages[0].height), 842);
});
