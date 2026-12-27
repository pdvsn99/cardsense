// Reads cards with this device's own camera. Used by the camera page, by a player's phone
// in its holder, and by the iPad above the discard pile. Pictures never leave the device.
//   video, frame: the live picture, and a canvas that gets the exact picture that was read.
//   held(): whether the cards stand in a holder. known(): the symbols to compare with.
//   seen(reading, raw): called after each reading, with places in the frame's own pixels.
const CardEye = ({ video, frame, held = () => false, known = () => CardSymbols, seen }) => {
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), canvas = () => document.createElement('canvas');
  const look = frame.getContext('2d', { willReadFrequently: true });
  let on = 0, still = null, movedAt = 0, readAt = 0, turn = 0, triedAt = 0, few = true;

  // Reading the cards is hard work for the phone. While nothing moves it only reads now and
  // then, and goes back to full speed for a few seconds as soon as something does.
  const small = canvas(), glance = small.getContext('2d', { willReadFrequently: true });
  small.width = small.height = 160;
  function needsReading() {
    glance.drawImage(video, 0, 0, 160, 160);
    const now = glance.getImageData(0, 0, 160, 160).data;
    if (CardWatcher.moved(still, now)) { still = now; movedAt = Date.now(); }
    return Date.now() - movedAt < 4000 || Date.now() - readAt > 1500;
  }

  // Cards in a holder, whichever way up the phone is. Places are given in the picture as it
  // came from the camera, and rows as the player sees them.
  const side = canvas(), flat = side.getContext('2d', { willReadFrequently: true });
  function turned(t) {
    const w = frame.width, h = frame.height;
    side.width = t % 2 ? h : w; side.height = t % 2 ? w : h;
    flat.translate(side.width / 2, side.height / 2); flat.rotate(t * Math.PI / 2); flat.drawImage(frame, -w / 2, -h / 2);
    return flat.getImageData(0, 0, side.width, side.height);
  }
  function readHeld() {
    // Trying all four ways is slow, so only do it when hardly anything can be read.
    const search = few && Date.now() - triedAt > 3000, got = CardCorners.upright(turned, CornerSymbols, turn, search);
    if (search) triedAt = Date.now();
    turn = got.turn; few = got.cards.filter((c) => c.card).length < 3;
    const w = frame.width, h = frame.height, back = (c) => [[c.x, c.y], [c.y, h - c.x], [w - c.x, h - c.y], [w - c.y, c.x]][turn];
    return CardCorners.rows(got.cards).flatMap((list, row) => list.map((c) => { const [x, y] = back(c); return { ...c, x, y, row }; }));
  }

  async function loop(mine) {
    for (; mine === on; await wait(200)) {
      const w = video.videoWidth, h = video.videoHeight;
      if (document.hidden || !w || !needsReading()) continue;
      readAt = Date.now();
      const k = Math.min(1, 1920 / Math.max(w, h)), up = held();
      frame.width = Math.round(w * k); frame.height = Math.round(h * k);
      look.drawImage(video, 0, 0, frame.width, frame.height);
      const raw = up ? readHeld() : CardReader.read(look.getImageData(0, 0, frame.width, frame.height), known(), { smallest: 60 });
      seen({ ...(up && { held: true, turn }), w: frame.width, h: frame.height, at: Date.now(), cards: raw.map((c) => ({ card: c.card, color: c.color || 'w', x: Math.round(c.x), y: Math.round(c.y), size: Math.round(c.size), like: +c.score.toFixed(2), lead: +c.sure.toFixed(2), ...(up && { row: c.row }) })) }, raw);
    }
  }

  async function stayAwake() { try { await navigator.wakeLock?.request('screen'); } catch { /* the phone may still dim */ } }
  document.addEventListener('visibilitychange', () => { if (on > 0 && video.srcObject && !document.hidden) { stayAwake(); video.play().catch(() => {}); } });

  const again = () => { readAt = movedAt = triedAt = turn = 0; few = true; still = null; };
  async function start() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot use the camera here. Open the page in Safari with its https address.');
    const wanted = { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } };
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ video: wanted, audio: false }); } catch (e) {
      throw new Error(e.name === 'NotAllowedError' ? 'The camera is blocked. Allow it for this page in the browser settings, then try again.' : 'The camera could not start: ' + e.message);
    }
    video.srcObject = stream; again();
    await video.play();
    stayAwake(); loop(++on);
  }
  const stop = () => { on++; video.srcObject?.getTracks().forEach((t) => t.stop()); video.srcObject = null; };
  return { start, stop, again };
};
