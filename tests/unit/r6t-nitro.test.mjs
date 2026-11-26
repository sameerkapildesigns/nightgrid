// R6 TEST candidate: tiered nitro, Perfect Nitro, re-fire grace, risk earns, mini-turbo stages, slipstream hold,
// landing burst, trick gamble, wreck refill, determinism / snapshot / prediction parity.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../../src/core/sim.js';
import { MAP_KEYS } from '../../src/core/maps.js';
import { paceFor } from '../../src/core/pace.js';
import { NITRO, nitroStep, driftStep, tierCap, powerTier, packNitro, unpackNitro } from '../../src/core/nitro.js';
import { HAZ } from '../../src/core/hazards.js';
import { compactRacer, COMPACT_FIELDS, PROTOCOL, encodeFrame, decodeFrame } from '../../src/net/protocol.js';
import { Predictor } from '../../src/net/netcode.js';
import { H0 } from '../../src/core/maps.js';

const DT = 1 / 120, sec = s => Math.round(s / DT);
const R = (o = {}) => ({ meter: 1, nT: 0, nPf: 0, nPrev: 0, nGr: 0, boostLock: false, boostRelT: 0, ...o });
function solo(map = 'velocity', seed = 3) {
  const s = createSim({ seed }); s.setTrack(map); s.addSeats([{ id: 'p', kind: 'human' }], 'p'); s.drones.length = 0; s.hazards = false; s.startRace(); return s;
}
const tap = (r, n, held) => { for (let i = 0; i < n; i++) nitroStep(r, held, DT); };

test('tier caps: normal < T1 < T2 (= R5 boost cap) < T3 <= absolute ceiling on every map and mode', () => {
  for (const map of MAP_KEYS) for (const mode of ['assisted', 'expert']) {
    const p = paceFor(map, mode), c = t => tierCap(p.normal, p.boost, t);
    assert.ok(p.normal < c(1) && c(1) < c(2) && c(2) < c(3), map + mode);
    assert.equal(c(2), p.boost, 'Tier 2 is exactly the R5 boost cap');
    assert.ok(c(3) <= Math.min(140, p.boost * 1.10), `${map}/${mode} T3 ${c(3)} under the absolute ceiling`);
    assert.ok(c(3) / p.normal < 1.16, 'conservative: T3 stays within +16 % of base pace');
  }
});

test('press = Tier 1, re-fire inside the grace = next tier, drains 5/10/15 %/s, never past Tier 3', () => {
  const r = R(); tap(r, 1, true); assert.equal(r.nT, 1);
  const m0 = r.meter; tap(r, 120, true); assert.ok(Math.abs(m0 - r.meter - NITRO.DRAIN[1]) < 1e-9);
  tap(r, 6, false); assert.equal(r.nT, 1, 'short release keeps the burn (grace)'); tap(r, 1, true); assert.equal(r.nT, 2);
  const m1 = r.meter; tap(r, 120, true); assert.ok(Math.abs(m1 - r.meter - NITRO.DRAIN[2]) < 1e-9);
  tap(r, 6, false); tap(r, 1, true); assert.equal(r.nT, 3);
  const m2 = r.meter; tap(r, 120, true); assert.ok(Math.abs(m2 - r.meter - NITRO.DRAIN[3]) < 1e-9);
  tap(r, 6, false); tap(r, 1, true); assert.equal(r.nT, 3, 'no Tier 4');
  tap(r, sec(NITRO.REFIRE_GRACE) + 2, false); assert.equal(r.nT, 0, 'a release longer than the grace ends the burn');
});

test('Perfect Nitro: re-fire in the last 20 % gives Tier-3 power at Tier-2 drain, once per burn', () => {
  const r = R({ meter: 0.3 }); tap(r, 1, true); tap(r, sec(2.1), true); assert.ok(r.meter <= NITRO.PERFECT_ZONE && r.meter > 0.1);
  assert.equal(nitroStep(r, false, DT), null); assert.equal(nitroStep(r, true, DT), 'perfect');
  assert.equal(r.nPf, 1); assert.equal(powerTier(r), 3);
  const m = r.meter; tap(r, 60, true); assert.ok(Math.abs(m - r.meter - NITRO.DRAIN[2] * 0.5) < 1e-9, 'Tier-2 drain');
  tap(r, 3, false); assert.equal(nitroStep(r, true, DT), null, 'no second perfect / tier change in the same burn');
  // a re-fire above the zone is a normal tier-up, not perfect
  const q = R({ meter: 0.9 }); tap(q, 1, true); tap(q, 3, false); assert.equal(nitroStep(q, true, DT), 'tier'); assert.equal(q.nPf, 0);
});

test('empty while held locks until release; EMP locks; passive regen only after the delay and only when not burning', () => {
  const r = R({ meter: 0.02 }); tap(r, sec(1), true); assert.equal(r.nT, 0); assert.equal(r.boostLock, true);
  tap(r, 1, true); assert.equal(r.nT, 0, 'still locked'); tap(r, 1, false); assert.equal(r.boostLock, false);
  const e = R(); nitroStep(e, true, DT, { locked: true }); assert.equal(e.nT, 0);
  const g = R({ meter: 0.5 }); tap(g, sec(NITRO.REGEN_DELAY) - 1, false); assert.equal(g.meter, 0.5); tap(g, sec(1), false);
  assert.ok(Math.abs(g.meter - 0.5 - NITRO.PASSIVE * (1 + DT)) < 0.002, String(g.meter)); assert.equal(NITRO.PASSIVE, 0.04);
  const f = R({ meter: 0.5 }); tap(f, sec(3), false); assert.ok(f.meter > 0.5); const ff = R({ meter: 0.5 }); for (let i = 0; i < sec(3); i++) nitroStep(ff, false, DT, { finished: true }); assert.equal(ff.meter, 0.5);
});

test('sim: Tier 3 reaches a higher steady speed than Tier 1, Tier 1 above no-boost, all under the absolute ceiling', () => {
  const top = tiers => {
    const s = solo('velocity'), p = s.player; s.input.up = 1; p.meter = 1;
    let vmax = 0;
    for (let n = 0; n < sec(14); n++) {
      const t = n * DT, gap = tiers > 1 && ((t > 0.2 && t < 0.25) || (tiers > 2 && t > 0.4 && t < 0.45));
      s.input.boost = tiers && !gap ? 1 : 0; p.meter = 1; Object.assign(p, { s: 200, d: 0, psi: 0, vd: 0, prevS: undefined }); s.step(DT); vmax = Math.max(vmax, p.speed);
    }
    return { vmax, tier: p.nT };
  };
  const t0 = top(0), t1 = top(1), t3 = top(3), pc = paceFor('velocity', 'expert');
  assert.equal(t1.tier, 1); assert.equal(t3.tier, 3);
  assert.ok(t1.vmax > t0.vmax + 2 && t3.vmax > t1.vmax + 3, `${t0.vmax} ${t1.vmax} ${t3.vmax}`);
  assert.ok(t3.vmax <= Math.min(140, pc.boost * 1.1) + 1e-9);
});

test('gold arrow pad surge is free: holding boost through a surge does not drain', () => {
  const s = solo('casino'), p = s.player; s.input.up = 1; s.input.boost = 1; p.surgeT = 1; p.meter = 0.6;
  for (let i = 0; i < 60; i++) s.step(DT); assert.equal(p.meter, 0.6); assert.ok(p.boost);
  assert.equal(HAZ.BOOST_REFILL, 0.25); assert.equal(HAZ.CANISTER_REFILL, 0.5); assert.equal(HAZ.PAD_RESPAWN, 0.5);
});

test('drift mini-turbo: stages at 0.6 / 1.7 / 2.6 s, exit burst by stage, wall contact forfeits, burst never past the Tier-1 cap', () => {
  for (const [held, stage] of [[0.5, 0], [0.7, 1], [1.8, 2], [2.7, 3]]) {
    const r = { dfT: 0, dfOff: 0, mtS: 0, mtT: 0, scrape: false };
    for (let i = 0; i < sec(held); i++) driftStep(r, true, DT);
    assert.equal(r.mtS, stage, 'stage at ' + held);
    let cue = null; for (let i = 0; i < 20 && !cue; i++) cue = driftStep(r, false, DT);
    if (stage) { assert.equal(cue, 'burst'); assert.equal(r.mtT, NITRO.DRIFT_BURST[stage - 1]); } else assert.equal(r.mtT, 0);
  }
  const w = { dfT: 0, dfOff: 0, mtS: 0, mtT: 0, scrape: false }; for (let i = 0; i < sec(2); i++) driftStep(w, true, DT); w.scrape = true;
  for (let i = 0; i < 20; i++) driftStep(w, false, DT); assert.equal(w.mtT, 0, 'scraping exit pays nothing');
  const pc = paceFor('velocity', 'expert'), c1 = tierCap(pc.normal, pc.boost, 1) / 1.035;   // default car vmax mod 1 vs fastest 1.035
  const top = burst => { const s = solo('velocity'), p = s.player; s.input.up = 1; let vmax = 0; for (let i = 0; i < sec(8); i++) { if (burst) { p.mtT = 1; p.mtLast = 3; } Object.assign(p, { s: 200, d: 0, psi: 0, vd: 0, prevS: undefined }); s.step(DT); vmax = Math.max(vmax, p.speed); } return vmax; };
  const base = top(false), b = top(true);
  assert.ok(b <= c1 + 1e-6, `burst top ${b} vs Tier-1 cap ${c1}`); assert.ok(b > base + 1, `${base} -> ${b}`);
});

test('slipstream: 1.5 s = R5 short slingshot, 3 s = charged slingshot with 3 s of full tow; contact cancels it', () => {
  const run = (secs, hitWall) => {
    const s = createSim({ seed: 2 }); s.setTrack('velocity'); s.addSeats([{ id: 'p', kind: 'human' }, { id: 'q', kind: 'human' }], 'p'); s.drones.length = 0; s.startRace();
    const [a, b] = s.racers; for (const r of s.racers) r.input.up = 1;
    for (let i = 0; i < sec(secs); i++) { Object.assign(a, { s: 300, d: 0, h: 1, va: 70, vd: 0, speed: 70, psi: 0 }); Object.assign(b, { s: 325, d: 0, h: 1, va: 70, vd: 0, speed: 70, psi: 0 }); s.step(DT); }
    Object.assign(b, { s: 900, d: 8 }); s.step(DT);
    const out = { towH: a.towH, sling: a.slingT };
    if (hitWall) { Object.assign(a, { d: 13.5, vd: 8 }); s.step(DT); out.after = a.towH; }
    return out;
  };
  const short = run(2, false); assert.ok(short.sling > 0); assert.equal(short.towH, 0);
  const full = run(3.3, false); assert.ok(full.sling > 0); assert.ok(full.towH > NITRO.SLIP_HOLD - 0.05);
  const hit = run(3.3, true); assert.equal(hit.after, 0, 'wall contact breaks the slipstream hold');
});

function jumpWith(map, rpIdx, opts) {
  const s = solo(map, 11), p = s.player, rp = s.ramps[rpIdx], M = s.track.MAIN, ev = []; s.events = { racer: (k, r, x) => ev.push([k, x]), earn: (t, c, a) => ev.push(['earn', t, a]) };
  Object.assign(p, { path: M, s: rp.lip - 0.3, prevS: undefined, d: 0, h: H0, vh: 0, psi: 0, va: 95, vd: 0, meter: opts.meter ?? 0.5, tkP: 0 });
  let landed = null, launched = false;
  for (let k = 0; k < 1200 && !landed; k++) {
    const air = !!p.jump; launched ||= air;
    const press = air && (opts.pressAt == null ? true : p.jT >= opts.pressAt);
    Object.assign(s.input, { up: 1, drift: press ? 1 : 0, right: opts.dir > 0 && air ? 1 : 0, left: opts.dir < 0 && air ? 1 : 0 });
    s.step(DT); const l = ev.find(e => e[0] === 'land'); if (l) landed = l[1];
  }
  return { s, p, ev, landed, launched };
}
test('trick gamble: start costs 10 %, completed trick + clean landing fires a 1 s Tier-2 landing burst; late (open) trick pays nothing', () => {
  const ok = jumpWith('velocity', 0, { dir: 0, meter: 0.5 });
  assert.ok(ok.launched && ok.landed && ok.landed.clean && ok.landed.rolls >= 1, JSON.stringify(ok.landed));
  assert.ok(ok.ev.some(e => e[0] === 'trick'), 'trick paid');
  assert.ok(ok.ev.some(e => e[0] === 'landBurst'), 'landing burst');
  assert.ok(ok.p.lbT > 0 && ok.p.lbT <= NITRO.LAND_BURST_T); assert.ok(powerTier(ok.p) >= 2);
  const broke = jumpWith('velocity', 0, { dir: 1, meter: 0.05 });
  assert.ok(!broke.ev.some(e => e[0] === 'trick'), 'no bar, no trick'); assert.equal(broke.landed.rolls, 0);
  // press as late as possible: the remaining-air gate refuses, so a hopeless trick never even costs the bar
  const late = jumpWith('velocity', 1, { dir: 1, meter: 0.5, pressAt: 1.6 });
  assert.ok(!late.ev.some(e => e[0] === 'landBurst'));
});

test('wreck recovery refills the bar; inverted deck earns a little, upright road does not', () => {
  const s = solo('velocity'), p = s.player; p.meter = 0.1; p.crashed = 0.005; s.step(DT); assert.equal(p.crashed, 0); assert.equal(p.meter, 1);
  const inv = solo('velocity'), q = inv.player, M = inv.track.MAIN; let si = -1; for (let i = 0; i < M.N; i++) if (M.U[i].y < -0.95) { si = i; break; }
  assert.ok(si > 0); const earned = []; inv.events = { earn: (t, c, a) => earned.push(t) }; inv.input.up = 1;
  for (let k = 0; k < 30; k++) { Object.assign(q, { s: si * M.ds, d: 0, psi: 0, va: 80, vd: 0, h: H0, vh: 0, prevS: undefined }); inv.step(DT); }
  assert.ok(earned.includes('INVERTED'));
  const up = solo('velocity'), u = up.player, e2 = []; up.events = { earn: (t) => e2.push(t) }; up.input.up = 1;
  for (let k = 0; k < 30; k++) { Object.assign(u, { s: 150, d: 0, psi: 0, va: 80, vd: 0, h: H0, vh: 0, prevS: undefined }); up.step(DT); }
  assert.ok(!e2.includes('INVERTED'));
});

test('snapshot mid-burn (Perfect), mid-drift-charge and mid-slip-hold continues bit-identically', () => {
  const a = solo('drift', 21), p = a.player; a.input.up = 1; p.meter = 0.25;
  const frames = n => { const t = n * DT; return { up: 1, boost: !(t > 1.0 && t < 1.05), right: Math.sin(t * 1.3) > 0 ? 1 : 0, drift: Math.sin(t * 1.3) > 0.4 ? 1 : 0 }; };
  for (let n = 0; n < sec(1.2); n++) { decodeFrame(encodeFrame(frames(n)), a.input); a.step(DT); }
  p.towH = 1.7; p.dfT = 1.1; p.mtS = 1;
  const b = createSim({ seed: 21 }); b.importSnapshot(JSON.parse(JSON.stringify(a.snapshot())));
  assert.equal(b.player.nPf, p.nPf); assert.equal(b.player.towH, 1.7);
  for (let n = sec(1.2); n < sec(6); n++) { const f = encodeFrame(frames(n)); decodeFrame(f, a.input); decodeFrame(f, b.input); a.step(DT); b.step(DT); }
  assert.deepEqual(b.racerState('p'), a.racerState('p'));
});

test('prediction parity across tier re-fires, perfect, drift stages and a landing burst (Predictor == authority)', () => {
  const S = createSim({ seed: 9 }); S.setTrack('velocity'); S.addSeats([{ id: 'p1', kind: 'human' }], null); S.ghost = true; S.drones.length = 0;
  const J = JSON.stringify;
  const P = new Predictor({ seed: 9, map: 'velocity', mode: 'expert', you: 'p1', step: 0, snap: JSON.parse(J(S.snapshot())) });
  const pat = n => { const t = (n * DT) % 6; return encodeFrame({ up: 1, boost: t < 3.5 && !((t > 0.5 && t < 0.55) || (t > 1 && t < 1.05) || (t > 3 && t < 3.06)) ? 1 : 0, left: t > 4 && t < 5.2 ? 1 : 0, drift: t > 4.1 && t < 5.1 ? 1 : 0 }); };
  let sN = 0, maxD = 0, sawT3 = false; const frames = [];
  for (let n = 0; n < sec(18); n++) {
    frames.push(pat(n)); P.step(frames[n]);
    if (n >= 12) { const f = frames[sN]; if (sN === 0) { decodeFrame(f, S.racers[0].input); S.startRace(); } decodeFrame(f, S.racers[0].input); S.step(DT); sN++; sawT3 ||= S.racers[0].nT === 3; }
    if (n % 6 === 5 && sN > 0) maxD = Math.max(maxD, P.reconcile({ ack: sN - 1, me: JSON.parse(J(S.racerState('p1'))), tm: S.time, ph: 'race', dr: [] }));
  }
  assert.ok(sawT3, 'reached Tier 3'); assert.ok(maxD < 1e-6, 'max correction ' + maxD); assert.equal(P.stats.hard, 0);
});

test('protocol 5: nx packs tier / perfect / burst / drift stage / flat spin / slip hold at index 18, earlier indices unchanged', () => {
  assert.equal(PROTOCOL, 5); assert.equal(COMPACT_FIELDS[17], 'tk'); assert.equal(COMPACT_FIELDS[18], 'nx'); assert.equal(COMPACT_FIELDS.length, 19);
  const s = solo('casino'), p = s.player; Object.assign(p, { nT: 3, nPf: 1, lbT: 0.4, mtS: 2, tkS: 1, towH: 1 });
  const row = compactRacer(p, null), u = unpackNitro(row[18]);
  assert.deepEqual(u, { tier: 3, perfect: true, landBurst: true, driftStage: 2, flatSpin: true, slipHold: true });
  const bot = { isAI: true, autopilot: true, boost: true }; assert.equal(unpackNitro(packNitro(bot)).tier, 2);
  assert.equal(packNitro({ isAI: true, autopilot: true, boost: false }), 0);
});
