// SPDX-License-Identifier: LGPL-3.0-or-later
// Lossless Flow (LoF) — lossless audio codec in pure JavaScript (no WebAssembly, no dependencies).
// File extension: .lof   Stream identifier: "LOF2" (writes LOF2; reads LOF2 and LOF1)
//
// Pipeline per sample and channel:
//   * forward LPC (order up to 16 by default, chosen per 4096-sample block by the encoder; covariance least squares,
//     15-bit integer coefficients). Order 0 = previous sample, used where long prediction does not pay.
//     Band-limited audio (e.g. decoded from MP3, AAC, Vorbis) benefits most.
//   * backward-adaptive NLMS stages on the LPC residual: 4 own + 4 cross-channel taps, an optional middle stage
//     (grades 7-10: 32-256 taps), then 4-16 taps. Grades 0-10 trade decode speed for size (see GRADES).
//   * entropy coding: static per-frame frequency tables with a range coder (Martin 1979); low bits and sign raw
// Determinism: only IEEE-754 double + - * / and Math.round/floor, which ECMAScript defines exactly; the LPC sum
// is exact integer arithmetic. Encoder and decoder run the same prediction function, so streams decode
// bit-for-bit identically on any conforming engine. Filter lengths and LPC orders must be multiples of 4.
// The mono and stereo prediction functions are the same code for different channel counts: change both together.

// ---------------------------------------------------------------- prediction pass (shared by encoder and decoder)
// Per sample and channel:
//   L  = forward LPC prediction from this block's stored integer coefficients (order 0: previous sample)
//   e0 = x - L
//   stage A: NLMS on own e0 history (a taps) + other channel's e0 (ax taps; ch1 also sees ch0's current e0)
//   stage B: NLMS on stage A's error history (b taps; optional)
//   stage C: NLMS on stage B's error history (c taps)
//   P  = L + round(pA + pB + pC)
// The LPC sum is exact integer arithmetic (|sum| < 2^53), so it does not depend on summation order.
// NLMS: weight update and next prediction fused, unrolled by 4. Encoder and decoder run the same code.
// One specialised function per channel count, generated from a single template.
const EPS = 1e-3;
function predictMono(chs, off, len, o, lpc, res, enc) {
  const C = 1, a = o.a, ax = 0, cc = o.c, muA = o.muA, muC = o.muC, bb = o.b, muB = o.muB;
  if ((a | ax | cc | bb) & 3) throw new Error('filter lengths must be multiples of 4');
  const LA = a + 1, LC = cc + 1, LB = bb + 1, BB = bb > 0 ? bb : 1, AX = ax > 0 ? ax : 1, B = lpc.B, Q = lpc.q;
  const ch0 = chs[0], wA0 = new Float64Array(a), bA0 = new Float64Array(2 * LA), wX0 = new Float64Array(AX), xb0 = new Float64Array(2 * AX), wC0 = new Float64Array(cc), bC0 = new Float64Array(2 * LC), wB0 = new Float64Array(BB), bB0 = new Float64Array(2 * LB);
  let ownA0 = 0, powA0 = 0, hA0 = 0, xh0 = 0, ownC0 = 0, powC0 = 0, hC0 = 0, ownB0 = 0, powB0 = 0, hB0 = 0, prev0 = 0, ord0 = 0, qo0 = 0, dv0 = 1;
  for (let t = 0, i = 0, bi = -1, nextB = 0; t < len; t++) {
    if (t === nextB) { bi++; nextB += B;
      ord0 = lpc.ord[bi * C + 0]; qo0 = lpc.qo[bi * C + 0]; dv0 = lpc.div[bi * C + 0];
    }
      { // ---- channel 0
        // forward LPC (exact integer arithmetic carried in doubles; order 0 = previous sample)
        let L;
        if (ord0 === 0) L = prev0;
        else {
          let s0 = 0, s1 = 0, s2 = 0, s3 = 0; const base = off + t;
          if (t >= ord0) {
            for (let k = 0; k < ord0; k += 4) { s0 += Q[qo0 + k] * ch0[base - 1 - k]; s1 += Q[qo0 + k + 1] * ch0[base - 2 - k]; s2 += Q[qo0 + k + 2] * ch0[base - 3 - k]; s3 += Q[qo0 + k + 3] * ch0[base - 4 - k]; }
          } else {
            for (let k = 0; k < t; k++) s0 += Q[qo0 + k] * ch0[base - 1 - k];
          }
          L = Math.floor(((s0 + s1) + (s2 + s3)) / dv0);
        }
        let pA = ownA0;
        const pB = ownB0, pC = ownC0;
        let P = L + Math.round((pA + pB) + pC);
        if (P > 67108863) P = 67108863; else if (P < -67108864) P = -67108864;
        let x;
        if (enc) { x = ch0[off + t]; res[i] = x - P; } else { x = P + res[i]; ch0[off + t] = x; }
        i++;
        const e0 = x - L, e1 = e0 - pA, e2 = e1 - pB, e3 = e2 - pC;
        { const g = muA * e1 / (EPS + powA0);
          const hn = hA0 === 0 ? LA - 1 : hA0 - 1;
          bA0[hn] = e0; bA0[hn + LA] = e0;
          const old = bA0[hn + a]; let pw = powA0 + (e0 * e0 - old * old); if (pw < 0) pw = 0; powA0 = pw;
          let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
          for (let k = 0; k < a; k += 4) {
            const w0 = wA0[k] + g * bA0[hn + 1 + k], w1 = wA0[k + 1] + g * bA0[hn + 2 + k], w2 = wA0[k + 2] + g * bA0[hn + 3 + k], w3 = wA0[k + 3] + g * bA0[hn + 4 + k];
            wA0[k] = w0; wA0[k + 1] = w1; wA0[k + 2] = w2; wA0[k + 3] = w3;
            s0 += w0 * bA0[hn + k]; s1 += w1 * bA0[hn + k + 1]; s2 += w2 * bA0[hn + k + 2]; s3 += w3 * bA0[hn + k + 3];
          }
          hA0 = hn; ownA0 = (s0 + s1) + (s2 + s3); }
        if (bb) { const g = muB * e2 / (EPS + powB0);
          const hn = hB0 === 0 ? LB - 1 : hB0 - 1;
          bB0[hn] = e1; bB0[hn + LB] = e1;
          const old = bB0[hn + bb]; let pw = powB0 + (e1 * e1 - old * old); if (pw < 0) pw = 0; powB0 = pw;
          let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
          for (let k = 0; k < bb; k += 4) {
            const w0 = wB0[k] + g * bB0[hn + 1 + k], w1 = wB0[k + 1] + g * bB0[hn + 2 + k], w2 = wB0[k + 2] + g * bB0[hn + 3 + k], w3 = wB0[k + 3] + g * bB0[hn + 4 + k];
            wB0[k] = w0; wB0[k + 1] = w1; wB0[k + 2] = w2; wB0[k + 3] = w3;
            s0 += w0 * bB0[hn + k]; s1 += w1 * bB0[hn + k + 1]; s2 += w2 * bB0[hn + k + 2]; s3 += w3 * bB0[hn + k + 3];
          }
          hB0 = hn; ownB0 = (s0 + s1) + (s2 + s3); }
        { const g = muC * e3 / (EPS + powC0);
          const hn = hC0 === 0 ? LC - 1 : hC0 - 1;
          bC0[hn] = e2; bC0[hn + LC] = e2;
          const old = bC0[hn + cc]; let pw = powC0 + (e2 * e2 - old * old); if (pw < 0) pw = 0; powC0 = pw;
          let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
          for (let k = 0; k < cc; k += 4) {
            const w0 = wC0[k] + g * bC0[hn + 1 + k], w1 = wC0[k + 1] + g * bC0[hn + 2 + k], w2 = wC0[k + 2] + g * bC0[hn + 3 + k], w3 = wC0[k + 3] + g * bC0[hn + 4 + k];
            wC0[k] = w0; wC0[k + 1] = w1; wC0[k + 2] = w2; wC0[k + 3] = w3;
            s0 += w0 * bC0[hn + k]; s1 += w1 * bC0[hn + k + 1]; s2 += w2 * bC0[hn + k + 2]; s3 += w3 * bC0[hn + k + 3];
          }
          hC0 = hn; ownC0 = (s0 + s1) + (s2 + s3); }
        prev0 = x;
      }
  }
}

function predictStereo(chs, off, len, o, lpc, res, enc) {
  const C = 2, a = o.a, ax = o.ax, cc = o.c, muA = o.muA, muC = o.muC, bb = o.b, muB = o.muB;
  if ((a | ax | cc | bb) & 3) throw new Error('filter lengths must be multiples of 4');
  const LA = a + 1, LC = cc + 1, LB = bb + 1, BB = bb > 0 ? bb : 1, AX = ax > 0 ? ax : 1, B = lpc.B, Q = lpc.q;
  const ch0 = chs[0], wA0 = new Float64Array(a), bA0 = new Float64Array(2 * LA), wX0 = new Float64Array(AX), xb0 = new Float64Array(2 * AX), wC0 = new Float64Array(cc), bC0 = new Float64Array(2 * LC), wB0 = new Float64Array(BB), bB0 = new Float64Array(2 * LB);
  let ownA0 = 0, powA0 = 0, hA0 = 0, xh0 = 0, ownC0 = 0, powC0 = 0, hC0 = 0, ownB0 = 0, powB0 = 0, hB0 = 0, prev0 = 0, ord0 = 0, qo0 = 0, dv0 = 1;
  const ch1 = chs[1], wA1 = new Float64Array(a), bA1 = new Float64Array(2 * LA), wX1 = new Float64Array(AX), xb1 = new Float64Array(2 * AX), wC1 = new Float64Array(cc), bC1 = new Float64Array(2 * LC), wB1 = new Float64Array(BB), bB1 = new Float64Array(2 * LB);
  let ownA1 = 0, powA1 = 0, hA1 = 0, xh1 = 0, ownC1 = 0, powC1 = 0, hC1 = 0, ownB1 = 0, powB1 = 0, hB1 = 0, prev1 = 0, ord1 = 0, qo1 = 0, dv1 = 1;
  for (let t = 0, i = 0, bi = -1, nextB = 0; t < len; t++) {
    if (t === nextB) { bi++; nextB += B;
      ord0 = lpc.ord[bi * C + 0]; qo0 = lpc.qo[bi * C + 0]; dv0 = lpc.div[bi * C + 0];
      ord1 = lpc.ord[bi * C + 1]; qo1 = lpc.qo[bi * C + 1]; dv1 = lpc.div[bi * C + 1];
    }
      { // ---- channel 0
        // forward LPC (exact integer arithmetic carried in doubles; order 0 = previous sample)
        let L;
        if (ord0 === 0) L = prev0;
        else {
          let s0 = 0, s1 = 0, s2 = 0, s3 = 0; const base = off + t;
          if (t >= ord0) {
            for (let k = 0; k < ord0; k += 4) { s0 += Q[qo0 + k] * ch0[base - 1 - k]; s1 += Q[qo0 + k + 1] * ch0[base - 2 - k]; s2 += Q[qo0 + k + 2] * ch0[base - 3 - k]; s3 += Q[qo0 + k + 3] * ch0[base - 4 - k]; }
          } else {
            for (let k = 0; k < t; k++) s0 += Q[qo0 + k] * ch0[base - 1 - k];
          }
          L = Math.floor(((s0 + s1) + (s2 + s3)) / dv0);
        }
        let pA = ownA0;
        if (ax) { let s0 = 0, s1 = 0, s2 = 0, s3 = 0; const h = xh0;
          for (let k = 0; k < ax; k += 4) { s0 += wX0[k] * xb0[h + k]; s1 += wX0[k + 1] * xb0[h + k + 1]; s2 += wX0[k + 2] * xb0[h + k + 2]; s3 += wX0[k + 3] * xb0[h + k + 3]; }
          pA += (s0 + s1) + (s2 + s3); }
        const pB = ownB0, pC = ownC0;
        let P = L + Math.round((pA + pB) + pC);
        if (P > 67108863) P = 67108863; else if (P < -67108864) P = -67108864;
        let x;
        if (enc) { x = ch0[off + t]; res[i] = x - P; } else { x = P + res[i]; ch0[off + t] = x; }
        i++;
        const e0 = x - L, e1 = e0 - pA, e2 = e1 - pB, e3 = e2 - pC;
        { const g = muA * e1 / (EPS + powA0);
          if (ax) { const h = xh0; for (let k = 0; k < ax; k += 4) { wX0[k] += g * xb0[h + k]; wX0[k + 1] += g * xb0[h + k + 1]; wX0[k + 2] += g * xb0[h + k + 2]; wX0[k + 3] += g * xb0[h + k + 3]; } }
          const hn = hA0 === 0 ? LA - 1 : hA0 - 1;
          bA0[hn] = e0; bA0[hn + LA] = e0;
          const old = bA0[hn + a]; let pw = powA0 + (e0 * e0 - old * old); if (pw < 0) pw = 0; powA0 = pw;
          let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
          for (let k = 0; k < a; k += 4) {
            const w0 = wA0[k] + g * bA0[hn + 1 + k], w1 = wA0[k + 1] + g * bA0[hn + 2 + k], w2 = wA0[k + 2] + g * bA0[hn + 3 + k], w3 = wA0[k + 3] + g * bA0[hn + 4 + k];
            wA0[k] = w0; wA0[k + 1] = w1; wA0[k + 2] = w2; wA0[k + 3] = w3;
            s0 += w0 * bA0[hn + k]; s1 += w1 * bA0[hn + k + 1]; s2 += w2 * bA0[hn + k + 2]; s3 += w3 * bA0[hn + k + 3];
          }
          hA0 = hn; ownA0 = (s0 + s1) + (s2 + s3); }
        if (bb) { const g = muB * e2 / (EPS + powB0);
          const hn = hB0 === 0 ? LB - 1 : hB0 - 1;
          bB0[hn] = e1; bB0[hn + LB] = e1;
          const old = bB0[hn + bb]; let pw = powB0 + (e1 * e1 - old * old); if (pw < 0) pw = 0; powB0 = pw;
          let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
          for (let k = 0; k < bb; k += 4) {
            const w0 = wB0[k] + g * bB0[hn + 1 + k], w1 = wB0[k + 1] + g * bB0[hn + 2 + k], w2 = wB0[k + 2] + g * bB0[hn + 3 + k], w3 = wB0[k + 3] + g * bB0[hn + 4 + k];
            wB0[k] = w0; wB0[k + 1] = w1; wB0[k + 2] = w2; wB0[k + 3] = w3;
            s0 += w0 * bB0[hn + k]; s1 += w1 * bB0[hn + k + 1]; s2 += w2 * bB0[hn + k + 2]; s3 += w3 * bB0[hn + k + 3];
          }
          hB0 = hn; ownB0 = (s0 + s1) + (s2 + s3); }
        { const g = muC * e3 / (EPS + powC0);
          const hn = hC0 === 0 ? LC - 1 : hC0 - 1;
          bC0[hn] = e2; bC0[hn + LC] = e2;
          const old = bC0[hn + cc]; let pw = powC0 + (e2 * e2 - old * old); if (pw < 0) pw = 0; powC0 = pw;
          let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
          for (let k = 0; k < cc; k += 4) {
            const w0 = wC0[k] + g * bC0[hn + 1 + k], w1 = wC0[k + 1] + g * bC0[hn + 2 + k], w2 = wC0[k + 2] + g * bC0[hn + 3 + k], w3 = wC0[k + 3] + g * bC0[hn + 4 + k];
            wC0[k] = w0; wC0[k + 1] = w1; wC0[k + 2] = w2; wC0[k + 3] = w3;
            s0 += w0 * bC0[hn + k]; s1 += w1 * bC0[hn + k + 1]; s2 += w2 * bC0[hn + k + 2]; s3 += w3 * bC0[hn + k + 3];
          }
          hC0 = hn; ownC0 = (s0 + s1) + (s2 + s3); }
        prev0 = x;
        if (ax) { const h = xh1, old = xb1[h + ax - 1]; let pw = powA1 + (e0 * e0 - old * old); if (pw < 0) pw = 0; powA1 = pw;
          const hn = h === 0 ? ax - 1 : h - 1; xb1[hn] = e0; xb1[hn + ax] = e0; xh1 = hn; }
      }
      { // ---- channel 1
        // forward LPC (exact integer arithmetic carried in doubles; order 0 = previous sample)
        let L;
        if (ord1 === 0) L = prev1;
        else {
          let s0 = 0, s1 = 0, s2 = 0, s3 = 0; const base = off + t;
          if (t >= ord1) {
            for (let k = 0; k < ord1; k += 4) { s0 += Q[qo1 + k] * ch1[base - 1 - k]; s1 += Q[qo1 + k + 1] * ch1[base - 2 - k]; s2 += Q[qo1 + k + 2] * ch1[base - 3 - k]; s3 += Q[qo1 + k + 3] * ch1[base - 4 - k]; }
          } else {
            for (let k = 0; k < t; k++) s0 += Q[qo1 + k] * ch1[base - 1 - k];
          }
          L = Math.floor(((s0 + s1) + (s2 + s3)) / dv1);
        }
        let pA = ownA1;
        if (ax) { let s0 = 0, s1 = 0, s2 = 0, s3 = 0; const h = xh1;
          for (let k = 0; k < ax; k += 4) { s0 += wX1[k] * xb1[h + k]; s1 += wX1[k + 1] * xb1[h + k + 1]; s2 += wX1[k + 2] * xb1[h + k + 2]; s3 += wX1[k + 3] * xb1[h + k + 3]; }
          pA += (s0 + s1) + (s2 + s3); }
        const pB = ownB1, pC = ownC1;
        let P = L + Math.round((pA + pB) + pC);
        if (P > 67108863) P = 67108863; else if (P < -67108864) P = -67108864;
        let x;
        if (enc) { x = ch1[off + t]; res[i] = x - P; } else { x = P + res[i]; ch1[off + t] = x; }
        i++;
        const e0 = x - L, e1 = e0 - pA, e2 = e1 - pB, e3 = e2 - pC;
        { const g = muA * e1 / (EPS + powA1);
          if (ax) { const h = xh1; for (let k = 0; k < ax; k += 4) { wX1[k] += g * xb1[h + k]; wX1[k + 1] += g * xb1[h + k + 1]; wX1[k + 2] += g * xb1[h + k + 2]; wX1[k + 3] += g * xb1[h + k + 3]; } }
          const hn = hA1 === 0 ? LA - 1 : hA1 - 1;
          bA1[hn] = e0; bA1[hn + LA] = e0;
          const old = bA1[hn + a]; let pw = powA1 + (e0 * e0 - old * old); if (pw < 0) pw = 0; powA1 = pw;
          let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
          for (let k = 0; k < a; k += 4) {
            const w0 = wA1[k] + g * bA1[hn + 1 + k], w1 = wA1[k + 1] + g * bA1[hn + 2 + k], w2 = wA1[k + 2] + g * bA1[hn + 3 + k], w3 = wA1[k + 3] + g * bA1[hn + 4 + k];
            wA1[k] = w0; wA1[k + 1] = w1; wA1[k + 2] = w2; wA1[k + 3] = w3;
            s0 += w0 * bA1[hn + k]; s1 += w1 * bA1[hn + k + 1]; s2 += w2 * bA1[hn + k + 2]; s3 += w3 * bA1[hn + k + 3];
          }
          hA1 = hn; ownA1 = (s0 + s1) + (s2 + s3); }
        if (bb) { const g = muB * e2 / (EPS + powB1);
          const hn = hB1 === 0 ? LB - 1 : hB1 - 1;
          bB1[hn] = e1; bB1[hn + LB] = e1;
          const old = bB1[hn + bb]; let pw = powB1 + (e1 * e1 - old * old); if (pw < 0) pw = 0; powB1 = pw;
          let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
          for (let k = 0; k < bb; k += 4) {
            const w0 = wB1[k] + g * bB1[hn + 1 + k], w1 = wB1[k + 1] + g * bB1[hn + 2 + k], w2 = wB1[k + 2] + g * bB1[hn + 3 + k], w3 = wB1[k + 3] + g * bB1[hn + 4 + k];
            wB1[k] = w0; wB1[k + 1] = w1; wB1[k + 2] = w2; wB1[k + 3] = w3;
            s0 += w0 * bB1[hn + k]; s1 += w1 * bB1[hn + k + 1]; s2 += w2 * bB1[hn + k + 2]; s3 += w3 * bB1[hn + k + 3];
          }
          hB1 = hn; ownB1 = (s0 + s1) + (s2 + s3); }
        { const g = muC * e3 / (EPS + powC1);
          const hn = hC1 === 0 ? LC - 1 : hC1 - 1;
          bC1[hn] = e2; bC1[hn + LC] = e2;
          const old = bC1[hn + cc]; let pw = powC1 + (e2 * e2 - old * old); if (pw < 0) pw = 0; powC1 = pw;
          let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
          for (let k = 0; k < cc; k += 4) {
            const w0 = wC1[k] + g * bC1[hn + 1 + k], w1 = wC1[k + 1] + g * bC1[hn + 2 + k], w2 = wC1[k + 2] + g * bC1[hn + 3 + k], w3 = wC1[k + 3] + g * bC1[hn + 4 + k];
            wC1[k] = w0; wC1[k + 1] = w1; wC1[k + 2] = w2; wC1[k + 3] = w3;
            s0 += w0 * bC1[hn + k]; s1 += w1 * bC1[hn + k + 1]; s2 += w2 * bC1[hn + k + 2]; s3 += w3 * bC1[hn + k + 3];
          }
          hC1 = hn; ownC1 = (s0 + s1) + (s2 + s3); }
        prev1 = x;
        if (ax) { const h = xh0, old = xb0[h + ax - 1]; let pw = powA0 + (e0 * e0 - old * old); if (pw < 0) pw = 0; powA0 = pw;
          const hn = h === 0 ? ax - 1 : h - 1; xb0[hn] = e0; xb0[hn + ax] = e0; xh0 = hn; }
      }
  }
}

function predictPass(chs, off, len, o, lpc, res, enc) {
  return chs.length === 2 ? predictStereo(chs, off, len, o, lpc, res, enc) : predictMono(chs, off, len, o, lpc, res, enc);
}

// ---------------------------------------------------------------- LPC analysis (encoder only; its result is stored)
// Covariance least squares (no window) so the steep spectral edge of band-limited (e.g. lossy-decoded) audio
// is captured; stability is irrelevant because the filter only ever runs on past samples.
const PREC = 15;
function analyse(chs, off, len, o) {
  const C = chs.length, K = o.maxOrder, B = o.lpcBlock, nb = Math.ceil(len / B);
  const lpc = { B, K, ord: new Uint8Array(nb * C), div: new Float64Array(nb * C).fill(1), q: new Float64Array(nb * C * K), qo: new Uint32Array(nb * C), sh: new Uint8Array(nb * C) };
  for (let j = 0; j < nb * C; j++) lpc.qo[j] = j * K;
  const R = new Float64Array(K * K), r = new Float64Array(K), Lc = new Float64Array(K * K), y = new Float64Array(K), coef = new Float64Array(K);
  const cands = o.orders;
  for (let c = 0; c < C; c++) {
    // zero-padded copy: X[K + t] = sample t of this frame, X[0..K-1] = 0 (frames are independent)
    const X = new Float64Array(K + len); for (let t = 0; t < len; t++) X[K + t] = chs[c][off + t];
    for (let bi = 0; bi < nb; bi++) {
      const t0 = bi * B, t1 = Math.min(len, t0 + B), n = t1 - t0, u0 = K + t0, u1 = K + t1;
      // covariance R[i][j] = sum_t x[t-1-i] x[t-1-j], r[i] = sum_t x[t] x[t-1-i]
      for (let j = 0; j < K; j++) { let s = 0, sr = 0; for (let u = u0; u < u1; u++) { const v = X[u - 1 - j]; s += X[u - 1] * v; sr += X[u] * v; } R[j] = s; r[j] = sr; }
      const gx = (u) => (u >= 0 ? X[u] : 0);
      for (let i = 0; i < K - 1; i++) for (let j = i; j < K - 1; j++)
        R[(i + 1) * K + j + 1] = R[i * K + j] + gx(u0 - 2 - i) * gx(u0 - 2 - j) - gx(u1 - 2 - i) * gx(u1 - 2 - j);
      for (let i = 0; i < K; i++) for (let j = 0; j < i; j++) R[i * K + j] = R[j * K + i];
      let x2 = 0; for (let u = u0; u < u1; u++) x2 += X[u] * X[u];
      const ridge = 1e-9 * R[0] + 1e-6; for (let i = 0; i < K; i++) R[i * K + i] += ridge;
      // Cholesky (leading p x p factor serves every order p <= K)
      let okK = K;
      for (let i = 0; i < K && okK === K; i++) {
        for (let j = 0; j <= i; j++) {
          let s = R[i * K + j]; for (let k = 0; k < j; k++) s -= Lc[i * K + k] * Lc[j * K + k];
          if (i === j) { if (!(s > 0)) { okK = i; break; } Lc[i * K + i] = Math.sqrt(s); } else Lc[i * K + j] = s / Lc[j * K + j];
        }
      }
      // rank candidate orders by estimated bits, then measure the real integer residual of the best two
      const est = [];
      for (const p of cands) {
        if (p > okK) continue;
        let shift = 0; const qv = new Float64Array(p);
        if (p > 0) {
          for (let i = 0; i < p; i++) { let s = r[i]; for (let k = 0; k < i; k++) s -= Lc[i * K + k] * y[k]; y[i] = s / Lc[i * K + i]; }
          for (let i = p - 1; i >= 0; i--) { let s = y[i]; for (let k = i + 1; k < p; k++) s -= Lc[k * K + i] * coef[k]; coef[i] = s / Lc[i * K + i]; }
          let mx = 0; for (let i = 0; i < p; i++) mx = Math.max(mx, Math.abs(coef[i]));
          if (!(mx > 0) || !isFinite(mx)) continue;
          shift = Math.min(30, Math.max(0, PREC - 1 - Math.ceil(Math.log2(mx + 1e-12))));
          const sc = 2 ** shift; for (let i = 0; i < p; i++) qv[i] = Math.round(coef[i] * sc);
        }
        // estimated bits: Gaussian residual of least-squares energy E_p = sum x^2 - a.r (order 0: previous sample)
        let E;
        if (p === 0) { E = 0; for (let u = u0; u < u1; u++) { const e = X[u] - X[u - 1]; E += e * e; } }
        else { E = x2; for (let i = 0; i < p; i++) E -= coef[i] * r[i]; }
        est.push({ p, shift, qv, cost: 0.5 * n * Math.log2(Math.max(E / n, 0.25)) + p * (PREC + 1) });
      }
      est.sort((u, v) => u.cost - v.cost);
      let best = 0, bestCost = Infinity, bestShift = 0, bestQ = null;
      for (const cand of est.slice(0, 2)) {
        const { p, shift, qv } = cand, dv = 2 ** shift; let cost = p * (PREC + 1);
        if (p === 0) { for (let u = u0; u < u1; u++) { const e = X[u] - X[u - 1]; cost += Math.log2(1 + (e < 0 ? -e : e)); } }
        else for (let u = u0; u < u1; u++) {
          let s = 0; for (let k = 0; k < p; k++) s += qv[k] * X[u - 1 - k];
          const e = X[u] - Math.floor(s / dv); cost += Math.log2(1 + (e < 0 ? -e : e));
        }
        if (cost < bestCost) { bestCost = cost; best = p; bestShift = shift; bestQ = qv; }
      }
      const j = bi * C + c; lpc.ord[j] = best; lpc.sh[j] = bestShift; lpc.div[j] = 2 ** bestShift;
      if (best) lpc.q.set(bestQ, j * K);
    }
  }
  return lpc;
}

function writeLpc(lpc, C, nb) {
  const out = []; const vint = (v) => { v = v < 0 ? -2 * v - 1 : 2 * v; while (v >= 128) { out.push((v % 128) | 128); v = Math.floor(v / 128); } out.push(v); };
  for (let j = 0; j < nb * C; j++) { const p = lpc.ord[j]; out.push(p); if (p) { out.push(lpc.sh[j]); for (let k = 0; k < p; k++) vint(lpc.q[j * lpc.K + k]); } }
  return Uint8Array.from(out);
}
function readLpc(u8, C, len, o) {
  const K = o.maxOrder, B = o.lpcBlock, nb = Math.ceil(len / B), end = u8.length;
  // every block and channel stores at least its order byte, and every coefficient at least one byte, so the
  // section's size bounds the allocations; coefficients are packed (qo = offset of each block's first one)
  if (nb * C > end) throw new Error('lof: corrupt stream (LPC section too short)');
  const lpc = { B, K, ord: new Uint8Array(nb * C), div: new Float64Array(nb * C).fill(1), q: new Float64Array(end), qo: new Uint32Array(nb * C) };
  let p = 0, nq = 0;
  const byte = () => { if (p >= end) throw new Error('lof: corrupt stream (LPC section truncated)'); return u8[p++]; };
  const vint = () => { let v = 0, m = 1, b, i = 0; do { if (++i > 8) throw new Error('lof: corrupt stream (bad LPC coefficient)'); b = byte(); v += (b & 127) * m; m *= 128; } while (b & 128); return v % 2 ? -(v + 1) / 2 : v / 2; };
  for (let j = 0; j < nb * C; j++) {
    const ord = byte(); if (ord > K || ord & 3) throw new Error('lof: corrupt stream (bad LPC order)');
    lpc.ord[j] = ord; lpc.qo[j] = nq;
    if (ord) { const sh = byte(); if (sh > 30) throw new Error('lof: corrupt stream (bad LPC shift)'); lpc.div[j] = 2 ** sh; for (let k = 0; k < ord; k++) lpc.q[nq++] = vint(); }
  }
  if (p !== end) throw new Error('lof: corrupt stream (LPC section size)');
  return lpc;
}

// ---------------------------------------------------------------- residual symbols and contexts
// symbol = bit-length n of |r| (0..26); for n >= 2 the bit below the leading 1 is folded in:
// sym = 2n + top (n >= 2), sym = n (n < 2). Remaining n-2 bits and the sign go to the raw stream.
const NCTX = 26, NSYM = 56, SCALE = 12, TOT = 1 << SCALE;
const bitlen = (m) => 32 - Math.clz32(m);
class Ctx {
  constructor() { this.mean = 64; }
  get() { const c = bitlen(this.mean >>> 4); return c < NCTX ? c : NCTX - 1; }
  // floor(mean + (16m - mean)/16) == mean + ((16m - mean) >> 4) for integers; m < 2^26 keeps it in int32
  adapt(m) { this.mean = this.mean + ((m * 16 - this.mean) >> 4); }
}

// ---------------------------------------------------------------- raw bit stream
class BitW {
  constructor() { this.buf = new Uint8Array(1 << 16); this.n = 0; this.acc = 0; this.k = 0; }
  put(v, n) { // n <= 26
    this.acc = this.acc * (1 << n) + v; this.k += n;
    while (this.k >= 8) { this.k -= 8; const byte = Math.floor(this.acc / (1 << this.k)); this.acc -= byte * (1 << this.k);
      if (this.n === this.buf.length) { const nb = new Uint8Array(this.n * 2); nb.set(this.buf); this.buf = nb; } this.buf[this.n++] = byte; }
  }
  finish() { if (this.k) this.put(0, 8 - this.k); return this.buf.subarray(0, this.n); }
}
class BitR {
  constructor(u8) { this.u8 = u8; this.p = 0; this.acc = 0; this.k = 0; }
  get(n) {
    if (n > 16) { const hi = this.get(n - 16); return hi * 65536 + this.get(16); }
    while (this.k < n) { this.acc = ((this.acc << 8) | (this.p < this.u8.length ? this.u8[this.p++] : 0)) >>> 0; this.k += 8; }
    this.k -= n; const v = (this.acc >>> this.k) & ((1 << n) - 1); this.acc &= (1 << this.k) - 1; return v;
  }
}

// ---------------------------------------------------------------- frequency tables
function normalise(counts) { // counts: Uint32Array(NSYM) -> freqs summing to TOT, every used symbol >= 1
  let total = 0, used = 0; for (let s = 0; s < NSYM; s++) if (counts[s]) { total += counts[s]; used++; }
  const f = new Uint16Array(NSYM); if (!total) return f;
  let sum = 0, big = -1;
  for (let s = 0; s < NSYM; s++) if (counts[s]) { f[s] = Math.max(1, Math.floor(counts[s] * TOT / total)); sum += f[s]; if (big < 0 || f[s] > f[big]) big = s; }
  // fix rounding drift on the largest entries
  while (sum !== TOT) {
    if (sum < TOT) { f[big] += TOT - sum; sum = TOT; }
    else { let s = big; for (let t = 0; t < NSYM; t++) if (f[t] > f[s]) s = t; const d = Math.min(sum - TOT, f[s] - 1); f[s] -= d; sum -= d; if (!d) break; }
  }
  return f;
}

// ---------------------------------------------------------------- frame coding
function encodeFrame(chs, s0, len, o) {
  const C = chs.length, stereo = C === 2, N = len * C;
  const lpc = analyse(chs, s0, len, o), lb = writeLpc(lpc, C, Math.ceil(len / o.lpcBlock));
  const res = new Int32Array(N); predictPass(chs, s0, len, o, lpc, res, true);
  const syms = new Uint8Array(N), ctxs = new Uint8Array(N);
  const counts = []; for (let k = 0; k < NCTX; k++) counts.push(new Uint32Array(NSYM));
  const bw = new BitW(), cx = [new Ctx(), new Ctx()];
  for (let i = 0; i < N; i++) {
    const c = stereo ? (i & 1) : 0, r = res[i], m = r < 0 ? -r : r, k = cx[c].get(), n = bitlen(m);
    let sym;
    if (n < 2) sym = n; else { sym = 2 * n + ((m >>> (n - 2)) & 1); if (n > 2) bw.put(m & ((1 << (n - 2)) - 1), n - 2); }
    if (m) bw.put(r < 0 ? 1 : 0, 1);
    if (sym >= NSYM) throw new RangeError('lof: residual too large (samples out of range)');
    syms[i] = sym; ctxs[i] = k; counts[k][sym]++; cx[c].adapt(m);
  }
  // tables
  const freqs = counts.map(normalise), starts = freqs.map((f) => { const s = new Uint16Array(NSYM); for (let a = 0, i = 0; i < NSYM; i++) { s[i] = a; a += f[i]; } return s; });
  // range coder (LZMA-style carry handling), 12-bit static frequencies, coded forwards
  let out = new Uint8Array(N + 16), on = 0, low = 0, range = 0xFFFFFFFF, cache = 0, cacheSize = 1;
  const put = (v) => { if (on === out.length) { const nb = new Uint8Array(out.length * 2); nb.set(out); out = nb; } out[on++] = v; };
  const shiftLow = () => {
    if (low < 0xFF000000 || low >= 4294967296) {
      const carry = low >= 4294967296 ? 1 : 0; let temp = cache;
      do { put((temp + carry) & 0xFF); temp = 0xFF; } while (--cacheSize !== 0);
      cache = (low % 4294967296) >>> 24;
    }
    cacheSize++; low = (low % 16777216) * 256;
  };
  for (let i = 0; i < N; i++) {
    const r = range >>> SCALE; low += r * starts[ctxs[i]][syms[i]]; range = r * freqs[ctxs[i]][syms[i]];
    while (range < 16777216) { range = (range * 256) >>> 0; shiftLow(); }
  }
  for (let k = 0; k < 5; k++) shiftLow();
  const rcb = out.subarray(0, on), raw = bw.finish();
  // table serialisation: per context, symbol range then 12-bit-ish freqs as varints
  const tb = []; const vint = (v) => { while (v >= 128) { tb.push((v & 127) | 128); v >>>= 7; } tb.push(v); };
  for (let k = 0; k < NCTX; k++) {
    const f = freqs[k]; let lo = 0, hi = NSYM - 1; while (lo < NSYM && !f[lo]) lo++; while (hi >= 0 && !f[hi]) hi--;
    if (lo > hi) { tb.push(255); continue; } tb.push(lo, hi); for (let s = lo; s <= hi; s++) vint(f[s]);
  }
  const fr = new Uint8Array(12 + lb.length + tb.length + rcb.length + raw.length), dv = new DataView(fr.buffer);
  dv.setUint32(0, lb.length); dv.setUint32(4, tb.length); dv.setUint32(8, rcb.length);
  let q = 12; fr.set(lb, q); q += lb.length; fr.set(tb, q); q += tb.length; fr.set(rcb, q); q += rcb.length; fr.set(raw, q);
  return fr;
}

function decodeFrame(u8, chs, s0, len, o) {
  const C = chs.length, stereo = C === 2, N = len * C;
  if (u8.length < 12) throw new Error('lof: corrupt stream (frame truncated)');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), ll = dv.getUint32(0), tl = dv.getUint32(4), rl = dv.getUint32(8);
  if (12 + ll + tl + rl > u8.length) throw new Error('lof: corrupt stream (frame sections exceed frame size)');
  const lpc = readLpc(u8.subarray(12, 12 + ll), C, len, o);
  u8 = u8.subarray(12 + ll - 8);   // re-base so the table / range-coder / raw offsets below are relative to offset 8
  // tables -> per context: decode lookup (slot -> symbol), freq, start
  const lut = new Uint8Array(NCTX * TOT), FR = new Uint16Array(NCTX * NSYM), ST = new Uint16Array(NCTX * NSYM);
  let p = 8; const tEnd = 8 + tl;
  const byte = () => { if (p >= tEnd) throw new Error('lof: corrupt stream (tables truncated)'); return u8[p++]; };
  const vint = () => { let v = 0, sh = 0, b; do { if (sh > 14) throw new Error('lof: corrupt stream (bad frequency varint)'); b = byte(); v |= (b & 127) << sh; sh += 7; } while (b & 128); return v; };
  for (let k = 0; k < NCTX; k++) {
    const lo = byte(); if (lo === 255) continue; const hi = byte();
    if (lo > hi || hi >= NSYM) throw new Error('lof: corrupt stream (bad table range)');
    let a = 0;
    for (let s = lo; s <= hi; s++) { const f = vint(); if (a + f > TOT) throw new Error('lof: corrupt stream (bad frequency)'); FR[k * NSYM + s] = f; ST[k * NSYM + s] = a; lut.fill(s, k * TOT + a, k * TOT + a + f); a += f; }
    if (a !== TOT) throw new Error('lof: corrupt stream (table does not sum to 4096)');
  }
  if (p !== tEnd) throw new Error('lof: corrupt stream (table section size)');
  // ---- pass 1: residuals (context depends only on past residuals of the same channel)
  const res = new Int32Array(N);
  const rb = new Uint8Array(rl + 8); rb.set(u8.subarray(8 + tl, 8 + tl + rl));   // zero-padded: no bounds test in the loop
  const raw = u8.subarray(8 + tl + rl), rawLen = raw.length;
  let rp = 0, code = 0, range = 0xFFFFFFFF; for (let k = 0; k < 5; k++) code = (code * 256 + rb[rp++]) >>> 0;
  let acc = 0, nb = 0, q = 0;                     // raw bit reader state (acc holds nb bits, nb <= 31; q counts bytes asked for)
  const mean = new Int32Array(2); mean[0] = mean[1] = 64;
  for (let i = 0; i < N; i++) {
    const c = stereo ? (i & 1) : 0, mn = mean[c];
    let k = 32 - Math.clz32(mn >>> 4); if (k >= NCTX) k = NCTX - 1;
    // floor(code / r) is exact in doubles here (code < 2^32, r < 2^20)
    const rr = range >>> 12; let v = Math.floor(code / rr); if (v > 4095) v = 4095;
    const sym = lut[(k << 12) | v], j = k * NSYM + sym;
    if (FR[j] === 0) throw new Error('lof: corrupt stream (symbol not in table)');
    code -= rr * ST[j]; range = rr * FR[j];
    while (range < 16777216) { range = (range * 256) >>> 0; code = ((code * 256) + rb[rp++]) >>> 0; }
    let m = sym;
    if (sym >= 2) {
      const n = sym >>> 1; m = (2 | (sym & 1));
      let need = n - 2;
      while (need > 0) {                          // read 'need' raw bits, at most 16 at a time
        const take = need > 16 ? 16 : need;
        while (nb < take) { acc = ((acc << 8) | (q < rawLen ? raw[q] : 0)) & 0x7FFFFFFF; q++; nb += 8; }
        nb -= take; m = m * (1 << take) + ((acc >>> nb) & ((1 << take) - 1)); need -= take;
      }
    }
    let r = m;
    if (m) { if (nb < 1) { acc = ((acc << 8) | (q < rawLen ? raw[q] : 0)) & 0x7FFFFFFF; q++; nb += 8; } nb--; if ((acc >>> nb) & 1) r = -m; }
    res[i] = r;
    mean[c] = mn + ((m * 16 - mn) >> 4);
  }
  // a stream that ran out of data would otherwise decode silently from zero padding
  if (rp > rl + 4 || q > rawLen) throw new Error('lof: corrupt stream (frame data truncated)');
  // ---- pass 2: prediction
  predictPass(chs, s0, len, o, lpc, res, false);
}

// ---------------------------------------------------------------- container
// ---------------------------------------------------------------- grades
// Grade 0 = fastest, 5 = balance (default), 10 = smallest. A grade only chooses encoder settings; they are stored
// in the file header, so one decoder plays every grade. Measured on full-length tracks (lossy-sourced set):
//   grade        0     1     2     3     4     5     6     7     8     9     10
//   % of WAV   48.76 47.12 46.70 45.87 45.58 45.40 45.29 44.86 44.48 44.20 44.04
//   decode x   ~150  ~130  ~120  ~115  ~115  ~105  ~95   ~65   ~55   ~38   ~24   (faster than playback)
const BASE = { frame: 1 << 18, a: 4, ax: 4, muA: 0.06, c: 12, muC: 0.06, b: 0, muB: 0.05, lpcBlock: 4096, maxOrder: 16, orders: [0, 4, 8, 12, 16] };
const LPC8 = { maxOrder: 8, orders: [0, 4, 8] }, LPC16 = { maxOrder: 16, orders: [0, 4, 8, 12, 16] }, NOLPC = { maxOrder: 4, orders: [0] };
export const GRADES = [
  { ...NOLPC, c: 4 },             // 0  fastest
  { ...NOLPC, c: 8 },             // 1
  { ...NOLPC, c: 12 },            // 2
  { ...LPC8, c: 8 },              // 3
  { ...LPC8, c: 12 },             // 4
  { ...LPC16, c: 12 },            // 5  balance (default)
  { ...LPC16, c: 16 },            // 6
  { ...LPC16, c: 16, b: 32 },     // 7
  { ...LPC16, c: 16, b: 64 },     // 8
  { ...LPC16, c: 16, b: 128 },    // 9
  { ...LPC16, c: 16, b: 256 },    // 10 smallest
];
export const DEFAULT_GRADE = 5;
export const DEFAULTS = { ...BASE, ...GRADES[DEFAULT_GRADE] };

// encode options: { grade: 0..10 } (default 5); individual settings (a, ax, c, b, orders, ...) override the grade.
const MAGIC1 = 0x4C4F4631; // "LOF1": 1.x streams, read only
const MAGIC2 = 0x4C4F4632; // "LOF2": LOF1 plus a CRC-32 after the seek table (header) and at the end of every frame;
// frame i's CRC covers (header CRC u32 BE, i u32 BE, the frame's bytes), so a frame is bound to its file and position

// CRC-32 (IEEE 802.3, reflected, polynomial 0xEDB88320; the zlib / PNG one) over u8[start, end)
const CRC_TABLE = new Int32Array(256);
for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC_TABLE[i] = c; }
function crcAdd(c, u8, start, end) {               // c: running state, -1 at the start
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ u8[i]) & 255] ^ (c >>> 8);
  return c;
}
const crc32 = (u8, start, end) => (crcAdd(-1, u8, start, end) ^ -1) >>> 0;
function frameCrc(hcrc, i, u8, start, end) {
  const seed = new Uint8Array(8), dv = new DataView(seed.buffer); dv.setUint32(0, hcrc); dv.setUint32(4, i);
  return (crcAdd(crcAdd(-1, seed, 0, 8), u8, start, end) ^ -1) >>> 0;
}
const NUMKEYS = ['frame', 'a', 'ax', 'muA', 'b', 'muB', 'c', 'muC', 'lpcBlock', 'maxOrder'];

// Limits shared by encoder and decoder (the encoder never writes a stream its decoder rejects). They bound decode
// time per sample (filter taps) and memory per frame; grades use frame 2^18, a/ax 4, b <= 256, c <= 16, maxOrder <= 16.
const LIMITS = { frame: [1, 1 << 20], a: [0, 64], ax: [0, 64], b: [0, 1024], c: [0, 256], lpcBlock: [1, 1 << 20], maxOrder: [0, 64] };
const MULT4 = ['a', 'ax', 'b', 'c', 'maxOrder'];
function checkParams(o) {
  for (const k in LIMITS) {
    const v = o[k], [lo, hi] = LIMITS[k];
    if (!Number.isInteger(v) || v < lo || v > hi) throw new RangeError(`lof: ${k} must be an integer ${lo}..${hi}`);
  }
  for (const k of MULT4) if (o[k] & 3) throw new RangeError(`lof: ${k} must be a multiple of 4`);
  for (const k of ['muA', 'muB', 'muC']) if (!(o[k] >= 0 && o[k] <= 2)) throw new RangeError(`lof: ${k} must be a number 0..2`);
}
const checkBits = (bits) => { if (!Number.isInteger(bits) || bits < 1 || bits > 24) throw new RangeError('lof: bits must be an integer 1..24'); };

export function encode({ sampleRate, bits = 16, channels }, opts = {}) {
  const { grade = DEFAULT_GRADE, ...rest } = opts;
  if (!Number.isInteger(grade) || grade < 0 || grade >= GRADES.length) throw new Error('grade must be an integer 0..10');
  const o = { ...BASE, ...GRADES[grade], ...rest };
  if (!Array.isArray(channels) || channels.length < 1 || channels.length > 2) throw new Error('1 or 2 channels supported');
  const C = channels.length, n = channels[0].length;
  if (!Number.isInteger(sampleRate) || sampleRate < 1 || sampleRate > 0xFFFFFFFF) throw new RangeError('lof: sampleRate must be an integer 1..4294967295');
  checkBits(bits); checkParams(o);
  if (!Array.isArray(o.orders) || o.orders.some((p) => !Number.isInteger(p) || p < 0 || p & 3 || p > o.maxOrder)) throw new Error('LPC orders must be multiples of 4, <= maxOrder');
  if (!Number.isInteger(n) || n > 0xFFFFFFFF) throw new RangeError('lof: too many samples');
  const lo = -(2 ** (bits - 1)), hi = 2 ** (bits - 1) - 1;
  for (const ch of channels) {
    if (!ch || ch.length !== n) throw new Error('lof: channels must have equal lengths');
    for (let i = 0; i < n; i++) { const v = ch[i]; if (!(Number.isInteger(v) && v >= lo && v <= hi)) throw new RangeError(`lof: samples must be integers ${lo}..${hi} for ${bits}-bit`); }
  }
  const frames = [];
  for (let s0 = 0; s0 < n; s0 += o.frame) frames.push(encodeFrame(channels, s0, Math.min(o.frame, n - s0), o));
  const hdr = 16 + NUMKEYS.length * 8 + 4 + frames.length * 4 + 4;
  const out = new Uint8Array(hdr + frames.reduce((a, f) => a + f.length + 4, 0)), dv = new DataView(out.buffer);
  let p = 0; const u32 = (v) => { dv.setUint32(p, v); p += 4; };
  u32(MAGIC2); u32(sampleRate); u32(C | (bits << 8)); u32(n);
  for (const k of NUMKEYS) { dv.setFloat64(p, o[k]); p += 8; }
  u32(frames.length); for (const f of frames) u32(f.length + 4);      // seek table (frame sizes include the CRC)
  const hcrc = crc32(out, 0, p); u32(hcrc);                             // header CRC: magic .. end of seek table
  frames.forEach((f, i) => { const s = p; out.set(f, p); p += f.length; u32(frameCrc(hcrc, i, out, s, p)); });
  return out;
}

// decode options: { maxSamples } = the most samples per channel to accept (default: 10 minutes at the stream's
// sample rate; Infinity for no limit). A longer stream is refused with a RangeError before anything is allocated.
const DEFAULT_MAX_SECONDS = 600, MAX_DEFAULT_RATE = 384000;
export function decode(bytes, opts = {}) {
  const { maxSamples } = opts;
  if (maxSamples !== undefined && !(typeof maxSamples === 'number' && maxSamples >= 0 && (Number.isInteger(maxSamples) || maxSamples === Infinity)))
    throw new RangeError('lof: maxSamples must be a non-negative integer or Infinity');
  const HDR = 16 + NUMKEYS.length * 8 + 4;
  if (bytes.length < 4) throw new Error('not a Lossless Flow (.lof) stream');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let p = 0;
  const u32 = () => { const v = dv.getUint32(p); p += 4; return v; };
  const magic = u32(), v2 = magic === MAGIC2; let hcrc = 0;
  if (magic !== MAGIC1 && !v2) throw new Error('not a Lossless Flow (.lof) stream');
  if (bytes.length < HDR) throw new Error('lof: corrupt stream (header truncated)');
  if (v2) {                                                // LOF2: check the header CRC before any header field is used
    const hEnd = HDR + dv.getUint32(HDR - 4) * 4;          // end of the seek table; the CRC follows it
    if (hEnd + 4 > bytes.length) throw new Error('lof: corrupt stream (seek table truncated)');
    hcrc = crc32(bytes, 0, hEnd);
    if (hcrc !== dv.getUint32(hEnd)) throw new Error('lof: header checksum mismatch');
  }
  const sampleRate = u32(), cb = u32(), C = cb & 255, bits = cb >>> 8, n = u32(), o = {};
  for (const k of NUMKEYS) { o[k] = dv.getFloat64(p); p += 8; }
  if (C !== 1 && C !== 2) throw new Error('lof: corrupt stream (channel count must be 1 or 2)');
  if (sampleRate < 1) throw new Error('lof: corrupt stream (sample rate 0)');
  checkBits(bits); checkParams(o);
  // the default limit counts the rate at most 384 kHz, so a forged rate cannot lift it
  const limit = maxSamples === undefined ? DEFAULT_MAX_SECONDS * Math.min(sampleRate, MAX_DEFAULT_RATE) : maxSamples;
  if (n > limit) throw new RangeError(`lof: stream has ${n} samples per channel, more than maxSamples ${limit}`);
  const nf = u32();
  if (nf !== Math.ceil(n / o.frame)) throw new Error('lof: corrupt stream (frame count does not match length)');
  if (nf * 4 > bytes.length - p) throw new Error('lof: corrupt stream (seek table truncated)');
  const sizes = []; let total = 0; for (let i = 0; i < nf; i++) { const s = u32(); sizes.push(s); total += s; }
  if (v2) p += 4;                                          // header CRC, checked above
  if (total > bytes.length - p) throw new Error('lof: corrupt stream (frames truncated)');
  if (v2 && total < bytes.length - p) throw new Error('lof: trailing bytes after last frame');
  const chs = []; for (let c = 0; c < C; c++) chs.push(new Int32Array(n));
  for (let f = 0, s0 = 0; f < nf; f++, s0 += o.frame) {
    let end = p + sizes[f];
    if (v2) {                                              // LOF2: the frame's last 4 bytes are the CRC of the rest
      if (sizes[f] < 4) throw new Error('lof: corrupt stream (frame truncated)');
      end -= 4;
      if (frameCrc(hcrc, f, bytes, p, end) !== dv.getUint32(end)) throw new Error(`lof: frame ${f} checksum mismatch`);
    }
    decodeFrame(bytes.subarray(p, end), chs, s0, Math.min(o.frame, n - s0), o); p += sizes[f];
  }
  // samples outside the declared bit depth can only come from a damaged or hostile stream: clamp them
  const lo = -(2 ** (bits - 1)), hi = 2 ** (bits - 1) - 1;
  for (const ch of chs) for (let i = 0; i < n; i++) { const v = ch[i]; if (v > hi) ch[i] = hi; else if (v < lo) ch[i] = lo; }
  return { sampleRate, bits, channels: chs };
}
