// Step-based end-to-end test, injected into the running app page by tools/cdp.cs.
(() => {
  const C = window.__chalk;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const q = s => document.querySelector(s);
  const qa = s => [...document.querySelectorAll(s)];
  async function waitFor(fn, ms = 8000) { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(50); } throw new Error('timeout waiting'); }
  function click(el) { if (typeof el === 'string') el = q(el); if (!el) throw new Error('no element'); el.click(); }
  function tapAt(x, y) {
    const cv = q('#editor-canvas');
    const o = { clientX: x, clientY: y, pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true };
    cv.dispatchEvent(new PointerEvent('pointerdown', o));
    cv.dispatchEvent(new PointerEvent('pointerup', o));
  }
  const tapImg = (nx, ny) => { const [x, y] = C.Editor.toScreen(nx, ny); tapAt(x, y); };
  // drag one finger around a circle of radius r (screen px) centred on an image point
  function traceImg(nx, ny, r, steps = 40) {
    const cv = q('#editor-canvas'), [x0, y0] = C.Editor.toScreen(nx, ny);
    const at = i => ({ clientX: x0 + Math.cos(i / steps * 2 * Math.PI) * r, clientY: y0 + Math.sin(i / steps * 2 * Math.PI) * r * 0.8, pointerId: 8, pointerType: 'touch', isPrimary: true, bubbles: true });
    cv.dispatchEvent(new PointerEvent('pointerdown', at(0)));
    for (let i = 1; i <= steps; i++) cv.dispatchEvent(new PointerEvent('pointermove', at(i)));
    cv.dispatchEvent(new PointerEvent('pointerup', at(steps)));
  }
  async function setFile(input, file) { const dt = new DataTransfer(); dt.items.add(file); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true })); }

  // ---------- synthetic wall photos ----------
  const HOLD_RGB = {
    purple: [130, 70, 200], blue: [40, 100, 210], green: [40, 160, 70], yellow: [235, 195, 30], orange: [240, 120, 30],
    red: [205, 35, 45], pink: [235, 100, 165], teal: [20, 165, 155], black: [28, 28, 30], white: [238, 238, 232],
  };
  function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
  function makeWall(seed, W = 1200, H = 1600, perColor = 9) {
    const R = rng(seed);
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    // textured gray wall
    const img = g.createImageData(W, H);
    for (let i = 0; i < W * H; i++) {
      const n = (R() - 0.5) * 26 + (((i % W) / 37 | 0) % 2 ? 3 : -3);
      img.data[i * 4] = 152 + n; img.data[i * 4 + 1] = 149 + n; img.data[i * 4 + 2] = 143 + n; img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    g.strokeStyle = 'rgba(60,60,60,.35)'; g.lineWidth = 3;
    for (let x = 300; x < W; x += 300) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
    for (let y = 400; y < H; y += 400) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
    g.fillStyle = 'rgba(40,40,40,.5)';
    for (let y = 50; y < H; y += 100) for (let x = 50; x < W; x += 100) { g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); }
    // a big wooden volume (not a hold color)
    g.fillStyle = 'rgb(196,170,128)'; g.beginPath(); g.moveTo(820, 980); g.lineTo(1150, 900); g.lineTo(1180, 1250); g.lineTo(860, 1300); g.closePath(); g.fill();
    // a huge teal volume (should be dropped as too big)
    g.fillStyle = 'rgb(20,160,150)'; g.beginPath(); g.moveTo(60, 120); g.lineTo(420, 80); g.lineTo(440, 420); g.lineTo(90, 440); g.closePath(); g.fill();
    const truth = [], placed = [{ x: 250, y: 260, r: 230 }, { x: 1000, y: 1100, r: 220 }];
    for (const color of Object.keys(HOLD_RGB)) {
      let k = 0, guard = 0;
      while (k < perColor && guard++ < 4000) {
        const r = 16 + R() * 30, x = 60 + R() * (W - 120), y = 60 + R() * (H - 120);
        if (placed.some(p => Math.hypot(p.x - x, p.y - y) < p.r + r + 26)) continue;
        placed.push({ x, y, r }); truth.push({ color, x, y, r }); k++;
        const [cr, cg, cb] = HOLD_RGB[color];
        g.beginPath();
        const n = 11, ph = R() * 6;
        for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2, rr = r * (0.72 + 0.5 * R()) * (1 + 0.15 * Math.sin(a * 2 + ph)); const px = x + Math.cos(a) * rr * 1.15, py = y + Math.sin(a) * rr * 0.9; i ? g.lineTo(px, py) : g.moveTo(px, py); }
        g.closePath();
        const grd = g.createLinearGradient(0, y - r, 0, y + r);
        grd.addColorStop(0, `rgb(${cr},${cg},${cb})`); grd.addColorStop(1, `rgb(${cr * .72 | 0},${cg * .72 | 0},${cb * .72 | 0})`);
        g.fillStyle = grd; g.fill();
        g.fillStyle = 'rgba(35,30,30,.9)'; g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); // bolt
        if (R() < 0.4) { g.fillStyle = 'rgba(255,255,255,.35)'; for (let j = 0; j < 12; j++) { g.beginPath(); g.arc(x + (R() - .5) * r, y - r * .3 + (R() - .5) * r * .5, 1 + R() * 2.5, 0, 7); g.fill(); } }
      }
      // colored speckles/tape bits that must be ignored
      const [cr, cg, cb] = HOLD_RGB[color];
      g.fillStyle = `rgb(${cr},${cg},${cb})`;
      for (let j = 0; j < 6; j++) { g.beginPath(); g.arc(R() * W, R() * H, 1.5 + R() * 1.5, 0, 7); g.fill(); }
    }
    // lighting gradient: bright top-left, dim bottom-right
    g.globalCompositeOperation = 'multiply';
    const lg = g.createLinearGradient(0, 0, W, H); lg.addColorStop(0, '#ffffff'); lg.addColorStop(1, '#a8a8a8');
    g.fillStyle = lg; g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'source-over';
    return { canvas: c, truth, W, H };
  }

  // A wall like a real gym photo: muted sea-green wall, cream holds where part of each hold is warmer/yellower
  // (lighting, dirt, rubber marks), cast shadows, chalk. Used to check outline SHAPE, not just recall.
  // style 'green': like a real photo of green holds on a blue-grey wall, where the lit half of each hold looks
  // yellowish-cream (it shares no hue with the shaded green half), plus bolt holes and red holds as decoys.
  const TWO_TONE = {
    cream: { wall: [112, 160, 140], top: [238, 232, 218], bot: [196, 190, 178], tint: '236,214,150', reach: [0.35, 0.5], dots: false },
    green: { wall: [92, 104, 112], top: [84, 150, 70], bot: [52, 110, 50], tint: '206,202,140', reach: [0.5, 0.68], dots: true },
  };
  function makeTwoToneWall(seed, W = 900, H = 1200, n = 10, style = 'cream') {
    const S = TWO_TONE[style];
    const R = rng(seed);
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    const img = g.createImageData(W, H);
    for (let i = 0; i < W * H; i++) { const k = (R() - 0.5) * 14; img.data[i * 4] = S.wall[0] + k; img.data[i * 4 + 1] = S.wall[1] + k; img.data[i * 4 + 2] = S.wall[2] + k; img.data[i * 4 + 3] = 255; }
    g.putImageData(img, 0, 0);
    if (S.dots) { g.fillStyle = 'rgba(20,22,26,.8)'; for (let y = 30; y < H; y += 60) for (let x = 30 + (y / 60 % 2) * 30; x < W; x += 60) { g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); } }
    const truth = [], placed = [];
    let guard = 0;
    while (truth.length < n && guard++ < 4000) {
      const r = 26 + R() * 34, x = 80 + R() * (W - 160), y = 80 + R() * (H - 160);
      if (placed.some(p => Math.hypot(p.x - x, p.y - y) < p.r + r + 60)) continue;
      placed.push({ x, y, r });
      const path = new Path2D(), m = 12, ph = R() * 6;
      for (let i = 0; i < m; i++) { const a = i / m * Math.PI * 2, rr = r * (0.75 + 0.4 * R()) * (1 + 0.15 * Math.sin(a * 2 + ph)); const px = x + Math.cos(a) * rr * 1.2, py = y + Math.sin(a) * rr * 0.85; i ? path.lineTo(px, py) : path.moveTo(px, py); }
      path.closePath();
      // cast shadow down-right
      g.save(); g.translate(r * 0.35, r * 0.45); g.fillStyle = 'rgba(10,30,25,.45)'; g.fill(path); g.restore();
      // cream body with shading
      const grd = g.createLinearGradient(0, y - r, 0, y + r); grd.addColorStop(0, `rgb(${S.top})`); grd.addColorStop(1, `rgb(${S.bot})`);
      g.fillStyle = grd; g.fill(path);
      // a warm yellowish part across ~40% of the hold (the top/left), with a soft edge
      g.save(); g.clip(path);
      const ang = R() * Math.PI * 2, dx = Math.cos(ang), dy = Math.sin(ang);
      const wg = g.createLinearGradient(x - dx * r, y - dy * r, x + dx * r, y + dy * r);
      wg.addColorStop(0, `rgba(${S.tint},1)`); wg.addColorStop(S.reach[0], `rgba(${S.tint},1)`); wg.addColorStop(S.reach[1], `rgba(${S.tint},0)`); wg.addColorStop(1, `rgba(${S.tint},0)`);
      g.fillStyle = wg; g.fillRect(x - 2 * r, y - 2 * r, 4 * r, 4 * r);
      g.restore();
      g.fillStyle = 'rgba(35,30,30,.9)'; g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill();
      truth.push({ color: 'white', x, y, r, path, warmDir: [dx, dy] }); // warm tint is on the (x - dx·r) side
    }
    if (style === 'green') { // red decoy holds in the gaps
      g.fillStyle = 'rgb(200,50,45)';
      for (let k = 0, gd = 0; k < 6 && gd < 2000; gd++) {
        const r = 20 + R() * 25, x = 60 + R() * (W - 120), y = 60 + R() * (H - 120);
        if (placed.some(p => Math.hypot(p.x - x, p.y - y) < p.r + r + 30)) continue;
        placed.push({ x, y, r }); k++; g.beginPath(); g.ellipse(x, y, r * 1.2, r * 0.9, R() * 3, 0, 7); g.fill();
      }
    }
    // gentle lighting falloff
    g.globalCompositeOperation = 'multiply';
    const lg = g.createLinearGradient(0, 0, W * 0.4, H); lg.addColorStop(0, '#ffffff'); lg.addColorStop(1, '#bdbdbd');
    g.fillStyle = lg; g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'source-over';
    return { canvas: c, truth, W, H };
  }
  // Bouldering Project style: small arrow tags in the route colour beside the start holds, pointing at them.
  // Red route of 7 holds; arrows point at two holds that are NOT the lowest (so "lowest = start" would be wrong).
  function makeArrowWall(seed, W = 1200, H = 1600) {
    const R = rng(seed);
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    const img = g.createImageData(W, H);
    for (let i = 0; i < W * H; i++) { const k = (R() - 0.5) * 20; img.data[i * 4] = 118 + k; img.data[i * 4 + 1] = 126 + k; img.data[i * 4 + 2] = 130 + k; img.data[i * 4 + 3] = 255; }
    g.putImageData(img, 0, 0);
    g.fillStyle = 'rgba(25,25,28,.8)';
    for (let y = 40; y < H; y += 80) for (let x = 40; x < W; x += 80) { g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); }
    const blob = (x, y, r, col) => {
      g.beginPath(); const n = 11, ph = R() * 6;
      for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2, rr = r * (0.8 + 0.35 * R()) * (1 + 0.12 * Math.sin(a * 2 + ph)); const px = x + Math.cos(a) * rr * 1.15, py = y + Math.sin(a) * rr * 0.9; i ? g.lineTo(px, py) : g.moveTo(px, py); }
      g.closePath();
      const grd = g.createLinearGradient(0, y - r, 0, y + r); grd.addColorStop(0, `rgb(${col})`); grd.addColorStop(1, `rgb(${col.map(v => v * 0.75 | 0)})`);
      g.fillStyle = grd; g.fill();
      g.fillStyle = 'rgba(30,25,25,.9)'; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill();
    };
    // arrow tag: an arrowhead with a short tail, tip toward the hold
    const arrow = (hx, hy, hr, ang, col) => {
      const d = hr * 2.0, L = hr * 0.85, w = hr * 0.6;
      const bx = hx + Math.cos(ang) * d, by = hy + Math.sin(ang) * d; // centre of the tag
      const ux = -Math.cos(ang), uy = -Math.sin(ang), px = -uy, py = ux; // u: toward the hold
      const tip = [bx + ux * L * 0.55, by + uy * L * 0.55], back = [bx - ux * L * 0.45, by - uy * L * 0.45];
      g.fillStyle = `rgb(${col})`; g.beginPath();
      g.moveTo(...tip);
      g.lineTo(back[0] + px * w / 2, back[1] + py * w / 2);
      g.lineTo(back[0] + ux * L * 0.18, back[1] + uy * L * 0.18);
      g.lineTo(back[0] - px * w / 2, back[1] - py * w / 2);
      g.closePath(); g.fill();
      return { x: bx, y: by };
    };
    const RED = [205, 40, 45], BLUE = [40, 95, 205];
    const reds = [], blues = [], placed = [];
    const free = (x, y, r, pad = 60) => x > r + 40 && y > r + 40 && x < W - r - 40 && y < H - r - 40 && !placed.some(p => Math.hypot(p.x - x, p.y - y) < p.r + r + pad);
    // route from bottom to top
    for (let k = 0, guard = 0; k < 7 && guard < 5000; guard++) {
      const r = 40 + R() * 22, y = H - 140 - k * 190 - R() * 60, x = 150 + R() * (W - 300);
      if (!free(x, y, r * 2.6)) continue;
      placed.push({ x, y, r: r * 2.6 }); reds.push({ x, y, r }); k++;
    }
    for (let k = 0, guard = 0; k < 6 && guard < 5000; guard++) {
      const r = 35 + R() * 20, x = 80 + R() * (W - 160), y = 80 + R() * (H - 160);
      if (!free(x, y, r * 2.6)) continue;
      placed.push({ x, y, r: r * 2.6 }); blues.push({ x, y, r }); k++;
    }
    reds.forEach(h => blob(h.x, h.y, h.r, RED)); blues.forEach(h => blob(h.x, h.y, h.r, BLUE));
    // starts: the 2nd and 3rd lowest red holds, arrows from different sides
    const starts = [reds[1], reds[2]];
    const angs = [Math.PI * 0.25 + R() * 0.4, Math.PI * 0.75 + R() * 0.4];
    const arrows = starts.map((h, i) => arrow(h.x, h.y, h.r, angs[i], RED));
    arrow(blues[0].x, blues[0].y, blues[0].r, Math.PI * 0.5, BLUE); // other routes have arrows too
    return { canvas: c, W, H, reds, blues, starts, arrows };
  }
  // Score detection on a real photo against a hand-drawn key (route holds painted green on a dark diagram the
  // photo's shape). For a tap on each key hold: holds found (IoU > 0.5), mean IoU, extras, misses.
  function evalRealPhoto(photo, key) {
    const W = photo.width, H = photo.height;
    const pc = document.createElement('canvas'); pc.width = W; pc.height = H; pc.getContext('2d').drawImage(photo, 0, 0);
    const kc = document.createElement('canvas'); kc.width = W; kc.height = H; const kg = kc.getContext('2d'); kg.drawImage(key, 0, 0, W, H);
    const kd = kg.getImageData(0, 0, W, H).data, lab = new Int32Array(W * H), truth = [];
    const isKey = i => kd[i * 4 + 1] > kd[i * 4] + 40 && kd[i * 4 + 1] > kd[i * 4 + 2] + 40;
    for (let i = 0; i < W * H; i++) {
      if (!isKey(i) || lab[i]) continue;
      const t = { px: [], k: truth.length + 1 }, st = [i]; lab[i] = t.k;
      while (st.length) { const p = st.pop(); t.px.push(p); const x = p % W; for (const q of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, p - W, p + W]) if (q >= 0 && q < W * H && !lab[q] && isKey(q)) { lab[q] = t.k; st.push(q); } }
      if (t.px.length < 15) { t.px.forEach(p => lab[p] = -1); continue; }
      t.cx = t.px.reduce((s, p) => s + p % W, 0) / t.px.length; t.cy = t.px.reduce((s, p) => s + (p / W | 0), 0) / t.px.length;
      truth.push(t);
    }
    const ctx = C.Detect.prepare(pc);
    // The key is drawn from a separate render, so it can sit a few px off the photo: shift it to best cover the
    // photo's route-coloured (yellow-green) pixels before scoring.
    {
      const pd = pc.getContext('2d').getImageData(0, 0, W, H).data;
      const isG = i => { const r = pd[i * 4], gg = pd[i * 4 + 1], b = pd[i * 4 + 2]; return (r + gg) / 2 - b > 22 && gg >= r - 12; };
      const all = truth.flatMap(t => t.px); let best = [0, 0, -1];
      for (let dy = -14; dy <= 14; dy++) for (let dx = -14; dx <= 14; dx++) {
        let s = 0; for (const p of all) { const x = p % W + dx, y = (p / W | 0) + dy; if (x >= 0 && y >= 0 && x < W && y < H && isG(y * W + x)) s++; }
        if (s > best[2]) best = [dx, dy, s];
      }
      const [dx, dy] = best; lab.fill(0);
      for (const t of truth) { t.px = t.px.map(p => { const x = Math.min(W - 1, Math.max(0, p % W + dx)), y = Math.min(H - 1, Math.max(0, (p / W | 0) + dy)); return y * W + x; }); t.px.forEach(p => lab[p] = t.k); t.cx += dx; t.cy += dy; }
      truth.shift = [dx, dy];
    }
    const g = pc.getContext('2d');
    const raster = h => { const P = new Path2D(); h.pts.forEach(([x, y], i) => i ? P.lineTo(x * W, y * H) : P.moveTo(x * W, y * H)); P.closePath(); const s = new Set(); const xs = h.pts.map(p => p[0] * W), ys = h.pts.map(p => p[1] * H); for (let y = Math.floor(Math.min(...ys)); y <= Math.max(...ys); y++) for (let x = Math.floor(Math.min(...xs)); x <= Math.max(...xs); x++) if (x >= 0 && y >= 0 && x < W && y < H && g.isPointInPath(P, x + 0.5, y + 0.5)) s.add(y * W + x); return s; };
    const runs = [];
    let drawn = null;
    for (const t of truth) {
      // tap a pixel near the middle of the key hold, like a person would
      const p = t.px.reduce((b, q) => Math.hypot(q % W - t.cx, (q / W | 0) - t.cy) < Math.hypot(b % W - t.cx, (b / W | 0) - t.cy) ? q : b, t.px[0]);
      const sm = C.Detect.sample(ctx, (p % W) / W, (p / W | 0) / H);
      const holds = C.Detect.findHolds(ctx, sm, 0.5);
      const sets = [...holds, ...(holds.arrows || [])].map(raster); // a tag found as an arrow still counts as outlined
      const ious = truth.map(tt => { const A = new Set(tt.px); let best = 0; for (const s of sets) { let i = 0; for (const q of s) if (A.has(q)) i++; const u = A.size + s.size - i; best = Math.max(best, u ? i / u : 0); } return best; });
      const extras = sets.filter(s => { let hit = 0; for (const q of s) if (lab[q] > 0) hit++; return hit / s.size < 0.3; }).length;
      runs.push({ tap: t.k, found: ious.filter(v => v > 0.5).length, mean: +(ious.reduce((a, b) => a + b, 0) / ious.length).toFixed(2), extras, n: holds.length, ious: ious.map(v => +v.toFixed(2)) });
      if (!drawn || t.px.length > drawn.size) drawn = { size: t.px.length, holds };
    }
    // picture: photo with key (magenta) and the detected outlines from the tap on the biggest hold (cyan)
    const oc = document.createElement('canvas'); oc.width = W * 2; oc.height = H; const og = oc.getContext('2d');
    og.drawImage(photo, 0, 0); og.drawImage(photo, W, 0);
    const od = og.getImageData(0, 0, W, H); for (let i = 0; i < W * H; i++) if (lab[i] > 0) { od.data[i * 4] = 255; od.data[i * 4 + 1] = 0; od.data[i * 4 + 2] = 255; } og.putImageData(od, 0, 0);
    og.lineWidth = 2; og.strokeStyle = '#0ff';
    for (const h of drawn.holds) { og.beginPath(); h.pts.forEach(([x, y], i) => i ? og.lineTo(W + x * W, y * H) : og.moveTo(W + x * W, y * H)); og.closePath(); og.stroke(); }
    const meanFound = runs.reduce((s, r) => s + r.found, 0) / runs.length, meanIoU = runs.reduce((s, r) => s + r.mean, 0) / runs.length;
    const meanExtras = runs.reduce((s, r) => s + r.extras, 0) / runs.length;
    return { ok: meanFound >= truth.length - 1.5 && meanIoU >= 0.65 && meanExtras <= 2,
      info: { truth: truth.length, shift: truth.shift, keys: truth.map(t => [t.cx | 0, t.cy | 0, t.px.length]), meanFound: +meanFound.toFixed(1), meanIoU: +meanIoU.toFixed(2), meanExtras: +meanExtras.toFixed(1), runs },
      save: { 'real-photo.jpg': oc.toDataURL('image/jpeg', 0.92) } };
  }
  // intersection-over-union of each truth hold with the detected outline nearest it
  function shapeIoU(holds, wall) {
    const g = wall.canvas.getContext('2d');
    return wall.truth.map(t => {
      const h = holds.slice().sort((a, b) => Math.hypot(a.cx * wall.W - t.x, a.cy * wall.H - t.y) - Math.hypot(b.cx * wall.W - t.x, b.cy * wall.H - t.y))[0];
      if (!h || Math.hypot(h.cx * wall.W - t.x, h.cy * wall.H - t.y) > t.r * 1.5) return 0;
      const P = new Path2D(); h.pts.forEach(([x, y], i) => i ? P.lineTo(x * wall.W, y * wall.H) : P.moveTo(x * wall.W, y * wall.H)); P.closePath();
      let I = 0, U = 0; const e = t.r * 2.2;
      for (let y = t.y - e; y <= t.y + e; y += 2) for (let x = t.x - e; x <= t.x + e; x += 2) {
        const a = g.isPointInPath(t.path, x, y), b = g.isPointInPath(P, x, y);
        if (a && b) I++; if (a || b) U++;
      }
      return U ? I / U : 0;
    });
  }

  function evalDetection(holds, wall, color) {
    const T = wall.truth.filter(t => t.color === color);
    const near = (h, t) => Math.hypot(h.cx * wall.W - t.x, h.cy * wall.H - t.y) < t.r * 1.3 + 6;
    const found = T.filter(t => holds.some(h => near(h, t))).length;
    const good = holds.filter(h => T.some(t => near(h, t))).length;
    return { truth: T.length, detected: holds.length, recall: +(found / T.length).toFixed(2), precision: holds.length ? +(good / holds.length).toFixed(2) : 0 };
  }
  async function wallFile(wall, scale = 2, lastModified = new Date(2025, 5, 15, 18, 30).getTime()) {
    const c = document.createElement('canvas'); c.width = wall.W * scale; c.height = wall.H * scale;
    c.getContext('2d').drawImage(wall.canvas, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
    return new File([blob], 'IMG_0001.jpg', { type: 'image/jpeg', lastModified });
  }

  let W1;
  const T = window.__T || (window.__T = {});
  const steps = [
    ['boot', async () => {
      await waitFor(() => q('#timeline .empty') || q('#timeline .card'));
      const reg = await Promise.race([navigator.serviceWorker.ready, sleep(8000).then(() => null)]);
      return { ok: !!reg && !!q('link[rel=apple-touch-icon]') && !!q('link[rel=manifest]'), info: { sw: !!reg, empty: !!q('#timeline .empty') } };
    }],
    ['detection-synthetic', async () => {
      const results = {}, save = {};
      let ok = true;
      for (const seed of [11, 29, 47]) {
        const wall = makeWall(seed);
        if (seed === 11) save['wall-11.jpg'] = wall.canvas.toDataURL('image/jpeg', 0.9);
        if (seed === 29) save['wall-29.jpg'] = wall.canvas.toDataURL('image/jpeg', 0.9);
        const ctx = C.Detect.prepare(wall.canvas);
        for (const color of Object.keys(HOLD_RGB)) {
          const t = wall.truth.find(t => t.color === color);
          const sm = C.Detect.sample(ctx, (t.x + t.r * 0.3) / wall.W, (t.y + t.r * 0.25) / wall.H);
          const holds = C.Detect.findHolds(ctx, sm, 0.5);
          const r = evalDetection(holds, wall, color);
          results[`${seed}-${color}`] = `${r.detected}/${r.truth} R${r.recall} P${r.precision}`;
          if (r.recall < 0.85 || r.precision < 0.85) ok = false;
        }
      }
      return { ok, info: results, save };
    }],
    ['detection-shape', async () => {
      // tap either the cream side or the warm (yellowish) side of a hold; every outline must cover the whole hold
      const info = {}, save = {};
      let ok = true;
      for (const [seed, style] of [[5, 'cream'], [17, 'cream'], [33, 'cream'], [8, 'green'], [21, 'green'], [40, 'green']]) {
        const wall = makeTwoToneWall(seed, 900, 1200, 10, style);
        if (seed === 5 || seed === 8) save[`wall-${style}.jpg`] = wall.canvas.toDataURL('image/jpeg', 0.9);
        const ctx = C.Detect.prepare(wall.canvas);
        const t = wall.truth[0];
        for (const [side, sgn] of [['cream', 1], ['warm', -1]]) { // the warm tint sits on the -warmDir side
          const at = f => [(t.x + sgn * t.warmDir[0] * t.r * f) / wall.W, (t.y + sgn * t.warmDir[1] * t.r * f) / wall.H];
          const sm = C.Detect.sample(ctx, ...at(0.45));
          const holds = C.Detect.findHolds(ctx, sm, 0.5);
          const ious = shapeIoU(holds, wall);
          const mean = ious.reduce((a, b) => a + b, 0) / ious.length, min = Math.min(...ious);
          const r = info[`${style}${seed}-${side}`] = { found: holds.length, meanIoU: +mean.toFixed(2), minIoU: +min.toFixed(2), s: sm.s };
          if (mean < 0.8 || min < 0.6 || holds.length !== wall.truth.length) ok = false;
          // tapping the other side of the hold to add it must also give the full shape
          const g2 = C.Detect.growAt(ctx, (t.x - sgn * t.warmDir[0] * t.r * 0.4) / wall.W, (t.y - sgn * t.warmDir[1] * t.r * 0.4) / wall.H, sm, 0.5);
          r.growIoU = +shapeIoU([g2], { ...wall, truth: [t] })[0].toFixed(2);
          if (r.growIoU < 0.6) ok = false;
        }
      }
      return { ok, info, save };
    }],
    ['real-photo', async () => {
      // A real ABP photo (green route) with a hand-drawn answer key. Kept out of git (tests/fixtures-local/);
      // skipped when the files aren't there, e.g. against the live site.
      const load = async u => { const r = await fetch(u); if (!r.ok) return null; return createImageBitmap(await r.blob()); };
      const photo = await load('tests/fixtures-local/abp-green-photo.webp'), key = await load('tests/fixtures-local/abp-green-truth.png');
      if (!photo || !key) return { ok: true, info: 'skipped: no local fixture' };
      const res = evalRealPhoto(photo, key);
      T.real = res;
      return { ok: res.ok, info: res.info, save: res.save };
    }],
    ['start-arrows', async () => {
      const info = {}, save = {};
      let ok = true;
      for (const seed of [3, 14, 27]) {
        const wall = makeArrowWall(seed);
        if (seed === 3) save['wall-arrows.jpg'] = wall.canvas.toDataURL('image/jpeg', 0.9);
        const ctx = C.Detect.prepare(wall.canvas);
        const t = wall.reds[4];
        const holds = C.Detect.findHolds(ctx, C.Detect.sample(ctx, (t.x + t.r * 0.3) / wall.W, (t.y + t.r * 0.2) / wall.H), 0.5);
        const at = (h, p) => Math.hypot(h.cx * wall.W - p.x, h.cy * wall.H - p.y) < p.r * 1.3;
        const starts = holds.filter(h => h.role === 'start');
        const startsOk = starts.length === 2 && wall.starts.every(s => starts.some(h => at(h, s)));
        const arrowsOk = holds.arrows.length === 2 && !holds.some(h => wall.arrows.some(a => Math.hypot(h.cx * wall.W - a.x, h.cy * wall.H - a.y) < 25));
        const countOk = holds.length === wall.reds.length && wall.reds.every(r => holds.some(h => at(h, r)));
        info[seed] = { holds: holds.length, truth: wall.reds.length, arrows: holds.arrows.length, startsOk, arrowsOk };
        if (!(startsOk && arrowsOk && countOk)) ok = false;
      }
      return { ok, info, save };
    }],
    ['abp-ranges', async () => {
      // a fresh install comes with Bouldering Project's color grades
      click('#btn-settings');
      await waitFor(() => q('#view-settings.active'));
      const txt = c => C.rangeText(C.currentRange(c));
      const preset = ['yellow', 'red', 'green', 'purple', 'orange', 'black', 'blue', 'pink', 'white', 'mint'].map(c => `${c} ${txt(c)}`).join(', ');
      const presetOk = preset === 'yellow V0, red V0–V2, green V1–V3, purple V2–V4, orange V3–V5, black V4–V6, blue V5–V7, pink V6–V8, white V8–V10, mint V11+'
        && !C.currentRange('gray') && !C.currentRange('teal');
      const set = (c, end, v) => { const s = q(`#range-list select[data-color=${c}][data-end=${end}]`); s.value = String(v); s.dispatchEvent(new Event('change')); };
      // edit: green high -> V4, then reset everything to ABP
      set('green', 'high', 4); await sleep(80);
      const greenEdited = txt('green');
      click('#range-list [data-a=abp]'); await sleep(150);
      const greenReset = txt('green');
      // the rest of this suite logs purple climbs as V3–V5: move purple's low end (span is kept)
      set('purple', 'low', 3); await sleep(80);
      const stored = await C.DB.getKV('ranges');
      return { ok: presetOk && greenEdited === 'V1–V4' && greenReset === 'V1–V3' && txt('purple') === 'V3–V5' && stored.purple.at(-1).high === 5 && q('#app-build').textContent.startsWith('Version'),
        info: { preset, greenEdited, greenReset, purple: txt('purple') } };
    }],
    ['add-photo', async () => {
      click('#settings-back');
      W1 = makeWall(11); T.wall = true;
      await setFile(q('#file-input'), await wallFile(W1));
      await waitFor(() => q('#view-add.active') && q('#color-chips .chip'));
      const chips = qa('#color-chips .chip').map(b => b.dataset.color);
      return { ok: chips.join() === 'yellow,red,green,purple,orange,black,blue,pink,white,mint' &&q('#add-date').value === '2025-06-15', info: { chips, date: q('#add-date').value } };
    }],
    ['detect-purple', async () => {
      click('#color-chips [data-color=purple]');
      const t = W1.truth.filter(t => t.color === 'purple');
      const target = t[0];
      tapImg((target.x + target.r * 0.3) / W1.W, (target.y + 4 + target.r * 0.25) / W1.H);
      await waitFor(() => !q('#editor-tools').hidden && C.Editor.holds.length);
      const holds = C.Editor.holds, r = evalDetection(holds, W1, 'purple');
      const start = holds.find(h => h.role === 'start'), top = holds.find(h => h.role === 'top');
      const lowest = Math.max(...holds.map(h => h.cy)), highest = Math.min(...holds.map(h => h.cy));
      T.t0 = performance.now();
      return { ok: r.recall >= 0.9 && r.precision >= 0.9 && start.cy === lowest && top.cy === highest, info: { ...r, count: q('#hold-count').textContent } };
    }],
    ['tap-to-fix', async () => {
      const t0 = performance.now();
      const n0 = C.Editor.holds.length;
      const victim = C.Editor.holds.find(h => !h.role);
      tapImg(victim.cx, victim.cy);
      const afterRemove = C.Editor.holds.length;
      click('#undo-btn');
      const afterUndo = C.Editor.holds.length;
      // add: tap a yellow hold (region grow), and an empty wall spot (circle fallback or grow)
      const y = W1.truth.find(t => t.color === 'yellow');
      tapImg(y.x / W1.W, y.y / W1.H + 6 / W1.H);
      const added = C.Editor.holds.at(-1);
      const addedOk = Math.hypot(added.cx * W1.W - y.x, added.cy * W1.H - y.y) < y.r * 1.3 && added.area > 0.0002 && added.area < 0.01;
      tapImg(0.97, 0.5);
      const afterAdd2 = C.Editor.holds.length;
      click('#undo-btn'); click('#undo-btn');
      // change start to another hold, then back to auto by undo
      click('#mode-seg [data-mode=start]');
      const other = [...C.Editor.holds].sort((a, b) => b.cy - a.cy)[1];
      tapImg(other.cx, other.cy);
      const starts = C.Editor.holds.filter(h => h.role === 'start').length;
      click('#mode-seg [data-mode=top]');
      const secondTop = [...C.Editor.holds].sort((a, b) => a.cy - b.cy)[1];
      tapImg(secondTop.cx, secondTop.cy);
      const topOk = secondTop.role === 'top' && C.Editor.holds.filter(h => h.role === 'top').length === 1;
      click('#undo-btn'); click('#undo-btn');
      click('#mode-seg [data-mode=holds]');
      const ms = Math.round(performance.now() - t0);
      return { ok: afterRemove === n0 - 1 && afterUndo === n0 && addedOk && afterAdd2 === n0 + 2 && C.Editor.holds.length === n0 && starts === 2 && topOk,
        info: { n0, afterRemove, afterUndo, addedArea: added.area, addedCircle: !!added.circle, afterAdd2, starts, topOk, ms } };
    }],
    ['details-and-save', async () => {
      click('#angle-chips [data-angle=overhang]');
      click('#sent-seg [data-v="0"]');
      const note = q('#add-note'); note.value = 'Heel hook at the top'; note.dispatchEvent(new Event('input'));
      const gtxt = q('#add-grade').textContent;
      const g = C.state.draft.grade;
      click('#add-save');
      await waitFor(() => q('#view-home.active') && q('#timeline .card'));
      const climbs = await C.DB.allClimbs();
      const c = climbs[0];
      const photo = await C.DB.getPhoto(c.id);
      const bmp = await createImageBitmap(photo);
      T.firstId = c.id;
      return { ok: climbs.length === 1 && g >= 3 && g <= 5 && gtxt.startsWith('~V') && !c.sent && c.angle === 'overhang' && Math.max(bmp.width, bmp.height) === 1600 && c.date === '2025-06-15',
        info: { grade: gtxt, photo: `${bmp.width}x${bmp.height}`, bytes: photo.size, holds: c.holds.length, features: c.features } };
    }],
    ['diagram-detail', async () => {
      const card = q('#timeline .card');
      const thumbPaths = card.querySelectorAll('.thumb svg path').length;
      click(card);
      await waitFor(() => q('#view-detail.active'));
      const svg = q('#detail-diagram svg'), c = C.state.climbs[0];
      const paths = svg.querySelectorAll('path').length, labels = [...svg.querySelectorAll('text')].map(t => t.textContent).sort().join('');
      const vb = svg.viewBox.baseVal, ar = vb.width / vb.height;
      return { ok: paths === c.holds.length && thumbPaths === c.holds.length && labels === 'ST' && Math.abs(ar - 1200 / 1600) < 0.01, info: { paths, labels, ar: ar.toFixed(3) } };
    }],
    ['show-photo', async () => {
      const cb = q('#show-photo'); cb.checked = true; cb.dispatchEvent(new Event('change'));
      const img = await waitFor(() => q('#detail-diagram img'));
      await img.decode();
      const ok = img.naturalWidth === 1200;
      return { ok, info: { w: img.naturalWidth } };
    }],
    ['grade-confirm-and-range-history', async () => {
      const cb = q('#show-photo'); cb.checked = false; cb.dispatchEvent(new Event('change'));
      click('#detail-grade');
      await waitFor(() => q('.grade-grid'));
      const inRange = qa('.grade-grid button.in').map(b => b.textContent).join();
      click('.grade-grid [data-g="5"]');
      await waitFor(() => q('#detail-grade').textContent === 'V5');
      await C.setRange('purple', 4); // later range change must not affect this climb
      await C.refresh();
      const c = (await C.DB.allClimbs())[0];
      return { ok: inRange === 'V3,V4,V5' && c.grade === 5 && c.confirmed && c.rangeLow === 3 && !q('#timeline .card .grade').classList.contains('est'), info: { inRange, grade: c.grade, rangeLow: c.rangeLow, currentPurple: C.state.ranges.purple.map(r => r.low) } };
    }],
    ['grade-estimation-unit', async () => {
      const G = C.Grade;
      const mk = (n, gap, size) => Array.from({ length: n }, (_, i) => ({ cx: 0.5 + (i % 2 ? gap / 2 : -gap / 2) * 0.75, cy: 0.9 - i * gap, area: size * size }));
      const easy = G.features(mk(14, 0.05, 0.06), 3, 4, 'slab');
      const mid = G.features(mk(9, 0.09, 0.04), 3, 4, 'vertical');
      const hard = G.features(mk(6, 0.15, 0.025), 3, 4, 'roof');
      const e = G.estimate(easy, 'blue', 2, []), m = G.estimate(mid, 'blue', 2, []), h = G.estimate(hard, 'blue', 2, []);
      const steep = G.estimate(G.features(mk(9, 0.09, 0.04), 3, 4, 'roof'), 'blue', 2, []);
      // nearest-neighbour once 3+ confirmed climbs exist
      const conf = [
        { id: 'a', color: 'blue', confirmed: true, grade: 4, rangeLow: 2, features: easy },
        { id: 'b', color: 'blue', confirmed: true, grade: 4, rangeLow: 2, features: G.features(mk(13, 0.055, 0.058), 3, 4, 'slab') },
        { id: 'c', color: 'blue', confirmed: true, grade: 2, rangeLow: 2, features: hard },
      ];
      const k = G.estimate(G.features(mk(14, 0.052, 0.06), 3, 4, 'slab'), 'blue', 2, conf);
      const two = G.estimate(easy, 'blue', 2, conf.slice(0, 2));
      const all = [e, m, h, steep, k].every(x => x.grade >= 2 && x.grade <= 4);
      // Bouldering Project spans: yellow is only V0, white V8–V10, mint V11+ (estimates V11–V13)
      const abp = (f, c) => G.estimate(f, c, C.currentRange(c), []).grade;
      const spans = { yellow: [abp(easy, 'yellow'), abp(hard, 'yellow')], white: [abp(easy, 'white'), abp(mid, 'white'), abp(hard, 'white')], mint: [abp(easy, 'mint'), abp(hard, 'mint')] };
      const spansOk = spans.yellow.join() === '0,0' && spans.white.join() === '8,9,10' && spans.mint.join() === '11,13';
      // an older climb saved with only rangeLow still reads as a 3-grade range
      const oldText = C.rangeText(C.climbRange({ rangeLow: 3 }));
      return { ok: all && spansOk && oldText === 'V3–V5' && e.grade === 2 && m.grade === 3 && h.grade === 4 && steep.grade >= m.grade && k.method === 'knn' && k.grade === 4 && two.method === 'rules',
        info: { easy: e.grade, mid: m.grade, hard: h.grade, steep: steep.grade, knn: `${k.method} V${k.grade}`, spans, oldText, scores: [e.score, m.score, h.score] } };
    }],
    ['edit-holds', async () => {
      click('#detail-edit-holds');
      await waitFor(() => q('#view-add.active') && C.Editor.holds.length);
      const n0 = C.Editor.holds.length;
      const v = C.Editor.holds.find(h => !h.role);
      tapImg(v.cx, v.cy);
      // redraw: trace around the top hold in Draw mode; it replaces that hold and keeps its T role
      click('#mode-seg [data-mode=draw]');
      const drawHint = q('#editor-hint').textContent.includes('Trace');
      const top = C.Editor.holds.find(h => h.role === 'top'), nTop = C.Editor.holds.length;
      tapImg(top.cx, top.cy); // a tap in draw mode changes nothing
      const tapNoop = C.Editor.holds.length === nTop && C.Editor.holds.includes(top);
      traceImg(top.cx, top.cy, 26);
      const drawn = C.Editor.holds.find(h => h.drawn);
      const redrawOk = C.Editor.holds.length === nTop && !C.Editor.holds.includes(top) && drawn && drawn.role === 'top' &&
        Math.hypot(drawn.cx - top.cx, (drawn.cy - top.cy)) < 0.02 && drawn.pts.length >= 12 && drawn.area > 0;
      click('#undo-btn');
      const undoOk = C.Editor.holds.some(h => h.id === top.id) && !C.Editor.holds.some(h => h.drawn);
      traceImg(top.cx, top.cy, 26);
      // draw a brand-new hold on empty wall
      traceImg(0.06, 0.94, 18);
      const added = C.Editor.holds.length === nTop + 1;
      click('#mode-seg [data-mode=holds]');
      click('#add-save');
      await waitFor(() => q('#view-detail.active'));
      const c = (await C.DB.allClimbs())[0];
      const paths = q('#detail-diagram svg').querySelectorAll('path').length;
      return { ok: drawHint && tapNoop && redrawOk && undoOk && added && c.holds.length === n0 && c.holds.filter(h => h.drawn).length === 2 && paths === n0 && c.grade === 5 && c.confirmed,
        info: { before: n0, after: c.holds.length, drawHint, tapNoop, redrawOk, undoOk, added, paths, drawn: drawn && { cx: drawn.cx, cy: drawn.cy, top: [top.cx, top.cy], n: drawn.pts.length } } };
    }],
    ['timeline-years', async () => {
      click('#detail-back');
      const base = (await C.DB.allClimbs())[0];
      const photo = await (await C.DB.getPhoto(base.id)).arrayBuffer();
      const dates = ['2023-04-02', '2023-11-20', '2024-02-14', '2024-02-28', '2024-09-09', '2025-01-05', '2026-03-17', '2026-11-30', '2026-11-02'];
      const cols = ['green', 'yellow', 'red', 'purple', 'green', 'red', 'yellow', 'green', 'purple'];
      for (let i = 0; i < dates.length; i++) {
        const id = 'fake' + i, low = C.state.ranges[cols[i]].at(-1).low;
        const c = { ...base, id, date: dates[i], color: cols[i], rangeLow: low, confirmed: false, sent: i % 3 !== 0, created: Date.now() + i };
        c.features = C.Grade.features(c.holds, c.imgW, c.imgH, c.angle);
        const est = C.Grade.estimate(c.features, c.color, low, []);
        c.grade = est.grade;
        await C.DB.putClimb(c); await C.DB.putPhoto(id, photo, 'image/jpeg');
      }
      await C.refresh();
      const years = qa('.year-head').map(e => e.textContent);
      const months2026 = qa('#year-2026 .month-head').map(e => e.textContent);
      const novCards = [...q('#year-2026').querySelectorAll('.card')].slice(0, 2).map(c => c.dataset.id);
      const sticky = getComputedStyle(q('.year-head')).position;
      const railYears = qa('#year-rail button').map(b => b.textContent);
      const tl = q('#timeline'); tl.scrollTop = 0;
      click('#year-rail [data-y="2023"]'); await sleep(900);
      const scrolled = tl.scrollTop > 200;
      const visibleHead = document.elementFromPoint(100, tl.getBoundingClientRect().top + 20)?.closest('.year')?.dataset.year;
      return { ok: years.join() === '2026,2025,2024,2023' && months2026.join() === 'November,March' && novCards.join() === 'fake7,fake8' && sticky === 'sticky' && railYears.length === 4 && scrolled && !q('#year-rail').hidden,
        info: { years, months2026, novCards, sticky, railYears, scrollTop: tl.scrollTop, visibleHead } };
    }],
    ['filters', async () => {
      click('#btn-filter');
      await waitFor(() => q('#sheet:not([hidden]) [data-c=green]'));
      click('#sheet [data-c=green]');
      const greens = C.state.climbs.filter(c => c.color === 'green').length;
      const shown = qa('#timeline .card').length;
      click('#sheet [data-s=sent]');
      const shownSent = qa('#timeline .card').length;
      const expectSent = C.state.climbs.filter(c => c.color === 'green' && c.sent).length;
      click('#sheet [data-a=clear]');
      const g = C.state.climbs.find(c => c.grade != null).grade;
      click(`#sheet [data-g="${g}"]`);
      const byGrade = qa('#timeline .card').length, expectGrade = C.state.climbs.filter(c => c.grade === g).length;
      click('#sheet [data-a=done]');
      const dot = !q('#btn-filter .dot').hidden;
      q('#clear-filter').click();
      return { ok: shown === greens && shownSent === expectSent && byGrade === expectGrade && dot && qa('#timeline .card').length === C.state.climbs.length,
        info: { greens, shown, shownSent, expectSent, grade: g, byGrade, expectGrade } };
    }],
    ['stats', async () => {
      click('#btn-stats');
      await waitFor(() => q('#chart-hardest'));
      const pts = q('#chart-hardest').querySelectorAll('circle').length;
      const bars = q('#chart-months').querySelectorAll('rect').length / 2;
      const rows = q('#chart-grades').querySelectorAll('text').length / 2;
      const kpi = q('.kpi b').textContent;
      return { ok: pts >= 4 && bars === 12 && rows >= 2 && kpi === String(C.state.climbs.length), info: { pts, bars, rows, kpi } };
    }],
    ['export-import', async () => {
      click('#stats-back');
      const data = await C.exportData();
      const n = data.climbs.length, json = JSON.stringify(data);
      const firstPhotoLen = data.climbs.find(c => c.id === T.firstId).photo.length;
      await C.DB.clearAll(); C.state.ranges = {};
      await C.refresh();
      const emptyAfterClear = !!q('#timeline .empty');
      click('#btn-settings');
      await setFile(q('#import-input'), new File([json], 'chalk-log-backup.json', { type: 'application/json' }));
      await waitFor(async () => (await C.DB.allClimbs()).length === n);
      const back = await C.DB.allClimbs();
      const ph = await C.DB.getPhoto(T.firstId);
      const ranges = await C.DB.getKV('ranges');
      click('#settings-back');
      return { ok: emptyAfterClear && back.length === n && ph && ph.size > 10000 && ranges.purple.at(-1).low === 4 && qa('#timeline .card').length === n,
        info: { n, jsonKB: Math.round(json.length / 1024), firstPhotoLen, restored: back.length, photoBytes: ph && ph.size } };
    }],
    ['delete-with-confirm', async () => {
      const n = C.state.climbs.length;
      click(`#timeline .card[data-id="fake0"]`);
      await waitFor(() => q('#view-detail.active'));
      click('#detail-delete');
      await waitFor(() => q('#sheet:not([hidden]) [data-a=yes]'));
      click('#sheet [data-a=no]');
      await sleep(100);
      const still = (await C.DB.allClimbs()).length === n;
      click('#detail-delete');
      await waitFor(() => q('#sheet:not([hidden]) [data-a=yes]'));
      click('#sheet [data-a=yes]');
      await waitFor(() => q('#view-home.active'));
      const after = (await C.DB.allClimbs()).length;
      return { ok: still && after === n - 1 && !(await C.DB.getPhoto('fake0')), info: { before: n, after } };
    }],
    ['dark-mode', async () => ({ ok: true, action: 'dark', info: 'screenshot follows' })],
    ['dark-detail', async () => {
      click('#timeline .card'); await waitFor(() => q('#view-detail.active'));
      const bg = getComputedStyle(document.body).backgroundColor;
      return { ok: bg === 'rgb(28, 27, 26)', info: { bg }, action: 'light' };
    }],
    ['go-offline', async () => {
      click('#detail-back');
      T.count = C.state.climbs.length;
      sessionStorage.setItem('count', String(C.state.climbs.length));
      return { ok: !!navigator.serviceWorker.controller, info: { controlled: !!navigator.serviceWorker.controller }, action: 'offline-reload' };
    }],
    ['offline-loaded', async () => {
      await waitFor(() => q('#timeline .card'));
      const n = qa('#timeline .card').length;
      const icon = await fetch('icons/apple-touch-icon.png').then(r => r.ok).catch(() => false);
      return { ok: n === Number(sessionStorage.getItem('count')) && navigator.onLine === false && icon && !!getComputedStyle(q('.fab')).backgroundColor, info: { cards: n, online: navigator.onLine, icon } };
    }],
    ['offline-add-climb', async () => {
      const w = makeWall(47);
      await setFile(q('#file-input'), await wallFile(w, 1, 0));
      await waitFor(() => q('#view-add.active') && q('#color-chips .chip'));
      click('#color-chips [data-color=green]');
      const t = w.truth.find(t => t.color === 'green');
      tapImg((t.x + t.r * 0.3) / w.W, (t.y + t.r * 0.25) / w.H);
      await waitFor(() => C.Editor.holds.length);
      const r = evalDetection(C.Editor.holds, w, 'green');
      click('#add-save');
      await waitFor(() => q('#view-home.active'));
      return { ok: C.state.climbs.length === Number(sessionStorage.getItem('count')) + 1 && r.recall >= 0.85, info: r };
    }],
  ];
  window.__steps = steps;
  window.__runStep = async i => {
    const [name, fn] = steps[i];
    try { const r = await fn(); return { name, ok: !!r.ok, info: r.info ?? null, action: r.action, save: r.save }; }
    catch (e) { return { name, ok: false, info: String(e && e.stack || e) }; }
  };
})();
