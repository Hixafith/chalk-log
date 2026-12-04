'use strict';
// Minimal EXIF reader: returns DateTimeOriginal (or DateTime) as 'YYYY-MM-DD', or null.
function exifDate(buf) {
  try {
    const v = new DataView(buf);
    if (v.getUint16(0) !== 0xFFD8) return null;
    let off = 2;
    while (off + 4 < v.byteLength) {
      const marker = v.getUint16(off);
      const len = v.getUint16(off + 2);
      if (marker === 0xFFE1 && v.getUint32(off + 4) === 0x45786966) return readTiff(v, off + 10);
      if ((marker & 0xFF00) !== 0xFF00 || marker === 0xFFDA) break;
      off += 2 + len;
    }
  } catch (e) { /* ignore */ }
  return null;
}
function readTiff(v, t) {
  const le = v.getUint16(t) === 0x4949;
  const u16 = o => v.getUint16(t + o, le), u32 = o => v.getUint32(t + o, le);
  const str = (o, n) => { let s = ''; for (let i = 0; i < n; i++) { const c = v.getUint8(t + o + i); if (!c) break; s += String.fromCharCode(c); } return s; };
  function scan(ifd, want) {
    const n = u16(ifd); const out = {};
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12, tag = u16(e);
      if (want.includes(tag)) {
        const type = u16(e + 2), cnt = u32(e + 4);
        out[tag] = type === 2 ? str(cnt > 4 ? u32(e + 8) : e + 8, cnt) : u32(e + 8);
      }
    }
    return out;
  }
  const ifd0 = scan(u32(4), [0x8769, 0x0132]);
  let dt = null;
  if (ifd0[0x8769]) dt = scan(ifd0[0x8769], [0x9003])[0x9003];
  dt = dt || ifd0[0x0132];
  const m = dt && /^(\d{4}):(\d{2}):(\d{2})/.exec(dt);
  if (!m || m[1] === '0000') return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}
