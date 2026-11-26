// R6 TEST candidate: Pure-style bounded bot pacing (src/core/botpace.js) and its use in sim.stepAI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BOTPACE, botPaceMul, botBaseMul, botSkill, raceArc } from '../../src/core/botpace.js';
import { createSim, PERS, DIFF } from '../../src/core/sim.js';
import { paceFor } from '../../src/core/pace.js';
import { MAP_KEYS } from '../../src/core/maps.js';

const DT = 1 / 120;

test('multiplier is bounded, monotone in the gap and saturates at the 150 m window', () => {
  for (const skill of [0, 0.5, 1]) for (const frac of [0, 0.5, 0.9]) {
    let prev = -Infinity;
    for (let g = -400; g <= 400; g += 5) { const m = botPaceMul(skill, g, frac); assert.ok(m >= BOTPACE.MIN && m <= BOTPACE.MAX); assert.ok(m >= prev - 1e-12, 'monotone'); prev = m; }
    assert.equal(botPaceMul(skill, 150, frac), botPaceMul(skill, 900, frac), 'behind: saturates at 150 m');
    assert.equal(botPaceMul(skill, -150, frac), botPaceMul(skill, -900, frac), 'ahead: saturates at 150 m');
  }
  assert.equal(BOTPACE.WINDOW, 150);
});

test('race arc: bots ahead ease off early (player works through the pack), much less in the last 20-30 %', () => {
  assert.equal(raceArc(0.5), 0); assert.equal(raceArc(0.85), 1); assert.ok(raceArc(0.75) > 0 && raceArc(0.75) < 1);
  for (const skill of [0, 1]) {
    const early = botPaceMul(skill, -150, 0.4), late = botPaceMul(skill, -150, 0.9);
    assert.ok(late - early > 0.04, `skill ${skill}: ahead ease ${early} -> ${late}`);
  }
  assert.ok(botPaceMul(1, 0, 0.95) > botPaceMul(0, 0, 0.95), 'skilled bots push hardest at the end');
  assert.ok(Math.abs(botPaceMul(0.5, 0, 0.3) - botBaseMul(0.5)) < 1e-12, 'level with the player: skill pace only (fair fight)');
});

test('skill is deterministic per seed/slot, spread over 0..1, rides in snapshots', () => {
  const xs = []; for (let k = 0; k < 64; k++) { const v = botSkill(4242, k); assert.equal(v, botSkill(4242, k)); assert.ok(v >= 0 && v < 1); xs.push(v); }
  assert.ok(Math.min(...xs) < 0.2 && Math.max(...xs) > 0.8);
  const s = createSim({ seed: 77 }); s.setTrack('casino'); s.addRacers([{ name: 'GHOST' }, { name: 'VEX' }, { name: 'BLITZ' }]); s.startRace();
  for (let i = 0; i < 600; i++) s.step(DT);
  const t = createSim({ seed: 1 }); t.importSnapshot(JSON.parse(JSON.stringify(s.snapshot())));
  for (const [k, r] of s.racers.entries()) { assert.equal(t.racers[k].skill, r.skill); assert.equal(t.racers[k].paceMul, r.paceMul); }
  for (let i = 0; i < 600; i++) { s.step(DT); t.step(DT); }
  assert.deepEqual(t.snapshot(), s.snapshot());
});

test('no superhuman bot pace: non-boosting bots stay under the human Tier-2 cap (+ downhill, draft, slingshot kick) on every map', () => {
  for (const map of MAP_KEYS) for (const diff of ['normal', 'hard']) {
    const s = createSim({ seed: 5 }); s.setTrack(map); s.diff = diff; s.hazards = true; s.addRacers([{ name: 'GHOST' }, { name: 'VEX' }, { name: 'BLITZ' }]); s.startRace();
    const pc = paceFor(map, 'expert'); s.player.autopilot = true; s.player.pers = { ...PERS.VEX };
    for (let i = 0; i < 120 * 45; i++) {
      s.step(DT);
      for (const r of s.racers) if (r.isAI) {
        assert.ok(r.paceMul >= BOTPACE.MIN && r.paceMul <= BOTPACE.MAX);
        if (!r.boost) assert.ok(r.speed <= pc.boost * 1.04 * 1.04 + 6.5, `${map}/${diff} ${r.name} ${r.speed} > ${pc.boost}`);
      }
    }
    void DIFF;
  }
});

test('race arc in practice: an equal-pace pursuer is within reach of the leader in the last quarter (5 seeds, Velocity)', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const s = createSim({ seed }); s.setTrack('velocity'); s.setMode('expert'); s.addRacers([{ name: 'GHOST' }, { name: 'VEX' }, { name: 'BLITZ' }]); s.drones.length = 0;
    const p = s.player; s.startRace(); p.autopilot = true; p.pers = { ...PERS.VEX };
    for (let n = 0; n < 120 * 400 && !s.racers.every(r => r.finished); n++) s.step(DT);
    const times = s.racers.map(r => r.finishTime), spread = Math.max(...times) - Math.min(...times);
    assert.ok(s.racers.every(r => r.finished), 'all finish');
    assert.ok(spread < 6, `seed ${seed}: finish spread ${spread.toFixed(2)} s`);
  }
});
