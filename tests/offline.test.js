/**
 * The service worker's precache list has to name every file the app ships.
 * A missing entry fails silently — that file simply is not there offline,
 * and the first anyone hears of it is a lesson that will not open on a
 * train — while an entry for a file that no longer exists fails loudly,
 * because the browser refuses the whole install. Both are caught here.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const sw = readFileSync(join(root, 'sw.js'), 'utf8');
const precache = [...sw.match(/const PRECACHE = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const shipped = [
  'index.html',
  'manifest.webmanifest',
  ...walk(join(root, 'icons')),
  ...walk(join(root, 'styles')),
  ...walk(join(root, 'src')),
].map((path) => `./${relative(root, path.startsWith('/') ? path : join(root, path))}`);

test('every file the app ships is cached for offline use', () => {
  const missing = shipped.filter((file) => !precache.includes(file));
  assert.deepEqual(missing, [], `not precached, so missing offline: ${missing.join(', ')}`);
});

test('every precached file exists, or the browser refuses the whole install', () => {
  const gone = precache.filter((file) => file !== './' && !existsSync(join(root, file)));
  assert.deepEqual(gone, [], `precached but not on disk: ${gone.join(', ')}`);
});

test('the shell itself is cached under both of the URLs it is opened by', () => {
  assert.ok(precache.includes('./'), 'the bare directory URL is what an installed app opens');
  assert.ok(precache.includes('./index.html'));
});

test('nothing is precached twice', () => {
  assert.equal(new Set(precache).size, precache.length);
});

test('the page links the manifest, and the manifest\'s icons exist', () => {
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  assert.match(html, /<link rel="manifest" href="\.\/manifest\.webmanifest">/);
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'maskable'), 'no maskable icon');
  assert.ok(manifest.icons.some((icon) => icon.sizes === '192x192'), 'no 192px icon');
  for (const icon of manifest.icons) {
    assert.ok(existsSync(join(root, icon.src)), `manifest names ${icon.src}, which does not exist`);
  }
});
