// Drucken: Seiten in Druckauflösung als Bilder in einen versteckten Bereich legen, dann Windows-Druckdialog.
const DPI = 150;

export async function printDocument(pdf, box) {
  box.innerHTML = '';
  const style = document.createElement('style');
  const first = await pdf.getPage(1);
  const vp1 = first.getViewport({ scale: 1, rotation: first.rotate });
  style.textContent = `@page { size: ${vp1.width}pt ${vp1.height}pt; margin: 0; }`;
  box.append(style);
  const urls = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const vp = page.getViewport({ scale: DPI / 72 });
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
  await Promise.all([...box.querySelectorAll('img')].map((im) => (im.complete ? 1 : new Promise((r) => (im.onload = r)))));
  document.body.classList.add('printing');
  window.print();
  document.body.classList.remove('printing');
  urls.forEach((u) => URL.revokeObjectURL(u));
  box.innerHTML = '';
}
