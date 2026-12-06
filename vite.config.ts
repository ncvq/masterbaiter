import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

// The service worker for offline play (registered in game.ts). It caches every built file on the first
// visit, every level of every mode included, so nothing the game loads later needs the network.
const sw = (version: string, files: string[]): string => `const VERSION = ${JSON.stringify(version)};
const FILES = ${JSON.stringify(files)};
const opts = { ignoreSearch: true, ignoreVary: true }; // index.html?level=1 is still index.html
self.addEventListener('install', (e) => e.waitUntil(caches.open(VERSION)
  .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))) // skip a stale HTTP cache
  .then(() => self.skipWaiting())));
// keeps the previous build's cache too: a tab still running that build may load one of its levels after the switch
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((ks) => Promise.all(ks.filter((k) => k.startsWith('mb-') && k !== VERSION).slice(0, -1).map((k) => caches.delete(k))))
  .then(() => self.clients.claim()))); // and serve the page that installed it, so it can go offline right away
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.open(VERSION).then((c) => c.match(e.request, opts))
    .then((r) => r || caches.match(e.request, opts))
    .then((r) => r || fetch(e.request)));
});
`;

function offline(): Plugin {
  let out = '';
  return {
    name: 'offline-sw',
    apply: 'build',
    configResolved(c) { out = path.resolve(c.root, c.build.outDir); },
    closeBundle() {
      const files = (readdirSync(out, { recursive: true }) as string[])
        .map((f) => f.split(path.sep).join('/'))
        .filter((f) => f !== 'sw.js' && statSync(path.join(out, f)).isFile())
        .sort();
      const hash = createHash('sha256');
      for (const f of files) hash.update(f).update(readFileSync(path.join(out, f)));
      writeFileSync(path.join(out, 'sw.js'), sw(`mb-${hash.digest('hex').slice(0, 12)}`, ['./', ...files]));
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [offline()],
  build: {
    target: 'es2020',
    outDir: 'dist',
    emptyOutDir: true,
  },
});
