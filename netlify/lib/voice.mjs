// Says whose turn it is in an ElevenLabs voice. Each sentence is made once and kept.
// Only a player in a game, or the device above its discard pile, can ask, and only for these sentences, so nobody else can
// spend the credit. The key stays on the server.
import { createHash } from 'node:crypto';
import lines from '../../public/lines.js';

const VOICE = 'OiqPATYRLTttqAuBZCFK';   // Stacey Black, made in this project's own ElevenLabs account
const MOST = 200;                       // new sentences a day, in case something goes wrong
const no = (status, error) => ({ status, error });

async function make(text, { key, voice }) {
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
    method: 'POST', signal: AbortSignal.timeout(8000), headers: { 'xi-api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({ text, model_id: 'eleven_multilingual_v2' }) });
  if (!res.ok) throw new Error(`ElevenLabs answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return Buffer.from(await res.arrayBuffer());
}

// Returns { status, audio } or { status, error }.
export async function speak(games, clips, msg, env = process.env, say = make) {
  const key = env.ELEVENLABS_API_KEY, voice = env.ELEVENLABS_VOICE || VOICE;
  if (!key) return no(404, 'No voice is set up.');
  const code = String(msg.code ?? '');
  if (!/^[A-Z]{4}$/.test(code)) return no(400, 'A game code is four letters.');
  const table = (await games.getWithMetadata(code, { type: 'json' }))?.data, who = table?.players[msg.seat];
  const above = async () => (await games.getWithMetadata(code + '-pile', { type: 'json' }))?.data?.token === msg.token;
  if (!who || typeof msg.token !== 'string' || !(table.players.some(p => p.token === msg.token) || await above())) return no(403, 'You are not in this game.');
  const text = lines.line(msg.kind, msg.n, who.name, table.players[Number.isInteger(msg.other) && msg.other !== msg.seat ? msg.other : 1 - msg.seat]?.name ?? 'Nobody');
  if (!text) return no(400, 'That is not one of the lines.');
  const id = 'clip-' + createHash('sha256').update(voice + '\n' + text).digest('hex');
  const kept = (await clips.getWithMetadata(id, { type: 'json' }))?.data;
  if (kept) return { status: 200, audio: Buffer.from(kept.mp3, 'base64') };
  const day = 'made-' + new Date().toISOString().slice(0, 10), made = (await clips.getWithMetadata(day, { type: 'json' }))?.data?.n ?? 0;
  if (made >= MOST) return no(429, 'Enough new sentences for today.');
  await clips.setJSON(day, { n: made + 1 });
  try {
    const audio = await say(text, { key, voice });
    await clips.setJSON(id, { mp3: audio.toString('base64') });
    return { status: 200, audio };
  } catch (e) {
    console.error('Voice:', e.message);
    return no(502, 'The voice could not be made.');
  }
}
