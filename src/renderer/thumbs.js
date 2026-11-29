// Seitenleiste mit Vorschaubildern: anklicken, Mehrfachauswahl, per Ziehen umsortieren.
export class Thumbs {
  constructor(el, { onGoto, onMove, onSelect }) {
    this.el = el;
    this.onGoto = onGoto;
    this.onMove = onMove;
    this.onSelect = onSelect;
    this.sel = new Set();
    this.anchor = 0;
    this.pdf = null;
    this.observer = new IntersectionObserver((entries) => entries.forEach((e) => e.isIntersecting && this.render(e.target)), { root: el.parentElement, rootMargin: '300px' });
  }

  setDocument(pdf) {
    this.pdf = pdf;
    this.sel.clear();
    this.observer.disconnect();
    this.el.innerHTML = '';
    for (let i = 0; i < pdf.numPages; i++) {
      const t = document.createElement('div');
      t.className = 'thumb';
      t.dataset.index = i;
      t.draggable = true;
      t.innerHTML = `<div class="tcanvas"></div><div class="tnum">${i + 1}</div>`;
      t.addEventListener('click', (e) => this.click(i, e));
      t.addEventListener('dragstart', (e) => {
        if (!this.sel.has(i)) this.only(i);
        e.dataTransfer.setData('text/x-echo-pages', JSON.stringify([...this.sel]));
        e.dataTransfer.effectAllowed = 'move';
      });
      t.addEventListener('dragover', (e) => {
        if (!e.dataTransfer.types.includes('text/x-echo-pages')) return;
        e.preventDefault();
        e.stopPropagation();
        const r = t.getBoundingClientRect();
        const after = e.clientY > r.top + r.height / 2;
        this.el.querySelectorAll('.dropbefore,.dropafter').forEach((x) => x.classList.remove('dropbefore', 'dropafter'));
        t.classList.add(after ? 'dropafter' : 'dropbefore');
      });
      t.addEventListener('drop', (e) => {
        const raw = e.dataTransfer.getData('text/x-echo-pages');
        if (!raw) return;
        e.preventDefault();
        e.stopPropagation();
        const after = t.classList.contains('dropafter');
        this.el.querySelectorAll('.dropbefore,.dropafter').forEach((x) => x.classList.remove('dropbefore', 'dropafter'));
        const pages = JSON.parse(raw);
        let dest = after ? i + 1 : i;
        dest -= pages.filter((p) => p < dest).length;
        this.onMove(pages, dest);
      });
      this.el.append(t);
      this.observer.observe(t);
    }
    this.setCurrent(0);
    this.onSelect(0);
  }

  async render(t) {
    if (t.dataset.done || !this.pdf) return;
    t.dataset.done = '1';
    const pdf = this.pdf;
    try {
      const page = await pdf.getPage(Number(t.dataset.index) + 1);
      const vp0 = page.getViewport({ scale: 1 });
      const scale = 120 / vp0.width;
      const vp = page.getViewport({ scale: scale * 2 });
      const c = document.createElement('canvas');
      c.width = Math.ceil(vp.width);
      c.height = Math.ceil(vp.height);
      c.style.width = `${Math.ceil(vp.width / 2)}px`;
      await page.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: vp, annotationMode: 1 }).promise;
      if (pdf !== this.pdf) return;
      t.querySelector('.tcanvas').replaceChildren(c);
    } catch {
      delete t.dataset.done;
    }
  }

  click(i, e) {
    if (e.shiftKey) {
      const [a, b] = [Math.min(this.anchor, i), Math.max(this.anchor, i)];
      if (!e.ctrlKey) this.sel.clear();
      for (let k = a; k <= b; k++) this.sel.add(k);
    } else if (e.ctrlKey) {
      if (this.sel.has(i)) this.sel.delete(i);
      else this.sel.add(i);
      this.anchor = i;
    } else {
      this.only(i);
      this.onGoto(i);
    }
    this.paint();
  }

  only(i) {
    this.sel.clear();
    this.sel.add(i);
    this.anchor = i;
    this.paint();
  }

  clearSelection() {
    this.sel.clear();
    this.paint();
  }

  selected() {
    // Einzelauswahl = aktuelle Seite; nur echte Mehrfachauswahl zählt
    return this.sel.size > 1 ? [...this.sel].sort((a, b) => a - b) : [];
  }

  paint() {
    this.el.querySelectorAll('.thumb').forEach((t) => t.classList.toggle('sel', this.sel.has(Number(t.dataset.index))));
    this.onSelect(this.sel.size);
  }

  setCurrent(i) {
    this.el.querySelectorAll('.thumb.cur').forEach((t) => t.classList.remove('cur'));
    const t = this.el.children[i];
    if (!t) return;
    t.classList.add('cur');
    if (this.sel.size <= 1) {
      this.sel.clear();
      this.sel.add(i);
      this.anchor = i;
      this.paint();
    }
    const r = t.getBoundingClientRect();
    const pr = this.el.parentElement.getBoundingClientRect();
    if (r.top < pr.top || r.bottom > pr.bottom) t.scrollIntoView({ block: 'nearest' });
  }
}
