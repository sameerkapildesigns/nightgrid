// R7 TEST jump feel + trick discoverability + ramp readability. Presentation modules only (src/client/airfeel.js,
// src/client/env/ramp-markers.js); the shared core is untouched, so these pin the client logic and the facts it relies on.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildTrackData, MAP_KEYS, H0 } from '../../src/core/maps.js';
import { AIR, buildRamps, tryLaunch, airStep, remainingAir } from '../../src/core/airjump.js';
import { NITRO } from '../../src/core/nitro.js';
import { paceFor } from '../../src/core/pace.js';
import { FEEL, airCamera, springStep, landStrength, shadowLook, glowFade, newCarFeel, stepCarFeel, airPitch, airLeft, trickPrompt, landCopy, earnCopy, takeSessionHint, nextLipAhead } from '../../src/client/airfeel.js';
import { rampMarkerPlan, buildRampMarkers, RAMPMK } from '../../src/client/env/ramp-markers.js';

const DT = 1 / 120, NEED = AIR.TRICK_T + AIR.TRICK_MARGIN;
function launchAt(td, rp, v) {
  const r = { path: td.MAIN, prevS: rp.lip - v * DT * 0.5, s: rp.lip + v * DT * 0.5, d: 0, h: H0, vh: 0, jump: 0, tk: 0, tkDir: 0, tkN: 0, jT: 0, jY: 0, jVy: 0, va: v, speed: v, meter: 0.6 };
  assert.ok(tryLaunch(r, td, [rp], v, H0)); return r;
}
const air = (over = {}) => ({ jump: 1, tkDir: 0, tkN: 0, tkS: 0, meter: 0.5, crashed: 0, autopilot: false, ...over });

test('every redesigned circuit keeps at least one main-route jump with room for a trick at boost pace; Kage / Legacy have none', () => {
  for (const key of MAP_KEYS) {
    const td = buildTrackData(key, 0), ramps = buildRamps(td);
    if (key === 'technical' || key === 'legacy') { assert.equal(ramps.length, 0, key); continue; }
    const v = paceFor(key, 'expert').boost;
    const ok = ramps.filter(rp => remainingAir(launchAt(td, rp, v), td, v, H0) >= NEED);
    assert.ok(ok.length >= 1, `${key}: a trickable jump at ${v} m/s`);
  }
});

test('trick prompt: names the real key, the side the steer picks, the flat spin, the bar cost, a second roll, and goes away when nothing can start', () => {
  const p = trickPrompt(air(), 1.5);
  assert.deepEqual([p.state, p.key, p.title], ['ready', 'X', 'BARREL ROLL']); assert.match(p.sub, /← or → as you tap = barrel roll · no steer = flat spin/);
  assert.equal(trickPrompt(air(), 1.5, { steer: 1 }).title, 'BARREL ROLL ▶');
  assert.equal(trickPrompt(air(), 1.5, { steer: -1 }).title, 'BARREL ROLL ◀');
  assert.equal(trickPrompt(air(), 1.5, { steer: 0.2 }).side, 0, 'below TRICK_STEER = flat spin');
  assert.equal(trickPrompt(air(), 1.5, { touch: true }).key, 'BRAKE'); assert.match(trickPrompt(air(), 1.5, { touch: true }).sub, /‹ or ›/);
  const bar = trickPrompt(air({ meter: NITRO.TRICK_COST - 0.001 }), 1.5); assert.equal(bar.state, 'bar'); assert.equal(bar.title, 'NEED ' + Math.round(NITRO.TRICK_COST * 100) + '% BOOST');
  assert.equal(trickPrompt(air({ meter: NITRO.TRICK_COST }), 1.5).state, 'ready', 'exactly the cost is enough (sim: meter >= cost)');
  assert.equal(trickPrompt(air({ tkN: 1 }), 1.5).state, 'again'); assert.equal(trickPrompt(air({ tkN: AIR.TRICK_MAX }), 1.5), null);
  const rolling = trickPrompt(air({ tkDir: 1 }), 1.5); assert.equal(rolling.state, 'rolling'); assert.match(rolling.sub, /let go of steer/);
  assert.equal(trickPrompt(air(), NEED - 0.01).state, 'late'); assert.equal(trickPrompt(air({ tkN: 1 }), NEED - 0.01), null, 'after a roll: no nagging');
  assert.equal(trickPrompt(air(), NEED + 0.001).state, 'ready', 'same gate as airjump.startTrick');
  for (const r of [air({ jump: 0 }), air({ crashed: 1 }), air({ autopilot: true }), null]) assert.equal(trickPrompt(r, 2), null);
});

test('air left: exact path is the sim; the room path rebuilds the flight from h / vh and matches it', () => {
  let n = 0;
  for (const key of ['velocity', 'casino', 'summit', 'drift']) {
    const td = buildTrackData(key, 0);
    for (const rp of buildRamps(td)) for (const v of [60, 80, 100]) {
      const r = launchAt(td, rp, v);
      for (let k = 0; k < 24; k++) { r.prevS = r.s; r.s += v * DT; if (airStep(r, td, v, DT, {}, H0, false)) break; }
      if (!r.jump) continue;
      const exact = remainingAir(r, td, v, H0); assert.equal(airLeft(r, td, H0, true), exact);
      const view = { jump: 1, s: r.s, d: r.d, h: r.h, vh: r.vh, va: v };   // what a room view carries (no jY / jVy / jT)
      const est = airLeft(view, td, H0, false, r.jT); assert.ok(Math.abs(est - exact) < 0.03, `${key}@${Math.round(rp.lip)} v${v}: rebuilt ${est.toFixed(3)} exact ${exact.toFixed(3)}`); n++;
    }
  }
  assert.ok(n >= 10, 'enough cases compared: ' + n);
  assert.equal(airLeft({ jump: 0 }, null, H0, false), 0);
});

test('landing copy: names the trick and the exact bar paid, or says why nothing was paid; room text maps to the same copy', () => {
  const one = AIR.REWARD_LAND + AIR.REWARD_ROLL, two = AIR.REWARD_LAND + 2 * AIR.REWARD_ROLL;
  assert.deepEqual(landCopy({ rolls: 1, clean: true, amt: one }), { tone: 'great', title: 'BARREL ROLL!', sub: `+${Math.round(one * 100)}% BOOST · LANDING BURST` });
  assert.equal(landCopy({ rolls: 1, clean: true, amt: one }, true).title, 'FLAT SPIN!');
  assert.equal(landCopy({ rolls: 2, clean: true, amt: two }).sub, `+${Math.round(two * 100)}% BOOST · LANDING BURST`);
  assert.equal(landCopy({ rolls: 1, open: true }).title, 'MESSY LANDING');
  assert.match(landCopy({ rolls: 1, clean: false, amt: 0 }).sub, /crooked/);
  assert.match(landCopy({ rolls: 1, clean: true, amt: 0 }).sub, /once per ramp per lap/);
  assert.equal(landCopy({ rolls: 0, clean: true, amt: 0 }), null, 'plain hop: the sim\'s AIR copy stays');
  assert.match(landCopy({ rolls: 0, clean: true, amt: AIR.REWARD_LAND }).sub, /CLEAN LANDING · \+6% BOOST/);
  assert.deepEqual(earnCopy('BARREL ROLL'), landCopy({ rolls: 1, clean: true, amt: one }));
  assert.equal(earnCopy('DOUBLE TRICK').title, 'DOUBLE TRICK!'); assert.match(earnCopy('DOUBLE TRICK').sub, /\+30%/);
  assert.equal(earnCopy('FLAT SPIN').title, 'FLAT SPIN!');
  for (const t of ['AIR', 'NEAR MISS · RAIL', 'DRIFT', '']) assert.equal(earnCopy(t), null, t);
});

test('car feel: hover bobs never land; a real flight lands once with strength from the closing speed; squash settles; a crash resets', () => {
  const cf = newCarFeel(); let evs = 0;
  for (let t = 0; t < 3; t += 1 / 60) if (stepCarFeel(cf, H0 + 0.3 * Math.sin(t * 9), H0, 1 / 60)) evs++;
  assert.equal(evs, 0, 'bobs');
  const td = buildTrackData('velocity', 0), rp = buildRamps(td)[0], v = 100, r = launchAt(td, rp, v), c2 = newCarFeel();
  const out = []; let info = null, t = 0;
  while (!info && t < 5) { for (let k = 0; k < 2; k++) { r.prevS = r.s; r.s += v * DT; info = info || airStep(r, td, v, DT, {}, H0, false); } t += 1 / 60; const e = stepCarFeel(c2, r.h, H0, 1 / 60); if (e) out.push(e); }
  for (let k = 0; k < 6; k++) { const e = stepCarFeel(c2, H0, H0, 1 / 60); if (e) out.push(e); }
  const lands = out.filter(e => e.kind === 'land'); assert.equal(lands.length, 1, JSON.stringify(out));
  assert.ok(Math.abs(lands[0].k - landStrength(info.rel)) < 0.25, `strength ${lands[0].k} vs sim ${landStrength(info.rel)}`);
  let peak = 0; for (let k = 0; k < 60; k++) { stepCarFeel(c2, H0, H0, 1 / 60); peak = Math.max(peak, c2.sq.x); }
  assert.ok(c2.sq.x < 0.01 && peak <= FEEL.SQ_MAX, 'squash settles within 1 s and stays bounded');
  const c3 = newCarFeel(); stepCarFeel(c3, H0, H0, 1 / 60); stepCarFeel(c3, H0 + 3, H0, 1 / 60); c3.sq.x = 0.1;
  assert.equal(stepCarFeel(c3, H0 + 3, H0, 1 / 60, true), null); assert.equal(c3.air, 0); assert.equal(c3.sq.x, 0);
  assert.ok(airPitch(10, 80) < 0 && airPitch(-10, 80) > 0 && Math.abs(airPitch(1e3, 1)) <= 0.3, 'nose follows the arc, bounded');
});

test('camera: Comfort settles without a dip or kick (critically damped); Dynamic dips a little and recovers; reduced motion is stiffest', () => {
  const C = airCamera(true), D = airCamera(false), Rd = airCamera(true, true);
  assert.equal(C.zeta, 1); assert.equal(C.landKick, 0); assert.equal(C.maxBelow, 0); assert.equal(Rd.landKick, 0);
  assert.ok(D.landKick > 0 && D.maxBelow <= 0.45 && D.zeta < 1); assert.ok(Rd.wAir > C.wAir && Rd.lagBelow < C.lagBelow);
  for (const P of [C, D]) {   // camera 1 m above the car at touchdown, car stays on the road
    const st = { x: H0 + 1, v: -3 - P.landKick }; let minX = Infinity;
    for (let k = 0; k < 120; k++) { springStep(st, H0, P.wGround, P.zeta, 1 / 60); minX = Math.min(minX, st.x); }
    if (P === C) assert.ok(minX >= H0 - 0.05, 'Comfort: no visible dip below the car: ' + (H0 - minX)); else assert.ok(H0 - minX > 0.02, 'Dynamic: small dip');
    assert.ok(Math.abs(st.x - H0) < 0.01, 'settled within 2 s');
  }
  const big = { x: 0, v: 0 }; springStep(big, 1, 20, 0.5, 0.25); assert.ok(Number.isFinite(big.x) && Math.abs(big.x) < 2, 'large frame gaps stay stable');
});

test('ground shadow and glow: soften with height, bounded growth, narrow on a barrel roll (not on a flat spin); glow fades faster', () => {
  let prev = 2;
  for (const h of [0, 1, 3, 6, 12, 40]) { const s = shadowLook(h); assert.ok(s.opacity <= prev && s.opacity >= FEEL.SHADOW_MIN && s.sz <= FEEL.SHADOW_GROW_MAX); prev = s.opacity; assert.ok(glowFade(h).opacity <= s.opacity + 1e-9); }
  assert.equal(shadowLook(0).opacity, 1); assert.equal(glowFade(0).opacity, 1);
  assert.ok(shadowLook(2, Math.PI / 2).sx < shadowLook(2, 0).sx * 0.5, 'side-on roll: narrow');
  assert.equal(shadowLook(2, Math.PI / 2, true).sx, shadowLook(2, 0, true).sx, 'flat spin keeps the footprint'); assert.ok(shadowLook(2, 1, true).yaw !== 0);
});

test('one-time hint per session; storage failures fall back to once per page; lip distance wraps the lap', () => {
  const m = new Map(), st = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  assert.equal(takeSessionHint(st), true); assert.equal(takeSessionHint(st), false); assert.equal(m.get(FEEL.HINT_KEY), '1');
  const bad = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  assert.equal(takeSessionHint(bad), true); assert.equal(takeSessionHint(bad), false); assert.equal(takeSessionHint(null), false);
  assert.equal(nextLipAhead([{ lip: 100 }, { lip: 900 }], 950, 1000), 150); assert.equal(nextLipAhead([], 0, 1000), Infinity);
});

test('ramp markers: the four redesigned circuits only (Kage / Legacy untouched); every validated ramp marked before its lip; cheap', () => {
  for (const key of MAP_KEYS) {
    const td = buildTrackData(key, 0), p = rampMarkerPlan(td), ramps = buildRamps(td), g = buildRampMarkers({ TD: td }, new THREE.Group()), u = g.userData.rampMarkers;
    if (key === 'technical' || key === 'legacy') { assert.deepEqual(p, { ramps: [], lights: [], bigChevrons: [], lips: [], gates: [] }, key); assert.equal(u.meshes, 0); continue; }
    assert.equal(p.lips.length, ramps.length, key); assert.ok(ramps.length >= 1);
    assert.equal(p.lights.length, ramps.length * (Math.floor((RAMPMK.RUN - 4) / RAMPMK.LIGHT_STEP) + 1), key + ' runway lights');
    for (const L of p.lights) assert.ok(L.dist >= 4 && L.dist <= RAMPMK.RUN && L.s >= 0 && L.s < td.MAIN.L);
    assert.equal(p.bigChevrons.length, ramps.length * RAMPMK.BIG_CHEV.length);
    assert.ok(p.gates.length >= 1, key + ' has at least one JUMP gate');
    assert.ok(u.meshes <= 2 && u.tris < 5000, key + ' ' + JSON.stringify(u));
  }
  for (const vr of [2]) assert.equal(rampMarkerPlan(buildTrackData('velocity', vr)).ramps.length, 0, 'reversed variants have no ramps, no markers');
});
