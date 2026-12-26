// Works out what happened at the table from what the camera sees.
// It only ever suggests; the players confirm with a tap.
(function (root) {
  const engine = typeof module !== 'undefined' && module.exports ? require('./engine.js') : root.CardSense;

  // What is in `a` and not in `b`, counting copies.
  const minus = (a, b) => { const left = b.slice(); return a.filter((c) => { const i = left.indexOf(c); if (i < 0) return true; left.splice(i, 1); return false; }); };
  const sideOf = (c, w, h, { axis, a, b }) => { const f = axis === 'y' ? c.y / h : c.x / w; return f < a ? 0 : f > b ? 1 : 2; };

  // Steadies a few readings in a row, so a hand passing over or one bad picture
  // doesn't count. A card is there if at least half of the readings show it.
  // Returns [cards on the low side, cards on the high side, cards in the middle].
  function settle(readings, layout) {
    const zones = [{}, {}, {}], half = Math.floor(readings.length / 2);
    readings.forEach((r, i) => {
      for (const c of r.cards) {
        if (!c.card) continue;
        const all = zones[sideOf(c, r.w, r.h, layout)];
        (all[c.card] ??= readings.map(() => 0))[i]++;
      }
    });
    return zones.map((z) => Object.keys(z).sort().flatMap((card) => Array(z[card].sort((p, q) => q - p)[half]).fill(card)));
  }

  // game: { turn, hands: [[...], [...]], counts: [n, n], top, color, due, drew, rules }
  // hands: the cards we know about. counts: how many each player should hold.
  // seen: [cards in front of player 0, cards in front of player 1, cards in the middle]
  // Returns { type, seat, ... } or null when the table matches the game.
  //   play: they played `card`.          take: they took the cards they owed.
  //   draw: they drew `cards`, in order. pick: `cards` they had to pick up.
  //   hint: `why` says what doesn't fit, for showing only.
  function notice(game, seen) {
    const { turn, hands, counts, top, color, due, rules } = game, other = 1 - turn;
    let hint = null;
    for (const seat of [other, turn]) {
      const need = counts[seat] - hands[seat].length;
      if (need <= 0) continue;
      const extra = minus(seen[seat], hands[seat]);
      if (extra.length >= need) return { type: 'pick', seat, cards: extra.slice(0, need), tooMany: extra.length > need };
      hint ??= { type: 'hint', why: 'owed', seat, need, got: extra.length };
    }
    const played = (seat) => minus(hands[seat], seen[seat]).filter((c) => seen[2].includes(c))
      // The old top card is still there, so another card is better evidence.
      .sort((p, q) => (p === top) - (q === top));

    const mine = hands[turn], down = played(turn);
    // An arm across the table hides cards. Wait for it to move before asking anything.
    const gone = minus(mine, seen[turn]);
    if (gone.length > 3) return { type: 'hint', why: 'hidden', seat: turn, cards: gone };
    const fits = down.find((c) => engine.legal(c, { hand: mine, top, color, due, rules }));
    if (fits) return { type: 'play', seat: turn, card: fits };
    if (down.length && down[0] !== top) return { type: 'hint', why: 'illegal', seat: turn, card: down[0] };

    const extra = counts[turn] === mine.length ? minus(seen[turn], mine) : [];
    if (due) {
      if (extra.length >= due) return { type: 'take', seat: turn, cards: extra.slice(0, due) };
      if (extra.length) return { type: 'hint', why: 'owed', seat: turn, need: due, got: extra.length };
    } else if (extra.length && (!game.drew || rules?.until)) {
      const goes = (c) => engine.canPlay(c, mine, top, color);
      if (rules?.until) {
        // They stop at the first card that fits, so that one came last.
        const no = extra.filter((c) => !goes(c)), yes = extra.filter(goes);
        if (yes.length <= 1) return { type: 'draw', seat: turn, cards: [...no, ...yes] };
        return { type: 'hint', why: 'many', seat: turn, got: extra.length };
      }
      if (extra.length === 1) return { type: 'draw', seat: turn, cards: extra };
      return { type: 'hint', why: 'many', seat: turn, got: extra.length };
    }

    const early = played(other).find((c) => c !== top);
    if (early) return { type: 'hint', why: 'turn', seat: other, card: early };
    if (hint) return hint;
    for (const seat of [turn, other]) {
      const lost = minus(hands[seat], seen[seat]);
      if (lost.length) return { type: 'hint', why: 'hidden', seat, cards: lost };
      const more = minus(seen[seat], hands[seat]);
      if (more.length) return { type: 'hint', why: 'extra', seat, cards: more };
    }
    return null;
  }

  // Has anything moved between two small pictures (RGBA pixels)? A change in the light
  // over the whole table doesn't count.
  function moved(p, q) {
    if (!p || !q || p.length !== q.length) return true;
    const n = p.length / 4, d = new Float32Array(n);
    let mean = 0;
    for (const k of [0, 1, 2]) {
      mean = 0;
      for (let i = 0; i < n; i++) mean += q[i * 4 + k] - p[i * 4 + k];
      mean /= n;
      for (let i = 0; i < n; i++) d[i] = Math.max(d[i], Math.abs(q[i * 4 + k] - p[i * 4 + k] - mean));
    }
    let spots = 0;
    for (const x of d) if (x > 24) spots++;
    return spots >= 4;
  }

  const api = { moved, settle, notice, minus, sideOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CardWatcher = api;
})(typeof self !== 'undefined' ? self : this);
