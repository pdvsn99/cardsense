// Shared by the camera page and the table screen: card names, drawing what the
// camera saw, and watching a camera phone from another screen.
const CameraLink = (() => {
  const COLOR = { r: 'Red', y: 'Yellow', g: 'Green', b: 'Blue', w: 'Wild' }, FILL = { r: '#c9202b', y: '#ffd21f', g: '#177a3b', b: '#1559b7', w: '#171717' };
  const SIGN = { S: 'skip', R: 'reverse', D: '+2' }, ICON = { S: '⊘', R: '⇄', D: '+2', W: 'W', F: '+4' };
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const name = (card, color = card?.[0]) => (card === 'wW' ? 'Wild' : card === 'wF' ? 'Wild +4' : COLOR[color] + ' ' + (card ? SIGN[card[1]] || card[1] : '?'));
  const icon = (card) => (card ? ICON[card[1]] || card[1] : '?');

  async function api(msg) {
    const res = await fetch('/api/camera', { method: 'POST', body: JSON.stringify(msg) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(body.error || 'The server did not answer. Try again.'), { status: res.status });
    return body;
  }

  // Finishes when this device knows every address the other one can reach it on.
  const gathered = (p) => Promise.race([wait(2500), new Promise((ok) => {
    const done = () => p.iceGatheringState === 'complete' && ok();
    p.addEventListener('icegatheringstatechange', done); done();
  })]);

  // Labels each card, over the live picture or as a drawing if there isn't one.
  // more: { layout: the lines between the players, best: [card, side] to ring }
  // frame: on the camera phone, the very picture that was read, shown instead of the video.
  // Phones can show a video turned or shrunk when they are held sideways.
  function draw({ stage, video, marks, frame }, seen, more = {}) {
    const picture = !!frame || video.videoWidth > 0, pen = marks.getContext('2d');
    stage.classList.toggle('drawn', !picture); video.hidden = !picture;
    if (marks.width !== seen.w || marks.height !== seen.h) { marks.width = seen.w || 1; marks.height = seen.h || 1; }
    stage.style.setProperty('--r', marks.width / marks.height);
    pen.clearRect(0, 0, marks.width, marks.height);
    stage.classList.toggle('painted', !!frame);
    if (frame) pen.drawImage(frame, 0, 0, marks.width, marks.height);
    // Keep writing readable even when a big picture is squeezed onto a phone.
    const scale = marks.width / (marks.clientWidth || marks.width), text = 14 * scale;
    pen.textAlign = 'center'; pen.textBaseline = 'middle'; pen.font = `700 ${text}px Rubik, system-ui, sans-serif`;
    if (more.layout) {
      const { axis, a, b } = more.layout;
      pen.strokeStyle = '#fff'; pen.lineWidth = 3 * scale; pen.setLineDash([10 * scale, 8 * scale]); pen.shadowColor = '#000'; pen.shadowBlur = 4 * scale;
      for (const f of [a, b]) { pen.beginPath(); if (axis === 'y') { pen.moveTo(0, f * seen.h); pen.lineTo(seen.w, f * seen.h); } else { pen.moveTo(f * seen.w, 0); pen.lineTo(f * seen.w, seen.h); } pen.stroke(); }
      pen.setLineDash([]); pen.shadowBlur = 0;
    }
    for (const c of seen.cards) {
      // When cards look small, as on a phone, use just the number so the labels don't hide them.
      // Cards in a holder overlap, so there is no room for long labels.
      const short = seen.held || c.size / scale < 75, label = short ? icon(c.card) : name(c.card, c.color);
      // Measured from the middle of the card, and turned to match cards lying on their side.
      pen.save(); pen.translate(c.x, c.y); pen.rotate(-(seen.turn || 0) * Math.PI / 2);
      if (!picture) { pen.fillStyle = FILL[c.color]; pen.fillRect(c.size * -0.35, c.size * -0.55, c.size * 0.7, c.size * 1.1); }
      if (more.best?.(c)) { pen.strokeStyle = '#171717'; pen.lineWidth = 9 * scale; pen.beginPath(); pen.arc(0, 0, c.size * 0.72, 0, 7); pen.stroke(); pen.strokeStyle = '#fff'; pen.lineWidth = 5 * scale; pen.stroke(); }
      const wide = pen.measureText(label).width + 10 * scale, y = !picture ? 0 : seen.turn ? c.size * 0.6 : Math.min(c.size * 0.6, marks.height - text - c.y);
      pen.fillStyle = !c.card ? '#fff' : short ? FILL[c.color] : '#171717';
      pen.fillRect(-wide / 2, y - text * 0.75, wide, text * 1.5);
      pen.strokeStyle = '#fff'; pen.lineWidth = scale; pen.strokeRect(-wide / 2, y - text * 0.75, wide, text * 1.5);
      pen.fillStyle = !c.card || (short && c.color === 'y') ? '#171717' : '#fff'; pen.fillText(label, 0, y);
      pen.restore();
    }
  }

  // Follows a camera phone. `on` has: seen(reading), say(text), fail(error or nothing),
  // picture(blob), stuck(true or false) when there is no live picture.
  // The server only introduces the two devices, and stands in when they can't link directly.
  async function watch(code, video, on) {
    let pc = null, pipe = null, heard = 0, id = '', want = 0, got = 0, parts = [], stopped = false;
    await api({ do: 'see', code });
    async function ask() {
      pc?.close(); id = crypto.randomUUID(); video.srcObject = null; on.stuck?.(false);
      const mine = pc = new RTCPeerConnection();
      mine.addTransceiver('video', { direction: 'recvonly' });
      pipe = mine.createDataChannel('cards'); pipe.binaryType = 'arraybuffer';
      pipe.onmessage = (m) => {
        if (typeof m.data !== 'string') {
          parts.push(m.data); got += m.data.byteLength;
          if (want && got >= want) { on.picture?.(new Blob(parts, { type: 'image/jpeg' })); want = got = 0; parts = []; }
          return;
        }
        const msg = JSON.parse(m.data);
        if (msg.picture) { want = msg.picture; got = 0; parts = []; } else { heard = Date.now(); on.seen(msg); }
      };
      mine.ontrack = (e) => { video.srcObject = new MediaStream([e.track]); video.play().catch(() => {}); };
      await mine.setLocalDescription(await mine.createOffer());
      await gathered(mine);
      await api({ do: 'ask', code, id, sdp: mine.localDescription.sdp });
    }
    let asked = 0, linked = false, latest = 0;
    const again = async () => { asked = Date.now(); linked = false; await ask().catch(on.fail); };
    (async () => {
      on.say('Connecting to the camera.');
      await again();
      for (; !stopped; await wait(1200)) {
        const now = Date.now();
        if (now - heard < 5000) { linked = true; on.stuck?.(false); on.fail(); on.say('Live from the camera.'); continue; }
        if (document.hidden) continue;
        if (linked) { on.say('Lost the camera. Connecting again.'); await again(); continue; }
        try {
          const r = await api({ do: 'see', code, id });
          if (stopped) break;
          on.fail();
          if (r.answer && pc.signalingState === 'have-local-offer') await pc.setRemoteDescription({ type: 'answer', sdp: r.answer });
          if (r.seen && r.seen.at !== latest) { latest = r.seen.at; on.seen(r.seen); }
          if (now - asked > 20000) { on.say('Showing a drawing, not the picture. For the picture, put both devices on the same Wi-Fi.'); on.stuck?.(true); }
        } catch (e) { on.fail(e); }
      }
      pc?.close(); video.srcObject = null;
    })();
    return { again, stop: () => { stopped = true; pc?.close(); }, askPicture: () => { if (pipe?.readyState !== 'open') return false; pipe.send('picture'); return true; } };
  }

  return { COLOR, FILL, SIGN, name, icon, wait, api, gathered, draw, watch };
})();
