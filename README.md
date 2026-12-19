# Lossless Flow (LoF)

**Lossless Flow** is a lossless audio codec written in plain JavaScript, with no WebAssembly and no dependencies. It runs unchanged in browsers and in Node.js, and every file decodes back to the exact original samples. Files use the `.lof` extension.

It has **11 grades**: 0 (fastest), 5 (balance, the default) and 10 (smallest). On audio decoded from lossy formats (MP3, AAC, Vorbis…), grade 5 files are **8.2% smaller than FLAC at its highest level (8)** and grade 10 files are **10.9% smaller**. A grade only changes the encoder's settings, which are stored in each file's header, so one decoder plays every grade.

## Grades

Measured on full-length tracks decoded from lossy files (9 tracks, 11.5 min). Speeds are relative to the audio's playing time: 105× faster than playback means one second of audio decodes in about 9.5 ms. They vary by about ±10% between runs on the 2-core test machine.

| Grade | Settings | Size (% of WAV) | Decode (× faster than playback) |
|---|---|---|---|
| **0** fastest | no LPC; adaptive 4+4 cross-channel, then 4 taps | 48.76% | ~150× |
| 1 | no LPC; …then 8 taps | 47.12% | ~130× |
| 2 | no LPC; …then 12 taps | 46.70% | ~120× |
| 3 | LPC ≤ 8; …then 8 taps | 45.87% | ~115× |
| 4 | LPC ≤ 8; …then 12 taps | 45.58% | ~115× |
| **5** balance (default) | LPC ≤ 16; …then 12 taps | 45.40% | ~105× |
| 6 | LPC ≤ 16; …then 16 taps | 45.29% | ~95× |
| 7 | LPC ≤ 16; + 32-tap middle stage; 16 taps | 44.86% | ~65× |
| 8 | …64-tap middle stage | 44.48% | ~55× |
| 9 | …128-tap middle stage | 44.20% | ~38× |
| **10** smallest | …256-tap middle stage | 44.04% | ~24× |

For comparison, FLAC -8 is 49.45% of WAV on the same tracks and decodes about 450× faster than playback. Files get smaller at every grade, on lossy-sourced and genuinely lossless material alike.

## Results: LoF vs FLAC

Node 22 (V8), 2-core cloud VM, full-length tracks. FLAC is libflac.js 5.6.0's pure-JS (wasm2js) build, run in the same process. Decode speed is the best of 3 runs. Every round trip was checked bit-for-bit.

| Source | FLAC -8 | LoF grade 0 | **LoF grade 5** | LoF grade 10 |
|---|---|---|---|---|
| Decoded from lossy files (9 tracks, 11.5 min) | 49.45% | 48.76% (−1.4%) | **45.40% (−8.2%)** | 44.04% (−10.9%) |
| Lossless studio master, 24-bit/48 kHz (1.2 min) | 59.25% | 59.08% (−0.3%) | **58.12% (−1.9%)** | 57.26% (−3.4%) |
| Synthetic test signal (1 min) | 56.52% | 54.21% (−4.1%) | **53.70% (−5.0%)** | 50.87% (−10.0%) |

| Speed (× faster than playback), lossy set | FLAC -5 | FLAC -8 | LoF g0 | **LoF g5** | LoF g10 |
|---|---|---|---|---|---|
| Encode | 97× | 25× | 87× | **48×** | 19× |
| Decode | 454× | 452× | 141× | **105×** | 24× |

<details><summary>Per track (% of WAV; change vs FLAC -8 in brackets)</summary>

| Track | Source | FLAC -8 | LoF g0 | LoF g5 | LoF g10 |
|---|---|---|---|---|---|
| User track 2 | MP3 256 kbps | 63.2 | 63.1 (−0.1%) | 57.9 (−8.3%) | 56.9 (−10.0%) |
| User track 1 | MP3 256 kbps | 43.7 | 41.7 (−4.7%) | 40.0 (−8.5%) | 39.0 (−10.8%) |
| Ragtime piano | Vorbis | 37.0 | 34.1 (−7.8%) | 32.7 (−11.8%) | 30.8 (−17.0%) |
| Hungarian Dance No. 5 | Vorbis | 44.8 | 44.8 (+0.1%) | 41.7 (−6.8%) | 39.8 (−11.1%) |
| Let's Go Fishin' | Vorbis | 58.0 | 58.8 (+1.4%) | 53.5 (−7.6%) | 52.1 (−10.2%) |
| Sugar Plum Fairy | Vorbis | 40.0 | 38.7 (−3.2%) | 36.5 (−8.7%) | 34.7 (−13.4%) |
| Vibe Ace | Vorbis | 35.4 | 33.6 (−5.2%) | 32.6 (−7.9%) | 31.9 (−10.0%) |
| Drum & bass | Vorbis | 41.7 | 41.0 (−1.7%) | 40.8 (−2.1%) | 40.3 (−3.3%) |
| Solo trumpet | Vorbis | 24.8 | 24.0 (−3.3%) | 23.3 (−6.0%) | 22.2 (−10.8%) |
| Studio master | 24-bit/48 kHz lossless | 59.3 | 59.1 (−0.3%) | 58.1 (−1.9%) | 57.3 (−3.4%) |
| Synthetic | generated | 56.5 | 54.2 (−4.1%) | 53.7 (−5.0%) | 50.9 (−10.0%) |

Grade 0 is smaller than FLAC -8 overall, but not on every track.

</details>

**Trade-off:** LoF decodes slower than FLAC, because its decoder reruns adaptive filters. Even grade 10 decodes 24× faster than playback, more than enough to play files, while grade 0 is for when decode cost matters most. If decode cost matters more than size, for example for bulk transcoding on weak devices, FLAC remains the faster choice.

## Usage

### Command line (Node.js)

```sh
npx lof encode song.wav           # grade 5, writes song.lof
npx lof encode -g 10 song.wav     # smallest (also: --grade 10, -g10)
npx lof encode -g 0 song.wav      # fastest
npx lof decode song.lof           # writes song.wav (any grade)
npx lof decode song.lof out.wav
```

Input is 16- or 24-bit PCM WAV, mono or stereo.

### JavaScript (browser or Node)

```js
import { encode, decode } from './lof.js';
import { readWav, writeWav } from './wav.js';

const pcm = readWav(new Uint8Array(await file.arrayBuffer()));  // { sampleRate, bits, channels: Int32Array[] }
const lofBytes = encode(pcm, { grade: 5 });                     // 0 fastest … 10 smallest; Uint8Array, save as .lof
const restored = decode(lofBytes);                              // identical samples
const wavBytes = writeWav(restored);                            // playable in <audio>
```

For long files, run `encode` and `decode` in a Web Worker, or use the streaming API below.

### Streaming (long files, bounded memory)

`LofEncoder` takes PCM in chunks of any length and hands out each frame as soon as it is full; it holds one frame of input (2^18 samples per channel by default). Because the header carries every frame's size and each frame's CRC is seeded with the header CRC, the header and the 4-byte trailer after each frame come from `finish()`. The file is the header, then each frame followed by its trailer, and it is byte-identical to `encode()` with the same settings.

```js
import { LofEncoder, LofReader, lofHeaderSize, LOF_PREFIX } from './lof.js';

const enc = new LofEncoder({ sampleRate: 44100, bits: 16, channels: 2 }, { grade: 5 });
for (const chunk of chunks) store(enc.push(chunk));      // chunk: [Int32Array, Int32Array]; returns finished frames
const { frames, header, trailers } = enc.finish();       // the last frames, the header, one 4-byte trailer per frame
// file = header, frame 0, trailers[0], frame 1, trailers[1], ...
```

`LofReader` decodes one frame at a time from byte ranges (`File.slice`, HTTP Range, a file handle), with no 10-minute limit:

```js
const head = await bytes(0, LOF_PREFIX);                 // the first 100 bytes give the header size
const r = new LofReader(await bytes(0, lofHeaderSize(head)), { fileSize: file.size });
const i = r.frameOf(sampleIndex);                        // frame i starts at sample i * r.frameLength
const [start, end] = r.frameRange(i);
const channels = r.decodeFrame(i, await bytes(start, end - start));   // Int32Array per channel; CRC checked
```

`r.sampleRate`, `r.bits`, `r.channels`, `r.length` (samples per channel), `r.frameCount` and `r.frameLength` describe the stream. Reads LOF2 and LOF1.

To store a file the browser decodes (MP3, AAC, Ogg…), convert the `AudioBuffer` to integer PCM with your own fixed rounding first. LoF is lossless with respect to the integer PCM it's given; different browsers' decoders may produce slightly different PCM from the same lossy file.

## Limits

`decode(bytes, { maxSamples })` refuses a stream longer than `maxSamples` per channel with a `RangeError`, before it allocates the output. The default is 10 minutes at the stream's sample rate (the rate counts as at most 384 kHz); pass a larger number, or `Infinity`, for longer files. A damaged or invalid stream throws an `Error` whose message starts with `lof:`; the decoder never loops or allocates more than the file's own sizes justify. Header settings must be in range: `frame` and `lpcBlock` 1–2^20, `a` and `ax` 0–64, `b` 0–1024, `c` 0–256, `maxOrder` 0–64 (filter lengths and orders multiples of 4), step sizes 0–2. `encode` checks the same settings, needs `bits` 1–24 and integer samples within that bit depth in channels of equal length, and throws otherwise. `readWav` accepts only RIFF/WAVE integer PCM, mono or stereo; `writeWav` refuses samples outside the bit depth. `lof decode` and `lof encode` print these errors as one line and exit with code 1.

## How it works

Per sample and channel (stereo channels interleaved):

1. **Forward LPC (order 0–16; none at grades 0–2).** For each 4096-sample block, the encoder solves for predictor coefficients by covariance least squares, quantises them to 15 bits and stores them. Because it uses no window, the steep spectral edge of band-limited audio survives, which is where lossy-sourced material gains. The encoder ranks the allowed orders by estimated cost and trial-encodes the best two. Order 0 means "previous sample". The decoder's sum is exact integer arithmetic carried in doubles. (Higher orders, up to 64, helped genuinely lossless material slightly but not lossy-sourced audio once a middle stage was added, so the grades stop at 16.)
2. **Backward-adaptive NLMS stages** on the LPC residual: 4 own + 4 cross-channel taps (the second channel also sees the first channel's current sample), then an optional middle stage (32–256 taps, grades 7–10), then a final stage of 4–16 taps. Each stage's weight update and next prediction run in one fused, 4× unrolled loop.
3. **Entropy coding.** The residual's bit length with its next bit folded in is coded with static per-frame frequency tables (one per running-mean context) through a **range coder**. The remaining low bits and the sign go to a raw bit stream. Decoding runs in two passes per frame: residuals first, then prediction.

**Determinism.** LoF uses only `+ − × ÷`, `Math.round` and `Math.floor` on IEEE-754 doubles, which ECMAScript defines exactly (no fused multiply-add). The encoder and decoder call the same prediction function, so a `.lof` file decodes identically on every conforming engine. Bit-exactness was verified in V8; other engines haven't been tested yet.

**Limits:** 1 or 2 channels; 16- or 24-bit integer PCM. Custom settings: filter lengths and LPC orders must be multiples of 4.

## File format (`.lof`)

All integers are big-endian. The encoder writes LOF2. The decoder also reads LOF1 (lof.js 1.x), which has the same layout without the two kinds of CRC.

| Field | Size | Content |
|---|---|---|
| Magic | 4 bytes | `LOF2` |
| Sample rate | u32 | Hz |
| Channels / bits | u32 | `channels \| (bits << 8)` |
| Length | u32 | samples per channel |
| Parameters | 8 × f64 | frame, a, ax, muA, b, muB, c, muC (`b`, `muB`: middle stage, `b` = 0 below grade 7) |
| *(continued)* | 2 × f64 | lpcBlock, maxOrder |
| Frame count | u32 | |
| Seek table | u32 per frame | byte size of each frame, its CRC included |
| Header CRC | u32 | CRC-32 of every byte from the magic to the end of the seek table |
| Frames | | independent; 2^18 samples each (5.9 s at 44.1 kHz) |

Each frame holds: three u32 lengths (LPC section, tables, range-coded bytes), then the LPC coefficients per block and channel, the frequency tables, the range-coded symbols and the raw bits, and last a u32 CRC-32 over the header CRC (u32), the frame's index from 0 (u32) and the frame's other bytes. This binds each frame to its file and position: a frame swapped, moved or copied in from another file fails its check.

CRC-32 is the IEEE 802.3 one used by zlib and PNG (reflected, polynomial `0xEDB88320`). The decoder checks each CRC before it uses the bytes it covers, and a damaged file ends in `lof: header checksum mismatch` or `lof: frame N checksum mismatch` (N counts from 0) instead of wrong audio. A LOF2 stream with bytes after its last frame ends in `lof: trailing bytes after last frame` (LOF1 streams still accept them). The CRCs add 4 bytes per frame plus 4: 128 bytes for a 3-minute track at 44.1 kHz (31 frames).

## Patents

This is a summary of public records checked on 2026-12-15. **It isn't legal advice.** Have a patent attorney review it before relying on it.

| Technique | Finding |
|---|---|
| Linear prediction with quantised coefficients, residual coding | Same family as Shorten and FLAC; the FLAC specification describes FLAC as not encumbered by any known patent. |
| Cascaded LMS/NLMS adaptive predictors | Published prior art: Monkey's Audio (2000), Schuller et al. (2001/2002), Yu & Ko (2003), MPEG-4 ALS RLS-LMS (Huang et al., 2008). Lucent's US 6,356,213 (cascaded LMS predictors for lossless coding, filed 2000) should have expired around 2020. |
| Cross-channel adaptive prediction | Microsoft US 7,328,150 covers multi-channel adaptive filters, but every independent claim also requires detecting transients and varying the adaptation rate, which LoF doesn't do. Google Patents lists it as expired (2026-04-04). |
| Entropy coding | LoF uses a **range coder** (Martin 1979), regarded as patent-free since the original arithmetic coding patents expired. It deliberately **doesn't use rANS**, because Microsoft US 11,234,023 on rANS decoding is active until about 2039 (European counterpart EP3991303 granted in 2025, under opposition). |

## Files

| File | Purpose |
|---|---|
| `lof.js` | The codec (ES module, browser or Node) |
| `wav.js` | 16/24-bit PCM WAV reader and writer |
| `cli.js` | Command-line `lof encode` / `lof decode` |
| `bench.js` | `node bench.js <folder of .wav> [grades, e.g. 0,5,10]`: LoF vs FLAC sizes and speeds, grouped by file name (`lossless` / `synth` / everything else counts as lossy-sourced); checks every round trip; writes `results.json`. Needs `npm i` (libflac.js) |
| `flacjs.js` | FLAC baseline using libflac.js's pure-JS build (benchmark only) |
| `results.json` | The measurements above |
| `test/` | `node --test 'test/*.test.mjs'`: round trips, files written by 1.0.0 (LOF1), LOF2 checksums, damaged or hostile input, and the streaming API (byte-identical to `encode`/`decode`; a 10.5-minute stream frame by frame) |

## Authors

djTratoh and Claude Opus.

## Licence

LoF is free software: you can redistribute it and/or modify it under the terms of the GNU Lesser General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version (SPDX: `LGPL-3.0-or-later`). See `COPYING.LESSER` and `COPYING`.

libflac.js, used only by the benchmark, is MIT-licensed.
