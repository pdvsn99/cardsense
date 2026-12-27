// The shared table. It holds everyone's hand so the advice can use them, but view()
// decides what a phone may see, and that never includes someone else's hand.
import { randomUUID } from 'node:crypto';
import engine from '../../public/engine.js';
import { cleanGuesses } from './history.mjs';

export const MAX_PLAYERS = 10;
export const RULES = ['two', 'four', 'mix', 'zero', 'seven', 'until'];   // see engine.js
const WAIT = 3;   // cards to play before drawing on purpose is suggested again
const CARDS = new Set(engine.fullDeck());
const DAY = 24 * 60 * 60 * 1000;

// A mistake the player can put right. The message is shown on their phone.
export class Oops extends Error {}
const must = (ok, message) => { if (!ok) throw new Oops(message); };

const cleanName = n => {
  const name = String(n ?? '').trim().slice(0, 16);
  must(name, 'Type your name first.');
  return name;
};
const checkTop = ({ top, color }) => {
  must(CARDS.has(top), 'Pick the top discard.');
  must(engine.COLORS.includes(color), 'Pick the colour in play.');
  must(engine.isWild(top) || top[0] === color, 'That colour does not match the top discard.');
};

export function newTable(code, name, token, now = Date.now()) {
  return { code, v: 1, round: 0, status: 'lobby', players: [{ name: cleanName(name), token, count: 0 }],
    turn: 0, dir: 1, top: null, color: 'r', drew: false, rules: {}, due: 0, winner: null, last: null, before: null, rec: null, done: [], at: now };
}

export const expired = (t, now = Date.now()) => now - t.at > DAY;

export function join(table, name, token) {
  const t = structuredClone(table);
  name = cleanName(name);
  must(t.status !== 'playing', 'A round is being played. Ask them to finish it, then join.');
  must(t.players.length < MAX_PLAYERS, 'This game is full.');
  must(!t.players.some(p => p.name.toLowerCase() === name.toLowerCase()), 'Someone in this game already has that name.');
  t.players.push({ name, token, count: 0 });
  return stamp(t);
}

const stamp = t => { t.v++; t.at = Date.now(); return t; };

// Applies one tap from the player in seat `me` and returns the new table.
export function act(table, me, msg) {
  const t = structuredClone(table), n = t.players.length, mine = t.players[me];
  const seat = k => (((t.turn + t.dir * k) % n) + n) % n;
  const playing = () => must(t.status === 'playing', 'No round is being played.');
  const myTurn = () => { playing(); must(t.turn === me, `It is ${t.players[t.turn].name}'s turn.`); };
  // Gives someone cards, turning the pile over when the draw pile runs out.
  const give = (p, k) => {
    if (t.deck < k) { t.deck += (t.pile ?? []).length; t.pile = []; }
    t.deck -= k;
    p.count += k;
    engine.lacks.gain(p.lack ??= {}, k);
  };
  // A draw only gives something away if they had to: they may have drawn on purpose.
  const stuck = () => mine.hand?.length !== mine.count || !mine.hand.some(c => engine.canPlay(c, mine.hand, t.top, t.color));
  const setTop = (top, color) => { t.pile = [...(t.pile ?? []), t.top]; t.top = top; t.color = color; };
  // Undo steps back once, so remember the table as it was.
  const remember = (type, extra = {}) => {
    const { before, ...was } = table;
    t.before = { ...was, players: table.players.map(({ count, lack, hand, handAt, wait = 0 }) => ({ count, lack, hand, handAt, wait })) };
    t.last = { id: t.v + 1, type, by: mine.name, seat: me, ...extra };
    t.rec?.moves.push({ v: t.v, seat: me, type, ...extra, top: t.top, top_color: t.color, dir: t.dir, counts: t.players.map(p => p.count),
      ...(['play', 'draw', 'pass', 'take'].includes(type) && mine.hand?.length === mine.count && { hand: [...mine.hand] }) });
  };

  // Keep the last few finished rounds until every phone has sent its hands.
  const finish = winner => {
    if (!t.rec) return;
    Object.assign(t.rec, { winner_seat: winner, finished_at: new Date().toISOString() });
    t.done = [...(t.done ?? []).filter(r => r.id !== t.rec.id), t.rec].slice(-3);
  };

  // What this phone's camera made of the game since its last tap, saved with the round.
  const saw = Array.isArray(msg.saw) ? cleanGuesses(msg.saw.map(g => ({ ...g, seat: me }))) : [];
  if (saw.length && t.rec && msg.do !== 'start') t.rec.guesses = [...(t.rec.guesses ?? []), ...saw].slice(-500);

  if (msg.do === 'start') {
    must(n > 1, 'You need at least two players.');
    must(t.status !== 'playing', 'A round is already being played.');
    checkTop(msg);
    must(Number.isInteger(msg.turn) && t.players[msg.turn], 'Pick who goes first.');
    Object.assign(t, { status: 'playing', round: t.round + 1, top: msg.top, color: msg.color, turn: msg.turn, dir: 1, drew: false, winner: null, before: null, last: null });
    for (const p of t.players) Object.assign(p, { count: 7, lack: {}, hand: null, handAt: 0, wait: 0 });
    // An older page doesn't send rules, so keep the last ones.
    const r = msg.rules ?? t.rules ?? {};
    Object.assign(t, { due: 0, swaps: 0, rules: Object.fromEntries(RULES.map(k => [k, r[k] === true])) });
    Object.assign(t, { pile: [], deck: 108 - 7 * n - 1 });
    t.rec = { id: randomUUID(), code: t.code, started_at: new Date().toISOString(), players: t.players.map(p => p.name), tokens: t.players.map(p => p.token),
      first_seat: t.turn, start_top: t.top, start_color: t.color, moves: [], advice: {} };
  } else if (msg.do === 'play') {
    myTurn();
    const { card, color } = msg;
    must(CARDS.has(card) && engine.COLORS.includes(color), 'That is not a card.');
    must(engine.isWild(card) || color === card[0], 'That colour does not match the card.');
    // The table can't see hands, so the phone checks the wild draw four rule.
    must(engine.legal(card, { hand: [], top: t.top, color: t.color, due: t.due, rules: t.rules }), t.due ? `Stack on it or take ${t.due} cards.` : 'That card does not go on the top discard.');
    // The hands move on a 0 or 7, unless it was the last card.
    const zero = t.rules?.zero && card[1] === '0' && mine.count > 1, seven = t.rules?.seven && card[1] === '7' && mine.count > 1;
    const other = n === 2 ? 1 - me : msg.with;
    if (seven) must(Number.isInteger(other) && other !== me && t.players[other], 'Pick who to swap hands with.');
    remember('play', { card, color });
    mine.count--;
    mine.wait = Math.max(0, (mine.wait ?? 0) - 1);
    engine.lacks.play(mine.lack ??= {}, t.drew);
    const at = mine.hand?.indexOf(card) ?? -1;
    if (at >= 0) mine.hand.splice(at, 1); else mine.hand = null;
    setTop(card, color);
    t.drew = false;
    if (mine.count <= 0) { mine.count = 0; t.status = 'over'; t.winner = mine.name; finish(me); return stamp(t); }
    const v = card[1];
    let step = 1;
    if (v === 'R') { if (n === 2) step = 2; else t.dir = -t.dir; }
    const next = t.players[seat(1)];
    if (v === 'S') { step = 2; t.last.hit = next.name; }
    if (v === 'D' || v === 'F') {
      t.due = (t.due ?? 0) + (v === 'D' ? 2 : 4);
      // With stacking, they choose. Asked every time, so it never shows what they hold.
      if (engine.stackable(v, t.rules)) t.last.due = t.due;
      else { step = 2; t.last.hit = next.name; give(next, t.last.drew = t.due); t.due = 0; }
    }
    if (zero || seven) {
      const parts = t.players.map(({ count, hand, lack }) => ({ count, hand, lack }));
      if (zero) engine.turnHands(n, t.dir, parts); else engine.swapHands(me, other, parts);
      t.players.forEach((p, i) => Object.assign(p, parts[i], { handAt: (p.handAt ?? 0) + 1 }));
      t.swaps = (t.swaps ?? 0) + 1;
      t.last.swap = zero ? 'all' : t.players[other].name;
    }
    t.turn = seat(step);
  } else if (msg.do === 'draw') {
    myTurn();
    must(!t.due, `Stack on it or take ${t.due} cards.`);
    if (!t.rules?.until) must(!t.drew, 'You already drew. Play the card or pass.');
    const got = drawnCard(t, mine.hand?.length === mine.count ? mine.hand : null);
    must(!got || !engine.canPlay(got, mine.hand, t.top, t.color), 'The card you drew fits, so play it.');
    remember('draw');
    // What they held before, to tell which card is the new one.
    t.held = mine.hand?.length === mine.count ? [...mine.hand] : null;
    // Having drawn by choice, they aren't told to again until they have played a few.
    if (stuck()) engine.lacks.pass(mine.lack ??= {}, t.color); else mine.wait = WAIT;
    give(mine, 1);
    t.drew = true;
  } else if (msg.do === 'take') {
    myTurn();
    must(t.due, 'There are no cards to take.');
    remember('take');
    give(mine, t.last.drew = t.due);
    t.due = 0;
    t.turn = seat(1);
  } else if (msg.do === 'pass') {
    myTurn();
    must(t.drew, 'Draw a card before you pass.');
    must(!t.rules?.until || !deckLeft(t) && !t.pile?.length, 'Keep drawing until a card fits, then play it.');
    remember('pass');
    if (stuck()) engine.lacks.pass(mine.lack ??= {}, t.color);
    t.drew = false;
    t.turn = seat(1);
  } else if (msg.do === 'undo') {
    must(t.before, 'There is nothing to undo.');
    const { players, v, ...was } = t.before;
    // Undone moves leave the record, but what the camera thought is worth keeping.
    const guesses = t.rec?.guesses ?? [], kept = t.before.rec?.guesses?.length ?? 0;
    const undone = t.last, swaps = t.swaps ?? 0, moved = swaps !== (was.swaps ?? 0);
    Object.assign(t, was, { before: null, last: { id: t.v + 1, type: 'undo', by: mine.name, seat: me, undone } });
    t.players.forEach((p, i) => { typeof players[i] === 'number' ? p.count = players[i] : Object.assign(p, players[i], { handAt: Math.max(p.handAt ?? 0, players[i].handAt ?? 0) + (moved ? 1 : 0) }); });
    if (t.rec && guesses.length) t.rec.guesses = guesses.map((g, i) => (i < kept || g.answer !== 'yes' ? g : { ...g, answer: 'undone', actual: null }));
    // Taking back a swap moves the hands again.
    t.swaps = moved ? swaps + 1 : swaps;
  } else if (msg.do === 'fix') {
    playing();
    checkTop(msg);
    must(Number.isInteger(msg.turn) && t.players[msg.turn], 'Pick whose turn it is.');
    remember('fix');
    if (msg.top !== t.top) setTop(msg.top, msg.color);
    // Someone's turn may have been missed, so what we worked out may be wrong.
    for (const p of t.players) p.lack = {};
    Object.assign(t, { color: msg.color, turn: msg.turn, dir: msg.dir === -1 ? -1 : 1, drew: false, due: 0 });
  } else if (msg.do === 'count') {
    playing();
    must(Number.isInteger(msg.count) && msg.count > 0 && msg.count < 100, 'That is not a number of cards.');
    remember('count');
    Object.assign(mine, { count: msg.count, lack: {}, hand: null });
  } else if (msg.do === 'end') {
    playing();
    finish(null);
    Object.assign(t, { status: 'over', winner: null, before: null, last: null });
  } else if (msg.do === 'leave') {
    t.players.splice(me, 1);
    // The seats no longer match, so an unfinished round is not saved.
    if (t.status === 'playing') t.rec = null;
    const left = t.players.length;
    if (left) {
      if (me < t.turn || (me === t.turn && t.dir === -1)) t.turn--;
      t.turn = (t.turn + left) % left;
    }
    Object.assign(t, { before: null, last: null, drew: false, due: 0 });
    if (left < 2) t.status = 'lobby';
  } else must(false, 'The app sent something the table did not understand. Reload the page.');
  return stamp(t);
}

// Takes in a phone's own hand, once it matches the number of cards it should hold.
// If it is that player's turn, also works out their advice from everyone's cards.
// Returns { table, advice }. The version stays the same: nothing visible changed.
// at: when the phone changed it, so an older copy of the page can't overwrite a newer hand.
export function takeHand(table, me, hand, at = 0) {
  const t = structuredClone(table), mine = t.players[me], n = t.players.length;
  must(t.status === 'playing', 'No round is being played.');
  must(Array.isArray(hand) && hand.length === mine.count && hand.every(c => CARDS.has(c)), 'Your hand does not match the table yet.');
  if (at >= (mine.handAt ?? 0)) Object.assign(mine, { hand: hand.slice(), handAt: at });
  if (t.turn !== me) return { table: t, advice: null };
  const rivals = Array.from({ length: n - 1 }, (_, k) => t.players[(((me + t.dir * (k + 1)) % n) + n) % n]);
  const held = mine.hand?.length === mine.count ? mine.hand : hand;
  const best = engine.advise({ hand: held, only: drawnCard(t, held), due: t.due, rules: t.rules, mayDraw: !t.drew && !mine.wait, top: t.top, color: t.color, others: rivals.map(p => p.count), seen: t.pile ?? [], lack: rivals.map(p => p.lack ?? {}),
    known: rivals.map(p => (p.hand && p.hand.length <= p.count ? p.hand : null)) }, 3000)[0] ?? null;
  if (best && t.rec?.advice) t.rec.advice[t.v] = { card: best.card, color: best.color, chance: best.chance };
  // The chance would hint at what others hold, so it goes in the record, not to the phone.
  return { table: t, advice: best && { ...(best.move && { move: best.move }), ...(best.swap && { with: t.players.indexOf(rivals[best.swap - 1]) }), card: best.card, color: best.color, why: best.why } };
}

// Counted from everything else, so it stays right when someone corrects their hand.
const deckLeft = t => Math.max(0, 108 - 1 - (t.pile ?? []).length - t.players.reduce((n, p) => n + p.count, 0));

// The card the current player just drew, or undefined if that isn't clear.
function drawnCard(t, hand) {
  if (!t.drew || !t.held || !hand || hand.length !== t.held.length + 1) return undefined;
  const rest = hand.slice();
  for (const c of t.held) { const i = rest.indexOf(c); if (i < 0) return undefined; rest.splice(i, 1); }
  return rest[0];
}

// What a phone is allowed to see: no secret tokens, and only your own hand.
export function view(t, token) {
  const me = token ? t.players.findIndex(p => p.token === token) : -1;
  return {
    app: engine.VERSION, code: t.code, v: t.v, round: t.round, id: t.rec?.id ?? null, status: t.status, turn: t.turn, dir: t.dir, top: t.top, color: t.color,
    drew: t.drew, due: t.due ?? 0, rules: t.rules ?? {}, winner: t.winner, last: t.last, seen: t.pile ?? [], deck: deckLeft(t), swaps: t.swaps ?? 0, canUndo: !!t.before,
    // Your own hand, so every copy of the page on your phone shows the same cards.
    me, hand: t.players[me]?.hand ?? null, handAt: t.players[me]?.handAt ?? 0, drawn: t.turn === me ? drawnCard(t, t.players[me]?.hand) ?? null : null,
    // ready: they have entered all their cards, so the advice can use them.
    players: t.players.map(({ name, count, hand }) => ({ name, count, ready: hand?.length === count })),
  };
}
