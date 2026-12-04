'use strict';
// Grade estimation inside a color's grade range (any width).
const Grade = (() => {
  // Raw route features from holds (normalized coords) and image aspect.
  function features(holds, imgW, imgH, angle) {
    const n = holds.length, ar = imgW / imgH;
    const nn = holds.map((a, i) => {
      let best = Infinity;
      holds.forEach((b, j) => { if (i !== j) best = Math.min(best, Math.hypot((a.cx - b.cx) * ar, a.cy - b.cy)); });
      return best;
    }).filter(Number.isFinite);
    const avgGap = nn.length ? nn.reduce((s, v) => s + v, 0) / nn.length : 0;
    const maxGap = nn.length ? Math.max(...nn) : 0;
    const avgSize = n ? holds.reduce((s, h) => s + Math.sqrt(h.area), 0) / n : 0;
    return { n, avgGap: +avgGap.toFixed(4), maxGap: +maxGap.toFixed(4), avgSize: +avgSize.toFixed(4), angle: Math.max(0, ANGLES.indexOf(angle)) };
  }

  // Each feature mapped to 0..1 where higher = harder.
  function vector(f) {
    return [
      clamp((16 - f.n) / 10, 0, 1),
      clamp((f.avgGap - 0.07) / 0.13, 0, 1),
      clamp((f.maxGap - 0.10) / 0.22, 0, 1),
      clamp((0.06 - f.avgSize) / 0.04, 0, 1),
      [0.25, 0.4, 0.7, 0.9][f.angle] ?? 0.4,
    ];
  }
  const W = [0.22, 0.18, 0.2, 0.15, 0.25];

  function score(f) { return vector(f).reduce((s, v, i) => s + v * W[i], 0); }

  // Difficulty score 0..1 -> position 0..1 inside the color's range. Piecewise so a 3-grade range splits at the
  // tuned cut points 0.34 / 0.62; wider or narrower ranges (V0 only, V8–V10, ...) scale the same curve.
  const position = sc => sc < 0.34 ? sc / 0.34 * 0.25 : sc < 0.62 ? 0.25 + (sc - 0.34) / 0.28 * 0.5 : 0.75 + clamp((sc - 0.62) / 0.38, 0, 1) * 0.25;

  // estimate(features, color, range {low, high} | low, allClimbs) -> {grade, offset, method}
  function estimate(f, color, range, climbs, excludeId) {
    if (typeof range === 'number') range = { low: range, high: range + 2 };
    if (!range || range.low == null) return { grade: null, offset: null, method: 'none' };
    const low = range.low, span = Math.max(0, (range.high ?? low + 2) - low);
    if (span === 0) return { grade: low, offset: 0, method: 'rules' };
    const conf = climbs.filter(c => c.color === color && c.confirmed && c.grade != null && c.rangeLow != null && c.features && c.id !== excludeId);
    const v = vector(f);
    if (conf.length >= 3) {
      const scored = conf.map(c => {
        const cv = vector(c.features);
        return { d: Math.sqrt(cv.reduce((s, x, i) => s + (x - v[i]) ** 2 * W[i], 0)), off: c.grade - c.rangeLow };
      }).sort((a, b) => a.d - b.d).slice(0, 3);
      let ws = 0, acc = 0;
      for (const s of scored) { const w = 1 / (s.d + 0.05); ws += w; acc += w * s.off; }
      const off = clamp(Math.round(acc / ws), 0, span);
      return { grade: low + off, offset: off, method: 'knn', n: conf.length };
    }
    const sc = score(f);
    const off = clamp(Math.round(position(sc) * span), 0, span);
    return { grade: low + off, offset: off, method: 'rules', score: +sc.toFixed(3) };
  }

  return { features, vector, score, estimate };
})();
