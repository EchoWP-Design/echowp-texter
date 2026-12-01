'use strict';
// Formularfelder anlegen, auflisten, löschen und ausfüllen (pdf-lib, MIT).
// Für die KI-Ausfüllhilfe liefert listFormFields zusätzlich den Text neben jedem Feld (PDFium).

const {
  PDFDocument,
  PDFTextField,
  PDFCheckBox,
  PDFDropdown,
  PDFOptionList,
  PDFRadioGroup,
  PDFButton,
  PDFSignature,
  PDFName,
  PDFBool,
  StandardFonts,
  rgb,
} = require('pdf-lib');
const { withDoc, PdfiumError } = require('./pdfium.cjs');

const TYPE_NAMES = { text: 'Textfeld', multiline: 'Mehrzeilig', checkbox: 'Kontrollkästchen', dropdown: 'Auswahlliste', radio: 'Optionsfeld', list: 'Liste', button: 'Schaltfläche', signature: 'Signaturfeld' };

async function load(bytes) {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    if (/encrypt/i.test(e.message)) throw new PdfiumError('Formularfelder in geschützten PDFs: bitte zuerst den Passwortschutz entfernen.');
    throw new PdfiumError(`PDF konnte nicht gelesen werden: ${e.message}`);
  }
}

function typeOf(f) {
  if (f instanceof PDFTextField) return f.isMultiline() ? 'multiline' : 'text';
  if (f instanceof PDFCheckBox) return 'checkbox';
  if (f instanceof PDFDropdown) return 'dropdown';
  if (f instanceof PDFOptionList) return 'list';
  if (f instanceof PDFRadioGroup) return 'radio';
  if (f instanceof PDFButton) return 'button';
  if (f instanceof PDFSignature) return 'signature';
  return 'other';
}

function valueOf(f) {
  try {
    if (f instanceof PDFTextField) return f.getText() || '';
    if (f instanceof PDFCheckBox) return f.isChecked();
    if (f instanceof PDFDropdown || f instanceof PDFOptionList) return f.getSelected().join(', ');
    if (f instanceof PDFRadioGroup) return f.getSelected() || '';
  } catch {
    // unlesbarer Wert
  }
  return '';
}

function optionsOf(f) {
  try {
    if (f instanceof PDFDropdown || f instanceof PDFOptionList || f instanceof PDFRadioGroup) return f.getOptions();
  } catch {
    // keine Optionen lesbar
  }
  return [];
}

/** Seite eines Widgets finden (über /P oder durch Suchen in den Seiten-Annots). */
function pageOfWidget(pdf, widget, ref) {
  const pages = pdf.getPages();
  const P = widget.P();
  if (P) {
    const i = pages.findIndex((p) => p.ref === P || (p.ref.objectNumber === P.objectNumber && p.ref.generationNumber === P.generationNumber));
    if (i >= 0) return i;
  }
  if (ref) {
    for (let i = 0; i < pages.length; i++) {
      const annots = pages[i].node.Annots();
      if (annots && annots.asArray().some((a) => a === ref || (a.objectNumber === ref.objectNumber && a.generationNumber === ref.generationNumber))) return i;
    }
  }
  return 0;
}

function refMap(pdf) {
  const map = new Map();
  for (const [ref, obj] of pdf.context.enumerateIndirectObjects()) map.set(obj, ref);
  return map;
}

/** Alle Felder: [{ name, type, typeName, page, rect, value, options, required, readOnly, label }] */
async function listFormFields(bytes) {
  const pdf = await load(bytes);
  const form = pdf.getForm();
  const out = [];
  let refs = null;
  for (const f of form.getFields()) {
    const widgets = f.acroField.getWidgets();
    const type = typeOf(f);
    widgets.forEach((w, k) => {
      if (type === 'radio' || k === 0) {
        const r = w.getRectangle();
        out.push({
          name: f.getName(),
          type,
          typeName: TYPE_NAMES[type] || type,
          page: pageOfWidget(pdf, w, w.P() ? null : (refs ||= refMap(pdf)).get(w.dict)),
          rect: { x: r.x, y: r.y, width: r.width, height: r.height },
          value: valueOf(f),
          options: optionsOf(f),
          required: f.isRequired(),
          readOnly: f.isReadOnly(),
          widget: k,
          onValue: type === 'radio' ? (optionsOf(f)[k] ?? '') : undefined,
        });
      }
    });
  }
  // Text neben dem Feld (Beschriftung) für die KI-Ausfüllhilfe
  if (out.length) {
    try {
      await withDoc(bytes, (doc) => {
        const m = doc.m;
        const byPage = new Map();
        for (const f of out) {
          if (!byPage.has(f.page)) byPage.set(f.page, []);
          byPage.get(f.page).push(f);
        }
        for (const [pi, list] of byPage) {
          if (pi >= doc.pageCount) continue;
          doc.withPage(pi, (pg) => {
            const tp = m.FPDFText_LoadPage(pg);
            try {
              for (const f of list) f.label = labelNear(doc, tp, f.rect);
            } finally {
              m.FPDFText_ClosePage(tp);
            }
          });
        }
      });
    } catch {
      // Beschriftung ist nur eine Hilfe
    }
  }
  return out;
}

function boundedText(doc, tp, l, t, r, b) {
  const m = doc.m;
  const n = m.FPDFText_GetBoundedText(tp, l, t, r, b, 0, 0);
  if (n <= 1) return '';
  const p = doc.malloc((n + 1) * 2);
  try {
    m.FPDFText_GetBoundedText(tp, l, t, r, b, p, n);
    return m.pdfium.UTF16ToString(p).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  } finally {
    doc.free(p);
  }
}

function labelNear(doc, tp, r) {
  const left = boundedText(doc, tp, Math.max(0, r.x - 220), r.y + r.height + 2, r.x - 1, r.y - 2);
  const above = boundedText(doc, tp, r.x - 4, r.y + r.height + 16, r.x + Math.max(r.width, 160), r.y + r.height);
  const right = r.width < 30 ? boundedText(doc, tp, r.x + r.width + 1, r.y + r.height + 2, r.x + r.width + 220, r.y - 2) : '';
  return [left, above, right].filter(Boolean).join(' | ').slice(0, 200);
}

function uniqueName(form, base) {
  const clean = String(base || 'Feld').trim().replace(/[.\s]+/g, '_') || 'Feld';
  const names = new Set(form.getFields().map((f) => f.getName()));
  if (!names.has(clean)) return clean;
  let k = 2;
  while (names.has(`${clean}_${k}`)) k++;
  return `${clean}_${k}`;
}

/**
 * Neues Feld. field: { page, rect:{x,y,width,height}, type, name, options[], value, required, fontSize }
 * Optionsfelder mit gleichem Namen bilden eine Gruppe (eine Auswahl).
 */
async function addFormField(bytes, field) {
  const pdf = await load(bytes);
  const form = pdf.getForm();
  const page = pdf.getPage(Math.max(0, Math.min(pdf.getPageCount() - 1, field.page | 0)));
  const r = field.rect || {};
  if (!(r.width > 2 && r.height > 2)) throw new PdfiumError('Das Feld ist zu klein.');
  const look = { x: r.x, y: r.y, width: r.width, height: r.height, borderColor: rgb(0.45, 0.45, 0.45), borderWidth: 1, backgroundColor: rgb(1, 1, 0.92) };
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const type = field.type || 'text';
  const opts = (field.options || []).map((o) => String(o).trim()).filter(Boolean);
  let created;
  if (type === 'radio') {
    const value = String(field.value || '').trim() || `Option ${Date.now() % 1000}`;
    let group = null;
    try {
      group = field.name ? form.getRadioGroup(String(field.name)) : null;
    } catch {
      group = null;
    }
    if (!group) group = form.createRadioGroup(uniqueName(form, field.name || 'Auswahl'));
    group.addOptionToPage(value, page, { ...look, backgroundColor: rgb(1, 1, 1) });
    created = group;
  } else {
    const name = uniqueName(form, field.name || TYPE_NAMES[type] || 'Feld');
    if (type === 'checkbox') {
      created = form.createCheckBox(name);
      created.addToPage(page, { ...look, backgroundColor: rgb(1, 1, 1) });
      if (field.value === true) created.check();
    } else if (type === 'dropdown' || type === 'list') {
      if (!opts.length) throw new PdfiumError('Bitte mindestens eine Auswahlmöglichkeit angeben.');
      created = type === 'list' ? form.createOptionList(name) : form.createDropdown(name);
      created.addOptions(opts);
      created.addToPage(page, { ...look, font });
    } else {
      created = form.createTextField(name);
      if (type === 'multiline') created.enableMultiline();
      if (field.value) created.setText(String(field.value));
      created.addToPage(page, { ...look, font });
      created.setFontSize(Number(field.fontSize) || (type === 'multiline' ? 10 : 0));
    }
  }
  if (field.required) created.enableRequired();
  return saveForm(pdf, form, font);
}

/** Feld entfernen (bei Optionsfeldern die ganze Gruppe). */
async function removeFormField(bytes, name) {
  const pdf = await load(bytes);
  const form = pdf.getForm();
  const f = form.getFieldMaybe(String(name));
  if (!f) throw new PdfiumError(`Feld „${name}“ nicht gefunden`);
  form.removeField(f);
  return pdf.save({ useObjectStreams: false });
}

/** Felder ausfüllen. values: { Feldname: Text | true/false | Option } */
async function fillFormFields(bytes, values) {
  const pdf = await load(bytes);
  const form = pdf.getForm();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const errors = [];
  for (const [name, v] of Object.entries(values || {})) {
    const f = form.getFieldMaybe(name);
    if (!f || f.isReadOnly()) continue;
    try {
      if (f instanceof PDFTextField) {
        const s = v == null ? '' : String(v);
        const max = f.getMaxLength();
        f.setText(max ? s.slice(0, max) : s);
      } else if (f instanceof PDFCheckBox) {
        if (v === true || /^(ja|yes|true|x|1|an|on)$/i.test(String(v).trim())) f.check();
        else f.uncheck();
      } else if (f instanceof PDFDropdown || f instanceof PDFOptionList) {
        const s = String(v ?? '');
        const opt = f.getOptions().find((o) => o.toLowerCase() === s.toLowerCase());
        if (opt) f.select(opt);
        else if (f instanceof PDFDropdown && f.isEditable() && s) f.select(s);
        else if (!s) f.clear();
      } else if (f instanceof PDFRadioGroup) {
        const s = String(v ?? '');
        const opt = f.getOptions().find((o) => o.toLowerCase() === s.toLowerCase());
        if (opt) f.select(opt);
        else if (!s) f.clear();
      }
    } catch (e) {
      errors.push(`${name}: ${e.message}`);
    }
  }
  return saveForm(pdf, form, font);
}

/** Speichern; enthält ein Wert Zeichen außerhalb von WinAnsi, erzeugt der Betrachter die Darstellung selbst. */
async function saveForm(pdf, form, font) {
  try {
    form.updateFieldAppearances(font);
    return await pdf.save({ useObjectStreams: false });
  } catch {
    form.acroForm.dict.set(PDFName.of('NeedAppearances'), PDFBool.True);
    return pdf.save({ useObjectStreams: false, updateFieldAppearances: false });
  }
}

module.exports = { listFormFields, addFormField, removeFormField, fillFormFields, TYPE_NAMES };
