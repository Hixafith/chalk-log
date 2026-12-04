'use strict';
// Hold detection: colour decides WHICH holds (HSV match -> cleanup -> components), edges decide WHERE each
// hold ends (marker-controlled watershed on the colour gradient), then the outline is traced.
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
    // CIE Lab: hue angle + chroma separate washed-out colours (olive green vs chalk vs pale mint) far better
    // than HSV hue, which gets noisy as saturation drops.
    const LL = new Float32Array(N), CC = new Float32Array(N), HAB = new Float32Array(N);
    for (let i = 0, j = 0; i < N; i++, j += 4) { const [l, a, b] = rgbToLab(d[j], d[j + 1], d[j + 2]); LL[i] = l; CC[i] = Math.hypot(a, b); HAB[i] = (Math.atan2(b, a) * 180 / Math.PI + 360) % 360; }
    return { W, H, h: hh, s: ss, v: vv, rv, rgb: d, L: LL, C: CC, hab: HAB };
  }
  const LIN = new Float32Array(256).map((_, v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  function rgbToLab(r, g, b) {
    r = LIN[r | 0]; g = LIN[g | 0]; b = LIN[b | 0];
    const f = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const X = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505), Y = f(0.2126 * r + 0.7152 * g + 0.0722 * b), Z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089);
    return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
  }

  // Average color around a normalized point; hue averaged as a vector.
  function sample(ctx, nx, ny, rad = 3) {
    const { W, H } = ctx;
    const px = Math.round(nx * (W - 1)), py = Math.round(ny * (H - 1));
    let hx = 0, hy = 0, s = 0, v = 0, rv = 0, n = 0, la = 0, lb = 0, ll = 0;
    for (let y = py - rad; y <= py + rad; y++) for (let x = px - rad; x <= px + rad; x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const i = y * W + x, a = ctx.h[i] * Math.PI / 180;
      hx += Math.cos(a) * ctx.s[i]; hy += Math.sin(a) * ctx.s[i]; s += ctx.s[i]; v += ctx.v[i]; rv += ctx.rv[i]; n++;
      const ha = ctx.hab[i] * Math.PI / 180; la += Math.cos(ha) * ctx.C[i]; lb += Math.sin(ha) * ctx.C[i]; ll += ctx.L[i];
    }
    let h = Math.atan2(hy, hx) * 180 / Math.PI; if (h < 0) h += 360;
    const hab = (Math.atan2(lb, la) * 180 / Math.PI + 360) % 360;
    return { h: Math.round(h * 10) / 10, s: +(s / n).toFixed(3), v: +(v / n).toFixed(3), rv: +(rv / n).toFixed(3),
      L: +(ll / n).toFixed(1), C: +(Math.hypot(la, lb) / n).toFixed(1), hab: +hab.toFixed(1) };
  }

  const hueDiff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

  // loose = the relaxed test used only to grow a hold outward from pixels that passed the strict test
  // (catches the parts of a hold that are shaded, tinted, dirty or highlighted).
  // Lab test for a coloured route (needs a sample with Lab values). Hue tolerance is wider for dull colours,
  // whose hue is noisy, and tighter for vivid ones (keeps purple off blue). Pixels much brighter than the
  // tapped colour relative to their local wall (pale mint, chalk-white, windows) are not this colour.
  function labMatcher(ctx, sm, t, loose) {
    const { C, hab, rv, L } = ctx;
    const hueTol = clamp(30 - 0.2 * sm.C, 12, 28) * (0.7 + 0.6 * t) * (loose ? 1.5 : 1);
    const cMin = Math.max(loose ? 6 : 9, sm.C * (0.75 - 0.3 * t) * (loose ? 0.6 : 1));
    const lMax = sm.L + (loose ? 22 : 12) + 6 * t; // much lighter = a paler colour (mint vs green), window, chalk
    const bMax = sm.rv * ((loose ? 1.7 : 1.25) + 0.3 * t), bMin = sm.rv * (loose ? 0.3 : 0.42);
    const ok = i => C[i] >= cMin && hueDiff(hab[i], sm.hab) <= hueTol && rv[i] <= bMax && rv[i] >= bMin && L[i] <= lMax;
    // a pale tinted hold (cream, beige, pastel) brighter than the wall: its untinted parts belong to it too
    if (loose && sm.C < 35 && sm.rv >= 1.15) { const thr = 1 + (sm.rv - 1) * 0.45; return i => ok(i) || (C[i] <= 10 && rv[i] >= thr); }
    return ok;
  }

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

  const LAB_CHROMA = 9; // samples at least this colourful use the Lab test; duller ones (white/black/grey) use brightness
  const isLabColour = sm => sm.C != null && sm.C >= LAB_CHROMA;
  function colorMask(ctx, sm, t, loose = false) {
    const N = ctx.W * ctx.H, m = new Uint8Array(N);
    if (isLabColour(sm)) { const f = labMatcher(ctx, sm, t, loose); for (let i = 0; i < N; i++) m[i] = f(i) ? 1 : 0; return m; }
    const f = matcher(sm, t, loose);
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

  // ---------- edges: colour decides WHICH holds, edges decide WHERE each hold ends ----------
  // Colour gradient magnitude (smoothed RGB, Sobel), 0..255. Cached on ctx.
  function gradient(ctx) {
    if (ctx.grad) return ctx.grad;
    const { W, H, rgb } = ctx, N = W * H;
    const ch = [0, 1, 2].map(c => { const a = new Float32Array(N); for (let i = 0; i < N; i++) a[i] = rgb[i * 4 + c]; return blur(blur(a, W, H), W, H); });
    const G = new Uint8Array(N);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = y * W + x; let m = 0;
      for (const a of ch) {
        const gx = a[i - W + 1] + 2 * a[i + 1] + a[i + W + 1] - a[i - W - 1] - 2 * a[i - 1] - a[i + W - 1];
        const gy = a[i + W - 1] + 2 * a[i + W] + a[i + W + 1] - a[i - W - 1] - 2 * a[i - W] - a[i - W + 1];
        m += gx * gx + gy * gy;
      }
      G[i] = Math.min(255, Math.sqrt(m) / 4);
    }
    return (ctx.grad = G);
  }
  function blur(a, W, H) { // 3x3 box, separable
    const t = new Float32Array(a.length), o = new Float32Array(a.length);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; t[i] = (a[x > 0 ? i - 1 : i] + a[i] + a[x < W - 1 ? i + 1 : i]) / 3; }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; o[i] = (t[y > 0 ? i - W : i] + t[i] + t[y < H - 1 ? i + W : i]) / 3; }
    return o;
  }

  // Marker-controlled watershed. Each colour seed floods outward and the wall floods inward from a window
  // around it, both in order of rising edge strength, so they meet on the strongest edge: the hold's outline.
  // Wall markers: the window border, pixels coloured like the wall around this hold, and dark shadows.
  // Returns { lab, comps } like components(), one label per kept seed.
  function watershed(ctx, seedLab, seeds, loose, darkHold, sm) {
    // clearly another colour (e.g. a red hold touching a green one): wall, not part of this hold
    const otherColour = sm && isLabColour(sm) ? i => ctx.C[i] >= 15 && hueDiff(ctx.hab[i], sm.hab) > 50 : () => false;
    const { W, H, rgb, rv } = ctx, N = W * H, G = gradient(ctx);
    const L = new Int32Array(N), win = new Uint8Array(N);
    const keep = seeds.filter(c => c.area / N >= MIN_AREA * 0.3 && c.area / N <= MAX_AREA);
    keep.forEach((c, k) => {
      c.k = k + 1;
      const D = Math.round(Math.sqrt(c.area)) + 4;
      c.wx0 = Math.max(0, c.x0 - D); c.wx1 = Math.min(W - 1, c.x1 + D); c.wy0 = Math.max(0, c.y0 - D); c.wy1 = Math.min(H - 1, c.y1 + D);
      const border = [[], [], []];
      const add = i => { for (let ch = 0; ch < 3; ch++) border[ch].push(rgb[i * 4 + ch]); };
      for (let x = c.wx0; x <= c.wx1; x++) { add(c.wy0 * W + x); add(c.wy1 * W + x); }
      for (let y = c.wy0; y <= c.wy1; y++) { add(y * W + c.wx0); add(y * W + c.wx1); }
      c.wall = border.map(v => v.sort((a, b) => a - b)[v.length >> 1]);
      for (let y = c.wy0; y <= c.wy1; y++) for (let x = c.wx0; x <= c.wx1; x++) win[y * W + x] = 1;
    });
    for (const c of keep) for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) { const i = y * W + x; if (seedLab[i] === c.label) L[i] = c.k; }
    for (let i = 0; i < N; i++) if (!win[i] && !L[i]) L[i] = -1;
    // big same-colour areas (volumes, wall panels) are not holds: they count as wall
    const bigLab = new Uint8Array(N);
    for (const c of seeds) if (c.area / N > MAX_AREA) for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) { const i = y * W + x; if (seedLab[i] === c.label) { L[i] = -1; bigLab[i] = 1; } }
    // slivers of such an area (cut off by lighting) hug it along much of their outline: drop them
    if (seeds.some(c => c.area / N > MAX_AREA)) for (const c of keep) {
      let bnd = 0, near = 0;
      for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) {
        const i = y * W + x; if (seedLab[i] !== c.label) continue;
        if (x > 0 && x < W - 1 && y > 0 && y < H - 1 && seedLab[i - 1] === c.label && seedLab[i + 1] === c.label && seedLab[i - W] === c.label && seedLab[i + W] === c.label) continue;
        bnd++;
        let hit = false;
        for (let dy = -3; dy <= 3 && !hit; dy++) for (let dx = -3; dx <= 3; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < W && Y < H && bigLab[Y * W + X]) { hit = true; break; } }
        if (hit) near++;
      }
      if (near > 0.3 * bnd) { c.sliver = true; for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) { const i = y * W + x; if (seedLab[i] === c.label) L[i] = -1; } }
    }
    // wallish: looks like this hold's surrounding wall, or that wall in shadow (same chromaticity, darker)
    const wallish = new Uint8Array(N);
    for (const c of keep) {
      const [wr, wg, wb] = c.wall, ws = wr + wg + wb + 1;
      for (let y = c.wy0; y <= c.wy1; y++) for (let x = c.wx0; x <= c.wx1; x++) {
        const i = y * W + x;
        if (L[i] || loose[i]) continue;
        if (y === c.wy0 || y === c.wy1 || x === c.wx0 || x === c.wx1) { L[i] = -1; continue; }
        const j = i * 4, r = rgb[j], g = rgb[j + 1], b = rgb[j + 2], s = r + g + b + 1;
        const d = Math.max(Math.abs(r - wr), Math.abs(g - wg), Math.abs(b - wb));
        const dc = Math.abs(r / s - wr / ws) + Math.abs(g / s - wg / ws) + Math.abs(b / s - wb / ws), br = s / ws;
        if (d < 20 || (!darkHold && rv[i] < 0.72) || otherColour(i)) L[i] = -1;
        else if (dc < 0.045 && br > 0.2 && br < 1.1) wallish[i] = 1;
      }
    }
    // Priority flood (bucket queue over edge strength). The wall enters pixels that don't look like wall only at
    // a +WALL_COST penalty, so a hold can cross a strong edge inside itself (lit vs shaded) before the wall
    // gets around its outer edge.
    const WALL_COST = 70;
    const buckets = Array.from({ length: 256 }, () => []), best = new Uint16Array(N).fill(999);
    const nb = (p, f) => { const x = p % W; if (x > 0) f(p - 1); if (x < W - 1) f(p + 1); if (p >= W) f(p - W); if (p < N - W) f(p + W); };
    const offer = (q, lbl, lvl) => {
      if (L[q]) return;
      const pr = Math.min(255, Math.max(lvl, lbl < 0 && !wallish[q] ? G[q] + WALL_COST : G[q]));
      if (pr >= best[q]) return;
      best[q] = pr; buckets[pr].push(q, lbl);
    };
    for (let p = 0; p < N; p++) if (L[p] && win[p]) { const l = L[p]; nb(p, q => offer(q, l, 0)); }
    for (let lvl = 0; lvl < 256; lvl++) {
      const b = buckets[lvl];
      while (b.length) {
        const lbl = b.pop(), p = b.pop();
        if (L[p]) continue;
        L[p] = lbl;
        nb(p, q => offer(q, lbl, lvl));
      }
    }
    // collect each hold; one that ballooned past 5x its seed leaked through a weak edge, so keep the seed
    const lab = new Int32Array(N), comps = [];
    for (const c of keep) {
      if (c.sliver) continue;
      // a hold stands out from what surrounds it; a brighter patch of a volume barely does
      let mr = 0, mg = 0, mb = 0, n = 0;
      for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) { const i = y * W + x; if (seedLab[i] === c.label) { mr += rgb[i * 4]; mg += rgb[i * 4 + 1]; mb += rgb[i * 4 + 2]; n++; } }
      // compared in Lab so a dull colour on a dull wall still counts (olive green on blue-grey is ~25 apart)
      const [l1, a1, b1] = rgbToLab(mr / n, mg / n, mb / n), [l2, a2, b2] = rgbToLab(...c.wall);
      // ...and a coloured hold on a grey wall stands out by colour alone, even next to a bright window edge
      if (sm && isLabColour(sm) ? Math.hypot(l1 - l2, a1 - a2, b1 - b2) < 12 && Math.hypot(a1, b1) - Math.hypot(a2, b2) < 8
        : Math.max(Math.abs(mr / n - c.wall[0]), Math.abs(mg / n - c.wall[1]), Math.abs(mb / n - c.wall[2])) < 28) continue; // white/black/grey: brightness step
      let area = 0, sx = 0, sy = 0, x0 = W, y0 = H, x1 = 0, y1 = 0, first = -1;
      const inHold = i => L[i] === c.k;
      let edge = 0;
      for (let y = c.wy0; y <= c.wy1; y++) for (let x = c.wx0; x <= c.wx1; x++) if (inHold(y * W + x)) {
        area++;
        if (y <= c.wy0 + 1 || y >= c.wy1 - 1 || x <= c.wx0 + 1 || x >= c.wx1 - 1) edge++;
      }
      // leaked: ballooned, or ran out to the window edge (a real hold sits inside its window)
      const perim = 2 * (c.wx1 - c.wx0 + c.wy1 - c.wy0);
      const leaked = area > 5 * c.area || edge > 0.12 * perim;
      const winArea = (c.wx1 - c.wx0 + 1) * (c.wy1 - c.wy0 + 1);
      if (leaked && (c.area / N < 6 * MIN_AREA || area > 0.6 * winArea)) continue; // a few matching pixels on a big surface: colour noise on a volume
      const use = leaked ? i => seedLab[i] === c.label : inHold;
      area = 0;
      for (let y = c.wy0; y <= c.wy1; y++) for (let x = c.wx0; x <= c.wx1; x++) {
        const i = y * W + x; if (!use(i) || lab[i]) continue;
        lab[i] = comps.length + 1; area++; sx += x; sy += y;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (first < 0) first = i;
      }
      if (area) comps.push({ label: comps.length + 1, area, cx: sx / area, cy: sy / area, x0, y0, x1, y1, first });
    }
    // the flood can leave a hold in a few pieces: keep each label's largest connected piece
    return largestPieces(lab, comps, W, H);
  }
  function largestPieces(lab, comps, W, H) {
    const N = W * H, out = new Int32Array(N), res = [];
    for (const c of comps) {
      const m = new Uint8Array((c.x1 - c.x0 + 1) * (c.y1 - c.y0 + 1)), bw = c.x1 - c.x0 + 1;
      for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) if (lab[y * W + x] === c.label) m[(y - c.y0) * bw + x - c.x0] = 1;
      const bh = c.y1 - c.y0 + 1;
      let filled = fillHoles(morph(morph(m, bw, bh, true), bw, bh, false), bw, bh);
      // trim thin spurs where the flood ran along a lit strip of wall: open by a radius scaled to the hold
      const r = Math.min(3, Math.floor(Math.sqrt(c.area) / 14));
      if (r > 0) { let o = filled; for (let k = 0; k < r; k++) o = morph(o, bw, bh, false); for (let k = 0; k < r; k++) o = morph(o, bw, bh, true); for (let i = 0; i < o.length; i++) o[i] &= filled[i]; if (o.some(v => v)) filled = o; }
      const { lab: l2, comps: cs } = components(filled, bw, c.y1 - c.y0 + 1);
      if (!cs.length) continue;
      const big = cs.reduce((a, b) => (b.area > a.area ? b : a));
      const k = res.length + 1;
      let first = -1;
      for (let y = 0; y <= c.y1 - c.y0; y++) for (let x = 0; x < bw; x++) if (l2[y * bw + x] === big.label) { const i = (y + c.y0) * W + x + c.x0; out[i] = k; if (first < 0) first = i; }
      res.push({ label: k, area: big.area, cx: big.cx + c.x0, cy: big.cy + c.y0, x0: big.x0 + c.x0, y0: big.y0 + c.y0, x1: big.x1 + c.x0, y1: big.y1 + c.y0, first });
    }
    return { lab: out, comps: res };
  }

  function findHolds(ctx, sm, t = 0.5) {
    let comps = holdPass(ctx, sm, t);
    // One tap samples one spot (lit top, shaded side, chalked edge), so the colour can be off for the rest of the
    // route. Re-estimate it from every hold the first pass found, then find holds again with that colour.
    if (isLabColour(sm)) {
      for (let k = 0, cur = sm; k < 3 && comps.length >= 2; k++) {
        const ref = routeColour(ctx, cur, t);
        if (!ref) break;
        const moved = hueDiff(ref.hab, cur.hab) > 3 || Math.abs(ref.L - cur.L) > 3 || Math.abs(ref.C - cur.C) > 3;
        comps = holdPass(ctx, ref, t); cur = ref;
        if (!moved) break;
      }
    }
    return holdsFrom(ctx, comps);
  }
  function holdPass(ctx, sm, t) {
    const { W, H } = ctx;
    const loose = colorMask(ctx, sm, t, true), strict = colorMask(ctx, sm, t);
    const seedMask = grow(cleanup(strict, W, H), loose, W, H);
    const seeds = components(seedMask, W, H);
    ctx.seeds = seeds; // kept for debugging/tests
    const { lab, comps } = watershed(ctx, seeds.lab, seeds.comps, loose, sm.rv != null && sm.rv < 0.9, sm);
    ctx.last = { lab, comps, strict, sm };
    const N = W * H;
    return comps.filter(c => { const a = c.area / N; return a >= MIN_AREA && a <= MAX_AREA && c.area / ((c.x1 - c.x0 + 1) * (c.y1 - c.y0 + 1)) >= 0.18; });
  }
  // Median Lab colour of the strict-matching pixels inside the holds just found (each hold weighted by sqrt of its
  // size, so one big rail doesn't decide alone).
  function routeColour(ctx, sm, t) {
    const W = ctx.W, { lab, strict } = ctx.last;
    const vals = { L: [], C: [], a: [], b: [], rv: [] };
    for (const c of ctx.last.comps) {
      const px = [];
      for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) { const i = y * W + x; if (lab[i] === c.label && strict[i]) px.push(i); }
      if (!px.length) continue;
      const step = Math.max(1, Math.round(px.length / (12 * Math.sqrt(px.length)))); // ~sqrt-weighted subsample
      for (let k = 0; k < px.length; k += step) {
        const i = px[k], ha = ctx.hab[i] * Math.PI / 180;
        vals.L.push(ctx.L[i]); vals.C.push(ctx.C[i]); vals.a.push(Math.cos(ha) * ctx.C[i]); vals.b.push(Math.sin(ha) * ctx.C[i]); vals.rv.push(ctx.rv[i]);
      }
    }
    if (vals.L.length < 20) return null;
    const med = v => v.sort((p, q) => p - q)[v.length >> 1];
    const a = med(vals.a), b = med(vals.b);
    return { ...sm, L: med(vals.L), C: med(vals.C), hab: (Math.atan2(b, a) * 180 / Math.PI + 360) % 360, rv: med(vals.rv) };
  }
  function holdsFrom(ctx, comps) {
    const { W, H } = ctx, { lab } = ctx.last, holds = [];
    for (const c of comps) {
      const h = holdFrom(c, lab, W, H);
      if (c.area / (W * H) <= 0.0025) h._shape = tipShape(c, lab, W);
      holds.push(h);
    }
    const arrows = findArrows(holds, W, H);
    holds.forEach(h => delete h._shape);
    const out = holds.filter(h => !arrows.some(a => a.hold === h));
    out.arrows = arrows.map(({ hold, target }) => ({ pts: hold.pts, cx: hold.cx, cy: hold.cy, target: target.id }));
    return out;
  }

  // Start arrows (Bouldering Project style): small tags in the route colour beside a start hold, pointing at it.
  // An arrow is a route-coloured blob much smaller than the hold next to it, clearly pointed, whose tip points
  // at that hold. Arrows are taken out of the hold list and their holds become the start (up to two).
  // Pixel-level shape of a small blob: its tip (along its mirror axis) and how lopsided it is toward
  // the tip. An arrowhead's centre sits near its wide back, so the tip is ~1.3-2x farther than the back after cleanup; round and
  // oval holds are symmetric (~1x). Measured on pixels because smoothing rounds a small tip off.
  function tipShape(c, lab, W) {
    const px = [], bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1, inside = new Uint8Array(bw * bh);
    for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) if (lab[y * W + x] === c.label) { px.push(x - c.cx, y - c.cy); inside[(y - c.y0) * bw + x - c.x0] = 1; }
    if (px.length < 12) return null;
    const has = (x, y) => { x = Math.round(x + c.cx) - c.x0; y = Math.round(y + c.cy) - c.y0; return x >= 0 && y >= 0 && x < bw && y < bh && inside[y * bw + x]; };
    // An arrowhead is mirror-symmetric about the line it points along (its wings are not), so find that axis
    // first, then the tip is whichever end of it reaches farther from the centre.
    let best = null;
    for (let k = 0; k < 24; k++) {
      const a = k / 24 * Math.PI, ux = Math.cos(a), uy = Math.sin(a);
      let sym = 0, fwd = 0, back = 0;
      for (let i = 0; i < px.length; i += 2) {
        const x = px[i], y = px[i + 1], p = x * ux + y * uy;
        if (has(2 * p * ux - x, 2 * p * uy - y)) sym++;
        if (p > fwd) fwd = p; else if (-p > back) back = -p;
      }
      sym /= px.length / 2;
      if (!best || sym > best.sym) best = fwd >= back ? { sym, ux, uy, tipD: fwd, asym: fwd / Math.max(0.5, back) } : { sym, ux: -ux, uy: -uy, tipD: back, asym: back / Math.max(0.5, fwd) };
    }
    return best;
  }
  function findArrows(holds, W, H) {
    const rad = h => Math.sqrt(h.area * W * H / Math.PI);
    const found = [];
    for (const a of holds) {
      const s = a._shape;
      if (!s || s.asym < 1.22 || a.area > 0.0012) continue; // not an arrowhead (tags are small; with the checks below, which it must point at)
      const ax = a.cx * W, ay = a.cy * H, { ux, uy, tipD } = s;
      let best = null, bestD = Infinity;
      for (const h of holds) {
        if (h === a || h.area < 6 * a.area) continue; // the hold must be much bigger than the arrow (tags are ~10x+ smaller)
        const vx = h.cx * W - ax, vy = h.cy * H - ay, d = Math.hypot(vx, vy);
        if (d > 2.5 * rad(h) + 2.5 * tipD) continue;
        if ((vx * ux + vy * uy) / d < Math.cos(35 * Math.PI / 180)) continue; // not in front of the tip
        if (d < bestD) { best = h; bestD = d; }
      }
      if (best) found.push({ hold: a, target: best });
    }
    // a hold can't be both an arrow and a target; at most two start holds
    const ok = found.filter(f => !found.some(g => g.hold === f.target));
    const targets = [...new Set(ok.map(f => f.target))].sort((p, q) => q.cy - p.cy).slice(0, 2);
    holds.forEach(h => { if (targets.includes(h)) h.role = 'start'; });
    return ok.filter(f => targets.includes(f.target));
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
        if (best && best.area >= minPx) {
          // snap the colour region out to the hold's real edges
          const ws = watershed(ctx, lab, [best], colorMask(ctx, seed, t, true), seed.rv != null && seed.rv < 0.9, seed);
          if (ws.comps.length) return holdFrom(ws.comps[0], ws.lab, W, H);
          return holdFrom(best, lab, W, H);
        }
      }
    }
    const r = 0.025 * Math.min(W, H);
    return { id: uid(), pts: circlePts(px + 0.5, py + 0.5, r, W, H), cx: +(nx).toFixed(4), cy: +(ny).toFixed(4), area: +((Math.PI * r * r) / N).toFixed(6), circle: true };
  }

  return { prepare, sample, findHolds, growAt, hueDiff, colorMask };
})();
