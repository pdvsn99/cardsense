// The shared table screen. It follows the camera, suggests what just happened, and
// asks before changing anything. It holds both players' places in one ordinary game,
// so the rules, the advice, undo and saving all come from the same server code.
(() => {
  const E = CardSense, W = CardWatcher, L = CameraLink, Lines = CardLines, $ = (id) => document.getElementById(id), KEY = 'cardsense-table';
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), cap = (s) => s[0].toUpperCase() + s.slice(1);
  const many = (n) => n + (n === 1 ? ' card' : ' cards'), list = (cs) => cs.map((c) => E.name(c)).join(', ');
  const RULES = { two: 'Stack +2 on +2', four: 'Stack +4 on +4', mix: 'Stack +4 on +2', zero: 'Swap hands on a 0', seven: 'Swap hands on a 7', until: 'Draw until you can play' };
  const order = (c) => 'rygbw'.indexOf(c[0]) * 20 + '0123456789SRDWF'.indexOf(c[1]), sorted = (h) => h.slice().sort((p, q) => order(p) - order(q));

  // Kept on this device, so a reload carries on where it left off.
  let S = { names: ['', ''], cam: '', code: '', tokens: [], layout: { axis: 'x', a: 0.4, b: 0.62 }, flip: false, rules: {}, first: 0, hands: [[], []], guesses: [], rounds: [], voice: 'jokes' };
  try { const old = JSON.parse(localStorage.getItem(KEY)); if (old?.layout) S = { ...S, ...old }; } catch { /* start fresh */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* private browsing */ } };

  let game = null, advice = null, thinking = false, busy = false, watching = null, last = null, readings = [], linkSays = '';
  let ask = null, askSure = {}, askedAt = 0, goneAt = 0, refused = '', hint = null, hintAt = 0, setup = { top: null, color: null }, saved = '';
  const playing = () => game?.status === 'playing', name = (seat) => esc(S.names[seat]);
  const fail = (e) => { $('error').textContent = e ? e.message || String(e) : ''; $('error').hidden = !e; };

  // ---- The game on the server ----
  async function send(msg) {
    let res, body;
    try { res = await fetch('/api/game', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: S.code, ...msg }) }); body = await res.json(); } catch { throw new Error('Could not reach the game. Check the Wi-Fi and tap again.'); }
    if (!res.ok) throw Object.assign(new Error(body.error || 'That did not work. Tap again.'), { status: res.status });
    return body;
  }
  // Fetches the table for both players. The server's copy of a hand wins when it is complete.
  async function refresh() {
    const both = await Promise.all(S.tokens.map((token) => send({ do: 'see', token }).then((r) => r.game)));
    if (both.some((g) => g.me < 0)) throw Object.assign(new Error('This game has ended.'), { status: 404 });
    game = both[0];
    both.forEach((g, i) => { if (g.hand && g.hand.length === game.players[i].count) S.hands[i] = g.hand; });
    save();
  }
  // Gives the server both hands, the waiting player's first, so the advice can use them.
  async function tellHands() {
    advice = null;
    if (!playing()) return;
    for (const seat of [1 - game.turn, game.turn]) {
      if (S.hands[seat].length !== game.players[seat].count) continue;
      const r = await send({ do: 'hand', token: S.tokens[seat], v: game.v, hand: S.hands[seat], at: Date.now() });
      if (seat === game.turn) advice = { v: game.v, best: r.advice };
    }
  }
  const act = async (seat, msg) => { const r = await send({ ...msg, token: S.tokens[seat], v: game.v }); game = r.game; };

  // Runs one change at a time, then brings everything back in step.
  async function change(steps) {
    if (busy) return;
    busy = true; fail(); ask = hint = null; refused = ''; readings = []; draw();
    let problem = null;
    try { await steps(); } catch (e) { problem = e; }
    try {
      if (S.code) { await refresh(); thinking = true; draw(); await tellHands(); }
    } catch (e) { problem ??= e; }
    thinking = busy = false;
    if (problem) { fail(problem); if ([403, 404].includes(problem.status)) { S.code = ''; S.tokens = []; game = null; save(); fail(new Error('That game has ended. Start a new round.')); } }
    keepScore();
    draw();
    if (game?.status === 'over' && saved !== game.id + game.v) { saved = game.id + game.v; keepRound(game.id); }
  }
  // Previews of the site can't save rounds, so stay quiet about it.
  async function keepRound(id, tries = 3, guesses = S.guesses) {
    try { await send({ do: 'log', token: S.tokens[0], id, turns: [], guesses }); } catch (e) { if (tries > 1 && !(e.status < 500)) setTimeout(() => keepRound(id, tries - 1, guesses), 15000); }
  }

  // ---- Keeping score of the camera ----
  // Every guess is noted with what the players said, and saved with the round.
  // open: a guess that was wrong, waiting to hear what the card really was.
  const same = (p, q) => sorted(p).join() === sorted(q).join();
  function note(type, seat, guessed, answer, actual, how = {}) {
    S.guesses.push({ v: game?.v ?? 0, seat, type, guessed, answer, actual, ...how }); save();
  }
  // How sure the camera was, for the least sure of these cards.
  function sureness(cards) {
    const all = cards.map((card) => { const hits = fresh().flatMap((r) => r.cards.filter((c) => c.card === card && c.like)); const mean = (k) => hits.reduce((t, c) => t + c[k], 0) / hits.length; return hits.length ? [mean('like'), mean('lead')] : null; }).filter(Boolean);
    if (!all.length) return {};
    const [likeness, margin] = all.sort((p, q) => p[1] - q[1])[0].map((n) => Math.round(n * 100) / 100);
    return { likeness, margin };
  }
  const waiting = (type, seat) => S.guesses.findLast((g) => g.open && g.type === type && g.seat === seat && (g.v === game.v || g.answer === 'undone'));
  // A move entered by hand: either it puts a wrong guess right, or the camera missed it.
  function byHand(type, seat, cards) {
    const open = waiting(type, seat);
    if (!open) return note(type, seat, [], 'missed', cards);
    if (same(open.guessed, cards)) open.answer = 'yes';
    open.actual = cards; delete open.open; save();
  }
  // Changing the top card is only the camera's mistake if it still sees the old one.
  // If it sees the new one, the players swapped the card.
  const misread = (card) => { const pile = steady()?.[2] || []; return card !== game.top && pile.includes(game.top) && !pile.includes(card); };
  // Points for the cards left in the loser's hand, by the official rules.
  const points = (c) => (E.isWild(c) ? 50 : /\d/.test(c[1]) ? +c[1] : 20);
  // The winner of a round gets the points left in the other hand. Kept by round, so undoing
  // the last card and playing it again doesn't count it twice.
  const FULL = 500;
  function keepScore() {
    if (!game || S.rounds.some((x) => x.id === game.id && x.v === game.v)) return;
    const kept = S.rounds.filter((x) => x.id !== game.id);
    if (game.status === 'over' && game.winner) kept.push({ id: game.id, v: game.v, who: game.winner, points: S.hands[1 - S.names.indexOf(game.winner)].reduce((t, c) => t + points(c), 0) });
    S.rounds = kept; save();
  }
  const scoreOf = (seat) => S.rounds.reduce((t, x) => t + (x.who === S.names[seat] ? x.points : 0), 0);
  function scoreBox() {
    if (!S.rounds.length) return '';
    const best = scoreOf(0) >= scoreOf(1) ? 0 : 1, done = scoreOf(best) >= FULL, n = S.rounds.length;
    return `<div class="note"><h2>${done ? `${name(best)} wins the game!` : 'Score so far'}</h2><p class="score">${[0, 1].map((x) => `<span>${name(x)} <b>${scoreOf(x)}</b></span>`).join('')}</p><p>After ${n} round${n > 1 ? 's' : ''}. The winner of a round gets the points left in the other hand. First to ${FULL} wins.</p><button data-do="zero">Start the score again</button></div>`;
  }
  function lostWith() {
    const seat = 1 - S.names.indexOf(game.winner), left = S.hands[seat], total = left.reduce((t, c) => t + points(c), 0), short = game.players[seat].count - left.length;
    const more = { D: 2, F: 4 }[game.top[1]];
    return `<div class="note"><h2>${name(seat)} is left with ${total} point${total === 1 ? '' : 's'}</h2>${shown(left)}<p>${short > 0 ? `${many(short)} not counted, because I haven't seen ${short > 1 ? 'them' : 'it'}. ` : ''}${more ? `The last card was a +${more}, so by the official rules ${name(seat)} draws ${more} more, and those count too. ` : ''}Numbers count as they are, skip, reverse and +2 are 20, wilds are 50.</p></div>`;
  }
  function camScore() {
    const g = S.guesses.filter((x) => x.type !== 'start'), right = g.filter((x) => x.answer === 'yes').length, wrong = g.filter((x) => x.answer === 'no' || x.answer === 'undone'), missed = g.filter((x) => x.answer === 'missed').length;
    const mix = wrong.filter((x) => x.guessed.length && x.actual?.length).map((x) => `${list(x.guessed)} was really ${list(x.actual)}`);
    return `<div class="note"><h2>How the camera did</h2><p>Right ${right}, wrong ${wrong.length}, missed ${missed}.${mix.length ? ' ' + cap(mix.join('; ')) + '.' : ''}</p><button data-do="copy">${copied ? 'Copied' : 'Copy the details'}</button></div>`;
  }
  let copied = false;

  // ---- What happened ----
  const play = (seat, card, color) => { if (busy) return; judge(seat, card); return change(async () => {
    const at = S.hands[seat].indexOf(card);
    if (at >= 0) S.hands[seat].splice(at, 1);
    await act(seat, { do: 'play', card, color: color || card[0], with: 1 - seat });
  }); };
  const drew = (seat, cards) => change(async () => {
    for (const card of cards) {
      await act(seat, { do: 'draw' });
      S.hands[seat] = [...S.hands[seat], card];
      const fits = E.canPlay(card, S.hands[seat], game.top, game.color), whole = S.hands[seat].length === game.players[seat].count;
      if (whole) await send({ do: 'hand', token: S.tokens[seat], v: game.v, hand: S.hands[seat], at: Date.now() });
      if (!fits && !game.rules.until) await act(seat, { do: 'pass' });
    }
  });
  const took = (seat, cards) => change(async () => { await act(seat, { do: 'take' }); S.hands[seat] = [...S.hands[seat], ...cards]; });
  const picked = (seat, cards) => change(async () => { S.hands[seat] = [...S.hands[seat], ...cards]; });
  // A hand put right by tapping. The count only changes if the hand no longer fits it.
  const setHand = (seat, hand) => change(async () => {
    const had = S.hands[seat].length, count = game.players[seat].count;
    if (hand.length > count || (hand.length < had && had === count && hand.length)) await act(seat, { do: 'count', count: hand.length });
    S.hands[seat] = hand;
  });
  const right = (type, seat, guessed, actual, then) => { note(type, seat, guessed, guessed.length ? 'no' : 'missed', actual); then(); };
  const fix = (o) => change(() => act(0, { do: 'fix', top: game.top, color: game.color, turn: game.turn, dir: game.dir, ...o }));

  // ---- Watching the table ----
  // Which player sits on the low side of the picture. When hands are swapped by a 0 or 7,
  // the cards stay where they are and the names change over.
  const lowSeat = () => (S.flip ? 1 : 0) ^ (playing() ? (game.swaps || 0) & 1 : 0);
  const fresh = () => { const now = Date.now(); return readings.filter((r) => now - r.got < 5000).slice(-5); };
  const steady = () => { const r = fresh(); if (r.length < (last?.slow ? 2 : 3)) return null; const [lo, hi, mid] = W.settle(r, S.layout); return lowSeat() ? [hi, lo, mid] : [lo, hi, mid]; };

  function seen(r) {
    const now = Date.now();
    last = { ...r, got: now, slow: last && now - last.got > 700 }; readings = [...readings, last].slice(-5);
    const best = playing() && advice?.best?.card, low = lowSeat();
    $('stage').style.setProperty('--r2', r.w / r.h);
    L.draw({ stage: $('stage'), video: $('video'), marks: $('marks') }, r, { layout: S.layout, best: best ? (c) => c.card === best && W.sideOf(c, r.w, r.h, S.layout) === (game.turn === low ? 0 : 1) : null });
    if (!busy) look();
  }
  function look() {
    const now = steady();
    if (!now) return;
    if (!playing()) { draw(); return; }
    const g = { turn: game.turn, hands: S.hands, counts: game.players.map((p) => p.count), top: game.top, color: game.color, due: game.due, drew: game.drew, rules: game.rules };
    const n = W.notice(g, now), key = JSON.stringify(n);
    if (n && n.type !== 'hint') {
      goneAt = 0;
      if (key !== refused && JSON.stringify(ask) !== key) { ask = n; askSure = sureness(n.cards || [n.card]); askedAt = Date.now(); }
      if (key !== refused) refused = '';
    } else if (ask) {
      // Keep the question up for a moment, so it doesn't vanish under a finger.
      goneAt ||= Date.now();
      if (Date.now() - goneAt > 2500) { ask = null; goneAt = 0; }
    } else if (!n) refused = '';
    const h = n?.type === 'hint' ? n : null;
    if (JSON.stringify(h) !== JSON.stringify(hint)) { hint = h; hintAt = Date.now(); }
    draw();
  }

  // ---- Saying whose turn it is ----
  // The server has a nicer voice if it has been set up. Otherwise, or if that is slow,
  // the device's own voice is used. Browsers stay silent until the first tap, hence unlock().
  let told = '', unlocked = false, speech = null, soon = 0, sound = null, source = null, talking = false, latest = 0, plain = false;
  const clips = new Map(), shush = () => { latest++; talking = false; clearTimeout(soon); window.speechSynthesis?.cancel(); try { source?.stop(); } catch { /* not playing */ } };
  const unlock = () => {
    if (!unlocked) { unlocked = true; window.speechSynthesis?.speak(new SpeechSynthesisUtterance(' ')); const A = window.AudioContext || window.webkitAudioContext; if (A) sound = new A(); }
    if (sound && sound.state !== 'running') sound.resume().catch(() => {});
  };
  // One sentence from the server, ready to play, or null.
  function clip(seat, kind, n) {
    const key = [...S.names, seat, kind, n].join('\n');
    if (!sound || plain) return Promise.resolve(null);
    if (!clips.has(key)) clips.set(key, (async () => {
      try {
        const res = await fetch('/api/voice', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: S.code, token: S.tokens[0], seat, kind, n }) });
        if (res.ok) return await sound.decodeAudioData(await res.arrayBuffer());
        plain = true;   // not set up, or refused: don't keep asking until the page is reloaded
      } catch { clips.delete(key); }
      return null;
    })());
    return clips.get(key);
  }
  // Works through each list in turn, so the same joke doesn't come up twice running.
  const used = {};
  const pickLine = (kind) => {
    if (S.voice === 'plain') return 0;
    // An ordinary turn is mostly plain, or the jokes would wear thin.
    if (kind === 'turn' && Math.random() < 0.6) return 0;
    const plainOnes = Lines.COMMENTS.includes(kind) ? 0 : 1, jokes = Lines.LINES[kind].length - plainOnes; used[kind] = ((used[kind] ?? Math.floor(Math.random() * jokes)) + 1) % jokes;
    return used[kind] + plainOnes;
  };
  // Speakers fall asleep between sentences and miss the start of the next one. A hiss too
  // quiet to hear wakes them, and nothing is said until they have had time to.
  const WAKE = 900;
  function hiss() {
    if (sound?.state !== 'running') return;
    const b = sound.createBuffer(1, sound.sampleRate * 1.5, sound.sampleRate), d = b.getChannelData(0), h = sound.createBufferSource();
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() - 0.5) * 0.0008;
    h.buffer = b; h.connect(sound.destination); h.start();
  }
  const playClip = (made) => new Promise((ok) => { source = sound.createBufferSource(); source.buffer = made; source.connect(sound.destination); source.onended = ok; source.start(); });
  const readOut = (text) => new Promise((ok) => {
    const v = window.speechSynthesis;
    if (!v) return ok();
    speech = new SpeechSynthesisUtterance(text); speech.lang = navigator.language || 'en-GB'; speech.onend = speech.onerror = ok; v.speak(speech);
    setTimeout(ok, 9000);   // some browsers never say when they have finished
  });
  // Says one or more lines in a row: [[seat, kind, n], ...]. A newer call takes over.
  async function talk(...parts) {
    shush();
    const mine = latest, from = Date.now(), ready = parts.map((p) => Promise.race([clip(...p), L.wait(4000)]));
    talking = true; hiss();
    for (const [i, [seat, kind, n]] of parts.entries()) {
      const made = await ready[i];
      await L.wait(i ? 250 : Math.max(0, WAKE - (Date.now() - from)));
      if (mine !== latest) return;
      if (made && sound.state === 'running') await playClip(made); else await readOut(Lines.line(kind, n, S.names[seat], S.names[1 - seat]));
      if (mine !== latest) return;
    }
    talking = false;
  }

  // ---- Chipping in ----
  let aside = null, turnAt = 0, nextAt = 0, chips = 0;
  const chance = (p) => Math.random() < p;
  const jokes = () => S.voice === 'jokes';
  const comment = (seat, kind) => { if (jokes()) talk([seat, kind, pickLine(kind)]); };
  // After a move: did they follow the advice? Said just before the next turn is called.
  function judge(seat, card) {
    const best = advice?.v === game.v ? advice.best?.card : null;
    if (!best || S.hands[seat].length < 2) return;
    if (card !== best ? chance(0.5) : chance(0.12)) aside = [seat, card !== best ? 'ignored' : 'agreed'];
  }
  // A turn has begun: a stray remark now and then, and teasing if it drags on.
  function restTimer() { turnAt = Date.now(); chips = 0; nextAt = turnAt + (chance(0.2) ? 8000 : 22000 + Math.random() * 15000); }
  function chipIn() {
    const now = Date.now();
    if (!jokes() || !playing() || busy || ask || talking || document.hidden || $('pop').open || !turnAt || now < nextAt || chips >= 3 || !last || now - last.got > 8000) return;
    chips++; nextAt = now + 35000 + Math.random() * 30000;
    comment(game.turn, now - turnAt > 20000 ? 'slow' : 'chat');
  }
  function sayTurn() {
    if (busy || !game || !(playing() || game.winner)) return;
    const over = !playing(), l = game.last, again = l?.type === 'play' && l.seat === game.turn, key = over ? 'over' + game.id : [game.id, game.turn, again && l.id].join();
    if (key === told) return;
    const first = !told, extra = over ? null : aside; told = key; aside = null; restTimer();
    // Don't announce an old win again after a reload.
    if (S.voice === 'off' || (over && first)) return;
    const kind = S.voice === 'plain' && !over ? (again ? 'again' : 'turn') : Lines.mood(game);
    const say = [over ? S.names.indexOf(game.winner) : game.turn, kind, pickLine(kind)];
    if (extra && jokes()) talk([...extra, pickLine(extra[1])], say); else talk(say);
  }

  // ---- Drawing the screen ----
  const face = (c) => (c === 'wW' ? 'Wild' : L.icon(c));
  const label = (c) => cap(E.name(c)), cls = (c) => c[0] + (c === 'wW' ? ' wild' : '');
  const cardB = (c, data, extra = '') => `<button class="card ${cls(c)} ${extra}" aria-label="${label(c)}" ${data}>${face(c)}</button>`;
  const cardP = (c) => `<span class="card large ${cls(c)}" role="img" aria-label="${label(c)}">${face(c)}</span>`;
  const shown = (cs) => `<div class="cards">${sorted(cs).map((c) => `<span class="card ${cls(c)}" role="img" aria-label="${label(c)}">${face(c)}</span>`).join('')}</div>`;
  const colours = (data, on) => E.COLORS.map((c) => `<button class="${c} ${on === c ? 'pick' : ''}" ${data}="${c}">${cap(E.COLOR_NAMES[c])}${on === c ? ' (best)' : ''}</button>`).join('');
  // Only touches the page when something changed, so taps are never lost.
  const put = (id, html) => { const el = $(id); if (el.was !== html) { const f = document.activeElement?.dataset, k = el.contains(document.activeElement) && Object.keys(f || {})[0]; el.innerHTML = el.was = html; if (k) el.querySelector(`[data-${k}="${CSS.escape(f[k])}"]`)?.focus(); } };

  function question() {
    const a = ask, who = name(a.seat);
    if (a.type === 'play') {
      const wild = E.isWild(a.card), best = advice?.best?.card === a.card ? advice.best.color : null;
      return `<div class="ask"><h2>${who} played this?</h2>${shown([a.card])}<div class="row">${wild ? `<p style="width:100%">Tap the colour they called:</p>${colours('data-call', best)}` : '<button data-do="yes">Yes</button>'}<button class="no" data-do="no">No</button></div></div>`;
    }
    const does = { draw: 'drew', take: 'took', pick: game.last?.type === 'play' && game.last.drew ? 'picked up' : 'also has' }[a.type];
    return `<div class="ask"><h2>${who} ${does} ${a.cards.length > 1 ? 'these' : 'this'}?</h2>${shown(a.cards)}${a.tooMany ? '<p>There are more new cards than expected. Check these are the right ones.</p>' : ''}<div class="row"><button data-do="yes">Yes</button><button class="no" data-do="no">No</button></div></div>`;
  }
  function remark() {
    const h = hint, who = h && name(h.seat);
    if (!h || Date.now() - hintAt < 1500) return '';
    const text = h.why === 'owed' ? `${who} should have ${many(h.need)} more. I can see ${h.got} so far. Lay them next to the others, or tap + to add them.`
      : h.why === 'illegal' ? `${cap(E.name(h.card))} does not go on ${E.name(game.top)}${E.isWild(game.top) ? `, with ${E.COLOR_NAMES[game.color]} called` : ''}.`
      : h.why === 'many' ? `${who} has ${many(h.got)} too many. ${game.rules.until ? 'More than one of them could be played.' : 'You only draw one card a turn.'}`
      : h.why === 'turn' ? `It looks like ${who} played ${E.name(h.card)}, but it is ${name(1 - h.seat)}'s turn.`
      : h.why === 'hidden' ? `I can't see ${who}'s ${list(h.cards)}. That is fine if it is only covered.`
      : `I can also see ${list(h.cards)} on ${who}'s side. Tap + to add it if it belongs there.`;
    return `<div class="note"><p>${text}</p>${h.why === 'turn' ? `<button data-do="turn">It was ${who}'s turn</button>` : ''}</div>`;
  }
  function move() {
    const seat = game.turn, who = name(seat), short = game.players[seat].count - S.hands[seat].length, b = advice?.v === game.v ? advice.best : undefined;
    const take = `<button data-do="take">${who} took ${many(game.due)}</button>`;
    if (short > 0) return `<h2>${who} needs ${many(short)}</h2><p>I need to see all of ${who}'s cards before I can suggest a move.</p>`;
    if (short < 0) return `<h2>Check ${who}'s cards</h2><p>${who} should have ${many(game.players[seat].count)}. Tap a card below to change or remove it.</p>`;
    if (b === undefined) return thinking || busy ? '<h2>Working out the best move</h2>' : '<h2>No advice yet</h2><button data-do="again">Try again</button>';
    const why = b?.why ? `<ul>${b.why.map((w) => `<li>${w}</li>`).join('')}</ul>` : '';
    if (b?.card) return `<div class="best">${cardP(b.card)}<div><h2>${game.due ? 'Stack' : 'Play'} ${E.name(b.card)}${E.isWild(b.card) ? ', call ' + E.COLOR_NAMES[b.color] : ''}</h2>${why}${game.due ? take : game.drew && !game.rules.until ? '<button data-do="keep">Keep it instead</button>' : ''}</div></div>`;
    if (game.due) return `<h2>Take ${many(game.due)}</h2>${why || `<p>${who} has nothing to stack.</p>`}${take}`;
    if (game.drew && !game.rules.until) return `<h2>Keep the card</h2><p>It does not fit, so the turn ends.</p><button data-do="keep">Next player</button>`;
    return `<h2>${b?.move === 'draw' ? 'Draw instead of playing' : game.rules.until ? 'Draw until one fits' : 'Draw a card'}</h2>${why || `<p>Nothing in ${who}'s hand fits.</p>`}<p>Lay it next to the other cards.</p>`;
  }
  const handBox = (seat, cards, live) => `<div class="hand ${live && game.turn === seat ? 'now' : ''}"><h2>${name(seat)}: ${many(live ? game.players[seat].count : cards.length)}</h2><div class="cards">${sorted(cards).map((c) => (live ? cardB(c, `data-card="${seat}${c}"`, game.turn === seat && advice?.best?.card === c ? 'pick' : '') : `<span class="card ${cls(c)}" role="img" aria-label="${label(c)}">${face(c)}</span>`)).join('')}${live ? `<button class="card add" data-add="${seat}" aria-label="Add a card for ${name(seat)}">+</button>` : ''}</div></div>`;
  const inOrder = () => (lowSeat() ? [1, 0] : [0, 1]);

  function draw() {
    if ($('board').hidden) return;
    const on = playing(), lost = !last || Date.now() - last.got > 8000;
    $('lines').hidden = on;
    const text = lost && last ? 'Lost the camera. Check the phone is awake with the camera page open. You can still tap cards to play.' : linkSays;
    if ($('link').textContent !== text) $('link').textContent = text;
    sayTurn();
    if (!on) return drawSetup();
    $('top').className = game.color; $('top').style.setProperty('--play', `var(--${game.color})`);
    put('top', `<span class="big">${name(game.turn)}'s turn</span><span>${cap(E.COLOR_NAMES[game.color])} in play. Top card: <b>${E.name(game.top)}</b></span><span class="row" style="margin:0">${game.canUndo ? '<button data-do="undo">Undo</button>' : ''}<button data-do="voice" >Voice: ${S.voice}</button><button data-do="menu">Fix something</button></span>`);
    const swapped = game.last?.swap ? `<div class="note"><p>The hands swapped. Leave the cards where they are and change places: each player now plays from the other side.</p></div>` : '';
    put('say', (ask && !busy ? question() : busy ? '' : remark()) + swapped + move());
    put('hands', inOrder().map((s) => handBox(s, S.hands[s], true)).join(''));
  }
  function drawSetup() {
    const now = steady(), over = game?.status === 'over', y = S.layout.axis === 'y';
    const mid = [...new Set(now?.[2] || [])], top = setup.top || mid[0], color = top && (E.isWild(top) ? setup.color : top[0]);
    const tooMany = [0, 1].filter((s) => now && now[s].length > 7);
    setup.now = now; setup.saw = mid.slice(0, 1); setup.use = top; setup.useColor = color;
    $('top').className = ''; $('top').style.setProperty('--play', '#171717');
    put('top', `<span class="big">${over ? (game.winner ? esc(game.winner) + ' wins!' : 'Round ended') : 'Set up the table'}</span><span class="row" style="margin:0">${over && game.canUndo ? '<button data-do="undo">Undo last card</button>' : ''}<button data-do="leave">Change players or camera</button></span>`);
    put('say', `${over && game.winner ? lostWith() : ''}${scoreBox()}${over ? camScore() + '<h2>Next round</h2>' : ''}<p>Deal 7 cards each, face up and side by side. Put the first discard in the middle. Move the lines so each hand is on its own side.</p>
      <h2>${top ? 'First discard: ' + E.name(top) : 'I can\'t see the first discard yet'}</h2><div class="row">${mid.length > 1 && !setup.top ? '<span>More than one card is in the middle, so check this.</span>' : ''}<button data-do="top">${top ? 'Change it' : 'Pick it'}</button></div>
      ${top && E.isWild(top) ? `<p>Which colour is in play?</p><div class="row ask">${colours('data-start')}</div>${color ? `<p>${cap(E.COLOR_NAMES[color])} is in play.</p>` : ''}` : ''}
      <h2>Who goes first?</h2><div class="row">${[0, 1].map((s) => `<button data-first="${s}" aria-pressed="${S.first === s}">${name(s)}</button>`).join('')}</div>
      <h2>House rules</h2><div class="row">${Object.keys(RULES).map((k) => `<button data-rule="${k}" aria-pressed="${!!S.rules[k]}">${RULES[k]}: ${S.rules[k] ? 'on' : 'off'}</button>`).join('')}</div>
      ${tooMany.map((s) => `<div class="note">I see ${now[s].length} cards on ${name(s)}'s side, but a hand starts with 7. Move the lines or the cards.</div>`).join('')}
      <button class="main" data-do="start" ${busy || !color || !now || tooMany.length ? 'disabled' : ''}>Start the round</button>`);
    put('hands', inOrder().map((s) => handBox(s, now?.[s] || [], false)).join(''));
    const btn = document.querySelector('[data-do=axis]'), t = y ? 'Players sit left and right' : 'Players sit top and bottom';
    if (btn.textContent !== t) btn.textContent = t;
  }

  // ---- Picking and fixing cards by hand ----
  let pick = null;   // called with the chosen card
  function popup(title, body, onPick) {
    pick = onPick || null;
    $('pop').innerHTML = `<div class="row between"><h2>${title}</h2><button data-do="close">Close</button></div>${body}${onPick ? `<div id="keys">${[...E.COLORS.map((k) => [...'0123456789SRD'].map((v) => k + v)), ['wW', 'wF']].map((r) => `<div>${r.map((c) => cardB(c, `data-pick="${c}"`)).join('')}</div>`).join('')}</div>` : ''}`;
    if (!$('pop').open) $('pop').showModal();
  }
  const askColour = (title, then) => { popup(title, `<div class="row ask">${E.COLORS.map((c) => `<button class="${c}" data-colour="${c}">${cap(E.COLOR_NAMES[c])}</button>`).join('')}</div>`); pick = then; };
  const close = () => { pick = null; $('pop').close(); };
  const withColour = (card, then) => (E.isWild(card) ? askColour('Which colour was called?', (c) => { close(); then(c); }) : (close(), then(card[0])));

  function cardMenu(seat, card) {
    const ok = seat === game.turn && S.hands[seat].length === game.players[seat].count && E.legal(card, { hand: S.hands[seat], top: game.top, color: game.color, due: game.due, rules: game.rules });
    const without = () => { const h = S.hands[seat].slice(); h.splice(h.indexOf(card), 1); return h; };
    popup(`${name(seat)}'s ${E.name(card)}`, `<div class="row">${ok ? '<button class="main" data-do="playcard">They played it</button>' : ''}<button data-do="drop">Take it out of the hand</button></div><p>Or tap what the card really is:</p>`, (c) => { close(); right('hand', seat, [card], [c], () => setHand(seat, [...without(), c])); });
    menu = { playcard: () => withColour(card, (c) => { byHand('play', seat, [card]); play(seat, card, c); }), drop: () => { close(); right('hand', seat, [card], [], () => setHand(seat, without())); } };
  }
  function addCard(seat) {
    const short = game.players[seat].count - S.hands[seat].length, draws = seat === game.turn && !short && !game.due && (!game.drew || game.rules.until);
    popup(draws ? `Which card did ${name(seat)} draw?` : `Which card is missing from ${name(seat)}'s hand?`, draws ? '<div class="row"><button data-do="missed">They already had it, it was missed</button></div>' : '', (c) => { close(); if (draws && !menu.had) { byHand('draw', seat, [c]); drew(seat, [c]); } else if (short > 0) { byHand('pick', seat, [c]); picked(seat, [c]); } else right('hand', seat, [], [c], () => setHand(seat, [...S.hands[seat], c])); });
    menu = { missed: () => { menu.had = true; $('pop').querySelector('h2').textContent = `Which card is missing from ${name(seat)}'s hand?`; $('pop').querySelector('[data-do=missed]').hidden = true; } };
  }
  let menu = {};
  function fixMenu() {
    popup('Fix something', `<p>To change a hand, tap one of its cards, or + to add one.</p><div class="row"><button data-do="fixtop">Change the top card</button><button data-do="fixturn">It is ${name(1 - game.turn)}'s turn</button><button data-do="end">End the round</button></div>`);
    menu = { fixtop: () => popup('What is the top card?', '', (c) => withColour(c, (color) => { const go = () => fix({ top: c, color }); if (misread(c)) right('top', null, [game.top], [c], go); else { close(); go(); } })), fixturn: () => { close(); fix({ turn: 1 - game.turn }); }, end: () => { close(); change(() => act(0, { do: 'end' })); } };
  }

  // ---- Taps ----
  async function start() {
    const { now, saw, use, useColor } = setup, how = [now[0], now[1], saw].map(sureness);
    await change(async () => {
      if (!S.code) {
        const made = await send({ do: 'create', name: S.names[0] }), joined = await send({ do: 'join', code: made.game.code, name: S.names[1] });
        Object.assign(S, { code: made.game.code, tokens: [made.token, joined.token] });
      }
      game = (await send({ do: 'see', token: S.tokens[0] })).game;
      await act(0, { do: 'start', top: use, color: useColor, turn: S.first, rules: S.rules });
      S.hands = [now[0], now[1]]; S.guesses = []; copied = false;
      for (const s of [0, 1]) note('start', s, now[s], 'yes', null, how[s]);
      note('top', null, saw, saw.length && same(saw, [use]) ? 'yes' : saw.length ? 'no' : 'missed', [use], how[2]);
      setup = { top: null, color: null }; save();
    });
  }
  const answer = async (color) => {
    const a = ask;
    if (!a || Date.now() - askedAt < 350) return;
    const cards = a.cards || [a.card], v = game.v, open = waiting(a.type, a.seat);
    let mine = open;
    if (open) { open.actual = cards; delete open.open; }
    if (open && same(open.guessed, cards)) open.answer = 'yes';
    else { note(a.type, a.seat, cards, 'yes', cards, askSure); mine = S.guesses.at(-1); }
    if (a.type === 'play') await play(a.seat, a.card, color); else await { draw: drew, take: took, pick: picked }[a.type](a.seat, a.cards);
    // If it didn't go through, the same question comes up again.
    if (game && a.type !== 'pick' && game.v === v) S.guesses = S.guesses.filter((g) => g !== mine);
    else if (game) mine.after = game.v;
    save();
  };
  const refuse = () => {
    if (!ask) return;
    const cards = ask.cards || [ask.card], open = waiting(ask.type, ask.seat);
    if (open && same(open.guessed, cards)) open.answer = 'no'; else { note(ask.type, ask.seat, cards, 'no', null, askSure); S.guesses.at(-1).open = true; }
    refused = JSON.stringify(ask); ask = null; save(); draw(); if (chance(0.6)) comment(game.turn, 'refused');
  };
  const DO = {
    yes: () => answer(), no: refuse, take: () => took(game.turn, []), keep: () => change(() => act(game.turn, { do: 'pass' })),
    undo: () => { const g = S.guesses.at(-1); if (g?.answer === 'yes' && g.after === game.v && g.type !== 'pick') Object.assign(g, { answer: 'undone', actual: null, open: true }); if (chance(0.6)) aside = [game.turn, 'undone']; change(() => act(0, { do: 'undo' })); },
    copy: async () => { try { await navigator.clipboard.writeText('CardSense camera: ' + JSON.stringify(S.guesses)); copied = true; draw(); } catch { fail('Could not copy. Try again.'); } },
    again: () => change(async () => {}), menu: fixMenu, close, start, turn: () => fix({ turn: hint?.seat ?? 1 - game.turn }),
    top: () => popup('What is the first discard?', '', (c) => { close(); setup.top = c; setup.color = null; draw(); }),
    axis: () => { S.layout.axis = S.layout.axis === 'x' ? 'y' : 'x'; save(); draw(); }, flip: () => { S.flip = !S.flip; save(); draw(); },
    zero: () => { if (confirm('Set both scores back to 0?')) { S.rounds = []; save(); draw(); } },
    voice: () => { S.voice = { jokes: 'plain', plain: 'off', off: 'jokes' }[S.voice] || 'jokes'; save(); if (S.voice === 'off') shush(); else { const kind = S.voice === 'plain' ? 'turn' : Lines.mood(game); talk([game.turn, kind, pickLine(kind)]); } draw(); },
    leave: () => { watching?.stop(); watching = null; $('board').hidden = true; $('connect').hidden = false; },
  };
  document.addEventListener('click', (e) => {
    unlock();
    const b = e.target.closest('button'), d = b?.dataset;
    if (!b || (busy && d.do !== 'close')) return;
    if (d.do) (($('pop').contains(b) && menu[d.do]) || DO[d.do])?.();
    else if (d.call) answer(d.call);
    else if (d.start) { setup.color = d.start; draw(); }
    else if (d.first) { S.first = +d.first; save(); draw(); }
    else if (d.rule) { S.rules[d.rule] = !S.rules[d.rule]; save(); draw(); }
    else if (d.card) cardMenu(+d.card[0], d.card.slice(1));
    else if (d.add) addCard(+d.add);
    else if (d.pick || d.colour) pick?.(d.pick || d.colour);
  });
  for (const id of ['a', 'b']) $(id).addEventListener('input', () => {
    S.layout[id] = $(id).value / 100;
    if (S.layout.a > S.layout.b - 0.05) { if (id === 'a') S.layout.b = Math.min(0.99, S.layout.a + 0.05); else S.layout.a = Math.max(0.01, S.layout.b - 0.05); }
    lines(); save(); draw();
  });
  const lines = () => { $('a').value = S.layout.a * 100; $('b').value = S.layout.b * 100; };

  async function connect() {
    watching = await L.watch(S.cam, $('video'), { seen, say: (t) => { linkSays = t; draw(); }, fail });
    $('connect').hidden = true; $('board').hidden = false; lines();
    try { await navigator.wakeLock?.request('screen'); } catch { /* the screen may dim */ }
    if (S.code) await change(async () => {}); else draw();
  }
  $('connect').onsubmit = async (e) => {
    e.preventDefault(); fail();
    const names = [$('n0').value.trim(), $('n1').value.trim()], cam = $('cam').value.trim().toUpperCase();
    if (!names[0] || !names[1]) return fail('Type both names.');
    if (names[0].toLowerCase() === names[1].toLowerCase()) return fail('The two names must be different.');
    if ([...names].sort().join('\n') !== [...S.names].sort().join('\n')) S.rounds = [];
    if (names.join('\n') !== S.names.join('\n')) Object.assign(S, { names, code: '', tokens: [], hands: [[], []] }), game = null;
    S.cam = cam; save(); $('go').disabled = true;
    try { await connect(); } catch (err) { fail(err); }
    $('go').disabled = false;
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && watching) navigator.wakeLock?.request('screen').catch(() => {}); });
  setInterval(() => { if (!busy) draw(); chipIn(); }, 2000);
  $('n0').value = S.names[0]; $('n1').value = S.names[1]; $('cam').value = S.cam;
  if (S.code && S.cam) connect().catch(fail);
})();
