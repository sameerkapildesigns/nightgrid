// R6 TEST candidate: presentation-only speed feel (FOV curve, chase rig, edge lines, shake) and the speed dressing plan.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SPEEDFX, speedFov, speedLines, speedShake, chaseRig, cameraShake, nitroLevel } from '../../src/client/comfort.js';
import { flameScale } from '../../src/client/boost-flames.js';
import { dressingPlan, buildSpeedDressing, DRESS } from '../../src/client/env/speed-dressing.js';
import { buildTrackData, MAP_KEYS } from '../../src/core/maps.js';

test('FOV: ~70 at cruise, monotone in speed and nitro, top of the range only at full speed + max nitro', () => {
  for (const comfort of [true, false]) {
    const max = comfort ? SPEEDFX.COMFORT_MAX : SPEEDFX.DYNAMIC_MAX;
    assert.equal(speedFov(0.7, 0, { comfort }), SPEEDFX.CRUISE);
    let prev = 0; for (let s = 0; s <= 1.4; s += 0.05) { const f = speedFov(s, 0.5, { comfort }); assert.ok(f >= prev - 1e-9); prev = f; }
    prev = 0; for (let n = 0; n <= 1; n += 0.1) { const f = speedFov(1.1, n, { comfort }); assert.ok(f >= prev - 1e-9); prev = f; }
    assert.ok(Math.abs(speedFov(1.25, 1, { comfort }) - max) < 1e-9, 'max at full speed + Tier 3/Perfect');
    assert.ok(speedFov(1.25, 0, { comfort }) < max - 3, 'speed alone does not reach the max');
    assert.ok(speedFov(0.8, 1, { comfort }) < max - 3, 'nitro at low speed does not reach the max');
  }
  assert.ok(SPEEDFX.COMFORT_MAX < SPEEDFX.DYNAMIC_MAX);
  assert.equal(speedFov(1, 0.5, { comfort: true, kick: 50 }), speedFov(1, 0.5, { comfort: true }), 'Comfort ignores kick');
  assert.equal(nitroLevel(3, false), 1); assert.equal(nitroLevel(0, true), 1); assert.ok(nitroLevel(1) < nitroLevel(2));
});

test('shake: none below ~75 % of top speed, tiny above, smaller under Comfort; Shake off stays exactly zero', () => {
  assert.equal(speedShake(0.85, false), 0); assert.equal(speedShake(0.85, true), 0);
  assert.ok(speedShake(1.2, true) > 0 && speedShake(1.2, true) < speedShake(1.2, false));
  assert.ok(speedShake(1.2, false) <= 0.1);
  assert.equal(cameraShake(0, false, true, 1, 1.3), 0); assert.equal(cameraShake(0, false, false, 1, 1.3), 0);
});

test('edge speed lines scale with speed, keep the centre clear, are on under Comfort and off under reduced motion', () => {
  assert.equal(speedLines(0.7, 0).amt, 0);
  assert.ok(speedLines(1.2, 1, { comfort: true }).amt > 0.3); assert.ok(speedLines(1.2, 1, { comfort: false }).amt > speedLines(1.2, 1, { comfort: true }).amt);
  assert.ok(speedLines(1.2, 1).clear >= 0.45, 'clear centre');
  assert.deepEqual(speedLines(1.3, 1, { reduced: true }), { amt: 0, clear: 1 });
});

test('chase rig is lower and closer than R5 at the same speed, pulled back a little by nitro (less under Comfort)', () => {
  for (const s of [0, 0.5, 1, 1.2]) { const r = chaseRig(s, 0, true); assert.ok(r.dist < 7.2 + s * 1.4); assert.ok(r.height < 2.15 + s * 0.3); }
  assert.ok(chaseRig(1, 1, false).dist > chaseRig(1, 1, true).dist && chaseRig(1, 1, true).dist > chaseRig(1, 0, true).dist);
  assert.ok(chaseRig(1, 0).lag > 0 && chaseRig(1, 0).lag < 10);
  assert.ok(flameScale({ tier: 3 }).len > flameScale({ tier: 1 }).len); assert.ok(flameScale({ tier: 3, perfect: true }).len > flameScale({ tier: 3 }).len);
});

test('speed dressing: only the four R5-redesigned circuits; Velocity telegraphs both inversions; every ramp gets chevrons; arches stay clear of other roads and ramps', () => {
  for (const key of MAP_KEYS) {
    const td = buildTrackData(key), p = dressingPlan(td), M = td.MAIN;
    if (!DRESS.MAPS.includes(key)) { assert.deepEqual(p, { arches: [], teleIn: [], teleOut: [], gatesIn: [], gatesOut: [], chevrons: [], lips: [] }, key); continue; }
    assert.equal(p.lips.length, td.ramps.length, key + ' lips');
    for (const s of p.arches) {
      for (const [a, b] of td.rampZones) assert.ok(s < a - DRESS.RAMP_CLEAR || s > b + DRESS.RAMP_CLEAR, `${key} arch ${s} in ramp zone`);
      const i = Math.round(s / M.ds) % M.N; assert.ok(M.U[i].y > DRESS.ARCH_UPY && Math.abs(M.KG[i]) < DRESS.ARCH_K);
    }
    assert.ok(p.arches.length <= DRESS.ARCH_MAX);
    if (key === 'velocity') { assert.ok(p.teleIn.length >= 40 && p.teleOut.length >= 40, 'two inversions telegraphed'); assert.equal(p.gatesIn.length, 4); assert.equal(p.gatesOut.length, 4); for (const s of p.teleIn) assert.ok(M.U[Math.round(s / M.ds) % M.N].y > -0.2, 'telegraph sits before the inverted deck'); }
    else { assert.equal(p.teleIn.length, 0); }
    const g = buildSpeedDressing({ THEME: { key }, MAIN: M, TD: td }, new THREE.Group()), u = g.userData.speedDressing;
    assert.ok(u.meshes <= 5 && u.tris < 12000, JSON.stringify(u));
  }
});
