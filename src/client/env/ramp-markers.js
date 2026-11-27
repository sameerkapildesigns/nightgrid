// R7 TEST ramp readability. Visual only: no physics, no shared simulation state, no track geometry change.
// On top of the R6 gold chevrons + lip bar (speed-dressing.js), every validated authored ramp gets:
//  - runway lights on both road edges for the last RUN metres before the lip, with a light pulse that runs toward
//    the lip (reads as "go here, fast" from far away and through fog);
//  - large floor chevrons spanning the lane further out, so the ramp is visible before the R6 chevrons are;
//  - a hazard-striped lip band (gold / dark) with a white-hot edge line, clearly different from the road;
//  - two tall pylons at the lip with blinking beacons, and (where nothing passes overhead) a JUMP gate.
// Only the four R5-redesigned circuits are marked (same list as speed dressing). Kage and Legacy get nothing.
// One merged mesh with one shader for everything except the gate sign (2 draw calls per map at most).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildRamps } from '../../core/airjump.js';
import { DRESS } from './speed-dressing.js';

export const RAMPMK = Object.freeze({
  RUN: 150, LIGHT_STEP: 6, BIG_CHEV: [150, 125, 100], STRIPES: 9, LIP_DEPTH: 1.6,
  PYLON_H: 8, GATE_AT: 85, GATE_H: 8.2, FREE_R: 26, FREE_Y: 22
});
const modL = (s, L) => ((s % L) + L) % L;

// Pure placement plan (main-path metres). Unit-tested in Node.
export function rampMarkerPlan(td) {
  const out = { ramps: [], lights: [], bigChevrons: [], lips: [], gates: [] };
  if (!td || !DRESS.MAPS.includes(td.key) || !td.MAIN) return out;
  const M = td.MAIN, L = M.L;
  for (const rp of buildRamps(td)) {
    out.ramps.push(rp.id); out.lips.push(rp.lip);
    for (let s = rp.lip - RAMPMK.RUN; s <= rp.lip - 4; s += RAMPMK.LIGHT_STEP) out.lights.push({ s: modL(s, L), dist: rp.lip - s });
    for (const a of RAMPMK.BIG_CHEV) out.bigChevrons.push({ s: modL(rp.lip - a, L), dist: a });
    const g = modL(rp.lip - RAMPMK.GATE_AT, L);
    if (clearAbove(M, g)) out.gates.push({ s: g, dist: RAMPMK.GATE_AT });
  }
  return out;
}
function clearAbove(M, s) {
  const i0 = Math.round(s / M.ds) % M.N, p = M.P[i0], own = Math.round(150 / M.ds);
  for (let j = 0; j < M.N; j += 3) {
    const d = Math.min(Math.abs(j - i0), M.N - Math.abs(j - i0)); if (d < own) continue;
    const q = M.P[j]; if (Math.hypot(q.x - p.x, q.z - p.z) < RAMPMK.FREE_R + M.W[j] && Math.abs(q.y - p.y) < RAMPMK.FREE_Y) return false;
  }
  return true;
}

function frame(M, s) {
  const f = modL(s, M.L) / M.ds; let i = Math.floor(f); const t = f - i; i %= M.N; const j = (i + 1) % M.N;
  const P = new THREE.Vector3().lerpVectors(M.P[i], M.P[j], t), T = new THREE.Vector3().lerpVectors(M.T[i], M.T[j], t).normalize();
  const U = new THREE.Vector3().lerpVectors(M.U[i], M.U[j], t).normalize(), R = new THREE.Vector3().crossVectors(T, U).normalize();
  return { P, T, U, R, W: M.W[i] };
}
const _m = new THREE.Matrix4(), _b = new THREE.Matrix4();
// kind: 0 steady, 1 pulse running toward the lip (by dist), 2 beacon blink
function part(g, F, d, h0, col, dist, kind, list, rotY = 0, dx = 0) {
  if (rotY) g.rotateY(rotY); if (dx) g.translate(dx, 0, 0);
  _b.makeBasis(F.R, F.U, F.T); _m.copy(_b).setPosition(F.P.clone().addScaledVector(F.R, d).addScaledVector(F.U, h0)); g.applyMatrix4(_m);
  const n = g.attributes.position.count, c = new Float32Array(n * 3), dv = new Float32Array(n), kv = new Float32Array(n);
  for (let k = 0; k < n; k++) { c[k * 3] = col[0]; c[k * 3 + 1] = col[1]; c[k * 3 + 2] = col[2]; dv[k] = dist; kv[k] = kind; }
  g.setAttribute('col', new THREE.BufferAttribute(c, 3)); g.setAttribute('dist', new THREE.BufferAttribute(dv, 1)); g.setAttribute('kind', new THREE.BufferAttribute(kv, 1));
  if (g.index) g = g.toNonIndexed();
  for (const k of ['normal', 'uv']) g.deleteAttribute(k);
  list.push(g);
}
const GOLD = [3.0, 1.75, 0.25], STRIPE = [0.9, 0.5, 0.05], HOT = [3.4, 3.1, 2.4], EDGE = [2.2, 2.0, 1.4], DARK = [0.05, 0.04, 0.06], CYAN = [0.4, 2.6, 3.2], FRAME = [0.07, 0.09, 0.13];

export function rampMarkerMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]), fog: true,
    vertexShader: `attribute vec3 col; attribute float dist; attribute float kind; varying vec3 vC; varying float vD; varying float vK; varying float vZ;
      void main(){ vC=col; vD=dist; vK=kind; vec4 mv=modelViewMatrix*vec4(position,1.0); vZ=-mv.z; gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `uniform float uTime; uniform vec3 fogColor; uniform float fogDensity; varying vec3 vC; varying float vD; varying float vK; varying float vZ;
      void main(){ float b=1.0;
        if(vK>0.5&&vK<1.5){ float p=fract(vD/45.0+uTime*1.25); b=0.4+2.1*smoothstep(0.72,1.0,p); }
        else if(vK>1.5){ b=0.35+1.9*step(0.45,fract(uTime*1.4)); }
        float f=1.0-exp(-fogDensity*fogDensity*vZ*vZ);
        gl_FragColor=vec4(mix(vC*b,fogColor,f*0.55),1.0); }`
  });
}

function signTex(THEMEcss) {
  if (typeof document === 'undefined') return null;   // Node tests: geometry only
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 128; const g = cv.getContext('2d');
  g.fillStyle = '#05060a'; g.fillRect(0, 0, 512, 128);
  g.strokeStyle = '#ffc23f'; g.lineWidth = 6; g.shadowColor = '#ffc23f'; g.shadowBlur = 18; g.strokeRect(8, 8, 496, 112);
  g.font = '900 italic 64px Orbitron, Rajdhani, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#ffd56a'; g.fillText('▲ JUMP ▲', 256, 56);
  g.shadowBlur = 8; g.shadowColor = THEMEcss || '#3fd8ff'; g.font = '700 22px Rajdhani, sans-serif'; g.fillStyle = '#bff4ff'; g.fillText('TRICK IN THE AIR', 256, 103);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

export function buildRampMarkers({ TD }, world) {
  const group = new THREE.Group(); group.name = 'ramp-markers';
  const plan = rampMarkerPlan(TD), M = TD && TD.MAIN, list = [];
  group.userData.rampMarkers = { ramps: plan.ramps.length, lights: plan.lights.length, bigChevrons: plan.bigChevrons.length, gates: plan.gates.length, meshes: 0, tris: 0 };
  if (!plan.ramps.length) { world.add(group); return group; }
  for (const L of plan.lights) {
    const F = frame(M, L.s);
    for (const sd of [-1, 1]) part(new THREE.BoxGeometry(0.55, 0.22, 1.7), F, sd * (F.W - 0.9), 0.12, GOLD, L.dist, 1, list);
  }
  for (const C of plan.bigChevrons) {
    const F = frame(M, C.s), arm = Math.min(9, F.W * 0.62);
    for (const sd of [-1, 1]) part(new THREE.BoxGeometry(0.9, 0.06, arm), F, 0, 0.06, CYAN, C.dist, 1, list, -sd * 0.62, sd * arm * 0.29);   // tip ahead: arrow points at the lip
  }
  for (const s of plan.lips) {
    // thin striped band on the ramp face just before the lip (never sticks up past the crest the camera looks over)
    const F = frame(M, s - RAMPMK.LIP_DEPTH / 2 - 0.1), w = 2 * F.W - 0.4, n = RAMPMK.STRIPES, sw = w / n;
    for (let k = 0; k < n; k++) part(new THREE.BoxGeometry(sw * 0.98, 0.04, RAMPMK.LIP_DEPTH), F, -w / 2 + sw * (k + 0.5), 0.05, k % 2 ? DARK : STRIPE, 0, 0, list, 0);
    part(new THREE.BoxGeometry(w, 0.05, 0.16), frame(M, s - 0.08), 0, 0.06, EDGE, 0, 0, list);   // bright edge line at the lip
    const P = frame(M, s);
    for (const sd of [-1, 1]) {   // hazard poles: glowing gold core with dark rings, blinking beacon on top
      const d = sd * (P.W + 1.2), H = RAMPMK.PYLON_H;
      part(new THREE.BoxGeometry(0.5, H, 0.5), P, d, H / 2, GOLD, 0, 0, list);
      for (let y = 0.9; y < H - 0.4; y += 1.1) part(new THREE.BoxGeometry(0.56, 0.45, 0.56), P, d, y, DARK, 0, 0, list);
      part(new THREE.BoxGeometry(1.15, 1.15, 1.15), P, d, H + 0.6, HOT, 0, 2, list);
    }
  }
  const signs = [];
  for (const G of plan.gates) {
    const F = frame(M, G.s), w = F.W + 2.2, H = RAMPMK.GATE_H;
    for (const sd of [-1, 1]) { part(new THREE.BoxGeometry(0.6, H, 0.6), F, sd * w, H / 2, FRAME, 0, 0, list); part(new THREE.BoxGeometry(0.18, H - 1, 0.66), F, sd * (w - 0.35), H / 2, GOLD, G.dist, 1, list); }
    part(new THREE.BoxGeometry(2 * w + 0.6, 0.5, 0.6), F, 0, H, FRAME, 0, 0, list);
    signs.push(F);
  }
  const geo = mergeGeometries(list, false); for (const g of list) g.dispose();
  const mat = rampMarkerMaterial(), mesh = new THREE.Mesh(geo, mat); mesh.name = 'ramp-markers-lights'; group.add(mesh);
  group.userData.mat = mat;
  let tris = geo.attributes.position.count / 3;
  if (signs.length) {
    const sg = [];
    for (const F of signs) {
      const g = new THREE.PlaneGeometry(9, 2.25); _b.makeBasis(F.R, F.U, F.T.clone().negate());   // faces the approaching car, text not mirrored
      _m.copy(_b).setPosition(F.P.clone().addScaledVector(F.U, RAMPMK.GATE_H - 1.75).addScaledVector(F.T, -0.35)); g.applyMatrix4(_m); sg.push(g);
    }
    const g2 = mergeGeometries(sg, false); for (const g of sg) g.dispose();
    const m2 = new THREE.MeshBasicMaterial({ map: signTex(), color: new THREE.Color(1.6, 1.6, 1.6), toneMapped: false });
    const sm = new THREE.Mesh(g2, m2); sm.name = 'ramp-markers-signs'; group.add(sm); tris += (g2.index ? g2.index.count : g2.attributes.position.count) / 3;
  }
  Object.assign(group.userData.rampMarkers, { meshes: group.children.length, tris: Math.round(tris) });
  world.add(group);
  return group;
}
export function updateRampMarkers(group, t) { const m = group && group.userData.mat; if (m) m.uniforms.uTime.value = t; }
