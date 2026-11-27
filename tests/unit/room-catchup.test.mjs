// R7: catch-up for trailing HUMANS in multiplayer rooms (src/core/catchup.js ROOM_CATCHUP).
// Headless 5-6 human rooms on the real sim: trailing humans gain, the leader is unaffected, nobody
// gets assist within 6 s of the car ahead, finished/crashed/DNF/bots get none, assisted laps are
// flagged, and the client predictor (own car only) applies exactly the server's multiplier, so
// reconcile corrections stay at zero across the assist boundary.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../../src/core/sim.js';
import { SIM_DT } from '../../src/core/clock.js';
import { Predictor } from '../../src/net/netcode.js';
import { encodeFrame, decodeFrame } from '../../src/net/protocol.js';
import { CATCHUP_STANDARD, ROOM_CATCHUP, catchupMul, gapToCarAhead, scheduleRoomCatchup, applyRoomCatchup, updateCatchup } from '../../src/core/catchup.js';
import { validateLap } from '../../src/core/records.js';

const J = x => JSON.stringify(x);
const BOOK = new Set(['cuQ', 'cuT', 'cuUsed']);   // R7 bookkeeping fields (present only with room catch-up on)
const kinematic = o => J(Object.fromEntries(Object.entries(o).filter(([k]) => !BOOK.has(k))));

// line follower used by the net scenarios (tests/net/scenario.mjs), applied to any racer
function drive(sim, r, t, k) {
  const kg = sim.kgAt(r.path, r.s + 10 + r.speed * 0.3), wob = 0.25 * Math.sin(t * 0.013 + k * 1.7);
  const st = Math.max(-1, Math.min(1, (r.d - wob * 4) * 0.03 + r.psi * 3 - 30 * kg));
  return { up: 1, down: 0, right: st > 0 ? st : 0, left: st < 0 ? -st : 0, boost: (t + k * 97) % 900 < 120 ? 1 : 0, drift: 0 };
}
// A room exactly as server/room-server.js sets it up (ghost, hazards, room catch-up), 5 humans (+ bots).
function room({ on = true, humans = 5, bots = 0, mode = 'expert', map = 'velocity', seed = 5 } = {}) {
  const sim = createSim({ seed }); sim.setMode(mode); sim.setTrack(map); sim.diff = 'normal'; sim.ghost = true; sim.hazards = true; sim.roomCatchup = on;
  sim.addSeats(Array.from({ length: humans }, (_, i) => ({ id: 'h' + (i + 1), kind: 'human' })).concat(Array.from({ length: bots }, (_, i) => ({ id: 'bot' + (i + 1), kind: 'bot' }))), null);
  for (const r of sim.racers) if (!r.isAI) r.wallLim = 1.2;
  return sim;
}
// The last human sits on the grid for `holdS` seconds, then everyone drives flat out.
function race(sim, { holdS = 25, secs = 90, every = null } = {}) {
  sim.startRace(); const H = sim.racers.filter(r => !r.isAI), tr = H[H.length - 1];
  for (let n = 0; n < secs * 120; n++) {
    H.forEach((r, k) => { const i = drive(sim, r, n, k); if (r === tr && n < holdS * 120) i.up = 0; Object.assign(r.input, i); });
    sim.step(SIM_DT); if (every) every(sim, n);
  }
  return { H, tr };
}
const leadProg = H => Math.max(...H.filter(r => !r.finished).map(r => r.prog));

test('shape: CATCHUP_STANDARD (0 within 6 s, smoothstep to +15 % at 30 s, 62 m per second of gap)', () => {
  assert.equal(ROOM_CATCHUP.cfg, CATCHUP_STANDARD);
  assert.deepEqual({ ...CATCHUP_STANDARD }, { startSec: 6, fullSec: 30, maxCap: 0.15, progPerSec: 62 });
  for (const g of [0, 3, 5.999, 6]) assert.equal(catchupMul(g, CATCHUP_STANDARD), 1, `gap ${g}`);
  assert.ok(Math.abs(catchupMul(18, CATCHUP_STANDARD) - 1.075) < 1e-12, 'midpoint');
  for (const g of [30, 45]) assert.equal(catchupMul(g, CATCHUP_STANDARD), 1.15);
  // zero slope at 6 s: the target leaves 1 gently (no step at the boundary)
  assert.ok(catchupMul(6.5, CATCHUP_STANDARD) - 1 < 1e-3);
});

test('6-human room: a trailing human gains on the leader; the leader drives bit-identically with catch-up on or off', () => {
  const A = race(room({ on: false, humans: 6 })), B = race(room({ on: true, humans: 6 }));
  const gapA = (leadProg(A.H) - A.tr.prog) / 62, gapB = (leadProg(B.H) - B.tr.prog) / 62;
  assert.ok(gapA > 20, `the scenario really leaves the trailer far behind (${gapA.toFixed(2)} s)`);
  assert.ok(gapA - gapB > 2.5, `trailing human closes more than 2.5 s with catch-up (${gapA.toFixed(2)} -> ${gapB.toFixed(2)} s)`);
  assert.ok(B.tr.cuUsed && B.tr.catchMul > 1, 'trailer assisted');
  // leader: identical physics and laps, never assisted (only the R7 bookkeeping fields differ)
  const leaderId = A.H.reduce((a, b) => (b.prog > a.prog ? b : a)).id;
  const LA = A.H.find(r => r.id === leaderId), LB = B.H.find(r => r.id === leaderId);
  assert.equal(kinematic(LB), kinematic(LA), 'leader state identical');
  assert.equal(LB.cuUsed, undefined, 'leader never assisted'); assert.equal(LB.catchMul, 1);
});

test('symmetric rule, no assist within 6 s of the car ahead, never for bots', () => {
  const D = ROOM_CATCHUP.delaySteps, FADE = Math.ceil(CATCHUP_STANDARD.maxCap / ROOM_CATCHUP.slewPerSec * 120) + 1;
  const sim = room({ humans: 5, bots: 1 }); const gaps = new Map(); let checked = 0, assisted = 0;
  race(sim, { every: (s, n) => {
    for (const r of s.racers) {
      if (r.isAI) { assert.ok(!(r.catchMul > 1) && r.cuQ === undefined, 'bots keep their own pacing (no catch-up state)'); continue; }
      const g = gaps.get(r.id) || []; g.push(gapToCarAhead(s.racers, r, CATCHUP_STANDARD)); gaps.set(r.id, g);
      if (r.catchMul > 1) {
        assisted++;
        // the multiplier at step n can only come from gaps measured in [n - D - FADE, n - D]
        const win = g.slice(Math.max(0, n - D - FADE - 6), Math.max(0, n - D + 1));
        assert.ok(win.some(x => x > CATCHUP_STANDARD.startSec), `${r.id} step ${n}: assisted although within 6 s for the whole window`);
      } else if (g.length > D + FADE + 6 && g.slice(-(D + FADE + 6)).every(x => x <= CATCHUP_STANDARD.startSec)) { checked++; assert.equal(r.catchMul, 1); }
    }
  } });
  assert.ok(assisted > 1000 && checked > 1000, `both cases exercised (assisted ${assisted}, near ${checked})`);
});

test('finished, crashed, autopilot/DNF racers, bots and the leader get no assist; a crash zeroes it at once', () => {
  const P = 62, mk = () => {
    const racers = [{ id: 'lead', isAI: false, prog: 10000, lapIntegrity: {} }, { id: 'bot', isAI: true, prog: 10000 }];
    for (const [id, extra] of [['tr', {}], ['fin', { finished: true, autopilot: true }], ['crash', { crashed: 1.2 }], ['dnf', { dnf: true, autopilot: true }]])
      racers.push({ id, isAI: false, prog: 10000 - 40 * P, lapIntegrity: {}, catchMul: 1, ...extra });
    return { roomCatchup: true, stepIndex: 0, racers };
  };
  const s = mk();
  for (let n = 0; n < 400; n++) { updateCatchup(s, null, SIM_DT); s.stepIndex++; }
  const by = id => s.racers.find(r => r.id === id);
  assert.equal(by('tr').catchMul, 1.15, 'trailing, 40 s behind: full assist');
  assert.equal(by('tr').lapIntegrity.assist, true);
  for (const id of ['lead', 'fin', 'crash', 'dnf']) { assert.equal(by(id).catchMul, 1, id); assert.notEqual(by(id).lapIntegrity.assist, true, id + ' lap not flagged'); assert.ok(by(id).cuQ.every(([, t]) => t === 1), id + ' schedule is all 1'); }
  assert.equal(by('bot').cuQ, undefined); assert.equal(by('bot').catchMul, undefined);
  // the full-assist trailer crashes: zero on that very step, on server and predictor alike (both see the crash)
  by('tr').crashed = 1; updateCatchup(s, null, SIM_DT); assert.equal(by('tr').catchMul, 1);
  // a finished car ahead and a retired (DNF) car ahead do not count as "the car ahead"
  assert.equal(gapToCarAhead([{ prog: 0 }, { prog: 20 * P, finished: true }, { prog: 30 * P, dnf: true }], { prog: 0 }), 0);
  const me = { prog: 0 }; assert.equal(gapToCarAhead([me, { prog: 20 * P, dnf: true }, { prog: 25 * P }], me, CATCHUP_STANDARD), 25);
});

test('solo is untouched: roomCatchup off keeps the R2 path (multi-human sims and rooms get nothing, no R7 fields)', () => {
  const s = room({ on: false, humans: 3 }); const { H } = race(s, { secs: 40 });
  for (const r of H) { assert.equal(r.catchMul, 1); assert.equal(r.cuQ, undefined); assert.equal(r.cuUsed, undefined); }
  assert.equal(s.snapshot().roomCatchup, false);
});

test('integrity: assisted laps are flagged and never record-eligible; unassisted laps stay valid', () => {
  const sim = room({ humans: 5 }); const laps = []; sim.events = { lap: (r, lap) => laps.push([r && r.id, lap]) };
  const { H, tr } = race(sim, { secs: 160 });
  assert.ok(tr.lapTimes.length >= 1, 'trailer completed a lap');
  assert.ok(tr.lapValid.some(v => v === false), 'assisted lap marked invalid');
  for (const r of H) r.lapValid.forEach((v, k) => { if (v === false) assert.ok(r.cuUsed, `${r.id} lap ${k} invalid only because of assist here`); });
  assert.equal(validateLap({ time: 90, lapLen: 4000, integrity: { assist: true } }).reason, 'catch-up-assist');
  const leader = H.reduce((a, b) => (b.lapTimes.length > a.lapTimes.length || (b.lapTimes.length === a.lapTimes.length && b.prog > a.prog) ? b : a));
  assert.ok(leader.lapValid.length >= 1 && leader.lapValid.every(Boolean), 'leader laps remain record-eligible');
});

test('snapshot round-trip: roomCatchup and the per-racer schedule survive export/import', () => {
  const sim = room({ humans: 5 }); race(sim, { secs: 35 });
  const sn = JSON.parse(J(sim.snapshot())); assert.equal(sn.roomCatchup, true);
  const B = createSim({ seed: 5 }); B.importSnapshot(sn); assert.equal(B.roomCatchup, true);
  assert.equal(J(B.snapshot()), J(sim.snapshot()));
  const tr = sim.racers[4]; assert.ok(tr.cuQ.length >= ROOM_CATCHUP.delaySteps / ROOM_CATCHUP.tickSteps, 'schedule covers the 0.5 s horizon');
});

// ---- prediction consistency: own-car-only predictor vs the authoritative 5-human room ----
// The client computes its frames from its own predicted car (like the browser), the server consumes
// them `lead` steps later, and every 6 server steps the client reconciles with the server racer state.
function predictedRace({ lead, secs = 70, holdS = 25, you = 'h5', mode = 'expert', passAt = null }) {
  const S = room({ humans: 5, mode }); const msg = { seed: 5, map: 'velocity', mode, you, step: 0, snap: JSON.parse(J(S.snapshot())) };
  const P = new Predictor(msg); const q = []; let sN = 0;
  const H = S.racers.filter(r => !r.isAI), meS = S.racers.find(r => r.id === you), k = H.indexOf(meS);
  const out = { corr: [], mul: [], tgtChanges: 0, maxMul: 1, passMul: null, offAfter: null }; let lastT = null;
  for (let n = 0; n < secs * 120; n++) {
    const i = drive(P.sim, P.me, n, k); if (n < holdS * 120) i.up = 0;
    const f = encodeFrame(i); P.step(f); q.push(f);
    if (n >= lead) {
      const f0 = q.shift();
      if (sN === 0) { decodeFrame(f0, meS.input); S.startRace(); }
      decodeFrame(f0, meS.input);
      for (const r of H) if (r !== meS) Object.assign(r.input, drive(S, r, sN, H.indexOf(r)));
      if (passAt != null && sN === passAt) {   // server-only event the client cannot see: another human appears 70 m (~1 s) ahead, outside the draft cone
        const o = H.find(r => r !== meS && r.id === 'h4');
        for (const key of ['path', 's', 'd', 'h', 'psi', 'va', 'vd', 'speed', 'lap']) o[key] = meS[key];
        o.s += 70; o.prog = meS.prog + 70; o.lastRd = S.rdist(o.path, o.s); o.prevS = o.s; out.passMul = meS.catchMul;
      }
      if (passAt != null && sN > passAt && out.offAfter == null && meS.catchMul === 1) out.offAfter = sN - passAt;
      S.step(SIM_DT); sN++;
      if (meS.cuT !== lastT) { out.tgtChanges++; lastT = meS.cuT; }
      if (sN % 6 === 0) {
        const d = P.reconcile({ ack: sN - 1, k: S.stepIndex, me: JSON.parse(J(S.racerState(you))), tm: S.time, ph: 'race', dr: S.drones.map(x => [x.s, x.h, x.vh]) });
        out.corr.push(d); out.mul.push(P.me.catchMul); out.maxMul = Math.max(out.maxMul, meS.catchMul);
      }
    }
  }
  return out;
}

for (const lead of [12, 36]) test(`prediction: corrections stay at zero across the assist boundary (client ${lead} steps ahead = ${(lead / 120 * 1000) | 0} ms)`, () => {
  const o = predictedRace({ lead });
  const firstOn = o.mul.findIndex(m => m > 1);
  assert.ok(firstOn > 0 && o.maxMul > 1.05 && o.tgtChanges > 50, `the run crosses 6 s and ramps the assist (first ${firstOn}, max ${o.maxMul}, target changes ${o.tgtChanges})`);
  const around = o.corr.slice(Math.max(0, firstOn - 40), firstOn + 200);
  assert.ok(Math.max(...around) < 1e-6, `corrections around the boundary: max ${Math.max(...around)} m`);
  assert.ok(Math.max(...o.corr) < 1e-6, `whole race max correction ${Math.max(...o.corr)} m`);
});

test('prediction beyond the 0.5 s schedule horizon degrades gracefully (holds the last target; small, bounded corrections)', () => {
  const o = predictedRace({ lead: 90 });   // 750 ms: past ROOM_CATCHUP.delaySteps
  const mx = Math.max(...o.corr); assert.ok(mx < 0.5, `max correction ${mx.toFixed(4)} m stays far below the 6 m hard-snap`);
});

for (const mode of ['assisted', 'expert']) test(`prediction: a server-only target drop (a car suddenly ~1 s ahead) causes zero correction, ${mode}; assist ends within 0.5 s + fade`, () => {
  const o = predictedRace({ lead: 36, mode, passAt: 60 * 120 });
  assert.ok(o.passMul > 1.03, `assist active when the car appears (${o.passMul})`);
  assert.ok(Math.max(...o.corr) < 1e-6, `max correction ${Math.max(...o.corr)} m`);
  const bound = ROOM_CATCHUP.delaySteps + ROOM_CATCHUP.tickSteps + Math.ceil((o.passMul - 1) / ROOM_CATCHUP.slewPerSec * 120) + 1;
  assert.ok(o.offAfter != null && o.offAfter <= bound, `assist off ${o.offAfter} steps after the pass (bound ${bound})`);
});

test('wire: protocol bumped for R7; an older client is refused with the fatal mismatch error', async () => {
  const { PROTOCOL, parseClient } = await import('../../src/net/protocol.js');
  assert.equal(PROTOCOL, 6);
  assert.equal(parseClient(J({ t: 'hello', p: PROTOCOL - 1, build: 'b', name: 'old' })).error, 'protocol-mismatch');
  assert.ok(parseClient(J({ t: 'hello', p: PROTOCOL, build: 'b', name: 'new' })).ok);
});
