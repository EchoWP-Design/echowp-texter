// Seitenleiste: Lesezeichen (Inhaltsverzeichnis) und Kommentarliste.
import { icon } from './icons.js';
import { esc } from './dialogs.js';

const clone = (t) => JSON.parse(JSON.stringify(t || []));

/** Lesezeichen-Baum anzeigen und bearbeiten. Jede Änderung liefert den ganzen neuen Baum an onChange. */
export class OutlinePanel {
  constructor(el, { onGoto, onChange, currentPage, ask }) {
    this.el = el;
    this.onGoto = onGoto;
    this.onChange = onChange;
    this.currentPage = currentPage;
    this.ask = ask;
    this.tree = [];
    this.sel = null; // Pfad als Indexliste, z. B. [0, 2]
  }

  set(tree) {
    this.tree = tree || [];
    if (this.sel && !this.node(this.sel)) this.sel = null;
    this.render();
  }

  node(p, tree = this.tree) {
    let list = tree;
    let n = null;
    for (const i of p) {
      n = list?.[i];
      if (!n) return null;
      list = n.children;
    }
    return n;
  }

  parentList(p, tree) {
    let list = tree;
    for (const i of p.slice(0, -1)) list = list[i].children;
    return list;
  }

  render() {
    const tools = `<div class="ptools">
      <button class="ib" data-a="add" title="Lesezeichen für die aktuelle Seite hinzufügen">${icon('bookmarkadd', 18)}</button>
      <button class="ib" data-a="rename" title="Umbenennen">${icon('edittext', 18)}</button>
      <button class="ib" data-a="up" title="Nach oben">${icon('up', 18)}</button>
      <button class="ib" data-a="down" title="Nach unten">${icon('down', 18)}</button>
      <button class="ib" data-a="out" title="Eine Ebene höher">${icon('prev', 18)}</button>
      <button class="ib" data-a="in" title="Einrücken (Unterpunkt)">${icon('next', 18)}</button>
      <button class="ib" data-a="del" title="Löschen">${icon('close', 18)}</button>
    </div>`;
    const item = (n, p) => {
      const key = p.join('.');
      const on = this.sel && this.sel.join('.') === key;
      return `<li><button class="bm${on ? ' on' : ''}" data-p="${key}" title="${n.page >= 0 ? `Seite ${n.page + 1}` : 'ohne Ziel'}">
        ${icon('bookmark', 15)}<span>${esc(n.title)}</span><small>${n.page >= 0 ? n.page + 1 : ''}</small></button>
        ${n.children?.length ? `<ul>${n.children.map((c, k) => item(c, [...p, k])).join('')}</ul>` : ''}</li>`;
    };
    this.el.innerHTML = `${tools}${
      this.tree.length
        ? `<ul class="bmtree">${this.tree.map((n, k) => item(n, [k])).join('')}</ul>`
        : '<p class="pempty">Keine Lesezeichen.<br>Mit <b>+</b> ein Lesezeichen für die aktuelle Seite anlegen.</p>'
    }`;
    this.el.querySelectorAll('.bm').forEach((b) => {
      const p = b.dataset.p.split('.').map(Number);
      b.onclick = () => {
        this.sel = p;
        this.el.querySelectorAll('.bm.on').forEach((x) => x.classList.remove('on'));
        b.classList.add('on');
        const n = this.node(p);
        if (n && n.page >= 0) this.onGoto(n.page);
      };
      b.ondblclick = () => this.act('rename');
    });
    this.el.querySelectorAll('[data-a]').forEach((b) => (b.onclick = () => this.act(b.dataset.a)));
    const hasSel = !!this.sel;
    for (const a of ['rename', 'up', 'down', 'out', 'in', 'del']) this.el.querySelector(`[data-a=${a}]`).disabled = !hasSel;
  }

  async act(a) {
    const t = clone(this.tree);
    const p = this.sel;
    if (a === 'add') {
      const page = this.currentPage();
      const sel = String(window.getSelection() || '').trim().slice(0, 120);
      const title = await this.ask('Neues Lesezeichen', sel || `Seite ${page + 1}`);
      if (!title) return;
      const item = { title, page, children: [] };
      // hinter dem ausgewählten Eintrag auf gleicher Ebene, sonst ans Ende
      if (p) {
        const list = this.parentList(p, t);
        list.splice(p[p.length - 1] + 1, 0, item);
        this.sel = [...p.slice(0, -1), p[p.length - 1] + 1];
      } else {
        t.push(item);
        this.sel = [t.length - 1];
      }
      return this.onChange(t);
    }
    if (!p) return;
    const list = this.parentList(p, t);
    const i = p[p.length - 1];
    const n = list[i];
    if (a === 'rename') {
      const title = await this.ask('Lesezeichen umbenennen', n.title);
      if (!title || title === n.title) return;
      n.title = title;
    } else if (a === 'del') {
      list.splice(i, 1);
      this.sel = null;
    } else if (a === 'up' && i > 0) {
      [list[i - 1], list[i]] = [list[i], list[i - 1]];
      this.sel = [...p.slice(0, -1), i - 1];
    } else if (a === 'down' && i < list.length - 1) {
      [list[i + 1], list[i]] = [list[i], list[i + 1]];
      this.sel = [...p.slice(0, -1), i + 1];
    } else if (a === 'in' && i > 0) {
      list.splice(i, 1);
      const prev = list[i - 1];
      prev.children = prev.children || [];
      prev.children.push(n);
      this.sel = [...p.slice(0, -1), i - 1, prev.children.length - 1];
    } else if (a === 'out' && p.length > 1) {
      list.splice(i, 1);
      const pp = p.slice(0, -1);
      const plist = this.parentList(pp, t);
      plist.splice(pp[pp.length - 1] + 1, 0, n);
      this.sel = [...pp.slice(0, -1), pp[pp.length - 1] + 1];
    } else return;
    return this.onChange(t);
  }
}

const TYPE_ICON = { 1: 'note', 3: 'freetext', 9: 'highlight', 10: 'highlight', 11: 'highlight', 12: 'highlight', 13: 'stamp', 15: 'ink', 28: 'redact' };

/** Liste aller Kommentare mit Sprung, Bearbeiten und Löschen. */
export class CommentsPanel {
  constructor(el, { onGoto, onEdit, onDelete }) {
    this.el = el;
    this.onGoto = onGoto;
    this.onEdit = onEdit;
    this.onDelete = onDelete;
    this.items = [];
    this.filter = '';
  }

  set(items) {
    this.items = items || [];
    this.render();
  }

  render() {
    const q = this.filter.toLowerCase();
    const shown = this.items.filter((c) => !q || [c.typeName, c.author, c.text, c.marked].some((v) => String(v || '').toLowerCase().includes(q)));
    let lastPage = -1;
    const rows = shown
      .map((c) => {
        const head = c.page !== lastPage ? `<li class="cpage">Seite ${c.page + 1}</li>` : '';
        lastPage = c.page;
        const date = c.date ? new Date(c.date).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
        return `${head}<li class="citem" data-k="${this.items.indexOf(c)}">
          <div class="chead">${icon(TYPE_ICON[c.type] || 'note', 15)}<b>${esc(c.typeName)}</b><span>${esc(c.author || '')}</span>
            <button class="ib" data-a="edit" title="Notiz bearbeiten">${icon('edittext', 15)}</button>
            <button class="ib" data-a="del" title="Löschen">${icon('close', 15)}</button></div>
          ${c.marked ? `<q>${esc(c.marked)}</q>` : ''}
          ${c.text ? `<p>${esc(c.text)}</p>` : ''}
          ${date ? `<small>${esc(date)}</small>` : ''}
        </li>`;
      })
      .join('');
    this.el.innerHTML = `<div class="ptools"><input type="search" class="cfilter" placeholder="Kommentare filtern" value="${esc(this.filter)}"><span class="ccount">${this.items.length}</span></div>
      ${shown.length ? `<ul class="clist">${rows}</ul>` : `<p class="pempty">${this.items.length ? 'Kein Treffer.' : 'Keine Kommentare in diesem Dokument.'}</p>`}`;
    const f = this.el.querySelector('.cfilter');
    f.oninput = () => {
      this.filter = f.value;
      const pos = f.selectionStart;
      this.render();
      const nf = this.el.querySelector('.cfilter');
      nf.focus();
      nf.setSelectionRange(pos, pos);
    };
    this.el.querySelectorAll('.citem').forEach((li) => {
      const c = this.items[Number(li.dataset.k)];
      li.onclick = (e) => {
        const a = e.target.closest('[data-a]')?.dataset.a;
        if (a === 'edit') return this.onEdit(c);
        if (a === 'del') return this.onDelete(c);
        this.el.querySelectorAll('.citem.on').forEach((x) => x.classList.remove('on'));
        li.classList.add('on');
        this.onGoto(c);
      };
    });
  }
}
