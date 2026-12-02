'use strict';
// Updates wie bei EchoWP-Mail: GitHub-Releases prüfen, Setup in der App laden (mit Prüfsumme),
// Programm beenden, Setup still starten – das Setup startet EchoWP-Texter danach neu.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const REPO = 'EchoWP-Design/echowp-texter';
const API = process.env.ECHOWP_UPDATE_URL || `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASE_PAGE = `https://github.com/${REPO}/releases/`;
const DOWNLOAD_PREFIX = `https://github.com/${REPO}/releases/download/`;

/** Name des Setups im Release (die CI hängt es so an). */
const SETUP_ASSET = 'EchoWP-Texter-Setup.exe';

/** Aufrufparameter für das NSIS-Setup: still, als Update, Programm danach starten. */
const INSTALL_ARGS = ['/S', '--updated', '--force-run'];

/** „v1.2.3“, „1.2“, „v1.2.3-build-45“ → Teile; „-beta“ usw. zählen als Vorabversion (älter). */
function parseVersion(v) {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(-[\w.-]+)?/.exec(String(v || '').trim());
  if (!m) return null;
  const suffix = m[4] || '';
  const build = /^-build-(\d+)$/.exec(suffix);
  return { parts: [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)], pre: !!suffix && !build, build: build ? Number(build[1]) : 0 };
}

function isNewer(remote, local) {
  const a = parseVersion(remote);
  const b = parseVersion(local);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a.parts[i] !== b.parts[i]) return a.parts[i] > b.parts[i];
  }
  return !a.pre && b.pre;
}

/** Kurzform für die Anzeige: 1.2.0 → „1.2.0“ bleibt (eindeutig für Jan), Tag-Präfix weg. */
function displayVersion(v) {
  const p = parseVersion(v);
  return p ? p.parts.join('.') : String(v || '');
}

/** Nur Links auf die eigenen GitHub-Releases zulassen. */
function safeUrl(u) {
  return typeof u === 'string' && (u.startsWith(RELEASE_PAGE) || u.startsWith(DOWNLOAD_PREFIX)) ? u : RELEASE_PAGE;
}

/** Downloads nur von den eigenen Releases (Tests: zusätzlich der lokale Testserver). */
function downloadAllowed(u) {
  if (typeof u !== 'string') return false;
  if (u.startsWith(DOWNLOAD_PREFIX)) return true;
  return !!process.env.ECHOWP_UPDATE_URL && process.env.ECHOWP_TEST === '1' && /^http:\/\/127\.0\.0\.1:\d+\//.test(u);
}

/** Release-Datei für Windows: zuerst der feste Name, sonst ein älteres Muster (Setup-1.0.0.exe). */
function pickSetup(assets) {
  const list = Array.isArray(assets) ? assets : [];
  return list.find((a) => a?.name === SETUP_ASSET) || list.find((a) => /setup.*\.exe$/i.test(a?.name || '')) || null;
}

/** GitHub liefert seit 2025 „digest: sha256:…“ je Datei. */
function digestOf(asset) {
  const d = String(asset?.digest || '');
  return /^sha256:[0-9a-f]{64}$/i.test(d) ? d.slice(7).toLowerCase() : null;
}

/**
 * Ergebnis: { ok, available, version, current, url, download, notes, asset } oder { ok:false, error }.
 * Netzfehler sind kein Drama (offline) und werden still gemeldet.
 */
async function checkForUpdate(currentVersion, { timeoutMs = 8000, fetchImpl = globalThis.fetch } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(API, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': `EchoWP-Texter/${currentVersion}` },
      signal: ctrl.signal,
    });
    if (res.status === 404) return { ok: true, available: false, current: currentVersion, none: true };
    if (res.status === 403 || res.status === 429) return { ok: false, error: 'GitHub lässt gerade keine Abfrage zu – später erneut versuchen' };
    if (!res.ok) return { ok: false, error: `GitHub antwortet mit ${res.status}` };
    const rel = await res.json();
    if (rel.draft || rel.prerelease) return { ok: true, available: false, current: currentVersion };
    const tag = String(rel.tag_name || rel.name || '');
    const version = displayVersion(tag);
    const exe = pickSetup(rel.assets);
    const sums = (rel.assets || []).find((a) => a?.name === `${exe?.name}.sha256` || a?.name === 'SHA256SUMS.txt');
    const asset = exe && downloadAllowed(exe.browser_download_url)
      ? {
          name: String(exe.name),
          url: exe.browser_download_url,
          size: Number(exe.size) || 0,
          sha256: digestOf(exe),
          sumsUrl: sums && downloadAllowed(sums.browser_download_url) ? sums.browser_download_url : null,
        }
      : null;
    return {
      ok: true,
      available: isNewer(tag, currentVersion),
      version,
      tag,
      current: currentVersion,
      url: safeUrl(rel.html_url),
      download: exe ? safeUrl(exe.browser_download_url) : null,
      asset,
      notes: String(rel.body || '').slice(0, 4000),
      published: rel.published_at || null,
    };
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? 'Zeitüberschreitung' : e.message };
  } finally {
    clearTimeout(t);
  }
}

class UpdateError extends Error {}

/** Prüfsumme aus „<datei>.sha256“ oder „SHA256SUMS.txt“ lesen. */
async function sumFromList(asset, fetchImpl) {
  if (!asset.sumsUrl) return null;
  try {
    const res = await fetchImpl(asset.sumsUrl, { headers: { 'User-Agent': 'EchoWP-Texter' } });
    if (!res.ok) return null;
    const text = await res.text();
    for (const line of text.split(/\r?\n/)) {
      const m = /^([0-9a-fA-F]{64})(?:\s+\*?(.+))?$/.exec(line.trim());
      if (m && (!m[2] || m[2].trim() === asset.name)) return m[1].toLowerCase();
    }
  } catch {
    // ohne Liste bricht der Download unten ab
  }
  return null;
}

/**
 * Lädt das Setup nach [dir], prüft Größe und SHA-256. [onProgress] bekommt 0..1.
 * Ohne Prüfsumme wird aus Sicherheitsgründen abgebrochen (wie EchoWP-Mail).
 */
async function download(asset, dir, { onProgress, fetchImpl = globalThis.fetch, stallMs = 60000 } = {}) {
  if (!asset || !downloadAllowed(asset.url)) throw new UpdateError('Im Release fehlt das Windows-Setup.');
  const expected = asset.sha256 || (await sumFromList(asset, fetchImpl));
  if (!expected) throw new UpdateError(`Für ${asset.name} gibt es keine Prüfsumme – Update aus Sicherheitsgründen abgebrochen.`);

  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, SETUP_ASSET);
  const partial = `${file}.part`;

  const ctrl = new AbortController();
  let stall = setTimeout(() => ctrl.abort(), stallMs);
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(partial);
  let done = 0;
  try {
    let res;
    try {
      res = await fetchImpl(asset.url, { headers: { 'User-Agent': 'EchoWP-Texter' }, signal: ctrl.signal });
    } catch (e) {
      throw new UpdateError(e.name === 'AbortError' ? 'Download hängt – später erneut versuchen.' : 'Download abgebrochen – Internetverbindung prüfen.');
    }
    if (!res.ok || !res.body) throw new UpdateError(`Download fehlgeschlagen (HTTP ${res.status}).`);
    const total = Number(res.headers?.get?.('content-length')) || asset.size || 0;
    let last = -1;
    try {
      for await (const chunk of res.body) {
        clearTimeout(stall);
        stall = setTimeout(() => ctrl.abort(), stallMs);
        const buf = Buffer.from(chunk);
        hash.update(buf);
        done += buf.length;
        if (!out.write(buf)) await new Promise((r) => out.once('drain', r));
        if (total > 0 && onProgress) {
          const p = Math.min(1, done / total);
          // nicht bei jedem Datenpaket melden
          if (p - last >= 0.01 || p >= 1) {
            last = p;
            onProgress(p);
          }
        }
      }
    } catch (e) {
      if (e instanceof UpdateError) throw e;
      throw new UpdateError(e.name === 'AbortError' ? 'Download hängt – später erneut versuchen.' : 'Download abgebrochen – Internetverbindung prüfen.');
    }
  } catch (e) {
    out.destroy();
    fs.rmSync(partial, { force: true });
    throw e;
  } finally {
    clearTimeout(stall);
  }
  await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
  const hex = hash.digest('hex');
  if ((asset.size > 0 && done !== asset.size) || hex !== expected) {
    fs.rmSync(partial, { force: true });
    throw new UpdateError('Die heruntergeladene Datei ist beschädigt (Prüfsumme falsch) – bitte erneut versuchen.');
  }
  fs.renameSync(partial, file);
  return file;
}

module.exports = {
  checkForUpdate,
  download,
  isNewer,
  parseVersion,
  displayVersion,
  safeUrl,
  downloadAllowed,
  pickSetup,
  UpdateError,
  RELEASE_PAGE,
  SETUP_ASSET,
  INSTALL_ARGS,
};
