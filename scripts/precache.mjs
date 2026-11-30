/**
 * Rewrite the service worker's precache list from the files that ship.
 *
 *   npm run precache
 *
 * Run it after adding or removing a file. tests/offline.test.js fails until
 * you do, which is the point: a file missing from the list is a file missing
 * offline, and nobody finds out until they are somewhere without a signal.
 */

import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const files = [
  './',
  './index.html',
  './manifest.webmanifest',
  ...['icons', 'styles', 'src'].flatMap((dir) => walk(join(root, dir)).sort())
    .map((path) => `./${relative(root, path)}`),
];

const swPath = join(root, 'sw.js');
const source = readFileSync(swPath, 'utf8');
const listing = files.map((file) => `  '${file}',`).join('\n');
const updated = source.replace(/const PRECACHE = \[[\s\S]*?\];/, `const PRECACHE = [\n${listing}\n];`);

if (updated === source) {
  console.log(`Precache list already up to date (${files.length} files).`);
} else {
  writeFileSync(swPath, updated);
  console.log(`Precache list rewritten: ${files.length} files.`);
}
