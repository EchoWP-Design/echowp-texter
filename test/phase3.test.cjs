'use strict';
// Phase 3: Text im Absatz bearbeiten, Formularfelder, Vergleichen, Export Word/Bild, KI-Formularhilfe.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const ops = require('../src/main/engine/ops.cjs');
const te = require('../src/main/engine/textedit.cjs');
const forms = require('../src/main/engine/forms.cjs');
const cmp = require('../src/main/engine/compare.cjs');
const ex = require('../src/main/engine/export.cjs');
const { Ai, FORM_SCHEMA, formFillPrompt, parseFormFill } = require('../src/main/ai.cjs');
const { Settings } = require('../src/main/settings.cjs');

const fixtures = path.join(__dirname, 'fixtures');

async function letterPdf() {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  const fb = await d.embedFont(StandardFonts.HelveticaBold);
  const p = d.addPage([595, 842]);
  p.drawText('Kündigung des Vertrags', { x: 72, y: 760, size: 20, font: fb });
  ['Sehr geehrte Damen und Herren, hiermit kündige ich meinen Vertrag', 'zum nächstmöglichen Zeitpunkt. Bitte bestätigen Sie mir den Eingang', 'dieses Schreibens.'].forEach((l, i) =>
    p.drawText(l, { x: 72, y: 700 - i * 16, size: 12, font: f, color: rgb(0.2, 0.2, 0.6) }),
  );
  p.drawText('Max Mustermann', { x: 72, y: 600, size: 12, font: f });
  p.drawText('Musterweg 1', { x: 72, y: 585, size: 12, font: f });
  return d.save();
}

async function pagesPdf(texts) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (const t of texts) {
    const p = d.addPage([595, 842]);
    t.split('\n').forEach((l, i) => p.drawText(l, { x: 60, y: 780 - i * 18, size: 12, font: f }));
  }
  return d.save();
}

const pageText = async (bytes, i = 0) => (await ops.extractText(bytes))[i].replace(/\s+/g, ' ');

// ---------- Text im Absatz bearbeiten ----------

test('Absätze werden erkannt: Überschrift, Fließtext (umbrochen), Adresse (feste Zeilen)', async () => {
  const blocks = await te.listTextBlocks(await letterPdf(), 0);
  assert.equal(blocks.length, 3);
  const [h, body, addr] = blocks;
  assert.equal(h.text, 'Kündigung des Vertrags');
  assert.equal(h.bold, true);
  assert.equal(h.size, 20);
  assert.match(body.text, /^Sehr geehrte .* Vertrag zum nächstmöglichen .* Eingang dieses Schreibens\.$/);
  assert.equal(body.lineCount, 3);
  assert.equal(body.color, '#333399');
  assert.equal(body.lineHeight, 16);
  assert.equal(addr.text, 'Max Mustermann\nMusterweg 1');
});

test('Absatz bearbeiten: alter Text weg, neuer Text umbrochen, Farbe bleibt, Rest unverändert', async () => {
  const bytes = await letterPdf();
  const body = (await te.listTextBlocks(bytes, 0))[1];
  const neu = 'Sehr geehrte Damen und Herren, hiermit widerrufe ich meinen Vertrag mit sofortiger Wirkung und bitte um eine schriftliche Bestätigung. Grüße – 5 €';
  const out = await te.editTextBlock(bytes, { page: 0, objects: body.objects, check: body.check, text: neu });
  const t = await pageText(out);
  assert.doesNotMatch(t, /kündige ich/);
  assert.match(t, /widerrufe ich meinen/);
  assert.match(t, /Grüße – 5 €/);
  assert.match(t, /Kündigung des Vertrags/);
  assert.match(t, /Max Mustermann/);
  const after = await te.listTextBlocks(out, 0);
  const edited = after.find((b) => /widerrufe/.test(b.text));
  assert.ok(edited.lineCount >= 2, 'langer Text wird umbrochen');
  assert.ok(edited.rect.width <= body.rect.width + 2, 'bleibt in der Absatzbreite');
  assert.equal(edited.color, '#333399');
  assert.equal(edited.size, 12);
  assert.ok(Math.abs(edited.rect.x - body.rect.x) < 2);
  // Vergleich mit dem Original: nur der geänderte Absatz zählt, obwohl der neue Text am Ende des Inhaltsstroms steht
  const diff = await cmp.compareDocs(bytes, out);
  const touched = diff.changes.map((c) => `${c.old} ${c.new}`).join(' ');
  assert.doesNotMatch(touched, /Mustermann|Kündigung des/);
  assert.match(touched, /kündige/);
});

test('Absatz bearbeiten: fett, größer, Unicode-Zeichen, Löschen und veralteter Stand', async () => {
  const bytes = await letterPdf();
  const h = (await te.listTextBlocks(bytes, 0))[0];
  const out = await te.editTextBlock(bytes, { page: 0, objects: h.objects, check: h.check, text: 'Widerruf – Łódź', size: 24, bold: true, color: '#E11D48' });
  const b2 = (await te.listTextBlocks(out, 0))[0];
  assert.equal(b2.text, 'Widerruf – Łódź');
  assert.equal(b2.size, 24);
  assert.equal(b2.color, '#E11D48');
  // Löschen (leerer Text)
  const addr = (await te.listTextBlocks(out, 0)).find((b) => /Mustermann/.test(b.text));
  const out2 = await te.editTextBlock(out, { page: 0, objects: addr.objects, check: addr.check, text: '' });
  assert.doesNotMatch(await pageText(out2), /Mustermann/);
  // Stand passt nicht mehr → verständlicher Fehler
  await assert.rejects(te.editTextBlock(out2, { page: 0, objects: addr.objects, check: addr.check, text: 'x' }), /verändert/);
});

// ---------- Formularfelder ----------

test('Formularfelder anlegen, auflisten (mit Beschriftung), ausfüllen und löschen', async () => {
  let b = await ops.addText(await letterPdf(), [
    { page: 0, x: 72, y: 500, text: 'Vorname:', size: 11 },
    { page: 0, x: 160, y: 469, text: 'Newsletter abonnieren', size: 11 },
  ]);
  b = await forms.addFormField(b, { page: 0, rect: { x: 140, y: 495, width: 200, height: 20 }, type: 'text', name: 'Vorname', required: true });
  b = await forms.addFormField(b, { page: 0, rect: { x: 140, y: 465, width: 14, height: 14 }, type: 'checkbox', name: 'News' });
  b = await forms.addFormField(b, { page: 0, rect: { x: 140, y: 430, width: 120, height: 20 }, type: 'dropdown', name: 'Land', options: ['Deutschland', 'Österreich'] });
  b = await forms.addFormField(b, { page: 0, rect: { x: 140, y: 400, width: 14, height: 14 }, type: 'radio', name: 'Anrede', value: 'Herr' });
  b = await forms.addFormField(b, { page: 0, rect: { x: 180, y: 400, width: 14, height: 14 }, type: 'radio', name: 'Anrede', value: 'Frau' });
  b = await forms.addFormField(b, { page: 0, rect: { x: 140, y: 300, width: 200, height: 60 }, type: 'multiline', name: 'Vorname' });
  const list = await forms.listFormFields(b);
  const names = [...new Set(list.map((f) => f.name))];
  assert.deepEqual(names, ['Vorname', 'News', 'Land', 'Anrede', 'Vorname_2']);
  const vn = list.find((f) => f.name === 'Vorname');
  assert.equal(vn.type, 'text');
  assert.equal(vn.required, true);
  assert.match(vn.label, /Vorname:/);
  assert.match(list.find((f) => f.name === 'News').label, /Newsletter/);
  assert.deepEqual(list.filter((f) => f.name === 'Anrede').map((f) => f.onValue), ['Herr', 'Frau']);
  assert.equal(list.find((f) => f.name === 'Vorname_2').type, 'multiline');

  b = await forms.fillFormFields(b, { Vorname: 'Jürgen Łukasz', News: true, Land: 'österreich', Anrede: 'Frau', Unbekannt: 'x' });
  const filled = Object.fromEntries((await forms.listFormFields(b)).map((f) => [f.name, f.value]));
  assert.equal(filled.Vorname, 'Jürgen Łukasz');
  assert.equal(filled.News, true);
  assert.equal(filled.Land, 'Österreich');
  assert.equal(filled.Anrede, 'Frau');
  // PDFium (Anzeige/Druck) liest die Datei
  assert.equal((await ops.info(b)).pageCount, 1);

  b = await forms.removeFormField(b, 'Land');
  assert.ok(!(await forms.listFormFields(b)).some((f) => f.name === 'Land'));
  await assert.rejects(forms.addFormField(b, { page: 0, rect: { x: 1, y: 1, width: 100, height: 20 }, type: 'dropdown', name: 'leer' }), /Auswahlmöglichkeit/);
});

test('Formularfelder: geschützte PDF meldet verständlichen Fehler', async () => {
  const enc = await ops.encrypt(await letterPdf(), { userPassword: 'geheim' });
  await assert.rejects(ops.withPassword('geheim', () => forms.listFormFields(enc)), /Passwortschutz entfernen/);
});

// ---------- Vergleichen ----------

test('Diff (Myers) ist für Zufallsfolgen korrekt', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let t = 0; t < 400; t++) {
    const a = Array.from({ length: Math.floor(rnd() * 25) }, () => Math.floor(rnd() * 4));
    const b = Array.from({ length: Math.floor(rnd() * 25) }, () => Math.floor(rnd() * 4));
    const o = cmp.myers(a, b);
    assert.deepEqual(o.filter((x) => x[0] !== '+').map((x) => a[x[1]]), a);
    assert.deepEqual(o.filter((x) => x[0] !== '-').map((x) => (x[0] === '=' ? b[x[2]] : b[x[1]])), b);
    o.filter((x) => x[0] === '=').forEach((x) => assert.equal(a[x[1]], b[x[2]]));
  }
});

test('Zwei PDFs vergleichen: Änderungen, eingefügte Seite, Bericht mit Seitenpaaren', async () => {
  const alt = await pagesPdf(['Vertrag über Mietwohnung\nDie Miete beträgt 800 Euro im Monat.\nKündigungsfrist drei Monate.', 'Seite zwei bleibt gleich.\nUnterschrift Vermieter']);
  const neu = await pagesPdf([
    'Vertrag über Mietwohnung\nDie Miete beträgt 850 Euro im Monat.\nKündigungsfrist drei Monate.\nHaustiere sind erlaubt.',
    'Neue Anlage mit Hausordnung',
    'Seite zwei bleibt gleich.\nUnterschrift',
  ]);
  const r = await cmp.compareDocs(alt, neu, { oldName: 'alt.pdf', newName: 'neu.pdf' });
  assert.deepEqual(
    r.changes.map((c) => [c.type, c.old, c.new, c.oldPage, c.newPage]),
    [
      ['replace', '800', '850', 0, 0],
      ['insert', '', 'Haustiere sind erlaubt.', null, 0],
      ['insert', '', 'Neue Anlage mit Hausordnung', null, 1],
      ['delete', 'Vermieter', '', 1, null],
    ],
  );
  assert.equal(r.stats.changes, 4);
  const info = await ops.info(r.bytes);
  // Übersicht + 3 Seitenpaare (S.1↔1, –↔2, S.2↔3)
  assert.equal(info.pageCount, 4);
  assert.ok(info.pages[1].width > 1100, 'alte und neue Seite nebeneinander');
  const t = await ops.extractText(r.bytes);
  assert.match(t[0], /4 Änderungen/);
  assert.match(t[0], /„800“ → „850“/);
  assert.match(t[1], /Alt · Seite 1/);
  assert.match(t[2], /Alt · \(keine Seite\)/);
  assert.match(t[3], /Alt · Seite 2[\s\S]*Neu · Seite 3/);
  const same = await cmp.compareDocs(alt, alt);
  assert.equal(same.stats.changes, 0);
});

// ---------- Export ----------

test('Export: Seite als PNG (richtige Größe), ZIP-Rundlauf', async () => {
  const png = await ex.pageToPng(await letterPdf(), 0, 72);
  assert.equal(png.readUInt32BE(0), 0x89504e47);
  assert.equal(png.readUInt32BE(16), 595);
  assert.equal(png.readUInt32BE(20), 842);
  const big = await ex.pageToPng(await letterPdf(), 0, 144);
  assert.equal(big.readUInt32BE(16), 1190);
  const z = ex.unzip(ex.zip([{ name: 'a.txt', data: 'Hallo Ä' }, { name: 'ordner/b.bin', data: Buffer.from([1, 2, 3]) }]));
  assert.equal(z['a.txt'].toString(), 'Hallo Ä');
  assert.deepEqual([...z['ordner/b.bin']], [1, 2, 3]);
});

test('Export nach Word: Absätze mit Format, Bilder, Seitenumbruch, gültiges Paket', async () => {
  let b = await letterPdf();
  b = await ops.insertBlankPage(b, 1);
  b = await ops.addText(b, [{ page: 1, x: 72, y: 760, text: 'Zweite Seite & <Anlage>', size: 14 }]);
  b = await ops.addImage(b, { page: 0, x: 300, y: 600, width: 120, height: 80, data: fs.readFileSync(path.join(fixtures, 'gelb.png')) });
  const docx = await ex.toDocx(b, { title: 'Brief' });
  const z = ex.unzip(docx);
  for (const p of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/_rels/document.xml.rels', 'word/media/bild1.png']) assert.ok(z[p], p);
  const xml = z['word/document.xml'].toString();
  assert.match(xml, /Kündigung des Vertrags/);
  assert.match(xml, /<w:b\/>/);
  assert.match(xml, /<w:sz w:val="40"\/>/);
  assert.match(xml, /w:color w:val="333399"/);
  assert.match(xml, /Max Mustermann<\/w:t><w:br\/><w:t xml:space="preserve">Musterweg 1/);
  assert.match(xml, /w:type="page"/);
  assert.match(xml, /Zweite Seite &amp; &lt;Anlage&gt;/);
  assert.match(xml, /r:embed="rIdImg1"/);
  // Reihenfolge: Bild steht zwischen Fließtext und Adresse
  assert.ok(xml.indexOf('Eingang') < xml.indexOf('rIdImg1') && xml.indexOf('rIdImg1') < xml.indexOf('Mustermann'));
  assert.match(z['word/_rels/document.xml.rels'].toString(), /media\/bild1\.png/);
  assert.match(z['docProps/core.xml'].toString(), /<dc:title>Brief<\/dc:title>/);
});

// ---------- KI-Formular-Ausfüllhilfe ----------

const FIELDS = [
  { name: 'Text1', type: 'text', typeName: 'Textfeld', page: 0, label: 'Vorname:', options: [], value: '' },
  { name: 'Check1', type: 'checkbox', typeName: 'Kontrollkästchen', page: 0, label: 'Newsletter', options: [], value: false },
  { name: 'Land', type: 'dropdown', typeName: 'Auswahlliste', page: 1, label: 'Land', options: ['Deutschland', 'Österreich'], value: '' },
];

test('KI-Formularhilfe: Anfrage mit Schema, Feldliste und Angaben; Antwort wird geprüft', async () => {
  assert.equal(FORM_SCHEMA.additionalProperties, false);
  assert.deepEqual(FORM_SCHEMA.required, ['werte', 'fragen']);
  const prompt = formFillPrompt(FIELDS, 'Ich heiße Jana, wohne in Wien.');
  assert.match(prompt, /"feld": "Text1"/);
  assert.match(prompt, /"beschriftung": "Vorname:"/);
  assert.match(prompt, /"seite": 2/);
  assert.match(prompt, /Ich heiße Jana/);
  assert.match(prompt, /Erfinde keine/);

  const parsed = parseFormFill(
    JSON.stringify({
      werte: [
        { feld: 'Text1', wert: ' Jana ', hinweis: 'aus Angaben' },
        { feld: 'Check1', wert: 'Ja', hinweis: '' },
        { feld: 'Land', wert: 'österreich', hinweis: 'Wien' },
        { feld: 'Gibtsnicht', wert: 'x', hinweis: '' },
        { feld: 'Text1', wert: 'doppelt', hinweis: '' },
      ],
      fragen: ['Geburtsdatum fehlt'],
    }),
    FIELDS,
  );
  assert.deepEqual(parsed.values.map((v) => [v.feld, v.wert]), [['Text1', 'Jana'], ['Check1', 'ja'], ['Land', 'Österreich']]);
  assert.deepEqual(parsed.fragen, ['Geburtsdatum fehlt']);
  assert.equal(parseFormFill(JSON.stringify({ werte: [{ feld: 'Land', wert: 'Schweiz', hinweis: '' }], fragen: [] }), FIELDS).values.length, 0);
  assert.throws(() => parseFormFill('{kaputt', FIELDS), /unvollständig/);

  // Anfrage an die Claude API (Client ersetzt)
  let sent = null;
  const ai = new Ai(() => 'sk-test', () => ({ model: 'claude-opus-5-5', effort: 'medium' }));
  ai.client = () => ({
    beta: {
      messages: {
        stream: (params) => {
          sent = params;
          return { finalMessage: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ werte: [{ feld: 'Text1', wert: 'Jana', hinweis: '' }], fragen: [] }) }] }) };
        },
      },
    },
  });
  const r = await ai.formFill({ id: 'x', doc: { pdfBytes: await letterPdf(), pageCount: 1 }, fields: FIELDS, info: 'Jana' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.values, [{ feld: 'Text1', wert: 'Jana', hinweis: '' }]);
  assert.equal(sent.model, 'claude-opus-5-5');
  assert.equal(sent.output_config.effort, 'medium');
  assert.equal(sent.output_config.format.type, 'json_schema');
  assert.equal(sent.fallbacks, 'default');
  assert.equal(sent.messages[0].content[0].type, 'document');
  assert.equal((await ai.formFill({ fields: [] })).ok, false);
});

test('„Meine Angaben“ werden verschlüsselt gespeichert und nie öffentlich gezeigt', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'echowp-p3-'));
  const safe = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`enc:${s}`), decryptString: (b) => b.toString().slice(4) };
  const s = new Settings(dir, safe);
  s.setFormProfile('Jana Muster, IBAN DE00 1234');
  const raw = fs.readFileSync(path.join(dir, 'settings.json'), 'utf8');
  assert.doesNotMatch(raw, /Jana Muster/);
  assert.equal(new Settings(dir, safe).getFormProfile(), 'Jana Muster, IBAN DE00 1234');
  assert.equal(s.publicView().hasFormProfile, true);
  assert.equal(s.publicView().formProfileEnc, undefined);
  s.setFormProfile('');
  assert.equal(s.getFormProfile(), '');
});
