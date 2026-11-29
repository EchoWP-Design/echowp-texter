// Einfache Dialoge, Meldungen und Ladeanzeige.
import { icon } from './icons.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export { esc };

/**
 * Formular-Dialog. fields: [{ id, label, type, value, options, placeholder, hint, min, max }]
 * Ergebnis: Objekt mit Werten oder null bei Abbruch.
 */
export function form({ title, text = '', fields = [], ok = 'OK', cancel = 'Abbrechen', danger = false, wide = false, extra = '' }) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = `dlg${wide ? ' wide' : ''}`;
    const rows = fields
      .map((f) => {
        const id = `f_${f.id}`;
        const v = f.value ?? '';
        let input;
        if (f.type === 'select') {
          input = `<select id="${id}">${f.options.map((o) => `<option value="${esc(o.value)}"${o.value === v ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
        } else if (f.type === 'textarea') {
          input = `<textarea id="${id}" rows="${f.rows || 5}" placeholder="${esc(f.placeholder || '')}">${esc(v)}</textarea>`;
        } else if (f.type === 'checkbox') {
          return `<label class="check"><input type="checkbox" id="${id}"${v ? ' checked' : ''}> ${esc(f.label)}</label>`;
        } else {
          input = `<input id="${id}" type="${f.type || 'text'}" value="${esc(v)}" placeholder="${esc(f.placeholder || '')}"${f.min !== undefined ? ` min="${f.min}"` : ''}${f.max !== undefined ? ` max="${f.max}"` : ''}${f.step ? ` step="${f.step}"` : ''} autocomplete="off" spellcheck="${f.type === 'password' ? 'false' : 'true'}">`;
        }
        return `<label class="field"><span>${esc(f.label)}</span>${input}${f.hint ? `<small>${esc(f.hint)}</small>` : ''}</label>`;
      })
      .join('');
    dlg.innerHTML = `<form method="dialog">
      <header><h2>${esc(title)}</h2><button type="button" class="x" value="cancel" title="Schließen">${icon('close', 18)}</button></header>
      ${text ? `<p class="dtext">${text}</p>` : ''}${rows}${extra}
      <footer>${cancel ? `<button type="button" class="btn" data-act="cancel">${esc(cancel)}</button>` : ''}<button type="submit" class="btn primary${danger ? ' danger' : ''}" data-act="ok">${esc(ok)}</button></footer>
    </form>`;
    document.body.append(dlg);
    const done = (val) => {
      dlg.close();
      dlg.remove();
      resolve(val);
    };
    dlg.querySelector('.x').onclick = () => done(null);
    dlg.querySelector('[data-act=cancel]')?.addEventListener('click', () => done(null));
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      done(null);
    });
    dlg.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const out = {};
      for (const f of fields) {
        const el = dlg.querySelector(`#f_${f.id}`);
        out[f.id] = f.type === 'checkbox' ? el.checked : f.type === 'number' ? Number(el.value) : el.value;
      }
      done(out);
    });
    dlg.showModal();
    dlg.querySelector('input:not([type=checkbox]),textarea,select')?.focus();
  });
}

export async function confirm(title, text, ok = 'OK', danger = false) {
  return (await form({ title, text, ok, danger })) !== null;
}

/** Drei Antworten: 'save' | 'discard' | null */
export function askSave(name) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg';
    dlg.innerHTML = `<form method="dialog"><header><h2>Änderungen speichern?</h2></header>
      <p class="dtext">„${esc(name)}“ wurde geändert. Sollen die Änderungen gespeichert werden?</p>
      <footer><button class="btn" value="cancel">Abbrechen</button><button class="btn" value="discard">Nicht speichern</button><button class="btn primary" value="save">Speichern</button></footer></form>`;
    document.body.append(dlg);
    dlg.addEventListener('close', () => {
      const v = dlg.returnValue;
      dlg.remove();
      resolve(v === 'save' || v === 'discard' ? v : null);
    });
    dlg.showModal();
  });
}

let toastBox;
export function toast(msg, kind = 'info', ms = 3500) {
  toastBox ||= Object.assign(document.createElement('div'), { id: 'toasts' });
  if (!toastBox.isConnected) document.body.append(toastBox);
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = msg;
  toastBox.append(t);
  setTimeout(() => t.classList.add('out'), ms);
  setTimeout(() => t.remove(), ms + 400);
}

let busyCount = 0;
export async function busy(label, fn) {
  const el = document.getElementById('busy');
  busyCount++;
  el.querySelector('span').textContent = label || 'Bitte warten …';
  el.hidden = false;
  try {
    return await fn();
  } finally {
    if (--busyCount === 0) el.hidden = true;
  }
}
