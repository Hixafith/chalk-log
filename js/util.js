'use strict';
// Shared constants and helpers.
// In Bouldering Project (ABP) grade order. gray/teal aren't used at ABP; kept so older climbs still render.
const COLORS = {
  yellow: { hex: '#f2c418', ink: '#2b2a28' },
  red:    { hex: '#e03a3a', ink: '#fff' },
  green:  { hex: '#2fa84e', ink: '#fff' },
  purple: { hex: '#8e4ee8', ink: '#fff' },
  orange: { hex: '#f5821f', ink: '#fff' },
  black:  { hex: '#232323', ink: '#fff' },
  blue:   { hex: '#2f6fe4', ink: '#fff' },
  pink:   { hex: '#f06aa8', ink: '#fff' },
  white:  { hex: '#fbfbf8', ink: '#2b2a28' },
  mint:   { hex: '#86dfc0', ink: '#2b2a28' },
  gray:   { hex: '#9a9893', ink: '#fff' },
  teal:   { hex: '#17a8a0', ink: '#fff' },
};
const COLOR_NAMES = Object.keys(COLORS);
// ABP's color -> V-grade scheme. open: "V11+" (high is only where estimates stop; any grade can be confirmed).
const ABP_RANGES = {
  yellow: { low: 0, high: 0 }, red: { low: 0, high: 2 }, green: { low: 1, high: 3 }, purple: { low: 2, high: 4 },
  orange: { low: 3, high: 5 }, black: { low: 4, high: 6 }, blue: { low: 5, high: 7 }, pink: { low: 6, high: 8 },
  white: { low: 8, high: 10 }, mint: { low: 11, high: 13, open: true },
};
const ANGLES = ['slab', 'vertical', 'overhang', 'roof'];
const MAX_GRADE = 17;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const vLabel = g => (g == null ? '—' : 'V' + g);

function todayISO(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function parseISODate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function fmtDate(iso) {
  const d = parseISODate(iso);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d > 0) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return [h, mx === 0 ? 0 : d / mx, mx];
}

function blobToDataURL(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
}
async function dataURLToBuffer(url) { return (await fetch(url)).arrayBuffer(); }

function loadImage(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not read that image')); i.src = src; });
}
