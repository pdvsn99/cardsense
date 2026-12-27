// Speaks one line after another. The server has a nicer voice if it has been set up.
// Otherwise, or if that is slow, the device's own voice is used. Browsers stay silent
// until the first tap, hence unlock().
//   ask(part): what to send the server for this line. text(part): the line in words.
const CardVoice = ({ ask, text }) => {
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), clips = new Map();
  let unlocked = false, speech = null, sound = null, source = null, busy = false, latest = 0, plain = false;
  const shush = () => { latest++; busy = false; window.speechSynthesis?.cancel(); try { source?.stop(); } catch { /* not playing */ } };
  const unlock = () => {
    if (!unlocked) { unlocked = true; window.speechSynthesis?.speak(new SpeechSynthesisUtterance(' ')); const A = window.AudioContext || window.webkitAudioContext; if (A) sound = new A(); }
    if (sound && sound.state !== 'running') sound.resume().catch(() => {});
  };
  // One sentence from the server, ready to play, or null.
  function clip(part) {
    const key = text(part);
    if (!sound || plain) return Promise.resolve(null);
    if (!clips.has(key)) clips.set(key, (async () => {
      try {
        const res = await fetch('/api/voice', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ask(part)) });
        if (res.ok) return await sound.decodeAudioData(await res.arrayBuffer());
        plain = true;   // not set up, or refused: don't keep asking until the page is reloaded
      } catch { clips.delete(key); }
      return null;
    })());
    return clips.get(key);
  }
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
  const readOut = (words) => new Promise((ok) => {
    const v = window.speechSynthesis;
    if (!v) return ok();
    speech = new SpeechSynthesisUtterance(words); speech.lang = navigator.language || 'en-GB'; speech.onend = speech.onerror = ok; v.speak(speech);
    setTimeout(ok, 9000);   // some browsers never say when they have finished
  });
  // Says one or more lines in a row. A newer call takes over.
  async function talk(...parts) {
    shush();
    const mine = latest, from = Date.now(), ready = parts.map((p) => Promise.race([clip(p), wait(4000)]));
    busy = true; hiss();
    for (const [i, part] of parts.entries()) {
      const made = await ready[i];
      await wait(i ? 250 : Math.max(0, WAKE - (Date.now() - from)));
      if (mine !== latest) return;
      if (made && sound.state === 'running') await playClip(made); else await readOut(text(part));
      if (mine !== latest) return;
    }
    busy = false;
  }
  return { talk, shush, unlock, talking: () => busy };
};
