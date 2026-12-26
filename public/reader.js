// Finds and names cards in a picture taken from above. No network, no libraries.
//
// How it works: every coloured card has a big tilted oval of solid colour.
// 1. Give each pixel a class: red, yellow or green, blue, black, white or other.
// 2. Join touching pixels of one colour, and keep the shapes that are ovals.
//    The oval gives the card's place, size, tilt and colour.
// 3. Look at the white symbol inside the oval and compare it, both ways up,
//    with the known symbols.
// Wild cards have black corners instead: two matching black shapes make a card.
(function (root) {
  const N = 32; // symbols are compared on an N x N grid laid over the oval
  const ENOUGH = 0.83; // how alike a symbol must be to be named. A 3 and an 8 are 0.82 alike.
  const COLORS = ['', 'r', 'y', 'g', 'b'];

  function classify(r, g, b) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (max < 75) return 5;
    if (d > 0.42 * max && max > 70) {
      let h = max === r ? ((g - b) / d) * 60 : max === g ? 120 + ((b - r) / d) * 60 : 240 + ((r - g) / d) * 60;
      if (h < 0) h += 360;
      // Yellow and green count as one for now. Room light can shift one to the other,
      // so tint() tells them apart once the card's own white is known.
      return h < 22 || h > 335 ? 1 : h < 170 ? 2 : h >= 180 && h < 270 ? 4 : 0;
    }
    return max > 110 && d < 0.3 * max ? 6 : 0;
  }

  // Joined-up areas of one class, with their holes filled in for measuring.
  function shapes(cls, w, h, smallest) {
    const seen = new Uint8Array(w * h), stack = new Int32Array(w * h), out = [];
    for (let s = 0; s < w * h; s++) {
      const c = cls[s];
      if (seen[s] || c < 1 || c > 5) continue;
      let top = 0, n = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
      const px = [];
      stack[top++] = s; seen[s] = 1;
      while (top) {
        const p = stack[--top], x = p % w, y = (p / w) | 0;
        px.push(p); n++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && !seen[p - 1] && cls[p - 1] === c) { seen[p - 1] = 1; stack[top++] = p - 1; }
        if (x < w - 1 && !seen[p + 1] && cls[p + 1] === c) { seen[p + 1] = 1; stack[top++] = p + 1; }
        if (y > 0 && !seen[p - w] && cls[p - w] === c) { seen[p - w] = 1; stack[top++] = p - w; }
        if (y < h - 1 && !seen[p + w] && cls[p + w] === c) { seen[p + w] = 1; stack[top++] = p + w; }
      }
      if (n < smallest) continue;
      out.push(measure(px, c, w, x0, y0, x1, y1));
    }
    return out;
  }

  function measure(px, c, w, x0, y0, x1, y1) {
    const bw = x1 - x0 + 3, bh = y1 - y0 + 3, m = new Uint8Array(bw * bh);
    for (const p of px) m[(((p / w) | 0) - y0 + 1) * bw + (p % w) - x0 + 1] = 1;
    const q = [0]; m[0] = 2; // flood the outside; whatever is left is the shape and its holes
    while (q.length) {
      const p = q.pop(), x = p % bw;
      if (x > 0 && !m[p - 1]) { m[p - 1] = 2; q.push(p - 1); }
      if (x < bw - 1 && !m[p + 1]) { m[p + 1] = 2; q.push(p + 1); }
      if (p >= bw && !m[p - bw]) { m[p - bw] = 2; q.push(p - bw); }
      if (p < bw * (bh - 1) && !m[p + bw]) { m[p + bw] = 2; q.push(p + bw); }
    }
    let n = 0, sx = 0, sy = 0, xx = 0, yy = 0, xy = 0;
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (m[y * bw + x] !== 2) {
      n++; sx += x; sy += y; xx += x * x; yy += y * y; xy += x * y;
    }
    const mx = sx / n, my = sy / n;
    xx = xx / n - mx * mx; yy = yy / n - my * my; xy = xy / n - mx * my;
    const mid = (xx + yy) / 2, r = Math.hypot((xx - yy) / 2, xy);
    const a = 2 * Math.sqrt(mid + r), b = 2 * Math.sqrt(Math.max(mid - r, 0.01));
    const angle = Math.atan2(2 * xy, xx - yy) / 2, cos = Math.cos(angle), sin = Math.sin(angle);
    let miss = 0; // how far the shape is from a perfect oval of the same size
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const u = ((x - mx) * cos + (y - my) * sin) / a, v = ((y - my) * cos - (x - mx) * sin) / b;
      if ((u * u + v * v <= 1) !== (m[y * bw + x] !== 2)) miss++;
    }
    return { c, n, solid: px.length / n, x: mx + x0 - 1, y: my + y0 - 1, a, b, angle, miss: miss / n };
  }

  // The card's colour, compared with the white ring round its own oval, so warm or
  // dim light doesn't matter. Returns 1 to 4: red, yellow, green, blue.
  function tint(img, o) {
    const { width: w, height: h, data } = img, k = data.length / (w * h), cos = Math.cos(o.angle), sin = Math.sin(o.angle), ink = [], white = [];
    const at = (t, d) => {
      const u = Math.cos(t) * o.a * d, v = Math.sin(t) * o.b * d, x = Math.round(o.x + u * cos - v * sin), y = Math.round(o.y + u * sin + v * cos);
      const p = (Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))) * k;
      return [data[p], data[p + 1], data[p + 2]];
    };
    for (let i = 0; i < 48; i++) {
      const t = i / 48 * 2 * Math.PI;
      ink.push(at(t, 0.88));
      let best = [0, 0, 0];
      for (let d = 1; d < 1.2; d += 0.02) { const q = at(t, d); if (Math.min(...q) > Math.min(...best)) best = q; }
      white.push(best);
    }
    const middle = (list, c) => list.map((q) => q[c]).sort((p, q) => p - q)[list.length >> 1];
    const [r, g, b] = [0, 1, 2].map((c) => middle(ink, c) / Math.max(1, middle(white, c)));
    const max = Math.max(r, g, b), d = max - Math.min(r, g, b) || 1;
    let hue = max === r ? ((g - b) / d) * 60 : max === g ? 120 + ((b - r) / d) * 60 : 240 + ((r - g) / d) * 60;
    if (hue < 0) hue += 360;
    o.hue = hue;
    return hue < 28 || hue > 320 ? 1 : hue < 62 ? 2 : hue < 165 ? 3 : 4;
  }

  // How much of a round patch is green or blue. White is taken from a wider patch,
  // which takes in the card's border, so warm light doesn't matter.
  function coolness(img, x, y, r) {
    const { width: w, height: h, data } = img, k = data.length / (w * h), dots = [], wide = [], step = r / 20;
    for (let v = -2 * r; v <= 2 * r; v += step) for (let u = -2 * r; u <= 2 * r; u += step) {
      const X = Math.round(x + u), Y = Math.round(y + v);
      if (X < 1 || Y < 1 || X >= w - 1 || Y >= h - 1) continue;
      const p = (Y * w + X) * k, dot = [0, 0, 0]; // averaged with its neighbours, to hide speckle
      for (const q of [p, p - k, p + k, p - w * k, p + w * k]) for (let c = 0; c < 3; c++) dot[c] += data[q + c] / 5;
      wide.push(dot);
      if (u * u + v * v <= r * r) dots.push(dot);
    }
    const white = wide.sort((p, q) => Math.min(...q) - Math.min(...p))[(wide.length * 0.05) | 0] || [255, 255, 255];
    const cool = dots.filter((d) => {
      const [r, g, b] = d.map((q, c) => q / Math.max(1, white[c])), max = Math.max(r, g, b), n = max - Math.min(r, g, b);
      if (max < 0.2 || n < 0.35 * max) return false;
      return max === b || (max === g && (r - b) / n < 0.85);
    });
    return cool.length / (dots.length || 1);
  }

  // The white symbol inside an oval, as N x N numbers from 0 to 1.
  function symbol(img, o) {
    const { width: w, height: h, data } = img, k = data.length / (w * h);
    const cos = Math.cos(o.angle), sin = Math.sin(o.angle), g = new Float32Array(N * N), light = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const u = ((i + 0.5) / N * 2 - 1) * 0.72 * o.a, v = ((j + 0.5) / N * 2 - 1) * 0.86 * o.b;
      const x = o.x + u * cos - v * sin, y = o.y + u * sin + v * cos;
      const xi = Math.max(0, Math.min(w - 2, Math.floor(x))), yi = Math.max(0, Math.min(h - 2, Math.floor(y)));
      const fx = Math.max(0, Math.min(1, x - xi)), fy = Math.max(0, Math.min(1, y - yi));
      const low = (X, Y) => { const p = (Y * w + X) * k; return Math.min(data[p], data[p + 1], data[p + 2]); };
      const t = (low(xi, yi) * (1 - fx) + low(xi + 1, yi) * fx) * (1 - fy) + (low(xi, yi + 1) * (1 - fx) + low(xi + 1, yi + 1) * fx) * fy;
      g[j * N + i] = t; light.push(t);
    }
    light.sort((p, q) => p - q);
    const lo = light[(light.length * 0.1) | 0], hi = light[(light.length * 0.97) | 0];
    for (let i = 0; i < g.length; i++) g[i] = Math.max(0, Math.min(1, (g[i] - lo) / (hi - lo || 1)));
    return g;
  }

  // Likeness from -1 to 1, allowing the symbol to sit a square or two off.
  function alike(g, t, flip) {
    let best = -1;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
      for (let j = 2; j < N - 2; j++) for (let i = 2; i < N - 2; i++) {
        const p = flip ? g[(N - 1 - j) * N + N - 1 - i] : g[j * N + i], q = t[(j + dy) * N + i + dx];
        n++; a += p; b += q; aa += p * p; bb += q * q; ab += p * q;
      }
      const s = (n * ab - a * b) / Math.sqrt((n * aa - a * a) * (n * bb - b * b) || 1);
      if (s > best) best = s;
    }
    return best;
  }

  // Each card: { card, x, y, size, score, sure }. `card` is null when a card is
  // there but its symbol can't be named. `known` is a list of [symbol, grid].
  function read(img, known, opts = {}) {
    const { width: w, height: h, data } = img, k = data.length / (w * h), cls = new Uint8Array(w * h);
    // What does white look like in this picture? Take its palest spots, such as the card
    // borders, and scale red, green and blue so those come out white.
    const spots = [];
    for (let i = 0; i < w * h; i += 13) spots.push(i * k);
    const least = (p) => Math.min(data[p], data[p + 1], data[p + 2]), tally = new Uint32Array(256);
    for (const p of spots) tally[least(p)]++;
    let cut = 255;
    for (let left = spots.length * 0.05; cut > 20 && (left -= tally[cut]) > 0;) cut--;
    const palest = spots.filter((p) => least(p) >= cut);
    const gain = [0, 1, 2].map((c) => 225 / Math.max(40, palest.reduce((t, p) => t + data[p + c], 0) / (palest.length || 1)));
    // Average each pixel with its neighbours, which hides the speckle cameras add in low light.
    const mix = (i, c) => Math.min(255, (data[i * k + c] * 2 + data[(i - 1) * k + c] + data[(i + 1) * k + c] + data[(i - w) * k + c] + data[(i + w) * k + c]) / 6 * gain[c]);
    // In warm or dim light the thin white ring round an oval looks yellow too, and the
    // oval would melt into the rest of the card. So also look for lines that are paler
    // than what is right beside them. "Pale" is the weakest of red, green and blue.
    const pale = new Uint8Array(w * h), sums = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) for (let x = 0, row = 0; x < w; x++) {
      const i = y * w + x, p = i * k;
      row += pale[i] = Math.min(255, data[p] * gain[0], data[p + 1] * gain[1], data[p + 2] * gain[2]);
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row;
    }
    const near = opts.near || 6;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, r = mix(i, 0), g = mix(i, 1), b = mix(i, 2), c = classify(r, g, b);
      cls[i] = c;
      if (c < 1 || c > 4) continue;
      const x0 = Math.max(0, x - near), x1 = Math.min(w, x + near + 1), y0 = Math.max(0, y - near), y1 = Math.min(h, y + near + 1);
      const mean = (sums[y1 * (w + 1) + x1] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0] + sums[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
      if (pale[i] - mean > (opts.ring || 0.06) * Math.max(r, g, b)) cls[i] = 0;
    }
    const all = shapes(cls, w, h, opts.smallest || 150), cards = [];

    const dark = all.filter((s) => s.c === 5 && s.solid > 0.5);
    for (let i = 0; i < dark.length; i++) for (let j = i + 1; j < dark.length; j++) {
      const p = dark[i], q = dark[j], far = Math.hypot(p.x - q.x, p.y - q.y);
      const ratio = far / Math.sqrt((p.n + q.n) / 2);
      if (Math.max(p.n, q.n) > 1.35 * Math.min(p.n, q.n) || ratio < 1.9 || ratio > 2.9) continue;
      const turn = Math.abs(Math.sin(p.angle - q.angle)), stretch = (p.a / p.b) / (q.a / q.b);
      if (turn > 0.3 || stretch > 1.4 || stretch < 0.7) continue;
      const x = (p.x + q.x) / 2, y = (p.y + q.y) / 2, seen = {};
      for (let dy = -0.3; dy <= 0.3; dy += 0.02) for (let dx = -0.3; dx <= 0.3; dx += 0.02) {
        const c = cls[Math.round(y + dy * far) * w + Math.round(x + dx * far)]; seen[c] = (seen[c] || 0) + 1;
      }
      const hues = [1, 2, 4].filter((c) => (seen[c] || 0) > 5).length;
      if (hues < 2) continue;
      // The plain wild has a thick black band behind its name. The +4's middle is mostly white and colour.
      const black = (seen[5] || 0) / 961, white = (seen[6] || 0) / 961;
      // The back of a card also has black corners, but only red and yellow between them.
      const cool = coolness(img, x, y, far * 0.42);
      cards.push({ card: cool < 0.035 ? 'back' : black > white ? 'wW' : 'wF', x, y, size: far * 1.45, score: 1, sure: 1, cool });
    }

    for (const o of all) {
      if (o.c > 4 || o.miss > 0.09 || o.a / o.b < 1.5 || o.a / o.b > 2.7) continue;
      if (cards.some((c) => Math.hypot(c.x - o.x, c.y - o.y) < c.size * 0.45)) continue;
      const g = symbol(img, o), color = COLORS[tint(img, o)], best = {};
      for (const [name, t] of known) best[name] = Math.max(best[name] ?? -1, alike(g, t, false), alike(g, t, true));
      const rank = Object.entries(best).sort((p, q) => q[1] - p[1]);
      const [name, score] = rank[0] || [null, 0], sure = score - (rank[1] ? rank[1][1] : 0);
      const ok = score > ENOUGH && sure > 0.04;
      // An unnamed piece with black all round it is part of a card's back or of a wild.
      if (!ok) {
        let black = 0;
        for (let i = 0; i < 48; i++) {
          const t = i / 48 * 2 * Math.PI, X = Math.round(o.x + Math.cos(t) * o.a * 1.25), Y = Math.round(o.y + Math.sin(t) * o.a * 1.25);
          if (X >= 0 && Y >= 0 && X < w && Y < h && cls[Y * w + X] === 5) black++;
        }
        if (black > 14) continue;
      }
      cards.push({ card: ok ? color + name : null, color, guess: name, x: o.x, y: o.y, size: o.a * 2.1, score, sure, oval: o, grid: g });
    }
    // Drop coloured specks: unlike any symbol, and far smaller than the real cards.
    const largest = Math.max(0, ...cards.map((c) => c.size));
    for (let i = cards.length; i--;) if (cards[i].score < 0.4 && cards[i].size < largest / 2) cards.splice(i, 1);
    // Drop ovals found inside a bigger card, such as the holes in an 8.
    return cards.filter((c) => c.card !== 'back' && !cards.some((d) => d !== c && d.size > c.size * 1.5 && Math.hypot(c.x - d.x, c.y - d.y) < d.size / 2));
  }

  const api = { read, classify, symbol, alike, N, ENOUGH };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CardReader = api;
})(typeof self !== 'undefined' ? self : this);
