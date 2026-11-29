'use strict';
// Hinweis auf neue Versionen: fragt die öffentliche GitHub-Seite nach dem neuesten Release.
// Es wird nichts automatisch heruntergeladen oder installiert; der Benutzer entscheidet.

const REPO = 'EchoWP-Design/echowp-texter';
const API = process.env.ECHOWP_UPDATE_URL || `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASE_PAGE = `https://github.com/${REPO}/releases/`;

/** „v1.2.3“, „1.2“ → [1,2,3]; Vorabversionen („-beta“) zählen als älter. */
function parseVersion(v) {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(-[\w.]+)?/.exec(String(v || '').trim());
  if (!m) return null;
  return { parts: [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)], pre: !!m[4] };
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

/** Nur Links auf die eigenen GitHub-Releases zulassen. */
function safeUrl(u) {
  return typeof u === 'string' && (u.startsWith(RELEASE_PAGE) || u.startsWith(`https://github.com/${REPO}/releases/download/`)) ? u : RELEASE_PAGE;
}

/**
 * Ergebnis: { ok, available, version, current, url, download, notes } oder { ok:false, error }.
 * Netzfehler sind kein Drama (offline) und werden still gemeldet.
 */
async function checkForUpdate(currentVersion, { timeoutMs = 8000, fetchImpl = globalThis.fetch } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(API, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'EchoWP-Texter-Updatepruefung' },
      signal: ctrl.signal,
    });
    if (res.status === 404) return { ok: true, available: false, current: currentVersion, none: true };
    if (!res.ok) return { ok: false, error: `GitHub antwortet mit ${res.status}` };
    const rel = await res.json();
    if (rel.draft || rel.prerelease) return { ok: true, available: false, current: currentVersion };
    const version = String(rel.tag_name || rel.name || '').replace(/^v/i, '');
    const exe = (rel.assets || []).find((a) => /setup.*\.exe$/i.test(a.name || ''));
    return {
      ok: true,
      available: isNewer(version, currentVersion),
      version,
      current: currentVersion,
      url: safeUrl(rel.html_url),
      download: exe ? safeUrl(exe.browser_download_url) : null,
      notes: String(rel.body || '').slice(0, 4000),
      published: rel.published_at || null,
    };
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? 'Zeitüberschreitung' : e.message };
  } finally {
    clearTimeout(t);
  }
}

module.exports = { checkForUpdate, isNewer, parseVersion, safeUrl, RELEASE_PAGE };
