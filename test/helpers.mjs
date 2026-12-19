// SPDX-License-Identifier: LGPL-3.0-or-later
// Shared test helpers: deterministic signals, a builder for hand-made LOF1 streams, LOF1 <-> LOF2 conversion.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));

// xorshift32, so every generated signal is the same on every run
export function prng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

// two sines plus a little noise, at 60 % of full scale
export function tone(C, bits, rate, n, seed = 1) {
  const rnd = prng(seed), amp = (2 ** (bits - 1) - 1) * 0.6, chs = [];
  for (let c = 0; c < C; c++) {
    const a = new Int32Array(n);
    for (let i = 0; i < n; i++) a[i] = Math.round(amp * (0.7 * Math.sin(2 * Math.PI * (440 + 110 * c) * i / rate) + 0.3 * Math.sin(2 * Math.PI * 3000 * i / rate)) + (rnd() - 0.5) * 8);
    chs.push(a);
  }
  return chs;
}

// signals that stress the coder: full-scale noise, alternating extremes, silence
export function signal(kind, C, bits, n, seed = 1) {
  const rnd = prng(seed), lo = -(2 ** (bits - 1)), hi = 2 ** (bits - 1) - 1, chs = [];
  for (let c = 0; c < C; c++) {
    const a = new Int32Array(n);
    for (let i = 0; i < n; i++) a[i] = kind === 'noise' ? lo + Math.floor(rnd() * (hi - lo + 1)) : kind === 'extremes' ? (i & 1 ? hi : lo) : 0;
    chs.push(a);
  }
  return chs;
}

export const NUMKEYS = ['frame', 'a', 'ax', 'muA', 'b', 'muB', 'c', 'muC', 'lpcBlock', 'maxOrder'];
export const GOOD = { frame: 1000, a: 4, ax: 4, muA: 0.06, b: 0, muB: 0.05, c: 4, muC: 0.06, lpcBlock: 4096, maxOrder: 4 };

// Build a LOF1 stream by hand. frames: [{ lpc: bytes, tables: bytes, rc: bytes, raw: bytes, ll?, tl?, rl? }].
// Every header field can be overridden; nf and sizes default to what the frames need.
export function build({ rate = 44100, C = 1, bits = 16, n = 1000, params = {}, frames = [], nf, sizes, cb } = {}) {
  const o = { ...GOOD, frame: n || 1, ...params };
  const fb = frames.map((f) => {
    const lpc = f.lpc || [], tb = f.tables || [], rc = f.rc || [], raw = f.raw || [];
    const u = new Uint8Array(12 + lpc.length + tb.length + rc.length + raw.length), dv = new DataView(u.buffer);
    dv.setUint32(0, f.ll ?? lpc.length); dv.setUint32(4, f.tl ?? tb.length); dv.setUint32(8, f.rl ?? rc.length);
    u.set(lpc, 12); u.set(tb, 12 + lpc.length); u.set(rc, 12 + lpc.length + tb.length); u.set(raw, 12 + lpc.length + tb.length + rc.length);
    return f.cut === undefined ? u : u.subarray(0, f.cut);
  });
  const count = nf ?? fb.length, sz = sizes ?? fb.map((f) => f.length);
  const hdr = new Uint8Array(16 + NUMKEYS.length * 8 + 4 + sz.length * 4), h = new DataView(hdr.buffer);
  h.setUint32(0, 0x4C4F4631); h.setUint32(4, rate); h.setUint32(8, cb ?? (C | (bits << 8))); h.setUint32(12, n);
  NUMKEYS.forEach((k, i) => h.setFloat64(16 + 8 * i, o[k]));
  h.setUint32(96, count); sz.forEach((s, i) => h.setUint32(100 + 4 * i, s));
  const total = fb.reduce((a, f) => a + f.length, 0), out = new Uint8Array(hdr.length + total);
  out.set(hdr); let p = hdr.length; for (const f of fb) { out.set(f, p); p += f.length; }
  return out;
}

// CRC-32 (IEEE, reflected 0xEDB88320), bit by bit: written apart from lof.js's table version so a broken table shows
export function crc32(u8, start = 0, end = u8.length) {
  let c = 0xFFFFFFFF;
  for (let i = start; i < end; i++) { c ^= u8[i]; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xEDB88320 : c >>> 1; }
  return (c ^ 0xFFFFFFFF) >>> 0;
}
// LOF2 frame i's CRC: CRC-32 of (header CRC u32 BE, i u32 BE, the frame's bytes)
export function frameCrc(hcrc, i, u8, start = 0, end = u8.length) {
  const x = new Uint8Array(8 + end - start), dv = new DataView(x.buffer);
  dv.setUint32(0, hcrc); dv.setUint32(4, i); x.set(u8.subarray(start, end), 8);
  return crc32(x);
}

// LOF2 <-> LOF1: the same bytes with the magic changed, the header CRC (after the seek table) and the 4-byte CRC at
// the end of every frame added or removed, and the seek table sizes adjusted by 4. toLof1 checks every CRC it drops.
// (lof.js reads LOF1 streams with trailing bytes; LOF2 refuses them, so toLof1 refuses them too.)
const HDR = 16 + NUMKEYS.length * 8 + 4;
export function toLof1(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), nf = dv.getUint32(HDR - 4), hEnd = HDR + 4 * nf;
  if (dv.getUint32(0) !== 0x4C4F4632) throw new Error('toLof1: not LOF2');
  const hcrc = crc32(b, 0, hEnd);
  if (hcrc !== dv.getUint32(hEnd)) throw new Error('toLof1: header CRC');
  const parts = [b.slice(0, hEnd)], pd = new DataView(parts[0].buffer);
  pd.setUint32(0, 0x4C4F4631);
  let p = hEnd + 4;
  for (let f = 0; f < nf; f++) {
    const s = dv.getUint32(HDR + 4 * f), end = p + s - 4;
    if (frameCrc(hcrc, f, b, p, end) !== dv.getUint32(end)) throw new Error(`toLof1: frame ${f} CRC`);
    pd.setUint32(HDR + 4 * f, s - 4); parts.push(b.subarray(p, end)); p += s;
  }
  if (p !== b.length) throw new Error('toLof1: trailing bytes');
  return concat(parts);
}
export function toLof2(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), nf = dv.getUint32(HDR - 4), hEnd = HDR + 4 * nf;
  const head = new Uint8Array(hEnd + 4), hd = new DataView(head.buffer); head.set(b.subarray(0, hEnd));
  hd.setUint32(0, 0x4C4F4632);
  for (let f = 0; f < nf; f++) hd.setUint32(HDR + 4 * f, dv.getUint32(HDR + 4 * f) + 4);
  const hcrc = crc32(head, 0, hEnd); hd.setUint32(hEnd, hcrc);
  const parts = [head]; let p = hEnd;
  for (let f = 0; f < nf; f++) {
    const s = dv.getUint32(HDR + 4 * f), fr = new Uint8Array(s + 4);
    fr.set(b.subarray(p, p + s)); new DataView(fr.buffer).setUint32(s, frameCrc(hcrc, f, fr, 0, s));
    parts.push(fr); p += s;
  }
  return concat(parts);
}
// rewrite a LOF2 stream's header CRC after the header was edited on purpose, and every frame CRC that fits in the
// stream (they are seeded with the header CRC)
export function reseal(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), nf = dv.getUint32(HDR - 4), hEnd = HDR + 4 * nf;
  const hcrc = crc32(b, 0, hEnd); dv.setUint32(hEnd, hcrc);
  let p = hEnd + 4;
  for (let f = 0; f < nf; f++) {
    const s = dv.getUint32(HDR + 4 * f);
    if (s < 4 || p + s > b.length) break;
    dv.setUint32(p + s - 4, frameCrc(hcrc, f, b, p, p + s - 4)); p += s;
  }
  return b;
}
const concat = (parts) => { const out = new Uint8Array(parts.reduce((a, x) => a + x.length, 0)); let q = 0; for (const x of parts) { out.set(x, q); q += x.length; } return out; };

// context tables: 26 entries; EMPTY = no symbols, ONLY(s) = symbol s with frequency 4096
export const EMPTY = [255];
export const ONLY = (s) => [s, s, 0x80, 0x20];
export const tables = (...first) => { const t = []; for (let k = 0; k < 26; k++) t.push(...(first[k] || EMPTY)); return t; };
export const ZERO_LPC = (blocks) => new Array(blocks).fill(0);

// Run one case from cases.mjs in its own process: a hang or a memory blow-up cannot take the test run with it.
export function isolated(name, { lib = ROOT, timeout = 5000 } = {}) {
  const r = spawnSync(process.execPath, ['--max-old-space-size=512', fileURLToPath(new URL('child.mjs', import.meta.url)), lib, name], { encoding: 'utf8', timeout, killSignal: 'SIGKILL' });
  if (r.error || r.signal) return { st: 'killed', err: String(r.error || r.signal) };
  try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return { st: 'crash', err: (r.stderr || '').slice(-300) }; }
}

// ---- a music-like signal, generated sample by sample from its index, so any part can be regenerated
// melody: a note every quarter second from a pentatonic scale, 4 harmonics, decaying envelope; bass: a note every
// bar; both panned differently per channel; plus quiet noise (the dither of a real recording)
export const RATE = 44100; const BEAT = RATE / 4, BAR = BEAT * 8, SCALE = [0, 2, 4, 7, 9, 12, 14, 16];
const hash = (x) => { x = Math.imul(x ^ (x >>> 16), 0x45d9f3b); x = Math.imul(x ^ (x >>> 16), 0x45d9f3b); return ((x ^ (x >>> 16)) >>> 0) / 4294967296; };
export function music(start, len) {
  const L = new Int32Array(len), R = new Int32Array(len);
  for (let j = 0; j < len; j++) {
    const i = start + j, k = Math.floor(i / BEAT), bk = Math.floor(i / BAR);
    const f = 220 * 2 ** (SCALE[Math.floor(hash(k) * 8)] / 12), fb = 55 * 2 ** (SCALE[Math.floor(hash(bk + 99991) * 5)] / 12);
    const t = (i - k * BEAT) / RATE, tb = (i - bk * BAR) / RATE, env = Math.exp(-t * 6), envb = Math.exp(-tb * 1.5), w = 2 * Math.PI * f * t;
    const mel = env * (Math.sin(w) + 0.5 * Math.sin(2 * w) + 0.25 * Math.sin(3 * w) + 0.12 * Math.sin(4 * w)), bass = envb * Math.sin(2 * Math.PI * fb * tb);
    const n0 = (hash(i * 2 + 7) - 0.5) * 6, n1 = (hash(i * 2 + 8) - 0.5) * 6;
    L[j] = Math.round(9000 * (0.8 * mel + 0.6 * bass) + n0); R[j] = Math.round(9000 * (0.5 * mel + 0.9 * bass) + n1);
  }
  return [L, R];
}
