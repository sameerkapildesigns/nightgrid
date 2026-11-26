// R6 TEST: Kage (technical) and Legacy must stay byte-identical. r5-preserved-geometry.test.mjs pins the raw builders
// to deployed R4; this pins everything the sim derives from them (all variants, walls, curvature, tags, sectors,
// ramps/zones, fork, laps and the hazard layout) to the R5 base commit, so no R6 change can leak into those maps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { buildTrackData } from '../../src/core/maps.js';
import { validVariant } from '../../src/core/variants.js';
import { buildHazards } from '../../src/core/hazards.js';
import { dressingPlan } from '../../src/client/env/speed-dressing.js';
const fx = JSON.parse(readFileSync(new URL('./r6t-preserved-fixtures.json', import.meta.url), 'utf8'));
const q = (_, v) => typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : ArrayBuffer.isView(v) ? Array.from(v) : v;
const pick = p => p && ({ N: p.N, L: p.L, P: p.P.map(v => [v.x, v.y, v.z]), U: p.U.map(v => [v.x, v.y, v.z]), W: Array.from(p.W), WL: Array.from(p.WL), WR: Array.from(p.WR), KG: Array.from(p.KG), KN: Array.from(p.KN), tag: Array.from(p.tag), sec: Array.from(p.sec) });
for (const k of ['technical', 'legacy']) test(`${k}: derived track data + hazard layout identical to the R5 base on every variant; no R6 dressing`, () => {
  let n = 0;
  for (let vr = 0; vr < 8; vr++) {
    if (!validVariant(k, vr)) continue;
    const td = buildTrackData(k, vr), h = buildHazards(td);
    const obj = { main: pick(td.MAIN), br: pick(td.BR), ramps: td.ramps, zones: td.rampZones, SA: td.SA, SB: td.SB, OFF: td.OFF, laps: td.LAPS, obstacles: h.obstacles, pads: h.pads.map(p => [p.kind, p.s, p.d, !!p.br]) };
    assert.equal(createHash('sha256').update(JSON.stringify(obj, q)).digest('hex'), fx.hashes[k + '~' + vr], `${k} variant ${vr}`); n++;
    assert.deepEqual(td.ramps, []); const d = dressingPlan(td); assert.equal(d.arches.length + d.teleIn.length + d.chevrons.length, 0);
  }
  assert.ok(n >= 2);
});
