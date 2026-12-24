// Lists the files of the hosted game with one hash over all of them. The page compares the hash
// with the last one it saw, so that a returning player never runs old or half-updated files.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

export function version() {
  const files = ['index.html', 'css/style.css', 'vendor/three.module.min.js', ...readdirSync(`${root}/src`).sort().map((f) => `src/${f}`)];
  const hash = createHash('sha256');
  for (const f of files) hash.update(f).update(readFileSync(`${root}/${f}`));
  return { build: hash.digest('hex').slice(0, 12), files };
}
