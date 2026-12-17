// Erzeugt das App-Symbol EchoWP-Texter (SVG → PNG/ICO) nach EchoWP-Bauweise:
// rundes Elefanten-Logo Gelb auf Schwarz + kleines Dokument-Zeichen neben dem Echo-Bogen.
// Aufruf: node tool/make-icons.mjs   (braucht Playwright/Chromium, nur zum Neuerzeugen)
import { writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'branding', 'app-symbol');
mkdirSync(out, { recursive: true });
const Y = '#FFD400';
const K = '#0A0A0A';

// Strichstärken: App-Symbol wie alle EchoWP-Apps 26/18, Auge r 13 (Angleichung 17.12.2026); PDF-Dateisymbol schmaler.
const elephant = (c, w = 26, wb = 18, eye = 13) => `<g fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">
<path d="M104 62 C 60 34, 18 80, 34 130 C 44 160, 74 170, 98 150"/>
<path d="M104 62 C 132 40, 176 50, 182 92 C 186 120, 172 140, 160 160 C 150 178, 156 198, 176 196 C 192 194, 198 178, 194 164"/>
<path d="M216 180 A 32 32 0 0 0 220 138" stroke-width="${wb}"/></g><circle cx="150" cy="90" r="${eye}" fill="${c}"/>`;

// Dokument mit Eselsohr und Textzeilen (Produktzeichen „Texter“)
const docSign = (fg, bg) => `<g transform="translate(333.8,305.5) scale(0.918)">
<path d="M0 8 Q0 0 8 0 H58 L86 28 V112 Q86 120 78 120 H8 Q0 120 0 112 Z" fill="${fg}" stroke="${bg}" stroke-width="14" stroke-linejoin="round" paint-order="stroke"/>
<path d="M58 0 V22 Q58 28 64 28 H86" fill="none" stroke="${bg}" stroke-width="7" stroke-linejoin="round"/>
<g stroke="${bg}" stroke-width="9" stroke-linecap="round"><path d="M16 52 H68"/><path d="M16 74 H68"/><path d="M16 96 H48"/></g></g>`;

// Gleicher Maßstab und gleiche Lage wie alle EchoWP-App-Symbole (1024er: scale 2.55, Mitte 142/140)
const logoGroup = (c) => `<g transform="translate(74.95,77.5) scale(1.275)">${elephant(c)}</g>`;
const round = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><circle cx="256" cy="256" r="256" fill="${K}"/>${logoGroup(Y)}${docSign(Y, K)}</svg>`;
const square = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><rect width="512" height="512" rx="96" fill="${K}"/>${logoGroup(Y)}${docSign(Y, K)}</svg>`;
// Dateisymbol für .pdf-Dateien im Explorer (Seite mit Eselsohr, Logo klein)
const fileIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
<path d="M96 24 H340 L436 120 V472 Q436 488 420 488 H96 Q80 488 80 472 V40 Q80 24 96 24Z" fill="#fff" stroke="${K}" stroke-width="16" stroke-linejoin="round"/>
<path d="M340 24 V104 Q340 120 356 120 H436" fill="#eee" stroke="${K}" stroke-width="16" stroke-linejoin="round"/>
<rect x="80" y="330" width="356" height="110" fill="${K}"/><text x="258" y="413" font-family="Arial Black, Arial, sans-serif" font-weight="900" font-size="88" fill="${Y}" text-anchor="middle">PDF</text>
<g transform="translate(140,90) scale(0.85)">${elephant(K, 22, 14, 11)}</g></svg>`;

writeFileSync(join(out, 'echowp-texter_symbol_rund.svg'), round);
writeFileSync(join(out, 'echowp-texter_symbol_quadrat.svg'), square);
writeFileSync(join(out, 'echowp-texter_pdf-datei.svg'), fileIcon);

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  ({ chromium } = require('playwright-core'));
}
const browser = await chromium.launch();
const page = await browser.newPage();
async function png(svg, size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('width="512" height="512"', `width="${size}" height="${size}"`)}</body></html>`);
  return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}
function ico(pngs) {
  // ICO mit eingebetteten PNGs (Windows Vista+)
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pngs.length, 4);
  let off = head.length;
  pngs.forEach(([size, buf], i) => {
    const e = 6 + 16 * i;
    head[e] = size >= 256 ? 0 : size;
    head[e + 1] = size >= 256 ? 0 : size;
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(buf.length, e + 8);
    head.writeUInt32LE(off, e + 12);
    off += buf.length;
  });
  return Buffer.concat([head, ...pngs.map((p) => p[1])]);
}
const sizes = [16, 24, 32, 48, 64, 128, 256];
const app = [];
const file = [];
for (const s of sizes) {
  app.push([s, await png(round, s)]);
  file.push([s, await png(fileIcon, s)]);
}
writeFileSync(join(out, 'echowp-texter_symbol_rund_1024.png'), await png(round, 1024));
writeFileSync(join(out, 'echowp-texter_symbol_quadrat_512.png'), await png(square, 512));
writeFileSync(join(out, 'echowp-texter_windows.ico'), ico(app));
writeFileSync(join(out, 'echowp-texter_pdf-datei.ico'), ico(file));
mkdirSync(join(root, 'build'), { recursive: true });
writeFileSync(join(root, 'build', 'icon.ico'), ico(app));
writeFileSync(join(root, 'build', 'icon.png'), await png(round, 512));
writeFileSync(join(root, 'build', 'pdf-file.ico'), ico(file));
// Vorschau: groß, 48 px, 16 px auf hell und dunkel
const prev = `<div style="display:flex;gap:30px;align-items:center;padding:30px;background:#7a7a7a">
${round.replace('width="512" height="512"', 'width="300" height="300"')}
${square.replace('width="512" height="512"', 'width="300" height="300"')}
${round.replace('width="512" height="512"', 'width="48" height="48"')}${round.replace('width="512" height="512"', 'width="16" height="16"')}
${fileIcon.replace('width="512" height="512"', 'width="128" height="128"')}${fileIcon.replace('width="512" height="512"', 'width="32" height="32"')}</div>`;
await page.setViewportSize({ width: 1100, height: 360 });
await page.setContent(`<html><body style="margin:0">${prev}</body></html>`);
writeFileSync(join(out, '00_uebersicht.png'), await page.screenshot());
// README-Banner
await page.setViewportSize({ width: 1280, height: 320 });
await page.setContent(`<html><body style="margin:0"><div style="width:1280px;height:320px;background:${K};display:flex;align-items:center;gap:40px;padding:0 80px;box-sizing:border-box;font-family:'Inter Display','Arial Black',Arial,sans-serif">
${round.replace('width="512" height="512"', 'width="200" height="200"')}
<div><div style="display:flex;align-items:center;gap:16px"><span style="color:${Y};font-weight:900;font-size:96px;letter-spacing:-2px">Echo</span><span style="background:${Y};color:${K};font-weight:900;font-size:80px;line-height:104px;padding:0 22px;border-radius:18px">Texter</span></div>
<div style="color:#e8e8e8;font-family:Arial,sans-serif;font-size:30px;margin-top:14px">PDF lesen, bearbeiten, schwärzen – mit KI-Hilfe</div></div></div></body></html>`);
writeFileSync(join(root, 'branding', 'echowp-banner.png'), await page.screenshot());
// Android (mobile/): adaptives Symbol (Vordergrund, Monochrom, Hintergrund #0A0A0A) + klassische PNGs.
// Vordergrund auf 70 % verkleinert: alles bleibt im sicheren Kreis (66 dp von 108 dp).
const fgArt = (c, mono) => {
  const doc = mono
    ? `<defs><mask id="m"><rect width="512" height="512" fill="#fff"/><g transform="translate(333.8,305.5) scale(0.918)"><path d="M0 8 Q0 0 8 0 H58 L86 28 V112 Q86 120 78 120 H8 Q0 120 0 112 Z" fill="none" stroke="#000" stroke-width="14" stroke-linejoin="round"/><path d="M58 0 V22 Q58 28 64 28 H86" fill="none" stroke="#000" stroke-width="7"/><g stroke="#000" stroke-width="9" stroke-linecap="round"><path d="M16 52 H68"/><path d="M16 74 H68"/><path d="M16 96 H48"/></g></g></mask></defs>
<g mask="url(#m)">${logoGroup(c)}<g transform="translate(333.8,305.5) scale(0.918)"><path d="M0 8 Q0 0 8 0 H58 L86 28 V112 Q86 120 78 120 H8 Q0 120 0 112 Z" fill="${c}"/></g></g>`
    : `${logoGroup(c)}${docSign(c, K)}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><g transform="translate(256,256) scale(0.7) translate(-256,-256)">${doc}</g></svg>`;
};
const res = join(root, 'mobile', 'android-res');
const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, f] of Object.entries(dens)) {
  const dir = join(res, `mipmap-${d}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'ic_launcher.png'), await png(round, 48 * f));
  writeFileSync(join(dir, 'ic_launcher_round.png'), await png(round, 48 * f));
  writeFileSync(join(dir, 'ic_launcher_foreground.png'), await png(fgArt(Y, false), 108 * f));
  writeFileSync(join(dir, 'ic_launcher_monochrome.png'), await png(fgArt('#FFFFFF', true), 108 * f));
}
const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>
</adaptive-icon>
`;
mkdirSync(join(res, 'mipmap-anydpi-v26'), { recursive: true });
writeFileSync(join(res, 'mipmap-anydpi-v26', 'ic_launcher.xml'), adaptive);
writeFileSync(join(res, 'mipmap-anydpi-v26', 'ic_launcher_round.xml'), adaptive);
mkdirSync(join(res, 'values'), { recursive: true });
writeFileSync(join(res, 'values', 'ic_launcher_background.xml'), `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">${K}</color>
</resources>
`);
mkdirSync(join(root, 'mobile', 'assets'), { recursive: true });
writeFileSync(join(root, 'mobile', 'assets', 'logo.png'), await png(round, 192));
// Prüfbild: Vordergrund mit runder und abgerundeter Maske, dazu 48 px
const fgSvg = fgArt(Y, false).replace(/^<svg[^>]*>|<\/svg>$/g, '');
const masked = (r) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="200" height="200"><defs><clipPath id="c${r}"><rect width="512" height="512" rx="${r}"/></clipPath></defs><g clip-path="url(#c${r})"><rect width="512" height="512" fill="${K}"/>${fgSvg}</g></svg>`;
await page.setViewportSize({ width: 720, height: 260 });
await page.setContent(`<html><body style="margin:0;display:flex;gap:30px;align-items:center;padding:30px;background:#7a7a7a">${masked(256)}${masked(90)}${masked(256).replace('width="200" height="200"', 'width="48" height="48"')}${fgArt('#FFFFFF', true).replace('width="512" height="512"', 'width="200" height="200"')}</body></html>`);
writeFileSync(join(out, '00_android-vorschau.png'), await page.screenshot());
await browser.close();
console.log('Symbole erzeugt in', out);
