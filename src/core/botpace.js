// R6 TEST candidate: Pure-style dynamic bot pacing (replaces the fixed R5 rubber band in sim.stepAI).
// Pure and deterministic (no RNG, no clock): a function of per-bot skill, the progress gap to the reference human
// (the leading unfinished human, as before) and the race fraction that human has completed.
//
//  - skill 0..1 per bot, derived from the race seed and grid slot (botSkill), stored on the racer (r.skill) so it
//    rides in snapshots. It spreads bot pace by SKILL_SPAN and decides who pushes hardest in the closing arc.
//  - distance correction saturates at WINDOW metres (150 m): a bot further away than that gets no more help or drag.
//  - race arc: for the first ~70-80 % (ARC_START..ARC_FULL) bots ahead of the player ease off more than bots behind
//    catch up, so the player works through the pack. In the last 20-30 % the ease-off shrinks and skilled bots push,
//    so the win is fought for.
//  - bounded: the multiplier is clamped to [MIN, MAX], and sim.stepAI additionally caps a non-boosting bot at the
//    human boost (Tier-2) cap and a boosting bot at the Tier-2 cap the human gets from a burn. No superhuman pace.
import { clamp } from './math.js';

export const BOTPACE = Object.freeze({
  WINDOW: 150,                 // m: distance correction saturates here
  ARC_START: 0.70, ARC_FULL: 0.80,
  SKILL_BASE: 0.975, SKILL_SPAN: 0.035,   // pace from skill alone: 0.975 .. 1.010
  BEHIND_GAIN: 0.06,           // bot behind the reference: up to +6 % at the window edge
  AHEAD_EASE_EARLY: 0.07,      // bot ahead, early race: up to -7 %
  AHEAD_EASE_LATE: 0.02,       // bot ahead, closing arc: up to -2 %
  LATE_SKILL_PUSH: 0.02,       // closing arc: + skill * 2 %
  MIN: 0.90, MAX: 1.07
});

const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
export function raceArc(frac) { return smooth((frac - BOTPACE.ARC_START) / (BOTPACE.ARC_FULL - BOTPACE.ARC_START)); }

// Deterministic 0..1 skill from (seed, grid slot). Integer hash, no RNG stream is consumed.
export function botSkill(seed, slot) {
  let h = (Math.imul((seed | 0) ^ 0x9e3779b9, 0x85ebca6b) + Math.imul((slot | 0) + 1, 0xc2b2ae35)) | 0;
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15; h = Math.imul(h, 0x846ca68b); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// gapM: reference human progress minus bot progress (> 0: bot is behind). frac: reference race fraction 0..1.
export function botPaceMul(skill, gapM, frac) {
  const B = BOTPACE, s = clamp(+skill || 0, 0, 1), arc = raceArc(+frac || 0), g = clamp((+gapM || 0) / B.WINDOW, -1, 1);
  let m = B.SKILL_BASE + B.SKILL_SPAN * s + arc * B.LATE_SKILL_PUSH * s;
  m += g > 0 ? B.BEHIND_GAIN * g : (B.AHEAD_EASE_EARLY + (B.AHEAD_EASE_LATE - B.AHEAD_EASE_EARLY) * arc) * g;
  return clamp(m, B.MIN, B.MAX);
}
// Same, with no reference human (all humans finished / none): skill pace only.
export function botBaseMul(skill) { return clamp(BOTPACE.SKILL_BASE + BOTPACE.SKILL_SPAN * clamp(+skill || 0, 0, 1), BOTPACE.MIN, BOTPACE.MAX); }
