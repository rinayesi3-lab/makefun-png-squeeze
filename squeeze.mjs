// One screenshot in, its smallest lossless PNG out.
import { deflateSync } from 'node:zlib';
import { readPng, writePng } from './png.mjs';
import { formsOf, strategies } from './forms.mjs';
import { zopfliZlib } from './deflate.mjs';

const SCREEN = { level: 6, memLevel: 9 };

function overhead(f) { return (f.plte ? f.plte.length + 12 : 0) + (f.trns ? f.trns.length + 12 : 0); }

function same(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function squeeze(input, opts = {}) {
  const img = readPng(input);
  const { width: w, height: h, rgba } = img;
  const { forms } = formsOf(rgba, w, h);
  // screen every form and strategy by zlib
  const cands = [];
  for (const f of forms) {
    // a palette by count or by hue, or any palette of a grey image, is tried unfiltered only; the others with the
    // filters that win on screenshots (none, up, Paeth, and the two per-row heuristics)
    const few = f.ct === 3 && (f.name !== 'pal-luma' || forms[0].name === 'grey');
    for (const s of strategies(f, h, few ? { fixed: [0], heuristics: false } : { fixed: [0, 2, 4] })) {
      const z = deflateSync(s.data, SCREEN);
      cands.push({ form: f, strat: s, size: z.length + overhead(f) });
    }
  }
  cands.sort((a, b) => a.size - b.size || 0);
  // brute force (each row's filter by zlib after the 32 KiB before it) on the best form, unless a palette by count or hue;
  // the optimal deflate favours it over its zlib size, so it is written when within 0.7% of the best
  const bf = cands[0].form;
  if (opts.brute !== false && !(bf.ct === 3 && bf.name !== 'pal-luma')) {
    const [s] = strategies(bf, h, { fixed: [], heuristics: false, brute: true });
    const z = deflateSync(s.data, SCREEN).length + overhead(bf);
    if (z <= cands[0].size * (opts.slack ?? 1.007)) cands.unshift({ form: bf, strat: s, size: z });
  }
  if (opts.debug) console.error('cands', cands.slice(0, 6).map((c) => c.form.name + '/' + c.strat.name + '=' + c.size).join(' '));
  const tries = opts.tries ?? 1;
  let best = null;
  const keep = (png) => { if (!best || png.length < best.length) best = png; };
  for (let k = 0; k < Math.min(tries, cands.length); k++) {
    const { form: f, strat: s } = cands[k];
    let png = null;
    try {
      png = writePng(w, h, f.ct, f.plte, f.trns, zopfliZlib(s.data, { bt: 512, period: f.bpp, // a large image: a shallower tree, one whole-stream pass
         ...(s.data.length > 2000000 ? { iters: 1, blockIters: 2, bt: 256 } : {}), ...(opts.deflate ?? {}) }));
      if (!same(readPng(png).rgba, rgba)) png = null;
    } catch { png = null; }
    if (!png) {
      // zlib's own stream, should this encoder ever fail
      png = writePng(w, h, f.ct, f.plte, f.trns, deflateSync(s.data, { level: 9, memLevel: 9 }));
      if (!same(readPng(png).rgba, rgba)) continue;
    }
    keep(png);
  }
  if (!best) best = writePng(w, h, 6, null, null, deflateSync(Buffer.concat([...rowsOf(rgba, w, h)]), { level: 9 }));
  return best;
}

function* rowsOf(rgba, w, h) {
  for (let y = 0; y < h; y++) { yield Uint8Array.of(0); yield rgba.subarray(y * w * 4, (y + 1) * w * 4); }
}
