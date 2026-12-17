// SPDX-License-Identifier: LGPL-3.0-or-later
// Files written by lof.js 1.0.0 (LOF1) decode to the same samples, and the encoder still writes the same bytes:
// its LOF2 output with the CRCs and the magic difference removed is byte-identical to the 1.0.0 file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { encode, decode } from '../lof.js';
import { tone, toLof1 } from './helpers.mjs';

const dir = new URL('fixtures/v1.0.0/', import.meta.url);
const manifest = JSON.parse(fs.readFileSync(new URL('manifest.json', dir)));
const read = (f) => new Uint8Array(fs.readFileSync(new URL(f, dir)));
const sha = (u8) => crypto.createHash('sha256').update(u8).digest('hex');
const pcmSha = (chs) => sha(Buffer.concat(chs.map((c) => Buffer.from(Int32Array.from(c).buffer))));

test('manifest lists 18 base files and 33 tones', () => {
  assert.equal(manifest.bases.length, 18);
  assert.equal(manifest.tones.length, 33);
});

for (const b of manifest.bases) {
  test(`1.0.0 base file ${b.file} (grade ${b.grade}): same samples, same bytes`, () => {
    const bytes = read(b.file); assert.equal(sha(bytes), b.sha256);
    const d = decode(bytes);
    assert.equal(pcmSha(d.channels), b.pcmSha256);
    assert.equal(sha(toLof1(encode(d, { grade: b.grade, frame: b.frame }))), b.sha256);
  });
}

for (const t of manifest.tones) {
  test(`1.0.0 tone ${t.file}: same samples, same bytes`, () => {
    const chs = tone(t.C, t.bits, t.rate, t.n, t.seed), opts = { grade: t.grade };
    if (t.frame) opts.frame = t.frame;
    const bytes = read(t.file);
    assert.deepEqual(decode(bytes).channels, chs);
    assert.equal(sha(toLof1(encode({ sampleRate: t.rate, bits: t.bits, channels: chs }, opts))), t.sha256);
  });
}
