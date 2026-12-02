'use strict';
// Fenster mit Tabs: jedes PDF läuft in einer eigenen Ansicht (WebContentsView) im selben Fenster.
// Ein Tab lässt sich per Ziehen aus der Tableiste lösen (neues Fenster) oder in ein anderes Fenster ziehen.
// Beim Verschieben bleibt die Ansicht erhalten (Dokument, Rückgängig, ungespeicherte Änderungen).

const { BaseWindow, WebContentsView, shell } = require('electron');
const path = require('node:path');

const STRIP_H = 36;
const RENDERER = path.join(__dirname, '..', '..', 'dist', 'renderer');
const ICON = path.join(__dirname, '..', '..', 'build', 'icon.png');
const APP = 'EchoWP-Texter';

let nextId = 1;

class Tab {
  constructor(mgr, file) {
    this.id = nextId++;
    this.mgr = mgr;
    this.file = file || null;
    this.title = APP;
    this.host = null;
    this.view = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: true,
      },
    });
    this.view.setBackgroundColor('#0A0A0A');
    const wc = this.view.webContents;
    this.wcId = wc.id;
    // Externe Links im Standardbrowser öffnen, nie im Programm.
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.on('before-input-event', (e, input) => {
      if (input.type !== 'keyDown' || !input.control || input.alt) return;
      const k = input.key.toLowerCase();
      if (k === 'tab' || k === 'pagedown' || k === 'pageup') {
        e.preventDefault();
        this.host?.cycle(k === 'pageup' || (k === 'tab' && input.shift) ? -1 : 1);
      } else if (k === 'w' && !input.shift) {
        e.preventDefault();
        mgr.requestClose(this);
      } else if (k === 't' && !input.shift) {
        e.preventDefault();
        this.host?.add(new Tab(mgr), { activate: true });
      }
    });
    wc.on('render-process-gone', () => mgr.forceClose(this));
    wc.loadFile(path.join(RENDERER, 'index.html'));
  }

  /** Kurzer Titel für die Tableiste (ohne Programmnamen und Änderungs-Stern). */
  get label() {
    const t = this.title.replace(/ – EchoWP-Texter$/, '');
    return t === APP ? 'Start' : t;
  }
}

class Host {
  constructor(mgr, bounds = {}) {
    this.mgr = mgr;
    this.tabs = [];
    this.active = null;
    this.closeQueue = null;
    this.win = new BaseWindow({
      width: bounds.width || 1400,
      height: bounds.height || 900,
      ...(Number.isFinite(bounds.x) ? { x: Math.round(bounds.x), y: Math.round(bounds.y) } : {}),
      minWidth: 900,
      minHeight: 600,
      title: APP,
      backgroundColor: '#0A0A0A',
      icon: ICON,
      show: false,
    });
    this.win.setMenu?.(null);
    for (const ev of ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'restore']) {
      this.win.on(ev, () => this.layout());
    }
    this.win.on('focus', () => {
      mgr.lastHost = this;
      this.active?.view.webContents.focus();
    });
    this.win.on('close', (e) => {
      if (!this.tabs.length || mgr.isTest) return;
      e.preventDefault();
      this.closeAll();
    });
    this.win.on('closed', () => {
      for (const t of this.tabs) mgr.dropTab(t, true);
      this.tabs = [];
      mgr.hosts.delete(this);
      if (mgr.lastHost === this) mgr.lastHost = [...mgr.hosts].at(-1) || null;
    });
    mgr.hosts.add(this);
    mgr.lastHost = this;
  }

  /** Tableiste erst nach dem ersten Tab anlegen (Tests finden so zuerst das Dokument). */
  ensureStrip() {
    if (this.strip) return;
    this.strip = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, 'tabs-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    this.strip.setBackgroundColor('#0A0A0A');
    this.strip.webContents.on('will-navigate', (e) => e.preventDefault());
    this.strip.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    this.strip.webContents.on('did-finish-load', () => this.sendState());
    this.mgr.strips.set(this.strip.webContents.id, this);
    this.win.contentView.addChildView(this.strip);
    this.strip.webContents.loadFile(path.join(RENDERER, 'tabs.html'));
  }

  layout() {
    if (this.win.isDestroyed()) return;
    const [w, h] = this.win.getContentSize();
    this.strip?.setBounds({ x: 0, y: 0, width: w, height: STRIP_H });
    for (const t of this.tabs) t.view.setBounds({ x: 0, y: STRIP_H, width: w, height: Math.max(0, h - STRIP_H) });
  }

  add(tab, { index = this.tabs.length, activate = true } = {}) {
    tab.host = this;
    this.tabs.splice(Math.max(0, Math.min(index, this.tabs.length)), 0, tab);
    this.win.contentView.addChildView(tab.view);
    this.ensureStrip();
    this.layout();
    if (activate || !this.active) this.activate(tab);
    else tab.view.setVisible(false);
    this.sendState();
    if (!this.win.isVisible()) this.win.show();
    return tab;
  }

  /** Tab aus diesem Fenster nehmen (die Ansicht bleibt bestehen). */
  remove(tab) {
    const i = this.tabs.indexOf(tab);
    if (i < 0) return;
    this.tabs.splice(i, 1);
    this.win.contentView.removeChildView(tab.view);
    tab.host = null;
    if (this.active === tab) {
      this.active = null;
      const next = this.tabs[Math.min(i, this.tabs.length - 1)];
      if (next) this.activate(next);
    }
    if (!this.tabs.length) {
      this.win.destroy();
      return;
    }
    this.sendState();
  }

  activate(tab) {
    if (!this.tabs.includes(tab)) return;
    this.active = tab;
    for (const t of this.tabs) t.view.setVisible(t === tab);
    this.win.setTitle(tab.title);
    tab.view.webContents.focus();
    this.sendState();
  }

  cycle(dir) {
    if (this.tabs.length < 2) return;
    const i = this.tabs.indexOf(this.active);
    this.activate(this.tabs[(i + dir + this.tabs.length) % this.tabs.length]);
  }

  /** Fenster schließen: Tabs nacheinander fragen (ungespeicherte Änderungen). Abbrechen stoppt. */
  closeAll() {
    this.closeQueue = [...this.tabs];
    this.closeNext();
  }

  closeNext() {
    const t = this.closeQueue?.shift();
    if (!t) {
      this.closeQueue = null;
      return;
    }
    if (t.host !== this) return this.closeNext();
    this.activate(t);
    t.view.webContents.send('app:closeRequested');
  }

  sendState() {
    if (!this.strip || this.strip.webContents.isDestroyed()) return;
    this.strip.webContents.send('tabs:state', {
      tabs: this.tabs.map((t) => ({ id: t.id, label: t.label, title: t.title, dirty: / \*( –|$)/.test(t.title) })),
      active: this.active?.id ?? null,
    });
  }
}

class TabManager {
  constructor({ isTest = false } = {}) {
    this.isTest = isTest;
    this.hosts = new Set();
    this.tabs = new Map(); // webContents-ID → Tab
    this.strips = new Map(); // webContents-ID der Tableiste → Host
    this.lastHost = null;
    this.dragging = null;
  }

  newWindow(file, bounds) {
    const host = new Host(this, bounds);
    return host.add(this.createTab(file));
  }

  createTab(file) {
    const tab = new Tab(this, file);
    this.tabs.set(tab.wcId, tab);
    return tab;
  }

  /** Datei als Tab öffnen; ist sie schon offen, wird dieser Tab gezeigt. */
  openTab(file, host = this.lastHost) {
    const open = file && [...this.tabs.values()].find((t) => t.file && t.host && samePath(t.file, file));
    if (open) {
      open.host.activate(open);
      focusWin(open.host.win);
      return open;
    }
    if (!host || host.win.isDestroyed()) return this.newWindow(file);
    const tab = host.add(this.createTab(file));
    focusWin(host.win);
    return tab;
  }

  /** Neues Dokument aus Bytes (z. B. Vergleichsergebnis) als Tab öffnen, ohne Datei. */
  openBytes(bytes, name, host = this.lastHost) {
    const tab = this.createTab(null);
    tab.pendingDoc = { bytes: Buffer.from(bytes), name };
    if (!host || host.win.isDestroyed()) {
      const h = new Host(this);
      h.add(tab);
      return tab;
    }
    host.add(tab);
    focusWin(host.win);
    return tab;
  }

  tabOf(wc) {
    return this.tabs.get(wc.id) || null;
  }

  /** Fenster zu einer Anfrage aus einem Tab oder der Tableiste (für Dialoge). */
  winOf(wc) {
    return (this.tabs.get(wc.id)?.host || this.strips.get(wc.id))?.win || null;
  }

  /** Schließen anfragen: der Tab fragt bei ungespeicherten Änderungen selbst nach. */
  requestClose(tab) {
    if (this.isTest) return this.forceClose(tab);
    tab.view.webContents.send('app:closeRequested');
  }

  /** Antwort des Tabs: darf schließen. */
  confirmClose(tab) {
    const host = tab.host;
    this.forceClose(tab);
    if (host?.closeQueue) host.closeNext();
  }

  /** Antwort des Tabs: Schließen abgebrochen. */
  cancelClose(tab) {
    if (tab.host) tab.host.closeQueue = null;
    this.onCloseCancelled?.();
  }

  /** Alle Fenster schließen (z. B. für ein Update); jeder Tab fragt bei ungespeicherten Änderungen nach. */
  closeAllWindows() {
    for (const h of [...this.hosts]) {
      if (!h.win.isDestroyed()) h.win.close();
    }
  }

  forceClose(tab) {
    tab.host?.remove(tab);
    this.dropTab(tab);
  }

  dropTab(tab, windowGone = false) {
    this.tabs.delete(tab.wcId);
    const wc = tab.view.webContents;
    if (!wc.isDestroyed()) wc.close();
    if (windowGone) tab.host = null;
  }

  setTitle(tab, title) {
    tab.title = String(title || APP);
    if (tab.host?.active === tab) tab.host.win.setTitle(tab.title);
    tab.host?.sendState();
  }

  /** Tab in ein Fenster verschieben (gleiches Fenster = umsortieren). */
  moveTab(tab, host, index) {
    const from = tab.host;
    if (!from || !host || host.win.isDestroyed()) return;
    if (from === host) {
      const i = host.tabs.indexOf(tab);
      host.tabs.splice(i, 1);
      host.tabs.splice(index > i ? index - 1 : index, 0, tab);
      host.activate(tab);
      return;
    }
    from.remove(tab);
    host.add(tab, { index, activate: true });
    focusWin(host.win);
  }

  /** Tab in ein neues Fenster lösen; screen = Mausposition beim Loslassen. */
  detach(tab, screen) {
    const from = tab.host;
    if (!from || from.tabs.length < 2) return null;
    const [width, height] = from.win.getSize();
    const host = new Host(this, { width, height, x: (screen?.x ?? 100) - 120, y: (screen?.y ?? 100) - 16 });
    from.remove(tab);
    host.add(tab);
    focusWin(host.win);
    return host;
  }

  // --- Ziehen aus der Tableiste ---
  dragStart(stripWc, id) {
    const host = this.strips.get(stripWc.id);
    const tab = host?.tabs.find((t) => t.id === id);
    this.dragging = tab ? { tab, dropped: false } : null;
  }

  drop(stripWc, index) {
    const host = this.strips.get(stripWc.id);
    const d = this.dragging;
    if (!d || !host) return;
    d.dropped = true;
    this.moveTab(d.tab, host, index);
  }

  dragEnd(effect, screen) {
    // Die Ablage im Zielfenster kommt aus einem anderen Prozess und kann knapp später eintreffen.
    const d = this.dragging;
    setTimeout(() => {
      if (this.dragging === d) this.dragging = null;
      if (!d || d.dropped || effect !== 'none') return;
      this.detach(d.tab, screen);
    }, 150);
  }
}

function samePath(a, b) {
  const n = (p) => path.resolve(p).replace(/\\/g, '/');
  return process.platform === 'win32' ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b);
}

function focusWin(win) {
  if (win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.focus();
}

module.exports = { TabManager, STRIP_H };
