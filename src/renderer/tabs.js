// Tableiste: Tabs wählen, schließen, umsortieren, in andere Fenster ziehen oder lösen.
'use strict';
(() => {
  const bar = document.getElementById('bar');
  const TYPE = 'application/x-echowp-tab';
  let state = { tabs: [], active: null };
  let mark = null;

  function render() {
    bar.textContent = '';
    for (const t of state.tabs) {
      const el = document.createElement('div');
      el.className = `t${t.id === state.active ? ' on' : ''}`;
      el.draggable = true;
      el.title = t.title;
      el.dataset.id = t.id;
      el.setAttribute('role', 'tab');
      el.setAttribute('aria-selected', String(t.id === state.active));
      const l = document.createElement('span');
      l.className = 'l';
      l.textContent = t.label.replace(/ \*$/, '');
      el.append(l);
      if (t.dirty) {
        const d = document.createElement('span');
        d.className = 'd';
        d.title = 'Ungespeicherte Änderungen';
        el.append(d);
      }
      const x = document.createElement('button');
      x.className = 'x';
      x.textContent = '×';
      x.title = 'Schließen (Strg+W)';
      x.onclick = (e) => {
        e.stopPropagation();
        window.tabs.close(t.id);
      };
      el.append(x);
      el.onmousedown = (e) => {
        if (e.button === 0 && !e.target.closest('.x')) window.tabs.select(t.id);
      };
      el.onauxclick = (e) => {
        if (e.button === 1) window.tabs.close(t.id);
      };
      el.ondragstart = (e) => {
        e.dataTransfer.setData(TYPE, String(t.id));
        e.dataTransfer.effectAllowed = 'move';
        el.classList.add('dragging');
        window.tabs.dragStart(t.id);
      };
      el.ondragend = (e) => {
        el.classList.remove('dragging');
        clearMark();
        window.tabs.dragEnd(e.dataTransfer.dropEffect, e.screenX, e.screenY);
      };
      bar.append(el);
    }
    const add = document.createElement('button');
    add.id = 'add';
    add.textContent = '+';
    add.title = 'Neuer Tab (Strg+T)';
    add.onclick = () => window.tabs.add();
    bar.append(add);
  }

  /** Einfügestelle aus der Mausposition. */
  function indexAt(x) {
    const els = [...bar.querySelectorAll('.t')];
    for (let i = 0; i < els.length; i++) {
      const r = els[i].getBoundingClientRect();
      if (x < r.left + r.width / 2) return i;
    }
    return els.length;
  }

  function showMark(i) {
    const els = [...bar.querySelectorAll('.t')];
    const ref = els[i] || els[els.length - 1];
    if (!ref) return;
    const r = ref.getBoundingClientRect();
    if (!mark) {
      mark = document.createElement('div');
      mark.className = 'mark';
      document.body.append(mark);
    }
    mark.style.left = `${(els[i] ? r.left : r.right) - 2}px`;
  }

  function clearMark() {
    mark?.remove();
    mark = null;
  }

  bar.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes(TYPE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    showMark(indexAt(e.clientX));
  });
  bar.addEventListener('dragleave', (e) => {
    if (!bar.contains(e.relatedTarget)) clearMark();
  });
  bar.addEventListener('drop', (e) => {
    if (!e.dataTransfer.types.includes(TYPE)) return;
    e.preventDefault();
    clearMark();
    window.tabs.drop(indexAt(e.clientX));
  });
  bar.addEventListener('dblclick', (e) => {
    if (e.target === bar) window.tabs.add();
  });

  window.tabs.onState((s) => {
    state = s;
    render();
  });
  render();
})();
