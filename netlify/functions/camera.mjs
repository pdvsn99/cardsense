import { getStore } from '@netlify/blobs';
import { camera } from '../lib/camera.mjs';

export default async req => {
  let msg;
  try { msg = await req.json(); } catch { msg = null; }
  if (!msg || typeof msg !== 'object') return Response.json({ error: 'Nothing was sent.' }, { status: 400 });
  const { status, body } = await camera(getStore({ name: 'cameras', consistency: 'strong' }), msg);
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
};

export const config = { path: '/api/camera', method: 'POST' };
