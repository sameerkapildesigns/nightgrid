// R7 TEST jump feel + trick discoverability. Presentation only: reads racer state, never writes simulation state,
// so it cannot change the deterministic sim, the wire protocol or the build id (no src/core edits).
//  - ground shadow: the contact shadow stays on the road under an airborne car and softens with height;
//  - suspension: a per-car spring squashes the body toward the wheels at touchdown and pops it at the lip;
//  - camera: the chase height follows the car with a short lag in the air and settles after touchdown
//    (Comfort: critically damped, no dip, no kick; Dynamic: a small dip and recovery);
//  - trick prompt: what the trick button will do right now (barrel roll side / flat spin / not enough bar / no room);
//  - reward copy: names the landed trick and the bar it paid, or why it paid nothing.
// Pure and DOM-free so it is unit-tested in Node (tests/unit/r7-airfeel.test.mjs).
import { AIR, remainingAir, roadAt } from '../core/airjump.js';
import { NITRO } from '../core/nitro.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const FEEL = Object.freeze({
  AIR_ABOVE: 0.6,                 // m above hover height that counts as "in the air" for the generic landing detector
  AIR_MIN_T: 0.22,                // s airborne before a touchdown counts as a landing (hover bobs never do)
  LAND_REL_FULL: 14,              // m/s closing speed that gives a full-strength landing
  SQ_MAX: 0.2,                    // m max body drop toward the wheels at touchdown
  SQ_W: 17, SQ_ZETA: 0.42,        // suspension spring (rad/s, damping ratio): one visible bounce, gone in ~0.4 s
  SQ_LAND_V: 3.4,                 // m/s body velocity impulse at a full-strength landing
  SQ_LIP_V: -1.5,                 // m/s at the lip: the body extends (pops up) as the ramp lets go
  SQ_PITCH: 0.5,                  // rad per metre of squash: nose dips a little with the compression
  SHADOW_GROW: 0.035, SHADOW_GROW_MAX: 1.55, SHADOW_FADE: 0.11, SHADOW_MIN: 0.32,
  DUST_MIN: 0.12,                 // landings weaker than this make no dust
  HINT_KEY: 'ng_r7_trick_hint',   // sessionStorage: the one-time "ramp ahead" hint per browser session
  HINT_AHEAD: 220, HINT_MIN_V: 30 // m before a lip / m/s: when the one-time hint shows
});

// Camera vertical follow. Comfort keeps the lag (it reduces camera motion) but never overshoots or kicks.
export function airCamera(comfort = true, reduced = false) {
// lagBelow: how far the camera may trail under a rising car (height reads); maxAbove: how far it may trail above a
// falling one (kept small so touchdown is never seen from a steep look-down).
  if (reduced) return { wAir: 10, wGround: 16, zeta: 1, landKick: 0, lagBelow: 0.8, maxAbove: 0.6, maxBelow: 0 };
  return comfort ? { wAir: 7, wGround: 10, zeta: 1, landKick: 0, lagBelow: 1.6, maxAbove: 1.1, maxBelow: 0 }
    : { wAir: 6, wGround: 11, zeta: 0.55, landKick: 2.2, lagBelow: 2.0, maxAbove: 1.4, maxBelow: 0.45 };
}

// Damped spring toward a target; substepped so large frame gaps stay stable.
export function springStep(st, target, w, zeta, dt) {
  const n = Math.max(1, Math.ceil(dt * 240)), h = dt / n;
  for (let k = 0; k < n; k++) { const a = -w * w * (st.x - target) - 2 * zeta * w * st.v; st.v += a * h; st.x += st.v * h; }
  return st;
}

// Landing strength 0..1 from the closing speed at touchdown.
export const landStrength = rel => clamp((+rel || 0) / FEEL.LAND_REL_FULL, 0, 1);

// Contact shadow on the road: grows and fades with height above hover; narrows when the body is rolled onto its side.
export function shadowLook(hAbove, rollAngle = 0, flat = false) {
  const h = Math.max(0, +hAbove || 0);
  const grow = Math.min(FEEL.SHADOW_GROW_MAX, 1 + FEEL.SHADOW_GROW * h);
  const op = clamp(1 / (1 + FEEL.SHADOW_FADE * h), FEEL.SHADOW_MIN, 1);
  const side = flat ? 1 : 0.45 + 0.55 * Math.abs(Math.cos(rollAngle || 0));
  return { sx: grow * side, sz: grow, opacity: op, yaw: flat ? -(rollAngle || 0) : 0 };
}

// Neon underglow pool on the road: it is light from the car's underside, so it fades faster with height than the
// shadow does (inverse-square-ish) and spreads a little. This is what reads as height on a dark night road.
export function glowFade(hAbove) { const h = Math.max(0, +hAbove || 0); return { opacity: clamp(1 / (1 + 0.32 * h + 0.03 * h * h), 0.1, 1), grow: Math.min(1.8, 1 + 0.08 * h) }; }

// Per-car presentation state: generic landing / lip detection from the height track (works for the own car, bots and
// remote cars, whose vh is not on the wire) plus the suspension spring. Returns an event or null.
export function newCarFeel() { return { air: 0, airT: 0, hPrev: null, fall: 0, vz: 0, sq: { x: 0, v: 0 } }; }
export function stepCarFeel(cf, h, H0, dt, crashed = false) {
  let ev = null;
  if (crashed || !(dt > 0)) { if (crashed) { cf.air = 0; cf.airT = 0; cf.fall = 0; cf.vz = 0; cf.sq.x = 0; cf.sq.v = 0; } cf.hPrev = h; return null; }
  const prev = cf.hPrev == null ? h : cf.hPrev; cf.hPrev = h;
  const rate = (prev - h) / dt;                                   // > 0 while falling toward the road
  if (Math.abs(rate) < 80) cf.vz += (-rate - cf.vz) * Math.min(1, dt * 18);   // smoothed height rate (m/s, + rising)
  if (Math.abs(rate) < 80) cf.fall = cf.air ? Math.max(cf.fall * Math.exp(-dt * 2), rate) : 0;
  const up = h > H0 + FEEL.AIR_ABOVE;
  if (up && !cf.air) { cf.air = 1; cf.airT = 0; if (-rate > 2.5) { cf.sq.v += FEEL.SQ_LIP_V; ev = { kind: 'lip' }; } }
  else if (cf.air) {
    cf.airT += dt;
    if (h < H0 + 0.25) {
      if (cf.airT >= FEEL.AIR_MIN_T) { const k = landStrength(cf.fall); cf.sq.v += FEEL.SQ_LAND_V * k; ev = { kind: 'land', k, airT: cf.airT }; }
      cf.air = 0; cf.airT = 0; cf.fall = 0;
    }
  }
  springStep(cf.sq, 0, FEEL.SQ_W, FEEL.SQ_ZETA, dt);
  cf.sq.x = clamp(cf.sq.x, -FEEL.SQ_MAX * 0.5, FEEL.SQ_MAX);
  return ev;
}

// Body pitch in the air follows the flight path relative to the road (positive = nose down in the client's euler):
// nose up on the way up, level at the apex, nose down into the landing. Bounded so a car never looks like it dives.
export function airPitch(vRise, vAlong) { return clamp(-Math.atan2(+vRise || 0, Math.max(10, +vAlong || 0)) * 0.9, -0.3, 0.3); }

// Seconds of air left, with the sim's own integrator. Single player has the flight state (jY, jVy, jT). In rooms the
// view carries h / vh only, so the world-space state is rebuilt from the road under the car, inverting airStep:
//   jY = roadY(s, d) + h * U.y,   jVy = vh * U.y + vAlong * T.y
// (jT only matters past the 3.4 s safety net; the caller passes the time since launch it observed).
const _rq = { y: 0, uy: 1, ty: 0 }, _ghost = { jY: 0, jVy: 0, jT: 0, s: 0, d: 0 };
export function airLeft(r, td, H0, exact, sinceLaunch = 0) {
  if (!r || !r.jump || !td || !td.MAIN) return 0;
  const v = Math.max(0, +(r.va ?? r.speed) || 0);
  if (exact && Number.isFinite(r.jY) && Number.isFinite(r.jVy)) return remainingAir(r, td, v, H0);
  const q = roadAt(td.MAIN, +r.s || 0, +r.d || 0, _rq), uy = Math.max(0.5, q.uy);
  _ghost.jY = q.y + (+r.h || 0) * q.uy; _ghost.jVy = (+r.vh || 0) * uy + v * q.ty; _ghost.jT = Math.max(0, +sinceLaunch || 0); _ghost.s = +r.s || 0; _ghost.d = +r.d || 0;
  return remainingAir(_ghost, td, v, H0);
}

// What the trick button would do this instant. state: ready | again | bar | rolling | late | null (no prompt).
export function trickPrompt(r, left, { touch = false, steer = 0 } = {}) {
  if (!r || !r.jump || r.crashed > 0 || r.autopilot) return null;
  const key = touch ? 'BRAKE' : 'X', need = AIR.TRICK_T + AIR.TRICK_MARGIN, cost = NITRO.TRICK_COST;
  if (r.tkDir) return { state: 'rolling', key, title: r.tkS ? 'FLAT SPIN' : 'BARREL ROLL', sub: 'let go of steer · land straight', side: r.tkDir };
  if ((r.tkN | 0) >= AIR.TRICK_MAX) return null;
  if (!(left >= need)) return r.tkN ? null : { state: 'late', key, title: 'TOO LOW FOR A TRICK', sub: 'hit the ramp faster', side: 0 };
  const side = Math.abs(steer) >= AIR.TRICK_STEER ? Math.sign(steer) : 0;
  const what = side ? 'BARREL ROLL ' + (side < 0 ? '◀' : '▶') : 'BARREL ROLL';
  if (!((+r.meter || 0) >= cost)) return { state: 'bar', key, title: 'NEED ' + Math.round(cost * 100) + '% BOOST', sub: 'earn bar to trick', side };
  const steerTxt = touch ? '‹ or ›' : '← or →';
  const sub = side ? 'tap now · then let go of steer to land straight' : steerTxt + ' as you tap = barrel roll · no steer = flat spin';
  return { state: r.tkN ? 'again' : 'ready', key, title: r.tkN ? 'AGAIN: DOUBLE' : what, sub, side };
}

// Copy for a landing reported by the sim ('land' racer event: { rolls, open, clean, amt, airT }).
export function landCopy(info, flat = false) {
  if (!info) return null;
  const rolls = info.rolls | 0, pct = Math.round((+info.amt || 0) * 100);
  if (info.open) return { tone: 'bad', title: 'MESSY LANDING', sub: 'finish the roll before you touch down' };
  if (!rolls) return info.clean && pct > 0 ? { tone: 'ok', title: '', sub: `CLEAN LANDING · +${pct}% BOOST` } : null;
  const name = rolls >= 2 ? 'DOUBLE ' + (flat ? 'SPIN' : 'ROLL') : flat ? 'FLAT SPIN' : 'BARREL ROLL';
  if (!info.clean) return { tone: 'bad', title: name, sub: 'crooked landing · no bonus' };
  if (pct <= 0) return { tone: 'ok', title: name + '!', sub: 'bonus once per ramp per lap' };
  return { tone: 'great', title: name + '!', sub: `+${pct}% BOOST · LANDING BURST` };
}

// Rooms (worker predictor): only the sim's earn text reaches the page. Same copy, amount from the sim's formula.
export function earnCopy(txt) {
  const rolls = txt === 'DOUBLE TRICK' ? 2 : txt === 'BARREL ROLL' || txt === 'FLAT SPIN' ? 1 : txt === 'CLEAN LANDING' ? 0 : -1;
  if (rolls < 0) return null;
  const info = { rolls, open: false, clean: true, amt: AIR.REWARD_LAND + AIR.REWARD_ROLL * rolls };
  const c = landCopy(info, txt === 'FLAT SPIN');
  if (c && rolls === 2) c.title = 'DOUBLE TRICK!';
  return c;
}

// One-time per browser session; storage failures (private mode) just show it once per page load.
let memHint = false;
export function takeSessionHint(storage) {
  try { if (storage) { if (storage.getItem(FEEL.HINT_KEY)) return false; storage.setItem(FEEL.HINT_KEY, '1'); return true; } } catch (e) { }
  if (memHint) return false; memHint = true; return true;
}
// Distance (m, along the main road) to the next lip ahead, or Infinity.
export function nextLipAhead(ramps, s, L) {
  let best = Infinity;
  for (const rp of ramps || []) { const d = ((rp.lip - s) % L + L) % L; if (d < best) best = d; }
  return best;
}
