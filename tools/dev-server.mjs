// Runs the whole app on this computer:  npm run dev
import { createServer } from 'node:http';
import { readFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getStore } from '@netlify/blobs';
import { BlobsServer } from '@netlify/blobs/server';
import { handle } from '../netlify/lib/handle.mjs';
import { camera } from '../netlify/lib/camera.mjs';
import { speak } from '../netlify/lib/voice.mjs';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript' };
const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));

export async function localStore() {
  const server = new BlobsServer({ directory: await mkdtemp(join(tmpdir(), 'cardsense-')), token: 'local' });
  const { port } = await server.start();
  const url = `http://localhost:${port}`;
  const real = getStore({ name: 'games', siteID: 'local', token: 'local', edgeURL: url, uncachedEdgeURL: url, consistency: 'strong' });
  // This local stand-in checks and then saves in two steps, so save one at a time.
  let last = Promise.resolve();
  const store = {
    getWithMetadata: (...a) => real.getWithMetadata(...a),
    setJSON: (...a) => (last = last.catch(() => {}).then(() => real.setJSON(...a))),
  };
  return { store, stop: () => server.stop() };
}

// Rounds are only printed here, never sent to the real history.
export async function serve(port = 8888, save = async r => console.log('Finished round:', r.players.join(', '), r.turns.length, 'turns')) {
  const { store, stop } = await localStore();
  const web = createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    try {
      if (pathname === '/api/game' || pathname === '/api/camera' || pathname === '/api/voice') {
        let raw = '';
        for await (const part of req) raw += part;
        if (pathname === '/api/voice') {
          const { status, audio, error } = await speak(store, store, JSON.parse(raw));
          return res.writeHead(status, { 'content-type': audio ? 'audio/mpeg' : 'application/json' }).end(audio ?? JSON.stringify({ error }));
        }
        const msg = JSON.parse(raw), { status, body } = await (pathname === '/api/game' ? handle(store, msg, save) : camera(store, msg));
        return res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      }
      const file = pathname === '/' ? 'index.html' : pathname.slice(1);
      if (!/^[\w-]+\.\w+$/.test(file)) return res.writeHead(404).end();
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'text/plain' }).end(await readFile(join(PUBLIC, file)));
    } catch (e) { console.error(e.message); if (!res.headersSent) res.writeHead(500); res.end(); }
  });
  await new Promise(ok => web.listen(port, ok));
  return { url: `http://localhost:${web.address().port}`, stop: async () => { web.closeAllConnections(); web.close(); await stop(); } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log('Open', (await serve()).url);
