'use strict';
// EchoWP-Texter – Hauptprozess: Fenster, Dateien, PDF-Operationen, KI.

const { app, ipcMain, dialog, shell, safeStorage, nativeTheme, nativeImage, Menu } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const ops = require('./engine/ops.cjs');
const structure = require('./engine/structure.cjs');
const sign = require('./engine/sign.cjs');
const ocr = require('./engine/ocr.cjs');
const textedit = require('./engine/textedit.cjs');
const forms = require('./engine/forms.cjs');
const compare = require('./engine/compare.cjs');
const exporter = require('./engine/export.cjs');
const { checkForUpdate, safeUrl } = require('./updates.cjs');
const { Settings } = require('./settings.cjs');
const { Ai } = require('./ai.cjs');
const { TabManager } = require('./tabs.cjs');

const isTest = process.env.ECHOWP_TEST === '1';
if (process.env.ECHOWP_USERDATA) app.setPath('userData', process.env.ECHOWP_USERDATA);

let settings;
let ai;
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
const ENGINE = {
  ...ops,
  ...structure,
  verifySignatures: sign.verifySignatures,
  listTextBlocks: textedit.listTextBlocks,
  editTextBlock: textedit.editTextBlock,
  ...forms,
};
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
    const fn = ENGINE[name];
    try {
      const result = await ops.withPassword(password || '', () => fn(...(args || [])));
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
  ipcMain.handle('sign:certInfo', (_e, password) => {
    const st = certStatus();
    if (!st.exists) return { ok: false, error: 'Kein Zertifikat ausgewählt oder Datei nicht gefunden.' };
    try {
      return { ok: true, info: sign.p12Info(fs.readFileSync(st.path), password) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('sign:create', async (e, { name, email, password }) => {
    let pfx;
    try {
      pfx = sign.createSelfSigned({ name, email, password });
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
      const out = await sign.signPdf(bytes, { ...opts, p12: fs.readFileSync(st.path) });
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
      const result = await ops.withPassword(password || '', () =>
        ocr.ocrPdf(bytes, opts || {}, (p) => {
          if (!wc.isDestroyed()) wc.send('ocr:progress', p);
        }),
      );
      return { ok: true, result };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // ---------- Vergleichen ----------
  ipcMain.handle('compare:run', async (e, oldBytes, newBytes, opts = {}) => {
    try {
      const r = await compare.compareDocs(oldBytes, newBytes, {
        oldName: String(opts.oldName || 'Alt'),
        newName: String(opts.newName || 'Neu'),
        oldPassword: opts.oldPassword || undefined,
        newPassword: opts.newPassword || undefined,
      });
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
      await ops.withPassword(password || '', () =>
        exporter.renderPages(bytes, { pages: opts.pages, dpi: opts.dpi, png: !jpeg }, (p) => {
          const file = path.join(dir, `${base}_Seite-${String(p.index + 1).padStart(3, '0')}.${jpeg ? 'jpg' : 'png'}`);
          const data = jpeg
            ? nativeImage.createFromBitmap(p.bgra, { width: p.width, height: p.height }).toJPEG(Math.max(30, Math.min(100, Number(opts.quality) || 90)))
            : p.png;
          fs.writeFileSync(file, data);
          written.push(file);
          if (!wc.isDestroyed()) wc.send('export:progress', { done: written.length, total });
        }),
      );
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
      const data = await ops.withPassword(password || '', () => exporter.toDocx(bytes, { title: safeName(name) }));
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
  ipcMain.handle('updates:check', () => checkForUpdate(app.getVersion()));
  ipcMain.handle('updates:open', (_e, url) => shell.openExternal(safeUrl(url)));

  ipcMain.handle('settings:get', () => settings.publicView());
  ipcMain.handle('settings:set', (_e, patch) => {
    const v = settings.update(patch || {});
    if ('theme' in (patch || {})) nativeTheme.themeSource = themeSource(v.theme);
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

function themeSource(t) {
  return t === 'hell' ? 'light' : t === 'dunkel' ? 'dark' : 'system';
}

app.whenReady().then(() => {
  settings = new Settings(app.getPath('userData'), safeStorage);
  ocr.setDataDir(path.join(app.getPath('userData'), 'tessdata'));
  nativeTheme.themeSource = themeSource(settings.data.theme);
  ai = new Ai(
    () => settings.getApiKey(),
    () => ({ model: settings.data.aiModel, effort: settings.data.aiEffort }),
  );
  Menu.setApplicationMenu(null);
  registerIpc();
  const files = pdfArgs(process.argv.slice(app.isPackaged ? 1 : 2));
  if (process.env.ECHOWP_OPEN) files.push(process.env.ECHOWP_OPEN);
  if (files.length) {
    const first = tabs.newWindow(files[0]);
    files.slice(1).forEach((f) => tabs.openTab(f, first.host));
  } else tabs.newWindow();
});

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => {
  ocr.shutdown();
});
