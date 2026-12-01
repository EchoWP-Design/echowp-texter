// Phase 3: Text im Absatz bearbeiten, Formularfelder anlegen, PDFs vergleichen,
// Export nach Word/Bild und KI-Formular-Ausfüllhilfe.
import { icon } from './icons.js';
import { form, toast, busy, esc } from './dialogs.js';

const echo = window.echo;

/**
 * ctx: { state, viewer, container, runOp, currentBytes, setTool, aiDocument, baseName, gotoRect }
 */
export function initPhase3(ctx) {
  const { state, viewer } = ctx;

  // ---------- Text im Absatz bearbeiten ----------
  const blockCache = new Map(); // Seite → Promise<Blöcke>, gilt für state.bytes
  let cacheFor = null;
  let editor = null;

  function blocksOf(page) {
    if (cacheFor !== state.bytes) {
      blockCache.clear();
      cacheFor = state.bytes;
    }
    if (!blockCache.has(page)) {
      blockCache.set(
        page,
        echo.op('listTextBlocks', [state.bytes, page], state.password).then((r) => (r.ok ? r.result : [])),
      );
    }
    return blockCache.get(page);
  }

  function clearBlockMarks() {
    document.querySelectorAll('.tblock').forEach((m) => m.remove());
  }

  function viewportRect(pv, r) {
    const [x1, y1] = pv.viewport.convertToViewportPoint(r.x, r.y);
    const [x2, y2] = pv.viewport.convertToViewportPoint(r.x + r.width, r.y + r.height);
    return { left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
  }

  /** Absätze der sichtbaren Seiten umranden (nur im Werkzeug „Text bearbeiten“). */
  async function markBlocks(pageIndex) {
    if (state.tool !== 'edittext' || !state.pdf) return;
    const pv = viewer.getPageView(pageIndex);
    if (!pv?.div || pv.viewport.rotation) return;
    const blocks = await blocksOf(pageIndex);
    if (state.tool !== 'edittext') return;
    pv.div.querySelectorAll('.tblock').forEach((m) => m.remove());
    blocks.forEach((b, k) => {
      const el = document.createElement('div');
      el.className = 'tblock';
      el.dataset.page = pageIndex;
      el.dataset.block = k;
      el.title = 'Klicken, um diesen Absatz zu bearbeiten';
      const v = viewportRect(pv, b.rect);
      Object.assign(el.style, { left: `${v.left - 3}px`, top: `${v.top - 2}px`, width: `${v.width + 6}px`, height: `${v.height + 4}px` });
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openEditor(pageIndex, b);
      });
      pv.div.append(el);
    });
    if (!blocks.length && pageIndex === viewer.currentPageNumber - 1 && !markBlocks.hinted) {
      markBlocks.hinted = true;
      toast('Auf dieser Seite gibt es keinen bearbeitbaren Text (bei Scans zuerst „Text erkennen“ und dann „Bereich ersetzen“ nutzen).', 'info', 6000);
    }
  }

  function refreshMarks() {
    clearBlockMarks();
    if (state.tool !== 'edittext' || !state.pdf) return;
    const first = Math.max(0, viewer.currentPageNumber - 2);
    for (let i = first; i < Math.min(state.pdf.numPages, first + 4); i++) if (viewer.getPageView(i)?.renderingState === 3) markBlocks(i);
  }

  function closeEditor() {
    editor?.el.remove();
    editor = null;
  }

  const FAMILIES = { sans: 'Arial, Helvetica, sans-serif', serif: '"Times New Roman", Times, serif', mono: '"Courier New", Courier, monospace' };

  function openEditor(page, b) {
    closeEditor();
    const pv = viewer.getPageView(page);
    const scale = pv.viewport.scale;
    const v = viewportRect(pv, b.rect);
    const el = document.createElement('div');
    el.className = 'tedit';
    el.innerHTML = `<textarea spellcheck="true"></textarea>
      <div class="tebar">
        <label title="Schriftgröße (pt)">${icon('freetext', 14)}<input type="number" class="tsize" min="4" max="200" step="0.5"></label>
        <input type="color" class="tcolor" title="Schriftfarbe">
        <button type="button" class="tb tbold" title="Fett"><b>F</b></button>
        <button type="button" class="tb titalic" title="Kursiv"><i>K</i></button>
        <span class="tfont" title="Schrift im Original"></span>
        <button type="button" class="btn tcancel">Abbrechen</button>
        <button type="button" class="btn primary tok" title="Strg+Enter">Übernehmen</button>
      </div>`;
    const ta = el.querySelector('textarea');
    const st = { size: b.size, color: b.color, bold: b.bold, italic: b.italic };
    ta.value = b.text;
    el.querySelector('.tsize').value = b.size;
    el.querySelector('.tcolor').value = /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#000000';
    el.querySelector('.tfont').textContent = b.fontName ? `Original: ${b.fontName}` : '';
    const apply = () => {
      const lh = (b.lineCount > 1 ? b.lineHeight * (st.size / b.size) : st.size * 1.2) * scale;
      Object.assign(ta.style, {
        fontFamily: FAMILIES[b.family] || FAMILIES.sans,
        fontSize: `${st.size * scale}px`,
        lineHeight: `${lh}px`,
        color: st.color,
        fontWeight: st.bold ? '700' : '400',
        fontStyle: st.italic ? 'italic' : 'normal',
      });
      el.querySelector('.tbold').classList.toggle('on', st.bold);
      el.querySelector('.titalic').classList.toggle('on', st.italic);
      ta.style.height = 'auto';
      ta.style.height = `${Math.max(ta.scrollHeight, v.height + 6)}px`;
    };
    const pageW = pv.div.clientWidth;
    const w = b.lineCount > 1 ? v.width + 12 : Math.max(v.width + 40, Math.min(pageW - v.left - 8, v.width * 1.6));
    Object.assign(el.style, { left: `${v.left - 6}px`, top: `${v.top - 4}px`, width: `${Math.max(w, 260)}px` });
    ta.style.width = `${w}px`;
    ta.addEventListener('input', apply);
    el.querySelector('.tsize').addEventListener('input', (e) => {
      const n = Number(e.target.value);
      if (n >= 4 && n <= 200) {
        st.size = n;
        apply();
      }
    });
    el.querySelector('.tcolor').addEventListener('input', (e) => {
      st.color = e.target.value.toUpperCase();
      apply();
    });
    el.querySelector('.tbold').onclick = () => {
      st.bold = !st.bold;
      apply();
    };
    el.querySelector('.titalic').onclick = () => {
      st.italic = !st.italic;
      apply();
    };
    const commit = async () => {
      const text = ta.value.replace(/\s+$/, '');
      const changed = text !== b.text || st.size !== b.size || st.color !== b.color || st.bold !== b.bold || st.italic !== b.italic;
      closeEditor();
      if (!changed) return;
      await ctx.runOp(text ? 'Text geändert' : 'Absatz gelöscht', 'editTextBlock', [
        { page, objects: b.objects, check: b.check, text, size: st.size, color: st.color, bold: st.bold, italic: st.italic },
      ]);
      refreshMarks();
    };
    el.querySelector('.tok').onclick = commit;
    el.querySelector('.tcancel').onclick = closeEditor;
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    el.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') closeEditor();
      if (e.key === 'Enter' && e.ctrlKey) commit();
    });
    pv.div.append(el);
    editor = { el, page };
    apply();
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }

  function onToolChange(tool) {
    if (tool !== 'edittext') {
      closeEditor();
      clearBlockMarks();
    } else {
      markBlocks.hinted = false;
      refreshMarks();
    }
  }

  ctx.eventBus.on('pagerendered', ({ pageNumber }) => {
    if (state.tool === 'edittext') markBlocks(pageNumber - 1);
  });
  ctx.eventBus.on('scalechanging', () => {
    if (state.tool === 'edittext') {
      closeEditor();
      clearBlockMarks();
    }
  });

  // ---------- Formularfelder ----------
  const FIELD_TYPES = [
    { value: 'text', label: 'Textfeld (einzeilig)' },
    { value: 'multiline', label: 'Textfeld (mehrzeilig)' },
    { value: 'checkbox', label: 'Kontrollkästchen' },
    { value: 'dropdown', label: 'Auswahlliste (Dropdown)' },
    { value: 'radio', label: 'Optionsfeld (eine Auswahl aus mehreren)' },
  ];
  let lastType = 'text';

  async function createField(page, rect, click) {
    const r = await form({
      title: 'Formularfeld anlegen',
      text: 'Optionsfelder mit <b>gleichem Namen</b> gehören zu einer Gruppe – dort ist immer nur eins gewählt.',
      fields: [
        { id: 'type', label: 'Art', type: 'select', value: lastType, options: FIELD_TYPES },
        { id: 'name', label: 'Name (z. B. Vorname, Geburtsdatum)', value: '' },
        { id: 'options', label: 'Auswahlmöglichkeiten', type: 'textarea', rows: 3, hint: 'Auswahlliste: eine pro Zeile. Optionsfeld: der Wert dieses einen Knopfs (z. B. „Herr“).' },
        { id: 'required', label: 'Pflichtfeld', type: 'checkbox' },
      ],
      ok: 'Anlegen',
    });
    if (!r) return;
    lastType = r.type;
    const options = r.options.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    let fr = rect;
    if (click || rect.width < 6 || rect.height < 6) {
      const small = r.type === 'checkbox' || r.type === 'radio';
      const w = small ? 14 : r.type === 'multiline' ? 240 : 180;
      const h = small ? 14 : r.type === 'multiline' ? 60 : 22;
      fr = { x: rect.x, y: rect.y + rect.height - h, width: w, height: h };
    }
    await ctx.runOp('Formularfeld angelegt', 'addFormField', [
      { page, rect: fr, type: r.type, name: r.name.trim(), options: r.type === 'dropdown' ? options : [], value: r.type === 'radio' ? options[0] || '' : '', required: r.required },
    ]);
  }

  async function listFields() {
    const res = await busy('Lese Formularfelder …', async () => echo.op('listFormFields', [await ctx.currentBytes()], state.password));
    if (!res.ok) {
      toast(res.error, 'error', 6000);
      return null;
    }
    return res.result;
  }

  async function manageFields() {
    const fields = await listFields();
    if (!fields) return;
    if (!fields.length) return toast('Das Dokument hat keine Formularfelder. Mit „Feld anlegen“ kannst du welche aufziehen.', 'info', 6000);
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg wide';
    const val = (f) => (f.value === true ? '☑' : f.value === false ? '☐' : esc(f.value || ''));
    dlg.innerHTML = `<form method="dialog"><header><h2>Formularfelder (${new Set(fields.map((f) => f.name)).size})</h2><button type="button" class="x" title="Schließen">${icon('close', 18)}</button></header>
      <div class="ftable"><table><thead><tr><th>Name</th><th>Art</th><th>Seite</th><th>Wert</th><th></th></tr></thead><tbody>
      ${fields
        .map(
          (f, k) => `<tr><td><b>${esc(f.name)}</b>${f.onValue ? ` <small>(${esc(f.onValue)})</small>` : ''}${f.label ? `<br><small>${esc(f.label)}</small>` : ''}</td><td>${esc(f.typeName)}${f.required ? ' *' : ''}</td><td>${f.page + 1}</td><td>${val(f)}</td>
          <td class="acts"><button type="button" class="ib" data-goto="${k}" title="Anzeigen">${icon('search', 16)}</button><button type="button" class="ib" data-del="${k}" title="Feld löschen">${icon('pagedel', 16)}</button></td></tr>`,
        )
        .join('')}
      </tbody></table></div>
      <footer><button type="button" class="btn primary" data-act="close">Schließen</button></footer></form>`;
    document.body.append(dlg);
    const done = () => {
      dlg.close();
      dlg.remove();
    };
    dlg.querySelector('.x').onclick = done;
    dlg.querySelector('[data-act=close]').onclick = done;
    dlg.querySelectorAll('[data-goto]').forEach((b) => {
      b.onclick = () => {
        const f = fields[Number(b.dataset.goto)];
        done();
        ctx.gotoRect(f.page, f.rect);
      };
    });
    dlg.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = async () => {
        const f = fields[Number(b.dataset.del)];
        done();
        await ctx.runOp(`Feld „${f.name}“ gelöscht`, 'removeFormField', [f.name]);
        manageFields();
      };
    });
    dlg.showModal();
  }

  // ---------- KI-Formular-Ausfüllhilfe ----------
  async function aiFormFill() {
    if (!state.settings.hasApiKey) {
      toast('Für die KI-Hilfe bitte zuerst den Claude-API-Schlüssel hinterlegen (Registerkarte KI → API-Schlüssel).', 'error', 7000);
      return;
    }
    const all = await listFields();
    if (!all) return;
    const fields = [];
    const seen = new Set();
    for (const f of all) {
      if (seen.has(f.name) || f.readOnly || ['button', 'signature', 'other'].includes(f.type)) continue;
      seen.add(f.name);
      const labels = all.filter((x) => x.name === f.name && x.label).map((x) => x.label);
      fields.push({ ...f, label: [...new Set(labels)].join(' / ').slice(0, 300) });
    }
    if (!fields.length) return toast('Das Dokument hat keine ausfüllbaren Formularfelder.', 'info', 6000);
    const profile = await echo.getFormProfile();
    const r = await form({
      title: 'Formular mit KI ausfüllen',
      text: `Claude liest das Formular (${fields.length} Felder) und schlägt Werte vor. Du prüfst alles, bevor etwas eingetragen wird.`,
      fields: [
        {
          id: 'info',
          label: 'Deine Angaben',
          type: 'textarea',
          rows: 8,
          value: profile,
          placeholder: 'z. B. Name, Anschrift, Geburtsdatum, Telefon, E-Mail, IBAN, Steuer-ID … oder was in diesem Formular gefragt ist',
        },
        { id: 'remember', label: 'Angaben verschlüsselt auf diesem PC merken', type: 'checkbox', value: !!profile },
      ],
      ok: 'Vorschläge holen',
      wide: true,
    });
    if (!r) return;
    await echo.setFormProfile(r.remember ? r.info : '');
    const id = `form-${Date.now()}`;
    const res = await busy('Claude füllt das Formular aus …', async () => echo.aiFormFill({ id, doc: await ctx.aiDocument(), fields: fields.map(({ rect, widget, ...f }) => f), info: r.info }));
    if (!res.ok) return toast(res.error, 'error', 8000);
    if (!res.values.length) {
      return toast(`Claude konnte keine Felder sicher ausfüllen.${res.fragen?.length ? ` Es fehlt: ${res.fragen.join('; ')}` : ''}`, 'info', 9000);
    }
    const values = await reviewValues(fields, res);
    if (!values) return;
    await ctx.runOp('Formular ausgefüllt', 'fillFormFields', [values]);
  }

  /** Vorschläge zeigen; Ergebnis { Feld: Wert } oder null. */
  function reviewValues(fields, res) {
    return new Promise((resolve) => {
      const byName = new Map(fields.map((f) => [f.name, f]));
      const dlg = document.createElement('dialog');
      dlg.className = 'dlg wide';
      const input = (f, v, k) => {
        if (f.type === 'checkbox') return `<select data-k="${k}"><option value="ja"${v === 'ja' ? ' selected' : ''}>ja ☑</option><option value="nein"${v !== 'ja' ? ' selected' : ''}>nein ☐</option></select>`;
        if (f.options?.length) return `<select data-k="${k}">${f.options.map((o) => `<option${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
        if (f.type === 'multiline') return `<textarea data-k="${k}" rows="2">${esc(v)}</textarea>`;
        return `<input data-k="${k}" value="${esc(v)}" spellcheck="false">`;
      };
      dlg.innerHTML = `<form method="dialog"><header><h2>Vorschläge prüfen</h2><button type="button" class="x" title="Schließen">${icon('close', 18)}</button></header>
        <p class="dtext">Haken entfernen, um ein Feld nicht zu übernehmen. Werte kannst du direkt ändern.</p>
        <div class="ftable"><table><thead><tr><th></th><th>Feld</th><th>Wert</th></tr></thead><tbody>
        ${res.values
          .map((v, k) => {
            const f = byName.get(v.feld);
            return `<tr><td><input type="checkbox" data-use="${k}" checked></td><td><b>${esc(f.label || f.name)}</b><br><small>${esc(f.name)} · Seite ${f.page + 1}</small></td><td>${input(f, v.wert, k)}${v.hinweis ? `<small class="hint">${esc(v.hinweis)}</small>` : ''}</td></tr>`;
          })
          .join('')}
        </tbody></table></div>
        ${res.fragen?.length ? `<div class="aiq"><b>Fehlende Angaben</b><ul>${res.fragen.map((q) => `<li>${esc(q)}</li>`).join('')}</ul></div>` : ''}
        <footer><button type="button" class="btn" data-act="cancel">Abbrechen</button><button type="submit" class="btn primary">Übernehmen</button></footer></form>`;
      document.body.append(dlg);
      const done = (v) => {
        dlg.close();
        dlg.remove();
        resolve(v);
      };
      dlg.querySelector('.x').onclick = () => done(null);
      dlg.querySelector('[data-act=cancel]').onclick = () => done(null);
      dlg.addEventListener('cancel', (e) => {
        e.preventDefault();
        done(null);
      });
      dlg.querySelector('form').addEventListener('submit', (e) => {
        e.preventDefault();
        const out = {};
        res.values.forEach((v, k) => {
          if (!dlg.querySelector(`[data-use="${k}"]`).checked) return;
          const f = byName.get(v.feld);
          const val = dlg.querySelector(`[data-k="${k}"]`).value;
          out[v.feld] = f.type === 'checkbox' ? val === 'ja' : val;
        });
        done(out);
      });
      dlg.showModal();
    });
  }

  // ---------- Vergleichen ----------
  async function compareDocs() {
    const files = await echo.pickPdfs(false);
    if (!files.length) return;
    const other = files[0];
    const r = await form({
      title: 'Dokumente vergleichen',
      text: `Geöffnet: <b>${esc(state.name || 'Dokument')}</b><br>Ausgewählt: <b>${esc(other.name)}</b>`,
      fields: [
        {
          id: 'order',
          label: 'Welche Fassung ist neuer?',
          type: 'select',
          value: 'openNew',
          options: [
            { value: 'openNew', label: `Die geöffnete („${state.name || 'Dokument'}“) ist die neue Fassung` },
            { value: 'openOld', label: `Die ausgewählte („${other.name}“) ist die neue Fassung` },
          ],
        },
      ],
      ok: 'Vergleichen',
      wide: true,
    });
    if (!r) return;
    const cur = await ctx.currentBytes();
    const mine = { bytes: cur, name: state.name || 'Dokument.pdf', password: state.password };
    const theirs = { bytes: other.bytes, name: other.name, password: '' };
    const [oldD, newD] = r.order === 'openNew' ? [theirs, mine] : [mine, theirs];
    for (let attempt = 0; attempt < 4; attempt++) {
      const res = await busy('Vergleiche …', () =>
        echo.compare(oldD.bytes, newD.bytes, { oldName: oldD.name, newName: newD.name, oldPassword: oldD.password, newPassword: newD.password }),
      );
      if (res.ok) {
        const s = res.stats;
        toast(s.changes ? `${s.changes} Änderung${s.changes === 1 ? '' : 'en'} gefunden – Ergebnis im neuen Tab` : 'Keine Textunterschiede – Ergebnis im neuen Tab', 'ok', 6000);
        return res;
      }
      if (res.code !== 'PASSWORD') return toast(res.error, 'error', 7000);
      const pw = await form({ title: 'Passwort erforderlich', text: `„${esc(theirs.name)}“ ist geschützt.`, fields: [{ id: 'pw', label: 'Passwort', type: 'password' }], ok: 'Öffnen' });
      if (!pw) return;
      theirs.password = pw.pw;
    }
  }

  // ---------- Export ----------
  async function exportWord() {
    const bytes = await ctx.currentBytes();
    const res = await busy('Erzeuge Word-Datei …', () => echo.exportDocx(bytes, ctx.baseName(), state.password));
    if (res.canceled) return;
    if (!res.ok) return toast(res.error, 'error', 7000);
    toast(`Gespeichert: ${res.name}`, 'ok', 5000);
    if (!state.test) echo.openExported(res.path);
    return res;
  }

  async function exportImages() {
    const n = state.pdf.numPages;
    const r = await form({
      title: 'Seiten als Bild speichern',
      fields: [
        { id: 'range', label: 'Seiten', value: n > 1 ? `1-${n}` : '1', hint: 'z. B. 1,3-5 – jede Seite wird eine eigene Bilddatei' },
        { id: 'format', label: 'Format', type: 'select', value: 'png', options: [{ value: 'png', label: 'PNG (verlustfrei, für Text)' }, { value: 'jpeg', label: 'JPEG (kleiner, für Fotos)' }] },
        {
          id: 'dpi',
          label: 'Auflösung',
          type: 'select',
          value: '150',
          options: [
            { value: '72', label: '72 dpi (Bildschirm, klein)' },
            { value: '150', label: '150 dpi (Standard)' },
            { value: '300', label: '300 dpi (Druck)' },
          ],
        },
      ],
      ok: 'Speichern',
    });
    if (!r) return;
    const pr = await echo.op('parseRange', [r.range, n]);
    if (!pr.ok) return toast(pr.error, 'error');
    if (!pr.result.length) return toast('Keine gültigen Seiten angegeben.', 'error');
    const bytes = await ctx.currentBytes();
    const res = await busy('Erzeuge Bilder …', () => echo.exportImages(bytes, { pages: pr.result, dpi: Number(r.dpi), format: r.format, baseName: ctx.baseName() }, state.password));
    if (res.canceled) return;
    if (!res.ok) return toast(res.error, 'error', 7000);
    toast(`${res.count} Bild${res.count === 1 ? '' : 'er'} gespeichert`, 'ok', 5000);
    return res;
  }

  return {
    onToolChange,
    createField,
    commands: {
      edittext: () => ctx.setTool(state.tool === 'edittext' ? 'select' : 'edittext'),
      formfield: () => ctx.setTool(state.tool === 'formfield' ? 'select' : 'formfield'),
      fieldlist: manageFields,
      aiformfill: aiFormFill,
      compare: compareDocs,
      exportword: exportWord,
      exportimages: exportImages,
    },
    _test: { blocksOf, openEditor, refreshMarks, reviewValues },
  };
}
