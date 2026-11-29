// KI-Seitenleiste: Zusammenfassen, Fragen stellen, Text umformulieren (Claude, gestreamt).
import { toast, esc } from './dialogs.js';
import { icon } from './icons.js';

const echo = window.echo;
const LABELS = { summary: 'Zusammenfassung', keypoints: 'Fristen & Beträge', simplify: 'Einfach erklärt' };
const STYLE_LABELS = { besser: 'Umformuliert', formell: 'Formeller', kuerzer: 'Gekürzt', einfach: 'Einfache Sprache', korrektur: 'Korrigiert', englisch: 'Englisch', deutsch: 'Deutsch' };

/** Kleiner, sicherer Markdown-Renderer (Text wird zuerst maskiert). */
export function markdown(src) {
  const lines = esc(src).split('\n');
  const out = [];
  let list = null;
  let table = null;
  let code = false;
  const inline = (s) =>
    s
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>');
  const closeList = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  const closeTable = () => {
    if (table) out.push('</tbody></table>');
    table = null;
  };
  for (const line of lines) {
    if (/^```/.test(line)) {
      closeList();
      closeTable();
      out.push(code ? '</pre>' : '<pre>');
      code = !code;
      continue;
    }
    if (code) {
      out.push(`${line}\n`);
      continue;
    }
    const tr = /^\s*\|(.+)\|\s*$/.exec(line);
    if (tr) {
      closeList();
      const cells = tr[1].split('|').map((c) => c.trim());
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
      if (!table) {
        out.push(`<table><thead><tr>${cells.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>`);
        table = true;
      } else out.push(`<tr>${cells.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`);
      continue;
    }
    closeTable();
    let m;
    if ((m = /^(#{1,4})\s+(.*)$/.exec(line))) {
      closeList();
      out.push(`<h${Math.min(6, m[1].length + 2)}>${inline(m[2])}</h${Math.min(6, m[1].length + 2)}>`);
    } else if ((m = /^\s*[-*•]\s+(.*)$/.exec(line))) {
      if (list !== 'ul') {
        closeList();
        out.push('<ul>');
        list = 'ul';
      }
      out.push(`<li>${inline(m[1])}</li>`);
    } else if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(line))) {
      if (list !== 'ol') {
        closeList();
        out.push('<ol>');
        list = 'ol';
      }
      out.push(`<li>${inline(m[1])}</li>`);
    } else if (!line.trim()) {
      closeList();
    } else {
      closeList();
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  closeList();
  closeTable();
  if (code) out.push('</pre>');
  return out.join('');
}

export class AiPanel {
  constructor(el, { getDoc, getSelection }) {
    this.el = el;
    this.getDoc = getDoc;
    this.getSelection = getSelection;
    this.log = el.querySelector('#aiLog');
    this.input = el.querySelector('#aiInput');
    this.history = [];
    this.current = null;
    this.seq = 0;
    el.querySelector('#aiClose').onclick = () => this.hide();
    el.querySelectorAll('[data-task]').forEach((b) => (b.onclick = () => this.task(b.dataset.task)));
    el.querySelector('#aiForm').addEventListener('submit', (e) => {
      e.preventDefault();
      this.ask();
    });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.ask();
      }
    });
    echo.onAiChunk((id, t) => {
      if (this.current?.id !== id) return;
      this.current.text += t;
      this.current.body.innerHTML = markdown(this.current.text);
      this.log.scrollTop = this.log.scrollHeight;
    });
    this.reset();
  }

  show() {
    this.el.hidden = false;
    document.body.classList.add('ai-open');
    window.dispatchEvent(new Event('resize'));
  }

  hide() {
    this.el.hidden = true;
    document.body.classList.remove('ai-open');
    window.dispatchEvent(new Event('resize'));
  }

  toggle() {
    if (this.el.hidden) this.show();
    else this.hide();
  }

  reset() {
    this.history = [];
    this.log.innerHTML = `<div class="aiEmpty">${icon('ai', 40)}<p>Claude liest das geöffnete Dokument und beantwortet Fragen dazu.</p><p class="muted">Das Dokument wird dafür an die Claude API (Anthropic) gesendet. Kosten laufen über deinen eigenen API-Schlüssel.</p></div>`;
  }

  bubble(role, title) {
    this.log.querySelector('.aiEmpty')?.remove();
    const b = document.createElement('div');
    b.className = `msg ${role}`;
    b.innerHTML = `${title ? `<div class="mtitle">${esc(title)}</div>` : ''}<div class="mbody"></div>`;
    this.log.append(b);
    this.log.scrollTop = this.log.scrollHeight;
    return b;
  }

  addTools(bubble, text) {
    const bar = document.createElement('div');
    bar.className = 'mtools';
    bar.innerHTML = `<button class="chip">Kopieren</button><button class="chip">Als Text speichern</button>`;
    const [copy, save] = bar.querySelectorAll('button');
    copy.onclick = async () => {
      await navigator.clipboard.writeText(text);
      toast('In die Zwischenablage kopiert', 'ok');
    };
    save.onclick = () => echo.saveText('KI-Antwort.md', text);
    bubble.append(bar);
  }

  async stream(req, bubble) {
    if (this.current) return toast('Bitte warten, bis die laufende Antwort fertig ist.');
    const id = `ai${++this.seq}`;
    const body = bubble.querySelector('.mbody');
    body.innerHTML = '<span class="typing">Claude denkt nach …</span>';
    const stop = document.createElement('button');
    stop.className = 'chip stop';
    stop.textContent = 'Stopp';
    stop.onclick = () => echo.aiCancel(id);
    bubble.append(stop);
    this.current = { id, text: '', body };
    this.el.classList.add('busy');
    let res;
    try {
      res = await echo.aiRun({ ...req, id });
    } catch (e) {
      res = { ok: false, error: e.message };
    }
    const text = this.current.text;
    this.current = null;
    this.el.classList.remove('busy');
    stop.remove();
    if (!res.ok) {
      body.innerHTML = `<p class="err">${esc(res.error)}</p>${/Schlüssel/.test(res.error) ? '<p><button class="chip" data-key>Schlüssel einrichten</button></p>' : ''}`;
      body.querySelector('[data-key]')?.addEventListener('click', () => document.querySelector('[data-cmd=apikey]')?.click());
      return null;
    }
    if (res.truncated) body.insertAdjacentHTML('beforeend', '<p class="muted">(Antwort wurde gekürzt)</p>');
    this.addTools(bubble, text);
    return text;
  }

  async task(task) {
    let doc;
    try {
      doc = await this.getDoc();
    } catch (e) {
      return toast(e.message, 'error');
    }
    const b = this.bubble('ai', LABELS[task]);
    const text = await this.stream({ kind: 'task', task, doc }, b);
    if (text) {
      this.history = [
        { role: 'user', text: `Aufgabe: ${LABELS[task]}` },
        { role: 'assistant', text },
      ];
    }
  }

  async ask() {
    const q = this.input.value.trim();
    if (!q) return;
    let doc;
    try {
      doc = await this.getDoc();
    } catch (e) {
      return toast(e.message, 'error');
    }
    this.input.value = '';
    const u = this.bubble('user');
    u.querySelector('.mbody').textContent = q;
    const b = this.bubble('ai');
    const text = await this.stream({ kind: 'chat', question: q, history: this.history, doc }, b);
    if (text) this.history.push({ role: 'user', text: q }, { role: 'assistant', text });
  }

  async rewrite(text, style) {
    const u = this.bubble('user', 'Markierter Text');
    u.querySelector('.mbody').textContent = text.length > 600 ? `${text.slice(0, 600)} …` : text;
    const b = this.bubble('ai', STYLE_LABELS[style] || 'Umformuliert');
    await this.stream({ kind: 'rewrite', style, text }, b);
  }
}
