// EchoWP-Texter – Oberfläche.
import * as pdfjsLib from 'pdfjs-dist';
import { EventBus, PDFViewer, PDFLinkService, PDFFindController, ScrollMode, SpreadMode } from 'pdfjs-dist/web/pdf_viewer.mjs';
import { icon, logo } from './icons.js';
import { form, confirm, askSave, toast, busy, esc } from './dialogs.js';
import { buildRibbon, setActive, setEnabled } from './ribbon.js';
import { Thumbs } from './thumbs.js';
import { AiPanel } from './ai-panel.js';
import { drawSignature } from './signature.js';
import { printDialog } from './print.js';
import { OutlinePanel, CommentsPanel } from './panels.js';
import { initPhase3 } from './phase3.js';

const { AnnotationEditorType, AnnotationEditorParamsType, AnnotationMode } = pdfjsLib;
pdfjsLib.GlobalWorkerOptions.workerSrc = './pdfjs/pdf.worker.mjs';

const $ = (s) => document.querySelector(s);
const echo = window.echo;

// ---------- Zustand ----------
const state = {
  bytes: null, // Uint8Array der zuletzt geladenen Fassung
  name: '',
  path: null,
  password: '',
  dirty: false,
  pdf: null,
  undo: [],
  redo: [],
  editorUndo: false,
  editorRedo: false,
  tool: 'select',
  redactions: [], // { page, rect:{x,y,width,height} }
  pendingImage: null,
  color: '#E11D48',
  settings: {},
  side: 'pages', // pages | outline | comments
  signatures: [], // Ergebnis der Signaturprüfung des geladenen Dokuments
  signWarned: false,
  update: null,
};
const MAX_UNDO = 25;
let phase3 = null; // siehe initPhase3 weiter unten

// ---------- pdf.js-Anzeige ----------
const container = $('#viewerContainer');
const eventBus = new EventBus();
const linkService = new PDFLinkService({ eventBus, externalLinkTarget: 2 });
const findController = new PDFFindController({ eventBus, linkService });
const viewer = new PDFViewer({
  container,
  viewer: $('#viewer'),
  eventBus,
  linkService,
  findController,
  textLayerMode: 1,
  annotationMode: AnnotationMode.ENABLE_FORMS,
  annotationEditorMode: AnnotationEditorType.NONE,
  annotationEditorHighlightColors: 'gelb=#FFD400,gruen=#53FFBC,blau=#80EBFF,pink=#FFCBE6,rot=#FF4F5F',
  imageResourcesPath: './pdfjs/images/',
  maxCanvasPixels: 2 ** 25,
});
linkService.setViewer(viewer);
const thumbs = new Thumbs($('#thumbs'), {
  onGoto: (i) => (viewer.currentPageNumber = i + 1),
  onMove: (from, to) => runOp('Seiten verschoben', 'movePages', [from, to]),
  onSelect: (n) => ($('#selInfo').textContent = n > 1 ? `${n} ausgewählt` : ''),
});
const aiPanel = new AiPanel($('#aiPanel'), { getDoc: aiDocument, getSelection: selectedText });
const outline = new OutlinePanel($('#outlinePane'), {
  onGoto: (i) => (viewer.currentPageNumber = i + 1),
  onChange: (tree) => runOp('Lesezeichen geändert', 'setOutline', [tree]),
  currentPage: () => viewer.currentPageNumber - 1,
  ask: async (title, value) => (await form({ title, fields: [{ id: 't', label: 'Titel', value }], ok: 'OK' }))?.t?.trim(),
});
const comments = new CommentsPanel($('#commentsPane'), {
  onGoto: (c) => gotoRect(c.page, c.rect),
  onEdit: editComment,
  onDelete: deleteComment,
});

eventBus.on('pagesinit', () => {
  viewer.currentScaleValue = 'auto';
  if (state._restore) {
    const r = state._restore;
    state._restore = null;
    viewer.currentScaleValue = r.scale;
    viewer.currentPageNumber = Math.min(r.page, viewer.pagesCount);
    if (r.top != null) container.scrollTop = r.top;
  }
});
eventBus.on('pagechanging', ({ pageNumber }) => {
  $('#pageNum').value = pageNumber;
  thumbs.setCurrent(pageNumber - 1);
});
eventBus.on('scalechanging', ({ scale, presetValue }) => {
  const sel = $('#zoomSel');
  const v = presetValue || String(scale);
  if ([...sel.options].some((o) => o.value === v)) sel.value = v;
  else {
    const c = sel.querySelector('[value=custom]');
    c.textContent = `${Math.round(scale * 100)} %`;
    c.hidden = false;
    sel.value = 'custom';
  }
  drawRedactions();
});
eventBus.on('pagerendered', () => drawRedactions());
eventBus.on('annotationeditorstateschanged', ({ details }) => {
  state.editorUndo = !!details.hasSomethingToUndo;
  state.editorRedo = !!details.hasSomethingToRedo;
  updateCommands();
});
eventBus.on('updatefindmatchescount', ({ matchesCount }) => showFindCount(matchesCount));
eventBus.on('updatefindcontrolstate', ({ state: st, matchesCount }) => {
  showFindCount(matchesCount);
  if (st === 1) $('#findCount').textContent = 'Nicht gefunden';
});

function showFindCount(mc) {
  if (!mc) return;
  $('#findCount').textContent = mc.total ? `${mc.current} von ${mc.total}` : '';
}

// ---------- Dokument laden ----------
async function loadPdf(bytes, { name, path, password = '', restore = null, keepHistory = false } = {}) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const task = pdfjsLib.getDocument({
    data: data.slice(), // Kopie: pdf.js übergibt den Puffer an den Worker
    password: password || undefined,
    cMapUrl: './pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: './pdfjs/standard_fonts/',
    wasmUrl: './pdfjs/wasm/',
    iccUrl: './pdfjs/iccs/',
    enableXfa: true,
    isEvalSupported: false,
  });
  let usedPassword = password;
  task.onPassword = async (update, reason) => {
    const r = await form({
      title: 'Passwort erforderlich',
      text: reason === 2 ? 'Das Passwort war falsch. Bitte erneut eingeben.' : `„${esc(name || 'Dokument')}“ ist geschützt.`,
      fields: [{ id: 'pw', label: 'Passwort', type: 'password' }],
      ok: 'Öffnen',
    });
    if (!r) {
      task.destroy();
      return;
    }
    usedPassword = r.pw;
    update(r.pw);
  };
  let pdf;
  try {
    pdf = await task.promise;
  } catch (e) {
    if (e?.name === 'PasswordException' || /destroy/i.test(e?.message)) return false;
    toast(`Die Datei kann nicht geöffnet werden: ${e.message}`, 'error', 6000);
    return false;
  }
  const old = state.pdf;
  state.pdf = pdf;
  state.bytes = data;
  state.password = usedPassword || '';
  if (name !== undefined) state.name = name;
  if (path !== undefined) state.path = path;
  if (!keepHistory) {
    state.undo = [];
    state.redo = [];
    state.redactions = [];
  }
  state._restore = restore;
  pdf.annotationStorage.onSetModified = () => setDirty(true);
  viewer.setDocument(pdf);
  linkService.setDocument(pdf);
  thumbs.setDocument(pdf);
  $('#pageTotal').textContent = `/ ${pdf.numPages}`;
  $('#pageNum').max = pdf.numPages;
  document.body.classList.add('has-doc');
  aiPanel.reset();
  if (old && old !== pdf) (old.loadingTask || old).destroy?.();
  updateTitle();
  updateCommands();
  if (!keepHistory) {
    state.signWarned = false;
    scanHint(pdf);
  }
  refreshSide();
  checkSignatures(data);
  return true;
}

async function openFile(file) {
  try {
    const f = file ? await echo.readFile(file) : await echo.openDialog();
    if (!f) return;
    if (state.pdf && (state.dirty || state.path)) {
      // Wie bei Adobe: weitere Dateien als Tab im selben Fenster
      await echo.openTab(f.path);
      return;
    }
    await loadPdf(f.bytes, { name: f.name, path: f.path });
    setDirty(false);
    closeBackstage();
  } catch (e) {
    toast(`Öffnen fehlgeschlagen: ${e.message}`, 'error', 6000);
  }
}

async function openNewBytes(bytes, name) {
  if (state.pdf && (state.dirty || state.path)) {
    const ok = await confirm('Neues Dokument', 'Das aktuelle Dokument wird geschlossen. Fortfahren?', 'Fortfahren');
    if (!ok || !(await maybeSave())) return;
  }
  await loadPdf(bytes, { name, path: null });
  setDirty(true);
  closeBackstage();
}

/** Aktuelle Bytes inkl. Kommentaren und Formularwerten aus pdf.js. */
async function currentBytes() {
  if (!state.pdf) throw new Error('Kein Dokument geöffnet');
  if (viewer.annotationEditorMode !== AnnotationEditorType.NONE && viewer.annotationEditorMode !== AnnotationEditorType.DISABLE) {
    viewer.annotationEditorMode = { mode: AnnotationEditorType.NONE };
    await new Promise((r) => setTimeout(r, 30));
    setTool('select', true);
  }
  if (state.pdf.annotationStorage.size === 0) return state.bytes;
  return new Uint8Array(await state.pdf.saveDocument());
}

/** PDF-Operation im Hauptprozess ausführen und Ergebnis neu laden. */
async function runOp(label, name, args = [], { reload = true, pageAfter = null } = {}) {
  if (!state.pdf) return null;
  if (reload && !(await confirmBreakSignature())) return null;
  return busy(`${label} …`, async () => {
    const before = await currentBytes();
    const res = await echo.op(name, [before, ...args], state.password);
    if (!res.ok) {
      toast(res.error || 'Fehler', 'error', 6000);
      return null;
    }
    if (!reload) return res.result;
    state.undo.push(before);
    if (state.undo.length > MAX_UNDO) state.undo.shift();
    state.redo = [];
    const restore = { page: pageAfter ?? viewer.currentPageNumber, scale: viewer.currentScaleValue, top: pageAfter == null ? container.scrollTop : null };
    await loadPdf(res.result, { restore, keepHistory: true, password: state.password });
    setDirty(true);
    setStatus(label);
    return res.result;
  });
}

async function undo() {
  if (state.editorUndo) return eventBus.dispatch('editingaction', { source: null, name: 'undo' });
  if (!state.undo.length) return;
  state.redo.push(await currentBytes());
  const prev = state.undo.pop();
  await loadPdf(prev, { keepHistory: true, password: state.password, restore: { page: viewer.currentPageNumber, scale: viewer.currentScaleValue } });
  setDirty(true);
  setStatus('Rückgängig');
}

async function redo() {
  if (state.editorRedo) return eventBus.dispatch('editingaction', { source: null, name: 'redo' });
  if (!state.redo.length) return;
  state.undo.push(await currentBytes());
  const next = state.redo.pop();
  await loadPdf(next, { keepHistory: true, password: state.password, restore: { page: viewer.currentPageNumber, scale: viewer.currentScaleValue } });
  setDirty(true);
}

// ---------- Speichern ----------
async function save(asNew = false) {
  if (!state.pdf) return false;
  if (state.redactions.length) {
    const go = await confirm('Offene Schwärzungen', 'Es gibt markierte, aber noch nicht angewendete Schwärzungen. Diese werden nicht gespeichert. Trotzdem speichern?', 'Speichern');
    if (!go) return false;
  }
  try {
    const bytes = await currentBytes();
    let r;
    if (!asNew && state.path) r = await echo.save(state.path, bytes);
    else r = await echo.saveAs(state.name || 'Dokument.pdf', bytes);
    if (!r) return false;
    state.path = r.path;
    state.name = r.name;
    setDirty(false);
    toast(`Gespeichert: ${r.name}`, 'ok');
    return true;
  } catch (e) {
    toast(`Speichern fehlgeschlagen: ${e.message}`, 'error', 8000);
    return false;
  }
}

async function saveCopy() {
  const bytes = await currentBytes();
  const r = await echo.saveAs(state.name.replace(/\.pdf$/i, '') + ' (Kopie).pdf', bytes, 'Kopie speichern');
  if (r) toast(`Kopie gespeichert: ${r.name}`, 'ok');
}

/** true = weiter, false = abbrechen */
async function maybeSave() {
  if (!state.dirty) return true;
  const a = await askSave(state.name || 'Dokument');
  if (a === 'save') return save();
  return a === 'discard';
}

function setDirty(d) {
  state.dirty = d;
  updateTitle();
}

function updateTitle() {
  const t = state.pdf ? `${state.name || 'Unbenannt'}${state.dirty ? ' •' : ''}` : 'Kein Dokument';
  $('#docTitle').textContent = t;
  echo.setTitle(state.pdf ? `${state.name || 'Unbenannt'}${state.dirty ? ' *' : ''} – EchoWP-Texter` : 'EchoWP-Texter');
}

let statusTimer;
function setStatus(msg) {
  $('#statusMsg').textContent = msg;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => ($('#statusMsg').textContent = ''), 4000);
}

// ---------- Werkzeuge ----------
const EDITOR_TOOLS = {
  highlight: AnnotationEditorType.HIGHLIGHT,
  ink: AnnotationEditorType.INK,
  freetext: AnnotationEditorType.FREETEXT,
  stamp: AnnotationEditorType.STAMP,
};
const REGION_TOOLS = ['redact', 'replacetext', 'image', 'signature', 'addtext', 'certsign', 'formfield'];
const HINTS = {
  hand: 'Ziehen zum Verschieben der Ansicht',
  highlight: 'Text mit der Maus überstreichen, um ihn zu markieren',
  ink: 'Mit gedrückter Maustaste zeichnen',
  freetext: 'Auf die Seite klicken und Text tippen',
  stamp: 'Bild auswählen und auf der Seite platzieren',
  redact: 'Bereich aufziehen, der geschwärzt werden soll – danach „Schwärzungen anwenden“',
  replacetext: 'Bereich über dem alten Text aufziehen – er wird entfernt und durch neuen Text ersetzt',
  addtext: 'Auf die Stelle klicken, an der der Text stehen soll',
  image: 'Bereich für das Bild aufziehen (oder klicken)',
  signature: 'Bereich für die Unterschrift aufziehen (oder klicken)',
  certsign: 'Bereich für die digitale Signatur aufziehen (oder klicken)',
  edittext: 'Absatz anklicken und Text direkt ändern (Strg+Enter übernimmt)',
  formfield: 'Bereich für das neue Formularfeld aufziehen (oder klicken)',
};

function setTool(tool, silent = false) {
  if (!state.pdf && tool !== 'select') return;
  state.tool = tool;
  const mode = EDITOR_TOOLS[tool] ?? AnnotationEditorType.NONE;
  if (viewer.annotationEditorMode !== mode) {
    try {
      viewer.annotationEditorMode = { mode };
    } catch (e) {
      console.warn(e);
    }
  }
  if (mode !== AnnotationEditorType.NONE) applyEditorColor();
  container.classList.toggle('tool-hand', tool === 'hand');
  container.classList.toggle('tool-edittext', tool === 'edittext');
  phase3?.onToolChange(tool);
  container.classList.toggle('tool-region', REGION_TOOLS.includes(tool));
  const hint = $('#toolHint');
  hint.textContent = HINTS[tool] ? `${HINTS[tool]}  ·  Esc beendet` : '';
  hint.hidden = !HINTS[tool];
  setActive(tool);
  if (!silent) container.focus({ preventScroll: true });
}

function applyEditorColor() {
  const c = state.color;
  const T = AnnotationEditorParamsType;
  const map = { ink: T.INK_COLOR, freetext: T.FREETEXT_COLOR, highlight: T.HIGHLIGHT_COLOR };
  const type = map[state.tool];
  if (!type) return;
  const value = state.tool === 'highlight' ? highlightColor(c) : c;
  eventBus.dispatch('switchannotationeditorparams', { source: null, type, value });
}

function highlightColor(c) {
  return c.toUpperCase() === '#E11D48' ? '#FFD400' : c;
}

// Hand-Werkzeug
let panStart = null;
container.addEventListener('pointerdown', (e) => {
  if (state.tool !== 'hand' || e.button !== 0) return;
  panStart = { x: e.clientX, y: e.clientY, l: container.scrollLeft, t: container.scrollTop };
  container.setPointerCapture(e.pointerId);
  container.classList.add('panning');
});
container.addEventListener('pointermove', (e) => {
  if (!panStart) return;
  container.scrollLeft = panStart.l - (e.clientX - panStart.x);
  container.scrollTop = panStart.t - (e.clientY - panStart.y);
});
container.addEventListener('pointerup', () => {
  panStart = null;
  container.classList.remove('panning');
});

// Bereichs-Werkzeuge (Schwärzen, Text ersetzen, Bild, Unterschrift, Text einfügen)
let band = null;
container.addEventListener(
  'pointerdown',
  (e) => {
    if (!REGION_TOOLS.includes(state.tool) || e.button !== 0) return;
    const pageDiv = e.target.closest('.page');
    if (!pageDiv) return;
    e.preventDefault();
    e.stopPropagation();
    const r = pageDiv.getBoundingClientRect();
    const el = document.createElement('div');
    el.className = `band band-${state.tool}`;
    pageDiv.append(el);
    band = { pageDiv, el, x0: e.clientX - r.left, y0: e.clientY - r.top, x1: e.clientX - r.left, y1: e.clientY - r.top };
    container.setPointerCapture(e.pointerId);
    drawBand();
  },
  true,
);
container.addEventListener('pointermove', (e) => {
  if (!band) return;
  const r = band.pageDiv.getBoundingClientRect();
  band.x1 = Math.max(0, Math.min(r.width, e.clientX - r.left));
  band.y1 = Math.max(0, Math.min(r.height, e.clientY - r.top));
  drawBand();
});
container.addEventListener('pointerup', async () => {
  if (!band) return;
  const b = band;
  band = null;
  b.el.remove();
  const pageIndex = Number(b.pageDiv.dataset.pageNumber) - 1;
  const pv = viewer.getPageView(pageIndex);
  const scale = pv.viewport.scale;
  const click = Math.abs(b.x1 - b.x0) < 6 && Math.abs(b.y1 - b.y0) < 6;
  const rect = toPdfRect(pv, b.x0, b.y0, b.x1, b.y1);
  const point = { x: rect.x, y: rect.y + rect.height };
  await regionDone(state.tool, pageIndex, rect, point, click, scale);
});

function drawBand() {
  const { el, x0, y0, x1, y1 } = band;
  Object.assign(el.style, { left: `${Math.min(x0, x1)}px`, top: `${Math.min(y0, y1)}px`, width: `${Math.abs(x1 - x0)}px`, height: `${Math.abs(y1 - y0)}px` });
}

/** CSS-Pixel im Seiten-Div → PDF-Rechteck (Punkte, Ursprung unten links). */
function toPdfRect(pv, x0, y0, x1, y1) {
  const [ax, ay] = pv.viewport.convertToPdfPoint(x0, y0);
  const [bx, by] = pv.viewport.convertToPdfPoint(x1, y1);
  return { x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay) };
}

async function regionDone(tool, page, rect, point, click) {
  if (tool === 'formfield') return phase3.createField(page, rect, click);
  if (tool === 'certsign') {
    setTool('select');
    const r = click ? { x: point.x, y: point.y - 60, width: 200, height: 60 } : rect;
    if (r.width < 60 || r.height < 25) return toast('Der Bereich ist zu klein. Bitte etwas größer aufziehen (oder einfach klicken).');
    return certSign({ page, rect: r });
  }
  if (tool === 'redact') {
    if (click) return;
    state.redactions.push({ page, rect });
    drawRedactions();
    updateCommands();
    return;
  }
  if (tool === 'replacetext') {
    if (click) return toast('Bitte einen Bereich über dem Text aufziehen.');
    const r = await form({
      title: 'Text ersetzen',
      text: 'Der alte Inhalt im markierten Bereich wird <b>vollständig entfernt</b> und durch diesen Text ersetzt.',
      fields: [
        { id: 'text', label: 'Neuer Text', type: 'textarea', rows: 3 },
        { id: 'size', label: 'Schriftgröße (pt)', type: 'number', value: Math.max(6, Math.min(36, Math.round(rect.height * 0.7))), min: 4, max: 200 },
        { id: 'color', label: 'Schriftfarbe', type: 'color', value: '#000000' },
        { id: 'bg', label: 'Hintergrund', type: 'color', value: '#FFFFFF' },
      ],
      ok: 'Ersetzen',
    });
    if (!r) return;
    await runOp('Text ersetzt', 'replaceText', [{ page, rect, text: r.text, size: r.size, color: r.color, background: r.bg }]);
    return;
  }
  if (tool === 'addtext') {
    const r = await form({
      title: 'Text einfügen',
      text: 'Der Text wird fest in die Seite geschrieben (kein Kommentar).',
      fields: [
        { id: 'text', label: 'Text', type: 'textarea', rows: 3 },
        { id: 'size', label: 'Schriftgröße (pt)', type: 'number', value: 12, min: 4, max: 200 },
        { id: 'color', label: 'Farbe', type: 'color', value: '#000000' },
      ],
      ok: 'Einfügen',
    });
    if (!r || !r.text.trim()) return;
    await runOp('Text eingefügt', 'addText', [[{ page, x: point.x, y: point.y - r.size, text: r.text, size: r.size, color: r.color }]]);
    return;
  }
  if (tool === 'image' || tool === 'signature') {
    const img = state.pendingImage;
    if (!img) return;
    let { x, y, width, height } = rect;
    const aspect = img.height / img.width;
    if (click) {
      width = tool === 'signature' ? 180 : 200;
      height = width * aspect;
      y = point.y - height;
      x = point.x;
    } else if (height / width > aspect) {
      const h = width * aspect;
      y += (height - h) / 2;
      height = h;
    } else {
      const w = height / aspect;
      x += (width - w) / 2;
      width = w;
    }
    await runOp(tool === 'signature' ? 'Unterschrift eingefügt' : 'Bild eingefügt', 'addImage', [{ page, x, y, width, height, data: img.data }]);
    setTool('select');
  }
}

function drawRedactions() {
  document.querySelectorAll('.redmark').forEach((m) => m.remove());
  if (!state.pdf) return;
  state.redactions.forEach((r, k) => {
    const pv = viewer.getPageView(r.page);
    if (!pv?.div) return;
    const [x1, y1] = pv.viewport.convertToViewportPoint(r.rect.x, r.rect.y);
    const [x2, y2] = pv.viewport.convertToViewportPoint(r.rect.x + r.rect.width, r.rect.y + r.rect.height);
    const m = document.createElement('div');
    m.className = 'redmark';
    m.title = 'Zum Schwärzen markiert (Rechtsklick entfernt)';
    Object.assign(m.style, { left: `${Math.min(x1, x2)}px`, top: `${Math.min(y1, y2)}px`, width: `${Math.abs(x2 - x1)}px`, height: `${Math.abs(y2 - y1)}px` });
    m.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      state.redactions.splice(k, 1);
      drawRedactions();
      updateCommands();
    });
    pv.div.append(m);
  });
}

function selectionToRedactions() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) return toast('Bitte zuerst Text mit der Maus markieren.');
  let n = 0;
  for (let i = 0; i < sel.rangeCount; i++) {
    for (const cr of sel.getRangeAt(i).getClientRects()) {
      const el = document.elementFromPoint(cr.left + cr.width / 2, cr.top + cr.height / 2);
      const pageDiv = el?.closest?.('.page');
      if (!pageDiv || cr.width < 1) continue;
      const pr = pageDiv.getBoundingClientRect();
      const page = Number(pageDiv.dataset.pageNumber) - 1;
      const pv = viewer.getPageView(page);
      state.redactions.push({ page, rect: toPdfRect(pv, cr.left - pr.left - 1, cr.top - pr.top - 1, cr.right - pr.left + 1, cr.bottom - pr.top + 1) });
      n++;
    }
  }
  sel.removeAllRanges();
  drawRedactions();
  updateCommands();
  if (n) setStatus(`${n} Bereich(e) zum Schwärzen markiert`);
}

/** Alle Vorkommen eines Suchbegriffs zum Schwärzen markieren (über die Textebene von pdf.js). */
async function searchToRedactions() {
  const r = await form({
    title: 'Suchen und schwärzen',
    text: 'Alle Fundstellen werden zum Schwärzen markiert. Danach prüfen und „Schwärzungen anwenden“ wählen.',
    fields: [
      { id: 'q', label: 'Suchbegriff (z. B. Name, IBAN, Telefonnummer)', type: 'text' },
      { id: 'cs', label: 'Groß-/Kleinschreibung beachten', type: 'checkbox', value: false },
    ],
    ok: 'Markieren',
  });
  if (!r || !r.q.trim()) return;
  const q = r.cs ? r.q : r.q.toLowerCase();
  let hits = 0;
  await busy('Suche Fundstellen …', async () => {
    for (let p = 0; p < state.pdf.numPages; p++) {
      const page = await state.pdf.getPage(p + 1);
      const tc = await page.getTextContent();
      for (const it of tc.items) {
        if (!it.str) continue;
        const s = r.cs ? it.str : it.str.toLowerCase();
        let idx = s.indexOf(q);
        while (idx >= 0) {
          // Näherung: Zeichenbreite gleichmäßig verteilt
          const [a, b, , d, e, f] = it.transform;
          const fontH = Math.hypot(b, d) || it.height;
          const cw = it.width / Math.max(1, it.str.length);
          if (Math.abs(b) < 0.01) {
            state.redactions.push({ page: p, rect: { x: e + idx * cw - 1, y: f - fontH * 0.25, width: q.length * cw + 2, height: fontH * 1.2 } });
            hits++;
          }
          idx = s.indexOf(q, idx + q.length);
          void a;
        }
      }
    }
  });
  drawRedactions();
  updateCommands();
  toast(hits ? `${hits} Fundstelle(n) markiert. Bitte prüfen, dann anwenden.` : 'Keine Fundstelle gefunden (gescannte Seiten haben keinen Text).', hits ? 'ok' : 'info', 5000);
}

async function applyRedactions() {
  if (!state.redactions.length) return toast('Keine Schwärzungen markiert.');
  const ok = await confirm(
    'Schwärzungen anwenden',
    `${state.redactions.length} Bereich(e) werden <b>endgültig</b> aus dem Dokument entfernt (Text, Bilder und Grafik) und schwarz überdeckt. Nach dem Speichern lässt sich das nicht wiederherstellen.`,
    'Endgültig schwärzen',
    true,
  );
  if (!ok) return;
  const byPage = new Map();
  for (const r of state.redactions) {
    if (!byPage.has(r.page)) byPage.set(r.page, []);
    byPage.get(r.page).push(r.rect);
  }
  const areas = [...byPage].map(([page, rects]) => ({ page, rects }));
  const saved = state.redactions;
  state.redactions = [];
  const res = await runOp('Geschwärzt', 'redact', [areas]);
  if (!res) state.redactions = saved;
  drawRedactions();
  updateCommands();
}

// ---------- Seiten ----------
function targetPages() {
  const sel = thumbs.selected();
  return sel.length ? sel : [viewer.currentPageNumber - 1];
}

async function rotate(delta) {
  await runOp('Gedreht', 'rotatePages', [targetPages(), delta]);
}

async function deletePages() {
  const pages = targetPages();
  const ok = await confirm('Seiten löschen', `${pages.length === 1 ? `Seite ${pages[0] + 1}` : `${pages.length} Seiten`} löschen?`, 'Löschen', true);
  if (ok) {
    await runOp('Seiten gelöscht', 'deletePages', [pages], { pageAfter: Math.max(1, Math.min(...pages)) });
    thumbs.clearSelection();
  }
}

async function insertBlank() {
  const at = viewer.currentPageNumber; // nach aktueller Seite
  await runOp('Leere Seite eingefügt', 'insertBlankPage', [at], { pageAfter: at + 1 });
}

async function insertFromFile() {
  const files = await echo.pickPdfs(false);
  if (!files.length) return;
  const r = await form({
    title: 'Seiten einfügen',
    text: `Aus „${esc(files[0].name)}“`,
    fields: [
      { id: 'range', label: 'Welche Seiten? (leer = alle, z. B. 1,3-5)', type: 'text' },
      {
        id: 'pos',
        label: 'Wo einfügen?',
        type: 'select',
        value: 'after',
        options: [
          { value: 'after', label: `Nach Seite ${viewer.currentPageNumber}` },
          { value: 'before', label: `Vor Seite ${viewer.currentPageNumber}` },
          { value: 'start', label: 'Am Anfang' },
          { value: 'end', label: 'Am Ende' },
        ],
      },
    ],
    ok: 'Einfügen',
  });
  if (!r) return;
  const info = await echo.op('info', [files[0].bytes]);
  if (!info.ok) return toast(info.error, 'error');
  let indices = null;
  if (r.range.trim()) {
    const pr = await echo.op('parseRange', [r.range, info.result.pageCount]);
    if (!pr.ok) return toast(pr.error, 'error');
    indices = pr.result;
  }
  const cur = viewer.currentPageNumber;
  const at = { after: cur, before: cur - 1, start: 0, end: state.pdf.numPages }[r.pos];
  await runOp('Seiten eingefügt', 'insertFrom', [files[0].bytes, at, indices], { pageAfter: at + 1 });
}

async function mergeFiles() {
  const files = await echo.pickPdfs(true);
  if (!files.length) return;
  if (state.pdf) {
    let at = state.pdf.numPages;
    for (const f of files) {
      const res = await runOp(`„${f.name}“ angehängt`, 'insertFrom', [f.bytes, at, null]);
      if (!res) return;
      at = state.pdf.numPages;
    }
    return;
  }
  const res = await busy('Füge zusammen …', () => echo.op('merge', [files.map((f) => f.bytes)]));
  if (!res.ok) return toast(res.error, 'error');
  await openNewBytes(res.result, 'Zusammengeführt.pdf');
}

async function extract() {
  const r = await form({
    title: 'Seiten extrahieren',
    text: 'Die Seiten werden als neue PDF-Datei gespeichert. Das Original bleibt unverändert.',
    fields: [{ id: 'range', label: 'Seiten (z. B. 1,3-5)', type: 'text', value: rangeText(targetPages()) }],
    ok: 'Extrahieren',
  });
  if (!r) return;
  const pr = await echo.op('parseRange', [r.range, state.pdf.numPages]);
  if (!pr.ok || !pr.result.length) return toast(pr.error || 'Keine gültigen Seiten', 'error');
  const bytes = await currentBytes();
  const res = await busy('Extrahiere …', () => echo.op('extractPages', [bytes, pr.result], state.password));
  if (!res.ok) return toast(res.error, 'error');
  const saved = await echo.saveAs(`${baseName()}_Seiten_${r.range.replace(/[^\d,-]/g, '')}.pdf`, res.result, 'Extrahierte Seiten speichern');
  if (saved && (await confirm('Fertig', `„${esc(saved.name)}“ gespeichert. In neuem Tab öffnen?`, 'Öffnen'))) echo.openTab(saved.path);
}

async function splitDoc() {
  const r = await form({
    title: 'Dokument teilen',
    fields: [{ id: 'n', label: 'Neue Datei alle … Seiten', type: 'number', value: 1, min: 1, max: state.pdf.numPages }],
    ok: 'Teilen',
  });
  if (!r) return;
  const bytes = await currentBytes();
  const res = await busy('Teile …', () => echo.op('split', [bytes, r.n], state.password));
  if (!res.ok) return toast(res.error, 'error');
  const parts = res.result.map((p) => ({ suffix: p.from === p.to ? `S${p.from}` : `S${p.from}-${p.to}`, bytes: p.bytes }));
  const written = await echo.saveMany(baseName(), parts);
  if (written) toast(`${written.length} Dateien gespeichert`, 'ok');
}

async function imagesToPdf() {
  const imgs = await echo.pickImages();
  if (!imgs.length) return;
  const res = await busy('Erstelle PDF …', () => echo.op('imagesToPdf', [imgs.map((i) => ({ data: i.bytes }))]));
  if (!res.ok) return toast(res.error, 'error');
  await openNewBytes(res.result, `${imgs[0].name.replace(/\.[^.]+$/, '')}.pdf`);
}

async function newDocument() {
  const res = await echo.op('newDocument', [1]);
  if (res.ok) await openNewBytes(res.result, 'Neues Dokument.pdf');
}

function rangeText(list) {
  const s = [...list].sort((a, b) => a - b).map((i) => i + 1);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(j > i ? `${s[i]}-${s[j]}` : `${s[i]}`);
    i = j;
  }
  return out.join(',');
}

function baseName() {
  return (state.name || 'Dokument').replace(/\.pdf$/i, '');
}

// ---------- Bilder, Unterschrift ----------
async function pickImageTool() {
  const imgs = await echo.pickImages();
  if (!imgs.length) return;
  const data = imgs[0].bytes;
  const dim = await imageDims(data);
  state.pendingImage = { data, ...dim };
  setTool('image');
}

async function signatureTool() {
  const sig = await drawSignature();
  if (!sig) return;
  state.pendingImage = sig; // { data: Uint8Array(PNG), width, height }
  setTool('signature');
}

function imageDims(data) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([data]));
    const im = new Image();
    im.onload = () => {
      resolve({ width: im.naturalWidth, height: im.naturalHeight });
      URL.revokeObjectURL(url);
    };
    im.onerror = () => resolve({ width: 1, height: 1 });
    im.src = url;
  });
}

// ---------- Schützen ----------
async function protect() {
  const r = await form({
    title: 'Mit Passwort schützen',
    text: 'Die Datei wird mit AES verschlüsselt. <b>Ohne Passwort lässt sie sich nicht mehr öffnen</b> – gut merken!',
    fields: [
      { id: 'user', label: 'Passwort zum Öffnen', type: 'password' },
      { id: 'user2', label: 'Passwort wiederholen', type: 'password' },
      { id: 'owner', label: 'Rechte-Passwort (optional, für Änderungen)', type: 'password', hint: 'Leer = gleiches Passwort' },
      { id: 'print', label: 'Drucken erlauben', type: 'checkbox', value: true },
      { id: 'copy', label: 'Kopieren von Text erlauben', type: 'checkbox', value: true },
      { id: 'modify', label: 'Ändern erlauben', type: 'checkbox', value: false },
    ],
    ok: 'Schützen',
  });
  if (!r) return;
  if (!r.user) return toast('Bitte ein Passwort angeben.', 'error');
  if (r.user !== r.user2) return toast('Die Passwörter stimmen nicht überein.', 'error');
  const perms = ['forms', 'annotate'];
  if (r.print) perms.push('print', 'printHigh');
  if (r.copy) perms.push('copy');
  if (r.modify) perms.push('modify', 'assemble');
  const ok = await runOp('Passwort gesetzt', 'encrypt', [{ userPassword: r.user, ownerPassword: r.owner || r.user, permissions: perms }]);
  if (ok) {
    state.password = r.user;
    // neu laden mit Passwort
    await loadPdf(ok, { keepHistory: true, password: r.user });
    toast('Geschützt. Speichern nicht vergessen!', 'ok');
  }
}

async function unprotect() {
  const info = await echo.op('info', [await currentBytes()], state.password);
  if (info.ok && !info.result.encrypted) return toast('Diese Datei ist nicht geschützt.');
  const r = await form({ title: 'Passwortschutz entfernen', fields: [{ id: 'pw', label: 'Rechte-Passwort (oder Öffnen-Passwort)', type: 'password', value: '' }], ok: 'Entfernen' });
  if (!r) return;
  const before = await currentBytes();
  const res = await echo.op('decrypt', [before, r.pw || state.password], r.pw || state.password);
  if (!res.ok) return toast(res.error, 'error');
  state.undo.push(before);
  await loadPdf(res.result, { keepHistory: true, password: '' });
  setDirty(true);
  toast('Passwortschutz entfernt.', 'ok');
}

async function properties() {
  const bytes = await currentBytes();
  const res = await echo.op('info', [bytes], state.password);
  if (!res.ok) return toast(res.error, 'error');
  const i = res.result;
  const p0 = i.pages[0] || { width: 0, height: 0 };
  const mm = (pt) => Math.round((pt / 72) * 25.4);
  const r = await form({
    title: 'Dokumenteigenschaften',
    text: `${i.pageCount} Seite(n) · ${mm(p0.width)} × ${mm(p0.height)} mm · ${(bytes.length / 1024 / 1024).toFixed(2)} MB${i.encrypted ? ' · 🔒 geschützt' : ''}${state.path ? `<br><small>${esc(state.path)}</small>` : ''}`,
    fields: [
      { id: 'title', label: 'Titel', value: i.title },
      { id: 'author', label: 'Autor', value: i.author || state.settings.author },
      { id: 'subject', label: 'Thema', value: i.subject },
      { id: 'keywords', label: 'Stichwörter', value: i.keywords },
    ],
    ok: 'Übernehmen',
  });
  if (!r) return;
  if (r.title === i.title && r.author === i.author && r.subject === i.subject && r.keywords === i.keywords) return;
  await runOp('Eigenschaften gespeichert', 'setMetadata', [r]);
}

async function flatten() {
  const ok = await confirm('Kommentare einbrennen', 'Alle Kommentare, Zeichnungen und Formularwerte werden fest in die Seiten übernommen und sind danach nicht mehr bearbeitbar.', 'Einbrennen');
  if (ok) await runOp('Eingebrannt', 'flatten', []);
}

async function exportText() {
  const res = await busy('Lese Text …', async () => echo.op('extractText', [await currentBytes()], state.password));
  if (!res.ok) return toast(res.error, 'error');
  const text = res.result.map((t, k) => `--- Seite ${k + 1} ---\n${t}`).join('\n\n');
  const f = await echo.saveText(`${baseName()}.txt`, text);
  if (f) toast('Text exportiert', 'ok');
}

// ---------- KI ----------
async function aiDocument() {
  const bytes = await currentBytes();
  const doc = { pdfBytes: bytes, pageCount: state.pdf.numPages };
  if (bytes.length > 30 * 1024 * 1024 || state.pdf.numPages > 600) {
    const res = await echo.op('extractText', [bytes], state.password);
    if (res.ok) doc.pageTexts = res.result;
    doc.pdfBytes = null;
  }
  return doc;
}

function selectedText() {
  return String(window.getSelection() || '').trim();
}

async function apiKeyDialog() {
  const s = await echo.getSettings();
  const r = await form({
    title: 'Claude-API-Schlüssel',
    text: `Für die KI-Hilfe brauchst du einen eigenen Schlüssel von <a href="#" data-ext="https://console.anthropic.com/settings/keys">console.anthropic.com</a>. Er wird verschlüsselt nur auf diesem PC gespeichert (Windows-Kontoschutz).${s.hasApiKey ? '<br><b>Ein Schlüssel ist bereits hinterlegt.</b> Leer lassen = Schlüssel löschen.' : ''}`,
    fields: [
      { id: 'key', label: 'API-Schlüssel (beginnt mit sk-ant-)', type: 'password', placeholder: s.hasApiKey ? '•••••••• (gespeichert)' : '' },
      {
        id: 'effort',
        label: 'Gründlichkeit',
        type: 'select',
        value: s.aiEffort,
        options: [
          { value: 'low', label: 'Schnell (günstig)' },
          { value: 'medium', label: 'Normal' },
          { value: 'high', label: 'Gründlich' },
        ],
      },
    ],
    ok: 'Speichern',
  });
  if (!r) return;
  await echo.setSettings({ aiEffort: r.effort });
  if (r.key || !s.hasApiKey || (await confirm('Schlüssel löschen?', 'Der gespeicherte Schlüssel wird entfernt.', 'Löschen', true))) {
    const res = await busy('Prüfe Schlüssel …', () => echo.setApiKey(r.key));
    if (res.ok) toast(r.key ? 'Schlüssel gespeichert und geprüft ✓' : 'Schlüssel entfernt', 'ok');
    else toast(`Schlüssel gespeichert, aber Prüfung fehlgeschlagen: ${res.error}`, 'error', 8000);
  }
  state.settings = await echo.getSettings();
}

async function rewriteSelection(style) {
  const text = selectedText();
  if (!text) return toast('Bitte zuerst Text im Dokument markieren.');
  aiPanel.show();
  aiPanel.rewrite(text, style);
}


// ---------- Digitale Signatur ----------
/** Vor Änderungen an signierten Dokumenten warnen (einmal pro Dokument). */
async function confirmBreakSignature() {
  if (!state.signatures.some((x) => x.intact) || state.signWarned) return true;
  const ok = await confirm(
    'Dokument ist digital signiert',
    'Wenn du das Dokument jetzt änderst, wird die vorhandene Signatur <b>ungültig</b>. Tipp: Änderungen an einer Kopie vornehmen.<br><br>Trotzdem ändern?',
    'Trotzdem ändern',
    true,
  );
  if (ok) state.signWarned = true;
  return ok;
}

let sigSeq = 0;
async function checkSignatures(data) {
  const seq = ++sigSeq;
  state.signatures = [];
  showSigBadge();
  // Schnelltest ohne Aufwand: kommt „/ByteRange“ überhaupt vor?
  if (!new TextDecoder('latin1').decode(data).includes('/ByteRange')) return;
  const res = await echo.op('verifySignatures', [data]);
  if (seq !== sigSeq || !res.ok) return;
  state.signatures = res.result;
  showSigBadge();
}

function sigSummary() {
  const list = state.signatures;
  if (!list.length) return null;
  if (list.some((x) => !x.intact)) return { cls: 'bad', text: 'Signatur ungültig' };
  // Die zuletzt angebrachte Signatur muss das ganze Dokument abdecken – sonst wurde danach noch etwas angehängt.
  if (!list.some((x) => x.coversAll)) return { cls: 'warn', text: 'Signiert, danach geändert' };
  if (list.every((x) => x.trusted)) return { cls: 'good', text: list.length > 1 ? `${list.length} gültige Signaturen` : 'Gültig signiert' };
  return { cls: 'warn', text: list.length > 1 ? `${list.length} Signaturen (Aussteller nicht geprüft)` : 'Signiert (Aussteller nicht geprüft)' };
}

function showSigBadge() {
  const b = $('#sigBadge');
  const sum = sigSummary();
  b.hidden = !sum;
  if (!sum) return;
  b.className = `sig ${sum.cls}`;
  b.innerHTML = `${icon(sum.cls === 'bad' ? 'close' : 'shield', 15)}<span>${esc(sum.text)}</span>`;
  b.title = 'Signaturen prüfen';
}

async function certVerify() {
  if (!state.pdf) return;
  await checkSignatures(await currentBytes());
  const list = state.signatures;
  if (!list.length) return toast('Dieses Dokument enthält keine digitale Signatur.');
  const fmt = (iso) => (iso ? new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–');
  const rows = list
    .map((x, k) => {
      const lines = [];
      if (x.intact) lines.push(['good', 'Dokument seit dem Signieren unverändert']);
      for (const p of x.problems || []) lines.push(['bad', p]);
      if (x.intact && !x.coversAll) lines.push(['warn', 'Danach wurde noch etwas an die Datei angehängt (z. B. eine weitere Signatur, ausgefüllte Felder – oder geänderter Inhalt). Die Signatur gilt nur für den Stand davor.']);
      if (x.certState === 'expired' || x.certState === 'notYet') lines.push(['bad', 'Das Zertifikat war zum Signaturzeitpunkt nicht gültig.']);
      else if (x.certState === 'expiredNow') lines.push(['warn', 'Das Zertifikat ist inzwischen abgelaufen. Ohne Zeitstempel lässt sich nicht belegen, wann signiert wurde.']);
      if (x.trusted) lines.push(['good', `Zertifikatskette führt zu einer bekannten Stammstelle (Aussteller: ${x.issuer}). Ob das Zertifikat gesperrt wurde, wird nicht geprüft.`]);
      else if (x.selfSigned) lines.push(['warn', 'Selbst ausgestelltes Zertifikat: nur so vertrauenswürdig wie der Unterzeichner. Fingerabdruck bei Bedarf persönlich vergleichen.']);
      else if (x.issuer) lines.push(['warn', `Der Aussteller „${x.issuer}“ ließ sich nicht bis zu einer bekannten Stammstelle zurückverfolgen.`]);
      return `<div class="sigrow"><h3>${k + 1}. ${esc(x.signer || x.name || 'Unbekannt')}</h3>
        <ul class="siglines">${lines.map(([c, t]) => `<li class="${c}">${esc(t)}</li>`).join('')}</ul>
        <small>Signiert: ${esc(fmt(x.time))}${x.reason ? ` · Grund: ${esc(x.reason)}` : ''}${x.location ? ` · Ort: ${esc(x.location)}` : ''}<br>
        Zertifikat gültig ${esc(fmt(x.certValidFrom))} bis ${esc(fmt(x.certValidTo))}${x.fingerprint ? `<br>Fingerabdruck: <code>${esc(x.fingerprint.slice(0, 29))}…</code>` : ''}</small></div>`;
    })
    .join('');
  await form({ title: 'Digitale Signaturen', text: rows, ok: 'Schließen', cancel: null, wide: true });
}

/** Sorgt dafür, dass ein Zertifikat ausgewählt ist. */
async function ensureCert() {
  const st = await echo.signStatus();
  if (st.exists) return true;
  const r = await form({
    title: 'Zertifikat einrichten',
    text: 'Für eine digitale Signatur brauchst du ein Zertifikat (Datei <b>.pfx</b> oder <b>.p12</b>). Hast du keins, kann EchoWP-Texter ein eigenes erstellen – das reicht für Familie und Bekannte. Behörden und Firmen verlangen meist ein Zertifikat einer anerkannten Stelle.',
    fields: [
      {
        id: 'how',
        label: 'Was möchtest du tun?',
        type: 'select',
        value: 'create',
        options: [
          { value: 'create', label: 'Eigenes Zertifikat erstellen' },
          { value: 'pick', label: 'Vorhandenes Zertifikat (.pfx/.p12) auswählen' },
        ],
      },
    ],
    ok: 'Weiter',
  });
  if (!r) return false;
  return r.how === 'pick' ? !!(await echo.pickCert()) : createCert();
}

async function createCert() {
  const r = await form({
    title: 'Eigenes Zertifikat erstellen',
    text: 'Das Zertifikat wird als Datei gespeichert und mit einem Passwort geschützt. <b>Gut aufbewahren und das Passwort merken</b> – ohne Passwort kann niemand damit signieren, auch du nicht.',
    fields: [
      { id: 'name', label: 'Dein Name (erscheint in der Signatur)', value: state.settings.author || '' },
      { id: 'email', label: 'E-Mail (optional)', type: 'email' },
      { id: 'pw', label: 'Passwort (mindestens 6 Zeichen)', type: 'password' },
      { id: 'pw2', label: 'Passwort wiederholen', type: 'password' },
    ],
    ok: 'Erstellen',
  });
  if (!r) return false;
  if (!r.name.trim()) return toast('Bitte einen Namen angeben.', 'error'), false;
  if (r.pw !== r.pw2) return toast('Die Passwörter stimmen nicht überein.', 'error'), false;
  const res = await busy('Erstelle Zertifikat …', () => echo.createCert({ name: r.name, email: r.email, password: r.pw }));
  if (!res.ok) {
    if (!res.canceled) toast(res.error, 'error', 6000);
    return false;
  }
  if (!state.settings.author) state.settings = await echo.setSettings({ author: r.name.trim() });
  toast(`Zertifikat gespeichert: ${res.name}`, 'ok', 5000);
  return true;
}

async function certManage() {
  const st = await echo.signStatus();
  const r = await form({
    title: 'Zertifikat für digitale Signaturen',
    text: st.exists ? `Aktuell: <b>${esc(st.name)}</b><br><small>${esc(st.path)}</small>` : st.path ? `Die Datei <b>${esc(st.path)}</b> wurde nicht gefunden.` : 'Noch kein Zertifikat ausgewählt.',
    fields: [
      {
        id: 'how',
        label: 'Aktion',
        type: 'select',
        value: st.exists ? 'check' : 'create',
        options: [
          ...(st.exists ? [{ value: 'check', label: 'Zertifikat anzeigen (Passwort nötig)' }] : []),
          { value: 'pick', label: 'Anderes Zertifikat auswählen' },
          { value: 'create', label: 'Neues eigenes Zertifikat erstellen' },
        ],
      },
    ],
    ok: 'Weiter',
  });
  if (!r) return;
  if (r.how === 'pick') {
    const p = await echo.pickCert();
    if (p) toast(`Zertifikat ausgewählt: ${p.name}`, 'ok');
  } else if (r.how === 'create') await createCert();
  else {
    const pw = await form({ title: 'Zertifikat anzeigen', fields: [{ id: 'pw', label: 'Zertifikat-Passwort', type: 'password' }], ok: 'Anzeigen' });
    if (!pw) return;
    const res = await echo.certInfo(pw.pw);
    if (!res.ok) return toast(res.error, 'error', 6000);
    const i = res.info;
    const d = (iso) => new Date(iso).toLocaleDateString('de-DE');
    await form({
      title: 'Zertifikat',
      text: `<b>${esc(i.name)}</b>${i.email ? ` &lt;${esc(i.email)}&gt;` : ''}<br>Aussteller: ${esc(i.selfSigned ? 'selbst ausgestellt' : i.issuer)}<br>Gültig: ${d(i.validFrom)} bis ${d(i.validTo)}`,
      ok: 'Schließen',
      cancel: null,
    });
  }
}

/** Digital signieren. Ohne rect = unsichtbare Signatur. */
async function certSign({ page = viewer.currentPageNumber - 1, rect = null } = {}) {
  if (!state.pdf) return;
  if (state.redactions.length) return toast('Bitte zuerst die markierten Schwärzungen anwenden oder verwerfen.', 'error');
  if (!(await ensureCert())) return;
  const st = await echo.signStatus();
  const r = await form({
    title: rect ? 'Digital signieren' : 'Unsichtbar signieren',
    text: `Zertifikat: <b>${esc(st.name)}</b><br>Das signierte Dokument wird als <b>neue Datei</b> gespeichert. Danach nicht mehr ändern – jede Änderung macht die Signatur ungültig.`,
    fields: [
      { id: 'pw', label: 'Zertifikat-Passwort', type: 'password' },
      { id: 'reason', label: 'Grund (optional, z. B. „Einverstanden“)', value: state.settings.signReason || '' },
      { id: 'location', label: 'Ort (optional)', value: state.settings.signLocation || '' },
    ],
    ok: 'Signieren',
  });
  if (!r) return;
  const bytes = await currentBytes();
  const res = await busy('Signiere …', () => echo.signPdf(bytes, { password: r.pw, page, rect, reason: r.reason.trim(), location: r.location.trim() }));
  if (!res.ok) return toast(res.error, 'error', 8000);
  state.settings = await echo.getSettings();
  const saved = await echo.saveAs(`${baseName().replace(/ \(signiert\)$/, '')} (signiert).pdf`, res.result, 'Signiertes Dokument speichern');
  if (!saved) return toast('Nicht gespeichert – die Signatur wurde verworfen.', 'info', 5000);
  await loadPdf(res.result, { name: saved.name, path: saved.path, restore: { page: page + 1, scale: viewer.currentScaleValue } });
  setDirty(false);
  toast('Digital signiert und gespeichert ✓', 'ok', 5000);
}

// ---------- Texterkennung ----------
async function runOcr() {
  if (!state.pdf) return;
  const cur = viewer.currentPageNumber;
  const r = await form({
    title: 'Text erkennen (OCR)',
    text: 'Gescannte Seiten werden <b>offline auf diesem PC</b> gelesen (Deutsch und Englisch). Der erkannte Text liegt unsichtbar über dem Bild: danach kannst du suchen, markieren, kopieren und schwärzen. Das Aussehen der Seiten ändert sich nicht.',
    fields: [
      {
        id: 'which',
        label: 'Seiten',
        type: 'select',
        value: 'all',
        options: [
          { value: 'all', label: `Alle Seiten (${state.pdf.numPages})` },
          { value: 'current', label: `Nur aktuelle Seite (${cur})` },
          { value: 'range', label: 'Seitenbereich …' },
        ],
      },
      { id: 'range', label: 'Seitenbereich (nur bei „Seitenbereich“)', placeholder: 'z. B. 1-3, 5' },
      { id: 'force', label: 'Auch Seiten, die schon Text haben', type: 'checkbox', value: false },
    ],
    ok: 'Text erkennen',
  });
  if (!r) return;
  let pages = null;
  if (r.which === 'current') pages = [cur - 1];
  if (r.which === 'range') {
    const pr = await echo.op('parseRange', [r.range, state.pdf.numPages]);
    if (!pr.ok) return toast(pr.error, 'error');
    if (!pr.result.length) return toast('Keine gültigen Seiten angegeben.', 'error');
    pages = pr.result;
  }
  if (!(await confirmBreakSignature())) return;
  const before = await currentBytes();
  const res = await busy('Texterkennung startet …', () => echo.ocr(before, { pages, force: r.force }, state.password));
  if (!res.ok) return toast(`Texterkennung fehlgeschlagen: ${res.error}`, 'error', 8000);
  const { bytes, pagesDone, skipped, words } = res.result;
  if (!pagesDone.length) {
    return toast(skipped.length ? 'Die gewählten Seiten haben bereits Text. Zum erneuten Erkennen „Auch Seiten, die schon Text haben“ ankreuzen.' : 'Es wurde kein Text erkannt.', 'info', 7000);
  }
  state.undo.push(before);
  if (state.undo.length > MAX_UNDO) state.undo.shift();
  state.redo = [];
  await loadPdf(bytes, { keepHistory: true, password: state.password, restore: { page: cur, scale: viewer.currentScaleValue, top: container.scrollTop } });
  setDirty(true);
  toast(`Text erkannt: ${words} Wörter auf ${pagesDone.length} Seite(n)${skipped.length ? ` · ${skipped.length} Seite(n) hatten schon Text` : ''}.`, 'ok', 6000);
}

function ocrProgress(p) {
  const el = $('#busy span');
  if ($('#busy').hidden || !p.total) return;
  const pct = Math.min(100, Math.round((p.done / p.total) * 100));
  el.textContent = p.page != null ? `Texterkennung: Seite ${p.page + 1} · ${pct} %` : `Texterkennung: ${pct} %`;
}

/** Hinweis, wenn ein Dokument wie ein Scan aussieht (kein Text auf den ersten Seiten). */
async function scanHint(pdf) {
  try {
    for (let i = 1; i <= Math.min(3, pdf.numPages); i++) {
      const tc = await (await pdf.getPage(i)).getTextContent();
      if (tc.items.some((it) => it.str && it.str.trim())) return;
    }
    if (state.pdf === pdf) toast('Das sieht nach einem Scan aus. Mit „Bearbeiten → Text erkennen“ wird er durchsuchbar.', 'info', 7000);
  } catch {
    // egal
  }
}

// ---------- Seitenleiste: Lesezeichen, Kommentare ----------
function showSide(name) {
  if (!state.pdf && name !== 'pages') return;
  state.side = name;
  document.body.classList.remove('no-sidebar');
  document.body.classList.toggle('side-wide', name !== 'pages');
  document.querySelectorAll('.stab').forEach((b) => b.classList.toggle('on', b.dataset.side === name));
  document.querySelectorAll('.sidepane').forEach((p) => (p.hidden = p.dataset.pane !== name));
  setTimeout(() => eventBus.dispatch('resize', { source: window }), 220);
  refreshSide();
}

let sideSeq = 0;
async function refreshSide() {
  if (!state.pdf || state.side === 'pages') return;
  const seq = ++sideSeq;
  const which = state.side;
  const pane = which === 'outline' ? $('#outlinePane') : $('#commentsPane');
  const bytes = await currentBytes();
  const res = await echo.op(which === 'outline' ? 'getOutline' : 'listAnnotations', [bytes], state.password);
  if (seq !== sideSeq) return;
  if (!res.ok) {
    pane.innerHTML = `<p class="pempty">${esc(res.error)}</p>`;
    return;
  }
  (which === 'outline' ? outline : comments).set(res.result);
}

function gotoRect(page, rect) {
  if (!rect) {
    viewer.currentPageNumber = page + 1;
    return;
  }
  viewer.scrollPageIntoView({ pageNumber: page + 1, destArray: [null, { name: 'XYZ' }, Math.max(0, rect.x - 40), rect.y + rect.height + 60, null], allowNegativeOffset: true });
  const pv = viewer.getPageView(page);
  if (!pv?.div) return;
  const [x1, y1] = pv.viewport.convertToViewportPoint(rect.x, rect.y);
  const [x2, y2] = pv.viewport.convertToViewportPoint(rect.x + rect.width, rect.y + rect.height);
  const m = document.createElement('div');
  m.className = 'flashmark';
  Object.assign(m.style, { left: `${Math.min(x1, x2) - 4}px`, top: `${Math.min(y1, y2) - 4}px`, width: `${Math.abs(x2 - x1) + 8}px`, height: `${Math.abs(y2 - y1) + 8}px` });
  pv.div.append(m);
  setTimeout(() => m.remove(), 1600);
}

async function editComment(c) {
  const r = await form({ title: `${c.typeName} bearbeiten`, text: c.marked ? `Markiert: „${esc(c.marked)}“` : '', fields: [{ id: 'text', label: 'Notiz', type: 'textarea', rows: 4, value: c.text }], ok: 'Speichern' });
  if (!r || r.text === c.text) return;
  await runOp('Kommentar geändert', 'setAnnotationText', [c.page, c.index, r.text]);
}

async function deleteComment(c) {
  const ok = await confirm('Kommentar löschen', `${esc(c.typeName)} auf Seite ${c.page + 1}${c.text ? `: „${esc(c.text.slice(0, 80))}“` : ''} löschen?`, 'Löschen', true);
  if (ok) await runOp('Kommentar gelöscht', 'deleteAnnotation', [c.page, c.index]);
}

// ---------- Neue Versionen (Ablauf wie EchoWP-Mail) ----------
// Laufband Schwarz auf Gelb oben im Fenster. Anklicken = Update in der App laden (mit Prüfsumme)
// und installieren; EchoWP-Texter startet danach von selbst neu. ✕ = bis zur nächsten Version ausblenden.
let upd = { phase: 'idle', available: false };
let tickerForced = false;

async function checkUpdates(manual = false) {
  const r = manual ? await busy('Suche nach neuer Version …', () => echo.checkUpdate(true)) : await echo.checkUpdate(false);
  if (!r.ok) {
    if (manual) toast(`Prüfung nicht möglich (keine Internetverbindung?): ${r.error}`, 'error', 6000);
    return r;
  }
  state.update = r.available ? r : null;
  if (!r.available) {
    if (manual) toast(r.none ? 'Es gibt noch keine veröffentlichte Version auf GitHub.' : `EchoWP-Texter ist aktuell (Version ${r.current}).`, 'ok', 5000);
    return r;
  }
  if (manual) tickerForced = true;
  upd = await echo.updateState();
  renderTicker();
  return r;
}

function setUpdateState(s) {
  upd = s || upd;
  renderTicker();
}

function tickerText() {
  const v = esc(upd.version);
  if (upd.phase === 'downloading') return `⬇ Update auf Version ${v} wird geladen … ${Math.round((upd.progress || 0) * 100)} %`;
  if (upd.phase === 'installing') return `⬆ Version ${v} wird installiert – EchoWP-Texter startet gleich neu …`;
  if (upd.error) return `⚠ ${esc(upd.error)}  ·  Anklicken für einen neuen Versuch`;
  if (upd.phase === 'ready') return `⬆ Update ${v} ist geladen  ·  Anklicken zum Installieren (EchoWP-Texter startet danach neu)`;
  const how = upd.inApp ? 'Anklicken zum Installieren' : 'Anklicken zum Herunterladen';
  return `⬆ Update verfügbar: Version ${v} (installiert: ${esc(upd.current)})  ·  ${how}  ·  ✕ blendet den Hinweis bis zur nächsten Version aus`;
}

function renderTicker() {
  const t = $('#updateTicker');
  const busyPhase = upd.phase === 'downloading' || upd.phase === 'installing';
  const show = upd.available && (busyPhase || tickerForced || upd.skipped !== upd.version);
  t.hidden = !show;
  document.body.classList.toggle('has-ticker', show);
  if (!show) return;
  const text = tickerText();
  const still = busyPhase || !!upd.error;
  t.className = still ? 'still' : '';
  t.innerHTML = `<button class="run" data-u="go" ${busyPhase ? 'disabled' : ''} aria-label="${text}"><span class="txt">${text}</span></button>
    ${upd.notes && !busyPhase ? '<button class="tbtn" data-u="notes">Was ist neu?</button>' : ''}
    ${busyPhase ? '' : `<button class="tx" data-u="close" title="Später (bis zur nächsten Version ausblenden)" aria-label="Später">${icon('close', 16)}</button>`}
    ${upd.phase === 'downloading' ? `<div class="bar" style="width:${Math.round((upd.progress || 0) * 100)}%"></div>` : ''}`;
  if (!still) startMarquee(t);
  t.querySelector('[data-u=go]').onclick = installUpdate;
  t.querySelector('[data-u=notes]')?.addEventListener('click', async () => {
    const ok = await form({ title: `Neu in Version ${upd.version}`, text: `<div class="notes">${esc(upd.notes)}</div>`, ok: upd.inApp ? 'Jetzt updaten' : 'Herunterladen', cancel: 'Schließen', wide: true });
    if (ok) installUpdate();
  });
  t.querySelector('[data-u=close]')?.addEventListener('click', async () => {
    tickerForced = false;
    state.settings = await echo.setSettings({ skippedVersion: upd.version });
    upd.skipped = upd.version;
    renderTicker();
  });
}

/** Laufschrift von rechts nach links; Tempo unabhängig von der Textlänge (~60 px/s). */
function startMarquee(t) {
  const run = t.querySelector('.run');
  const txt = t.querySelector('.txt');
  requestAnimationFrame(() => {
    const dist = run.clientWidth + txt.scrollWidth;
    txt.style.setProperty('--from', `${run.clientWidth}px`);
    txt.style.setProperty('--to', `${-txt.scrollWidth}px`);
    txt.style.animationDuration = `${Math.max(6, dist / 60)}s`;
  });
}

async function installUpdate() {
  if (upd.phase === 'downloading' || upd.phase === 'installing') return;
  const r = await echo.installUpdate();
  if (r?.browser) toast('Die Setup-Datei wird im Browser geladen. Danach starten – deine Einstellungen bleiben erhalten.', 'info', 8000);
}

// ---------- Ansicht ----------
function zoom(v) {
  if (!state.pdf) return;
  if (v === 'in') viewer.increaseScale();
  else if (v === 'out') viewer.decreaseScale();
  else viewer.currentScaleValue = v;
}

function toggleSidebar() {
  document.body.classList.toggle('no-sidebar');
  setTimeout(() => eventBus.dispatch('resize', { source: window }), 220);
}

function setLayout(kind) {
  if (kind === 'single') {
    viewer.scrollMode = ScrollMode.VERTICAL;
    viewer.spreadMode = SpreadMode.NONE;
  } else if (kind === 'double') {
    viewer.scrollMode = ScrollMode.VERTICAL;
    viewer.spreadMode = SpreadMode.ODD;
  } else if (kind === 'wrapped') {
    viewer.scrollMode = ScrollMode.WRAPPED;
    viewer.spreadMode = SpreadMode.NONE;
  }
}

async function cycleTheme() {
  const order = ['system', 'hell', 'dunkel'];
  const cur = state.settings.theme || 'system';
  const next = order[(order.indexOf(cur) + 1) % order.length];
  state.settings = await echo.setSettings({ theme: next });
  applyTheme();
  toast(`Design: ${{ system: 'wie Windows', hell: 'Hell', dunkel: 'Dunkel' }[next]}`);
}

function applyTheme() {
  const t = state.settings.theme || 'system';
  document.documentElement.dataset.theme = t === 'hell' ? 'light' : t === 'dunkel' ? 'dark' : '';
}

function find(prev = false, again = true) {
  const q = $('#findInput').value;
  if (!state.pdf) return;
  eventBus.dispatch('find', { source: null, type: again ? 'again' : '', query: q, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: prev, matchDiacritics: false });
  if (!q) $('#findCount').textContent = '';
}

// ---------- Datei-Ansicht (Backstage) ----------
async function openBackstage() {
  state.settings = await echo.getSettings();
  const bs = $('#backstage');
  const recent = state.settings.recent || [];
  bs.innerHTML = `
    <nav class="bsnav">
      <button class="bsback" id="bsBack">${icon('prev', 20)} Zurück</button>
      <button data-b="open">${icon('open', 20)} Öffnen</button>
      <button data-b="new">${icon('pageadd', 20)} Neu</button>
      <button data-b="save" ${state.pdf ? '' : 'disabled'}>${icon('save', 20)} Speichern</button>
      <button data-b="saveas" ${state.pdf ? '' : 'disabled'}>${icon('saveas', 20)} Speichern unter</button>
      <button data-b="copy" ${state.pdf ? '' : 'disabled'}>${icon('copy', 20)} Kopie speichern</button>
      <button data-b="print" ${state.pdf ? '' : 'disabled'}>${icon('print', 20)} Drucken</button>
      <button data-b="props" ${state.pdf ? '' : 'disabled'}>${icon('props', 20)} Eigenschaften</button>
      <button data-b="text" ${state.pdf ? '' : 'disabled'}>${icon('text', 20)} Als Text exportieren</button>
      <hr>
      <button data-b="key">${icon('key', 20)} KI-Schlüssel</button>
      <button data-b="cert">${icon('certsign', 20)} Zertifikat</button>
      <button data-b="default">${icon('default', 20)} Standard-PDF-Programm</button>
      <button data-b="update">${icon('update', 20)} Nach Updates suchen</button>
      <button data-b="about">${icon('info', 20)} Info</button>
    </nav>
    <div class="bsmain">
      <h2>Zuletzt verwendet</h2>
      ${recent.length ? `<ul class="recent">${recent.map((f) => `<li><button data-recent="${esc(f)}">${icon('text', 20)}<span><b>${esc(f.split(/[\\/]/).pop())}</b><small>${esc(f)}</small></span></button></li>`).join('')}</ul><button class="btn small" id="bsClear">Liste leeren</button>` : '<p class="muted">Noch keine Dateien geöffnet.</p>'}
    </div>`;
  bs.hidden = false;
  bs.querySelector('#bsBack').onclick = closeBackstage;
  bs.querySelector('#bsClear')?.addEventListener('click', async () => {
    await echo.clearRecent();
    openBackstage();
  });
  bs.querySelectorAll('[data-recent]').forEach((b) => (b.onclick = () => openRecent(b.dataset.recent)));
  const acts = {
    open: () => openFile(),
    new: newDocument,
    save: async () => (await save()) && closeBackstage(),
    saveas: async () => (await save(true)) && closeBackstage(),
    copy: saveCopy,
    print: () => (closeBackstage(), print()),
    props: () => (closeBackstage(), properties()),
    text: exportText,
    key: apiKeyDialog,
    default: setDefaultApp,
    cert: certManage,
    update: () => checkUpdates(true),
    about,
  };
  bs.querySelectorAll('[data-b]').forEach((b) => (b.onclick = () => acts[b.dataset.b]()));
}

function closeBackstage() {
  $('#backstage').hidden = true;
}

async function openRecent(f) {
  try {
    await openFile(f);
  } catch {
    toast('Datei nicht gefunden.', 'error');
  }
}

async function setDefaultApp() {
  const ok = await confirm(
    'Als Standard-PDF-Programm festlegen',
    'Windows erlaubt das nur über die Einstellungen. Gleich öffnen sich die <b>Standard-Apps</b>:<ol><li>Oben „.pdf“ eintippen</li><li>Auf das aktuelle Programm klicken</li><li><b>EchoWP-Texter</b> wählen → „Als Standard festlegen“</li></ol>',
    'Einstellungen öffnen',
  );
  if (ok) echo.openDefaultApps();
}

async function about() {
  const info = await echo.appInfo();
  const r = await form({
    title: 'Über EchoWP-Texter',
    text: `${logo(64)}<br><b>EchoWP-Texter</b><div class="verbig">Version ${esc(info.version)}</div>${upd.available ? `<p><b>Update verfügbar: Version ${esc(upd.version)}</b> – oben im gelben Laufband anklicken.</p>` : ''}PDF-Programm von EchoWP – privat für Jan und Familie.<br><br>Verwendet: Electron (MIT), pdf.js (Apache 2.0), PDFium (BSD-3, über @embedpdf/pdfium, MIT), pdf-lib (MIT), node-forge (BSD-3), tesseract.js (Apache 2.0), Anthropic SDK (MIT). Details in LIZENZEN.md.`,
    fields: [{ id: 'upd', label: 'Beim Start nach neuen Versionen suchen', type: 'checkbox', value: state.settings.updateCheck !== false }],
    ok: 'Schließen',
    cancel: null,
  });
  if (r && r.upd !== (state.settings.updateCheck !== false)) state.settings = await echo.setSettings({ updateCheck: r.upd });
}

async function print() {
  if (!state.pdf) return;
  const pdf = state.pdf.annotationStorage.size ? await pdfjsLib.getDocument({ data: await currentBytes(), password: state.password || undefined }).promise : state.pdf;
  await printDialog(pdf, { current: viewer.currentPageNumber || 1, box: $('#printContainer') });
}

// ---------- Ribbon ----------
phase3 = initPhase3({
  state,
  viewer,
  eventBus,
  container,
  runOp,
  currentBytes,
  setTool: (t) => setTool(t),
  aiDocument: () => aiDocument(),
  baseName: () => baseName(),
  gotoRect: (p, r) => gotoRect(p, r),
});

const commands = {
  ...phase3.commands,
  open: () => openFile(),
  save: () => save(),
  saveas: () => save(true),
  print,
  undo,
  redo,
  zoomin: () => zoom('in'),
  zoomout: () => zoom('out'),
  fitwidth: () => zoom('page-width'),
  fitpage: () => zoom('page-fit'),
  find: () => $('#findInput').focus(),
  select: () => setTool('select'),
  hand: () => setTool('hand'),
  highlight: () => setTool('highlight'),
  ink: () => setTool('ink'),
  freetext: () => setTool('freetext'),
  stamp: () => setTool('stamp'),
  color: (v) => {
    state.color = v;
    applyEditorColor();
  },
  signature: signatureTool,
  addtext: () => setTool('addtext'),
  replacetext: () => setTool('replacetext'),
  image: pickImageTool,
  flatten,
  redact: () => setTool('redact'),
  redactsel: selectionToRedactions,
  redactsearch: searchToRedactions,
  redactapply: applyRedactions,
  redactclear: () => {
    state.redactions = [];
    drawRedactions();
    updateCommands();
  },
  rotl: () => rotate(-90),
  rotr: () => rotate(90),
  pagedel: deletePages,
  pageadd: insertBlank,
  pageinsert: insertFromFile,
  extract,
  split: splitDoc,
  merge: mergeFiles,
  images: imagesToPdf,
  protect,
  unprotect,
  props: properties,
  exporttext: exportText,
  aipanel: () => aiPanel.toggle(),
  aisummary: () => (aiPanel.show(), aiPanel.task('summary')),
  aikeypoints: () => (aiPanel.show(), aiPanel.task('keypoints')),
  aisimplify: () => (aiPanel.show(), aiPanel.task('simplify')),
  rewrite: () => rewriteSelection('besser'),
  formal: () => rewriteSelection('formell'),
  correct: () => rewriteSelection('korrektur'),
  translate: () => rewriteSelection('englisch'),
  apikey: apiKeyDialog,
  sidebar: toggleSidebar,
  single: () => setLayout('single'),
  double: () => setLayout('double'),
  wrapped: () => setLayout('wrapped'),
  theme: cycleTheme,
  fullscreen: () => echo.toggleFullscreen(),
  newwindow: () => echo.newWindow(),
  backstage: openBackstage,
  defaultapp: setDefaultApp,
  certsign: async () => {
    if (state.tool === 'certsign') return setTool('select');
    if (await ensureCert()) setTool('certsign');
  },
  certsigninv: () => certSign({ rect: null }),
  certverify: certVerify,
  certmanage: certManage,
  ocr: runOcr,
  pages: () => showSide('pages'),
  bookmarks: () => showSide('outline'),
  commentlist: () => showSide('comments'),
  checkupdate: () => checkUpdates(true),
};

function updateCommands() {
  const has = !!state.pdf;
  setEnabled((id) => {
    if (['open', 'backstage', 'merge', 'images', 'apikey', 'theme', 'fullscreen', 'newwindow', 'defaultapp', 'sidebar', 'certmanage', 'checkupdate'].includes(id)) return true;
    if (!has) return false;
    if (id === 'undo') return state.editorUndo || state.undo.length > 0;
    if (id === 'redo') return state.editorRedo || state.redo.length > 0;
    if (id === 'redactapply' || id === 'redactclear') return state.redactions.length > 0;
    return true;
  });
}

// ---------- Tastatur ----------
window.addEventListener(
  'keydown',
  (e) => {
    const k = e.key.toLowerCase();
    const inField = e.target.closest('input, textarea, select, [contenteditable], .annotationEditorLayer');
    if (e.ctrlKey && !e.altKey) {
      const map = { o: 'open', s: e.shiftKey ? 'saveas' : 'save', p: 'print', f: 'find', '+': 'zoomin', '=': 'zoomin', '-': 'zoomout', n: 'newwindow' };
      if (k === '0') {
        e.preventDefault();
        return zoom('auto');
      }
      if (map[k]) {
        e.preventDefault();
        return commands[map[k]]();
      }
      if ((k === 'z' || k === 'y') && !inField && !state.editorUndo && !state.editorRedo) {
        e.preventDefault();
        return k === 'z' && !e.shiftKey ? undo() : redo();
      }
    }
    if (k === 'escape') {
      if (e.target.closest('.tedit')) return; // Esc schließt nur den Texteditor
      if (!$('#backstage').hidden) return closeBackstage();
      if (state.tool !== 'select') setTool('select');
    }
    if (k === 'f11') {
      e.preventDefault();
      echo.toggleFullscreen();
    }
    if ((k === 'delete' || k === 'entf') && document.activeElement === $('#sidebar') && thumbs.selected().length) deletePages();
  },
  true,
);

container.addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey || !state.pdf) return;
    e.preventDefault();
    if (e.deltaY < 0) viewer.increaseScale();
    else viewer.decreaseScale();
  },
  { passive: false },
);

// ---------- Ziehen & Ablegen ----------
document.addEventListener('dragover', (e) => {
  if ([...(e.dataTransfer?.items || [])].some((i) => i.kind === 'file')) {
    e.preventDefault();
    document.body.classList.add('dropping');
  }
});
document.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) document.body.classList.remove('dropping');
});
document.addEventListener('drop', async (e) => {
  document.body.classList.remove('dropping');
  const files = [...(e.dataTransfer?.files || [])];
  if (!files.length) return;
  e.preventDefault();
  const pdfs = files.filter((f) => /\.pdf$/i.test(f.name));
  const imgs = files.filter((f) => /\.(png|jpe?g)$/i.test(f.name));
  if (pdfs.length) {
    for (const f of pdfs) await openFile(echo.pathForFile(f));
  } else if (imgs.length) {
    const data = await Promise.all(imgs.map(async (f) => ({ data: new Uint8Array(await f.arrayBuffer()) })));
    const res = await echo.op('imagesToPdf', [data]);
    if (res.ok) await openNewBytes(res.result, `${imgs[0].name.replace(/\.[^.]+$/, '')}.pdf`);
  }
});

// ---------- Start ----------
async function init() {
  $('#brandLogo').innerHTML = logo(26);
  $('#heroLogo').innerHTML = logo(120);
  $('#findPrev').innerHTML = icon('up', 16);
  $('#findNext').innerHTML = icon('down', 16);
  $('#pgPrev').innerHTML = icon('prev', 16);
  $('#pgNext').innerHTML = icon('next', 16);
  $('#zOut').innerHTML = icon('zoomout', 16);
  $('#zIn').innerHTML = icon('zoomin', 16);
  $('#aiClose').innerHTML = icon('close', 16);
  buildRibbon($('#tabs'), $('#ribbon'), $('#qat'), commands);

  $('#findInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') find(e.shiftKey, true);
    if (e.key === 'Escape') {
      e.target.value = '';
      find();
      container.focus();
    }
  });
  $('#findInput').addEventListener('input', () => find(false, false));
  $('#findPrev').onclick = () => find(true);
  $('#findNext').onclick = () => find(false);
  $('#pgPrev').onclick = () => viewer.previousPage();
  $('#pgNext').onclick = () => viewer.nextPage();
  $('#pageNum').addEventListener('change', (e) => {
    const n = Number(e.target.value);
    if (state.pdf && n >= 1 && n <= state.pdf.numPages) viewer.currentPageNumber = n;
  });
  $('#zoomSel').addEventListener('change', (e) => e.target.value !== 'custom' && zoom(e.target.value));
  $('#zOut').onclick = () => zoom('out');
  $('#zIn').onclick = () => zoom('in');
  $('#wOpen').onclick = () => openFile();
  $('#wNew').onclick = newDocument;
  $('#wImages').onclick = imagesToPdf;
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-ext]');
    if (a) {
      e.preventDefault();
      echo.openExternal(a.dataset.ext);
    }
  });

  document.querySelectorAll('.stab').forEach((b) => (b.onclick = () => showSide(b.dataset.side)));
  $('#sigBadge').onclick = certVerify;
  echo.onOcrProgress(ocrProgress);

  echo.onCloseRequested(async () => {
    if (await maybeSave()) echo.confirmClose();
    else echo.cancelClose();
  });

  const info = await echo.appInfo();
  state.settings = info.settings;
  applyTheme();
  renderWelcomeRecent();
  updateCommands();
  state.test = !!info.test;
  if (info.file) await openFile(info.file);
  else if (info.doc) {
    await loadPdf(new Uint8Array(info.doc.bytes), { name: info.doc.name, path: null });
    setDirty(true);
  }
  window.__echoReady = true;
  showVersion(info.version);
  echo.onUpdateState(setUpdateState);
  if (info.update?.available) setUpdateState(info.update);
  if (info.updated) toast(`EchoWP-Texter wurde auf Version ${info.version} aktualisiert.`, 'ok', 8000);
  if (info.updateCheck && state.settings.updateCheck !== false) {
    setTimeout(() => checkUpdates(false), info.test ? 200 : 4000);
    // Läuft der PC tagelang, trotzdem einmal täglich nachsehen
    setInterval(() => state.settings.updateCheck !== false && checkUpdates(false), 24 * 60 * 60 * 1000);
  }
}

/** Versionsnummer gut sichtbar: oben neben dem Logo und rechts in der Statusleiste. */
function showVersion(v) {
  const chip = $('#verChip');
  chip.textContent = `v${v}`;
  chip.title = `EchoWP-Texter Version ${v} – anklicken für Info und Updates`;
  chip.onclick = about;
  $('#statusVer').textContent = `EchoWP-Texter ${v}`;
  $('#statusVer').onclick = about;
}

function renderWelcomeRecent() {
  const recent = (state.settings.recent || []).slice(0, 6);
  $('#wRecent').innerHTML = recent.length
    ? `<h3>Zuletzt verwendet</h3><ul class="recent">${recent.map((f) => `<li><button data-recent="${esc(f)}">${icon('text', 18)}<span><b>${esc(f.split(/[\\/]/).pop())}</b><small>${esc(f)}</small></span></button></li>`).join('')}</ul>`
    : '';
  $('#wRecent').querySelectorAll('[data-recent]').forEach((b) => (b.onclick = () => openRecent(b.dataset.recent)));
}

// Für automatische Tests
window.__echo = { state, viewer, eventBus, commands, loadPdf, runOp, currentBytes, setTool, regionDone, showSide, certSign, checkUpdates, phase3, updateState: () => upd };

init();
