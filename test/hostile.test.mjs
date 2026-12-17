// SPDX-License-Identifier: LGPL-3.0-or-later
// Every hostile input ends in a clean error within 1 s and under 200 MB peak RSS (one process per case).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CASES, OK } from './cases.mjs';
import { isolated } from './helpers.mjs';

for (const name of Object.keys(OK)) {
  test(`valid crafted stream decodes: ${name}`, () => {
    const r = isolated(name);
    assert.equal(r.st, 'ok', JSON.stringify(r));
  });
}

for (const [name, c] of Object.entries(CASES)) {
  test(`clean error: ${name}`, () => {
    const r = isolated(name);
    assert.equal(r.st, 'throw', JSON.stringify(r));
    assert.match(r.msg, c.expect, JSON.stringify(r));
    assert.ok(['Error', 'RangeError'].includes(r.name), JSON.stringify(r));
    assert.ok(r.ms < 1000, `took ${r.ms} ms`);
    assert.ok(r.rssMB < 200, `peak RSS ${r.rssMB} MB`);
  });
}
