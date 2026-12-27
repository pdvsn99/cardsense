// The history of finished rounds, kept in Supabase for improving the advice.
import engine from '../../public/engine.js';

// This key is meant to be public. ROUND_SECRET, set in Netlify, is what lets us save.
const URL = 'https://qkwrtartmuqqubdblxmy.supabase.co/rest/v1/rpc/';
const KEY = 'sb_publishable_xadpyzwT_DONVY0UvBGDVQ_DnEsy1PZ';
const CARDS = new Set(engine.fullDeck());

// What the camera thought happened, and what the players said about it. From the table screen,
// or from each player's phone (see `saw` in table.mjs).
const TYPES = ['start', 'top', 'play', 'draw', 'take', 'pick', 'hand'], ANSWERS = ['yes', 'no', 'undone', 'missed'];
const cardList = l => Array.isArray(l) && l.length <= 60 && l.every(c => CARDS.has(c));
const share = v => (Number.isFinite(v) && v >= 0 && v <= 1 ? v : null);
export function cleanGuesses(list) {
  return (Array.isArray(list) ? list : []).slice(0, 500)
    .filter(g => g && Number.isInteger(g.v) && TYPES.includes(g.type) && ANSWERS.includes(g.answer) && cardList(g.guessed) && (g.actual == null || cardList(g.actual)))
    .map(g => ({ v: g.v, seat: Number.isInteger(g.seat) && g.seat >= 0 && g.seat < 10 ? g.seat : null, type: g.type, guessed: g.guessed, answer: g.answer, actual: g.actual ?? null, likeness: share(g.likeness), margin: share(g.margin) }));
}

// Joins the moves everyone saw with the hands one phone has just sent.
// Returns null unless that phone played in the round and the round is over.
export function finishedRound(t, token, msg) {
  const rec = (t.done ?? []).find(r => r.id === msg.id);
  const seat = token && rec ? rec.tokens.indexOf(token) : -1;
  if (seat < 0) return null;
  const sent = new Map((Array.isArray(msg.turns) ? msg.turns : []).slice(0, 1000).map(x => [x?.v, x]));
  const { tokens, moves, advice = {}, guesses: noted = [], ...round } = rec;
  const sentGuesses = cleanGuesses(msg.guesses), guesses = sentGuesses.length ? sentGuesses : noted;
  return { ...round, ...(guesses.length && { guesses }), turns: moves.map(({ hit, drew, ...m }) => {
    const told = advice[m.v];
    if (told) m = { ...m, advice_card: told.card, advice_color: told.color, advice_chance: told.chance };
    const mine = m.seat === seat ? sent.get(m.v) : null;
    const good = mine && Array.isArray(mine.hand) && mine.hand.length === m.counts[seat] && mine.hand.every(c => CARDS.has(c));
    if (!good) return m;
    // Advice the phone worked out itself, because it could not reach the server.
    const a = mine.advice, ok = !told && a && CARDS.has(a.card) && engine.COLORS.includes(a.color) && a.chance >= 0 && a.chance <= 1;
    return { ...m, hand: mine.hand, ...(ok && { advice_card: a.card, advice_color: a.color, advice_chance: a.chance }) };
  }) };
}

async function call(name, body) {
  const res = await fetch(URL + name, { method: 'POST', signal: AbortSignal.timeout(8000),
    headers: { apikey: KEY, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`Supabase answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

export async function saveRound({ guesses, ...round }, secret = process.env.ROUND_SECRET) {
  if (!secret) throw new Error('ROUND_SECRET is not set');
  await call('save_round', { secret, data: round });
  // The round matters more, so it still counts as saved if only this part fails.
  if (guesses) await call('save_guesses', { secret, round: round.id, data: guesses }).catch(e => console.error('Guesses not saved:', e.message));
}
