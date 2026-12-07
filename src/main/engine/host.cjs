'use strict';
// Startet und überwacht den Hilfsprozess der PDF-Engine (worker.cjs).
// - Die Fenster frieren bei langen Operationen nicht ein (der Hauptprozess rechnet nicht selbst).
// - Bricht PDFium ab (z. B. Dekompressionsbombe), wird der Worker beendet; der nächste Aufruf startet einen frischen.
// - Zeitgrenze: kommt [idleMs] lang weder Ergebnis noch Fortschritt, wird der Vorgang abgebrochen.

const path = require('node:path');
const { Worker } = require('node:worker_threads');

const DEFAULT_IDLE_MS = 120000;

class EngineError extends Error {}

class EngineHost {
  /** @param {{ ocrDir?: string, idleMs?: number }} [opts] */
  constructor({ ocrDir = null, idleMs = DEFAULT_IDLE_MS } = {}) {
    this.ocrDir = ocrDir;
    this.idleMs = idleMs;
    this.worker = null;
    this.pending = new Map();
    this.nextId = 1;
    this.restarts = 0;
  }

  _ensure() {
    if (this.worker) return this.worker;
    const w = new Worker(path.join(__dirname, 'worker.cjs'), { workerData: { ocrDir: this.ocrDir } });
    w.on('message', (msg) => this._onMessage(w, msg));
    w.on('error', (err) => this._drop(w, `Die PDF-Engine ist abgestürzt (${err?.message || err}). Bitte erneut versuchen.`));
    w.on('exit', () => this._drop(w, 'Die PDF-Engine wurde beendet. Bitte erneut versuchen.'));
    this.worker = w;
    return w;
  }

  _onMessage(w, msg) {
    const p = this.pending.get(msg.id);
    if (!p || p.worker !== w) return;
    if ('event' in msg) {
      this._arm(p);
      try {
        p.onEvent?.(msg.event);
      } catch (e) {
        p.eventError ||= e;
      }
      return;
    }
    clearTimeout(p.timer);
    this.pending.delete(msg.id);
    if (msg.ok && !p.eventError) p.resolve(msg.result);
    else if (msg.ok) p.reject(p.eventError);
    else {
      const err = new EngineError(
        msg.fatal ? 'Diese Datei überfordert die PDF-Engine (zu groß, beschädigt oder absichtlich präpariert). Der Vorgang wurde abgebrochen.' : msg.error,
      );
      if (msg.code) err.code = msg.code;
      if (msg.fatal) err.code = 'ENGINE';
      p.reject(err);
      // Nach einem Abbruch ist PDFium unbrauchbar: Worker beenden, der nächste Aufruf bekommt einen neuen.
      if (msg.fatal) this._kill(w, 'Die PDF-Engine wurde neu gestartet. Bitte den Vorgang wiederholen.');
    }
  }

  _arm(p) {
    clearTimeout(p.timer);
    p.timer = setTimeout(() => {
      const w = p.worker;
      const err = new EngineError('Der Vorgang dauert zu lange und wurde abgebrochen (Datei zu groß oder zu komplex).');
      err.code = 'TIMEOUT';
      this.pending.delete(p.id);
      p.reject(err);
      this._kill(w, 'Die PDF-Engine wurde neu gestartet. Bitte den Vorgang wiederholen.');
    }, p.idleMs);
    p.timer.unref?.();
  }

  /** Worker beenden und alle offenen Aufrufe dieses Workers mit [reason] abschließen. */
  _kill(w, reason) {
    this._drop(w, reason);
    w.terminate().catch(() => {});
  }

  _drop(w, reason) {
    if (this.worker === w) {
      this.worker = null;
      this.restarts++;
    }
    for (const [id, p] of this.pending) {
      if (p.worker !== w) continue;
      clearTimeout(p.timer);
      this.pending.delete(id);
      const err = new EngineError(reason);
      err.code = 'ENGINE';
      p.reject(err);
    }
  }

  /**
   * Funktion im Worker aufrufen. mod: 'op' | 'sign' | 'ocr' | 'compare' | 'export'.
   * onEvent: Rückmeldungen (Fortschritt, fertige Seite) – die Funktion bekommt dafür im Worker einen Callback als letztes Argument.
   */
  call(mod, fn, args = [], { password = '', onEvent = null, idleMs = this.idleMs } = {}) {
    return new Promise((resolve, reject) => {
      let w;
      try {
        w = this._ensure();
      } catch (e) {
        reject(e);
        return;
      }
      const id = this.nextId++;
      const p = { id, worker: w, resolve, reject, onEvent, idleMs, timer: null, eventError: null };
      this.pending.set(id, p);
      this._arm(p);
      try {
        w.postMessage({ id, mod, fn, args, password, cb: !!onEvent });
      } catch (e) {
        clearTimeout(p.timer);
        this.pending.delete(id);
        reject(e);
      }
    });
  }

  /** Beim Beenden des Programms: Worker (samt Texterkennung) schließen. */
  async shutdown() {
    const w = this.worker;
    if (!w) return;
    this._drop(w, 'Programm wird beendet.');
    this.restarts--;
    await w.terminate().catch(() => {});
  }
}

module.exports = { EngineHost, EngineError, DEFAULT_IDLE_MS };
