import { randomBytes, randomInt } from 'node:crypto';
import { finishedRound } from './history.mjs';
import { newTable, join, act, takeHand, view, expired, Oops } from './table.mjs';

// No letters that look or sound alike.
const LETTERS = 'ACDEFGHJKMNPQRTUVWXY';
const makeCode = () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
const reply = (status, body) => ({ status, body });

// store: a Netlify Blobs store with strong consistency.
// save: puts a finished round in the history, and throws if it can't.
export async function handle(store, msg, save) {
  try {
    if (msg.do === 'create') {
      const token = randomBytes(16).toString('hex');
      for (let i = 0; i < 20; i++) {
        const code = makeCode(), t = newTable(code, msg.name, token);
        const old = await store.getWithMetadata(code, { type: 'json' });
        if (old && !expired(old.data)) continue;
        // Reuse a code only if nobody else grabs it first.
        const { modified } = await store.setJSON(code, t, old ? { onlyIfMatch: old.etag } : { onlyIfNew: true });
        if (modified) return reply(200, { token, game: view(t, token) });
      }
      return reply(503, { error: 'Could not start a game. Try again.' });
    }

    const code = String(msg.code ?? '').toUpperCase().trim();
    if (!/^[A-Z]{4}$/.test(code)) return reply(400, { error: 'A game code is four letters.' });
    // If another phone saves first, look again and redo this tap on the new table.
    for (let i = 0; i < 6; i++) {
      const found = await store.getWithMetadata(code, { type: 'json' });
      if (!found || expired(found.data)) return reply(404, { error: `There is no game called ${code}. Check the code.` });
      const t = found.data;
      let token = String(msg.token ?? ''), next;
      if (msg.do === 'see') return reply(200, { game: view(t, token) });
      if (msg.do === 'log') {
        const round = finishedRound(t, token, msg);
        if (!round) return reply(410, { error: 'That round can no longer be saved.' });
        try { await save(round); } catch (e) {
          console.error('Round not saved:', e.message);
          return reply(503, { error: 'Could not save the round yet.' });
        }
        return reply(200, { saved: true });
      }
      if (msg.do === 'join') {
        token = randomBytes(16).toString('hex');
        next = join(t, msg.name, token);
      } else {
        const me = t.players.findIndex(p => p.token === token);
        if (!token || me < 0) return reply(403, { error: 'You are not in this game any more.' });
        if (msg.do === 'hand') {
          if (msg.v !== t.v) return reply(409, { error: 'The table just changed.', game: view(t, token) });
          const { table, advice } = takeHand(t, me, msg.hand, Number.isFinite(msg.at) ? msg.at : 0, msg.moves === true);
          const { modified } = await store.setJSON(code, table, { onlyIfMatch: found.etag });
          if (modified) return reply(200, { v: t.v, advice });
          continue;
        }
        // The phone was looking at an old table, or a lost reply made it send twice.
        if (msg.v !== t.v) return reply(409, { error: 'The table just changed. Check it and tap again.', game: view(t, token) });
        next = act(t, me, msg);
      }
      const { modified } = await store.setJSON(code, next, { onlyIfMatch: found.etag });
      if (modified) return reply(200, { token, game: view(next, token) });
    }
    return reply(409, { error: 'The table is busy. Tap again.' });
  } catch (e) {
    if (e instanceof Oops) return reply(400, { error: e.message });
    throw e;
  }
}
