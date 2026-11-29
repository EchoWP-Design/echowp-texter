'use strict';
// Einstellungen als JSON im Benutzerprofil. Der API-Schlüssel wird mit
// Electron safeStorage verschlüsselt (unter Windows: DPAPI, an das Windows-Konto gebunden).

const fs = require('node:fs');
const path = require('node:path');

const DEFAULTS = {
  recent: [],
  theme: 'system', // system | hell | dunkel
  aiEffort: 'medium',
  aiModel: 'claude-opus-5-5',
  author: '',
  apiKeyEnc: '',
};

class Settings {
  /** @param {string} dir  Ordner für settings.json  @param {object} safe  Electron safeStorage (oder Test-Ersatz) */
  constructor(dir, safe) {
    this.file = path.join(dir, 'settings.json');
    this.safe = safe;
    this.data = { ...DEFAULTS };
    try {
      this.data = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    } catch {
      // erste Nutzung oder kaputte Datei → Standardwerte
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  /** Öffentliche Sicht (ohne Schlüssel). */
  publicView() {
    const { apiKeyEnc, ...rest } = this.data;
    return { ...rest, hasApiKey: !!apiKeyEnc };
  }

  update(patch) {
    const allowed = ['theme', 'aiEffort', 'aiModel', 'author'];
    for (const k of allowed) if (k in patch) this.data[k] = patch[k];
    this.save();
    return this.publicView();
  }

  addRecent(file) {
    this.data.recent = [file, ...this.data.recent.filter((f) => f !== file)].slice(0, 12);
    this.save();
  }

  setApiKey(key) {
    const k = String(key || '').trim();
    if (!k) {
      this.data.apiKeyEnc = '';
    } else {
      if (!this.safe.isEncryptionAvailable()) throw new Error('Sichere Ablage ist auf diesem System nicht verfügbar');
      this.data.apiKeyEnc = this.safe.encryptString(k).toString('base64');
    }
    this.save();
  }

  getApiKey() {
    if (!this.data.apiKeyEnc) return '';
    try {
      return this.safe.decryptString(Buffer.from(this.data.apiKeyEnc, 'base64'));
    } catch {
      return '';
    }
  }
}

module.exports = { Settings, DEFAULTS };
