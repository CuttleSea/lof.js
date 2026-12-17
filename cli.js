#!/usr/bin/env node
// SPDX-License-Identifier: LGPL-3.0-or-later
// Lossless Flow command line: convert between .wav (16/24-bit PCM, 1-2 channels) and .lof
//   lof encode [-g 0..10] input.wav [output.lof]     (-g: 0 fastest, 5 balance (default), 10 smallest)
//   lof decode input.lof [output.wav]
import fs from 'fs';
import { encode, decode } from './lof.js';
import { readWav, writeWav } from './wav.js';

const usage = () => { console.error('usage: lof encode [-g 0..10] input.wav [output.lof]\n       lof decode input.lof [output.wav]\n  -g, --grade  0 = fastest, 5 = balance (default), 10 = smallest'); process.exit(1); };
const args = process.argv.slice(2), cmd = args.shift();
let grade = 5; const files = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '-g' || args[i] === '--grade') { grade = Number(args[++i]); if (!Number.isInteger(grade) || grade < 0 || grade > 10) usage(); }
  else if (/^-g\d+$/.test(args[i])) { grade = Number(args[i].slice(2)); if (grade > 10) usage(); }
  else files.push(args[i]);
}
const [input, outArg] = files;
if (!['encode', 'decode'].includes(cmd) || !input) usage();
const swapExt = (p, ext) => p.replace(/\.[^./\\]*$/, '') + ext;
const t = performance.now();
try {
if (cmd === 'encode') {
  const out = outArg || swapExt(input, '.lof');
  const pcm = readWav(fs.readFileSync(input));
  const packed = encode(pcm, { grade });
  fs.writeFileSync(out, packed);
  const raw = pcm.length * pcm.channels.length * pcm.bits / 8;
  console.log(`${out}: grade ${grade}, ${packed.length} bytes (${(packed.length / raw * 100).toFixed(2)}% of PCM) in ${((performance.now() - t) / 1000).toFixed(2)} s`);
} else {
  const out = outArg || swapExt(input, '.wav');
  const pcm = decode(new Uint8Array(fs.readFileSync(input)));
  fs.writeFileSync(out, writeWav(pcm));
  console.log(`${out}: ${pcm.channels[0].length} samples x ${pcm.channels.length} ch, ${pcm.bits}-bit ${pcm.sampleRate} Hz in ${((performance.now() - t) / 1000).toFixed(2)} s`);
}
} catch (e) {
  // invalid or damaged input: print the codec's message instead of a stack trace; other errors keep their trace
  if (/^(lof|wav)\b|^not a Lossless Flow|^need 16- or 24-bit|^grade must|^1 or 2 channels|^LPC orders/.test(e.message)) { console.error(`${input}: ${e.message}`); process.exit(1); }
  throw e;
}
