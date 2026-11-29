'use strict';
// Brücke für die Tableiste.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tabs', {
  onState: (fn) => ipcRenderer.on('tabs:state', (_e, s) => fn(s)),
  select: (id) => ipcRenderer.invoke('tabs:select', id),
  close: (id) => ipcRenderer.invoke('tabs:close', id),
  add: () => ipcRenderer.invoke('tabs:add'),
  dragStart: (id) => ipcRenderer.invoke('tabs:dragStart', id),
  drop: (index) => ipcRenderer.invoke('tabs:drop', index),
  dragEnd: (effect, x, y) => ipcRenderer.invoke('tabs:dragEnd', effect, x, y),
});
