// SPDX-License-Identifier: LGPL-3.0-or-later
// Runs one case from cases.mjs against the library in argv[2] and prints one JSON line:
// { st: 'ok' | 'throw', name, msg, ms, rssMB } (rssMB = peak resident set size of this process).
import { pathToFileURL } from 'node:url';
import { CASES, OK } from './cases.mjs';

const [lib, name] = process.argv.slice(2);
const base = pathToFileURL(lib.endsWith('/') ? lib : lib + '/');
const m = { lof: await import(new URL('lof.js', base)), wav: await import(new URL('wav.js', base)) };
const c = CASES[name] || (OK[name] && { kind: 'decode', bytes: OK[name] });
if (!c) { console.log(JSON.stringify({ st: 'unknown' })); process.exit(2); }
const input = c.kind === 'decode' ? c.bytes() : null;
const t = performance.now();
let out;
try {
  if (c.kind === 'decode') { const r = m.lof.decode(input, c.opts); out = { st: 'ok', info: `C=${r.channels.length} n=${r.channels[0].length}` }; }
  else { c.run(m); out = { st: 'ok' }; }
} catch (e) { out = { st: 'throw', name: e.name, msg: String(e.message) }; }
out.ms = Math.round(performance.now() - t);
out.rssMB = Math.round(process.resourceUsage().maxRSS / 1024);
console.log(JSON.stringify(out));
