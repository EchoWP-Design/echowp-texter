// Unterschrift zeichnen (Maus, Stift oder Touch) – Ergebnis ist ein PNG mit transparentem Hintergrund.
import { icon } from './icons.js';

const KEY = 'echowp.signature';

function dataUrlToBytes(url) {
  const b64 = url.split(',')[1];
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Zugeschnittenes PNG aus der Leinwand. */
function cropped(canvas) {
  const ctx = canvas.getContext('2d');
  const { width: w, height: h } = canvas;
  const d = ctx.getImageData(0, 0, w, h).data;
  let x0 = w;
  let y0 = h;
  let x1 = 0;
  let y1 = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 10) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 <= x0 || y1 <= y0) return null;
  const pad = 8;
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(w - 1, x1 + pad);
  y1 = Math.min(h - 1, y1 + pad);
  const c = document.createElement('canvas');
  c.width = x1 - x0 + 1;
  c.height = y1 - y0 + 1;
  c.getContext('2d').drawImage(canvas, x0, y0, c.width, c.height, 0, 0, c.width, c.height);
  return c;
}

export function drawSignature() {
  return new Promise((resolve) => {
    let saved = null;
    try {
      saved = localStorage.getItem(KEY);
    } catch {
      saved = null;
    }
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg wide';
    dlg.innerHTML = `<form method="dialog">
      <header><h2>Unterschrift</h2><button type="button" class="x">${icon('close', 18)}</button></header>
      <p class="dtext">Unterschreibe im Feld mit Maus, Stift oder Finger.</p>
      <canvas class="sigpad" width="1200" height="400"></canvas>
      <div class="sigopts"><label class="check"><input type="checkbox" id="sigKeep" checked> Für nächstes Mal merken</label>
      ${saved ? '<button type="button" class="btn small" id="sigUse">Gespeicherte verwenden</button>' : ''}
      <label>Farbe <select id="sigColor"><option value="#0A0A0A">Schwarz</option><option value="#1E3A8A">Blau</option></select></label></div>
      <footer><button type="button" class="btn" id="sigClear">Löschen</button><button type="button" class="btn" id="sigCancel">Abbrechen</button><button type="submit" class="btn primary">Übernehmen</button></footer>
    </form>`;
    document.body.append(dlg);
    const c = dlg.querySelector('canvas');
    const ctx = c.getContext('2d');
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    let drawing = false;
    let last = null;
    const pos = (e) => {
      const r = c.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * c.width, y: ((e.clientY - r.top) / r.height) * c.height, p: e.pressure || 0.5 };
    };
    c.addEventListener('pointerdown', (e) => {
      drawing = true;
      last = pos(e);
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => {
      if (!drawing) return;
      const p = pos(e);
      ctx.strokeStyle = dlg.querySelector('#sigColor').value;
      ctx.lineWidth = 3 + p.p * 5;
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      last = p;
    });
    c.addEventListener('pointerup', () => (drawing = false));
    const finish = (val) => {
      dlg.close();
      dlg.remove();
      resolve(val);
    };
    dlg.querySelector('.x').onclick = () => finish(null);
    dlg.querySelector('#sigCancel').onclick = () => finish(null);
    dlg.querySelector('#sigClear').onclick = () => ctx.clearRect(0, 0, c.width, c.height);
    dlg.querySelector('#sigUse')?.addEventListener('click', () => {
      const im = new Image();
      im.onload = () => finish({ data: dataUrlToBytes(saved), width: im.naturalWidth, height: im.naturalHeight });
      im.src = saved;
    });
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      finish(null);
    });
    dlg.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const cc = cropped(c);
      if (!cc) return;
      const url = cc.toDataURL('image/png');
      if (dlg.querySelector('#sigKeep').checked) {
        try {
          localStorage.setItem(KEY, url);
        } catch {
          /* egal */
        }
      }
      finish({ data: dataUrlToBytes(url), width: cc.width, height: cc.height });
    });
    dlg.showModal();
  });
}
