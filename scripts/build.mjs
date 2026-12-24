// Packs the whole game into one HTML file that opens by double-click, no server needed.
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { version } from './version.mjs';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const read = (p) => readFileSync(at(p), 'utf8');
const data = (p, type) => `data:${type};base64,${readFileSync(at(p)).toString('base64')}`;

const js = await build({
  entryPoints: [at('src/main.js')],
  bundle: true,
  format: 'iife',
  minify: true,
  target: 'es2021',
  write: false,
  alias: { three: at('vendor/three.module.min.js') },
});
const css = read('css/style.css').replace(/url\(\.\.\/(assets\/[\w-]+\.woff2)\)/g, (_, f) => `url(${data(f, 'font/woff2')})`);
const code = js.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const html = read('index.html')
  .replace('<link rel="stylesheet" href="css/style.css">', () => `<style>\n${css}</style>`)
  .replace(/<script type="importmap">.*?<\/script>\n/s, '')
  .replace('<link rel="manifest" href="manifest.webmanifest">\n', '')
  .replace('href="assets/icon.svg"', () => `href="${data('assets/icon.svg', 'image/svg+xml')}"`)
  .replace(/<script type="module">.*?<\/script>/s, () => `<script>\n${code}</script>`);
if (/(src|href)="(?!data:|#)/.test(html.replace(/<script>[\s\S]*?<\/script>/g, ''))) throw new Error('Something was left outside the file');
writeFileSync(at('version.json'), JSON.stringify(version(), null, 2) + '\n');
mkdirSync(at('dist'), { recursive: true });
writeFileSync(at('dist/mountain-king.html'), html);
console.log(`dist/mountain-king.html ${(html.length / 1024 / 1024).toFixed(2)} MB`);
