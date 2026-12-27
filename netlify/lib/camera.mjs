// Links the phone that watches the table with a screen that shows what it sees.
// Only card names and places are kept here. Pictures go straight from the phone
// to the screen, and never through this server.
import { randomBytes, randomInt } from 'node:crypto';

const LETTERS = 'ACDEFGHJKMNPQRTUVWXY';
// Longer than a game code, because the code lets a screen see the camera.
const makeCode = () => Array.from({ length: 6 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
const DAY = 24 * 60 * 60 * 1000;
const reply = (status, body) => ({ status, body });
const part = v => (Number.isFinite(v) && v >= 0 && v <= 1 ? Math.round(v * 100) / 100 : 0);
const num = (v, max) => (Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v) : 0);

export function clean(seen) {
  if (!seen || !Array.isArray(seen.cards)) return null;
  return {
    ...(seen.held === true && { held: true, turn: num(seen.turn, 3) }), w: num(seen.w, 9999), h: num(seen.h, 9999), at: num(seen.at, 1e15),
    cards: seen.cards.slice(0, 120).filter(c => c && typeof c === 'object').map(c => ({
      card: /^([rygb][0-9SRD]|w[WF])$/.test(c.card) ? c.card : null,
      color: /^[rygbw]$/.test(c.color) ? c.color : 'w', x: num(c.x, 9999), y: num(c.y, 9999), size: num(c.size, 9999), ...(seen.held === true && { row: num(c.row, 99) }),
      ...(c.like > 0 && { like: part(c.like), lead: part(c.lead) }),
    })),
  };
}

export async function camera(store, msg) {
  if (msg.do === 'start') {
    for (let i = 0; i < 10; i++) {
      const code = makeCode(), token = randomBytes(16).toString('hex');
      const { modified } = await store.setJSON(code, { token, at: Date.now() }, { onlyIfNew: true });
      if (modified) return reply(200, { code, token });
    }
    return reply(503, { error: 'Could not start. Try again.' });
  }
  const code = String(msg.code ?? '').toUpperCase().trim();
  if (!/^[A-Z]{6}$/.test(code)) return reply(400, { error: 'A camera code is six letters.' });
  const read = async key => (await store.getWithMetadata(key, { type: 'json' }))?.data ?? null;
  const cam = await read(code);
  if (!cam || Date.now() - cam.at > DAY) return reply(404, { error: `There is no camera called ${code}. Check the code on the phone.` });
  const link = { id: String(msg.id ?? '').slice(0, 40), sdp: String(msg.sdp ?? '') };
  if (link.sdp.length > 20000) return reply(400, { error: 'That is too big.' });

  // From the watching screen.
  if (msg.do === 'ask') { await store.setJSON(code + '-ask', link); return reply(200, {}); }
  if (msg.do === 'see') {
    const [seen, answer] = await Promise.all([read(code + '-seen'), link.id ? read(code + '-answer') : null]);
    return reply(200, { seen, answer: answer && answer.id === link.id ? answer.sdp : null });
  }
  // From the phone with the camera.
  if (msg.token !== cam.token) return reply(403, { error: 'This phone is not that camera.' });
  if (msg.do === 'answer') { await store.setJSON(code + '-answer', link); return reply(200, {}); }
  if (msg.do === 'show') {
    const seen = clean(msg.seen);
    const [ask] = await Promise.all([read(code + '-ask'), seen && store.setJSON(code + '-seen', seen)]);
    return reply(200, { ask });
  }
  return reply(400, { error: 'Nothing to do.' });
}
