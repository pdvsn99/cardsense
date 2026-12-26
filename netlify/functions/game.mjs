import { getStore } from '@netlify/blobs';
import { handle } from '../lib/handle.mjs';
import { saveRound } from '../lib/history.mjs';

export default async req => {
  let msg;
  try { msg = await req.json(); } catch { msg = null; }
  if (!msg || typeof msg !== 'object') return Response.json({ error: 'Nothing was sent.' }, { status: 400 });
  // Strong consistency, so a phone always sees the other's latest tap.
  const store = getStore({ name: 'games', consistency: 'strong' });
  const { status, body } = await handle(store, msg, saveRound);
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
};

export const config = { path: '/api/game', method: 'POST' };
