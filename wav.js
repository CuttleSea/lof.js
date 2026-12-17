// SPDX-License-Identifier: LGPL-3.0-or-later
// Minimal 16/24-bit PCM WAV reader/writer (pure JS, no dependencies).
export function readWav(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const tag4 = (o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
  if (u8.length < 12 || tag4(0) !== 'RIFF' || tag4(8) !== 'WAVE') throw new Error('wav: not a RIFF/WAVE file');
  let p = 12, fmt = null, data = null;
  while (p + 8 <= u8.length) {
    const id = tag4(p);
    const size = dv.getUint32(p + 4, true);
    if (id === 'fmt ') {
      if (size < 16 || p + 8 + size > u8.length) throw new Error('wav: bad fmt chunk');
      const format = dv.getUint16(p + 8, true);
      // WAVE_FORMAT_EXTENSIBLE: the sub-format GUID must be KSDATAFORMAT_SUBTYPE_PCM
      const PCM_GUID = [1, 0, 0, 0, 0, 0, 0x10, 0, 0x80, 0, 0, 0xAA, 0, 0x38, 0x9B, 0x71];
      if (format === 0xFFFE ? size < 40 || PCM_GUID.some((b, i) => u8[p + 32 + i] !== b) : format !== 1) throw new Error('wav: only integer PCM WAV is supported');
      fmt = { channels: dv.getUint16(p + 10, true), sampleRate: dv.getUint32(p + 12, true), bits: dv.getUint16(p + 22, true) };
    }
    if (id === 'data') { data = { off: p + 8, size: Math.min(size, u8.length - p - 8) }; break; }
    p += 8 + size + (size & 1);
  }
  if (!fmt || !data || (fmt.bits !== 16 && fmt.bits !== 24)) throw new Error('need 16- or 24-bit PCM WAV');
  if (fmt.channels < 1 || fmt.channels > 2) throw new Error('wav: need 1 or 2 channels');
  const B = fmt.bits / 8, n = Math.floor(data.size / (B * fmt.channels));
  const ch = [];
  for (let c = 0; c < fmt.channels; c++) ch.push(new Int32Array(n));
  for (let i = 0, q = data.off; i < n; i++)
    for (let c = 0; c < fmt.channels; c++, q += B) ch[c][i] = B === 2 ? dv.getInt16(q, true) : ((u8[q] | (u8[q + 1] << 8) | (u8[q + 2] << 16)) << 8) >> 8;
  return { sampleRate: fmt.sampleRate, bits: fmt.bits, channels: ch, length: n };
}

export function writeWav({ sampleRate, bits = 16, channels }) {
  if (bits !== 16 && bits !== 24) throw new Error('writeWav supports 16- or 24-bit');
  const C = channels.length, n = channels[0].length, B = bits / 8, size = n * C * B;
  if (C < 1 || C > 2 || channels.some((ch) => ch.length !== n)) throw new Error('wav: need 1 or 2 channels of equal length');
  if (36 + size > 0xFFFFFFFF) throw new RangeError('wav: too long for a WAV file (4 GiB)');
  const lo = -(2 ** (bits - 1)), hi = 2 ** (bits - 1) - 1;
  for (const ch of channels) for (let i = 0; i < n; i++) { const v = ch[i]; if (!(Number.isInteger(v) && v >= lo && v <= hi)) throw new RangeError(`wav: samples must be integers ${lo}..${hi} for ${bits}-bit`); }
  const u8 = new Uint8Array(44 + size), dv = new DataView(u8.buffer);
  const s = (o, t) => { for (let i = 0; i < 4; i++) u8[o + i] = t.charCodeAt(i); };
  s(0, 'RIFF'); dv.setUint32(4, 36 + size, true); s(8, 'WAVE'); s(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, C, true);
  dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * C * B, true);
  dv.setUint16(32, C * B, true); dv.setUint16(34, bits, true); s(36, 'data'); dv.setUint32(40, size, true);
  for (let i = 0, q = 44; i < n; i++) for (let c = 0; c < C; c++, q += B) {
    const v = channels[c][i];
    if (B === 2) dv.setInt16(q, v, true); else { u8[q] = v & 255; u8[q + 1] = (v >> 8) & 255; u8[q + 2] = (v >> 16) & 255; }
  }
  return u8;
}
