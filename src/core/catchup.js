// Release 2: solo-only catch-up assist for a player who is very far behind.
//
// What it does: raises the solo player's own speed caps (normal and boost) by at most
// CATCHUP.maxCap while the player is more than CATCHUP.startSec behind the nearest racer
// ahead, ramping smoothly to the cap at CATCHUP.fullSec. It never touches NPC pace, so the
// existing rubber band (sim.js stepAI) and the Legacy NPC baseline stay exactly as they are.
//
// Guarantees (tests/unit/catchup.test.mjs):
//  - zero effect within startSec of the car ahead, so it can never decide a close fight;
//  - zero effect when leading, after finishing, in rooms (sim.ghost) or with sim.catchup off;
//  - pure and deterministic: a function of race progress only, no RNG, no clock;
//  - laps driven while it is active are flagged (integrity.assist) and never record-eligible.
// Pure module: no DOM, no Three.js.

export const CATCHUP = Object.freeze({
  startSec: 4,       // below this gap to the car ahead: no assist at all
  fullSec: 18,       // at or beyond this gap: full assist
  maxCap: 0.30,      // +30 % on the player's own speed caps, never more
  progPerSec: 62     // metres of progress per second of gap (same constant as the NPC rubber band)
});

export const CATCHUP_STANDARD=Object.freeze({startSec:6,fullSec:30,maxCap:.15,progPerSec:62});

const clamp01 = x => (x < 0 ? 0 : x > 1 ? 1 : x);

// Seconds `r` trails the nearest unfinished racer ahead of it (0 when nobody is ahead).
// Retired room racers (r.dnf, server autopilot) are out of the race and never count as "ahead"
// (solo racers never carry dnf, so the solo result is unchanged).
export function gapToCarAhead(racers, r, cfg = CATCHUP) {
  let best = Infinity;
  for (const o of racers) {
    if (o === r || o.finished || o.dnf) continue;
    const d = o.prog - r.prog;
    if (d > 0 && d < best) best = d;
  }
  return best === Infinity ? 0 : best / cfg.progPerSec;
}

// Cap multiplier for a gap in seconds: 1 up to startSec, smoothstep to 1 + maxCap at fullSec.
export function catchupMul(gapSec, cfg = CATCHUP) {
  if (!(gapSec > cfg.startSec)) return 1;
  const x = clamp01((gapSec - cfg.startSec) / (cfg.fullSec - cfg.startSec));
  return 1 + cfg.maxCap * x * x * (3 - 2 * x);
}

// Solo only: the page opts in with sim.catchup = true; rooms run with sim.ghost = true and the
// room server never sets sim.catchup, so either guard alone keeps multiplayer untouched.
export function catchupEligible(sim) {
  if (!sim.catchup || sim.ghost) return false;
  let humans = 0;
  for (const r of sim.racers) if (!r.isAI) humans++;
  return humans === 1;
}

// ---- R7: catch-up for HUMAN racers in multiplayer rooms (sim.roomCatchup) ----
// Same rule for every human, measured against the nearest unfinished racer ahead, with the
// CATCHUP_STANDARD shape (0 within 6 s, smoothstep to +15 % speed caps at 30 s).
//
// Prediction consistency: the client predictor only holds its own car, so it cannot measure gaps.
// The server therefore measures the gap once per network tick and SCHEDULES the resulting target
// `delaySteps` steps in the future on the racer itself (r.cuQ = [[step, target], ...]). The queue is
// part of the racer state the server already sends to its owner (snapshot `me`), so after a
// reconcile the predictor replays and predicts with exactly the targets the server will apply, as
// long as it runs less than `delaySteps` ahead of the snapshot (0.5 s; see client lead control).
// Past that horizon it holds the last target. The applied multiplier r.catchMul then slews toward
// the scheduled target at `slewPerSec`, identically on both sides, so passing or being passed never
// steps the speed cap. Leaving the race state (finish, crash, autopilot, DNF) zeroes it at once: those
// are events the predictor computes itself on the same step.
export const ROOM_CATCHUP = Object.freeze({
  cfg: CATCHUP_STANDARD,
  tickSteps: 6,       // measure once per 20 Hz network tick (sim 120 Hz)
  delaySteps: 60,     // 0.5 s schedule horizon: covers the predictor's lead up to ~300 ms RTT
  slewPerSec: 0.15,   // the full +15 % fades in or out over >= 1 s
  quant: 1e4          // targets on the wire are rounded to 1e-4 (exactly what both sides apply)
});

const roomActive = r => !r.isAI && !r.finished && !r.autopilot && !r.dnf && !(r.crashed > 0);

// Server only: schedule this tick's target for every human racer.
export function scheduleRoomCatchup(sim, rc = ROOM_CATCHUP) {
  if (sim.stepIndex % rc.tickSteps !== 0) return;
  const at = sim.stepIndex + rc.delaySteps;
  for (const r of sim.racers) {
    if (r.isAI) continue;
    const t = roomActive(r) ? Math.round(catchupMul(gapToCarAhead(sim.racers, r, rc.cfg), rc.cfg) * rc.quant) / rc.quant : 1;
    (r.cuQ ||= []).push([at, t]);
  }
}

// Server AND predictor: apply the scheduled target due at this step, then slew r.catchMul to it.
export function applyRoomCatchup(sim, h, rc = ROOM_CATCHUP) {
  for (const r of sim.racers) {
    if (r.isAI) continue;
    const q = r.cuQ;
    if (q) while (q.length && q[0][0] <= sim.stepIndex) r.cuT = q.shift()[1];
    if (!roomActive(r)) { r.catchMul = 1; continue; }
    const t = r.cuT ?? 1, m = r.catchMul || 1, k = rc.slewPerSec * h;
    r.catchMul = t > m ? Math.min(t, m + k) : Math.max(t, m - k);
    if (r.catchMul > 1) { r.cuUsed = true; if (r.lapIntegrity) r.lapIntegrity.assist = true; }
  }
}

// Per-step update (called by sim.step while racing). Writes r.catchMul on human racers.
export function updateCatchup(sim, cfg = null, h = 1 / 120) {
  if (sim.roomCatchup) { if (!sim.predictOnly) scheduleRoomCatchup(sim); applyRoomCatchup(sim, h); return; }
  cfg ||= sim.catchupStyle==='standard'?CATCHUP_STANDARD:CATCHUP;
  const on = catchupEligible(sim);
  for (const r of sim.racers) {
    if (r.isAI) continue;
    const gap=gapToCarAhead(sim.racers,r,cfg);
    const m = on && !r.finished && !r.autopilot && !(r.crashed > 0) ? catchupMul(gap, cfg) : 1;
    r.catchMul = m;
    if (m > 1 && r.lapIntegrity) r.lapIntegrity.assist = true;
    if(m>1&&gap>=12&&Number.isFinite(sim.time)&&Number.isFinite(r.meter)&&r.meter<.999&&!(r.recoveryBoostAt>sim.time)){r.meter=Math.min(1,r.meter+.25);r.boostLock=false;r.recoveryBoostAt=sim.time+8;sim.events?.recoveryBoost?.(r);}
  }
}
