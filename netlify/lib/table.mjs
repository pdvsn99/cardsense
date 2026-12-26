// The shared table: everything both phones can see. While a round is being played
// nobody's hand is sent here, only how many cards they hold.
import { randomUUID } from 'node:crypto';
import engine from '../../public/engine.js';

export const MAX_PLAYERS = 10;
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
    turn: 0, dir: 1, top: null, color: 'r', drew: false, winner: null, last: null, before: null, rec: null, done: [], at: now };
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
  // Undo steps back once, so remember the table as it was.
  const remember = (type, extra = {}) => {
    const { before, ...was } = table;
    t.before = { ...was, players: table.players.map(p => p.count) };
    t.last = { id: t.v + 1, type, by: mine.name, seat: me, ...extra };
    t.rec?.moves.push({ v: t.v, seat: me, type, ...extra, top: t.top, top_color: t.color, dir: t.dir, counts: t.players.map(p => p.count) });
  };

  // Keep the last few finished rounds until every phone has sent its hands.
  const finish = winner => {
    if (!t.rec) return;
    Object.assign(t.rec, { winner_seat: winner, finished_at: new Date().toISOString() });
    t.done = [...(t.done ?? []).filter(r => r.id !== t.rec.id), t.rec].slice(-3);
  };

  if (msg.do === 'start') {
    must(n > 1, 'You need at least two players.');
    must(t.status !== 'playing', 'A round is already being played.');
    checkTop(msg);
    must(Number.isInteger(msg.turn) && t.players[msg.turn], 'Pick who goes first.');
    Object.assign(t, { status: 'playing', round: t.round + 1, top: msg.top, color: msg.color, turn: msg.turn, dir: 1, drew: false, winner: null, before: null, last: null });
    for (const p of t.players) p.count = 7;
    t.rec = { id: randomUUID(), code: t.code, started_at: new Date().toISOString(), players: t.players.map(p => p.name), tokens: t.players.map(p => p.token),
      first_seat: t.turn, start_top: t.top, start_color: t.color, moves: [] };
  } else if (msg.do === 'play') {
    myTurn();
    const { card, color } = msg;
    must(CARDS.has(card) && engine.COLORS.includes(color), 'That is not a card.');
    must(engine.isWild(card) || color === card[0], 'That colour does not match the card.');
    // The table can't see hands, so the phone checks the wild draw four rule.
    must(engine.canPlay(card, [], t.top, t.color), 'That card does not go on the top discard.');
    remember('play', { card, color });
    mine.count--;
    Object.assign(t, { top: card, color, drew: false });
    if (mine.count <= 0) { mine.count = 0; t.status = 'over'; t.winner = mine.name; finish(me); return stamp(t); }
    const v = card[1];
    let step = 1;
    if (v === 'R') { if (n === 2) step = 2; else t.dir = -t.dir; }
    if ('SDF'.includes(v)) { step = 2; t.last.hit = t.players[seat(1)].name; }
    if (v === 'D') t.players[seat(1)].count += t.last.drew = 2;
    if (v === 'F') t.players[seat(1)].count += t.last.drew = 4;
    t.turn = seat(step);
  } else if (msg.do === 'draw') {
    myTurn();
    must(!t.drew, 'You already drew. Play the card or pass.');
    remember('draw');
    mine.count++;
    t.drew = true;
  } else if (msg.do === 'pass') {
    myTurn();
    must(t.drew, 'Draw a card before you pass.');
    remember('pass');
    t.drew = false;
    t.turn = seat(1);
  } else if (msg.do === 'undo') {
    must(t.before, 'There is nothing to undo.');
    const { players, v, ...was } = t.before;
    const undone = t.last;
    Object.assign(t, was, { before: null, last: { id: t.v + 1, type: 'undo', by: mine.name, seat: me, undone } });
    t.players.forEach((p, i) => { p.count = players[i]; });
  } else if (msg.do === 'fix') {
    playing();
    checkTop(msg);
    must(Number.isInteger(msg.turn) && t.players[msg.turn], 'Pick whose turn it is.');
    remember('fix');
    Object.assign(t, { top: msg.top, color: msg.color, turn: msg.turn, dir: msg.dir === -1 ? -1 : 1, drew: false });
  } else if (msg.do === 'count') {
    playing();
    must(Number.isInteger(msg.count) && msg.count > 0 && msg.count < 100, 'That is not a number of cards.');
    remember('count');
    mine.count = msg.count;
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
    Object.assign(t, { before: null, last: null, drew: false });
    if (left < 2) t.status = 'lobby';
  } else must(false, 'The app sent something the table did not understand. Reload the page.');
  return stamp(t);
}

// What a phone is allowed to see: no secret tokens.
export function view(t, token) {
  return {
    code: t.code, v: t.v, round: t.round, id: t.rec?.id ?? null, status: t.status, turn: t.turn, dir: t.dir, top: t.top, color: t.color,
    drew: t.drew, winner: t.winner, last: t.last, canUndo: !!t.before,
    me: token ? t.players.findIndex(p => p.token === token) : -1,
    players: t.players.map(({ name, count }) => ({ name, count })),
  };
}
