// SPDX-License-Identifier: LGPL-3.0-or-later
// Hostile and invalid inputs. Each case must end in a clean error that matches `expect`; test/child.mjs runs
// one case per process. Every crafted stream differs from the valid `crafted-ok` stream in one defect only.
import fs from 'node:fs';
import { build, tables, ONLY, EMPTY, ZERO_LPC, tone, toLof2, reseal } from './helpers.mjs';

const fixture = (name) => new Uint8Array(fs.readFileSync(new URL(`fixtures/repro/${name}`, import.meta.url)));
const all = (t) => tables(...new Array(26).fill(t));
const RC = [0, 0, 0, 0, 0];                       // the range decoder reads 5 bytes before the first symbol
const HALF = [0, 1, 0x80, 0x10, 0x80, 0x10];      // symbols 0 and 1, frequency 2048 each
const frame = (f = {}) => ({ lpc: ZERO_LPC(1), tables: all(ONLY(0)), rc: RC, ...f });
const dec = (opts) => ({ lof }, bytes) => lof.decode(bytes, opts);
const D = (bytes, expect, opts) => ({ kind: 'decode', bytes: () => bytes, opts, expect });
const E = (run, expect) => ({ kind: 'encode', run, expect });
const W = (run, expect) => ({ kind: 'wav', run, expect });
const pcm = (over = {}) => ({ sampleRate: 44100, bits: 16, channels: tone(1, 16, 44100, 500), ...over });
// LOF2: the valid crafted stream (header 100 + 4 seek + 4 CRC = 108 bytes, then one frame ending in its CRC)
const ok2 = () => toLof2(build({ frames: [frame()] }));
const hit = (b, i, x = 1) => { b[i < 0 ? b.length + i : i] ^= x; return b; };
const set32 = (b, i, v) => { new DataView(b.buffer).setUint32(i, v); return b; };
const wav = (patch) => (m) => { const w = m.wav.writeWav({ sampleRate: 8000, bits: 16, channels: [new Int32Array(8)] }); patch(w, new DataView(w.buffer)); return m.wav.readWav(w); };

export const OK = {
  'crafted-ok': () => build({ frames: [frame()] }),
  'crafted-ok LOF2': ok2,
  'crafted-ok-rc': () => build({ frames: [frame({ tables: all(HALF), rc: new Array(200).fill(0x55), raw: new Array(200).fill(0) })] }),
};

export const CASES = {
  // ---- the reviewer's reproducers (fixtures/repro), unchanged
  'repro F1_fuzz_trunc_179B_hang': D(fixture('F1_fuzz_trunc_179B_hang.lof'), /^lof: /),
  'repro R11_muA_NaN': D(fixture('R11_muA_NaN.lof'), /muA must be/),
  'repro R1_filter_c_2p20': D(fixture('R1_filter_c_2p20.lof'), /c must be an integer/),
  'repro R1b_filter_b_2p16': D(fixture('R1b_filter_b_2p16.lof'), /b must be an integer/),
  'repro R1c_bomb_taps': D(fixture('R1c_bomb_taps.lof'), /^lof: /),
  'repro R2_bomb_2x2p25': D(fixture('R2_bomb_2x2p25.lof'), /^lof: /),
  'repro R2b_bomb_2x2p28': D(fixture('R2b_bomb_2x2p28.lof'), /^lof: /),
  'repro R3_empty_tables_hang': D(fixture('R3_empty_tables_hang.lof'), /^lof: /),
  'repro R4_rl_4GiB': D(fixture('R4_rl_4GiB.lof'), /^lof: /),
  'repro R9_C3_silent': D(fixture('R9_C3_silent.lof'), /channel count/),
  'repro R5_wav_channels0': { kind: 'wav', run: (m) => m.wav.readWav(fixture('R5_wav_channels0.wav')), expect: /1 or 2 channels/ },

  // ---- the same attacks with an otherwise valid header, so the deeper guards are reached
  'H1 empty tables (R3)': D(build({ frames: [frame({ tables: all(EMPTY) })] }), /symbol not in table/),
  'H1 table hi >= 56': D(build({ frames: [frame({ tables: all([0, 56, 0x80, 0x20]) })] }), /bad table range/),
  'H1 table lo > hi': D(build({ frames: [frame({ tables: all([5, 3, 0x80, 0x20]) })] }), /bad table range/),
  'H1 table sum short': D(build({ frames: [frame({ tables: all([0, 0, 0xA0, 0x1F]) })] }), /does not sum to 4096/),
  'H1 table sum over': D(build({ frames: [frame({ tables: all([0, 1, 0xA0, 0x1F, 0xC8, 0x01]) })] }), /\(bad frequency\)/),
  'H1 frequency varint too long': D(build({ frames: [frame({ tables: all([0, 0, 0x80, 0x80, 0x80, 0x00]) })] }), /frequency varint/),
  'H1 tables truncated': D(build({ frames: [frame({ tl: 50 })] }), /tables truncated/),
  'H1 table section size': D(build({ frames: [frame({ tables: [...all(ONLY(0)), 7] })] }), /table section size/),
  'H1 range data truncated': D(build({ frames: [frame({ tables: all(HALF), raw: new Array(200).fill(0) })] }), /frame data truncated/),
  'H1 raw data truncated': D(build({ frames: [frame({ tables: all(ONLY(1)) })] }), /frame data truncated/),
  'H1 frame shorter than 12': D(build({ frames: [frame({ cut: 8 })] }), /frame truncated/),
  'H1 LPC order > maxOrder': D(build({ frames: [frame({ lpc: [8, 10, ...new Array(8).fill(2)] })] }), /bad LPC order/),
  'H1 LPC order not x4': D(build({ frames: [frame({ lpc: [2, 10, 2, 2] })] }), /bad LPC order/),
  'H1 LPC shift > 30': D(build({ frames: [frame({ lpc: [4, 31, 2, 2, 2, 2] })] }), /bad LPC shift/),
  'H1 LPC coefficient varint too long': D(build({ frames: [frame({ lpc: [4, 10, ...new Array(9).fill(0x80), 0, 2, 2, 2] })] }), /bad LPC coefficient/),
  'H1 LPC truncated': D(build({ frames: [frame({ lpc: [4, 10, 2] })] }), /LPC section truncated/),
  'H1 LPC section size': D(build({ frames: [frame({ lpc: [0, 0] })] }), /LPC section size/),
  'M1 LPC blocks exceed section': D(build({ params: { lpcBlock: 1 }, frames: [frame({ lpc: ZERO_LPC(10) })] }), /LPC section too short/),
  'M1 range length 4 GiB (R4)': D(build({ frames: [frame({ rl: 0xFFFFFFF0 })] }), /exceed frame size/),
  'M1 bomb 2 x 2^25 samples (R2)': D(build({ C: 2, n: 2 ** 25, params: { frame: 2 ** 20 }, nf: 32, frames: [] }), /maxSamples/),
  'M1 maxSamples option': D(build({ frames: [frame()] }), /maxSamples/, { maxSamples: 999 }),
  'M1 maxSamples option invalid': D(build({ frames: [frame()] }), /maxSamples must be/, { maxSamples: -1 }),
  'M1 forged sample rate cannot lift the default': D(build({ rate: 0xFFFFFFFF, n: 600 * 384000 + 1, params: { frame: 2 ** 20 }, nf: 220, frames: [] }), /maxSamples/),
  'M1 seek table truncated': D(build({ rate: 384000, n: 1000 * 2 ** 17, params: { frame: 2 ** 17 }, nf: 1000, sizes: [] }), /seek table truncated/),
  'M1 frames truncated': D(build({ frames: [frame()], sizes: [100000] }), /frames truncated/),
  'H2 frame count does not match': D(build({ frames: [frame(), frame()] }), /frame count/),
  'H2 c too large (R1c)': D(build({ n: 2 ** 22, params: { frame: 2 ** 20, c: 2 ** 16 }, nf: 4, frames: [] }), /c must be an integer/),
  'H2 frame 0': D(build({ params: { frame: 0 }, frames: [frame()] }), /frame must be/),
  'H2 frame fraction': D(build({ params: { frame: 999.5 }, frames: [frame()] }), /frame must be/),
  'H2 a not x4': D(build({ params: { a: 6 }, frames: [frame()] }), /a must be a multiple of 4/),
  'H2 a negative': D(build({ params: { a: -4 }, frames: [frame()] }), /a must be an integer/),
  'H2 maxOrder 2^32+4': D(build({ params: { maxOrder: 2 ** 32 + 4 }, frames: [frame()] }), /maxOrder must be/),
  'H2 muC 3': D(build({ params: { muC: 3 }, frames: [frame()] }), /muC must be/),
  'H2 channels 0': D(build({ C: 0, frames: [frame()] }), /channel count/),
  'H2 bits 0': D(build({ bits: 0, frames: [frame()] }), /bits must be/),
  'H2 bits 25': D(build({ bits: 25, frames: [frame()] }), /bits must be/),
  'H2 sample rate 0': D(build({ rate: 0, frames: [frame()] }), /sample rate 0/),
  'H2 header truncated': D(build({ frames: [frame()] }).subarray(0, 60), /header truncated/),
  'H2 shorter than the magic': D(new Uint8Array([0x4C, 0x4F]), /not a Lossless Flow/),

  // ---- LOF2 checksums (M3): one defect each in the valid LOF2 stream
  'C1 LOF2 header byte damaged': D(hit(ok2(), 20), /^lof: header checksum mismatch$/),
  'C1 LOF2 seek table size damaged': D(hit(ok2(), 100 + 3, 4), /^lof: header checksum mismatch$/),
  'C1 LOF2 header CRC damaged': D(hit(ok2(), 104 + 2), /^lof: header checksum mismatch$/),
  'C1 LOF2 frame byte damaged': D(hit(ok2(), 108 + 13), /^lof: frame 0 checksum mismatch$/),
  'C1 LOF2 frame CRC damaged': D(hit(ok2(), -1, 0x80), /^lof: frame 0 checksum mismatch$/),
  'C1 LOF2 frame count 2^32-1': D(set32(ok2(), 96, 0xFFFFFFFF), /seek table truncated/),
  'C1 LOF2 no room for the header CRC': D(ok2().subarray(0, 106), /seek table truncated/),
  'C1 LOF2 frame truncated': D(ok2().subarray(0, 120), /frames truncated/),
  'C1 LOF2 frame shorter than its CRC': D(reseal(set32(ok2(), 100, 3).slice(0, 108 + 3)), /frame truncated/),
  'C1 LOF2 deeper guards still run (R3)': D(toLof2(build({ frames: [frame({ tables: all(EMPTY) })] })), /symbol not in table/),
  'C1 LOF2 limits still checked (R1c)': D(reseal(set32(ok2(), 16 + 6 * 8, 0x40F00000)), /c must be an integer/),

  // ---- encoder input (M2, L1)
  'M2 samples 2^30 with bits 32': E((m) => m.lof.encode(pcm({ bits: 32, channels: [Int32Array.from({ length: 4096 }, (_, i) => Math.round(Math.sin(i / 3) * (2 ** 30 - 1)))] })), /bits must be/),
  'M2 sample above 16-bit range': E((m) => m.lof.encode(pcm({ channels: [Int32Array.from({ length: 100 }, (_, i) => (i === 50 ? 32768 : 0))] })), /samples must be integers/),
  'M2 sample below 16-bit range': E((m) => m.lof.encode(pcm({ channels: [Int32Array.from({ length: 100 }, (_, i) => (i === 50 ? -32769 : 0))] })), /samples must be integers/),
  'L1 frame 0 (R7)': E((m) => m.lof.encode(pcm(), { frame: 0 }), /frame must be/),
  'L1 frame negative': E((m) => m.lof.encode(pcm(), { frame: -100 }), /frame must be/),
  'L1 c not x4': E((m) => m.lof.encode(pcm(), { c: 5 }), /c must be a multiple of 4/),
  'L1 muA NaN': E((m) => m.lof.encode(pcm(), { muA: NaN }), /muA must be/),
  'L1 float samples (R12)': E((m) => m.lof.encode(pcm({ channels: [Float32Array.from({ length: 100 }, (_, i) => Math.sin(i / 9))] })), /samples must be integers/),
  'L1 unequal channels (R13)': E((m) => m.lof.encode(pcm({ channels: [new Int32Array(100), new Int32Array(10)] })), /equal lengths/),
  'L1 three channels': E((m) => m.lof.encode(pcm({ channels: [new Int32Array(10), new Int32Array(10), new Int32Array(10)] })), /1 or 2 channels/),
  'L1 sample rate 0': E((m) => m.lof.encode(pcm({ sampleRate: 0 })), /sampleRate must be/),
  'L1 sample rate missing': E((m) => m.lof.encode(pcm({ sampleRate: undefined })), /sampleRate must be/),
  'L1 negative LPC order': E((m) => m.lof.encode(pcm(), { orders: [-4] }), /LPC orders/),
  'L1 too many samples': E((m) => m.lof.encode(pcm({ channels: [{ length: 2 ** 32 }] })), /too many samples/),

  // ---- WAV (H3, L2, L3)
  'H3 WAV channels 3': W(wav((w, dv) => dv.setUint16(22, 3, true)), /1 or 2 channels/),
  'L2 WAV no RIFF magic': W(wav((w) => { w[0] = 0x58; }), /not a RIFF\/WAVE/),
  'L2 WAV no WAVE magic': W(wav((w) => { w[8] = 0x58; }), /not a RIFF\/WAVE/),
  'L2 WAV fmt chunk < 16 bytes': W(wav((w, dv) => dv.setUint32(16, 12, true)), /bad fmt chunk/),
  'L2 WAV fmt chunk truncated': W((m) => { const w = m.wav.writeWav({ sampleRate: 8000, bits: 16, channels: [new Int32Array(8)] }); return m.wav.readWav(w.subarray(0, 30)); }, /bad fmt chunk/),
  'L2 WAV float format': W(wav((w, dv) => dv.setUint16(20, 3, true)), /only integer PCM/),
  'L2 WAV extensible float': W((m) => m.wav.readWav(extensible(m, 3)), /only integer PCM/),
  'L3 writeWav out of range': W((m) => m.wav.writeWav({ sampleRate: 8000, bits: 16, channels: [Int32Array.of(0, 40000)] }), /samples must be integers/),
  'L3 writeWav unequal channels': W((m) => m.wav.writeWav({ sampleRate: 8000, bits: 16, channels: [new Int32Array(4), new Int32Array(3)] }), /equal length/),
  'L3 writeWav over 4 GiB': W((m) => m.wav.writeWav({ sampleRate: 8000, bits: 16, channels: [{ length: 2 ** 31 }] }), /4 GiB/),
};

// WAVE_FORMAT_EXTENSIBLE 16-bit mono with the given sub-format (1 = PCM, 3 = IEEE float)
export function extensible(m, sub) {
  const base = m.wav.writeWav({ sampleRate: 8000, bits: 16, channels: [Int32Array.of(1, -2, 3, -4)] });
  const w = new Uint8Array(base.length + 24), dv = new DataView(w.buffer);
  w.set(base.subarray(0, 36)); w.set(base.subarray(36), 60);
  dv.setUint32(4, w.length - 8, true); dv.setUint32(16, 40, true); dv.setUint16(20, 0xFFFE, true);
  dv.setUint16(36, 22, true); dv.setUint16(38, 16, true); dv.setUint32(40, 4, true);
  w.set([sub, 0, 0, 0, 0, 0, 0x10, 0, 0x80, 0, 0, 0xAA, 0, 0x38, 0x9B, 0x71], 44);
  return w;
}
