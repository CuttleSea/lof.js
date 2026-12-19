// SPDX-License-Identifier: LGPL-3.0-or-later
// Streaming API: LofEncoder writes the same bytes as encode(), LofReader decodes frames to the same samples as
// decode(). The long-stream test is in stream-long.test.mjs, in a process of its own for clean memory figures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { encode, decode, LofEncoder, LofReader, lofHeaderSize, LOF_PREFIX } from '../lof.js';
import { tone, signal, prng, toLof1, music, RATE } from './helpers.mjs';

const dir = new URL('fixtures/v1.0.0/', import.meta.url);
const manifest = JSON.parse(fs.readFileSync(new URL('manifest.json', dir)));
const read = (f) => new Uint8Array(fs.readFileSync(new URL(f, dir)));
const sha = (u8) => crypto.createHash('sha256').update(u8).digest('hex');
const concat = (parts) => { const out = new Uint8Array(parts.reduce((a, x) => a + x.length, 0)); let q = 0; for (const x of parts) { out.set(x, q); q += x.length; } return out; };

// streaming-encode pcm in chunks of the given sizes (cycled), then lay the file out: header, frame, trailer, ...
function streamEncode(pcm, opts, sizes) {
  const enc = new LofEncoder({ sampleRate: pcm.sampleRate, bits: pcm.bits, channels: pcm.channels.length }, opts);
  const n = pcm.channels[0].length, frames = [];
  for (let s = 0, k = 0; s < n; k++) { const len = Math.min(sizes[k % sizes.length], n - s); frames.push(...enc.push(pcm.channels.map((ch) => ch.subarray(s, s + len)))); s += len; }
  const { frames: last, header, trailers } = enc.finish(); frames.push(...last);
  assert.equal(frames.length, trailers.length);
  return concat([header, ...frames.flatMap((f, i) => [f, trailers[i]])]);
}
// decode every frame through LofReader, in the given order, and lay the samples out like decode()
function readerDecode(bytes, order) {
  const r = new LofReader(bytes.subarray(0, lofHeaderSize(bytes.subarray(0, LOF_PREFIX))), { fileSize: bytes.length });
  const chs = []; for (let c = 0; c < r.channels; c++) chs.push(new Int32Array(r.length));
  for (const i of order ?? [...Array(r.frameCount).keys()]) {
    const [a, b] = r.frameRange(i), got = r.decodeFrame(i, bytes.subarray(a, b));
    got.forEach((ch, c) => chs[c].set(ch, i * r.frameLength));
  }
  return { sampleRate: r.sampleRate, bits: r.bits, channels: chs };
}
const CHUNKS = [[1], [7, 1000, 3], [4096], [1e9]];

// ---- the existing test inputs: 1.0.0 base files and tones
for (const b of manifest.bases) {
  test(`stream: base ${b.file} (grade ${b.grade}): LofEncoder bytes = encode bytes; LofReader samples = decode samples`, () => {
    const bytes = read(b.file), pcm = decode(bytes), opts = { grade: b.grade, frame: b.frame }, whole = encode(pcm, opts);
    for (const sizes of CHUNKS) assert.equal(sha(streamEncode(pcm, opts, sizes)), sha(whole), `chunks ${sizes}`);
    assert.equal(sha(toLof1(streamEncode(pcm, opts, [333]))), b.sha256);
    assert.deepEqual(readerDecode(whole), decode(whole));
    assert.deepEqual(readerDecode(bytes), pcm);                       // LOF1 file read through LofReader
  });
}
test('stream: 1.0.0 tones, same bytes and samples', () => {
  for (const t of manifest.tones) {
    const pcm = { sampleRate: t.rate, bits: t.bits, channels: tone(t.C, t.bits, t.rate, t.n, t.seed) }, opts = { grade: t.grade };
    if (t.frame) opts.frame = t.frame;
    const whole = encode(pcm, opts);
    assert.equal(sha(streamEncode(pcm, opts, [1001, 17])), sha(whole), t.file);
    assert.deepEqual(readerDecode(read(t.file)).channels, pcm.channels, t.file);
  }
});
test('stream: noise, extremes, silence, empty, 1 sample, frame 7, 1-bit, 24-bit', () => {
  const cases = [
    [{ sampleRate: 48000, bits: 16, channels: signal('noise', 2, 16, 2500, 3) }, { grade: 0, frame: 512 }],
    [{ sampleRate: 48000, bits: 24, channels: signal('extremes', 1, 24, 4097, 4) }, { frame: 4097, lpcBlock: 13 }],
    [{ sampleRate: 48000, bits: 16, channels: signal('silence', 2, 16, 3000, 5) }, { grade: 10, frame: 1000 }],
    [{ sampleRate: 8000, bits: 16, channels: [new Int32Array(0)] }, {}],
    [{ sampleRate: 8000, bits: 16, channels: [Int32Array.of(-32768), Int32Array.of(32767)] }, {}],
    [{ sampleRate: 8000, bits: 1, channels: signal('extremes', 2, 1, 999) }, { frame: 7 }],
  ];
  for (const [pcm, opts] of cases) {
    const whole = encode(pcm, opts);
    for (const sizes of CHUNKS) assert.equal(sha(streamEncode(pcm, opts, sizes)), sha(whole));
    assert.deepEqual(readerDecode(whole), decode(whole));
  }
  // plain arrays are accepted like typed arrays
  const pcm = { sampleRate: 8000, bits: 16, channels: tone(2, 16, 8000, 3000) }, opts = { frame: 1000 };
  const enc = new LofEncoder({ sampleRate: 8000, bits: 16, channels: 2 }, opts);
  const frames = enc.push(pcm.channels.map((c) => Array.from(c))), { frames: last, header, trailers } = enc.finish();
  assert.equal(sha(concat([header, ...[...frames, ...last].flatMap((f, i) => [f, trailers[i]])])), sha(encode(pcm, opts)));
});

test('stream: random seek to frame N equals the slice of the whole decode', () => {
  const pcm = { sampleRate: 44100, bits: 16, channels: tone(2, 16, 44100, 50000, 9) }, bytes = encode(pcm, { frame: 4096 });
  const whole = decode(bytes), r = new LofReader(bytes, { fileSize: bytes.length }), rnd = prng(42);
  assert.equal(r.frameCount, Math.ceil(50000 / 4096));
  for (let k = 0; k < 40; k++) {
    const sample = Math.floor(rnd() * 50000), i = r.frameOf(sample), [a, b] = r.frameRange(i), got = r.decodeFrame(i, bytes.subarray(a, b));
    for (let c = 0; c < 2; c++) assert.deepEqual(got[c], whole.channels[c].subarray(i * 4096, Math.min(50000, (i + 1) * 4096)));
  }
  // shuffled order, all frames
  const order = [...Array(r.frameCount).keys()].sort(() => rnd() - 0.5);
  assert.deepEqual(readerDecode(bytes, order), whole);
});

test('stream: errors', () => {
  const pcm = { sampleRate: 8000, bits: 16, channels: tone(1, 16, 8000, 3000) }, bytes = encode(pcm, { frame: 1000 });
  const r = new LofReader(bytes), [a, b] = r.frameRange(1);
  assert.throws(() => new LofReader(bytes, { fileSize: bytes.length - 1 }), /frames truncated/);
  assert.throws(() => new LofReader(bytes, { fileSize: bytes.length + 1 }), /trailing bytes/);
  assert.throws(() => new LofReader(bytes.subarray(0, r.headerSize - 1)), /seek table truncated/);
  assert.throws(() => lofHeaderSize(Uint8Array.of(1, 2, 3, 4)), /not a Lossless Flow/);
  assert.throws(() => lofHeaderSize(bytes.subarray(0, 50)), /header truncated/);
  assert.equal(lofHeaderSize(bytes.subarray(0, LOF_PREFIX)), r.headerSize);
  assert.throws(() => r.decodeFrame(1, bytes.subarray(a, b - 1)), /needs/);
  assert.throws(() => r.decodeFrame(2, bytes.subarray(a, b)), /needs|checksum/);
  assert.throws(() => r.decodeFrame(3, bytes.subarray(a, b)), RangeError);
  assert.throws(() => r.frameOf(3000), RangeError);
  const bad = bytes.slice(a, b); bad[20] ^= 1;
  assert.throws(() => r.decodeFrame(1, bad), /^Error: lof: frame 1 checksum mismatch$/);
  const enc = new LofEncoder({ sampleRate: 8000, bits: 16, channels: 1 }, { frame: 1000 });
  assert.throws(() => enc.push([Int32Array.of(1), Int32Array.of(1)]), /1 channel/);
  assert.throws(() => enc.push([Int32Array.of(40000)]), RangeError);
  assert.throws(() => enc.push([[1.5]]), RangeError);
  enc.finish();
  assert.throws(() => enc.push([Int32Array.of(1)]), /finished/);
  assert.throws(() => enc.finish(), /finished/);
  assert.throws(() => new LofEncoder({ sampleRate: 8000, bits: 16, channels: 3 }), /1 or 2 channels/);
  assert.throws(() => new LofEncoder({ sampleRate: 8000, bits: 25, channels: 1 }), /bits must be/);
  assert.throws(() => new LofEncoder({ sampleRate: 8000, bits: 16, channels: 1 }, { grade: 11 }), /grade/);
});

test('stream: one minute of the music signal, LofEncoder bytes = encode bytes', () => {
  const n = 60 * RATE, pcm = { sampleRate: RATE, bits: 16, channels: music(0, n) }, whole = encode(pcm);
  assert.equal(sha(streamEncode(pcm, {}, [RATE / 10])), sha(whole));
  assert.deepEqual(readerDecode(whole), decode(whole));
});
