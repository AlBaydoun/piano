/**
 * Offline support.
 *
 * Every file the app is made of is cached when the service worker installs,
 * so after one visit the whole thing — every lesson, every language, every
 * view that is only loaded on demand — runs with the network switched off.
 *
 * Requests go to the network first and fall back to the cache. That is the
 * right way round for an app with no build step: online you always get the
 * current files, and all of them from the same version, rather than a mix of
 * old modules from the cache and new ones from the server; offline you get
 * the last complete set you had.
 *
 * The list below must name every file the app ships. tests/offline.test.js
 * checks it against the files on disk, because a missing entry fails silently
 * (that file just isn't there offline) and an extra one fails loudly (the
 * whole install is refused).
 */

const CACHE = 'open-piano';

const PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/icon-maskable.svg',
  './icons/icon.svg',
  './styles/main.css',
  './src/app.js',
  './src/audio.js',
  './src/data/drills.js',
  './src/data/grooves.js',
  './src/data/lessons.js',
  './src/data/plan.js',
  './src/data/rhythms.js',
  './src/data/songs.js',
  './src/i18n.js',
  './src/input.js',
  './src/keyboard.js',
  './src/locales/ar/index.js',
  './src/locales/ar/lessons.js',
  './src/locales/ar/songs.js',
  './src/locales/ar/ui.js',
  './src/locales/de/index.js',
  './src/locales/de/lessons.js',
  './src/locales/de/songs.js',
  './src/locales/de/ui.js',
  './src/locales/en/index.js',
  './src/locales/en/lessons.js',
  './src/locales/en/songs.js',
  './src/locales/en/ui.js',
  './src/locales/ru/index.js',
  './src/locales/ru/lessons.js',
  './src/locales/ru/songs.js',
  './src/locales/ru/ui.js',
  './src/main.js',
  './src/microphone.js',
  './src/pitch.js',
  './src/rhythm-staff.js',
  './src/router.js',
  './src/staff.js',
  './src/storage.js',
  './src/theory.js',
  './src/ui.js',
  './src/views/chordtrainer.js',
  './src/views/drillkit.js',
  './src/views/eartrainer.js',
  './src/views/freeplay.js',
  './src/views/home.js',
  './src/views/keytrainer.js',
  './src/views/lesson.js',
  './src/views/lessons.js',
  './src/views/notereader.js',
  './src/views/player.js',
  './src/views/practice.js',
  './src/views/progress.js',
  './src/views/reference.js',
  './src/views/rhythmtrainer.js',
  './src/views/songs.js',
  './src/views/workshop.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      // Bypass the HTTP cache, so a new service worker never precaches stale copies.
      .then((cache) => cache.addAll(PRECACHE.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(networkFirst(request));
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    // The app routes with the hash, so any page it can be opened on is index.html.
    if (request.mode === 'navigate') {
      const shell = await cache.match('./index.html');
      if (shell) return shell;
    }
    throw error;
  }
}
