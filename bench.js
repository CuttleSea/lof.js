// SPDX-License-Identifier: LGPL-3.0-or-later
// Benchmark grouped by source type: FLAC (libflac.js pure-JS build) vs Lossless Flow.
// Decode speed = best of 3 runs. Every round trip is checked bit-for-bit.
import fs from 'fs';
import { readWav } from './wav.js';
import * as LOF from './lof.js';
import { flacEncode, flacDecode, flacReady } from './flacjs.js';
await flacReady();
// usage: node bench.js <folder of .wav> [grades, comma-separated; default 0,5,10]
const dir = process.argv[2] || '.';
const grades = (process.argv[3] || '0,5,10').split(',').map(Number);
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.wav')).sort();
// group by file name: put 'lossless' or 'synth' in a name to group it; everything else counts as lossy-sourced
const group = (f) => /24bit|lossless/i.test(f) ? 'lossless' : /synth/i.test(f) ? 'synthetic' : 'lossy';
const same = (a, b) => a.channels.every((c, i) => c.length === b.channels[i].length && c.every((v, j) => v === b.channels[i][j]));
const codecs = {
  'FLAC -5': [(a) => flacEncode(a, 5), flacDecode],
  'FLAC -8': [(a) => flacEncode(a, 8), flacDecode],
  ...Object.fromEntries(grades.map((g) => [`LoF -g${g}`, [(a) => LOF.encode(a, { grade: g }), LOF.decode]])),
};
const G = {}, rows = [];
for (const f of files) {
  const w = readWav(fs.readFileSync(`${dir}/${f}`)), a = { sampleRate: w.sampleRate, bits: w.bits, channels: w.channels };
  const raw = w.length * w.channels.length * w.bits / 8, sec = w.length / w.sampleRate, g = group(f);
  const row = { file: f, group: g, raw, sec };
  for (const [k, [enc, dec]] of Object.entries(codecs)) {
    let t = performance.now(); const b = enc(a); const te = performance.now() - t; let td = Infinity, back;
    for (let i = 0; i < 3; i++) { t = performance.now(); back = dec(b); td = Math.min(td, performance.now() - t); }
    if (!same(a, back)) throw new Error(`${k} round trip failed on ${f}`);
    row[k] = { size: b.length, enc: te, dec: td };
    const T = ((G[g] ||= { raw: 0, sec: 0, c: {} }).c[k] ||= { size: 0, enc: 0, dec: 0 }); T.size += b.length; T.enc += te; T.dec += td;
  }
  G[g].raw += raw; G[g].sec += sec; rows.push(row);
  console.log(f.padEnd(30), g.padEnd(9), Object.keys(codecs).map((k) => `${k} ${(row[k].size / raw * 100).toFixed(2)}%`).join(' | '));
}
for (const [g, d] of Object.entries(G)) {
  console.log(`\n${g}: ${(d.sec / 60).toFixed(1)} min, ${(d.raw / 1e6).toFixed(1)} MB PCM (all round trips bit-exact)`);
  for (const [k, T] of Object.entries(d.c)) console.log('  ' + k.padEnd(11), `${(T.size / d.raw * 100).toFixed(2)}%  vs FLAC -8 ${((T.size / d.c['FLAC -8'].size - 1) * 100).toFixed(1)}%  encode ${(d.sec / (T.enc / 1000)).toFixed(0)}x  decode ${(d.sec / (T.dec / 1000)).toFixed(0)}x faster than playback`);
}
fs.writeFileSync('results.json', JSON.stringify({ rows, groups: G, node: process.version }, null, 1));
