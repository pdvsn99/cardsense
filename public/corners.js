// Names overlapping cards from their top left corners, for cards held upright in rows.
// No network, no libraries.
//
// How it works:
// 1. Find white shapes about the size of a corner symbol, and join pieces that belong
//    together, such as a 6 and its underline.
// 2. Keep those with a card's white border close by on the left and above. That leaves
//    out the big middle symbols and the upside-down ones at the bottom right.
// 3. The colour round the symbol is the card's colour, or black for a wild. Compare the
//    symbol with the known ones, tilted a little each way.
(function (root) {
  const N = 24, TURNS = [-12, -8, -4, 0, 4, 8, 12].map((d) => d * Math.PI / 180), MOST = 400;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), middle = (v) => [...v].sort((p, q) => p - q)[v.length >> 1];

  // How white each pixel is, compared with the white nearby, so warm,
  // dim or uneven light doesn't matter.
  function prepare(img) {
    const { width: w, height: h, data } = img, k = data.length / (w * h), n = w * h, least = (p) => Math.min(data[p], data[p + 1], data[p + 2]);
    const tally = new Uint32Array(256), sum = [0, 0, 0];
    let seen = 0, cut = 255, c = 0;
    for (let i = 0; i < n; i += 7) { tally[least(i * k)]++; seen++; }
    for (let left = seen * 0.05; cut > 20 && (left -= tally[cut]) > 0;) cut--;
    for (let i = 0; i < n; i += 7) { const p = i * k; if (least(p) >= cut) { c++; for (let j = 0; j < 3; j++) sum[j] += data[p + j]; } }
    const gain = sum.map((v) => 225 / Math.max(40, v / (c || 1)));
    // Averaging with the neighbours hides the speckle cameras add in low light.
    const rgb = new Float32Array(n * 3), pale = new Float32Array(n);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x; let low = 1e9;
      for (let j = 0; j < 3; j++) {
        const v = (data[i * k + j] * 2 + data[(i - 1) * k + j] + data[(i + 1) * k + j] + data[(i - w) * k + j] + data[(i + w) * k + j]) / 6 * gain[j];
        rgb[i * 3 + j] = v; if (v < low) low = v;
      }
      pale[i] = low;
    }
    const T = Math.max(8, Math.round(w / 24)), tw = Math.ceil(w / T), th = Math.ceil(h / T), tile = new Float32Array(tw * th);
    for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
      const v = [];
      for (let y = ty * T; y < Math.min(h, ty * T + T); y += 3) for (let x = tx * T; x < Math.min(w, tx * T + T); x += 3) v.push(pale[y * w + x]);
      v.sort((a, b) => a - b); tile[ty * tw + tx] = v[(v.length * 0.95) | 0];
    }
    const wide = tile.map((_, i) => {
      const X = i % tw, Y = (i / tw) | 0; let b = 1;
      for (let y = Math.max(0, Y - 1); y <= Math.min(th - 1, Y + 1); y++) for (let x = Math.max(0, X - 1); x <= Math.min(tw - 1, X + 1); x++) b = Math.max(b, tile[y * tw + x]);
      return b;
    });
    const white = new Float32Array(n);
    for (let y = 0; y < h; y++) {
      const fy = clamp(y / T - 0.5, 0, th - 1), Y = Math.min(th - 1, fy | 0), Y1 = Math.min(th - 1, Y + 1), b = fy - Y;
      for (let x = 0; x < w; x++) {
        const fx = clamp(x / T - 0.5, 0, tw - 1), X = Math.min(tw - 1, fx | 0), X1 = Math.min(tw - 1, X + 1), a = fx - X, i = y * w + x;
        const near = (wide[Y * tw + X] * (1 - a) + wide[Y * tw + X1] * a) * (1 - b) + (wide[Y1 * tw + X] * (1 - a) + wide[Y1 * tw + X1] * a) * b;
        white[i] = pale[i] / near;
      }
    }
    return { w, h, rgb, white };
  }

  // Joined-up white areas. all[id] is the area a pixel of ids belongs to.
  function areas(mask, w, h) {
    const ids = new Int32Array(w * h), all = [null], stack = new Int32Array(w * h);
    for (let s = 0; s < w * h; s++) {
      if (!mask[s] || ids[s]) continue;
      const o = { id: all.length, n: 0, x0: w, x1: 0, y0: h, y1: 0 }; let t = 0;
      const add = (q) => { if (mask[q] && !ids[q]) { ids[q] = o.id; stack[t++] = q; } };
      add(s);
      while (t) {
        const p = stack[--t], x = p % w, y = (p / w) | 0;
        o.n++; if (x < o.x0) o.x0 = x; if (x > o.x1) o.x1 = x; if (y < o.y0) o.y0 = y; if (y > o.y1) o.y1 = y;
        if (x > 0) add(p - 1); if (x < w - 1) add(p + 1); if (y > 0) add(p - w); if (y < h - 1) add(p + w);
      }
      all.push(o);
    }
    return { ids, all };
  }

  // A symbol as N x N numbers from 0 to 1, turned to stand straight.
  function grid({ w, h, white }, b, turn) {
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, s = Math.max(b.x1 - b.x0, b.y1 - b.y0) * 1.12 + 2, c = Math.cos(turn), n = Math.sin(turn), g = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const u = ((i + 0.5) / N - 0.5) * s, v = ((j + 0.5) / N - 0.5) * s, x = clamp(cx + u * c - v * n, 0, w - 2), y = clamp(cy + u * n + v * c, 0, h - 2);
      const X = x | 0, Y = y | 0, a = x - X, d = y - Y, q = Y * w + X;
      g[j * N + i] = clamp(((white[q] * (1 - a) + white[q + 1] * a) * (1 - d) + (white[q + w] * (1 - a) + white[q + w + 1] * a) * d - 0.25) / 0.55, 0, 1);
    }
    return g;
  }
  // Likeness from -1 to 1, allowing the symbol to sit a square or two off.
  function alike(g, t) {
    let best = -1;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
      for (let j = 2; j < N - 2; j++) for (let i = 2; i < N - 2; i++) { const p = g[j * N + i], q = t[(j + dy) * N + i + dx]; n++; a += p; b += q; aa += p * p; bb += q * q; ab += p * q; }
      const s = (n * ab - a * b) / Math.sqrt((n * aa - a * a) * (n * bb - b * b) || 1);
      if (s > best) best = s;
    }
    return best;
  }
  function hueOf(r, g, b) {
    const m = Math.max(r, g, b), d = m - Math.min(r, g, b) || 1e-6, u = m === r ? ((g - b) / d) * 60 : m === g ? 120 + ((b - r) / d) * 60 : 240 + ((r - g) / d) * 60;
    return u > 320 ? u - 360 : u < -40 ? u + 360 : u; // so reds sit either side of 0
  }
  const colour = (u) => (u < 28 ? 'r' : u < 62 ? 'y' : u < 165 ? 'g' : 'b');

  function find(img, most = 0.09) {
    const P = prepare(img), { w, h, rgb, white } = P, mask = white.map((v) => (v > 0.6 ? 1 : 0));
    const { ids, all } = areas(mask, w, h), lo = w * 0.006, hi = w * most;
    let c = all.filter((q) => q && q.y1 - q.y0 < hi && q.x1 - q.x0 < hi * 1.3 && q.n > lo * lo * 0.25);
    c = c.sort((p, q) => q.n - p.n).slice(0, MOST).map((q) => ({ ...q, parts: [q.id] }));
    for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) {
      const a = c[i], b = c[j], long = (q) => Math.max(q.y1 - q.y0, q.x1 - q.x0) + 1;
      // Close for their size, side by side or one above the other, and not making something
      // much longer. Otherwise a bit of the oval line gets joined to the symbol next to it.
      const shared = (from, to) => (Math.min(a[to], b[to]) - Math.max(a[from], b[from]) + 1) / (Math.min(a[to] - a[from], b[to] - b[from]) + 1);
      if (Math.max(shared('x0', 'x1'), shared('y0', 'y1')) < 0.4) continue;
      const gap = Math.min(long(a), long(b)) * 0.25 + 1;
      if (Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1) >= gap || Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1) >= gap) continue;
      const m = { x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), y0: Math.min(a.y0, b.y0), y1: Math.max(a.y1, b.y1), parts: [...a.parts, ...b.parts] };
      if (m.y1 - m.y0 >= hi || m.x1 - m.x0 >= hi * 1.4 || long(m) > 2.1 * Math.max(long(a), long(b))) continue;
      c[i] = m; c.splice(j, 1); j = i; // look again, as the joined shape reaches further
    }
    const out = [];
    for (const b of c) {
      const s = b.size = b.y1 - b.y0;
      if (s < lo * 1.5) continue;
      // How far to the card's border, as a share of the symbol's height.
      const border = (dx, dy) => {
        const far = [];
        for (const f of [0.3, 0.5, 0.7]) for (let d = 2; d < s * 1.1; d++) {
          const X = Math.round((dx ? b.x0 : b.x0 + (b.x1 - b.x0) * f) + dx * d), Y = Math.round((dy ? b.y0 : b.y0 + s * f) + dy * d);
          if (X < 0 || Y < 0) break;
          const id = ids[Y * w + X];
          if (!id || b.parts.includes(id)) continue;
          if (all[id].y1 - all[id].y0 > s * 1.5) far.push(d / s);
          break;
        }
        return far.length < 2 ? 9 : Math.min(...far);
      };
      const left = border(-1, 0), up = border(0, -1);
      if (left > 0.46 || up > 0.42 || up < 0.08) continue;
      // This card's own white, from its border. A screen or a window elsewhere in the
      // picture can be a very different white.
      const edge = [[], [], []];
      for (let t = 0; t < s; t += 2) for (let d = 1; d < s * 0.2; d += 2) for (const [X, Y] of [[b.x0 - left * s - d, b.y0 + t], [b.x0 + t * 0.7, b.y0 - up * s - d]]) {
        const i = Math.round(Y) * w + Math.round(X);
        if (X >= 1 && Y >= 1 && mask[i]) for (let j = 0; j < 3; j++) edge[j].push(rgb[i * 3 + j]);
      }
      const own = edge.map((v) => Math.max(20, middle(v) || 225));
      const hues = []; let ink = 0, n = 0;
      for (let y = Math.max(0, Math.round(b.y0 - up * s * 0.7)); y < Math.min(h, b.y1 + s * 0.45); y += 2) for (let x = Math.max(0, Math.round(b.x0 - left * s * 0.7)); x < Math.min(w, b.x1 + s * 0.13); x += 2) {
        const i = y * w + x, r = rgb[i * 3] / own[0], g = rgb[i * 3 + 1] / own[1], u = rgb[i * 3 + 2] / own[2], m = Math.max(r, g, u);
        n++;
        if (m < 0.33) ink++; else if (white[i] < 0.5 && m - Math.min(r, g, u) > 0.45 * m) hues.push(hueOf(r, g, u));
      }
      out.push({ ...b, x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, ink: ink / n, tint: hues.length / n, kinds: 'rygb'.split('').filter((k) => hues.filter((u) => colour(u) === k).length > n * 0.02).length, hue: middle(hues) });
    }
    return { P, list: out };
  }

  // Each card: { card, color, x, y, size, score, sure }. `card` is null when a corner is
  // there but can't be named, usually because another card covers part of it.
  function read(img, known) {
    const { P, list } = find(img), usual = middle(list.map((b) => b.size)) || 0, cards = [];
    for (const b of list) {
      const small = b.size < usual * 0.7, at = { x: b.x, y: b.y, size: b.size * 2.6 };
      if (b.size < usual * 0.3 || b.size > usual * 1.9) continue;
      if (b.ink > 0.35) {
        // Wilds are the only cards with black corners. The plain one has all four colours in it.
        const name = b.kinds > 1 && b.tint > 0.1 ? 'W' : b.tint < 0.05 ? 'F' : null, ok = name === 'F' || (name && !small);
        cards.push({ card: ok ? 'w' + name : null, color: 'w', score: ok ? 1 : 0, sure: ok ? 1 : 0, ...at });
        continue;
      }
      if (b.tint < 0.25) continue;
      const best = {};
      for (const t of TURNS) { const g = grid(P, b, t); for (const [s, k] of known) best[s] = Math.max(best[s] ?? -1, alike(g, k)); }
      const [[s, score], next] = Object.entries(best).sort((p, q) => q[1] - p[1]), sure = score - (next ? next[1] : 0), color = colour(b.hue);
      cards.push({ card: score > 0.8 && sure > 0.08 ? color + s : null, color, score, sure, ...at });
    }
    return cards;
  }

  // The cards in reading order: top row first, each from left to right.
  function rows(cards) {
    const out = [];
    for (const c of [...cards].sort((p, q) => p.y - q.y)) {
      const row = out.at(-1);
      if (row && c.y - row.at(-1).y < c.size * 0.55) row.push(c); else out.push([c]);
    }
    return out.map((row) => row.sort((p, q) => p.x - q.x));
  }

  // Reads a picture that may be on its side. look(turn) gives it turned clockwise by that
  // many quarters. A symbol only counts with a border to its left and above, so the right
  // way up is the one that names the most cards.
  function upright(look, known, turn = 0, search = true) {
    const named = (list) => list.filter((c) => c.card).length;
    let best = { turn, cards: read(look(turn), known) };
    if (search) for (let t = 1; t < 4; t++) {
      const next = (turn + t) % 4, cards = read(look(next), known);
      if (named(cards) > named(best.cards)) best = { turn: next, cards };
    }
    return best;
  }

  const api = { read, rows, upright, find, grid, alike, N };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CardCorners = api;
})(typeof self !== 'undefined' ? self : this);
