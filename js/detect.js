'use strict';
// Hold detection: HSV color match -> morphological cleanup -> connected components -> traced outlines.
// All returned coordinates are normalized to 0..1 of image width/height.
const Detect = (() => {
  const WORK = 640; // long side of working resolution

  function prepare(img) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const s = WORK / Math.max(iw, ih);
    const W = Math.max(1, Math.round(iw * s)), H = Math.max(1, Math.round(ih * s));
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, W, H);
    const d = g.getImageData(0, 0, W, H).data;
    const N = W * H, hh = new Float32Array(N), ss = new Float32Array(N), vv = new Float32Array(N);
    for (let i = 0, j = 0; i < N; i++, j += 4) {
      const [h, sa, v] = rgbToHsv(d[j], d[j + 1], d[j + 2]);
      hh[i] = h; ss[i] = sa; vv[i] = v;
    }
    // illumination estimate: large box blur of V via integral image; rv = v relative to local wall brightness
    // Two passes: plain mean, then mean of only the pixels close to it (ignores holds, bolts, shadows).
    const R = Math.max(8, Math.round(Math.max(W, H) / 10));
    const integral = val => {
      const I = new Float64Array((W + 1) * (H + 1));
      for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += val(y * W + x); I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + row; } }
      return I;
    };
    const boxSum = (I, x, y) => {
      const xa = Math.max(0, x - R), xb = Math.min(W, x + R + 1), ya = Math.max(0, y - R), yb = Math.min(H, y + R + 1);
      return I[yb * (W + 1) + xb] - I[ya * (W + 1) + xb] - I[yb * (W + 1) + xa] + I[ya * (W + 1) + xa];
    };
    const I1 = integral(i => vv[i]), I0 = integral(() => 1), m1 = new Float32Array(N);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) m1[y * W + x] = boxSum(I1, x, y) / boxSum(I0, x, y);
    const keep = i => (Math.abs(vv[i] / Math.max(0.03, m1[i]) - 1) < 0.2 && ss[i] < 0.3 ? 1 : 0);
    const IW = integral(keep), IV = integral(i => keep(i) * vv[i]);
    const rv = new Float32Array(N);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, w = boxSum(IW, x, y);
      const ill = w > 20 ? boxSum(IV, x, y) / w : m1[i];
      rv[i] = vv[i] / Math.max(0.03, ill);
    }
    return { W, H, h: hh, s: ss, v: vv, rv, rgb: d };
  }

  // Average color around a normalized point; hue averaged as a vector.
  function sample(ctx, nx, ny, rad = 3) {
    const { W, H } = ctx;
    const px = Math.round(nx * (W - 1)), py = Math.round(ny * (H - 1));
    let hx = 0, hy = 0, s = 0, v = 0, rv = 0, n = 0;
    for (let y = py - rad; y <= py + rad; y++) for (let x = px - rad; x <= px + rad; x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const i = y * W + x, a = ctx.h[i] * Math.PI / 180;
      hx += Math.cos(a) * ctx.s[i]; hy += Math.sin(a) * ctx.s[i]; s += ctx.s[i]; v += ctx.v[i]; rv += ctx.rv[i]; n++;
    }
    let h = Math.atan2(hy, hx) * 180 / Math.PI; if (h < 0) h += 360;
    return { h: Math.round(h * 10) / 10, s: +(s / n).toFixed(3), v: +(v / n).toFixed(3), rv: +(rv / n).toFixed(3) };
  }

  const hueDiff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

  // loose = the relaxed test used only to grow a hold outward from pixels that passed the strict test
  // (catches the parts of a hold that are shaded, tinted, dirty or highlighted).
  function matcher(sm, t, loose = false) {
    if (sm.s >= 0.2 && sm.v >= 0.18) {
      const L = loose ? 0.6 : 1;
      const hueTol = (6 + 18 * t) / L, sMin = Math.max(0.1, sm.s * (0.55 - 0.3 * t) * L), vMin = Math.max(0.08, sm.v * (0.45 - 0.25 * t) * L);
      const hueOk = (h, s, v) => s >= sMin && v >= vMin && hueDiff(h, sm.h) <= hueTol;
      // a pale tinted hold (cream, beige, pastel) brighter than the wall: its untinted parts belong to it too
      if (loose && sm.s < 0.5 && sm.rv != null && sm.rv >= 1.15) {
        const thr = 1 + (sm.rv - 1) * 0.45;
        return (h, s, v, rv) => hueOk(h, s, v) || (s <= 0.22 && rv >= thr);
      }
      return hueOk;
    }
    const sMax = Math.max(0.16, sm.s + 0.06 + 0.1 * t) + (loose ? 0.25 : 0);
    if (sm.rv == null) { const vTol = (0.07 + 0.16 * t) * (loose ? 1.6 : 1); return (h, s, v) => s <= sMax && Math.abs(v - sm.v) <= vTol; }
    // Brighter than the wall (white) or darker (black): match one-sidedly relative to local wall brightness.
    const k = (0.6 - 0.35 * t) * (loose ? 0.55 : 1);
    if (sm.rv >= 1.08) { const thr = 1 + (sm.rv - 1) * k; return (h, s, v, rv) => s <= sMax && rv >= thr; }
    if (sm.rv <= 0.92) { const thr = 1 - (1 - sm.rv) * k; return (h, s, v, rv) => s <= sMax + 0.1 && rv <= thr; }
    const rTol = (0.04 + 0.08 * t) * (loose ? 1.6 : 1);
    return (h, s, v, rv) => s <= sMax && Math.abs(rv - sm.rv) <= rTol;
  }

  function colorMask(ctx, sm, t, loose = false) {
    const N = ctx.W * ctx.H, m = new Uint8Array(N), f = matcher(sm, t, loose);
    for (let i = 0; i < N; i++) m[i] = f(ctx.h[i], ctx.s[i], ctx.v[i], ctx.rv[i]) ? 1 : 0;
    return m;
  }

  // 3x3 square erosion/dilation, separable.
  function morph(m, W, H, dilate) {
    const tmp = new Uint8Array(m.length), out = new Uint8Array(m.length);
    const pick = dilate ? (a, b, c) => a | b | c : (a, b, c) => a & b & c;
    for (let y = 0; y < H; y++) {
      const r = y * W;
      for (let x = 0; x < W; x++) {
        const c = m[r + x];
        tmp[r + x] = pick(x > 0 ? m[r + x - 1] : c, c, x < W - 1 ? m[r + x + 1] : c);
      }
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, c = tmp[i];
      out[i] = pick(y > 0 ? tmp[i - W] : c, c, y < H - 1 ? tmp[i + W] : c);
    }
    return out;
  }
  function cleanup(m, W, H) {
    let r = morph(morph(m, W, H, false), W, H, true);              // open: drop speckles
    r = morph(morph(r, W, H, true), W, H, true);                    // close: fill gaps
    r = morph(morph(r, W, H, false), W, H, false);
    return r;
  }

  function components(m, W, H) {
    const lab = new Int32Array(W * H), comps = [], stack = new Int32Array(W * H);
    let next = 0;
    for (let i = 0; i < m.length; i++) {
      if (!m[i] || lab[i]) continue;
      next++;
      let sp = 0, area = 0, sx = 0, sy = 0, x0 = W, y0 = H, x1 = 0, y1 = 0, first = i;
      stack[sp++] = i; lab[i] = next;
      while (sp) {
        const p = stack[--sp], x = p % W, y = (p - x) / W;
        area++; sx += x; sy += y;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (p < first) first = p;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const q = ny * W + nx;
          if (m[q] && !lab[q]) { lab[q] = next; stack[sp++] = q; }
        }
      }
      comps.push({ label: next, area, cx: sx / area, cy: sy / area, x0, y0, x1, y1, first });
    }
    return { lab, comps };
  }

  // Moore-neighbour boundary trace of the region where inside(i) is true, starting at its first raster pixel.
  const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  function trace(inside, W, H, start) {
    const sx = start % W, sy = (start - sx) / W;
    const isIn = (x, y) => x >= 0 && y >= 0 && x < W && y < H && inside(y * W + x);
    const pts = [[sx, sy]];
    let x = sx, y = sy, back = 4, firstMove = -1;
    for (let guard = 0; guard < 20000; guard++) {
      let moved = -1;
      for (let k = 1; k <= 8; k++) {
        const d = (back + k) % 8;
        if (isIn(x + DIRS[d][0], y + DIRS[d][1])) { moved = d; break; }
      }
      if (moved < 0) break; // single pixel
      if (guard === 0) firstMove = moved;
      else if (x === sx && y === sy && moved === firstMove) break; // Jacob's stopping criterion
      const prevBg = (moved + 7) % 8; // last background cell checked
      const bx = x + DIRS[prevBg][0], by = y + DIRS[prevBg][1];
      x += DIRS[moved][0]; y += DIRS[moved][1];
      back = DIRS.findIndex(([dx, dy]) => dx === bx - x && dy === by - y);
      if (back < 0) back = (moved + 4) % 8;
      if (!(x === sx && y === sy)) pts.push([x, y]);
    }
    return pts;
  }

  // Smooth + subsample a pixel contour, normalize to 0..1.
  function outline(pts, W, H, maxPts = 40) {
    const n = pts.length;
    if (n < 3) {
      const [x, y] = pts[0];
      return circlePts(x + 0.5, y + 0.5, 2, W, H);
    }
    const k = Math.max(1, Math.round(n / 120)), win = Math.max(1, Math.min(4, Math.floor(n / 10)));
    const sm = [];
    for (let i = 0; i < n; i += k) {
      let ax = 0, ay = 0;
      for (let j = -win; j <= win; j++) { const p = pts[(i + j + n) % n]; ax += p[0]; ay += p[1]; }
      sm.push([(ax / (2 * win + 1) + 0.5), (ay / (2 * win + 1) + 0.5)]);
    }
    const step = Math.max(1, Math.ceil(sm.length / maxPts));
    const out = [];
    for (let i = 0; i < sm.length; i += step) out.push([+(sm[i][0] / W).toFixed(4), +(sm[i][1] / H).toFixed(4)]);
    return out;
  }
  function circlePts(cx, cy, r, W, H, n = 16) {
    const out = [];
    for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; out.push([+((cx + Math.cos(a) * r) / W).toFixed(4), +((cy + Math.sin(a) * r) / H).toFixed(4)]); }
    return out;
  }

  function holdFrom(comp, lab, W, H) {
    const pts = trace(i => lab[i] === comp.label, W, H, comp.first);
    return {
      id: uid(), pts: outline(pts, W, H),
      cx: +(comp.cx / W).toFixed(4), cy: +(comp.cy / H).toFixed(4),
      area: +(comp.area / (W * H)).toFixed(6),
    };
  }

  const MIN_AREA = 0.00012, MAX_AREA = 0.035;

  // Hysteresis: grow each strict-match blob into neighbouring loose-match pixels, at most ~0.8·√area steps
  // away, so a hold whose colour varies across it is outlined whole. Then close small gaps and fill holes.
  function grow(strict, loose, W, H) {
    const N = W * H, { lab, comps } = components(strict, W, H);
    const out = new Uint8Array(N), dist = new Int32Array(N).fill(-1);
    let queue = new Int32Array(1024), qn = 0;
    const push = p => { if (qn === queue.length) { const q2 = new Int32Array(qn * 2); q2.set(queue); queue = q2; } queue[qn++] = p; };
    for (const c of comps) {
      const a = c.area / N;
      if (a > MAX_AREA) { for (let i = c.first; i < N; i++) if (lab[i] === c.label) out[i] = 1; continue; } // walls/volumes: keep as-is (dropped later)
      const D = Math.max(5, Math.round(0.8 * Math.sqrt(c.area)));
      qn = 0;
      for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) { const i = y * W + x; if (lab[i] === c.label) { out[i] = 1; dist[i] = 0; push(i); } }
      if (a < MIN_AREA * 0.3) continue; // specks don't grow
      const seeds = qn, cap = seeds * 3;
      for (let k = 0; k < qn && qn <= cap; k++) {
        const p = queue[k], d = dist[p], x = p % W, y = (p - x) / W;
        if (d >= D) continue;
        if (x > 0) tryAdd(p - 1, d); if (x < W - 1) tryAdd(p + 1, d); if (y > 0) tryAdd(p - W, d); if (y < H - 1) tryAdd(p + W, d);
      }
      // grew to more than 3x: it's leaking into a wall/volume of similar colour, so keep the strict shape
      if (qn > cap) for (let k = seeds; k < qn; k++) out[queue[k]] = 0;
    }
    function tryAdd(q, d) { if (out[q] || !loose[q] || strict[q]) return; out[q] = 1; dist[q] = d + 1; push(q); }
    let r = morph(morph(out, W, H, true), W, H, false); // close 1px gaps
    return fillHoles(r, W, H);
  }
  // fill enclosed background (chalk spots, bolt holes) so outlines and areas cover the whole hold
  function fillHoles(m, W, H) {
    const N = W * H, bg = new Uint8Array(N), st = [];
    for (let x = 0; x < W; x++) { st.push(x, (H - 1) * W + x); }
    for (let y = 0; y < H; y++) { st.push(y * W, y * W + W - 1); }
    while (st.length) {
      const p = st.pop(); if (m[p] || bg[p]) continue; bg[p] = 1;
      const x = p % W;
      if (x > 0) st.push(p - 1); if (x < W - 1) st.push(p + 1); if (p >= W) st.push(p - W); if (p < N - W) st.push(p + W);
    }
    const out = new Uint8Array(N); for (let i = 0; i < N; i++) out[i] = bg[i] ? 0 : 1;
    return out;
  }

  function findHolds(ctx, sm, t = 0.5) {
    const { W, H } = ctx;
    const mask = grow(cleanup(colorMask(ctx, sm, t), W, H), colorMask(ctx, sm, t, true), W, H);
    const { lab, comps } = components(mask, W, H);
    ctx.last = { lab, comps };
    const N = W * H, holds = [];
    for (const c of comps) {
      const a = c.area / N;
      if (a < MIN_AREA || a > MAX_AREA) continue;
      const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
      if (c.area / (bw * bh) < 0.18) continue; // stringy noise (tape lines, edges)
      holds.push(holdFrom(c, lab, W, H));
    }
    return holds;
  }

  // Add a hold at a normalized tap point: use a nearby color-mask component, else region-grow, else a circle.
  function growAt(ctx, nx, ny, sm, t = 0.5) {
    const { W, H } = ctx, N = W * H;
    const px = clamp(Math.round(nx * (W - 1)), 0, W - 1), py = clamp(Math.round(ny * (H - 1)), 0, H - 1);
    if (ctx.last) {
      const { lab, comps } = ctx.last;
      for (let r = 0; r <= 6; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const x = px + dx, y = py + dy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const L = lab[y * W + x];
        if (L) { const c = comps[L - 1]; if (c.area / N <= 0.06) return holdFrom(c, lab, W, H); }
      }
    }
    // region grow from tapped color
    const seed = sample(ctx, nx, ny, 1);
    const chroma = seed.s >= 0.2 && seed.v >= 0.18;
    const ok = i => chroma
      ? hueDiff(ctx.h[i], seed.h) <= 14 && ctx.s[i] >= seed.s * 0.5 && ctx.v[i] >= seed.v * 0.4
      : ctx.s[i] <= seed.s + 0.1 && Math.abs(ctx.rv[i] - seed.rv) <= 0.12 * Math.max(0.6, seed.rv);
    const reg = new Uint8Array(N), stack = [py * W + px];
    const maxR = 0.08 * Math.max(W, H), lim = 0.03 * N;
    let area = 0, sx = 0, sy = 0, first = py * W + px, leaked = false;
    reg[first] = 1;
    while (stack.length) {
      const p = stack.pop(), x = p % W, y = (p - x) / W;
      area++; sx += x; sy += y; if (p < first) first = p;
      if (area > lim) { leaked = true; break; }
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const X = x + dx, Y = y + dy;
        if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        const q = Y * W + X;
        if (reg[q] || Math.hypot(X - px, Y - py) > maxR || !ok(q)) continue;
        reg[q] = 1; stack.push(q);
      }
    }
    const minPx = Math.max(12, MIN_AREA * N * 0.5);
    if (!leaked && area >= minPx) {
      const clean = cleanup(reg, W, H);
      if (clean[py * W + px] || clean.some(Boolean)) {
        const { lab, comps } = components(clean, W, H);
        let best = comps.find(c => lab[py * W + px] === c.label) || comps.sort((a, b) => b.area - a.area)[0];
        if (best && best.area >= minPx) return holdFrom(best, lab, W, H);
      }
    }
    const r = 0.025 * Math.min(W, H);
    return { id: uid(), pts: circlePts(px + 0.5, py + 0.5, r, W, H), cx: +(nx).toFixed(4), cy: +(ny).toFixed(4), area: +((Math.PI * r * r) / N).toFixed(6), circle: true };
  }

  return { prepare, sample, findHolds, growAt, hueDiff };
})();
