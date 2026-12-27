// The device above the discard pile. It tells the game which card is on top, and makes the
// comments. It isn't a player, never sees a hand, and only ever sends the name of a card.
(() => {
  const E = CardSense, $ = (id) => document.getElementById(id), KEY = 'cardsense-pile', { wait } = CameraLink;
  const cap = (s) => s[0].toUpperCase() + s.slice(1), put = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };
  const fail = (e) => { put('error', e ? e.message || String(e) : ''); $('error').hidden = !e; };
  let code = '', token = '', game = null, on = false, jokes = true;
  try { ({ code = '', jokes = true } = JSON.parse(localStorage.getItem(KEY)) || {}); } catch { /* start fresh */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ code, jokes })); } catch { /* private browsing */ } };

  async function send(msg) {
    let res, body;
    try { res = await fetch('/api/game', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, token, ...msg }) }); body = await res.json(); } catch { throw new Error('Could not reach the game. Trying again.'); }
    if (!res.ok) throw Object.assign(new Error(body.error || 'The game did not answer.'), { status: res.status });
    return body;
  }

  // ---- Reading the pile ----
  // n counts the cards as they appear, so the same card twice in a row still counts as new.
  let readings = [], was = [], top = { card: null, sure: false, n: 0 }, round = null, told = -1, toldAt = 0, sending = false;
  const frame = document.createElement('canvas');
  const eye = CardEye({ video: $('video'), frame, seen: (r) => {
    const now = Date.now();
    readings = [...readings.filter((x) => now - x.got < 5000), { ...r, got: now }].slice(-4);
    if ($('dark').hidden) CameraLink.draw({ stage: $('stage'), video: $('video'), marks: $('marks'), frame }, r);
    if (readings.length < 3) return;
    const cards = CardHolder.steady(readings);
    if (cards.length) {
      const playing = game?.status === 'playing', next = CardHolder.topCard(cards, was, top.card, playing ? [...game.seen, game.top] : []);
      was = cards;
      if (next) { top = { ...next, n: top.n + 1 }; tell(); }
    }
    put('note', !cards.length ? "I can't see a card I know. Check that the whole top card is in the picture." : cards.length > 1 && !top.card ? 'I can see more than one card. Leave only the pile in the picture.' : '');
    show();
  } });
  async function tell() {
    if (sending || !token) return;
    sending = true;
    try {
      do { const { n, card, sure } = top; take((await send({ do: 'pile', card, sure, n })).game); told = n; toldAt = Date.now(); } while (told !== top.n);
      fail();
    } catch (e) { fail(e); if ([403, 404].includes(e.status)) stop(); }
    sending = false;
  }

  // ---- Following the game ----
  function take(next) {
    if (game && next.v < game.v) return;
    const moved = game && next.v !== game.v;
    game = next;
    // The pile was gathered up, so nothing seen before counts.
    if (round !== game.id) { round = game.id; was = []; }
    if (moved) comment();
    show();
  }
  function show() {
    put('top', top.card ? `${cap(E.name(top.card))} is on top` : 'Looking for the pile');
    put('turn', !game ? '' : game.status === 'playing' ? `${game.players[game.turn].name}'s turn in game ${code}.${top.card && top.card !== game.top ? ` The game still has ${E.name(game.top)} on top.` : ''}` : game.winner ? `${game.winner} wins the round.` : `Ready for game ${code}. Start the round from any player's phone.`);
    put('voice', `Comments: ${jokes ? 'on' : 'off'}`);
  }
  async function loop(mine) {
    for (; on === mine; await wait(2000)) {
      if (document.hidden) continue;
      if (told !== top.n || Date.now() - toldAt > 8000) await tell();
      else try { take((await send({ do: 'see' })).game); fail(); } catch (e) { fail(e); }
    }
  }

  // ---- Comments ----
  // Each phone says when it is its own player's turn, so these wait until that has been said.
  const voice = CardVoice({ ask: ([seat, kind, n, other]) => ({ code, token, seat, kind, n, other }), text: ([seat, kind, n, other]) => CardLines.line(kind, n, game.players[seat]?.name ?? '', game.players[other]?.name ?? 'Nobody') });
  const used = {}, chance = (p) => Math.random() < p;
  let timer = 0, turnAt = 0, nextAt = 0, chips = 0;
  function say(seat, kind, delay = 0) {
    clearTimeout(timer);
    if (!jokes || !game.players[seat]) return;
    const others = game.players.map((_, i) => i).filter((i) => i !== seat), many = CardLines.LINES[kind].length;
    used[kind] = ((used[kind] ?? Math.floor(Math.random() * many)) + 1) % many;
    const part = [seat, kind, used[kind], others[Math.floor(Math.random() * others.length)]];
    timer = setTimeout(() => voice.talk(part), delay);
  }
  function comment() {
    turnAt = Date.now(); chips = 0; nextAt = turnAt + (chance(0.2) ? 9000 : 22000 + Math.random() * 15000);
    if (game.status === 'over') { if (game.winner) say(game.players.findIndex((p) => p.name === game.winner), 'win', 800); return; }
    const about = game.status === 'playing' && CardLines.remark(game);
    if (about && (['uno', 'swapped'].includes(about[1]) || chance(0.7))) say(...about, 3500);
  }
  function chipIn() {
    const now = Date.now();
    if (!on || game?.status !== 'playing' || !turnAt || now < nextAt || chips >= 3 || voice.talking() || document.hidden) return;
    chips++; nextAt = now + 35000 + Math.random() * 30000;
    say(game.turn, now - turnAt > 20000 ? 'slow' : 'chat');
  }
  setInterval(chipIn, 2000);

  // ---- Buttons ----
  function stop() { eye.stop(); on = false; token = ''; clearTimeout(timer); voice.shush(); $('dark').hidden = $('live').hidden = true; $('join').hidden = false; }
  $('join').onsubmit = async (e) => {
    e.preventDefault(); voice.unlock(); fail(); $('go').disabled = true;
    code = $('code').value.toUpperCase().trim(); game = null; readings = []; was = []; top = { card: null, sure: false, n: 0 }; told = -1; round = null;
    try {
      const made = await send({ do: 'above' });
      await eye.start();
      token = made.token; take(made.game); save();
      $('join').hidden = true; $('live').hidden = false; on = Date.now(); loop(on);
    } catch (err) { fail(err); }
    $('go').disabled = false;
  };
  $('voice').onclick = () => { jokes = !jokes; save(); if (!jokes) { clearTimeout(timer); voice.shush(); } show(); };
  $('dim').onclick = () => { $('dark').hidden = false; };
  $('dark').onclick = () => { $('dark').hidden = true; };
  $('stop').onclick = stop;
  document.addEventListener('pointerdown', voice.unlock);
  $('code').value = (new URLSearchParams(location.search).get('game') || code).toUpperCase().slice(0, 4);
})();
