// Drucken: eigener Druckdialog mit Seitenvorschau (der Windows-Dialog zeigt für Electron-Apps keine Vorschau).
// Ablauf: Einstellungen wählen → gewählte Seiten in Druckauflösung als Bilder in den Druckbereich legen
// → Hauptprozess druckt ohne weiteren Dialog auf den gewählten Drucker.
import { icon } from './icons.js';
import { esc, toast, busy } from './dialogs.js';
import { selectPages, layoutPages, sheetCount } from './print-core.mjs';

const DPI = 150;
const PAPER = 297 / 210; // Vorschau auf A4-Verhältnis
const SHORT = 300; // kurze Papierkante der Vorschau in Pixeln (passt zu styles.css .paper)
const STORE = 'echowp.print';

const load = () => {
  try {
    return JSON.parse(localStorage.getItem(STORE) || '{}');
  } catch {
    return {};
  }
};

/** Druckdialog öffnen. pdf: pdf.js-Dokument, current: aktuelle Seite (1-basiert). */
export async function printDialog(pdf, { current = 1, box }) {
  const printers = await echo.printers();
  const saved = load();
  const count = pdf.numPages;
  const sizes = [];
  for (let i = 1; i <= count; i++) {
    const p = await pdf.getPage(i);
    const vp = p.getViewport({ scale: 1, rotation: p.rotate });
    sizes.push({ width: vp.width, height: vp.height });
  }

  const sel = await new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg printdlg';
    const prSaved = printers.find((p) => p.name === saved.printer) || printers.find((p) => p.isDefault) || printers[0];
    const opt = (v, l, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`;
    dlg.innerHTML = `<form method="dialog">
      <header><h2>Drucken</h2><button type="button" class="x" title="Schließen">${icon('close', 18)}</button></header>
      <div class="pbody">
        <div class="psettings">
          <label class="field"><span>Drucker</span>
            <select id="p_printer">${printers.length ? printers.map((p) => opt(p.name, p.label + (p.isDefault ? ' (Standard)' : ''), prSaved?.name)).join('') : '<option value="">Kein Drucker gefunden</option>'}</select></label>
          <label class="field"><span>Kopien</span><input id="p_copies" type="number" min="1" max="999" value="1"></label>
          <label class="field"><span>Seiten</span>
            <select id="p_mode">${opt('all', `Alle Seiten (${count})`)}${opt('current', `Aktuelle Seite (${current})`)}${opt('range', 'Seitenbereich …')}${count > 1 ? opt('odd', 'Nur ungerade Seiten') + opt('even', 'Nur gerade Seiten') : ''}</select></label>
          <label class="field" id="p_rangeRow" hidden><span>Seitenbereich</span><input id="p_range" placeholder="z. B. 1-3, 5" autocomplete="off" spellcheck="false"><small id="p_err" class="perr"></small></label>
          <label class="field"><span>Ausrichtung</span>
            <select id="p_orient">${opt('auto', 'Automatisch', saved.orient || 'auto')}${opt('portrait', 'Hochformat', saved.orient)}${opt('landscape', 'Querformat', saved.orient)}</select></label>
          <label class="field"><span>Farbe</span>
            <select id="p_color">${opt('color', 'Farbe', saved.color || 'color')}${opt('mono', 'Schwarzweiß', saved.color)}</select></label>
          <label class="field"><span>Beidseitig</span>
            <select id="p_duplex">${opt('simplex', 'Nur Vorderseite', saved.duplex || 'simplex')}${opt('longEdge', 'Beidseitig, lange Kante', saved.duplex)}${opt('shortEdge', 'Beidseitig, kurze Kante', saved.duplex)}</select></label>
          <button type="button" class="linkbtn" id="p_system">Windows-Druckdialog …</button>
        </div>
        <div class="ppreview">
          <div class="pstage"><div class="paper" id="p_paper"><canvas id="p_canvas"></canvas></div></div>
          <div class="pnav">
            <button type="button" class="ib" id="p_prev" title="Vorherige Seite">${icon('prev', 18)}</button>
            <span id="p_pos"></span>
            <button type="button" class="ib" id="p_next" title="Nächste Seite">${icon('next', 18)}</button>
          </div>
          <div class="psum" id="p_sum"></div>
        </div>
      </div>
      <footer><button type="button" class="btn" data-act="cancel">Abbrechen</button><button type="submit" class="btn primary" id="p_ok">${icon('print', 16)} Drucken</button></footer>
    </form>`;
    document.body.append(dlg);
    const $ = (s) => dlg.querySelector(s);
    let idx = 0;
    let list = [1];
    let job = 0;

    const read = () => ({
      printer: $('#p_printer').value,
      copies: Math.min(999, Math.max(1, Math.floor(Number($('#p_copies').value)) || 1)),
      mode: $('#p_mode').value,
      orient: $('#p_orient').value,
      color: $('#p_color').value,
      duplex: $('#p_duplex').value,
    });

    const update = async () => {
      const s = read();
      $('#p_rangeRow').hidden = s.mode !== 'range';
      const r = selectPages(s.mode, { count, current, text: $('#p_range').value });
      $('#p_err').textContent = s.mode === 'range' && $('#p_range').value.trim() ? r.error || '' : '';
      $('#p_ok').disabled = !!r.error || !printers.length;
      if (r.error) {
        $('#p_sum').textContent = s.mode === 'range' && !$('#p_range').value.trim() ? 'Seiten angeben, z. B. 1-3, 5' : r.error;
        $('#p_pos').textContent = '';
        return;
      }
      list = r.pages;
      idx = Math.min(idx, list.length - 1);
      const lay = layoutPages(s.orient, list.map((p) => sizes[p - 1]));
      const sheets = sheetCount(list.length, s.copies, s.duplex);
      $('#p_sum').textContent = `${list.length} Seite${list.length === 1 ? '' : 'n'}${s.copies > 1 ? ` × ${s.copies} Kopien` : ''} · ${sheets} Blatt`;
      $('#p_pos').textContent = `Seite ${list[idx]} · ${idx + 1} von ${list.length}`;
      $('#p_prev').disabled = idx === 0;
      $('#p_next').disabled = idx >= list.length - 1;
      const paper = $('#p_paper');
      paper.classList.toggle('land', lay.landscape);
      paper.classList.toggle('mono', s.color === 'mono');
      // Vorschau der aktuellen Seite, gedreht wie beim Druck
      const my = ++job;
      const page = await pdf.getPage(list[idx]);
      if (my !== job) return;
      const pw = lay.landscape ? SHORT * PAPER : SHORT;
      const ph = lay.landscape ? SHORT : SHORT * PAPER;
      const vp1 = page.getViewport({ scale: 1, rotation: (page.rotate + lay.rotate[idx]) % 360 });
      const scale = Math.min(pw / vp1.width, ph / vp1.height) * (window.devicePixelRatio || 1);
      const vp = page.getViewport({ scale, rotation: (page.rotate + lay.rotate[idx]) % 360 });
      const c = document.createElement('canvas');
      c.width = Math.ceil(vp.width);
      c.height = Math.ceil(vp.height);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvas: c, canvasContext: ctx, viewport: vp, intent: 'print', annotationMode: 3 }).promise;
      if (my !== job) return;
      c.id = 'p_canvas';
      $('#p_canvas').replaceWith(c);
      dlg.dataset.previewPage = String(list[idx]);
    };

    const done = (val) => {
      job++;
      dlg.close();
      dlg.remove();
      resolve(val);
    };
    const result = (system) => {
      const s = read();
      const r = selectPages(s.mode, { count, current, text: $('#p_range').value });
      if (r.error && !system) return;
      localStorage.setItem(STORE, JSON.stringify({ printer: s.printer, orient: s.orient, color: s.color, duplex: s.duplex }));
      done({ ...s, pages: r.pages || Array.from({ length: count }, (_, i) => i + 1), system });
    };

    $('.x').onclick = () => done(null);
    $('[data-act=cancel]').onclick = () => done(null);
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      done(null);
    });
    $('form').addEventListener('submit', (e) => {
      e.preventDefault();
      result(false);
    });
    $('#p_system').onclick = () => result(true);
    $('#p_prev').onclick = () => (idx = Math.max(0, idx - 1), update());
    $('#p_next').onclick = () => (idx = Math.min(list.length - 1, idx + 1), update());
    dlg.addEventListener('keydown', (e) => {
      if (e.target.matches('input,select')) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') $('#p_next').click();
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') $('#p_prev').click();
    });
    // Andere Seitenauswahl → zurück zur ersten Seite; sonst bleibt die Vorschau auf der gezeigten Seite.
    for (const id of ['#p_printer', '#p_orient', '#p_color', '#p_duplex']) $(id).addEventListener('change', update);
    $('#p_copies').addEventListener('input', update);
    $('#p_mode').addEventListener('change', () => ((idx = 0), update()));
    $('#p_range').addEventListener('input', () => ((idx = 0), update()));
    $('#p_mode').addEventListener('change', () => $('#p_mode').value === 'range' && $('#p_range').focus());
    dlg.showModal();
    $('#p_ok').focus();
    update();
  });
  if (!sel) return;

  const lay = layoutPages(sel.orient, sel.pages.map((p) => sizes[p - 1]));
  const urls = await busy('Bereite Druck vor …', () => fillPrintArea(pdf, box, sel.pages, lay, sel.color === 'mono'));
  try {
    document.body.classList.add('printing');
    const res = await echo.printRun({
      deviceName: sel.printer,
      copies: sel.copies,
      landscape: lay.landscape,
      color: sel.color !== 'mono',
      duplex: sel.duplex,
      system: sel.system,
    });
    if (res.ok) toast(sel.system ? 'Druckauftrag übergeben' : `An ${printers.find((p) => p.name === sel.printer)?.label || 'Drucker'} gesendet`, 'ok');
    else if (!res.canceled) toast(res.error || 'Drucken fehlgeschlagen', 'error');
  } finally {
    document.body.classList.remove('printing');
    urls.forEach((u) => URL.revokeObjectURL(u));
    box.innerHTML = '';
  }
}

/** Gewählte Seiten als Bilder in Druckauflösung in den (sonst unsichtbaren) Druckbereich legen. */
async function fillPrintArea(pdf, box, pages, lay, mono) {
  box.innerHTML = '';
  const style = document.createElement('style');
  style.textContent = '@page { margin: 0; }';
  box.append(style);
  box.classList.toggle('mono', mono);
  const urls = [];
  for (let k = 0; k < pages.length; k++) {
    const page = await pdf.getPage(pages[k]);
    const vp = page.getViewport({ scale: DPI / 72, rotation: (page.rotate + lay.rotate[k]) % 360 });
    const c = document.createElement('canvas');
    c.width = Math.ceil(vp.width);
    c.height = Math.ceil(vp.height);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvas: c, canvasContext: ctx, viewport: vp, intent: 'print', annotationMode: 3 }).promise;
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const url = URL.createObjectURL(blob);
    urls.push(url);
    const wrap = document.createElement('div');
    wrap.className = 'printPage';
    const img = document.createElement('img');
    img.src = url;
    wrap.append(img);
    box.append(wrap);
    page.cleanup();
  }
  await Promise.all([...box.querySelectorAll('img')].map((im) => (im.complete ? 1 : new Promise((r) => (im.onload = im.onerror = r)))));
  return urls;
}
