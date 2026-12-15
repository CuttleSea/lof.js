// SPDX-License-Identifier: LGPL-3.0-or-later
// FLAC encode/decode through libflac.js, pure-JavaScript (asm.js) build — the comparison baseline.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const Flac = require('libflacjs/dist/libflac.js'); // asm.js variant: no WebAssembly

export function flacEncode({ sampleRate, bits = 16, channels }, level = 5) {
  const C = channels.length, n = channels[0].length, out = [];
  const enc = Flac.create_libflac_encoder(sampleRate, C, bits, level, n, false);
  Flac.init_encoder_stream(enc, (d) => { out.push(d.slice()); });
  const CH = 1 << 16;
  for (let s = 0; s < n; s += CH) {
    const m = Math.min(CH, n - s), buf = new Int32Array(m * C);
    for (let i = 0; i < m; i++) for (let c = 0; c < C; c++) buf[i * C + c] = channels[c][s + i];
    Flac.FLAC__stream_encoder_process_interleaved(enc, buf, m);
  }
  Flac.FLAC__stream_encoder_finish(enc); Flac.FLAC__stream_encoder_delete(enc);
  let len = 0; for (const b of out) len += b.length;
  const r = new Uint8Array(len); let o = 0; for (const b of out) { r.set(b, o); o += b.length; }
  return r;
}

export function flacDecode(bytes) {
  let pos = 0, C = 0, rate = 0, bps = 16; const parts = [];
  const dec = Flac.create_libflac_decoder(false);
  Flac.init_decoder_stream(dec,
    (want) => { const end = Math.min(pos + want, bytes.length); const b = bytes.subarray(pos, end); pos = end; return { buffer: b, readDataLength: b.length, error: false }; },
    (data, info) => { C = info.channels; rate = info.sampleRate; bps = info.bitsPerSample; parts.push(data.map((u) => bps === 16 ? new Int16Array(u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength)) : new Int32Array(u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength)))); },
    (err) => { throw new Error('flac decode error ' + err); });
  Flac.FLAC__stream_decoder_process_until_end_of_stream(dec);
  Flac.FLAC__stream_decoder_finish(dec); Flac.FLAC__stream_decoder_delete(dec);
  const n = parts.reduce((a, p) => a + p[0].length, 0), ch = [];
  for (let c = 0; c < C; c++) { const a = new Int32Array(n); let o = 0; for (const p of parts) { a.set(p[c], o); o += p[c].length; } ch.push(a); }
  return { sampleRate: rate, bits: bps, channels: ch };
}

export const flacReady = () => new Promise((res) => { if (Flac.isReady()) res(); else Flac.on('ready', () => res()); });

