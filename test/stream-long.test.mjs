// SPDX-License-Identifier: LGPL-3.0-or-later
// A stream longer than decode()'s 10-minute default, encoded with LofEncoder to a file and decoded frame by frame
// with LofReader in bounded memory. Its own file, so node --test runs it in a process of its own and the memory
// figures are not those of other tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import vm from 'node:vm';
import { decode, LofEncoder, LofReader, lofHeaderSize, LOF_PREFIX } from '../lof.js';
import { prng, music, RATE } from './helpers.mjs';

test('stream: 10.5 minutes, encoded to a file and decoded frame by frame in bounded memory', () => {
  const n = Math.round(10.5 * 60 * RATE), CH = 4410, tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lof-stream-'));
  const bodyPath = path.join(tmp, 'body'), lofPath = path.join(tmp, 'long.lof');
  // two figures: the peak seen between collections (depends on when V8 collects), and the peak live memory measured
  // right after a full collection at every frame boundary (what the code actually holds)
  v8.setFlagsFromString('--expose-gc'); const gc = vm.runInNewContext('gc');
  const zero = () => ({ heapUsed: 0, arrayBuffers: 0, rss: 0, live: 0 });
  let peak = zero();
  gc(); const base0 = process.memoryUsage(), base = base0.heapUsed + base0.arrayBuffers;
  const sample = (collect) => { const m = process.memoryUsage(); for (const k of ['heapUsed', 'arrayBuffers', 'rss']) peak[k] = Math.max(peak[k], m[k]);
    if (collect) { gc(); const l = process.memoryUsage(); peak.live = Math.max(peak.live, l.heapUsed + l.arrayBuffers); } };
  try {
    // encode: frames go to a body file with a 4-byte gap after each; the header goes in front and the trailers
    // into the gaps once finish() has them
    const enc = new LofEncoder({ sampleRate: RATE, bits: 16, channels: 2 }), body = fs.openSync(bodyPath, 'w');
    const t0 = performance.now();
    const put = (frames) => { for (const f of frames) { fs.writeSync(body, f); fs.writeSync(body, new Uint8Array(4)); } };
    for (let s = 0; s < n; s += CH) { const f = enc.push(music(s, Math.min(CH, n - s))); put(f); sample(f.length > 0); }
    const { frames, header, trailers } = enc.finish(); put(frames); fs.closeSync(body);
    const out = fs.openSync(lofPath, 'w+'), src = fs.openSync(bodyPath, 'r'), blk = new Uint8Array(1 << 20);
    fs.writeSync(out, header);
    for (let got; (got = fs.readSync(src, blk)) > 0;) fs.writeSync(out, blk, 0, got);
    fs.closeSync(src);
    const encMs = performance.now() - t0, encPeak = { ...peak }; peak = zero();
    // decode: header first, then each frame's byte range
    const fd = out, size = fs.fstatSync(fd).size, at = (pos, len) => { const b = new Uint8Array(len); fs.readSync(fd, b, 0, len, pos); return b; };
    const r0 = new LofReader(at(0, lofHeaderSize(at(0, LOF_PREFIX))), { fileSize: size });
    trailers.forEach((t, i) => fs.writeSync(fd, t, 0, 4, r0.frameRange(i)[1] - 4));
    const r = new LofReader(at(0, r0.headerSize), { fileSize: size });
    assert.equal(r.length, n); assert.equal(r.frameCount, Math.ceil(n / r.frameLength));
    assert.throws(() => decode(at(0, r.headerSize)), /more than maxSamples/);   // the whole-buffer API refuses it
    const t1 = performance.now();
    for (let i = 0; i < r.frameCount; i++) {
      const [a, b] = r.frameRange(i), got = r.decodeFrame(i, at(a, b - a)), want = music(i * r.frameLength, got[0].length);
      assert.deepEqual(got, want, `frame ${i}`); sample(true);
    }
    const decMs = performance.now() - t1;
    // random seek: 8 frames in shuffled order
    const rnd = prng(7);
    for (let k = 0; k < 8; k++) {
      const i = Math.floor(rnd() * r.frameCount), [a, b] = r.frameRange(i);
      assert.deepEqual(r.decodeFrame(i, at(a, b - a)), music(i * r.frameLength, Math.min(r.frameLength, n - i * r.frameLength)));
    }
    fs.closeSync(fd);
    const MB = (v) => (v / 2 ** 20).toFixed(1);
    const pcmMB = MB(n * 2 * 4), lofMB = MB(size);
    console.log(`10.5 min stereo 16-bit 44.1 kHz: ${r.frameCount} frames, ${lofMB} MiB .lof (whole PCM as Int32Array: ${pcmMB} MiB)`);
    const fig = (p) => `peak live (after gc) ${MB(p.live)} MiB; peak seen heapUsed ${MB(p.heapUsed)} MiB, arrayBuffers ${MB(p.arrayBuffers)} MiB, rss ${MB(p.rss)} MiB`;
    console.log(`live memory before the run: ${MB(base)} MiB`);
    console.log(`encode ${(encMs / 1000).toFixed(1)} s (signal generation included), ${fig(encPeak)}`);
    console.log(`decode ${(decMs / 1000).toFixed(1)} s (reference generation included), ${fig(peak)}`);
    // bounded: live memory stays far below the whole PCM (212 MiB) and the whole file
    assert.ok(encPeak.live < 32 * 2 ** 20, 'encode live memory');
    assert.ok(peak.live < 32 * 2 ** 20, 'decode live memory');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
