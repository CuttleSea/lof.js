// SPDX-License-Identifier: LGPL-3.0-or-later
// Round trips across channels, bit depths and grades; decode options; output clamping; WAV; CLI errors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { encode, decode } from '../lof.js';
import { readWav, writeWav } from '../wav.js';
import { tone, signal, ROOT, toLof1, toLof2 } from './helpers.mjs';
import { extensible } from './cases.mjs';

const roundTrip = (pcm, opts) => { const back = decode(encode(pcm, opts)); assert.deepEqual(back.channels, pcm.channels); assert.equal(back.bits, pcm.bits); assert.equal(back.sampleRate, pcm.sampleRate); };

for (const C of [1, 2]) for (const bits of [8, 16, 24]) {
  test(`round trip ${C} ch ${bits}-bit, grades 0..10`, () => {
    for (let g = 0; g <= 10; g++) roundTrip({ sampleRate: 44100, bits, channels: tone(C, bits, 44100, 3000, g + 1) }, { grade: g, frame: 1024 });
  });
  test(`round trip ${C} ch ${bits}-bit, full-scale noise, extremes and silence`, () => {
    for (const kind of ['noise', 'extremes', 'silence']) for (const g of [0, 5, 10]) roundTrip({ sampleRate: 48000, bits, channels: signal(kind, C, bits, 2500, g + 7) }, { grade: g });
  });
}

test('round trip: empty, 1 sample, odd frame sizes, 1-bit and 24-bit extremes', () => {
  roundTrip({ sampleRate: 8000, bits: 16, channels: [new Int32Array(0)] });
  roundTrip({ sampleRate: 8000, bits: 16, channels: [Int32Array.of(-32768), Int32Array.of(32767)] });
  roundTrip({ sampleRate: 8000, bits: 1, channels: signal('extremes', 2, 1, 999) }, { frame: 7 });
  roundTrip({ sampleRate: 8000, bits: 24, channels: signal('extremes', 1, 24, 4097) }, { frame: 4097, lpcBlock: 13 });
  roundTrip({ sampleRate: 8000, bits: 16, channels: tone(2, 16, 8000, 3000) }, { a: 64, ax: 64, b: 1024, c: 256, maxOrder: 64, orders: [0, 32, 64] });
});

test('decode option maxSamples: exact limit passes, Infinity passes', () => {
  const bytes = encode({ sampleRate: 8000, bits: 16, channels: tone(1, 16, 8000, 1000) });
  assert.equal(decode(bytes, { maxSamples: 1000 }).channels[0].length, 1000);
  assert.equal(decode(bytes, { maxSamples: Infinity }).channels[0].length, 1000);
  assert.throws(() => decode(bytes, { maxSamples: 999 }), RangeError);
  assert.throws(() => decode(bytes, { maxSamples: 1.5 }), RangeError);
  assert.throws(() => decode(bytes, { maxSamples: '9' }), RangeError);
});

test('default maxSamples: 10 minutes at the stream rate', () => {
  // a header claiming 10 min + 1 sample at 8 kHz; refused before the frames are read
  // (patched in LOF1 form, then re-sealed as LOF2 so the header checksum is valid)
  const bytes = toLof1(encode({ sampleRate: 8000, bits: 16, channels: tone(1, 16, 8000, 100) }));
  new DataView(bytes.buffer).setUint32(12, 600 * 8000 + 1);
  assert.throws(() => decode(toLof2(bytes)), /more than maxSamples 4800000/);
});

test('L3: decoded samples are clamped to the declared bit depth', () => {
  const chs = [Int32Array.from({ length: 2000 }, (_, i) => Math.round(30000 * Math.sin(i / 10)))];
  const bytes = toLof1(encode({ sampleRate: 8000, bits: 16, channels: chs }));
  new DataView(bytes.buffer).setUint32(8, 1 | (8 << 8));   // relabel as 8-bit: every sample is now out of range
  const d = decode(toLof2(bytes));
  assert.equal(d.bits, 8);
  assert.deepEqual(d.channels[0], chs[0].map((v) => Math.max(-128, Math.min(127, v))));
});

test('WAV round trip, 16- and 24-bit, mono and stereo; WAVE_FORMAT_EXTENSIBLE PCM is read', () => {
  for (const bits of [16, 24]) for (const C of [1, 2]) {
    const chs = signal('noise', C, bits, 777, bits + C), w = readWav(writeWav({ sampleRate: 22050, bits, channels: chs }));
    assert.deepEqual(w.channels, chs); assert.equal(w.bits, bits); assert.equal(w.sampleRate, 22050);
  }
  assert.deepEqual(readWav(extensible({ wav: { writeWav } }, 1)).channels, [Int32Array.of(1, -2, 3, -4)]);
});

test('CLI: a damaged file ends with a one-line error and exit code 1', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lof-test-')), out = path.join(dir, 'out.wav');
  try {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'cli.js'), 'decode', path.join(ROOT, 'test/fixtures/repro/R3_empty_tables_hang.lof'), out], { encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL' });
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /R3_empty_tables_hang\.lof: lof: /);
    assert.doesNotMatch(r.stderr, /\n\s+at /);
    assert.equal(fs.existsSync(out), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
