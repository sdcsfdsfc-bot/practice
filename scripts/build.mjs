import { cp, mkdir, readdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = resolve(root, 'dist');
const modules = resolve(root, 'node_modules');
const pdf = resolve(modules, 'pdfjs-dist');
const temml = resolve(modules, 'temml');
await rm(out, { recursive: true, force: true });
await mkdir(resolve(out, 'vendor/pdf'), { recursive: true });
await mkdir(resolve(out, 'vendor/temml'), { recursive: true });
await Promise.all([
  cp(resolve(root, 'index.html'), resolve(out, 'index.html')),
  cp(resolve(root, 'src'), resolve(out, 'src'), { recursive: true }),
  cp(resolve(root, 'db'), resolve(out, 'db'), { recursive: true }),
  ...['legacy/build/pdf.min.mjs', 'legacy/build/pdf.worker.min.mjs', 'cmaps', 'standard_fonts', 'wasm', 'iccs', 'LICENSE']
    .map(path => cp(resolve(pdf, path), resolve(out, 'vendor/pdf', path.split('/').at(-1)), { recursive: true })),
  cp(resolve(temml, 'LICENSE'), resolve(out, 'vendor/temml/LICENSE')),
]);
const temmlDir = resolve(temml, 'dist');
const renderer = (await readdir(temmlDir)).find(name => /^temml\.min\.js$/i.test(name));
if (!renderer) throw new Error('Temml browser bundle is missing. Run npm install first.');
await cp(resolve(temmlDir, renderer), resolve(out, 'vendor/temml/temml.min.js'));
console.log('Built dist/ (serve it over HTTP).');
