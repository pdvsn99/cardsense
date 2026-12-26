// The history of finished rounds, kept in Supabase for improving the advice.
import engine from '../../public/engine.js';

// This key is meant to be public. ROUND_SECRET, set in Netlify, is what lets us save.
const URL = 'https://qkwrtartmuqqubdblxmy.supabase.co/rest/v1/rpc/save_round';
const KEY = 'sb_publishable_xadpyzwT_DONVY0UvBGDVQ_DnEsy1PZ';
const CARDS = new Set(engine.fullDeck());

// Joins the moves everyone saw with the hands one phone has just sent.
// Returns null unless that phone played in the round and the round is over.
export function finishedRound(t, token, msg) {
  const rec = (t.done ?? []).find(r => r.id === msg.id);
  const seat = token && rec ? rec.tokens.indexOf(token) : -1;
  if (seat < 0) return null;
  const sent = new Map((Array.isArray(msg.turns) ? msg.turns : []).slice(0, 1000).map(x => [x?.v, x]));
  const { tokens, moves, advice = {}, ...round } = rec;
  return { ...round, turns: moves.map(({ hit, drew, ...m }) => {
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

export async function saveRound(round, secret = process.env.ROUND_SECRET) {
  if (!secret) throw new Error('ROUND_SECRET is not set');
  const res = await fetch(URL, { method: 'POST', signal: AbortSignal.timeout(8000),
    headers: { apikey: KEY, 'content-type': 'application/json' }, body: JSON.stringify({ secret, data: round }) });
  if (!res.ok) throw new Error(`Supabase answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
}
