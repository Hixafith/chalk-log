'use strict';
// Photo editor: shows photo with hold outlines; tap to sample / remove / add / mark start & top; pinch to zoom.
const Editor = (() => {
  let canvas, wrap, g, img, dctx;
  let holds = [], color = null, sample = null, tol = 0.5, mode = 'idle';
  let undoStack = [];
  let cw = 0, ch = 0, s0 = 1, z = 1, ox = 0, oy = 0;
  const ptrs = new Map();
  let gesture = null;
  let lasso = null; // screen-space points of a finger trace in draw mode
  let arrows = [];  // start arrows found by detection (shown, not saved)
  const api = { onSample: null, onChange: null };

  function init(c, w) {
    canvas = c; wrap = w; g = canvas.getContext('2d');
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', e => { ptrs.delete(e.pointerId); gesture = null; });
    canvas.addEventListener('wheel', e => { e.preventDefault(); zoomAt(e.offsetX, e.offsetY, z * (e.deltaY < 0 ? 1.15 : 1 / 1.15)); }, { passive: false });
    window.addEventListener('resize', () => { if (img) { layout(); draw(); } });
    ['gesturestart', 'gesturechange'].forEach(t => wrap.addEventListener(t, e => e.preventDefault()));
  }

  function load(image, opts = {}) {
    img = image;
    dctx = Detect.prepare(img);
    holds = (opts.holds || []).map(h => ({ ...h }));
    color = opts.color || null; sample = opts.sample || null; tol = opts.tol ?? 0.5;
    undoStack = []; z = 1; arrows = [];
    layout(); draw(); changed(false);
  }

  function layout() {
    const r = wrap.getBoundingClientRect();
    cw = r.width || 390;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    ch = Math.round(Math.min(cw * ih / iw, window.innerHeight * 0.62));
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
    canvas.style.height = ch + 'px';
    s0 = Math.min(cw / iw, ch / ih);
    clampView();
  }
  const scale = () => s0 * z;
  const iw = () => img.naturalWidth || img.width;
  const ih = () => img.naturalHeight || img.height;
  function clampView() {
    const w = iw() * scale(), h = ih() * scale();
    ox = w <= cw ? (cw - w) / 2 : clamp(ox, cw - w, 0);
    oy = h <= ch ? (ch - h) / 2 : clamp(oy, ch - h, 0);
    $('#zoom-reset').hidden = z <= 1.01;
  }
  function zoomAt(px, py, nz) {
    nz = clamp(nz, 1, 8);
    const ix = (px - ox) / scale(), iy = (py - oy) / scale();
    z = nz; ox = px - ix * scale(); oy = py - iy * scale();
    clampView(); draw();
  }
  function resetZoom() { z = 1; clampView(); draw(); }

  const toImg = (px, py) => [(px - ox) / (iw() * scale()), (py - oy) / (ih() * scale())];
  const toScr = (nx, ny) => [ox + nx * iw() * scale(), oy + ny * ih() * scale()];

  function draw() {
    if (!img) return;
    const dpr = window.devicePixelRatio || 1;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, cw, ch);
    g.drawImage(img, ox, oy, iw() * scale(), ih() * scale());
    if (!holds.length) return;
    // dim the photo slightly so outlines pop
    g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(0, 0, cw, ch);
    const hex = (COLORS[color] || COLORS.gray).hex;
    for (const h of holds) {
      const P = h.pts.map(([x, y]) => toScr(x, y));
      g.beginPath(); P.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath();
      g.fillStyle = hex + '55'; g.fill();
      g.lineJoin = 'round';
      g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 5; g.stroke();
      g.strokeStyle = color === 'white' ? '#333' : hex; g.lineWidth = 2.5; g.stroke();
    }
    // start arrows: dashed outline so it's clear why S went where it did
    for (const a of arrows) {
      const P = a.pts.map(([x, y]) => toScr(x, y));
      g.beginPath(); P.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath();
      g.setLineDash([4, 3]); g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 2.5; g.stroke(); g.setLineDash([]);
    }
    for (const h of holds) {
      if (!h.role) continue;
      const [x, y] = toScr(h.cx, h.cy);
      g.beginPath(); g.arc(x, y, 12, 0, Math.PI * 2);
      g.fillStyle = '#1d1c1a'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke();
      g.fillStyle = '#fff'; g.font = '800 14px -apple-system, Segoe UI, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(h.role === 'start' ? 'S' : 'T', x, y + 1);
    }
    drawLasso();
  }
  function drawLasso() {
    if (!lasso || lasso.length < 2) return;
    const hex = (COLORS[color] || COLORS.gray).hex;
    g.beginPath(); lasso.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
    g.lineJoin = g.lineCap = 'round';
    g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 6; g.stroke();
    g.strokeStyle = color === 'white' ? '#333' : hex; g.lineWidth = 3; g.stroke();
  }

  function local(e) { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  function down(e) {
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointers in tests */ }
    ptrs.set(e.pointerId, local(e));
    if (ptrs.size === 1) {
      gesture = { tap: true, t: performance.now(), start: local(e), ox, oy };
      if (mode === 'draw') lasso = [local(e)];
    } else if (ptrs.size === 2) {
      if (lasso) { lasso = null; draw(); } // a second finger means pinch, not trace
      const [a, b] = [...ptrs.values()];
      gesture = { tap: false, pinch: true, d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, z, c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], ox, oy };
    }
  }
  function move(e) {
    if (!ptrs.has(e.pointerId) || !gesture) return;
    ptrs.set(e.pointerId, local(e));
    if (gesture.pinch && ptrs.size >= 2) {
      const [a, b] = [...ptrs.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]), c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const nz = clamp(gesture.z * d / gesture.d, 1, 8);
      const ix = (gesture.c[0] - gesture.ox) / (s0 * gesture.z), iy = (gesture.c[1] - gesture.oy) / (s0 * gesture.z);
      z = nz; ox = c[0] - ix * scale(); oy = c[1] - iy * scale();
      clampView(); draw();
    } else if (ptrs.size === 1 && lasso) {
      const p = local(e), last = lasso[lasso.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= 2) { lasso.push(p); draw(); }
      if (Math.hypot(p[0] - gesture.start[0], p[1] - gesture.start[1]) > 10) gesture.tap = false;
    } else if (ptrs.size === 1) {
      const p = local(e), dx = p[0] - gesture.start[0], dy = p[1] - gesture.start[1];
      if (Math.hypot(dx, dy) > 10) gesture.tap = false;
      if (!gesture.tap && z > 1.01) { ox = gesture.ox + dx; oy = gesture.oy + dy; clampView(); draw(); }
    }
  }
  function up(e) {
    const p = ptrs.get(e.pointerId);
    ptrs.delete(e.pointerId);
    if (lasso && ptrs.size === 0) {
      const L = lasso; lasso = null;
      if (gesture && !gesture.tap) finishLasso(L);
      else { draw(); toast('Trace around the hold with your finger'); }
      gesture = null; return;
    }
    if (gesture && gesture.tap && ptrs.size === 0 && performance.now() - gesture.t < 600 && p) tap(p[0], p[1]);
    if (ptrs.size === 0) gesture = null;
  }

  // point-in-polygon in normalized image space
  function inside(h, nx, ny) {
    let c = false; const P = h.pts;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const [xi, yi] = P[i], [xj, yj] = P[j];
      if ((yi > ny) !== (yj > ny) && nx < (xj - xi) * (ny - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  }
  function hitTest(px, py) {
    const [nx, ny] = toImg(px, py);
    let best = null, bestD = Infinity;
    for (const h of holds) {
      const [sx, sy] = toScr(h.cx, h.cy);
      const d = Math.hypot(sx - px, sy - py);
      const inn = inside(h, nx, ny);
      // distance to outline in screen px
      let edge = Infinity;
      for (const [x, y] of h.pts) { const [a, b] = toScr(x, y); edge = Math.min(edge, Math.hypot(a - px, b - py)); }
      if ((inn || edge < 10 || d < 14) && d < bestD) { best = h; bestD = d; }
    }
    return best;
  }

  function snapshot() { undoStack.push(JSON.stringify(holds)); if (undoStack.length > 60) undoStack.shift(); }
  function undo() { if (!undoStack.length) return; holds = JSON.parse(undoStack.pop()); draw(); changed(true); }

  function tap(px, py) {
    const [nx, ny] = toImg(px, py);
    if (nx < 0 || ny < 0 || nx > 1 || ny > 1) return;
    if (mode === 'sample') { api.onSample && api.onSample(nx, ny); return; }
    if (mode === 'idle') return;
    const hit = hitTest(px, py);
    if (mode === 'holds') {
      snapshot();
      if (hit) holds = holds.filter(h => h !== hit);
      else holds.push(Detect.growAt(dctx, nx, ny, sample, tol));
      autoRoles();
    } else if (mode === 'start') {
      if (!hit) return toast('Tap a hold to mark it as start');
      snapshot();
      if (hit.role === 'start') hit.role = undefined;
      else {
        const starts = holds.filter(h => h.role === 'start');
        if (starts.length >= 2) starts[0].role = undefined;
        hit.role = 'start';
      }
      if (!holds.some(h => h.role === 'start')) autoRoles();
    } else if (mode === 'top') {
      if (!hit) return toast('Tap a hold to mark it as top');
      snapshot();
      holds.forEach(h => { if (h.role === 'top') h.role = undefined; });
      hit.role = 'top';
      autoRoles();
    }
    draw(); changed(true);
  }

  // Turn a finger trace into a hold. It replaces any hold it covers, keeping that hold's start/top role.
  function finishLasso(L) {
    const tooSmall = () => { draw(); toast('Too small. Trace all the way around the hold'); };
    let len = 0; const cum = [0];
    for (let i = 1; i < L.length; i++) { len += Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1]); cum.push(len); }
    const xs = L.map(p => p[0]), ys = L.map(p => p[1]);
    if (L.length < 4 || len < 30 || Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) < 6) return tooSmall();
    // resample evenly along the trace, then smooth lightly
    const n = clamp(Math.round(len / 6), 12, 48), R = [];
    for (let k = 0, j = 0; k < n; k++) {
      const d = len * k / n;
      while (j < L.length - 2 && cum[j + 1] < d) j++;
      const t = clamp((d - cum[j]) / ((cum[j + 1] - cum[j]) || 1), 0, 1);
      R.push([L[j][0] + (L[j + 1][0] - L[j][0]) * t, L[j][1] + (L[j + 1][1] - L[j][1]) * t]);
    }
    const pts = R.map((_, i) => {
      let x = 0, y = 0;
      for (let o = -1; o <= 1; o++) { const p = R[(i + o + n) % n]; x += p[0]; y += p[1]; }
      const [nx, ny] = toImg(x / 3, y / 3);
      return [+clamp(nx, 0, 1).toFixed(4), +clamp(ny, 0, 1).toFixed(4)];
    });
    // centroid and area in normalized image units
    let A = 0, cx = 0, cy = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const f = pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
      A += f; cx += (pts[j][0] + pts[i][0]) * f; cy += (pts[j][1] + pts[i][1]) * f;
    }
    A /= 2;
    if (Math.abs(A) < 1e-6) return tooSmall();
    const hold = { id: uid(), pts, cx: +(cx / (6 * A)).toFixed(4), cy: +(cy / (6 * A)).toFixed(4), area: +Math.abs(A).toFixed(6), drawn: true };
    const replaced = holds.filter(h => inside(hold, h.cx, h.cy) || inside(h, hold.cx, hold.cy));
    snapshot();
    const role = replaced.some(h => h.role === 'top') ? 'top' : replaced.some(h => h.role === 'start') ? 'start' : undefined;
    if (role) hold.role = role;
    holds = holds.filter(h => !replaced.includes(h));
    holds.push(hold);
    autoRoles();
    draw(); changed(true);
    toast(replaced.length ? 'Hold redrawn' : 'Hold added');
  }

  // Fill in missing start/top: lowest hold starts, highest is top.
  function autoRoles(force) {
    if (force) holds.forEach(h => h.role = undefined);
    if (!holds.length) return;
    const byY = [...holds].sort((a, b) => b.cy - a.cy);
    if (!holds.some(h => h.role === 'start')) { const s = byY.find(h => h.role !== 'top'); if (s) s.role = 'start'; }
    if (!holds.some(h => h.role === 'top') && holds.length > 1) { const t = [...byY].reverse().find(h => h.role !== 'start'); if (t) t.role = 'top'; }
  }

  function detect() {
    const found = Detect.findHolds(dctx, sample, tol);
    arrows = found.arrows || [];
    holds = [...found];
    autoRoles(); // starts already come from arrows when there are any; fills in the rest
    draw(); changed(true);
  }

  function changed(user) {
    $('#undo-btn').disabled = !undoStack.length;
    api.onChange && api.onChange(user);
  }

  return Object.defineProperties(api, Object.getOwnPropertyDescriptors({
    init, load, draw, undo, detect, resetZoom, layout,
    setMode(m) { mode = m; if (lasso) { lasso = null; draw(); } },
    get mode() { return mode; },
    setColor(c) { color = c; draw(); },
    setSample(sm) { sample = sm; },
    sampleAt(nx, ny) { return Detect.sample(dctx, nx, ny); },
    setTol(t) { tol = t; },
    get holds() { return holds; },
    set holds(h) { holds = h; draw(); },
    get sample() { return sample; },
    get tol() { return tol; },
    get arrows() { return arrows; },
    pushUndo: snapshot,
    toScreen(nx, ny) { const r = canvas.getBoundingClientRect(); const [x, y] = toScr(nx, ny); return [r.left + x, r.top + y]; },
  }));
})();
