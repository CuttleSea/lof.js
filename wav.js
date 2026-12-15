// SPDX-License-Identifier: LGPL-3.0-or-later
// Minimal 16/24-bit PCM WAV reader/writer (pure JS, no dependencies).
export function readWav(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let p = 12, fmt = null, data = null;
  while (p + 8 <= u8.length) {
    const id = String.fromCharCode(u8[p], u8[p + 1], u8[p + 2], u8[p + 3]);
    const size = dv.getUint32(p + 4, true);
    if (id === 'fmt ') fmt = { channels: dv.getUint16(p + 10, true), sampleRate: dv.getUint32(p + 12, true), bits: dv.getUint16(p + 22, true) };
    if (id === 'data') { data = { off: p + 8, size: Math.min(size, u8.length - p - 8) }; break; }
    p += 8 + size + (size & 1);
  }
  if (!fmt || !data || (fmt.bits !== 16 && fmt.bits !== 24)) throw new Error('need 16- or 24-bit PCM WAV');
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
