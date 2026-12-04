'use strict';
// Clean SVG route diagram: neutral wall, smoothed hold outlines in route color, S/T badges.
const Diagram = (() => {
  let seq = 0;

  function smoothPath(pts) {
    const n = pts.length;
    if (n < 3) return '';
    const f = v => v.toFixed(1);
    let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
    for (let i = 0; i < n; i++) {
      const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
      const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6;
      const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6;
      d += `C${f(c1x)},${f(c1y)} ${f(c2x)},${f(c2y)} ${f(p2[0])},${f(p2[1])}`;
    }
    return d + 'Z';
  }

  function darker(hex, k) {
    const n = parseInt(hex.slice(1), 16);
    const ch = s => Math.round(((n >> s) & 255) * (1 - k));
    return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
  }

  // climb: {holds, imgW, imgH, color}; opts: {thumb, aspect (w/h of thumb box)}
  function render(climb, opts = {}) {
    const W = 1000, H = Math.round(1000 * (climb.imgH || 4) / (climb.imgW || 3));
    // Thumbnails exaggerate hold size around each hold's center so routes stay legible when tiny.
    const k = opts.thumb ? 1.9 : 1;
    const holds = (climb.holds || []).map(h => ({ ...h, P: h.pts.map(([x, y]) => [(h.cx + (x - h.cx) * k) * W, (h.cy + (y - h.cy) * k) * H]) }));
    let vx = 0, vy = 0, vw = W, vh = H;
    if (opts.thumb && holds.length) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const h of holds) for (const [x, y] of h.P) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      const pad = Math.max(x1 - x0, y1 - y0) * 0.1 + 40;
      x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
      const asp = opts.aspect || 0.8;
      let bw = x1 - x0, bh = y1 - y0;
      if (bw / bh < asp) { const nw = bh * asp; x0 -= (nw - bw) / 2; bw = nw; } else { const nh = bw / asp; y0 -= (nh - bh) / 2; bh = nh; }
      if (bw <= W) x0 = clamp(x0, 0, W - bw);
      if (bh <= H) y0 = clamp(y0, 0, H - bh);
      vx = x0; vy = y0; vw = bw; vh = bh;
    }
    const u = vw / 100, id = 'w' + (++seq);
    const col = COLORS[climb.color] || COLORS.gray;
    const stroke = climb.color === 'white' ? '#a9a49a' : darker(col.hex, 0.28);
    const out = [];
    out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx.toFixed(1)} ${vy.toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(climb.color)} route diagram">`);
    const sp = opts.thumb ? 40 : 50;
    out.push(`<defs><pattern id="${id}" width="${sp}" height="${sp}" patternUnits="userSpaceOnUse"><circle cx="${sp / 2}" cy="${sp / 2}" r="${opts.thumb ? 3.5 : 3}" style="fill:var(--wall-edge,#d6d1c8)"/></pattern></defs>`);
    out.push(`<rect x="${vx - 5}" y="${vy - 5}" width="${vw + 10}" height="${vh + 10}" style="fill:var(--wall,#e4e0d9)"/>`);
    out.push(`<rect x="${vx - 5}" y="${vy - 5}" width="${vw + 10}" height="${vh + 10}" fill="url(#${id})"/>`);
    const sw = opts.thumb ? Math.max(2.5, u * 0.7) : Math.max(2.5, u * 0.45);
    for (const h of holds) {
      const special = h.role === 'start' || h.role === 'top';
      out.push(`<path d="${smoothPath(h.P)}" fill="${col.hex}" stroke="${special ? 'var(--ink,#2b2a28)' : stroke}" stroke-width="${(special ? sw * 1.8 : sw).toFixed(1)}" stroke-linejoin="round"/>`);
    }
    const r = u * (opts.thumb ? 6.5 : 3.6);
    for (const h of holds) {
      if (h.role !== 'start' && h.role !== 'top') continue;
      let mx = Infinity, my = Infinity;
      for (const [x, y] of h.P) { mx = Math.min(mx, x); my = Math.min(my, y); }
      const bx = clamp(mx - r * 0.2, vx + r * 1.1, vx + vw - r * 1.1), by = clamp(my - r * 0.2, vy + r * 1.1, vy + vh - r * 1.1);
      out.push(`<g><circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="${r.toFixed(1)}" style="fill:var(--ink,#2b2a28)" stroke="${'#fff'}" stroke-width="${(r * 0.14).toFixed(1)}"/>` +
        `<text x="${bx.toFixed(1)}" y="${by.toFixed(1)}" dy=".36em" text-anchor="middle" font-family="-apple-system,Segoe UI,sans-serif" font-weight="800" font-size="${(r * 1.15).toFixed(1)}" style="fill:var(--bg,#f4f1ec)">${h.role === 'start' ? 'S' : 'T'}</text></g>`);
    }
    out.push('</svg>');
    return out.join('');
  }

  return { render, smoothPath };
})();
