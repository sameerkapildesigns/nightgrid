// R6 TEST: speed dressing. Visual only: no physics, no shared simulation state, no change to any track geometry.
//  - arch gates over long, slow-feeling straights (close geometry passing overhead sells speed);
//  - glow-strip telegraphs on both road edges into and out of every inverted stretch (violet in, cyan out);
//  - gold chevrons and a lip bar before every authored ramp, so jumps read from far away.
// Only the R5-redesigned circuits (Velocity, Casino, Summit, Shinrai) are dressed; Kage and Legacy are left exactly as
// they are. The placement plan is a pure function of the track data (dressingPlan), unit-tested in Node.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const DRESS = Object.freeze({
  MAPS: ['velocity', 'casino', 'summit', 'drift'],
  ARCH_STEP: 65, ARCH_RUN: 180, ARCH_K: 1 / 300, ARCH_UPY: 0.97, ARCH_H: 8.5, ARCH_MAX: 36, START_CLEAR: 160, RAMP_CLEAR: 90,
  ARCH_FREE_R: 26, ARCH_FREE_Y: 22,   // no other road part inside this cylinder around an arch
  TELE_LEN: 170, TELE_STEP: 5, INV_UPY: -0.2,
  CHEV_LEN: 70, CHEV_STEP: 9
});
const modL = (s, L) => ((s % L) + L) % L;

// Pure placement plan: { arches: [s], teleIn: [s], teleOut: [s], chevrons: [s], lips: [s] } in main-path metres.
export function dressingPlan(td) {
  const out = { arches: [], teleIn: [], teleOut: [], gatesIn: [], gatesOut: [], chevrons: [], lips: [] };
  if (!td || !DRESS.MAPS.includes(td.key)) return out;
  const M = td.MAIN, N = M.N, ds = M.ds, L = M.L, S0 = 60;
  const zones = (td.rampZones || []).map(([a, b]) => [a - DRESS.RAMP_CLEAR, b + DRESS.RAMP_CLEAR]);
  const inZone = s => zones.some(([a, b]) => s >= a && s <= b);
  const good = i => Math.abs(M.KG[i]) < DRESS.ARCH_K && M.U[i].y > DRESS.ARCH_UPY && !(M.tag[i] & 1) && Math.abs(M.WL[i] - M.W[i]) < 0.01 && Math.abs(M.WR[i] - M.W[i]) < 0.01;
  // arch gates: runs of good stations at least ARCH_RUN long, one gate every ARCH_STEP inside the run (margins 30 m)
  let a = -1;
  const flush = b => {
    if (a < 0) return; const s0 = a * ds + 30, s1 = b * ds - 30;
    if (s1 - s0 >= DRESS.ARCH_RUN - 60) for (let s = s0; s <= s1 && out.arches.length < DRESS.ARCH_MAX; s += DRESS.ARCH_STEP) {
      if (inZone(s) || Math.min(modL(s - S0, L), modL(S0 - s, L)) < DRESS.START_CLEAR || Math.min(s, L - s) < 60) continue;
      if (clearAbove(M, s)) out.arches.push(s);
    }
    a = -1;
  };
  for (let i = 0; i < N; i++) { if (good(i)) { if (a < 0) a = i; } else flush(i); }
  flush(N);
  // inversion telegraphs: every inverted run gets strips over TELE_LEN before it starts and after it ends
  let inv = -1;
  for (let i = 0; i <= N; i++) {
    const on = i < N && M.U[i].y < DRESS.INV_UPY;
    if (on && inv < 0) inv = i;
    if (!on && inv >= 0) {
      const sa = inv * ds, sb = i * ds;
      for (let s = sa - DRESS.TELE_LEN; s < sa - 10; s += DRESS.TELE_STEP) out.teleIn.push(modL(s, L));
      for (let s = sb + 10; s < sb + DRESS.TELE_LEN; s += DRESS.TELE_STEP) out.teleOut.push(modL(s, L));
      out.gatesIn.push(modL(sa - DRESS.TELE_LEN, L), modL(sa - DRESS.TELE_LEN / 2, L)); out.gatesOut.push(modL(sb + DRESS.TELE_LEN / 2, L), modL(sb + DRESS.TELE_LEN, L));
      inv = -1;
    }
  }
  // ramp chevrons
  for (const rp of td.ramps || []) {
    out.lips.push(rp.lip);
    for (let s = rp.lip - DRESS.CHEV_LEN; s < rp.lip - 4; s += DRESS.CHEV_STEP) out.chevrons.push(s);
  }
  return out;
}
// No other part of the road inside the arch's clearance cylinder (excluding the arch's own +-150 m of road).
function clearAbove(M, s) {
  const i0 = Math.round(s / M.ds) % M.N, p = M.P[i0], own = Math.round(150 / M.ds);
  for (let j = 0; j < M.N; j += 3) {
    const d = Math.min(Math.abs(j - i0), M.N - Math.abs(j - i0)); if (d < own) continue;
    const q = M.P[j]; if (Math.hypot(q.x - p.x, q.z - p.z) < DRESS.ARCH_FREE_R + M.W[j] && Math.abs(q.y - p.y) < DRESS.ARCH_FREE_Y) return false;
  }
  return true;
}

const _m = new THREE.Matrix4(), _b = new THREE.Matrix4();
function frame(M, s) {
  const f = modL(s, M.L) / M.ds; let i = Math.floor(f); const t = f - i; i %= M.N; const j = (i + 1) % M.N;
  const P = new THREE.Vector3().lerpVectors(M.P[i], M.P[j], t), T = new THREE.Vector3().lerpVectors(M.T[i], M.T[j], t).normalize();
  const U = new THREE.Vector3().lerpVectors(M.U[i], M.U[j], t).normalize(), R = new THREE.Vector3().crossVectors(T, U).normalize();
  return { P, T, U, R, W: M.W[i] };
}
// box w (across R) x h (along U) x l (along T), centred at P + R*d + U*h0
function box(F, d, h0, w, h, l, list) {
  const g = new THREE.BoxGeometry(w, h, l);
  _b.makeBasis(F.R, F.U, F.T); _m.copy(_b).setPosition(F.P.clone().addScaledVector(F.R, d).addScaledVector(F.U, h0));
  g.applyMatrix4(_m); list.push(g);
}
export function buildSpeedDressing({ THEME, MAIN, TD }, world) {
  const group = new THREE.Group(); group.name = 'speed-dressing';
  const plan = dressingPlan(TD || { key: THEME && THEME.key, MAIN });
  const lists = { frame: [], neon: [], tin: [], tout: [], gold: [] };
  for (const s of plan.arches) {
    const F = frame(MAIN, s), w = F.W + 2.2, H = DRESS.ARCH_H;
    for (const sd of [-1, 1]) box(F, sd * w, H / 2, 0.9, H, 0.9, lists.frame);
    box(F, 0, H, 2 * w + 0.9, 0.8, 0.9, lists.frame);
    box(F, 0, H - 0.55, 2 * w - 0.6, 0.18, 0.25, lists.neon);
    for (const sd of [-1, 1]) box(F, sd * (w - 0.5), H / 2, 0.14, H - 1.2, 0.25, lists.neon);
  }
  for (const [arr, key] of [[plan.teleIn, 'tin'], [plan.teleOut, 'tout']]) for (const s of arr) {
    const F = frame(MAIN, s);
    for (const sd of [-1, 1]) box(F, sd * (F.W - 1.4), 0.12, 0.9, 0.22, DRESS.TELE_STEP * 0.6, lists[key]);   // bold dashed edge strips
  }
  for (const [arr, key] of [[plan.gatesIn, 'tin'], [plan.gatesOut, 'tout']]) for (const s of arr) {   // glowing gates over the twist entry / exit
    const F = frame(MAIN, s), w = F.W + 2.2, H = DRESS.ARCH_H;
    for (const sd of [-1, 1]) box(F, sd * w, H / 2, 0.5, H, 0.5, lists[key]);
    box(F, 0, H, 2 * w + 0.5, 0.45, 0.5, lists[key]);
  }
  for (const s of plan.chevrons) {
    const F = frame(MAIN, s);
    for (const sd of [-1, 1]) for (const k of [-1, 1]) {   // two V chevrons pointing along T
      const g = new THREE.BoxGeometry(0.45, 0.06, 4.2); g.rotateY(sd * 0.55); g.translate(sd * 1.4 + k * 4.5, 0, 0);
      _b.makeBasis(F.R, F.U, F.T); _m.copy(_b).setPosition(F.P.clone().addScaledVector(F.U, 0.05)); g.applyMatrix4(_m); lists.gold.push(g);
    }
  }
  for (const s of plan.lips) { const F = frame(MAIN, s); box(F, 0, 0.07, 2 * F.W - 0.6, 0.1, 0.7, lists.gold); }
  const C = (r, g, b) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), toneMapped: false });
  const mats = { frame: new THREE.MeshStandardMaterial({ color: 0x141a26, roughness: 0.6, metalness: 0.5 }), neon: C(0.6, 2.4, 3.2), tin: C(2.6, 0.5, 3.2), tout: C(0.4, 2.8, 3.0), gold: C(3.2, 1.9, 0.3) };
  let tris = 0;
  for (const [k, list] of Object.entries(lists)) {
    if (!list.length) continue;
    const g = mergeGeometries(list, false); for (const x of list) x.dispose();
    const mesh = new THREE.Mesh(g, mats[k]); mesh.name = 'speed-dressing-' + k; mesh.frustumCulled = true; group.add(mesh);
    tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
  }
  for (const [k, m] of Object.entries(mats)) if (!lists[k].length) m.dispose();
  group.userData.speedDressing = { arches: plan.arches.length, teleIn: plan.teleIn.length, teleOut: plan.teleOut.length, gates: plan.gatesIn.length + plan.gatesOut.length, chevrons: plan.chevrons.length, lips: plan.lips.length, meshes: group.children.length, tris };
  world.add(group);
  return group;
}
