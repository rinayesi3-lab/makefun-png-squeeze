// An optimal-parsing DEFLATE encoder in the manner of zopfli: every position's matches found once by hash chains,
// a shortest path over the bytes under an iterated symbol cost model, the LZ77 stream split into blocks, each block
// re-optimised under its own model and written with its own length-limited Huffman codes. Deterministic: no clock,
// no randomness; the work done is fixed by the data.

const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

const LSYM = new Uint16Array(259); // length -> code index 0..28
for (let c = 0; c < 29; c++) for (let l = LBASE[c]; l < (c < 28 ? LBASE[c + 1] : 259); l++) LSYM[l] = c;
LSYM[258] = 28;
const DSYM = new Uint8Array(32769);
for (let c = 0; c < 30; c++) for (let d = DBASE[c]; d < (c < 29 ? DBASE[c + 1] : 32769); d++) DSYM[d] = c;

const WINDOW = 32768;
const MAXLEN = 258;

/** Every position's matches: for position i, pairs (len, dist) at pstart[i]..pstart[i+1], lengths increasing. */
function findMatches(D, chainLimit, shortcut = true, nice = 258) {
  const N = D.length;
  const HBITS = 16, HSIZE = 1 << HBITS;
  const head = new Int32Array(HSIZE).fill(-1);
  const prev = new Int32Array(Math.min(N, WINDOW)).fill(-1); // circular
  const pstart = new Int32Array(N + 1);
  let cap = N * 3 + 1024;
  let plen = new Uint16Array(cap), pdist = new Uint16Array(cap);
  let np = 0;
  // run of equal bytes starting at i, capped
  const same = new Uint16Array(N);
  for (let i = N - 1; i >= 0; i--) same[i] = i + 1 < N && D[i + 1] === D[i] ? Math.min(same[i + 1] + 1, 65535) : 0;
  // the chains run over 4-byte hashes; a 3-byte match is looked up alone, its nearest position kept in head3
  const head3 = new Int32Array(1 << 16).fill(-1);
  const key3 = (i) => (D[i] << 16) | (D[i + 1] << 8) | D[i + 2];
  const hashAt = (i) => ((((D[i] << 24) | (D[i + 1] << 16) | (D[i + 2] << 8) | D[i + 3]) * 2654435761) >>> (32 - HBITS));
  const insert = (i) => {
    if (i + 2 < N) head3[((key3(i) * 2654435761) >>> 16)] = i;
    if (i + 3 < N) { const h = hashAt(i); prev[i & (WINDOW - 1)] = head[h]; head[h] = i; }
  };
  let i = 0, lastL = 0, lastD = 0;
  while (i < N) {
    pstart[i] = np;
    const maxl = Math.min(MAXLEN, N - i);
    if (maxl < 3) { insert(i); i++; lastL = 0; continue; }
    if (np + 300 > cap) { cap = Math.ceil(cap * 1.5) + 1024; const a = new Uint16Array(cap); a.set(plen.subarray(0, np)); plen = a; const b = new Uint16Array(cap); b.set(pdist.subarray(0, np)); pdist = b; }
    let best = 2, bestd = 0;
    {
      // the nearest 3-byte match
      const p3 = head3[((key3(i) * 2654435761) >>> 16)];
      if (p3 >= 0 && i - p3 <= WINDOW && D[p3] === D[i] && D[p3 + 1] === D[i + 1] && D[p3 + 2] === D[i + 2]) {
        const s3 = same[p3], s0 = same[i];
        let l = (s3 < s0 ? s3 : s0) + 1;
        if (l < 3) l = 3;
        if (i - p3 === lastD && lastL - 1 > l) l = lastL - 1;
        if (l > maxl) l = maxl;
        while (l < maxl && D[p3 + l] === D[i + l]) l++;
        best = l; bestd = i - p3; plen[np] = l; pdist[np] = bestd; np++;
      }
    }
    let p = maxl >= 4 && best < maxl ? head[hashAt(i)] : -1;
    let chain = chainLimit;
    const si = same[i];
    // the previous position's longest match, one byte on: known to hold lastL - 1 bytes at lastD
    let kd = lastL >= 4 && lastD <= i ? lastD : 0;
    const kl = lastL - 1;
    for (;;) {
      const atEnd = !(p >= 0 && i - p <= WINDOW && chain > 0);
      if (kd > 0 && (atEnd || i - p >= kd)) {
        if (kl > best) {
          let l = kl > maxl ? maxl : kl;
          const q = i - kd;
          while (l < maxl && D[q + l] === D[i + l]) l++;
          if (l > best) { best = l; bestd = kd; plen[np] = l; pdist[np] = kd; np++; }
        }
        if (!atEnd && i - p === kd) { const q = prev[p & (WINDOW - 1)]; p = q >= p ? -1 : q; }
        kd = 0;
        if (best >= maxl) break;
        continue;
      }
      if (atEnd) break;
      chain--;
      if (D[p + best] === D[i + best] && D[p] === D[i] && D[p + 1] === D[i + 1]) {
        const sp = same[p];
        let k = si < sp ? si : sp;
        if (k > maxl - 1) k = maxl - 1;
        let l = k > 0 ? k + 1 : 0;
        while (l < maxl && D[p + l] === D[i + l]) l++;
        if (l > best) {
          best = l; bestd = i - p;
          plen[np] = l; pdist[np] = bestd; np++;
          if (l >= maxl || l >= nice) break;
        }
      }
      const q = prev[p & (WINDOW - 1)];
      if (q >= p) break;
      p = q;
    }
    lastL = best >= 3 ? best : 0; lastD = bestd;
    insert(i);
    i++;
    // a match at its longest: the next positions keep it while it stays at its longest
    if (shortcut && best === MAXLEN) {
      const d = bestd;
      while (i < N && i + MAXLEN <= N && D[i + MAXLEN - 1] === D[i + MAXLEN - 1 - d]) {
        if (np + 4 > cap) { cap = Math.ceil(cap * 1.5) + 1024; const a = new Uint16Array(cap); a.set(plen.subarray(0, np)); plen = a; const b = new Uint16Array(cap); b.set(pdist.subarray(0, np)); pdist = b; }
        pstart[i] = np;
        plen[np] = MAXLEN; pdist[np] = d; np++;
        insert(i);
        i++;
      }
    }
  }
  pstart[N] = np;
  return { pstart, plen, pdist, same };
}

/** The same lists by a binary tree over 4-byte hashes (as LZMA's bt4): deeper search for the cost. */
function findMatchesBT(D, depthLimit, nice = 258, skip = 0, period = 1) {
  const N = D.length;
  const HBITS = 17, HSIZE = 1 << HBITS, WM = WINDOW - 1;
  const head = new Int32Array(HSIZE).fill(-1);
  const son = new Int32Array(WINDOW * 2).fill(-1);
  const pstart = new Int32Array(N + 1);
  let cap = N * 3 + 1024;
  let plen = new Uint16Array(cap), pdist = new Uint16Array(cap);
  let np = 0;
  const head3 = new Int32Array(1 << 16).fill(-1);
  let skipUntil = -1, skipD = 0, skipL = 0, skipAt = 0;
  const skipDepth = 4;
  // rp[x]: how many bytes from x on repeat the byte `period` before them; two strings equal up to len >= period agree
  // on as many further bytes as both their runs hold, so a comparison steps a run at a time
  const rp = new Uint16Array(N + 1);
  for (let x = N - 1; x >= period; x--) rp[x] = D[x] === D[x - period] ? (rp[x + 1] < 65535 ? rp[x + 1] + 1 : 65535) : 0;
  for (let i = 0; i < N; i++) {
    pstart[i] = np;
    const maxl = Math.min(MAXLEN, N - i);
    if (np + 300 > cap) { cap = Math.ceil(cap * 1.5) + 1024; const a = new Uint16Array(cap); a.set(plen.subarray(0, np)); plen = a; const b = new Uint16Array(cap); b.set(pdist.subarray(0, np)); pdist = b; }
    let best = 2;
    if (maxl >= 3) {
      const k3 = ((((D[i] << 16) | (D[i + 1] << 8) | D[i + 2]) * 2654435761) >>> 16);
      const p3 = head3[k3];
      head3[k3] = i;
      if (p3 >= 0 && i - p3 <= WINDOW && D[p3] === D[i] && D[p3 + 1] === D[i + 1] && D[p3 + 2] === D[i + 2]) {
        let l = 3;
        while (l < maxl && D[p3 + l] === D[i + l]) l++;
        best = l; plen[np] = l; pdist[np] = i - p3; np++;
      }
    }
    if (i <= skipUntil && i > skipAt) {
      const l = skipL - (i - skipAt);
      if (l > best) { best = l; plen[np] = l; pdist[np] = skipD; np++; }
    }
    const slot = (i & WM) << 1;
    if (maxl < 4) { son[slot] = -1; son[slot + 1] = -1; continue; }
    const h = ((((D[i] << 24) | (D[i + 1] << 16) | (D[i + 2] << 8) | D[i + 3]) * 2654435761) >>> (32 - HBITS));
    let cur = head[h];
    head[h] = i;
    let ptr0 = slot + 1, ptr1 = slot; // ptr1: where the next smaller node goes, ptr0: the next larger
    let len0 = 0, len1 = 0, depth = i < skipUntil ? skipDepth : depthLimit;
    const lim = maxl < nice ? maxl : nice;
    for (;;) {
      const delta = i - cur;
      if (cur < 0 || delta >= WINDOW || depth-- === 0) { son[ptr0] = -1; son[ptr1] = -1; break; }
      const cs = (cur & WM) << 1;
      let len = len0 < len1 ? len0 : len1;
      if (D[cur + len] === D[i + len]) {
        len++;
        while (len < lim) {
          if (len >= period) {
            const ra = rp[cur + len], rb = rp[i + len];
            if (ra !== 0 && rb !== 0) { len += ra < rb ? ra : rb; if (len >= lim) { len = lim; break; } if (ra !== rb) break; continue; }
          }
          if (D[cur + len] !== D[i + len]) break;
          len++;
        }
        if (len > best) {
          best = len; plen[np] = len; pdist[np] = delta; np++;
        }
        if (len >= lim) { son[ptr1] = son[cs]; son[ptr0] = son[cs + 1]; break; }
      }
      if (D[cur + len] < D[i + len]) { son[ptr1] = cur; ptr1 = cs + 1; cur = son[ptr1]; len1 = len; }
      else { son[ptr0] = cur; ptr0 = cs; cur = son[ptr0]; len0 = len; }
    }
    // inside a long match: the next positions keep its rest and search the tree only shallowly
    if (skip && best >= skip && skipUntil <= i) { skipUntil = i + best - skip; skipD = pdist[np - 1]; skipL = best; skipAt = i; }
  }
  pstart[N] = np;
  return { pstart, plen, pdist };
}

// ---- Huffman ----

/** Length-limited code lengths by package-merge. */
function codeLengths(freqs, n, maxBits, out) {
  out.fill(0, 0, n);
  const syms = [];
  for (let i = 0; i < n; i++) if (freqs[i] > 0) syms.push(i);
  if (syms.length === 0) return out;
  if (syms.length === 1) { out[syms[0]] = 1; return out; }
  syms.sort((a, b) => freqs[a] - freqs[b] || a - b);
  const leaves = syms.map((s) => ({ w: freqs[s], s, kids: null }));
  let list = leaves.slice();
  for (let b = 1; b < maxBits; b++) {
    const pk = [];
    for (let j = 0; j + 1 < list.length; j += 2) pk.push({ w: list[j].w + list[j + 1].w, s: -1, kids: [list[j], list[j + 1]] });
    // merge leaves and packages
    const m = [];
    let a = 0, c = 0;
    while (a < leaves.length || c < pk.length) {
      if (c >= pk.length || (a < leaves.length && leaves[a].w <= pk[c].w)) m.push(leaves[a++]); else m.push(pk[c++]);
    }
    list = m;
  }
  const take = 2 * syms.length - 2;
  const count = (node) => { if (node.s >= 0) out[node.s]++; else { count(node.kids[0]); count(node.kids[1]); } };
  for (let j = 0; j < take; j++) count(list[j]);
  return out;
}

function canonical(lengths, n) {
  const blCount = new Uint16Array(16);
  for (let i = 0; i < n; i++) blCount[lengths[i]]++;
  blCount[0] = 0;
  const next = new Uint16Array(16);
  let code = 0;
  for (let b = 1; b < 16; b++) { code = (code + blCount[b - 1]) << 1; next[b] = code; }
  const codes = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    const l = lengths[i];
    if (l) { let c = next[l]++; let r = 0; for (let k = 0; k < l; k++) { r = (r << 1) | (c & 1); c >>= 1; } codes[i] = r; }
  }
  return codes;
}

const CLORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** The RLE of the code lengths with the 16/17/18 codes each used or not: [symbols, extras]. */
function rleLengths(all, use16, use17, use18) {
  const syms = [], extra = [];
  const n = all.length;
  for (let i = 0; i < n;) {
    const v = all[i];
    let r = 1;
    while (i + r < n && all[i + r] === v) r++;
    let left = r;
    if (v === 0 && (use17 || use18)) {
      while (left >= 11 && use18) { const k = Math.min(left, 138); syms.push(18); extra.push(k - 11); left -= k; }
      while (left >= 3 && use17) { const k = Math.min(left, 10); syms.push(17); extra.push(k - 3); left -= k; }
      while (left >= 11 && !use17 && use18) { const k = Math.min(left, 138); syms.push(18); extra.push(k - 11); left -= k; }
    } else if (use16 && left >= 4) {
      syms.push(v); extra.push(0); left--;
      while (left >= 3) { const k = Math.min(left, 6); syms.push(16); extra.push(k - 3); left -= k; }
    }
    while (left > 0) { syms.push(v); extra.push(0); left--; }
    i += r;
  }
  return [syms, extra];
}

const EXTRA_BITS_CL = { 16: 2, 17: 3, 18: 7 };

/** The dynamic header for lit/dist lengths: its bits and the plan to write it. */
function headerPlan(ll, dl) {
  let hlit = 286; while (hlit > 257 && ll[hlit - 1] === 0) hlit--;
  let hdist = 30; while (hdist > 1 && dl[hdist - 1] === 0) hdist--;
  const all = new Uint8Array(hlit + hdist);
  all.set(ll.subarray(0, hlit)); all.set(dl.subarray(0, hdist), hlit);
  let best = null;
  for (let m = 0; m < 8; m++) {
    const [syms, extra] = rleLengths(all, m & 1, m & 2, m & 4);
    const f = new Uint32Array(19);
    for (const s of syms) f[s]++;
    const cl = new Uint8Array(19);
    codeLengths(f, 19, 7, cl);
    let hclen = 19; while (hclen > 4 && cl[CLORDER[hclen - 1]] === 0) hclen--;
    let bits = 14 + 3 * hclen;
    for (let k = 0; k < syms.length; k++) bits += cl[syms[k]] + (EXTRA_BITS_CL[syms[k]] ?? 0);
    if (!best || bits < best.bits) best = { bits, syms, extra, cl, hclen, hlit, hdist };
  }
  return best;
}

// ---- LZ77 streams: lens (0 = literal), vals (literal byte or distance) ----

function statsOf(lens, vals, a, b, lit, dist) {
  lit.fill(0); dist.fill(0);
  for (let k = a; k < b; k++) {
    const l = lens[k];
    if (l === 0) lit[vals[k]]++; else { lit[257 + LSYM[l]]++; dist[DSYM[vals[k]]]++; }
  }
  lit[256] = 1;
}

const llTmp = new Uint8Array(286), dlTmp = new Uint8Array(30);
/** Bits of one dynamic block holding these stats, or of a fixed block when smaller: [bits, fixed?]. */
function blockCost(lit, dist) {
  codeLengths(lit, 286, 15, llTmp);
  codeLengths(dist, 30, 15, dlTmp);
  let dsum = 0; for (let i = 0; i < 30; i++) dsum += dist[i];
  if (dsum === 0) { dlTmp.fill(0); dlTmp[0] = 1; }
  let data = 0;
  for (let i = 0; i < 286; i++) data += lit[i] * llTmp[i];
  for (let c = 0; c < 29; c++) data += lit[257 + c] * LEXT[c];
  for (let c = 0; c < 30; c++) data += dist[c] * (dlTmp[c] + DEXT[c]);
  const dyn = 3 + headerPlan(llTmp, dlTmp).bits + data;
  let fx = 3;
  for (let i = 0; i < 286; i++) fx += lit[i] * (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8);
  for (let c = 0; c < 29; c++) fx += lit[257 + c] * LEXT[c];
  for (let c = 0; c < 30; c++) fx += dist[c] * (5 + DEXT[c]);
  return fx < dyn ? fx : dyn;
}

// ---- the shortest path ----

class Model {
  constructor() { this.lit = new Float64Array(256); this.len = new Float64Array(259); this.dist = new Float64Array(30); }
  fixed() {
    for (let i = 0; i < 256; i++) this.lit[i] = i < 144 ? 8 : 9;
    for (let l = 3; l <= 258; l++) { const c = LSYM[l]; this.len[l] = (257 + c < 280 ? 7 : 8) + LEXT[c]; }
    for (let c = 0; c < 30; c++) this.dist[c] = 5 + DEXT[c];
    return this;
  }
  fromStats(lit, dist) {
    let lt = 0; for (let i = 0; i < 286; i++) lt += lit[i];
    let dt = 0; for (let i = 0; i < 30; i++) dt += dist[i];
    const L2 = Math.log2;
    const lsym = new Float64Array(286);
    for (let i = 0; i < 286; i++) lsym[i] = lit[i] > 0 ? L2(lt / lit[i]) : L2(lt) + 2;
    for (let i = 0; i < 256; i++) this.lit[i] = lsym[i];
    for (let l = 3; l <= 258; l++) { const c = LSYM[l]; this.len[l] = lsym[257 + c] + LEXT[c]; }
    for (let c = 0; c < 30; c++) this.dist[c] = (dist[c] > 0 ? L2(dt / dist[c]) : L2(dt || 1) + 2) + DEXT[c];
    return this;
  }
}

// the lengths a sparse search relaxes: every length up to SPARSE_ALL, above it each length code's longest
const SPARSE_ALL = 18;
const BUCKET_TOP = new Uint8Array(259);
const NEXT_TOP = new Uint16Array(260);
for (let l = 3; l <= 258; l++) BUCKET_TOP[l] = l === 258 || LSYM[l + 1] !== LSYM[l] ? 1 : 0;
for (let l = 258, n = 259; l >= 2; l--) { NEXT_TOP[l] = n; if (BUCKET_TOP[l]) n = l; }

const STEPS = [];
function makeStep(sp) { const small = sp >= 100 ? sp - 100 : sp; const t = new Uint16Array(260); for (let l = 0; l < 259; l++) t[l] = l < small ? l + 1 : sp >= 100 ? 259 : NEXT_TOP[l]; t[259] = 260; return t; }

function shortestPath(D, M, a, b, model, cost, blen, bdist, sparse, runCut) {
  const { pstart, plen, pdist, same } = M;
  const lc = model.lit, lenc = model.len, dc = model.dist;
  cost.fill(Infinity, a + 1, b + 1);
  cost[a] = 0;
  const runCost = lenc[258] + dc[0];
  const step = sparse ? STEPS[sparse] || (STEPS[sparse] = makeStep(sparse)) : null;
  for (let i = a; i < b; i++) {
    const c0 = cost[i];
    // inside a long run of one byte: take its longest match at distance 1 and move on
    if (runCut && i > a + 259 && same[i] > 516 && same[i - 258] > 258 && i + 258 <= b) {
      const j = i + 258;
      const c = c0 + runCost;
      if (c < cost[j]) { cost[j] = c; blen[j] = 258; bdist[j] = 1; }
      i = j - 1;
      continue;
    }
    const cl = c0 + lc[D[i]];
    if (cl < cost[i + 1]) { cost[i + 1] = cl; blen[i + 1] = 0; }
    const lim = b - i;
    let lo = 3;
    for (let k = pstart[i], ke = pstart[i + 1]; k < ke; k++) {
      let L = plen[k];
      const d = pdist[k];
      if (L > lim) L = lim;
      const cd = c0 + dc[DSYM[d]];
      if (sparse) {
        for (let l = lo; l < L; l = step[l]) {
          const c = cd + lenc[l];
          if (c < cost[i + l]) { cost[i + l] = c; blen[i + l] = l; bdist[i + l] = d; }
        }
        if (L >= lo) { const c = cd + lenc[L]; if (c < cost[i + L]) { cost[i + L] = c; blen[i + L] = L; bdist[i + L] = d; } }
      } else {
        for (let l = lo; l <= L; l++) {
          const c = cd + lenc[l];
          if (c < cost[i + l]) { cost[i + l] = c; blen[i + l] = l; bdist[i + l] = d; }
        }
      }
      if (L >= lo) lo = L + 1;
      if (L >= lim) break;
    }
  }
  // trace back
  let n = 0;
  for (let j = b; j > a;) { const l = blen[j]; j -= l === 0 ? 1 : l; n++; }
  const lens = new Uint16Array(n), vals = new Uint16Array(n);
  let k = n;
  for (let j = b; j > a;) {
    const l = blen[j];
    k--;
    if (l === 0) { lens[k] = 0; vals[k] = D[j - 1]; j--; } else { lens[k] = l; vals[k] = bdist[j]; j -= l; }
  }
  return { lens, vals };
}

function streamCost(s) {
  const lit = new Uint32Array(286), dist = new Uint32Array(30);
  statsOf(s.lens, s.vals, 0, s.lens.length, lit, dist);
  return blockCost(lit, dist);
}

/** Optimise one range's LZ77 under iterated models. */
function optimiseRange(D, M, a, b, iters, work, seedStream, sparse, runCut) {
  const { cost, blen, bdist } = work;
  const lit = new Uint32Array(286), dist = new Uint32Array(30);
  let best = null, bestBits = Infinity;
  let model;
  if (seedStream) { statsOf(seedStream.lens, seedStream.vals, 0, seedStream.lens.length, lit, dist); model = new Model().fromStats(lit, dist); best = seedStream; bestBits = blockCost(lit, dist); }
  else model = new Model().fixed();
  let lastLit = null, lastDist = null;
  for (let it = 0; it < iters; it++) {
    const s = shortestPath(D, M, a, b, model, cost, blen, bdist, sparse, runCut);
    statsOf(s.lens, s.vals, 0, s.lens.length, lit, dist);
    const bits = blockCost(lit, dist);
    if (bits < bestBits) { bestBits = bits; best = s; }
    // the next model: these stats, blended once with the last ones to step out of a cycle
    let ul = lit, ud = dist;
    if (it === 2 && lastLit) {
      ul = new Uint32Array(286); ud = new Uint32Array(30);
      for (let i = 0; i < 286; i++) ul[i] = lit[i] * 2 + lastLit[i];
      for (let i = 0; i < 30; i++) ud[i] = dist[i] * 2 + lastDist[i];
    }
    lastLit = lit.slice(); lastDist = dist.slice();
    model = new Model().fromStats(ul, ud);
  }
  return { stream: best, bits: bestBits };
}

// ---- block splitting over an LZ77 stream ----

function rangeCost(s, a, b, lit, dist) { statsOf(s.lens, s.vals, a, b, lit, dist); return blockCost(lit, dist); }

function splitStream(s, maxBlocks) {
  const n = s.lens.length;
  // cumulative counts every STEP symbols: split points fall on them, and a range's counts are two rows' difference
  const STEP = Math.max(256, Math.ceil(n / 2048));
  const rows = Math.floor(n / STEP) + 1;
  const W = 316;
  const cum = new Uint32Array((rows + 1) * W);
  {
    const acc = new Uint32Array(W);
    for (let r = 0, k = 0; r <= rows; r++) {
      cum.set(acc, r * W);
      const e = Math.min(n, (r + 1) * STEP);
      for (; k < e; k++) { const l = s.lens[k]; if (l === 0) acc[s.vals[k]]++; else { acc[257 + LSYM[l]]++; acc[286 + DSYM[s.vals[k]]]++; } }
    }
  }
  const lit = new Uint32Array(286), dist = new Uint32Array(30);
  const pos = (r) => (r >= rows ? n : r * STEP);
  const costs = new Map();
  // a range of rows [a, b) (b = rows means the end)
  const cost = (a, b) => {
    const key = a * 65536 + b;
    let v = costs.get(key);
    if (v !== undefined) return v;
    const oa = a * W;
    {
      const ob = b * W;
      for (let i = 0; i < 286; i++) lit[i] = cum[ob + i] - cum[oa + i];
      for (let i = 0; i < 30; i++) dist[i] = cum[ob + 286 + i] - cum[oa + 286 + i];
      lit[256] = 1;
    }
    v = blockCost(lit, dist);
    costs.set(key, v);
    return v;
  };
  const points = [];
  const done = new Set();
  for (;;) {
    if (points.length + 1 >= maxBlocks) break;
    const bounds = [0, ...points, rows];
    let bestGain = 0, bestAt = -1;
    for (let r = 0; r + 1 < bounds.length; r++) {
      const a = bounds[r], b = bounds[r + 1];
      if (done.has(a) || b - a < 2) continue;
      const whole = cost(a, b);
      let bestM = -1, bestC = Infinity;
      if (b - a <= 24) {
        for (let m = a + 1; m < b; m++) { const c = cost(a, m) + cost(m, b); if (c < bestC) { bestC = c; bestM = m; } }
      } else {
        let lo = a + 1, hi = b - 1;
        for (let round = 0; round < 6 && hi >= lo; round++) {
          const steps = 10;
          for (let t = 0; t <= steps; t++) {
            const m = Math.round(lo + ((hi - lo) * t) / steps);
            const c = cost(a, m) + cost(m, b);
            if (c < bestC) { bestC = c; bestM = m; }
          }
          const span = Math.max(1, Math.ceil((hi - lo) / steps));
          lo = Math.max(a + 1, bestM - span); hi = Math.min(b - 1, bestM + span);
          if (span <= 1) break;
        }
      }
      if (bestM > 0 && whole - bestC > 0) {
        if (whole - bestC > bestGain) { bestGain = whole - bestC; bestAt = bestM; }
      } else done.add(a);
    }
    if (bestAt < 0) break;
    points.push(bestAt);
    points.sort((x, y) => x - y);
  }
  return points.map((r) => r * STEP);
}

// ---- bit writer ----

class Bits {
  constructor(cap) { this.buf = new Uint8Array(cap); this.pos = 0; this.acc = 0; this.n = 0; }
  put(v, n) {
    // v < 2^n, n <= 16
    this.acc |= v << this.n; this.n += n;
    while (this.n >= 8) {
      if (this.pos >= this.buf.length) { const b = new Uint8Array(this.buf.length * 2); b.set(this.buf); this.buf = b; }
      this.buf[this.pos++] = this.acc & 255; this.acc >>>= 8; this.n -= 8;
    }
  }
  flush() { if (this.n > 0) { this.put(0, 8 - this.n); } this.n = 0; this.acc = 0; return this.buf.subarray(0, this.pos); }
}

function writeBlock(w, s, a, b, last) {
  const lit = new Uint32Array(286), dist = new Uint32Array(30);
  statsOf(s.lens, s.vals, a, b, lit, dist);
  const ll = new Uint8Array(286), dl = new Uint8Array(30);
  codeLengths(lit, 286, 15, ll);
  codeLengths(dist, 30, 15, dl);
  let dsum = 0; for (let i = 0; i < 30; i++) dsum += dist[i];
  if (dsum === 0) { dl.fill(0); dl[0] = 1; }
  let data = 0;
  for (let i = 0; i < 286; i++) data += lit[i] * ll[i];
  for (let c = 0; c < 29; c++) data += lit[257 + c] * LEXT[c];
  for (let c = 0; c < 30; c++) data += dist[c] * (dl[c] + DEXT[c]);
  const plan = headerPlan(ll, dl);
  let fx = 0;
  for (let i = 0; i < 286; i++) fx += lit[i] * (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8);
  for (let c = 0; c < 29; c++) fx += lit[257 + c] * LEXT[c];
  for (let c = 0; c < 30; c++) fx += dist[c] * (5 + DEXT[c]);
  let lcodes, dcodes, lls, dls;
  if (fx < plan.bits + data) {
    w.put(last ? 1 : 0, 1); w.put(1, 2);
    lls = new Uint8Array(288); for (let i = 0; i < 288; i++) lls[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
    dls = new Uint8Array(30).fill(5);
    lcodes = canonical(lls, 288); dcodes = canonical(dls, 30);
  } else {
    w.put(last ? 1 : 0, 1); w.put(2, 2);
    w.put(plan.hlit - 257, 5); w.put(plan.hdist - 1, 5); w.put(plan.hclen - 4, 4);
    for (let k = 0; k < plan.hclen; k++) w.put(plan.cl[CLORDER[k]], 3);
    const clc = canonical(plan.cl, 19);
    for (let k = 0; k < plan.syms.length; k++) {
      const sy = plan.syms[k];
      w.put(clc[sy], plan.cl[sy]);
      if (sy >= 16) w.put(plan.extra[k], EXTRA_BITS_CL[sy]);
    }
    lls = ll; dls = dl;
    lcodes = canonical(ll, 286); dcodes = canonical(dl, 30);
  }
  for (let k = a; k < b; k++) {
    const l = s.lens[k];
    if (l === 0) { const v = s.vals[k]; w.put(lcodes[v], lls[v]); }
    else {
      const c = LSYM[l];
      w.put(lcodes[257 + c], lls[257 + c]);
      if (LEXT[c]) w.put(l - LBASE[c], LEXT[c]);
      const d = s.vals[k], dc = DSYM[d];
      w.put(dcodes[dc], dls[dc]);
      if (DEXT[dc]) w.put(d - DBASE[dc], DEXT[dc]);
    }
  }
  w.put(lcodes[256], lls[256]);
}

function adler32(D) {
  let a = 1, b = 0;
  const n = D.length;
  for (let i = 0; i < n;) {
    const e = Math.min(n, i + 5552);
    for (; i < e; i++) { a += D[i]; b += a; }
    a %= 65521; b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/**
 * The zlib stream of D. opts: chain (match search depth), iters (model iterations, whole stream), blockIters (per
 * block), maxBlocks.
 */
export function zopfliZlib(D, opts = {}) {
  const chain = opts.chain ?? 64, iters = opts.iters ?? 2, blockIters = opts.blockIters ?? 3, maxBlocks = opts.maxBlocks ?? 16;
  const N = D.length;
  // relax every length to 8, then each length code's longest; a large stream only to 16 and its longest
  const sparseOf = opts.sparse ?? (N > 1500000 ? 116 : 8);
  const M = opts.bt ? findMatchesBT(D, opts.bt, opts.nice ?? 258, opts.skip ?? 0, opts.period ?? 1) : findMatches(D, chain, opts.shortcut ?? false, opts.nice ?? 258);
  const work = { cost: new Float32Array(N + 1), blen: new Uint16Array(N + 1), bdist: new Uint16Array(N + 1) };
  const whole = optimiseRange(D, M, 0, N, iters, work, null, sparseOf, opts.runCut ?? false).stream;
  const points = splitStream(whole, maxBlocks);
  // byte offsets of the split points
  const bounds = [0];
  {
    let pos = 0, k = 0;
    for (const p of points) { for (; k < p; k++) pos += whole.lens[k] === 0 ? 1 : whole.lens[k]; bounds.push(pos); }
    bounds.push(N);
  }
  const blocks = [];
  for (let r = 0; r + 1 < bounds.length; r++) {
    const a = bounds[r], b = bounds[r + 1];
    // the whole stream's symbols for this range seed its model
    blocks.push(optimiseRange(D, M, a, b, blockIters, work, sliceStream(whole, bounds, r), sparseOf, opts.runCut ?? false).stream);
  }
  const w = new Bits(Math.max(1024, N >> 2));
  w.put(0x78, 8); w.put(0xda, 8);
  for (let r = 0; r < blocks.length; r++) writeBlock(w, blocks[r], 0, blocks[r].lens.length, r === blocks.length - 1);
  const body = w.flush();
  const ad = adler32(D);
  const out = new Uint8Array(body.length + 4);
  out.set(body);
  out[body.length] = ad >>> 24; out[body.length + 1] = (ad >>> 16) & 255; out[body.length + 2] = (ad >>> 8) & 255; out[body.length + 3] = ad & 255;
  return out;
}

function sliceStream(s, bounds, r) {
  // symbols covering bytes bounds[r]..bounds[r+1] (the split points fall on symbol boundaries)
  let pos = 0, k = 0;
  const n = s.lens.length;
  while (k < n && pos < bounds[r]) { pos += s.lens[k] === 0 ? 1 : s.lens[k]; k++; }
  const k0 = k;
  while (k < n && pos < bounds[r + 1]) { pos += s.lens[k] === 0 ? 1 : s.lens[k]; k++; }
  return { lens: s.lens.subarray(k0, k), vals: s.vals.subarray(k0, k) };
}
