// SPDX-License-Identifier: LGPL-3.0-or-later
// LOF2: layout and CRC-32 placement, round trips, and damage detection (every single-bit flip, every truncation,
// random splices from another file): a damaged LOF2 stream must never decode silently.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { encode, decode } from '../lof.js';
import { tone, signal, prng, crc32, toLof1, toLof2 } from './helpers.mjs';

const HDR = 100;   // magic, rate, channels|bits, length, 10 x f64, frame count
const u32 = (b, i) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(i);
const CLEAN = /^lof: |^not a Lossless Flow/;

// decode a damaged stream: returns 'header' / 'frame' (checksum), 'other' (an earlier clean error) or 'silent'
function verdict(b) {
  try { decode(b); return 'silent'; } catch (e) {
    assert.ok(['Error', 'RangeError'].includes(e.name), `${e.name}: ${e.message}`);
    assert.match(e.message, CLEAN);
    return /header checksum/.test(e.message) ? 'header' : /frame \d+ checksum/.test(e.message) ? 'frame' : 'other';
  }
}
const tally = (vs) => vs.reduce((t, v) => ((t[v] = (t[v] || 0) + 1), t), {});

test('CRC-32 helper matches the standard check value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
});

for (const C of [1, 2]) for (const bits of [8, 16, 24]) {
  test(`LOF2 layout and round trip, ${C} ch ${bits}-bit, grades 0..10`, () => {
    for (let g = 0; g <= 10; g++) {
      const pcm = { sampleRate: 44100, bits, channels: tone(C, bits, 44100, 3000, g + 1) }, b = encode(pcm, { grade: g, frame: 1024 });
      assert.equal(new TextDecoder().decode(b.subarray(0, 4)), 'LOF2');
      const nf = u32(b, HDR - 4), hEnd = HDR + 4 * nf;
      assert.equal(nf, 3);
      assert.equal(u32(b, hEnd), crc32(b, 0, hEnd), 'header CRC after the seek table');
      let p = hEnd + 4;
      for (let f = 0; f < nf; f++) { const s = u32(b, HDR + 4 * f); assert.equal(u32(b, p + s - 4), crc32(b, p, p + s - 4), `frame ${f} CRC`); p += s; }
      assert.equal(p, b.length, 'seek table sizes (CRC included) cover the whole stream');
      assert.equal(b.length, toLof1(b).length + 4 * nf + 4, 'overhead = 4 bytes per frame + 4');
      assert.deepEqual(decode(b).channels, pcm.channels);
    }
  });
}

test('LOF1 and LOF2 forms of the same stream decode identically (1.0.0 fixtures)', () => {
  const dir = new URL('fixtures/v1.0.0/', import.meta.url);
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.lof'))) {
    const b1 = new Uint8Array(fs.readFileSync(new URL(f, dir)));
    assert.deepEqual(decode(toLof2(b1)).channels, decode(b1).channels, f);
  }
});

const SMALL = [
  ['mono 16-bit grade 5, 3 frames', { sampleRate: 8000, bits: 16, channels: tone(1, 16, 8000, 300, 3) }, { frame: 128 }],
  ['stereo 24-bit grade 10, 2 frames', { sampleRate: 48000, bits: 24, channels: tone(2, 24, 48000, 200, 4) }, { grade: 10, frame: 100 }],
  ['stereo 8-bit grade 0, noise', { sampleRate: 22050, bits: 8, channels: signal('noise', 2, 8, 150, 5) }, { grade: 0, frame: 64 }],
  ['mono 16-bit silence, 1 frame', { sampleRate: 8000, bits: 16, channels: signal('silence', 1, 16, 50) }, {}],
];

for (const [name, pcm, opts] of SMALL) {
  test(`every single-bit flip is detected: ${name}`, () => {
    const b = encode(pcm, opts), vs = [];
    for (let i = 0; i < b.length; i++) for (let k = 0; k < 8; k++) { const x = b.slice(); x[i] ^= 1 << k; vs.push(verdict(x)); }
    const t = tally(vs);
    console.log(`# ${name}: ${b.length} bytes, ${vs.length} flips:`, JSON.stringify(t));
    assert.equal(vs.length, b.length * 8);
    assert.equal(t.silent, undefined, 'a damaged stream decoded silently');
  });

  test(`every truncation is detected: ${name}`, () => {
    const b = encode(pcm, opts), vs = [];
    for (let n = 0; n < b.length; n++) vs.push(verdict(b.slice(0, n)));
    assert.equal(tally(vs).silent, undefined);
  });
}

test('splices from another LOF2 stream are detected (300 random splices)', () => {
  const a = encode(...SMALL[0].slice(1)), o = encode(...SMALL[1].slice(1)), rnd = prng(17), vs = [];
  while (vs.length < 300) {
    const L = 1 + Math.floor(rnd() * 64), p = Math.floor(rnd() * (a.length - L)), q = Math.floor(rnd() * (o.length - L));
    const x = a.slice(); x.set(o.subarray(q, q + L), p);
    if (x.every((v, i) => v === a[i])) continue;      // the splice happened to change nothing
    vs.push(verdict(x));
  }
  assert.equal(tally(vs).silent, undefined);
});
