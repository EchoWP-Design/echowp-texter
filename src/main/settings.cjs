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
  certPath: '', // Pfad zur .pfx-Datei für digitale Signaturen (Passwort wird nie gespeichert)
  signReason: '',
  signLocation: '',
  updateCheck: true,
  skippedVersion: '',
  formProfileEnc: '', // „Meine Angaben“ für die KI-Formularhilfe, verschlüsselt wie der API-Schlüssel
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
    const { apiKeyEnc, formProfileEnc, ...rest } = this.data;
    return { ...rest, hasApiKey: !!apiKeyEnc, hasFormProfile: !!formProfileEnc };
  }

  update(patch) {
    const allowed = ['theme', 'aiEffort', 'aiModel', 'author', 'signReason', 'signLocation', 'updateCheck', 'skippedVersion'];
    for (const k of allowed) if (k in patch) this.data[k] = patch[k];
    this.save();
    return this.publicView();
  }

  /** Nur der Hauptprozess setzt den Zertifikatspfad (nach Dateiauswahl). */
  setCertPath(file) {
    this.data.certPath = file ? String(file) : '';
    this.save();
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

  /** Persönliche Angaben für die Formular-Ausfüllhilfe (verschlüsselt, leer = löschen). */
  setFormProfile(text) {
    const t = String(text || '').trim();
    if (!t) this.data.formProfileEnc = '';
    else {
      if (!this.safe.isEncryptionAvailable()) throw new Error('Sichere Ablage ist auf diesem System nicht verfügbar');
      this.data.formProfileEnc = this.safe.encryptString(t).toString('base64');
    }
    this.save();
  }

  getFormProfile() {
    if (!this.data.formProfileEnc) return '';
    try {
      return this.safe.decryptString(Buffer.from(this.data.formProfileEnc, 'base64'));
    } catch {
      return '';
    }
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
