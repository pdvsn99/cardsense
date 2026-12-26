// The camera test page. One device films the table and reads the cards.
// Another can watch: it gets the card list, and the picture straight from the phone.
(() => {
  const $ = (id) => document.getElementById(id), video = $('video'), marks = $('marks'), pen = marks.getContext('2d');
  const COLOR = { r: 'Red', y: 'Yellow', g: 'Green', b: 'Blue', w: 'Wild' }, FILL = { r: '#c9202b', y: '#ffd21f', g: '#177a3b', b: '#1559b7', w: '#171717' };
  const SIGN = { S: 'skip', R: 'reverse', D: '+2' }, SMALL = 87, TINY = 70;
  const name = (c) => (c.card === 'wW' ? 'Wild' : c.card === 'wF' ? 'Wild +4' : COLOR[c.color] + ' ' + (c.card ? SIGN[c.card[1]] || c.card[1] : '?'));
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  let seen = null, code = '', token = '', filming = false, pc = null, pipe = null, heard = 0;

  async function api(msg) {
    const res = await fetch('/api/camera', { method: 'POST', body: JSON.stringify({ code, token, ...msg }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'The server did not answer. Try again.');
    return body;
  }
  function fail(e) { $('error').textContent = e ? e.message || String(e) : ''; $('error').hidden = !e; }
  function say(text) { if ($('link').textContent !== text) $('link').textContent = text; }

  // ---- Showing what was read, on either device ----
  function show(next) {
    seen = next;
    const picture = video.videoWidth > 0;
    $('stage').classList.toggle('drawn', !picture); video.hidden = !picture;
    if (marks.width !== seen.w || marks.height !== seen.h) { marks.width = seen.w || 1; marks.height = seen.h || 1; }
    pen.clearRect(0, 0, marks.width, marks.height);
    // Keep writing readable even when a big picture is squeezed onto a phone.
    const scale = marks.width / (marks.clientWidth || marks.width), text = 14 * scale;
    pen.textAlign = 'center'; pen.textBaseline = 'middle'; pen.font = `700 ${text}px Rubik, system-ui, sans-serif`;
    $('stage').style.setProperty('--r', marks.width / marks.height);
    for (const c of seen.cards) {
      // When cards look small, as on a phone, use just the number so the labels don't hide them.
      const short = c.size / scale < 75, label = short ? (c.card === 'wW' ? 'W' : c.card === 'wF' ? '+4' : c.card ? { S: '⊘', R: '⇄', D: '+2' }[c.card[1]] || c.card[1] : '?') : name(c);
      if (!picture) { pen.fillStyle = FILL[c.color]; pen.fillRect(c.x - c.size * 0.35, c.y - c.size * 0.55, c.size * 0.7, c.size * 1.1); }
      const wide = pen.measureText(label).width + 10 * scale, y = picture ? Math.min(c.y + c.size * 0.6, marks.height - text) : c.y;
      pen.fillStyle = !c.card ? '#fff' : short ? FILL[c.color] : '#171717';
      pen.fillRect(c.x - wide / 2, y - text * 0.75, wide, text * 1.5);
      pen.strokeStyle = '#fff'; pen.lineWidth = scale; pen.strokeRect(c.x - wide / 2, y - text * 0.75, wide, text * 1.5);
      pen.fillStyle = !c.card || (short && c.color === 'y') ? '#171717' : '#fff'; pen.fillText(label, c.x, y);
    }
    const n = seen.cards.length, odd = seen.cards.filter((c) => !c.card).length;
    const size = seen.cards.map((c) => c.size).sort((a, b) => a - b)[n >> 1] || 0;
    const note = !n ? 'No cards found. Point the camera straight down at some cards.'
      : `${n} card${n > 1 ? 's' : ''} found${odd ? `, ${odd} not named` : ''}. ` + (size < TINY ? 'Too far away: move the camera closer.' : size < SMALL ? 'A little far away: move the camera closer if cards are missed.' : 'Good distance.');
    if ($('note').textContent !== note) $('note').textContent = note;
    const order = 'rygbw', list = [...seen.cards].sort((a, b) => order.indexOf(a.color) - order.indexOf(b.color) || name(a).localeCompare(name(b)));
    $('cards').replaceChildren(...list.map((c) => { const li = document.createElement('li'); li.className = c.color; li.textContent = name(c); return li; }));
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
    $('start').hidden = true; $('live').hidden = $('teach').hidden = false; learn();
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

  async function readLoop() {
    for (;; await wait(200)) {
      const w = video.videoWidth, h = video.videoHeight;
      if (document.hidden || !w) continue;
      const k = Math.min(1, 1920 / Math.max(w, h));
      frame.width = Math.round(w * k); frame.height = Math.round(h * k);
      look.drawImage(video, 0, 0, frame.width, frame.height);
      raw = CardReader.read(look.getImageData(0, 0, frame.width, frame.height), known, { smallest: 60 });
      const at = Date.now();
      show({ w: frame.width, h: frame.height, at, cards: raw.map((c) => ({ card: c.card, color: c.color || 'w', x: Math.round(c.x), y: Math.round(c.y), size: Math.round(c.size) })) });
      if (pipe?.readyState === 'open' && pipe.bufferedAmount < 1e5) pipe.send(JSON.stringify(seen));
    }
  }

  async function shareLoop() {
    let answered = '', last = 0;
    for (;; await wait(1200)) {
      const linked = pipe?.readyState === 'open';
      say(linked ? 'Your other screen is watching.' : 'To watch on your PC, open this same page there and type the code.');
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
    const stream = video.srcObject; mine.addTrack(stream.getVideoTracks()[0], stream);
    await mine.setLocalDescription(await mine.createAnswer());
    await gathered(mine);
    await api({ do: 'answer', id: ask.id, sdp: mine.localDescription.sdp });
  }
  const gathered = (p) => Promise.race([wait(2500), new Promise((ok) => {
    const done = () => p.iceGatheringState === 'complete' && ok();
    p.addEventListener('icegatheringstatechange', done); done();
  })]);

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
  let want = 0, parts = [], got = 0, id = '';
  async function ask() {
    pc?.close(); id = crypto.randomUUID(); video.srcObject = null; $('retry').hidden = true;
    const mine = pc = new RTCPeerConnection();
    mine.addTransceiver('video', { direction: 'recvonly' });
    pipe = mine.createDataChannel('cards'); pipe.binaryType = 'arraybuffer';
    pipe.onmessage = (m) => {
      if (typeof m.data !== 'string') {
        parts.push(m.data); got += m.data.byteLength;
        if (want && got >= want) { download(new Blob(parts, { type: 'image/jpeg' })); want = got = 0; parts = []; }
        return;
      }
      const msg = JSON.parse(m.data);
      if (msg.picture) { want = msg.picture; got = 0; parts = []; } else { heard = Date.now(); show(msg); }
    };
    mine.ontrack = (e) => { video.srcObject = new MediaStream([e.track]); video.play().catch(() => {}); };
    await mine.setLocalDescription(await mine.createOffer());
    await gathered(mine);
    await api({ do: 'ask', id, sdp: mine.localDescription.sdp });
  }

  async function watch() {
    fail(); code = $('typed').value.toUpperCase().trim();
    await api({ do: 'see' });
    $('start').hidden = true; $('live').hidden = false; $('code').textContent = code; $('codeRow').hidden = false;
    say('Connecting to the phone.');
    let asked = Date.now(), linked = false, latest = 0;
    const again = async () => { asked = Date.now(); linked = false; await ask().catch(fail); };
    $('retry').onclick = again;
    await again();
    for (;; await wait(1200)) {
      const now = Date.now();
      if (now - heard < 5000) { linked = true; $('retry').hidden = true; fail(); say('Live from the phone.'); continue; }
      if (linked) { say('Lost the phone. Connecting again.'); await again(); continue; }
      if (document.hidden) continue;
      try {
        const r = await api({ do: 'see', id });
        fail();
        if (r.answer && pc.signalingState === 'have-local-offer') await pc.setRemoteDescription({ type: 'answer', sdp: r.answer });
        if (r.seen && r.seen.at !== latest) { latest = r.seen.at; show(r.seen); }
        if (now - asked > 20000) { say('Showing a drawing, not the picture. For the picture, put both devices on the same Wi-Fi.'); $('retry').hidden = false; }
      } catch (e) { fail(e); }
    }
  }

  $('save').onclick = async () => {
    if (filming) { const b = await jpeg(); if (b) download(b); } else if (pipe?.readyState === 'open') pipe.send('picture'); else fail(new Error('Pictures can only be saved while the live picture is showing.'));
  };
  $('film').onclick = () => { $('film').disabled = true; film().catch(fail).finally(() => { $('film').disabled = false; }); };
  $('watch').onsubmit = (e) => { e.preventDefault(); watch().catch(fail); };
})();
