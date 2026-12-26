import { getStore } from '@netlify/blobs';
import { speak } from '../lib/voice.mjs';

export default async req => {
  let msg;
  try { msg = await req.json(); } catch { msg = null; }
  if (!msg || typeof msg !== 'object') return Response.json({ error: 'Nothing was sent.' }, { status: 400 });
  const store = name => getStore({ name, consistency: 'strong' });
  const { status, audio, error } = await speak(store('games'), store('voice'), msg);
  return audio ? new Response(audio, { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' } })
    : Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });
};

export const config = { path: '/api/voice', method: 'POST' };
