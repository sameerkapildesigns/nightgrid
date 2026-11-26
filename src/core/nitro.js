// R6 TEST candidate: tiered nitro, mini-turbo stages, slipstream hold and the risk-earned meter rules.
// Pure and deterministic (no DOM, no Three.js, no RNG). The room authority, the client predictor and the tests run
// this exact code at the fixed 120 Hz step. Every piece of state is a plain racer field, so sim.snapshot(),
// racerState()/setRacerState() and importSnapshot() carry a racer mid-burn, mid-drift or mid-slingshot unchanged:
//   nT    burn tier 0..3 (0 = not burning)          nPf  1 = Perfect Nitro (Tier-3 power at Tier-2 drain)
//   nPrev boost button on the previous step         nGr  re-fire grace left after a release (s)
//   lbT   landing-burst time left (s)               mtT  drift mini-turbo burst time left (s)
//   mtS   mini-turbo stage reached by the current drift (0..3)
//   dfT   current drift time (s)                    dfOff time since the drift ended (s, debounce)
//   towH  slipstream hold time left (s)             airE meter earned on the current jump
//
// Model (Asphalt 8 nitro, community-documented; Mario Kart 8 Deluxe mini-turbo timings):
//  - One 0..1 meter (the "100-unit bar"). Press boost = Tier 1. Re-fire (release + press within REFIRE_GRACE while
//    the burn is still running) = next tier, up to Tier 3. A re-fire while the meter is in its last PERFECT_ZONE gives
//    Perfect Nitro: Tier-3 power at Tier-2 drain, once per burn.
//  - A burn keeps running through a release shorter than REFIRE_GRACE (so a double tap never drops boost) and ends
//    when the grace runs out or the meter empties. Emptied while held: locked until release or refilled to RELOCK.
//  - Tier power is a fraction of the map's existing R5 boost gap (pace.boost - pace.normal), so base pace and the
//    R5 cap structure stay intact; the absolute 140 m/s / 1.10 x boost ceiling in sim.step still clips everything.
import { clamp } from './math.js';

export const NITRO = Object.freeze({
  DRAIN: [0, 0.05, 0.10, 0.15],   // meter / s per tier (5 / 10 / 15 units/s on a 100-unit bar)
  CAP_GAP: [0, 0.55, 1.0, 1.4],   // speed cap = normal + CAP_GAP[tier] * (R5 boost cap - normal cap). 1.0 = R5 boost.
  ACC: [0, 0.85, 1.0, 1.15],      // x R5 boostAccel
  REFIRE_GRACE: 0.3,              // s
  PERFECT_ZONE: 0.20,             // meter fraction
  MIN_START: 0.01, RELOCK: 0.05,
  PASSIVE: 0.04,                  // passive regen / s after REGEN_DELAY released (R5: 0.10). Nitro is earned by risk.
  REGEN_DELAY: 0.75,
  // risk earns
  AIR_RATE: 0.08, AIR_CAP: 0.16,  // per s airborne on an authored jump; per-jump cap; only on a reward-eligible jump
  TRICK_COST: 0.10,               // paid when a trick starts; refunded by nothing (a failed trick does not pay)
  LAND_BURST_T: 1.0, LAND_BURST_TIER: 2,   // clean landing after a completed trick (reward-eligible jump only)
  WRECK_REFILL: 1,                // respawn after a crash refills the bar
  INVERT_RATE: 0.04, INVERT_MIN_V: 40,      // per s on an inverted deck at speed
  // drift mini-turbo
  DRIFT_STAGES: [0.6, 1.7, 2.6],  // s held: stage 1 / 2 / 3
  DRIFT_BURST: [0.35, 0.7, 1.1],  // s of burst on exit
  DRIFT_BURST_ACC: 22,            // m/s^2 while the burst runs, never past the Tier-1 cap
  DRIFT_EXIT: 0.12,               // s without drift that ends a drift (debounce)
  DRIFT_MIN_V: 30,
  // slipstream
  SLIP_WAKE: 1.0,                 // s in the wake: wake lines show (presentation)
  SLIP_SHORT: 1.5,                // s: R5 short slingshot (kept)
  SLIP_FULL: 3.0,                 // s: charged slingshot on pull-out
  SLIP_HOLD: 3.0,                 // s of full tow after a charged slingshot
  SLIP_MAX: 3.2                   // draftT ceiling
});

// Tier used for the speed cap and acceleration this step (0 = none).
export function powerTier(r) {
  const own = r.nPf ? 3 : (r.nT | 0);
  return Math.max(own, r.surgeT > 0 ? 2 : 0, r.lbT > 0 ? NITRO.LAND_BURST_TIER : 0);
}
export function tierCap(normal, boost, tier) { return normal + NITRO.CAP_GAP[clamp(tier | 0, 0, 3)] * (boost - normal); }
export function drainRate(r) { return r.nPf ? NITRO.DRAIN[2] : NITRO.DRAIN[r.nT | 0]; }
export function driftStage(t) { const S = NITRO.DRIFT_STAGES; return t >= S[2] ? 3 : t >= S[1] ? 2 : t >= S[0] ? 1 : 0; }

export function resetNitro(r) {
  r.nT = 0; r.nPf = 0; r.nGr = 0; r.lbT = 0; r.mtT = 0; r.mtS = 0; r.dfT = 0; r.dfOff = 0; r.towH = 0; r.airE = 0; r.boostLock = false;
}

// One fixed step of the player's boost button. Mutates meter / burn state; returns the presentation cue
// ('start' | 'tier' | 'perfect' | 'end' | null). opts: { locked (EMP), finished, free (no drain this step) }.
export function nitroStep(r, held, dt, opts = {}) {
  held = !!held;
  const rise = held && !r.nPrev; r.nPrev = held ? 1 : 0;
  if (held) r.boostRelT = 0; else r.boostRelT = (r.boostRelT || 0) + dt;
  let cue = null;
  if (opts.locked) { if (r.nT > 0) cue = 'end'; r.nT = 0; r.nPf = 0; r.nGr = 0; }
  else if (r.nT > 0) {
    if (rise) {
      if (!r.nPf && r.meter > NITRO.MIN_START && r.meter <= NITRO.PERFECT_ZONE) { r.nPf = 1; r.nT = 3; cue = 'perfect'; }
      else if (!r.nPf && r.nT < 3) { r.nT++; cue = 'tier'; }
    }
    if (held) r.nGr = NITRO.REFIRE_GRACE;
    else { r.nGr -= dt; if (r.nGr <= 0) { r.nT = 0; r.nPf = 0; r.nGr = 0; cue = 'end'; } }
  } else if (held && r.meter > NITRO.MIN_START && !r.boostLock) {
    r.nT = 1; r.nPf = 0; r.nGr = NITRO.REFIRE_GRACE; cue = 'start';
  }
  if (r.nT > 0 && !opts.free) {   // free: pickup surge / landing burst already power the car (R5: surge never drains)
    r.meter = Math.max(0, r.meter - drainRate(r) * dt);
    if (r.meter <= NITRO.MIN_START) { r.nT = 0; r.nPf = 0; r.nGr = 0; if (held) r.boostLock = true; cue = 'end'; }
  }
  if (!held) r.boostLock = false;
  else if (r.boostLock && r.meter >= NITRO.RELOCK) r.boostLock = false;
  if (!held && !(r.nT > 0) && !opts.finished && r.boostRelT >= NITRO.REGEN_DELAY) r.meter = Math.min(1, r.meter + dt * NITRO.PASSIVE);
  return cue;
}

// Drift mini-turbo. Call once per step after r.drift is known. Returns 'stage' (new stage reached), 'burst'
// (released with a stage) or null. A drift that ends against a wall pays nothing.
export function driftStep(r, drifting, dt) {
  if (drifting) {
    r.dfT = (r.dfT || 0) + dt; r.dfOff = 0;
    const st = driftStage(r.dfT);
    if (st > (r.mtS | 0)) { r.mtS = st; return 'stage'; }
    return null;
  }
  if (!(r.dfT > 0)) return null;
  r.dfOff = (r.dfOff || 0) + dt;
  if (r.dfOff < NITRO.DRIFT_EXIT) return null;
  const st = r.mtS | 0, clean = !r.scrape;
  r.dfT = 0; r.dfOff = 0; r.mtS = 0;
  if (st > 0 && clean) { r.mtT = NITRO.DRIFT_BURST[st - 1]; r.mtLast = st; return 'burst'; }
  return null;
}

// Per-step timers that are not tied to input. Returns nothing.
export function nitroTimers(r, dt) {
  if (r.lbT > 0) r.lbT = Math.max(0, r.lbT - dt);
  if (r.mtT > 0) r.mtT = Math.max(0, r.mtT - dt);
  if (r.towH > 0) r.towH = Math.max(0, r.towH - dt);
}

// Contact breaks a slipstream (wake build-up and any held tow).
export function breakDraft(r) { r.draftT = 0; r.towH = 0; r.tow = 0; }

// Packed presentation byte for the compact wire row (protocol 5, field 'nx'):
// bits 0-1 tier, 2 perfect, 3 landing burst, 4-5 drift stage (charging or bursting), 6 flat-spin trick, 7 slip hold.
export function packNitro(r) {
  const tier = r.isAI || r.autopilot ? (r.boost ? 2 : 0) : powerTier(r);
  const st = r.mtT > 0 ? (r.mtLast | 0) : (r.mtS | 0);
  return (tier & 3) | (r.nPf ? 4 : 0) | (r.lbT > 0 ? 8 : 0) | ((st & 3) << 4) | (r.tkS ? 64 : 0) | (r.towH > 0 ? 128 : 0);
}
export function unpackNitro(x) {
  x |= 0;
  return { tier: x & 3, perfect: !!(x & 4), landBurst: !!(x & 8), driftStage: (x >> 4) & 3, flatSpin: !!(x & 64), slipHold: !!(x & 128) };
}
