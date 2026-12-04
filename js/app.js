'use strict';
// Chalk Log app controller.
const APP_BUILD = 6; // shown in Settings; bump with sw.js VERSION
const state = {
  climbs: [],
  ranges: {},          // color -> [{low, since}]  (dated history; last entry is current)
  filter: { colors: [], grades: [], status: 'all' },
  draft: null,         // climb being added / edited in the editor
  detailId: null,
};

/* ---------- small UI helpers ---------- */
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 2200);
}
let sheetClose = null;
function openSheet(html, mount) {
  $('#sheet-body').innerHTML = html;
  $('#sheet').hidden = false; $('#sheet-backdrop').hidden = false;
  return new Promise(resolve => {
    sheetClose = v => { $('#sheet').hidden = true; $('#sheet-backdrop').hidden = true; sheetClose = null; resolve(v); };
    mount && mount($('#sheet-body'), sheetClose);
  });
}
$('#sheet-backdrop').addEventListener('click', () => sheetClose && sheetClose(null));
function confirmSheet(title, msg, okLabel = 'Delete') {
  return openSheet(`<h3>${esc(title)}</h3><p>${esc(msg)}</p><div class="actions"><button class="btn" data-a="no">Cancel</button><button class="btn danger" data-a="yes">${esc(okLabel)}</button></div>`,
    (el, close) => el.querySelectorAll('[data-a]').forEach(b => b.onclick = () => close(b.dataset.a === 'yes')));
}
function show(view) {
  if (state.updateReady && !state.draft && view !== 'add') { location.reload(); return; } // a new version arrived mid-edit
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
}
function swatch(c) { return `<span class="swatch" style="background:${COLORS[c].hex}"></span>`; }

/* ---------- ranges ---------- */
// A range is {low, high, open}. Ranges are dated: each color keeps a history, and each climb snapshots the
// range it was logged under (rangeLow/rangeHigh/rangeOpen). Old data without high spans 3 grades.
const normRange = r => (r == null || r.low == null ? null : { low: r.low, high: r.high ?? r.low + 2, open: !!r.open });
function currentRange(color) {
  const h = state.ranges[color];
  return h && h.length ? normRange(h[h.length - 1]) : null;
}
const currentLow = color => currentRange(color)?.low ?? null;
function climbRange(c) { return c.rangeLow == null ? null : normRange({ low: c.rangeLow, high: c.rangeHigh, open: c.rangeOpen }); }
function snapRange(c, r) { c.rangeLow = r ? r.low : null; c.rangeHigh = r ? r.high : null; c.rangeOpen = r ? r.open : false; }
function rangeText(r) {
  if (typeof r === 'number') r = normRange({ low: r });
  if (!r) return 'not set';
  return r.open ? `V${r.low}+` : r.low === r.high ? `V${r.low}` : `V${r.low}–V${r.high}`;
}
async function setRange(color, low, high, open = false) {
  const h = state.ranges[color] || (state.ranges[color] = []);
  const next = low == null ? null : { low, high: Math.max(low, high ?? low + 2), open: !!open };
  const cur = currentRange(color);
  if (JSON.stringify(cur) === JSON.stringify(next)) return;
  h.push(next ? { ...next, since: Date.now() } : { low: null, since: Date.now() });
  await DB.setKV('ranges', state.ranges);
}
async function applyABP() {
  for (const c of COLOR_NAMES) { const r = ABP_RANGES[c]; await setRange(c, r ? r.low : null, r?.high, r?.open); }
}
function rangeListHTML() {
  const g = (v, sel) => `<option value="${v}" ${sel ? 'selected' : ''}>V${v}</option>`;
  return COLOR_NAMES.map(c => {
    const r = currentRange(c);
    const lows = `<option value="">Not used</option>` + Array.from({ length: MAX_GRADE + 1 }, (_, i) => g(i, r && r.low === i)).join('');
    const highs = r ? Array.from({ length: MAX_GRADE + 1 - r.low }, (_, i) => g(r.low + i, !r.open && r.high === r.low + i)).join('') + `<option value="open" ${r.open ? 'selected' : ''}>V${r.low}+</option>` : '';
    return `<div class="range-row">${swatch(c)}<span class="name">${c}</span>
      <select data-color="${c}" data-end="low" aria-label="${c} lowest grade">${lows}</select>
      ${r ? `<span class="to">to</span><select data-color="${c}" data-end="high" aria-label="${c} highest grade">${highs}</select>` : ''}</div>`;
  }).join('') + `<div class="actions"><button class="btn" data-a="abp">Reset to Bouldering Project grades</button></div>`;
}
function bindRangeList(root) {
  const rerender = () => { root.innerHTML = rangeListHTML(); bindRangeList(root); };
  root.querySelectorAll('select[data-color]').forEach(s => s.onchange = async () => {
    const c = s.dataset.color, r = currentRange(c);
    if (s.dataset.end === 'low') {
      const low = s.value === '' ? null : Number(s.value);
      const span = r ? r.high - r.low : 2;
      await setRange(c, low, low == null ? null : Math.min(MAX_GRADE, low + span), r?.open);
    } else if (s.value === 'open') await setRange(c, r.low, Math.min(MAX_GRADE, r.low + 2), true);
    else await setRange(c, r.low, Number(s.value), false);
    toast(`${cap(c)}: ${rangeText(currentRange(c))}`);
    rerender();
  });
  const abp = root.querySelector('[data-a=abp]');
  if (abp) abp.onclick = async () => { await applyABP(); toast('Bouldering Project grades set'); rerender(); };
}

/* ---------- grading ---------- */
function gradeText(c) { return c.grade == null ? '—' : (c.confirmed ? '' : '~') + vLabel(c.grade); }
function estimateFor(c) {
  const f = Grade.features(c.holds, c.imgW, c.imgH, c.angle);
  c.features = f;
  if (c.confirmed) return;
  const e = Grade.estimate(f, c.color, climbRange(c), state.climbs, c.id);
  c.grade = e.grade; c.method = e.method;
}
function gradePicker(c) {
  const r = climbRange(c);
  const inR = g => r && g >= r.low && (r.open ? true : g <= r.high);
  const btns = Array.from({ length: MAX_GRADE + 1 }, (_, g) =>
    `<button data-g="${g}" class="${inR(g) ? 'in' : ''} ${c.confirmed && c.grade === g ? 'cur' : ''}">V${g}</button>`).join('');
  return openSheet(`<h3>Grade</h3><p>${r ? `${cap(c.color)} is ${rangeText(r)}. ` : ''}Tap the real grade to confirm it — Chalk Log learns from confirmed climbs.</p>
    <div class="grade-grid">${btns}</div>
    <div class="actions"><button class="btn" data-a="est">Use estimate</button><button class="btn" data-a="cancel">Cancel</button></div>`,
    (el, close) => {
      el.querySelectorAll('[data-g]').forEach(b => b.onclick = () => close({ grade: Number(b.dataset.g) }));
      el.querySelector('[data-a=est]').onclick = () => close({ estimate: true });
      el.querySelector('[data-a=cancel]').onclick = () => close(null);
    });
}
async function applyGradePick(c, r) {
  if (!r) return false;
  if (r.estimate) { c.confirmed = false; estimateFor(c); }
  else { c.grade = r.grade; c.confirmed = true; }
  return true;
}

/* ---------- timeline ---------- */
function sortClimbs(list) {
  return list.sort((a, b) => (b.date > a.date ? 1 : b.date < a.date ? -1 : (b.created || 0) - (a.created || 0)));
}
function filtered() {
  const f = state.filter;
  return state.climbs.filter(c =>
    (!f.colors.length || f.colors.includes(c.color)) &&
    (!f.grades.length || f.grades.includes(c.grade)) &&
    (f.status === 'all' || (f.status === 'sent') === !!c.sent));
}
function cardHTML(c) {
  return `<button class="card" data-id="${c.id}">
    <div class="thumb">${Diagram.render(c, { thumb: true, aspect: 76 / 96 })}</div>
    <div class="meta">
      <div class="line1"><span class="grade ${c.confirmed ? '' : 'est'}">${gradeText(c)}</span>${swatch(c.color)}<span class="tag ${c.sent ? '' : 'proj'}">${c.sent ? 'Sent' : 'Project'}</span></div>
      <div class="line2">${fmtDate(c.date)} · ${cap(c.angle)} · ${c.holds.length} holds</div>
      ${c.note ? `<div class="note">${esc(c.note)}</div>` : ''}
    </div></button>`;
}
const EMPTY_ART = `<svg viewBox="0 0 120 90"><path d="M20 62c-6-14 4-30 20-34 10-3 16 4 26 0 14-6 30 2 32 18 2 14-8 26-24 26H34c-7 0-11-3-14-10z" fill="#8e4ee8" opacity=".85"/><circle cx="58" cy="48" r="5" fill="#fff" opacity=".9"/><circle cx="30" cy="30" r="2" fill="#bbb"/><circle cx="96" cy="22" r="1.5" fill="#bbb"/><circle cx="84" cy="78" r="2" fill="#bbb"/></svg>`;
function renderTimeline() {
  const list = sortClimbs(filtered());
  const tl = $('#timeline');
  const f = state.filter, active = f.colors.length || f.grades.length || f.status !== 'all';
  $('#btn-filter .dot').hidden = !active;
  $('#filter-summary').hidden = !active;
  if (active) $('#filter-summary').innerHTML = `Showing ${list.length} of ${state.climbs.length} <button id="clear-filter">Clear filter</button>`;
  if (!state.climbs.length) {
    tl.innerHTML = `<div class="empty">${EMPTY_ART}<h3>No climbs yet</h3><p>Tap <b>+</b>, snap the wall, pick the route color, and tap one of its holds.</p></div>`;
    $('#year-rail').hidden = true; return;
  }
  if (!list.length) { tl.innerHTML = `<div class="empty"><h3>Nothing matches</h3><p>Try a different filter.</p></div>`; $('#year-rail').hidden = true; return; }
  let html = '', year = null, month = null;
  const years = [];
  for (const c of list) {
    const y = c.date.slice(0, 4), m = Number(c.date.slice(5, 7));
    if (y !== year) { html += `${year ? '</div>' : ''}<div class="year" id="year-${y}" data-year="${y}"><div class="year-head">${y}</div>`; year = y; month = null; years.push(y); }
    if (m !== month) { html += `<div class="month-head">${MONTHS[m - 1]}</div>`; month = m; }
    html += cardHTML(c);
  }
  tl.innerHTML = html + '</div>';
  const rail = $('#year-rail');
  rail.hidden = years.length < 2;
  rail.innerHTML = years.map(y => `<button data-y="${y}">${y}</button>`).join('');
}
$('#timeline').addEventListener('click', e => {
  const card = e.target.closest('.card'); if (card) openDetail(card.dataset.id);
});
$('#year-rail').addEventListener('click', e => {
  const b = e.target.closest('[data-y]'); if (!b) return;
  const el = document.getElementById('year-' + b.dataset.y);
  $('#timeline').scrollTo({ top: el.offsetTop - $('#timeline').offsetTop, behavior: 'smooth' });
});
$('#filter-summary').addEventListener('click', e => { if (e.target.id === 'clear-filter') { state.filter = { colors: [], grades: [], status: 'all' }; renderTimeline(); } });

$('#btn-filter').onclick = () => {
  const f = state.filter;
  const usedColors = COLOR_NAMES.filter(c => state.climbs.some(x => x.color === c));
  const grades = [...new Set(state.climbs.map(c => c.grade).filter(g => g != null))].sort((a, b) => a - b);
  const render = el => {
    el.innerHTML = `<h3>Filter</h3>
      <span class="label">Color</span><div class="chips">${usedColors.map(c => `<button class="chip ${f.colors.includes(c) ? 'on' : ''}" data-c="${c}">${swatch(c)}${cap(c)}</button>`).join('') || '<span class="muted small">No climbs yet</span>'}</div>
      <span class="label" style="margin-top:16px">Grade</span><div class="chips">${grades.map(g => `<button class="chip ${f.grades.includes(g) ? 'on' : ''}" data-g="${g}">V${g}</button>`).join('') || '<span class="muted small">—</span>'}</div>
      <span class="label" style="margin-top:16px">Status</span><div class="seg">${['all', 'sent', 'project'].map(s => `<button data-s="${s}" class="${f.status === s ? 'on' : ''}">${cap(s)}</button>`).join('')}</div>
      <div class="actions" style="margin-top:18px"><button class="btn" data-a="clear">Clear</button><button class="btn primary" data-a="done">Done</button></div>`;
  };
  openSheet('', (el, close) => {
    render(el);
    el.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.c) { const i = f.colors.indexOf(b.dataset.c); i < 0 ? f.colors.push(b.dataset.c) : f.colors.splice(i, 1); }
      else if (b.dataset.g) { const g = Number(b.dataset.g), i = f.grades.indexOf(g); i < 0 ? f.grades.push(g) : f.grades.splice(i, 1); }
      else if (b.dataset.s) f.status = b.dataset.s;
      else if (b.dataset.a === 'clear') { f.colors = []; f.grades = []; f.status = 'all'; }
      else if (b.dataset.a === 'done') { close(); return renderTimeline(); }
      render(el); renderTimeline();
    };
  });
};

/* ---------- add / edit holds ---------- */
async function photoFromFile(file) {
  const buf = await file.arrayBuffer();
  const exif = exifDate(buf);
  const url = URL.createObjectURL(file);
  let img;
  try { img = await loadImage(url); } finally { URL.revokeObjectURL(url); }
  const iw = img.naturalWidth, ih = img.naturalHeight, s = Math.min(1, 1600 / Math.max(iw, ih));
  const c = document.createElement('canvas'); c.width = Math.round(iw * s); c.height = Math.round(ih * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
  const out = await blob.arrayBuffer();
  let date = exif;
  if (!date && file.lastModified) date = todayISO(new Date(file.lastModified));
  return { buf: out, type: 'image/jpeg', w: c.width, h: c.height, date: date || todayISO(), exif: !!exif };
}
async function imageFromBuf(buf, type) {
  const url = URL.createObjectURL(new Blob([buf], { type }));
  const img = await loadImage(url);
  return img; // URL kept alive while image is used by the editor
}

$('#btn-add').onclick = () => { $('#file-input').value = ''; $('#file-input').click(); };
$('#file-input').onchange = async e => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  try {
    const p = await photoFromFile(file);
    state.draft = {
      id: uid(), isNew: true, photoBuf: p.buf, photoType: p.type, imgW: p.w, imgH: p.h,
      date: p.date, angle: 'vertical', sent: true, note: '', color: null, sample: null, tol: 0.5,
      holds: [], confirmed: false, grade: null, rangeLow: null, rangeHigh: null, rangeOpen: false,
    };
    await openEditor(await imageFromBuf(p.buf, p.type));
  } catch (err) { console.error(err); toast(err.message || 'Could not open that photo'); }
};

async function openEditor(img) {
  const d = state.draft;
  $('#add-title').textContent = d.isNew ? 'New climb' : 'Edit climb';
  show('add');
  $('#view-add .scroll').scrollTop = 0;
  Editor.load(img, { holds: d.holds, color: d.color, sample: d.sample, tol: d.tol });
  $('#tol').value = d.tol;
  renderColorChips();
  renderAngleChips($('#angle-chips'), d.angle);
  $('#add-date').value = d.date;
  setSeg($('#sent-seg'), d.sent ? '1' : '0');
  $('#add-note').value = d.note || '';
  setMode('holds');
  if (d.holds.length) { showEditTools(true); Editor.setMode('holds'); }
  else { showEditTools(false); Editor.setMode('idle'); }
  updateHint();
  updateDraftGrade();
}
function showEditTools(on) {
  $('#editor-tools').hidden = !on; $('#editor-sub').hidden = !on; $('#details-panel').hidden = !on;
}
function renderColorChips() {
  const d = state.draft;
  const withRange = COLOR_NAMES.filter(c => currentLow(c) != null);
  let list = withRange.length ? withRange : COLOR_NAMES;
  if (d.color && !list.includes(d.color)) list = [...list, d.color];
  $('#color-chips').innerHTML = list.map(c => `<button class="chip ${d.color === c ? 'on' : ''}" data-color="${c}">${swatch(c)}${cap(c)}${currentRange(c) ? `<span class="range">${rangeText(currentRange(c))}</span>` : ''}</button>`).join('');
}
$('#color-chips').addEventListener('click', e => {
  const b = e.target.closest('[data-color]'); if (!b) return;
  const d = state.draft;
  d.color = b.dataset.color;
  snapRange(d, (!d.isNew && d.origColor === d.color) ? d.origRange : currentRange(d.color));
  Editor.setColor(d.color);
  renderColorChips();
  Editor.setMode('sample');
  updateHint();
  updateDraftGrade();
});
$('#edit-colors').onclick = async () => {
  await openSheet(`<h3>Route colors</h3><p>The grade range for each color at your gym. Only colors with a range show up when you log a climb.</p><div class="range-list">${rangeListHTML()}</div><div class="actions" style="margin-top:14px"><button class="btn primary" data-a="done">Done</button></div>`,
    (el, close) => { bindRangeList(el); el.querySelector('[data-a=done]').onclick = () => close(); });
  const d = state.draft;
  if (d && d.color) { snapRange(d, (!d.isNew && d.origColor === d.color) ? d.origRange : currentRange(d.color)); updateDraftGrade(); }
  if (d) renderColorChips();
  renderSettings();
};
function updateHint() {
  const d = state.draft, m = Editor.mode, h = $('#editor-hint');
  const cn = d.color ? `<b>${d.color}</b>` : '';
  if (!d.color) h.innerHTML = 'Pick the route color.';
  else if (m === 'sample') h.innerHTML = `Tap one ${cn} hold on the photo.`;
  else if (m === 'start') h.innerHTML = 'Tap the start hold(s) — up to two.';
  else if (m === 'top') h.innerHTML = 'Tap the top hold.';
  else if (m === 'draw') h.innerHTML = 'Trace around a hold with one finger. Tracing over a wrong outline redraws it. Two fingers zoom.';
  else h.innerHTML = 'Tap a hold to remove it · tap the wall to add one · wrong shape? use <b>Draw</b> · pinch to zoom.';
}
Editor.onSample = (nx, ny) => {
  const d = state.draft;
  d.sample = Editor.sampleAt(nx, ny);
  Editor.setSample(d.sample);
  $('#editor-busy').hidden = false;
  setTimeout(() => {
    Editor.pushUndo();
    Editor.detect();
    $('#editor-busy').hidden = true;
    Editor.setMode('holds'); setMode('holds');
    showEditTools(true); updateHint();
    if (!Editor.holds.length) toast('No holds found — try a looser match or tap holds to add them');
    else if (Editor.arrows.length) toast(`Start set from ${Editor.arrows.length} arrow${Editor.arrows.length === 1 ? '' : 's'}`);
  }, 30);
};
Editor.onChange = () => {
  const d = state.draft; if (!d) return;
  d.holds = Editor.holds;
  const n = d.holds.length;
  $('#hold-count').textContent = `${n} hold${n === 1 ? '' : 's'}`;
  $('#add-save').disabled = !(n && d.color);
  updateDraftGrade();
};
function updateDraftGrade() {
  const d = state.draft; if (!d) return;
  if (d.color && d.holds.length) estimateFor(d);
  const b = $('#add-grade');
  b.textContent = d.rangeLow == null && !d.confirmed ? 'Set range' : gradeText(d);
  b.classList.toggle('est', !d.confirmed);
  $('#grade-why').textContent = d.confirmed ? 'confirmed' : d.rangeLow == null ? (d.color ? `no range for ${d.color}` : '') : d.method === 'knn' ? 'estimated from your confirmed climbs' : `estimated · ${d.color} ${rangeText(climbRange(d))}`;
}
function setMode(m) { $$('#mode-seg button').forEach(b => b.classList.toggle('on', b.dataset.mode === m)); }
$('#mode-seg').addEventListener('click', e => {
  const b = e.target.closest('[data-mode]'); if (!b) return;
  setMode(b.dataset.mode); Editor.setMode(b.dataset.mode); updateHint();
});
$('#undo-btn').onclick = () => Editor.undo();
$('#zoom-reset').onclick = () => Editor.resetZoom();
$('#resample').onclick = () => { Editor.setMode('sample'); updateHint(); };
$('#tol').onchange = e => {
  const d = state.draft; d.tol = Number(e.target.value); Editor.setTol(d.tol);
  if (d.sample) { Editor.pushUndo(); Editor.detect(); }
};
function renderAngleChips(root, cur) {
  root.innerHTML = ANGLES.map(a => `<button class="chip ${a === cur ? 'on' : ''}" data-angle="${a}">${cap(a)}</button>`).join('');
}
function setSeg(root, v) { root.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === v)); }
$('#angle-chips').addEventListener('click', e => {
  const b = e.target.closest('[data-angle]'); if (!b) return;
  state.draft.angle = b.dataset.angle; renderAngleChips($('#angle-chips'), state.draft.angle); updateDraftGrade();
});
$('#sent-seg').addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (!b) return; state.draft.sent = b.dataset.v === '1'; setSeg($('#sent-seg'), b.dataset.v); });
$('#add-date').onchange = e => { if (e.target.value) state.draft.date = e.target.value; else e.target.value = state.draft.date; };
$('#add-note').oninput = e => { state.draft.note = e.target.value; };
$('#add-grade').onclick = async () => {
  const d = state.draft;
  if (!d.color) return toast('Pick a color first');
  if (d.rangeLow == null && !d.confirmed) return $('#edit-colors').click();
  if (await applyGradePick(d, await gradePicker(d))) updateDraftGrade();
};
$('#add-cancel').onclick = () => {
  const d = state.draft; state.draft = null;
  if (d && !d.isNew) openDetail(d.id); else show('home');
};
$('#add-save').onclick = async () => {
  const d = state.draft;
  if (!d || !d.holds.length || !d.color) return;
  $('#add-save').disabled = true;
  try {
    estimateFor(d);
    const climb = {
      id: d.id, date: d.date, color: d.color, angle: d.angle, sent: d.sent, note: d.note.trim(),
      holds: d.holds.map(h => ({ id: h.id, pts: h.pts, cx: h.cx, cy: h.cy, area: h.area, ...(h.role ? { role: h.role } : {}), ...(h.circle ? { circle: true } : {}), ...(h.drawn ? { drawn: true } : {}) })),
      imgW: d.imgW, imgH: d.imgH, sample: d.sample, tol: d.tol,
      grade: d.grade, confirmed: d.confirmed, rangeLow: d.rangeLow, rangeHigh: d.rangeHigh, rangeOpen: d.rangeOpen, method: d.method, features: d.features,
      created: d.created || Date.now(), updated: Date.now(),
    };
    if (d.isNew) await DB.putPhoto(climb.id, d.photoBuf, d.photoType);
    await DB.putClimb(climb);
    state.draft = null;
    await refresh();
    if (d.isNew) { show('home'); toast(`Saved ${climb.color} ${gradeText(climb)}`); }
    else openDetail(climb.id);
  } catch (err) { console.error(err); toast('Could not save: ' + err.message); $('#add-save').disabled = false; }
};

/* ---------- detail ---------- */
let photoURL = null;
function openDetail(id) {
  const c = state.climbs.find(x => x.id === id);
  if (!c) return show('home');
  state.detailId = id;
  $('#show-photo').checked = false;
  renderDetail(c);
  show('detail');
  $('#view-detail .scroll').scrollTop = 0;
}
function renderDetail(c) {
  $('#detail-title').textContent = `${cap(c.color)} · ${fmtDate(c.date)}`;
  if ($('#show-photo').checked && photoURL) $('#detail-diagram').innerHTML = `<img src="${photoURL}" alt="Wall photo">`;
  else $('#detail-diagram').innerHTML = Diagram.render(c);
  $('#detail-diagram').style.aspectRatio = `${c.imgW} / ${c.imgH}`;
  const gb = $('#detail-grade'); gb.textContent = gradeText(c); gb.classList.toggle('est', !c.confirmed);
  setSeg($('#detail-sent'), c.sent ? '1' : '0');
  $('#detail-colors').innerHTML = COLOR_NAMES.filter(x => x === c.color || currentLow(x) != null || !COLOR_NAMES.some(y => currentLow(y) != null))
    .map(x => `<button class="chip ${x === c.color ? 'on' : ''}" data-color="${x}">${swatch(x)}${cap(x)}</button>`).join('');
  renderAngleChips($('#detail-angles'), c.angle);
  $('#detail-date').value = c.date;
  $('#detail-note').value = c.note || '';
}
const detailClimb = () => state.climbs.find(x => x.id === state.detailId);
async function saveDetail(c, rerender = true) {
  c.updated = Date.now();
  await DB.putClimb(c);
  renderTimeline();
  if (rerender) renderDetail(c);
}
$('#detail-back').onclick = () => { show('home'); };
$('#show-photo').onchange = async e => {
  const c = detailClimb();
  if (e.target.checked) {
    const blob = await DB.getPhoto(c.id);
    if (photoURL) URL.revokeObjectURL(photoURL);
    photoURL = blob ? URL.createObjectURL(blob) : null;
    if (!photoURL) { toast('Photo not found'); e.target.checked = false; }
  }
  renderDetail(c);
};
$('#detail-grade').onclick = async () => {
  const c = detailClimb();
  if (c.rangeLow == null && !c.confirmed && currentRange(c.color)) snapRange(c, currentRange(c.color));
  if (await applyGradePick(c, await gradePicker(c))) saveDetail(c);
};
$('#detail-sent').addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (!b) return; const c = detailClimb(); c.sent = b.dataset.v === '1'; saveDetail(c); });
$('#detail-colors').addEventListener('click', e => {
  const b = e.target.closest('[data-color]'); if (!b) return;
  const c = detailClimb(); if (c.color === b.dataset.color) return;
  c.color = b.dataset.color; snapRange(c, currentRange(c.color));
  const cr = climbRange(c);
  if (c.confirmed && cr && (c.grade < cr.low || (!cr.open && c.grade > cr.high))) c.confirmed = false;
  estimateFor(c); saveDetail(c);
});
$('#detail-angles').addEventListener('click', e => {
  const b = e.target.closest('[data-angle]'); if (!b) return;
  const c = detailClimb(); c.angle = b.dataset.angle; estimateFor(c); saveDetail(c);
});
$('#detail-date').onchange = e => { const c = detailClimb(); if (e.target.value) { c.date = e.target.value; saveDetail(c); } else e.target.value = c.date; };
$('#detail-note').onchange = e => { const c = detailClimb(); c.note = e.target.value.trim(); saveDetail(c, false); };
$('#detail-delete').onclick = async () => {
  const c = detailClimb();
  if (!(await confirmSheet('Delete this climb?', `The ${c.color} climb from ${fmtDate(c.date)} and its photo will be removed from this phone.`))) return;
  await DB.deleteClimb(c.id);
  await refresh();
  show('home'); toast('Climb deleted');
};
$('#detail-edit-holds').onclick = async () => {
  const c = detailClimb();
  const blob = await DB.getPhoto(c.id);
  if (!blob) return toast('Photo not found');
  state.draft = { ...JSON.parse(JSON.stringify(c)), isNew: false, origColor: c.color, origRange: climbRange(c) };
  await openEditor(await imageFromBuf(await blob.arrayBuffer(), blob.type));
};

/* ---------- stats ---------- */
function renderStats() {
  const cl = sortClimbs([...state.climbs]).reverse();
  const sends = cl.filter(c => c.sent && c.grade != null);
  const hardest = sends.length ? Math.max(...sends.map(c => c.grade)) : null;
  const body = $('#stats-body');
  if (!cl.length) { body.innerHTML = `<div class="empty"><h3>No stats yet</h3><p>Log a few climbs first.</p></div>`; return; }
  // months from first to last climb
  const mk = d => d.slice(0, 7);
  const months = [];
  { let [y, m] = cl[0].date.split('-').map(Number); const [ly, lm] = cl[cl.length - 1].date.split('-').map(Number);
    while (y < ly || (y === ly && m <= lm)) { months.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } } }
  const per = Object.fromEntries(months.map(k => [k, { n: 0, sent: 0, max: null }]));
  for (const c of cl) { const p = per[mk(c.date)]; p.n++; if (c.sent) { p.sent++; if (c.grade != null) p.max = Math.max(p.max ?? -1, c.grade); } }
  const mLabel = k => MONTHS[Number(k.slice(5)) - 1].slice(0, 3) + (months.length > 12 || k.endsWith('-01') || k === months[0] ? ` ’${k.slice(2, 4)}` : '');
  const W = 340, H = 150, P = { l: 28, r: 8, t: 10, b: 24 };
  // hardest send line
  const pts = months.map((k, i) => ({ i, k, v: per[k].max })).filter(p => p.v != null);
  const gMax = Math.max(1, hardest ?? 1), gMin = 0;
  const xOf = i => P.l + (months.length === 1 ? (W - P.l - P.r) / 2 : i * (W - P.l - P.r) / (months.length - 1));
  const yOf = v => P.t + (H - P.t - P.b) * (1 - (v - gMin) / (gMax - gMin || 1));
  const every = Math.ceil(months.length / 6);
  const xLabels = months.map((k, i) => i % every === 0 ? `<text x="${xOf(i)}" y="${H - 6}" text-anchor="middle">${mLabel(k)}</text>` : '').join('');
  const yTicks = Array.from({ length: gMax - gMin + 1 }, (_, g) => g).filter(g => gMax <= 8 || g % 2 === 0)
    .map(g => `<line x1="${P.l}" x2="${W - P.r}" y1="${yOf(g)}" y2="${yOf(g)}" stroke="var(--line)"/><text x="${P.l - 6}" y="${yOf(g) + 4}" text-anchor="end">V${g}</text>`).join('');
  const line = pts.map((p, j) => `${j ? 'L' : 'M'}${xOf(p.i).toFixed(1)},${yOf(p.v).toFixed(1)}`).join('');
  const lineSVG = `<svg viewBox="0 0 ${W} ${H}" id="chart-hardest">${yTicks}${xLabels}<path d="${line}" fill="none" stroke="var(--ink)" stroke-width="2.2" stroke-linejoin="round"/>${pts.map(p => `<circle cx="${xOf(p.i)}" cy="${yOf(p.v)}" r="3.5" fill="var(--card)" stroke="var(--ink)" stroke-width="2"/>`).join('')}</svg>`;
  // climbs per month (last 12 months shown)
  const recent = months.slice(-12), nMax = Math.max(...recent.map(k => per[k].n), 1);
  const bw = (W - P.l - P.r) / recent.length;
  const bars = recent.map((k, i) => {
    const x = P.l + i * bw + bw * 0.15, w = bw * 0.7, hN = (H - P.t - P.b) * per[k].n / nMax, hS = (H - P.t - P.b) * per[k].sent / nMax;
    return `<rect x="${x}" y="${H - P.b - hN}" width="${w}" height="${hN}" rx="3" fill="var(--line)"/><rect x="${x}" y="${H - P.b - hS}" width="${w}" height="${hS}" rx="3" fill="var(--ink)"/>` +
      `${per[k].n ? `<text x="${x + w / 2}" y="${H - P.b - hN - 3}" text-anchor="middle">${per[k].n}</text>` : ''}<text x="${x + w / 2}" y="${H - 6}" text-anchor="middle">${MONTHS[Number(k.slice(5)) - 1][0]}</text>`;
  }).join('');
  const monthSVG = `<svg viewBox="0 0 ${W} ${H}" id="chart-months">${bars}</svg>`;
  // count per grade
  const gs = cl.filter(c => c.grade != null).map(c => c.grade);
  const gLo = gs.length ? Math.min(...gs) : 0, gHi = gs.length ? Math.max(...gs) : 0;
  const rows = [];
  for (let g = gHi; g >= gLo; g--) rows.push({ g, s: cl.filter(c => c.grade === g && c.sent).length, p: cl.filter(c => c.grade === g && !c.sent).length });
  const cMax = Math.max(1, ...rows.map(r => r.s + r.p));
  const rh = 24, GH = rows.length * rh + 4;
  const gradeSVG = `<svg viewBox="0 0 ${W} ${GH}" id="chart-grades">${rows.map((r, i) => {
    const y = i * rh + 2, ws = (W - 70) * r.s / cMax, wp = (W - 70) * r.p / cMax;
    return `<text x="0" y="${y + 15}" style="fill:var(--ink);font-weight:700;font-size:13px">V${r.g}</text><rect x="36" y="${y + 3}" width="${ws}" height="16" rx="3" fill="var(--ink)"/><rect x="${36 + ws}" y="${y + 3}" width="${wp}" height="16" rx="3" fill="var(--line)"/><text x="${40 + ws + wp}" y="${y + 15}">${r.s + r.p}</text>`;
  }).join('')}</svg>`;
  body.innerHTML = `
    <div class="kpis"><div class="kpi"><b>${cl.length}</b><span>climbs</span></div><div class="kpi"><b>${cl.filter(c => c.sent).length}</b><span>sends</span></div><div class="kpi"><b>${hardest != null ? 'V' + hardest : '—'}</b><span>hardest send</span></div></div>
    <div class="stat-card"><h3>Hardest send by month</h3>${pts.length ? lineSVG : '<p class="muted small">No graded sends yet.</p>'}</div>
    <div class="stat-card"><h3>Climbs per month</h3>${monthSVG}<p class="small muted" style="margin:6px 0 0">Dark = sent, light = project. Last ${recent.length} month${recent.length > 1 ? 's' : ''}.</p></div>
    <div class="stat-card"><h3>Climbs per grade</h3>${gs.length ? gradeSVG : '<p class="muted small">No graded climbs yet.</p>'}</div>
    <div class="bottom-space"></div>`;
}
$('#btn-stats').onclick = () => { renderStats(); show('stats'); };
$('#stats-back').onclick = () => show('home');

/* ---------- settings / backup ---------- */
function renderSettings() {
  $('#range-list').innerHTML = rangeListHTML();
  bindRangeList($('#range-list'));
  if (navigator.storage && navigator.storage.estimate) {
    navigator.storage.estimate().then(async e => {
      const p = navigator.storage.persisted ? await navigator.storage.persisted() : false;
      $('#storage-info').textContent = `${state.climbs.length} climbs · ${(e.usage / 1048576).toFixed(1)} MB used · storage ${p ? 'persistent' : 'best-effort'}`;
    });
  }
}
$('#btn-settings').onclick = () => { renderSettings(); show('settings'); };
$('#settings-back').onclick = () => { renderTimeline(); show('home'); };

async function exportData() {
  const climbs = await DB.allClimbs();
  const out = [];
  for (const c of climbs) {
    const b = await DB.getPhoto(c.id);
    out.push({ ...c, photo: b ? await blobToDataURL(b) : null });
  }
  return { app: 'chalk-log', version: 1, exportedAt: new Date().toISOString(), ranges: state.ranges, climbs: out };
}
$('#btn-export').onclick = async () => {
  try {
    const data = await exportData();
    const name = `chalk-log-${todayISO()}.json`;
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const file = new File([blob], name, { type: 'application/json' });
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    if (ios && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Chalk Log backup' }).catch(() => {});
    } else {
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
    toast(`Exported ${data.climbs.length} climbs`);
  } catch (err) { console.error(err); toast('Export failed: ' + err.message); }
};
async function importData(data) {
  if (!data || data.app !== 'chalk-log' || !Array.isArray(data.climbs)) throw new Error('Not a Chalk Log backup');
  let n = 0;
  for (const c of data.climbs) {
    if (!c.id || !Array.isArray(c.holds)) continue;
    const { photo, ...climb } = c;
    if (photo) await DB.putPhoto(c.id, await dataURLToBuffer(photo), photo.slice(5, photo.indexOf(';')) || 'image/jpeg');
    await DB.putClimb(climb); n++;
  }
  if (data.ranges) {
    for (const [col, hist] of Object.entries(data.ranges)) if (COLORS[col] && !(state.ranges[col] && state.ranges[col].length)) state.ranges[col] = hist;
    await DB.setKV('ranges', state.ranges);
  }
  await refresh();
  return n;
}
$('#btn-import').onclick = () => { $('#import-input').value = ''; $('#import-input').click(); };
$('#import-input').onchange = async e => {
  const f = e.target.files && e.target.files[0]; if (!f) return;
  try { const n = await importData(JSON.parse(await f.text())); renderSettings(); toast(`Imported ${n} climb${n === 1 ? '' : 's'}`); }
  catch (err) { console.error(err); toast('Import failed: ' + err.message); }
};

/* ---------- boot ---------- */
async function refresh() {
  state.climbs = await DB.allClimbs();
  renderTimeline();
}
async function boot() {
  Editor.init($('#editor-canvas'), $('#editor-wrap'));
  state.ranges = await DB.getKV('ranges', {});
  // one-time: load Bouldering Project's color grades (older climbs keep the ranges they were logged with)
  if (!(await DB.getKV('abpPreset'))) { await applyABP(); await DB.setKV('abpPreset', 1); }
  await refresh();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    // Updates: the browser checks sw.js on launch and whenever the app comes back to the foreground. When a new
    // version takes over, reload so the new code runs now, not on some later launch. If a climb is being edited,
    // wait until it is saved or cancelled.
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(err => console.warn('SW', err));
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return; // first install, nothing to refresh
      state.updateReady = true;
      if (!state.draft) location.reload();
    });
  }
  $('#app-build').textContent = `Version ${APP_BUILD}`;
  document.documentElement.dataset.ready = '1';
}
window.__chalk = { state, DB, Editor, Detect, Grade, Diagram, refresh, exportData, importData, setRange, applyABP, currentRange, rangeText, climbRange, openDetail, renderStats, show };
boot();
