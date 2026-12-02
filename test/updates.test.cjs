'use strict';
// Updates wie EchoWP-Mail: Release auswerten, Setup laden, Prüfsumme prüfen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const updates = require('../src/main/updates.cjs');

const DL = 'https://github.com/EchoWP-Design/echowp-texter/releases/download/v1.3.0/';
const setup = Buffer.from('MZ… dies ist kein echtes Setup, nur Testdaten '.repeat(5000));
const sha = crypto.createHash('sha256').update(setup).digest('hex');

function release(extra = {}) {
  return {
    tag_name: 'v1.3.0',
    html_url: 'https://github.com/EchoWP-Design/echowp-texter/releases/tag/v1.3.0',
    body: 'Neu: Laufband',
    assets: [
      { name: 'EchoWP-Texter.apk', browser_download_url: `${DL}EchoWP-Texter.apk`, size: 10 },
      { name: 'EchoWP-Texter-Setup.exe', browser_download_url: `${DL}EchoWP-Texter-Setup.exe`, size: setup.length, digest: `sha256:${sha}` },
    ],
    ...extra,
  };
}

/** Ersatz für fetch: liefert je URL eine Antwort (Body als Stream wie im echten Netz). */
function fakeFetch(map) {
  const calls = [];
  const f = async (url) => {
    calls.push(url);
    const v = map[url];
    if (v instanceof Error) throw v;
    if (v === undefined) return new Response('weg', { status: 404 });
    if (Buffer.isBuffer(v)) return new Response(v, { status: 200, headers: { 'content-length': String(v.length) } });
    if (typeof v === 'string') return new Response(v, { status: 200 });
    return new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  f.calls = calls;
  return f;
}

const API = 'https://api.github.com/repos/EchoWP-Design/echowp-texter/releases/latest';
const tmpDir = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'echowp-upd-')), 'update');

test('Updates: Versionen mit Build-Nummer und Anzeige', () => {
  assert.deepEqual(updates.parseVersion('v1.2.0-build-57').parts, [1, 2, 0]);
  assert.equal(updates.parseVersion('v1.2.0-build-57').pre, false);
  assert.equal(updates.isNewer('v1.3.0-build-60', '1.2.0'), true);
  assert.equal(updates.isNewer('v1.2.0-build-60', '1.2.0'), false);
  assert.equal(updates.displayVersion('v1.3.0'), '1.3.0');
  assert.deepEqual(updates.INSTALL_ARGS, ['/S', '--updated', '--force-run']);
});

test('Updates: Release auswerten – festes Setup, Prüfsumme von GitHub', async () => {
  const r = await updates.checkForUpdate('1.2.0', { fetchImpl: fakeFetch({ [API]: release() }) });
  assert.equal(r.available, true);
  assert.equal(r.version, '1.3.0');
  assert.equal(r.asset.name, 'EchoWP-Texter-Setup.exe');
  assert.equal(r.asset.sha256, sha);
  assert.equal(r.asset.size, setup.length);
  // Fremde Download-Adresse wird nicht übernommen
  const evil = release({ assets: [{ name: 'EchoWP-Texter-Setup.exe', browser_download_url: 'https://boese.example/Setup.exe', digest: `sha256:${sha}` }] });
  const e = await updates.checkForUpdate('1.2.0', { fetchImpl: fakeFetch({ [API]: evil }) });
  assert.equal(e.asset, null);
  // GitHub-Sperre (zu viele Abfragen) ergibt eine verständliche Meldung
  const limited = await updates.checkForUpdate('1.2.0', { fetchImpl: async () => new Response('{}', { status: 403 }) });
  assert.equal(limited.ok, false);
  assert.match(limited.error, /GitHub/);
});

test('Updates: Setup laden, Fortschritt melden, Prüfsumme stimmt', async () => {
  const r = await updates.checkForUpdate('1.2.0', { fetchImpl: fakeFetch({ [API]: release() }) });
  const dir = tmpDir();
  const steps = [];
  const file = await updates.download(r.asset, dir, { onProgress: (p) => steps.push(p), fetchImpl: fakeFetch({ [r.asset.url]: setup }) });
  assert.equal(path.basename(file), 'EchoWP-Texter-Setup.exe');
  assert.deepEqual(fs.readFileSync(file), setup);
  assert.equal(steps.at(-1), 1);
  assert.ok(steps.length >= 1 && steps.length <= 101, `Fortschritt ${steps.length}×`);
  assert.deepEqual(fs.readdirSync(dir), ['EchoWP-Texter-Setup.exe']);
});

test('Updates: falsche Prüfsumme oder abgeschnittene Datei → abbrechen, nichts liegen lassen', async () => {
  const r = await updates.checkForUpdate('1.2.0', { fetchImpl: fakeFetch({ [API]: release() }) });
  const dir = tmpDir();
  const bad = Buffer.from(setup);
  bad[100] ^= 1;
  await assert.rejects(updates.download(r.asset, dir, { fetchImpl: fakeFetch({ [r.asset.url]: bad }) }), /beschädigt/);
  assert.deepEqual(fs.readdirSync(dir), []);
  await assert.rejects(updates.download(r.asset, dir, { fetchImpl: fakeFetch({ [r.asset.url]: setup.subarray(0, 1000) }) }), /beschädigt/);
  await assert.rejects(updates.download(r.asset, dir, { fetchImpl: fakeFetch({ [r.asset.url]: new Error('ECONNRESET') }) }), /Internetverbindung/);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('Updates: ohne Digest Prüfsumme aus .sha256-Datei, ohne jede Prüfsumme kein Update', async () => {
  const rel = release();
  delete rel.assets[1].digest;
  rel.assets.push({ name: 'EchoWP-Texter-Setup.exe.sha256', browser_download_url: `${DL}EchoWP-Texter-Setup.exe.sha256` });
  const r = await updates.checkForUpdate('1.2.0', { fetchImpl: fakeFetch({ [API]: rel }) });
  assert.equal(r.asset.sha256, null);
  const file = await updates.download(r.asset, tmpDir(), {
    fetchImpl: fakeFetch({ [r.asset.url]: setup, [`${DL}EchoWP-Texter-Setup.exe.sha256`]: `${sha}  EchoWP-Texter-Setup.exe\n` }),
  });
  assert.ok(fs.existsSync(file));

  rel.assets.pop();
  const r2 = await updates.checkForUpdate('1.2.0', { fetchImpl: fakeFetch({ [API]: rel }) });
  const f = fakeFetch({ [r2.asset.url]: setup });
  await assert.rejects(updates.download(r2.asset, tmpDir(), { fetchImpl: f }), /keine Prüfsumme/);
  assert.equal(f.calls.length, 0, 'ohne Prüfsumme wird gar nicht erst geladen');
});

test('Updates: Version im Programm und in der Android-App stimmen überein', () => {
  const pkg = require('../package.json');
  const pub = fs.readFileSync(path.join(__dirname, '..', 'mobile', 'pubspec.yaml'), 'utf8');
  const dart = fs.readFileSync(path.join(__dirname, '..', 'mobile', 'lib', 'updater.dart'), 'utf8');
  assert.equal(/^version: ([0-9.]+)\+/m.exec(pub)[1], pkg.version);
  assert.equal(/^const appVersion = '([^']+)';/m.exec(dart)[1], pkg.version);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8'), new RegExp(`\\*\\*Aktuelle Version: ${pkg.version.replace(/\./g, '\\.')}\\*\\*`));
});
