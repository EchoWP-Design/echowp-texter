'use strict';
// EchoWP-Texter – Hauptprozess: Fenster, Dateien, PDF-Operationen, KI.

const { app, ipcMain, dialog, shell, safeStorage, nativeTheme, nativeImage, Menu } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { EngineHost } = require('./engine/host.cjs');
const updates = require('./updates.cjs');
const { spawn } = require('node:child_process');
const { Settings } = require('./settings.cjs');
const { Ai } = require('./ai.cjs');
const { TabManager } = require('./tabs.cjs');
const printing = require('./print.cjs');

const isTest = process.env.ECHOWP_TEST === '1';
if (process.env.ECHOWP_USERDATA) app.setPath('userData', process.env.ECHOWP_USERDATA);

let settings;
let ai;
/** PDF-Engine im Hilfsprozess (PDFium, Signatur, Texterkennung, Vergleich, Export) – siehe engine/host.cjs. */
let engine;
const tabs = new TabManager({ isTest });
if (isTest) global.__echoTabs = tabs;

// Nur eine Programminstanz: weitere Aufrufe (Doppelklick auf PDF) öffnen einen neuen Tab im zuletzt benutzten Fenster.
if (!isTest && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv, cwd) => {
    if (!app.isReady()) return;
    const files = pdfArgs(argv.slice(1), cwd);
    if (files.length) files.forEach((f) => tabs.openTab(f));
    else {
      const h = tabs.lastHost;
      if (h && !h.win.isDestroyed()) {
        if (h.win.isMinimized()) h.win.restore();
        h.win.focus();
      } else tabs.newWindow();
    }
  });
}

function pdfArgs(args, cwd = process.cwd()) {
  return args
    .filter((a) => !a.startsWith('-') && /\.pdf$/i.test(a))
    .map((a) => path.resolve(cwd, a))
    .filter((a) => fs.existsSync(a));
}

function senderWin(e) {
  return tabs.winOf(e.sender);
}

function readPdf(file) {
  const bytes = fs.readFileSync(file);
  settings.addRecent(file);
  return { path: file, name: path.basename(file), bytes };
}

const PDF_FILTER = [{ name: 'PDF-Dokumente', extensions: ['pdf'] }];
const IMG_FILTER = [{ name: 'Bilder', extensions: ['png', 'jpg', 'jpeg'] }];

// Erlaubte PDF-Operationen aus dem Renderer (Whitelist).
const OPS = [
  'info', 'setMetadata', 'rotatePages', 'deletePages', 'insertBlankPage', 'movePages', 'insertFrom',
  'merge', 'extractPages', 'split', 'redact', 'addText', 'replaceText', 'addImage', 'flatten',
  'encrypt', 'decrypt', 'extractText', 'imagesToPdf', 'parseRange', 'newDocument',
  'listAnnotations', 'deleteAnnotation', 'setAnnotationText', 'getOutline', 'setOutline', 'verifySignatures',
  'listTextBlocks', 'editTextBlock', 'listFormFields', 'addFormField', 'removeFormField', 'fillFormFields',
];
// Zeitgrenzen (ohne Rückmeldung): Abfragen beim Anklicken kürzer, Texterkennung länger.
const OP_IDLE_MS = { listTextBlocks: 30000, listFormFields: 30000, listAnnotations: 30000, getOutline: 30000, info: 30000 };
const OCR_IDLE_MS = 300000;
const CERT_FILTER = [{ name: 'Zertifikat (PFX/P12)', extensions: ['pfx', 'p12'] }];

function certStatus() {
  const file = settings.data.certPath;
  return { path: file || '', name: file ? path.basename(file) : '', exists: !!file && fs.existsSync(file) };
}

/** Dokument, das ein neuer Tab ohne Datei zeigen soll (z. B. Vergleichsergebnis). Nur einmal abholbar. */
function takePendingDoc(wc) {
  const t = tabs.tabOf(wc);
  if (!t?.pendingDoc) return null;
  const d = t.pendingDoc;
  t.pendingDoc = null;
  return d;
}

const safeName = (s, fallback = 'Dokument') => String(s || '').replace(/\.pdf$/i, '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || fallback;

function registerIpc() {
  ipcMain.handle('app:info', (e) => ({
    version: app.getVersion(),
    platform: process.platform,
    file: tabs.tabOf(e.sender)?.file || null,
    doc: takePendingDoc(e.sender),
    settings: settings.publicView(),
    darkSystem: nativeTheme.shouldUseDarkColors,
    test: isTest,
    updateCheck: !isTest || !!process.env.ECHOWP_UPDATE_URL,
    updated: takeUpdatedFlag(),
    update: updateState(),
  }));
  ipcMain.handle('app:confirmClose', (e) => {
    const t = tabs.tabOf(e.sender);
    if (t) tabs.confirmClose(t);
  });
  ipcMain.handle('app:cancelClose', (e) => {
    const t = tabs.tabOf(e.sender);
    if (t) tabs.cancelClose(t);
  });
  ipcMain.handle('app:newWindow', (_e, file) => {
    tabs.newWindow(file && fs.existsSync(file) ? file : null);
  });
  ipcMain.handle('app:openTab', (e, file) => {
    const t = tabs.tabOf(e.sender);
    tabs.openTab(file && fs.existsSync(file) ? file : null, t?.host);
  });
  ipcMain.handle('app:setTitle', (e, t) => {
    const tab = tabs.tabOf(e.sender);
    if (tab) tabs.setTitle(tab, t);
  });

  // Tableiste
  const stripHost = (e) => tabs.strips.get(e.sender.id);
  const tabById = (host, id) => host?.tabs.find((t) => t.id === id);
  ipcMain.handle('tabs:select', (e, id) => {
    const h = stripHost(e);
    const t = tabById(h, id);
    if (t) h.activate(t);
  });
  ipcMain.handle('tabs:close', (e, id) => {
    const t = tabById(stripHost(e), id);
    if (t) tabs.requestClose(t);
  });
  ipcMain.handle('tabs:add', (e) => {
    const h = stripHost(e);
    if (h) h.add(tabs.createTab());
  });
  ipcMain.handle('tabs:dragStart', (e, id) => tabs.dragStart(e.sender, id));
  ipcMain.handle('tabs:drop', (e, index) => tabs.drop(e.sender, Number(index) || 0));
  ipcMain.handle('tabs:dragEnd', (_e, effect, x, y) => tabs.dragEnd(String(effect), { x: Number(x), y: Number(y) }));
  ipcMain.handle('app:openDefaultApps', () => shell.openExternal('ms-settings:defaultapps'));
  ipcMain.handle('app:openExternal', (_e, url) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
  });
  ipcMain.handle('app:showInFolder', (_e, file) => file && shell.showItemInFolder(file));
  ipcMain.handle('app:toggleFullscreen', (e) => {
    const w = senderWin(e);
    w?.setFullScreen(!w.isFullScreen());
  });

  ipcMain.handle('file:open', async (e) => {
    const r = await dialog.showOpenDialog(senderWin(e), { title: 'PDF öffnen', filters: PDF_FILTER, properties: ['openFile'] });
    if (r.canceled || !r.filePaths[0]) return null;
    return readPdf(r.filePaths[0]);
  });
  ipcMain.handle('file:read', (_e, file) => readPdf(file));
  ipcMain.handle('file:pickPdfs', async (e, multi = true) => {
    const r = await dialog.showOpenDialog(senderWin(e), {
      title: 'PDF auswählen',
      filters: PDF_FILTER,
      properties: multi ? ['openFile', 'multiSelections'] : ['openFile'],
    });
    if (r.canceled) return [];
    return r.filePaths.map((f) => ({ path: f, name: path.basename(f), bytes: fs.readFileSync(f) }));
  });
  ipcMain.handle('file:pickImages', async (e) => {
    const r = await dialog.showOpenDialog(senderWin(e), { title: 'Bilder auswählen', filters: IMG_FILTER, properties: ['openFile', 'multiSelections'] });
    if (r.canceled) return [];
    return r.filePaths.map((f) => ({ path: f, name: path.basename(f), bytes: fs.readFileSync(f) }));
  });
  ipcMain.handle('file:save', (_e, file, bytes) => {
    const tmp = `${file}.echowp-tmp`;
    fs.writeFileSync(tmp, Buffer.from(bytes));
    fs.renameSync(tmp, file);
    settings.addRecent(file);
    return { path: file, name: path.basename(file) };
  });
  ipcMain.handle('file:saveAs', async (e, defaultName, bytes, title = 'Speichern unter') => {
    const r = await dialog.showSaveDialog(senderWin(e), { title, defaultPath: defaultName, filters: PDF_FILTER });
    if (r.canceled || !r.filePath) return null;
    const file = /\.pdf$/i.test(r.filePath) ? r.filePath : `${r.filePath}.pdf`;
    fs.writeFileSync(file, Buffer.from(bytes));
    settings.addRecent(file);
    return { path: file, name: path.basename(file) };
  });
  ipcMain.handle('file:saveMany', async (e, baseName, parts) => {
    const r = await dialog.showOpenDialog(senderWin(e), { title: 'Zielordner wählen', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    const dir = r.filePaths[0];
    const written = parts.map((p) => {
      const f = path.join(dir, `${baseName}_${p.suffix}.pdf`);
      fs.writeFileSync(f, Buffer.from(p.bytes));
      return f;
    });
    shell.openPath(dir);
    return written;
  });
  ipcMain.handle('file:saveText', async (e, defaultName, text) => {
    const r = await dialog.showSaveDialog(senderWin(e), { defaultPath: defaultName, filters: [{ name: 'Text', extensions: ['txt', 'md'] }] });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, text, 'utf8');
    return r.filePath;
  });

  ipcMain.handle('pdf:op', async (_e, name, args, password) => {
    if (!OPS.includes(name)) throw new Error(`Unbekannte Operation: ${name}`);
    try {
      const result = await engine.call('op', name, args || [], { password: password || '', idleMs: OP_IDLE_MS[name] });
      return { ok: true, result };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code };
    }
  });

  // ---------- Digitale Signatur ----------
  ipcMain.handle('sign:status', () => certStatus());
  ipcMain.handle('sign:pickCert', async (e) => {
    const r = await dialog.showOpenDialog(senderWin(e), { title: 'Zertifikat auswählen', filters: CERT_FILTER, properties: ['openFile'] });
    if (r.canceled || !r.filePaths[0]) return null;
    settings.setCertPath(r.filePaths[0]);
    return certStatus();
  });
  ipcMain.handle('sign:certInfo', async (_e, password) => {
    const st = certStatus();
    if (!st.exists) return { ok: false, error: 'Kein Zertifikat ausgewählt oder Datei nicht gefunden.' };
    try {
      return { ok: true, info: await engine.call('sign', 'p12Info', [fs.readFileSync(st.path), password]) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('sign:create', async (e, { name, email, password }) => {
    let pfx;
    try {
      pfx = await engine.call('sign', 'createSelfSigned', [{ name, email, password }]);
    } catch (err) {
      return { ok: false, error: err.message };
    }
    const r = await dialog.showSaveDialog(senderWin(e), {
      title: 'Eigenes Zertifikat speichern',
      defaultPath: path.join(app.getPath('documents'), `${String(name).replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'Zertifikat'}.pfx`),
      filters: CERT_FILTER,
    });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    const file = /\.(pfx|p12)$/i.test(r.filePath) ? r.filePath : `${r.filePath}.pfx`;
    fs.writeFileSync(file, pfx);
    settings.setCertPath(file);
    return { ok: true, ...certStatus() };
  });
  ipcMain.handle('sign:sign', async (_e, bytes, opts) => {
    const st = certStatus();
    if (!st.exists) return { ok: false, error: 'Kein Zertifikat ausgewählt oder Datei nicht gefunden.' };
    try {
      const out = await engine.call('sign', 'signPdf', [bytes, { ...opts, p12: fs.readFileSync(st.path) }]);
      settings.update({ signReason: opts.reason || '', signLocation: opts.location || '' });
      return { ok: true, result: out };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // ---------- Texterkennung ----------
  ipcMain.handle('ocr:run', async (e, bytes, opts, password) => {
    const wc = e.sender;
    try {
      const result = await engine.call('ocr', 'ocrPdf', [bytes, opts || {}], {
        password: password || '',
        idleMs: OCR_IDLE_MS,
        onEvent: (p) => {
          if (!wc.isDestroyed()) wc.send('ocr:progress', p);
        },
      });
      return { ok: true, result };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // ---------- Vergleichen ----------
  ipcMain.handle('compare:run', async (e, oldBytes, newBytes, opts = {}) => {
    try {
      const r = await engine.call('compare', 'compareDocs', [
        oldBytes,
        newBytes,
        {
          oldName: String(opts.oldName || 'Alt'),
          newName: String(opts.newName || 'Neu'),
          oldPassword: opts.oldPassword || undefined,
          newPassword: opts.newPassword || undefined,
        },
      ]);
      const t = tabs.tabOf(e.sender);
      tabs.openBytes(r.bytes, `Vergleich ${safeName(opts.oldName, 'Alt')} - ${safeName(opts.newName, 'Neu')}.pdf`, t?.host);
      return { ok: true, stats: r.stats, changes: r.changes.slice(0, 50) };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code };
    }
  });

  // ---------- Export ----------
  ipcMain.handle('export:images', async (e, bytes, opts = {}, password) => {
    const r = await dialog.showOpenDialog(senderWin(e), { title: 'Zielordner für die Bilder', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    const dir = r.filePaths[0];
    const jpeg = opts.format === 'jpeg';
    const base = safeName(opts.baseName);
    const wc = e.sender;
    const written = [];
    try {
      const total = (opts.pages && opts.pages.length) || 0;
      await engine.call('export', 'renderPages', [bytes, { pages: opts.pages, dpi: opts.dpi, png: !jpeg }], {
        password: password || '',
        // Jede fertige Seite kommt als Ereignis aus dem Hilfsprozess und wird hier gespeichert
        onEvent: (p) => {
          const file = path.join(dir, `${base}_Seite-${String(p.index + 1).padStart(3, '0')}.${jpeg ? 'jpg' : 'png'}`);
          const data = jpeg
            ? nativeImage
                .createFromBitmap(Buffer.from(p.bgra.buffer, p.bgra.byteOffset, p.bgra.byteLength), { width: p.width, height: p.height })
                .toJPEG(Math.max(30, Math.min(100, Number(opts.quality) || 90)))
            : p.png;
          fs.writeFileSync(file, data);
          written.push(file);
          if (!wc.isDestroyed()) wc.send('export:progress', { done: written.length, total });
        },
      });
      if (written[0]) shell.showItemInFolder(written[0]);
      return { ok: true, count: written.length, dir };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('export:docx', async (e, bytes, name, password) => {
    const r = await dialog.showSaveDialog(senderWin(e), {
      title: 'Als Word-Dokument speichern',
      defaultPath: `${safeName(name)}.docx`,
      filters: [{ name: 'Word-Dokument', extensions: ['docx'] }],
    });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    const file = /\.docx$/i.test(r.filePath) ? r.filePath : `${r.filePath}.docx`;
    try {
      const data = await engine.call('export', 'toDocx', [bytes, { title: safeName(name) }], { password: password || '' });
      fs.writeFileSync(file, data);
      return { ok: true, path: file, name: path.basename(file) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('export:openFile', (_e, file) => {
    if (file && /\.(docx|png|jpe?g)$/i.test(file) && fs.existsSync(file)) shell.openPath(file);
  });

  // ---------- Updates ----------
  ipcMain.handle('updates:check', (_e, manual) => checkUpdate(!!manual));
  ipcMain.handle('updates:state', () => updateState());
  ipcMain.handle('updates:install', () => installUpdate());
  ipcMain.handle('updates:open', (_e, url) => shell.openExternal(updates.safeUrl(url)));

  ipcMain.handle('settings:get', () => settings.publicView());
  ipcMain.handle('settings:set', (_e, patch) => {
    const v = settings.update(patch || {});
    if ('theme' in (patch || {})) nativeTheme.themeSource = themeSource(v.theme);
    if ('skippedVersion' in (patch || {})) broadcastUpdate();
    return v;
  });
  ipcMain.handle('settings:setApiKey', async (_e, key) => {
    settings.setApiKey(key);
    if (!key) return { ok: true };
    return ai.test();
  });
  ipcMain.handle('settings:clearRecent', () => {
    settings.data.recent = [];
    settings.save();
  });

  ipcMain.handle('ai:run', async (e, req) => {
    const wc = e.sender;
    return ai.run(req, (t) => {
      if (!wc.isDestroyed()) wc.send('ai:chunk', req.id, t);
    });
  });
  ipcMain.handle('ai:cancel', (_e, id) => ai.cancel(id));
  ipcMain.handle('ai:formFill', (_e, req) => ai.formFill(req));
  ipcMain.handle('settings:getFormProfile', () => settings.getFormProfile());
  ipcMain.handle('settings:setFormProfile', (_e, text) => {
    try {
      settings.setFormProfile(text);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
}

// ---------- Updates (Ablauf wie EchoWP-Mail) ----------
// Ein gemeinsamer Zustand für alle Fenster/Tabs: geprüft wird höchstens alle 10 Minuten,
// geladen wird nur einmal. Danach: alle Fenster schließen (fragt bei ungespeicherten
// Änderungen nach), Setup still starten – es startet EchoWP-Texter neu.
const upd = { info: null, checkedAt: 0, checking: null, phase: 'idle', progress: null, error: null, file: null, quitting: false };
const UPDATE_DRYRUN = isTest && process.env.ECHOWP_UPDATE_DRYRUN === '1';
let updatedFlag = process.argv.includes('--updated');

function takeUpdatedFlag() {
  const v = updatedFlag;
  updatedFlag = false;
  return v;
}

/** Wurde über das Setup installiert (nicht aus dem Quellordner gestartet)? Nur dann kann die App sich selbst aktualisieren. */
function canSelfUpdate() {
  if (UPDATE_DRYRUN) return true;
  if (process.platform !== 'win32' || !app.isPackaged) return false;
  return fs.existsSync(path.join(path.dirname(process.execPath), 'Uninstall EchoWP-Texter.exe'));
}

function updateState() {
  const i = upd.info;
  return {
    current: app.getVersion(),
    available: !!i,
    version: i?.version || null,
    notes: i?.notes || '',
    url: i?.url || null,
    phase: upd.phase,
    progress: upd.progress,
    error: upd.error,
    inApp: canSelfUpdate(),
    skipped: settings?.data.skippedVersion || '',
  };
}

function broadcastUpdate() {
  const s = updateState();
  for (const t of tabs.tabs.values()) {
    const wc = t.view.webContents;
    if (!wc.isDestroyed()) wc.send('updates:state', s);
  }
}

async function checkUpdate(manual) {
  if (upd.checking) return upd.checking;
  // Viele Tabs fragen beim Start alle nach – GitHub nur einmal fragen
  if (!manual && upd.checkedAt && Date.now() - upd.checkedAt < 10 * 60 * 1000 && upd.lastResult) return upd.lastResult;
  upd.checking = (async () => {
    const r = await updates.checkForUpdate(app.getVersion());
    if (r.ok) {
      upd.checkedAt = Date.now();
      upd.lastResult = r;
      const before = upd.info?.version;
      upd.info = r.available ? r : null;
      if (upd.info?.version !== before) {
        upd.file = null;
        if (upd.phase !== 'downloading') upd.phase = 'idle';
        upd.error = null;
      }
      broadcastUpdate();
    }
    return r;
  })();
  try {
    return await upd.checking;
  } finally {
    upd.checking = null;
  }
}

async function installUpdate() {
  const r = upd.info;
  if (!r) return { ok: false, error: 'Keine neue Version bekannt.' };
  if (!canSelfUpdate()) {
    // Aus dem Quellordner gestartet oder kein Windows: Download-Seite im Browser
    shell.openExternal(updates.safeUrl(r.download || r.url));
    return { ok: true, browser: true };
  }
  if (upd.phase === 'downloading' || upd.phase === 'installing') return { ok: true };
  upd.error = null;
  if (!upd.file || !fs.existsSync(upd.file)) {
    upd.phase = 'downloading';
    upd.progress = 0;
    broadcastUpdate();
    try {
      upd.file = await updates.download(r.asset, path.join(app.getPath('temp'), 'EchoWP-Texter-Update'), {
        onProgress: (p) => {
          upd.progress = p;
          broadcastUpdate();
        },
      });
    } catch (err) {
      upd.phase = 'idle';
      upd.progress = null;
      upd.error = err.message;
      broadcastUpdate();
      return { ok: false, error: err.message };
    }
  }
  upd.phase = 'installing';
  upd.progress = null;
  broadcastUpdate();
  if (UPDATE_DRYRUN) {
    // Tests: nicht wirklich installieren, nur festhalten, dass es losginge
    fs.writeFileSync(`${upd.file}.start`, updates.INSTALL_ARGS.join(' '));
    return { ok: true };
  }
  upd.quitting = true;
  tabs.closeAllWindows();
  return { ok: true };
}

/** Schließen wurde abgebrochen (ungespeichertes Dokument): Update bleibt geladen und wartet. */
tabs.onCloseCancelled = () => {
  if (!upd.quitting) return;
  upd.quitting = false;
  upd.phase = 'ready';
  broadcastUpdate();
};

function startInstaller() {
  if (!upd.quitting || !upd.file || !fs.existsSync(upd.file)) return;
  upd.quitting = false;
  try {
    spawn(upd.file, updates.INSTALL_ARGS, { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  } catch (err) {
    console.error('Setup ließ sich nicht starten:', err.message);
  }
}

function themeSource(t) {
  return t === 'hell' ? 'light' : t === 'dunkel' ? 'dark' : 'system';
}

app.whenReady().then(() => {
  settings = new Settings(app.getPath('userData'), safeStorage);
  engine = new EngineHost({ ocrDir: path.join(app.getPath('userData'), 'tessdata') });
  if (isTest) global.__echoEngine = engine;
  nativeTheme.themeSource = themeSource(settings.data.theme);
  ai = new Ai(
    () => settings.getApiKey(),
    () => ({ model: settings.data.aiModel, effort: settings.data.aiEffort }),
  );
  Menu.setApplicationMenu(null);
  registerIpc();
  printing.register(ipcMain, { isTest, userData: app.getPath('userData') });
  const files = pdfArgs(process.argv.slice(app.isPackaged ? 1 : 2));
  if (process.env.ECHOWP_OPEN) files.push(process.env.ECHOWP_OPEN);
  if (files.length) {
    const first = tabs.newWindow(files[0]);
    files.slice(1).forEach((f) => tabs.openTab(f, first.host));
  } else tabs.newWindow();
});

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => {
  engine?.shutdown();
  startInstaller();
});
