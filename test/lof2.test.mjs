// SPDX-License-Identifier: LGPL-3.0-or-later
// LOF2: layout and CRC-32 placement, round trips, and damage detection (every single-bit flip, every truncation,
// random splices from another file): a damaged LOF2 stream must never decode silently.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { encode, decode } from '../lof.js';
import { tone, signal, prng, crc32, frameCrc, toLof1, toLof2 } from './helpers.mjs';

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
      const hcrc = crc32(b, 0, hEnd);
      assert.equal(u32(b, hEnd), hcrc, 'header CRC after the seek table');
      let p = hEnd + 4;
      for (let f = 0; f < nf; f++) { const s = u32(b, HDR + 4 * f); assert.equal(u32(b, p + s - 4), frameCrc(hcrc, f, b, p, p + s - 4), `frame ${f} CRC (seeded with header CRC and index)`); p += s; }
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

// frame i's [start, end) byte range (CRC included) in a LOF2 stream
const frameAt = (b, i) => { const nf = u32(b, HDR - 4); let p = HDR + 4 * nf + 4; for (let f = 0; f < i; f++) p += u32(b, HDR + 4 * f); return [p, p + u32(b, HDR + 4 * i)]; };
const silence = (rate) => encode({ sampleRate: rate, bits: 16, channels: signal('silence', 2, 16, 256) }, { frame: 64 });

test('two equal-size frames swapped: frame checksum mismatch (CRC bound to the index)', () => {
  const b = silence(8000), [a0, a1] = frameAt(b, 0), [b0, b1] = frameAt(b, 2);
  assert.equal(a1 - a0, b1 - b0, 'frames 0 and 2 have the same size');
  const x = b.slice(); x.set(b.subarray(b0, b1), a0); x.set(b.subarray(a0, a1), b0);
  assert.throws(() => decode(x), /^Error: lof: frame 0 checksum mismatch$/);
  const y = b.slice(); y.set(b.subarray(a0, a1), b0);      // frame 0 copied over frame 2: moved to another index
  assert.throws(() => decode(y), /^Error: lof: frame 2 checksum mismatch$/);
});

test('a frame and its CRC spliced from another file with the same seek size: frame checksum mismatch', () => {
  const b = silence(8000), o = silence(44100), [p0, p1] = frameAt(b, 1), [q0, q1] = frameAt(o, 1);
  assert.equal(p1 - p0, q1 - q0);
  assert.deepEqual(b.subarray(p0, p1 - 4), o.subarray(q0, q1 - 4), 'same frame bytes, only the CRC differs');
  const x = b.slice(); x.set(o.subarray(q0, q1), p0);
  assert.throws(() => decode(x), /^Error: lof: frame 1 checksum mismatch$/);
});

test('trailing bytes: LOF2 refuses them, LOF1 (1.0.0 fixture) still accepts them', () => {
  const b = encode(...SMALL[0].slice(1)), x = new Uint8Array(b.length + 1); x.set(b);
  assert.throws(() => decode(x), /^Error: lof: trailing bytes after last frame$/);
  const l1 = new Uint8Array(fs.readFileSync(new URL('fixtures/v1.0.0/base00.lof', import.meta.url))), y = new Uint8Array(l1.length + 7); y.set(l1);
  assert.deepEqual(decode(y).channels, decode(l1).channels);
});

test('LOF2 relabelled as LOF1 (2-bit magic change) is rejected or decodes the same audio, never wrong audio', () => {
  const vs = [];
  for (const [name, pcm, opts] of [...SMALL, ['tone grades', { sampleRate: 44100, bits: 16, channels: tone(2, 16, 44100, 3000) }, { frame: 1024 }]]) {
    for (const g of [0, 5, 10]) {
      const x = encode(pcm, { ...opts, grade: g }); x[3] = 0x31;
      try { const d = decode(x); assert.deepEqual(d.channels, pcm.channels, `${name} g${g}: decoded wrong audio`); vs.push('same audio'); }
      catch (e) { if (e.code === 'ERR_ASSERTION') throw e; assert.match(e.message, CLEAN); vs.push(e.message.replace(/\d+/g, '#')); }
    }
  }
  console.log('# LOF2 -> LOF1 magic:', JSON.stringify(tally(vs)));
  assert.equal(vs.length, 15);
});
