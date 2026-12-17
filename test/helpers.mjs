// SPDX-License-Identifier: LGPL-3.0-or-later
// Shared test helpers: deterministic signals and a builder for hand-made LOF1 streams.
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
