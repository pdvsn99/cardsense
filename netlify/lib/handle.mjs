import { randomBytes, randomInt } from 'node:crypto';
import { finishedRound } from './history.mjs';
import { newTable, join, act, takeHand, view, expired, Oops } from './table.mjs';
import engine from '../../public/engine.js';

// No letters that look or sound alike.
const LETTERS = 'ACDEFGHJKMNPQRTUVWXY';
const makeCode = () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
const reply = (status, body) => ({ status, body });

// The device above the discard pile. It isn't a player, and is kept apart from the table so
// that its reports never get in the way of a tap. It only ever sends the name of the top card.
const CARDS = new Set(engine.fullDeck());
const LIVE = 25000;   // it reports at least every 8 seconds
const pileKey = code => code + '-pile';
const readPile = async (store, code) => (await store.getWithMetadata(pileKey(code), { type: 'json' }))?.data ?? null;
const pileView = p => (p && Date.now() - p.at < LIVE ? { card: p.card, sure: p.sure, v: p.v } : null);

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
    if (msg.do === 'above' || msg.do === 'pile') {
      const [found, was] = await Promise.all([store.getWithMetadata(code, { type: 'json' }), readPile(store, code)]);
      if (!found || expired(found.data)) return reply(404, { error: `There is no game called ${code}. Check the code.` });
      const t = found.data;
      let next;
      if (msg.do === 'above') next = { token: randomBytes(16).toString('hex'), card: null, sure: false, v: t.v };
      else {
        if (!was || msg.token !== was.token) return reply(403, { error: 'Another device is watching the pile now.' });
        const card = CARDS.has(msg.card) ? msg.card : null;
        // v: the table's version when this card appeared, so an old card is never taken for a new move.
        next = { token: was.token, card, sure: msg.sure === true, v: card === was.card && msg.n === was.n ? was.v : t.v, n: Number.isInteger(msg.n) ? msg.n : 0 };
      }
      await store.setJSON(pileKey(code), { ...next, at: Date.now() });
      return reply(200, { token: next.token, game: view(t) });
    }
    // If another phone saves first, look again and redo this tap on the new table.
    for (let i = 0; i < 6; i++) {
      const found = await store.getWithMetadata(code, { type: 'json' });
      if (!found || expired(found.data)) return reply(404, { error: `There is no game called ${code}. Check the code.` });
      const t = found.data;
      let token = String(msg.token ?? ''), next;
      if (msg.do === 'see') return reply(200, { game: { ...view(t, token), pile: pileView(await readPile(store, code)) } });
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
          const { table, advice } = takeHand(t, me, msg.hand, Number.isFinite(msg.at) ? msg.at : 0);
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
