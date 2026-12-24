// Packs the Three.js browser build from node_modules into one minified file in vendor/.
import { build } from 'esbuild';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
await build({ stdin: { contents: "export * from 'three';", resolveDir: at('.') }, bundle: true, format: 'esm', minify: true, legalComments: 'eof', target: 'es2021', outfile: at('vendor/three.module.min.js') });
copyFileSync(at('node_modules/three/LICENSE'), at('vendor/THREE-LICENSE.txt'));
const { version } = JSON.parse(readFileSync(at('node_modules/three/package.json')));
writeFileSync(at('vendor/VERSION'), `three ${version}\n`);
console.log(`Vendored three ${version}`);
