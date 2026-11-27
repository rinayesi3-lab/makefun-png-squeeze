// The forms an image can be written in losslessly, and the per-row filter strategies.
import { deflateSync, constants } from 'node:zlib';
import { filterRow } from './png.mjs';

/** Every lossless form worth trying: {name, ct, bpp, stride, samples, plte, trns}. */
export function formsOf(rgba, w, h) {
  const n = w * h;
  const u32 = new Uint32Array(rgba.buffer, rgba.byteOffset, n);
  let opaque = true, grey = true;
  const counts = new Map();
  let many = false;
  for (let i = 0, d = 0; i < n; i++, d += 4) {
    if (rgba[d + 3] !== 255) opaque = false;
    if (rgba[d] !== rgba[d + 1] || rgba[d] !== rgba[d + 2]) grey = false;
    if (!many) {
      const c = u32[i];
      const k = counts.get(c);
      if (k === undefined) { if (counts.size === 256) many = true; else counts.set(c, 1); }
      else counts.set(c, k + 1);
    }
  }
  const forms = [];
  const key = opaque ? null : transparentKey(rgba, grey);
  if (grey) {
    if (opaque || key !== null) {
      const s = new Uint8Array(n);
      for (let i = 0; i < n; i++) s[i] = rgba[i * 4];
      forms.push({ name: 'grey', ct: 0, bpp: 1, samples: s, plte: null, trns: key === null ? null : Uint8Array.of(0, key) });
    } else {
      const s = new Uint8Array(n * 2);
      for (let i = 0; i < n; i++) { s[i * 2] = rgba[i * 4]; s[i * 2 + 1] = rgba[i * 4 + 3]; }
      forms.push({ name: 'greyalpha', ct: 4, bpp: 2, samples: s, plte: null, trns: null });
    }
  }
  if (!many) {
    const colours = [...counts.entries()].map(([word, count]) => {
      const b = new Uint8Array(Uint32Array.of(word).buffer);
      return { word, count, r: b[0], g: b[1], b: b[2], a: b[3] };
    });
    const first = new Map();
    for (let i = 0; i < n && first.size < counts.size; i++) if (!first.has(u32[i])) first.set(u32[i], first.size);
    for (const c of colours) c.first = first.get(c.word);
    for (const order of ['count', 'luma', 'hue']) forms.push(paletteForm(u32, n, colours, order));
  }
  if (!grey && many) {
    if (opaque || key !== null) {
      const s = new Uint8Array(n * 3);
      for (let i = 0; i < n; i++) { s[i * 3] = rgba[i * 4]; s[i * 3 + 1] = rgba[i * 4 + 1]; s[i * 3 + 2] = rgba[i * 4 + 2]; }
      forms.push({ name: 'rgb', ct: 2, bpp: 3, samples: s, plte: null, trns: key === null ? null : Uint8Array.of(0, key >> 16, 0, (key >> 8) & 255, 0, key & 255) });
    } else forms.push({ name: 'rgba', ct: 6, bpp: 4, samples: rgba, plte: null, trns: null });
  }
  for (const f of forms) f.stride = w * f.bpp;
  return { forms, paletteable: !many, grey, opaque };
}

function transparentKey(rgba, grey) {
  let key = -1;
  for (let d = 0; d < rgba.length; d += 4) {
    const a = rgba[d + 3];
    if (a === 255) continue;
    if (a !== 0) return null;
    const v = grey ? rgba[d] : (rgba[d] << 16) | (rgba[d + 1] << 8) | rgba[d + 2];
    if (key === -1) key = v; else if (key !== v) return null;
  }
  if (key === -1) return null;
  for (let d = 0; d < rgba.length; d += 4) {
    if (rgba[d + 3] !== 255) continue;
    const v = grey ? rgba[d] : (rgba[d] << 16) | (rgba[d + 1] << 8) | rgba[d + 2];
    if (v === key) return null;
  }
  return key;
}

function hueOf(c) {
  const mx = Math.max(c.r, c.g, c.b), mn = Math.min(c.r, c.g, c.b);
  if (mx === mn) return -1;
  let hh;
  if (mx === c.r) hh = ((c.g - c.b) / (mx - mn) + 6) % 6; else if (mx === c.g) hh = (c.b - c.r) / (mx - mn) + 2; else hh = (c.r - c.g) / (mx - mn) + 4;
  return hh;
}

function paletteForm(u32, n, colours, order) {
  const lum = (c) => 299 * c.r + 587 * c.g + 114 * c.b;
  const entries = [...colours].sort((x, y) => {
    const ta = x.a === 255 ? 1 : 0, tb = y.a === 255 ? 1 : 0;
    if (ta !== tb) return ta - tb;
    if (ta === 0 && x.a !== y.a) return x.a - y.a;
    if (order === 'first') return x.first - y.first;
    if (order === 'luma') return lum(x) - lum(y) || x.word - y.word;
    if (order === 'hue') return hueOf(x) - hueOf(y) || lum(x) - lum(y) || x.word - y.word;
    return y.count - x.count || x.word - y.word;
  });
  const index = new Map(entries.map((c, i) => [c.word, i]));
  const plte = new Uint8Array(entries.length * 3);
  let transparent = 0;
  entries.forEach((c, i) => { plte[i * 3] = c.r; plte[i * 3 + 1] = c.g; plte[i * 3 + 2] = c.b; if (c.a !== 255) transparent = i + 1; });
  const trns = transparent === 0 ? null : Uint8Array.from(entries.slice(0, transparent), (c) => c.a);
  const s = new Uint8Array(n);
  let last = -1, li = 0;
  for (let i = 0; i < n; i++) { const c = u32[i]; if (c !== last) { last = c; li = index.get(c); } s[i] = li; }
  return { name: 'pal-' + order, ct: 3, bpp: 1, samples: s, plte, trns };
}

/** Filter the whole image with each row's filter given by choose(y, rows) -> type. */
function filterAll(form, h, chooser) {
  const { stride, bpp, samples } = form;
  const out = new Uint8Array(h * (stride + 1));
  const zero = new Uint8Array(stride);
  const tmp = [0, 1, 2, 3, 4].map(() => new Uint8Array(stride));
  const types = new Uint8Array(h);
  for (let y = 0; y < h; y++) {
    const cur = samples.subarray(y * stride, (y + 1) * stride);
    const prev = y ? samples.subarray((y - 1) * stride, y * stride) : zero;
    const t = chooser(y, cur, prev, tmp, out, y * (stride + 1));
    types[y] = t;
    out[y * (stride + 1)] = t;
    filterRow(t, cur, prev, bpp, out.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
  }
  return { data: out, types };
}

function absSum(row) {
  let s = 0;
  for (let i = 0; i < row.length; i++) { const v = row[i]; s += v < 128 ? v : 256 - v; }
  return s;
}

const LOG = new Float64Array(65537);
for (let i = 1; i < LOG.length; i++) LOG[i] = i * Math.log2(i);
function entropy(row, hist) {
  hist.fill(0);
  for (let i = 0; i < row.length; i++) hist[row[i]]++;
  let s = 0;
  for (let i = 0; i < 256; i++) s += LOG[hist[i]];
  return LOG[row.length] - s;
}

/** Filter strategies: each returns {data, types, name}. */
export function strategies(form, h, opts = {}) {
  const { stride, bpp } = form;
  const res = [];
  const fixed = opts.fixed ?? [0, 1, 2, 3, 4];
  for (const t of fixed) res.push({ name: 'f' + t, ...filterAll(form, h, () => t) });
  if (opts.heuristics !== false) {
    res.push({ name: 'minsum', ...filterAll(form, h, (y, cur, prev, tmp) => {
      let best = 0, bs = Infinity;
      for (let t = 0; t < 5; t++) { filterRow(t, cur, prev, bpp, tmp[t]); const s = absSum(tmp[t]); if (s < bs) { bs = s; best = t; } }
      return best;
    }) });
    const hist = new Int32Array(256);
    res.push({ name: 'entropy', ...filterAll(form, h, (y, cur, prev, tmp) => {
      let best = 0, bs = Infinity;
      for (let t = 0; t < 5; t++) { filterRow(t, cur, prev, bpp, tmp[t]); const s = entropy(tmp[t], hist); if (s < bs) { bs = s; best = t; } }
      return best;
    }) });
  }
  if (opts.brute) {
    const level = opts.bruteLevel ?? 6;
    res.push({ name: 'brute', ...filterAll(form, h, (y, cur, prev, tmp, out, at) => {
      const ctx = out.subarray(Math.max(0, at - (opts.bruteDict ?? 32768)), at);
      let best = 0, bs = Infinity;
      for (let t = 0; t < 5; t++) {
        filterRow(t, cur, prev, bpp, tmp[t]);
        const z = deflateSync(tmp[t], { level, memLevel: opts.bruteMem ?? 9, windowBits: opts.bruteWin ?? 15, dictionary: ctx.length ? ctx : undefined });
        if (z.length < bs) { bs = z.length; best = t; }
      }
      return best;
    }) });
  }
  return res;
}

export function zsize(data, level = 9) {
  return deflateSync(data, { level, memLevel: 9, strategy: constants.Z_DEFAULT_STRATEGY }).length;
}
