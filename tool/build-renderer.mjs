// Baut die Oberfläche nach dist/renderer (esbuild + pdf.js-Dateien kopieren).
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist', 'renderer');
const pdfjs = join(root, 'node_modules', 'pdfjs-dist');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'pdfjs'), { recursive: true });

await build({
  entryPoints: [join(root, 'src', 'renderer', 'app.js')],
  bundle: true,
  format: 'esm',
  target: 'chrome130',
  outfile: join(out, 'app.js'),
  sourcemap: true,
  minify: process.argv.includes('--minify'),
  legalComments: 'linked',
  logLevel: 'warning',
});
for (const f of ['index.html', 'styles.css', 'tabs.html', 'tabs.js']) cpSync(join(root, 'src', 'renderer', f), join(out, f));
cpSync(join(pdfjs, 'build', 'pdf.worker.mjs'), join(out, 'pdfjs', 'pdf.worker.mjs'));
cpSync(join(pdfjs, 'web', 'pdf_viewer.css'), join(out, 'pdfjs', 'pdf_viewer.css'));
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) cpSync(join(pdfjs, d), join(out, 'pdfjs', d), { recursive: true });
cpSync(join(pdfjs, 'web', 'images'), join(out, 'pdfjs', 'images'), { recursive: true });
console.log('Oberfläche gebaut:', out);
