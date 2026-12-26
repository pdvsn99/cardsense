// The camera test page. One device films the table and reads the cards.
// Another can watch: it gets the card list, and the picture straight from the phone.
(() => {
  const $ = (id) => document.getElementById(id), video = $('video'), marks = $('marks');
  const { COLOR, SIGN, wait, gathered } = CameraLink, SMALL = 87, TINY = 70;
  const name = (c) => CameraLink.name(c.card, c.color);
  let seen = null, code = '', token = '', filming = false, held = false, pc = null, pipe = null, watching = null;

  const api = (msg) => CameraLink.api({ code, token, ...msg });
  function fail(e) { $('error').textContent = e ? e.message || String(e) : ''; $('error').hidden = !e; }
  function say(text) { if ($('link').textContent !== text) $('link').textContent = text; }

  // ---- Showing what was read, on either device ----
  function show(next) {
    seen = next;
    CameraLink.draw({ stage: $('stage'), video, marks, frame: filming ? frame : null }, seen);
    const n = seen.cards.length, odd = seen.cards.filter((c) => !c.card).length;
    const size = seen.cards.map((c) => c.size).sort((a, b) => a - b)[n >> 1] || 0;
    const note = !n ? (seen.held ? 'No cards found. The top left corner of each card has to show.' : 'No cards found. Point the camera straight down at some cards.')
      : `${n} card${n > 1 ? 's' : ''} found${odd ? `, ${odd} not named` : ''}. ` + (size < TINY ? 'Too far away: move the camera closer.' : size < SMALL ? 'A little far away: move the camera closer if cards are missed.' : 'Good distance.');
    if ($('note').textContent !== note) $('note').textContent = note;
    // In a holder, list the cards the way they stand, row by row. Otherwise by colour.
    const order = 'rygbw', lists = seen.held ? Object.values(seen.cards.reduce((t, c) => { (t[c.row] ??= []).push(c); return t; }, {})) : [[...seen.cards].sort((a, b) => order.indexOf(a.color) - order.indexOf(b.color) || name(a).localeCompare(name(b)))];
    $('cards').replaceChildren(...lists.map((list) => { const ul = document.createElement('ul'); ul.append(...list.map((c) => { const li = document.createElement('li'); li.className = c.color; li.textContent = name(c); return li; })); return ul; }));
  }

  function download(blob) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `cards-${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}.jpg`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  // ---- The camera phone ----
  const frame = document.createElement('canvas'), look = frame.getContext('2d', { willReadFrequently: true });
  let taught = [], raw = [];
  try { taught = JSON.parse(localStorage.getItem('taught') || '[]'); } catch { /* start fresh */ }
  const grid = (hex) => Float32Array.from(hex, (c) => parseInt(c, 16) / 15);
  let known = CardSymbols;
  function learn() {
    known = [...CardSymbols, ...taught.map(([n, hex]) => [n, grid(hex)])];
    $('copy').hidden = $('forget').hidden = !taught.length;
    try { localStorage.setItem('taught', JSON.stringify(taught)); } catch { /* private browsing */ }
  }

  async function film() {
    fail();
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot use the camera here. Open the page in Safari with its https address.');
    const wanted = { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } };
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ video: wanted, audio: false }); } catch (e) {
      throw new Error(e.name === 'NotAllowedError' ? 'The camera is blocked. Allow it for this page in the browser settings, then try again.' : 'The camera could not start: ' + e.message);
    }
    filming = true; video.srcObject = stream;
    $('start').hidden = true; $('live').hidden = $('teach').hidden = $('dim').hidden = $('how').hidden = false; learn();
    await video.play();
    stayAwake(); document.addEventListener('visibilitychange', () => { if (!document.hidden) { stayAwake(); video.play().catch(() => {}); } });
    readLoop();
    while (!code) {
      try { ({ code, token } = await api({ do: 'start' })); fail(); } catch (e) { fail(new Error('No code yet: ' + e.message)); await wait(3000); }
    }
    $('code').textContent = code; $('codeRow').hidden = false;
    shareLoop();
  }
  async function stayAwake() { try { await navigator.wakeLock?.request('screen'); } catch { /* the phone may still dim */ } }

  // Reading the cards is hard work for the phone. While nothing moves it only reads now and
  // then, and goes back to full speed for a few seconds as soon as something does.
  const small = document.createElement('canvas'), glance = small.getContext('2d', { willReadFrequently: true });
  small.width = small.height = 160;
  let still = null, movedAt = 0, readAt = 0, turn = 0, triedAt = 0;
  function needsReading() {
    glance.drawImage(video, 0, 0, 160, 160);
    const now = glance.getImageData(0, 0, 160, 160).data;
    if (CardWatcher.moved(still, now)) { still = now; movedAt = Date.now(); }
    return Date.now() - movedAt < 4000 || Date.now() - readAt > 1500;
  }

  // The screen uses a lot of power too, so it goes black once the other screen is watching.
  let touched = Date.now();
  const dark = (yes) => { $('dark').hidden = !yes; if (!yes) { touched = Date.now(); if (seen) show(seen); } };
  document.addEventListener('pointerdown', () => { touched = Date.now(); });
  $('dark').onclick = () => dark(false);
  $('dim').onclick = () => dark(true);

  // Cards in a holder, whichever way up the phone is. Places are given in the picture as it
  // came from the camera, and rows as the player sees them.
  const side = document.createElement('canvas'), flat = side.getContext('2d', { willReadFrequently: true });
  function turned(t) {
    const w = frame.width, h = frame.height;
    side.width = t % 2 ? h : w; side.height = t % 2 ? w : h;
    flat.translate(side.width / 2, side.height / 2); flat.rotate(t * Math.PI / 2); flat.drawImage(frame, -w / 2, -h / 2);
    return flat.getImageData(0, 0, side.width, side.height);
  }
  let few = true;
  function readHeld() {
    // Trying all four ways is slow, so only do it when hardly anything can be read.
    const search = few && Date.now() - triedAt > 3000, got = CardCorners.upright(turned, CornerSymbols, turn, search);
    if (search) triedAt = Date.now();
    turn = got.turn; few = got.cards.filter((c) => c.card).length < 3;
    const w = frame.width, h = frame.height, back = (c) => [[c.x, c.y], [c.y, h - c.x], [w - c.x, h - c.y], [w - c.y, c.x]][turn];
    return CardCorners.rows(got.cards).flatMap((list, row) => list.map((c) => { const [x, y] = back(c); return { ...c, x, y, row }; }));
  }

  async function readLoop() {
    for (;; await wait(200)) {
      const w = video.videoWidth, h = video.videoHeight;
      if (document.hidden || !w || !needsReading()) continue;
      readAt = Date.now();
      const k = Math.min(1, 1920 / Math.max(w, h));
      frame.width = Math.round(w * k); frame.height = Math.round(h * k);
      look.drawImage(video, 0, 0, frame.width, frame.height);
      raw = held ? readHeld() : CardReader.read(look.getImageData(0, 0, frame.width, frame.height), known, { smallest: 60 });
      const at = Date.now();
      const next = { ...(held && { held, turn }), w: frame.width, h: frame.height, at, cards: raw.map((c) => ({ card: c.card, color: c.color || 'w', x: Math.round(c.x), y: Math.round(c.y), size: Math.round(c.size), like: +c.score.toFixed(2), lead: +c.sure.toFixed(2), ...(held && { row: c.row }) })) };
      if ($('dark').hidden) show(next); else seen = next;
      if (pipe?.readyState === 'open' && pipe.bufferedAmount < 1e5) pipe.send(JSON.stringify(seen));
    }
  }

  async function shareLoop() {
    let answered = '', last = 0;
    for (;; await wait(1200)) {
      const linked = pipe?.readyState === 'open';
      if (linked && $('dark').hidden && $('lesson').hidden && Date.now() - touched > 30000) dark(true);
      say(linked ? 'Your other screen is watching.' : 'Type this code on the shared tablet.');
      // Once the two are linked, the server is only needed now and then, in case the screen reloads.
      if (document.hidden || (linked && Date.now() - last < 8000)) continue;
      try {
        last = Date.now();
        const { ask } = await api({ do: 'show', seen });
        fail();
        if (ask && ask.id !== answered) { answered = ask.id; await answer(ask); }
      } catch (e) { fail(e); }
    }
  }

  async function answer(ask) {
    pc?.close();
    const mine = pc = new RTCPeerConnection();
    mine.ondatachannel = (e) => { pipe = e.channel; pipe.onmessage = (m) => { if (m.data === 'picture') sendPicture(e.channel); }; };
    await mine.setRemoteDescription({ type: 'offer', sdp: ask.sdp });
    const stream = video.srcObject; const out = mine.addTrack(stream.getVideoTracks()[0], stream);
    await mine.setLocalDescription(await mine.createAnswer());
    // The other screen only needs a modest picture. The cards are read here, from the full one.
    try { const p = out.getParameters(); Object.assign(p.encodings[0], { maxFramerate: 12, maxBitrate: 1.2e6, scaleResolutionDownBy: 1.5 }); await out.setParameters(p); } catch { /* older browsers send the full picture */ }
    await gathered(mine);
    await api({ do: 'answer', id: ask.id, sdp: mine.localDescription.sdp });
  }
  const jpeg = () => new Promise((ok) => frame.toBlob(ok, 'image/jpeg', 0.92));
  async function sendPicture(to) {
    const bytes = await (await jpeg()).arrayBuffer();
    to.send(JSON.stringify({ picture: bytes.byteLength }));
    for (let i = 0; i < bytes.byteLength; i += 16000) {
      while (to.bufferedAmount > 5e5) await wait(20);
      if (to.readyState !== 'open') return;
      to.send(bytes.slice(i, i + 16000));
    }
  }

  $('how').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    held = !!b.dataset.held; readAt = movedAt = triedAt = turn = 0; few = true; still = null;
    for (const x of $('how').children) x.setAttribute('aria-pressed', x === b);
    // Teaching is about the big middle symbols, which a holder hides.
    $('teach').hidden = held; $('lesson').hidden = true;
  };
  $('teach').onclick = () => {
    const mid = (c) => Math.hypot(c.x - frame.width / 2, c.y - frame.height / 2);
    const c = raw.filter((q) => q.grid).sort((a, b) => mid(a) - mid(b))[0];
    $('lesson').hidden = false; $('pick').replaceChildren();
    if (!c) { $('which').textContent = 'Put a coloured card in the middle, then tap Teach again.'; return; }
    $('which').textContent = `What is on the ${COLOR[c.color].toLowerCase()} card in the middle?`;
    const hex = Array.from(c.grid, (v) => Math.round(v * 15).toString(16)).join('');
    const button = (text, go) => { const b = document.createElement('button'); b.textContent = text; b.onclick = go; return b; };
    $('pick').append(...[...'0123456789SRD'].map((s) => button(SIGN[s] || s, () => {
      taught.push([s, hex]); learn(); $('pick').replaceChildren(); $('which').textContent = `Learned. That is a ${SIGN[s] || s}.`;
    })), button('Cancel', () => { $('lesson').hidden = true; }));
  };
  $('copy').onclick = async () => {
    try { await navigator.clipboard.writeText('CardSense learned: ' + JSON.stringify(taught)); $('copy').textContent = 'Copied'; setTimeout(() => { $('copy').textContent = 'Copy what it learned'; }, 2000); } catch { fail(new Error('Could not copy.')); }
  };
  $('forget').onclick = () => { taught = []; learn(); $('lesson').hidden = true; };

  // ---- The watching screen ----
  async function watch() {
    fail(); code = $('typed').value.toUpperCase().trim();
    watching = await CameraLink.watch(code, video, { seen: show, say, fail, picture: download, stuck: (yes) => { $('retry').hidden = !yes; } });
    $('start').hidden = true; $('live').hidden = false; $('code').textContent = code; $('codeRow').hidden = false;
    $('retry').onclick = watching.again;
  }

  $('save').onclick = async () => {
    if (filming) { const b = await jpeg(); if (b) download(b); } else if (!watching?.askPicture()) fail(new Error('Pictures can only be saved while the live picture is showing.'));
  };
  $('film').onclick = () => { $('film').disabled = true; film().catch(fail).finally(() => { $('film').disabled = false; }); };
  $('watch').onsubmit = (e) => { e.preventDefault(); watch().catch(fail); };
})();
