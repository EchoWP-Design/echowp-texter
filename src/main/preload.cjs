'use strict';
// Brücke zwischen Oberfläche und Hauptprozess. Nur diese Funktionen sind im Fenster sichtbar.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (ch, ...a) => ipcRenderer.invoke(ch, ...a);

contextBridge.exposeInMainWorld('echo', {
  appInfo: () => invoke('app:info'),
  confirmClose: () => invoke('app:confirmClose'),
  cancelClose: () => invoke('app:cancelClose'),
  newWindow: (file) => invoke('app:newWindow', file),
  openTab: (file) => invoke('app:openTab', file),
  setTitle: (t) => invoke('app:setTitle', t),
  openDefaultApps: () => invoke('app:openDefaultApps'),
  openExternal: (u) => invoke('app:openExternal', u),
  showInFolder: (f) => invoke('app:showInFolder', f),
  toggleFullscreen: () => invoke('app:toggleFullscreen'),
  onCloseRequested: (fn) => ipcRenderer.on('app:closeRequested', () => fn()),

  openDialog: () => invoke('file:open'),
  readFile: (f) => invoke('file:read', f),
  pickPdfs: (multi) => invoke('file:pickPdfs', multi),
  pickImages: () => invoke('file:pickImages'),
  save: (f, bytes) => invoke('file:save', f, bytes),
  saveAs: (name, bytes, title) => invoke('file:saveAs', name, bytes, title),
  saveMany: (base, parts) => invoke('file:saveMany', base, parts),
  saveText: (name, text) => invoke('file:saveText', name, text),
  pathForFile: (file) => webUtils.getPathForFile(file),

  printers: () => invoke('print:printers'),
  printRun: (o) => invoke('print:run', o),

  op: (name, args, password) => invoke('pdf:op', name, args, password),

  signStatus: () => invoke('sign:status'),
  pickCert: () => invoke('sign:pickCert'),
  certInfo: (pw) => invoke('sign:certInfo', pw),
  createCert: (o) => invoke('sign:create', o),
  signPdf: (bytes, o) => invoke('sign:sign', bytes, o),

  ocr: (bytes, o, pw) => invoke('ocr:run', bytes, o, pw),
  onOcrProgress: (fn) => ipcRenderer.on('ocr:progress', (_e, p) => fn(p)),

  compare: (oldBytes, newBytes, o) => invoke('compare:run', oldBytes, newBytes, o),
  exportImages: (bytes, o, pw) => invoke('export:images', bytes, o, pw),
  exportDocx: (bytes, name, pw) => invoke('export:docx', bytes, name, pw),
  openExported: (file) => invoke('export:openFile', file),
  onExportProgress: (fn) => ipcRenderer.on('export:progress', (_e, p) => fn(p)),
  aiFormFill: (req) => invoke('ai:formFill', req),
  getFormProfile: () => invoke('settings:getFormProfile'),
  setFormProfile: (t) => invoke('settings:setFormProfile', t),

  checkUpdate: (manual) => invoke('updates:check', !!manual),
  updateState: () => invoke('updates:state'),
  installUpdate: () => invoke('updates:install'),
  onUpdateState: (fn) => ipcRenderer.on('updates:state', (_e, s) => fn(s)),
  openUpdate: (url) => invoke('updates:open', url),

  getSettings: () => invoke('settings:get'),
  setSettings: (p) => invoke('settings:set', p),
  setApiKey: (k) => invoke('settings:setApiKey', k),
  clearRecent: () => invoke('settings:clearRecent'),

  aiRun: (req) => invoke('ai:run', req),
  aiCancel: (id) => invoke('ai:cancel', id),
  onAiChunk: (fn) => ipcRenderer.on('ai:chunk', (_e, id, t) => fn(id, t)),
});
