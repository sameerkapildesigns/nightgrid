// R6 TEST candidate: short six-map soak (the long one is scripts/soak-r6t.mjs). Hazards, weapons and traffic on,
// scripted humans using tier re-fires / drift / tricks, bots on the new pacing. No NaN, no DNF from the track or
// rule changes, and JSON snapshots taken mid-air and mid-inversion continue bit-identically.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAP_KEYS } from '../../src/core/maps.js';
import { BOTPACE } from '../../src/core/botpace.js';
import { soakMap } from '../helpers/soak-r6t.mjs';

const EXPECT = { velocity: { air: true, inv: true }, technical: {}, casino: { air: true }, summit: { air: true }, drift: { air: true }, legacy: { inv: true } };
for (const map of MAP_KEYS) test(`${map}: 8 racers, 2 laps, hazards + weapons + traffic: finite, everyone finishes, snapshots continue identically`, () => {
  const r = soakMap(map, { secs: 260, racers: 8, humans: 2, laps: 2, seed: 4242 });
  assert.equal(r.nonFinite, null, JSON.stringify(r.nonFinite));
  assert.deepEqual(r.dnf, [], `${map} DNF`); assert.equal(r.finished, 8);
  assert.ok(r.maxSpeed <= 140 + 1e-9);
  assert.ok(r.minPace >= BOTPACE.MIN && r.maxPace <= BOTPACE.MAX);
  assert.ok(r.tier3 > 0, 'tier re-fires reached Tier 3');
  if (EXPECT[map].air) { assert.ok(r.jumps > 0, 'jumped'); assert.ok(r.snapAir && r.snapAir.same, 'mid-air snapshot ' + JSON.stringify(r.snapAir)); }
  else assert.equal(r.jumps, 0, 'no authored jumps on Kage/Legacy');
  if (EXPECT[map].inv) assert.ok(r.snapInv && r.snapInv.same, 'mid-inversion snapshot ' + JSON.stringify(r.snapInv));
});
