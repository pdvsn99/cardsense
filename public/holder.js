// The game with a card holder for each player and a camera above the discard pile.
// follow() runs on a player's own phone. It compares that player's holder and the pile
// with the game, and says what the player just did. topCard() runs on the device above.
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const engine = node ? require('./engine.js') : root.CardSense, { minus, settle } = node ? require('./watcher.js') : root.CardWatcher;

  // The cards that at least half of the last few readings agree on.
  const steady = (readings) => settle(readings, { axis: 'x', a: 9, b: 9 })[0];

  // g: { hand, count, mine, top, color, due, drew, drawn, rules, v, undone }
  //   hand: the cards we know about. count: how many the player should hold.
  //   drawn: the card just drawn, if they drew one. undone: the last tap was Undo.
  // held: the cards seen in the holder, or null if it isn't being read.
  // pile: { card, sure, v } from above, or null if nothing is watching the pile.
  //   v: the game's version when that card appeared. sure: it can't be an older card.
  // Returns null if everything matches, or { type, auto, ... }:
  //   add: `cards` they had to pick up.  draw: they drew `cards`, in order.
  //   take: they took the `cards` due.   play: they played `card`.
  //   drawplay: they drew `cards`, and put the last one straight on the pile.
  //   hint: `why` says what doesn't fit, for showing only.
  // auto: certain enough to do without asking. slow: give it a while before asking.
  function follow(g, held, pile) {
    const { hand, count, mine, top, color, due, drew, rules } = g, need = count - hand.length, until = !!rules?.until;
    const extra = held ? minus(held, hand) : [], gone = held ? minus(hand, held) : [];
    if (need > 0) {
      if (!held) return null;
      if (extra.length === need && !gone.length) return { type: 'add', cards: extra, auto: true };
      return { type: 'hint', why: extra.length > need ? 'many' : 'owed', need, got: extra.length };
    }
    if (need < 0 || !mine) return null;

    const fits = (c) => (!g.drawn || c === g.drawn) && engine.legal(c, { hand, top, color, due, rules });
    const goes = (c) => engine.canPlay(c, [...hand, c], top, color);
    const down = pile?.card && pile.card !== top ? pile.card : null, auto = !g.undone;
    if (down) {
      // Gone from the holder and now on the pile: both cameras agree.
      if (gone.includes(down)) return fits(down) ? { type: 'play', card: down, auto } : { type: 'hint', why: 'illegal', card: down };
      if (!gone.length && hand.includes(down) && fits(down) && (!held || pile.v === g.v)) return { type: 'play', card: down, auto: false, slow: !!held };
      // Never in the holder, so it came straight from the draw pile.
      const misses = extra.filter((c) => !goes(c));
      if (!gone.length && !hand.includes(down) && !due && (!drew || until) && goes(down) && pile.sure && (!extra.length || (until && misses.length === extra.length)))
        return { type: 'drawplay', card: down, cards: [...extra, down], auto: auto && !!held && pile.v === g.v };
    }
    if (!held) return null;
    // Out of the holder, but the pile hasn't shown it. It may still be in their hand.
    if (gone.length === 1 && !extra.length) return fits(gone[0]) ? { type: 'play', card: gone[0], auto: false, slow: !!pile && !down && gone[0] !== top } : null;
    // Something is in the way, or a card was misread.
    if (gone.length || !extra.length || down) return null;
    const many = { type: 'hint', why: 'many', need: due || 1, got: extra.length };
    if (due) return extra.length === due ? { type: 'take', cards: extra, auto } : extra.length > due ? many : { type: 'hint', why: 'owed', need: due, got: extra.length };
    if (drew && !until) return { ...many, need: 0 };
    if (until) {
      // They stop at the first card that goes, so that one came last.
      const yes = extra.filter(goes);
      return yes.length > 1 ? many : { type: 'draw', cards: [...extra.filter((c) => !goes(c)), ...yes], auto };
    }
    return extra.length === 1 ? { type: 'draw', cards: extra, auto } : many;
  }

  // Which card is on top of the pile. Older cards often stick out from under it.
  // now, was: the cards in view now and before. last: the card that was on top.
  // known: every card the game says is in the pile.
  // Returns { card, sure }, or null to leave it as it was.
  function topCard(now, was, last, known) {
    const isNew = (c) => minus(now, known).includes(c), fresh = minus(now, was);
    if (fresh.length === 1 && (isNew(fresh[0]) || !now.includes(last))) return { card: fresh[0], sure: isNew(fresh[0]) };
    if (now.length === 1 && now[0] !== last) return { card: now[0], sure: isNew(now[0]) };
    return null;
  }

  const api = { steady, follow, topCard };
  if (node) module.exports = api; else root.CardHolder = api;
})(typeof self !== 'undefined' ? self : this);
