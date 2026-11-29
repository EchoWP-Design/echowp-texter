'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { Settings } = require('../src/main/settings.cjs');
const { Ai, documentBlock } = require('../src/main/ai.cjs');

// Ersatz für Electron safeStorage (umkehrbar, aber nicht im Klartext)
const fakeSafe = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(`enc:${Buffer.from(s).toString('base64')}`),
  decryptString: (b) => Buffer.from(b.toString().slice(4), 'base64').toString(),
};

test('Einstellungen: Schlüssel wird nie im Klartext gespeichert', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'echowp-set-'));
  const s = new Settings(dir, fakeSafe);
  s.setApiKey('sk-ant-geheim123');
  const raw = fs.readFileSync(path.join(dir, 'settings.json'), 'utf8');
  assert.doesNotMatch(raw, /sk-ant-geheim123/);
  assert.equal(new Settings(dir, fakeSafe).getApiKey(), 'sk-ant-geheim123');
  assert.equal(s.publicView().hasApiKey, true);
  assert.equal('apiKeyEnc' in s.publicView(), false);
  s.setApiKey('');
  assert.equal(s.getApiKey(), '');
});

test('Einstellungen: zuletzt verwendet, nur erlaubte Felder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'echowp-set-'));
  const s = new Settings(dir, fakeSafe);
  for (let i = 0; i < 15; i++) s.addRecent(`C:\\a${i}.pdf`);
  s.addRecent('C:\\a3.pdf');
  assert.equal(s.data.recent.length, 12);
  assert.equal(s.data.recent[0], 'C:\\a3.pdf');
  s.update({ theme: 'dunkel', apiKeyEnc: 'boese' });
  assert.equal(s.data.theme, 'dunkel');
  assert.equal(s.data.apiKeyEnc, '');
});

test('KI: PDF als Dokument, große Dateien als Text', () => {
  const small = documentBlock({ pdfBytes: Buffer.from('%PDF-1.7'), pageCount: 2 });
  assert.equal(small.type, 'document');
  assert.equal(small.source.media_type, 'application/pdf');
  assert.deepEqual(small.cache_control, { type: 'ephemeral' });
  const big = documentBlock({ pdfBytes: null, pageTexts: ['Hallo', 'Welt'] });
  assert.equal(big.type, 'text');
  assert.match(big.text, /--- Seite 2 ---\nWelt/);
});

test('KI: ohne Schlüssel verständliche Meldung', async () => {
  const ai = new Ai(() => '', () => ({ model: 'claude-opus-5-5', effort: 'medium' }));
  const r = await ai.run({ kind: 'task', task: 'summary', doc: { pageTexts: ['x'] } }, () => {});
  assert.equal(r.ok, false);
  assert.match(r.error, /API-Schlüssel/);
});

test('KI: Anfrage an die Claude API ist korrekt aufgebaut und Antwort wird gestreamt', async () => {
  let body;
  const server = http.createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      body = JSON.parse(data);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const ev = (type, obj) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...obj })}\n\n`);
      ev('message_start', { message: { id: 'm1', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 0 } } });
      ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
      ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Kurz ' } });
      ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'gesagt.' } });
      ev('content_block_stop', { index: 0 });
      ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 3 } });
      ev('message_stop', {});
      res.end();
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const old = process.env.ANTHROPIC_BASE_URL;
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${server.address().port}`;
  try {
    const ai = new Ai(() => 'sk-ant-test', () => ({ model: 'claude-opus-5-5', effort: 'medium' }));
    let text = '';
    const r = await ai.run({ id: 'a', kind: 'task', task: 'summary', doc: { pdfBytes: Buffer.from('%PDF'), pageCount: 1 } }, (t) => (text += t));
    assert.equal(r.ok, true, r.error);
    assert.equal(text, 'Kurz gesagt.');
    assert.equal(body.model, 'claude-opus-5-5');
    assert.equal(body.stream, true);
    assert.equal(body.fallbacks, 'default');
    assert.deepEqual(body.output_config, { effort: 'medium' });
    assert.equal(body.messages[0].content[0].type, 'document');
    assert.match(body.messages[0].content[1].text, /Fasse das Dokument zusammen/);
    assert.equal('temperature' in body, false);
  } finally {
    if (old === undefined) delete process.env.ANTHROPIC_BASE_URL;
    else process.env.ANTHROPIC_BASE_URL = old;
    server.close();
  }
});
