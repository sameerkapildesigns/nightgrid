// R6 TEST soak: headless authoritative race on one map with scripted humans (line follower + tier re-fires, drift
// presses, air tricks) and bots, hazards, weapons and traffic on. Checks finite state every step, no DNF, and that a
// JSON snapshot taken mid-air and mid-inversion continues bit-identically. Shared by scripts/soak-r6t.mjs (long) and
// tests/unit/r6t-soak.test.mjs (short).
import { createSim, PERS } from '../../src/core/sim.js';
import { SIM_DT } from '../../src/core/clock.js';

const NUM = ['s', 'd', 'h', 'vh', 'psi', 'va', 'vd', 'speed', 'prog', 'meter', 'tk', 'jY', 'jVy', 'draftT', 'tow', 'towH', 'lbT', 'mtT', 'dfT', 'paceMul'];
function drive(sim, r, n) {
  const kg = sim.kgAt(r.path, r.s + 10 + r.speed * 0.3), st = Math.max(-1, Math.min(1, -r.d * 0.06 + r.psi * 3.5 - 30 * kg));
  const t = n * SIM_DT, ph = t % 7, gap = (ph > 0.4 && ph < 0.46) || (ph > 0.9 && ph < 0.96);   // press, re-fire, re-fire
  const boost = r.meter > 0.25 && ph < 3.5 && !gap ? 1 : 0;
  const trick = r.jump && (n % 90) < 4 ? 1 : 0, driftHold = !r.jump && Math.abs(kg) > 1 / 120 && r.speed > 40 ? 1 : 0;
  if (r.jump) return { up: 1, down: 0, right: trick && n % 180 < 90 ? 1 : 0, left: 0, boost, drift: trick };   // hands off in the air; trick picks style
  return { up: 1, down: 0, right: st > 0 ? st : 0, left: st < 0 ? -st : 0, boost, drift: driftHold };
}
export function soakMap(map, { secs = 600, racers = 20, humans = 2, laps = 5, seed = 1234, weapons = true, hazards = true, checkSnapshots = true } = {}) {
  const sim = createSim({ seed }); sim.setTrack(map); sim.hazards = hazards; sim.weapons = weapons; sim.setRaceLaps(laps);
  const seats = Array.from({ length: racers }, (_, k) => k < humans ? { id: 'h' + k, kind: 'human', name: 'H' + k } : { id: 'b' + k, kind: 'bot', pers: ['GHOST', 'VEX', 'BLITZ'][k % 3] });
  sim.addSeats(seats, null); sim.ghost = true; sim.startRace();
  const H = sim.racers.filter(r => !r.isAI);
  const out = { map, steps: 0, finished: 0, dnf: [], nonFinite: null, jumps: 0, tricks: 0, landBursts: 0, perfect: 0, tier3: 0, miniTurbos: 0, inverted: 0, snapAir: null, snapInv: null, maxSpeed: 0, minPace: Infinity, maxPace: -Infinity };
  sim.events = { racer: (k, r, x) => { if (k === 'jump' && !r.isAI) { out.jumps++; (out.launches ||= []).push({ d: +r.d.toFixed(1), psi: +r.psi.toFixed(2), scrape: !!r.scrape, vd: +r.vd.toFixed(1) }); } if (k === 'trick') out.tricks++; if (k === 'landBurst') out.landBursts++; if (k === 'land' && !r.isAI && x.rolls > 0) (out.trickLandings ||= []).push({ clean: x.clean, open: x.open, wall: !!r.jWall, psi: +r.psi.toFixed(2), elig: x.amt > 0 }); if (k === 'nitro' && x.cue === 'perfect') out.perfect++; } };
  const total = Math.round(secs / SIM_DT);
  const stepWith = (s, n) => { for (const r of s.racers) if (!r.isAI && !r.autopilot) Object.assign(r.input, drive(s, r, n)); s.step(SIM_DT); };
  const twin = (n, tag) => {   // JSON snapshot -> fresh sim, continue both 3 s, compare complete state
    // Same race seed, as room restore and the predictor do: weapon rolls hash the construction seed, which snapshots do not carry.
    const b = createSim({ seed }); b.importSnapshot(JSON.parse(JSON.stringify(sim.snapshot()))); b.events = null; const ev = sim.events; sim.events = null;
    let firstDiff = null;
    for (let k = 0; k < 360; k++) {
      for (const r of sim.racers) if (!r.isAI && !r.autopilot) { const i = drive(sim, r, n + k); Object.assign(r.input, i); Object.assign(b.racers.find(x => x.id === r.id).input, i); }
      sim.step(SIM_DT); b.step(SIM_DT);
      if (!firstDiff) for (const r of sim.racers) { const A = sim.racerState(r.id), B = b.racerState(r.id); for (const key in A) if (JSON.stringify(A[key]) !== JSON.stringify(B[key])) { firstDiff = { k, id: r.id, key, a: A[key], b: B[key] }; break; } if (firstDiff) break; }
    }
    sim.events = ev; const same = JSON.stringify(b.snapshot()) === JSON.stringify(sim.snapshot()); out[tag] = { step: n, same, ...(firstDiff ? { firstDiff } : {}) }; return 360;
  };
  for (let n = 0; n < total; n++) {
    stepWith(sim, n); out.steps++;
    for (const r of sim.racers) {
      for (const k of NUM) if (r[k] !== undefined && !Number.isFinite(r[k])) { out.nonFinite ||= { step: n, id: r.id, key: k, v: r[k] }; }
      if (r.speed > out.maxSpeed) out.maxSpeed = r.speed;
      if (r.isAI) { out.minPace = Math.min(out.minPace, r.paceMul); out.maxPace = Math.max(out.maxPace, r.paceMul); }
      if (!r.isAI && r.nT === 3) out.tier3++; if (!r.isAI && r.mtT > 0 && r.mtT === r.mtT) out.miniTurbos += r.mtT > 0 ? SIM_DT : 0;
    }
    if (H.some(r => r.Uw && r.Uw.y < -0.5)) out.inverted++;
    if (checkSnapshots && !out.snapAir && H.some(r => r.jump && r.jT > 0.25)) n += twin(n, 'snapAir');
    if (checkSnapshots && !out.snapInv && H.some(r => r.Uw && r.Uw.y < -0.8)) n += twin(n, 'snapInv');
    if (sim.racers.every(r => r.finished)) break;
  }
  out.finished = sim.racers.filter(r => r.finished).length; out.dnf = sim.racers.filter(r => !r.finished).map(r => r.id);
  out.raceTime = +sim.raceTime().toFixed(1); out.miniTurbos = +out.miniTurbos.toFixed(1);
  void PERS; return out;
}
