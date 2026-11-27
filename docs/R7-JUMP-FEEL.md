# R7 TEST: jump feel, barrel-roll discoverability, readable ramps

Client-only. `src/core`, `src/net`, `server/`, `package.json` and `wrangler.toml` are byte-identical to cc1be1a, so the
build id stays `1856339d8caf` and protocol stays 5: this build pairs with the currently deployed Worker. The sim, its
determinism and every airjump gate are unchanged (the trick trigger, cost and reward are the R6 ones).

## Jumps that look real (`src/client/airfeel.js`, hooks in `game.js`)
- Ground shadow + underglow pool stay on the road under an airborne car (they used to fly up and roll with the body).
  Both soften and spread with height; on a dark night road the neon pool is what makes height read.
- Suspension spring per car: body pops at the lip, squats toward the wheels at touchdown (wheels stay planted), one
  bounce, gone in ~0.4 s. Landing dust ring + hot sparks scale with the closing speed; own car adds a low slam and a
  neon ground ring (off in Battery quality).
- Body pitch in the air follows the flight path (nose up rising, down into the landing), bounded to 0.3 rad.
- Camera, authored ramps only (Kage / Legacy have none, so their camera is unchanged): chase height trails a rising
  car (up to 1.6 m Comfort) and a falling one (up to 1.1 m), then settles. Comfort (default): critically damped, no
  dip, no kick. Dynamic: small dip (<= 0.45 m) and recovery. Reduced motion: stiffest follow.

## Barrel rolls you can find
- Launch prompt, bottom centre (never over the car): the real key (`X`, touch `BRAKE`) and what it does right now:
  `BARREL ROLL`, `BARREL ROLL ▶/◀` while steering, `AGAIN: DOUBLE`, `NEED 10% BOOST`, `TOO LOW FOR A TRICK`, then
  `let go of steer · land straight` while rolling. Room left uses the sim's own integrator (rooms rebuild the flight
  from the view's h / vh).
- One-time `RAMP AHEAD` hint per browser session (sessionStorage `ng_r7_trick_hint`) on the first ramp approach.
- Controls sheet + pause card explain it. Old copy said "hold X + steer": holding steer from before the lip slides the
  car ~12 m at 100 m/s into the wall (jWall), so the landing was never clean and paid nothing. Copy now says tap.
- Reward: `BARREL ROLL!` / `FLAT SPIN!` / `DOUBLE TRICK!` + `+18% / +30% BOOST · LANDING BURST`, meter pop, fanfare,
  spark ring. Misses say why: `MESSY LANDING`, `crooked landing · no bonus`, `bonus once per ramp per lap`.
  Single player uses the exact `land` event; rooms use the earn / cp text the worker already forwards.

## Ramps you can read (`src/client/env/ramp-markers.js`)
Velocity, Casino, Summit, Shinrai only (same list as speed dressing). Per validated ramp: runway lights on both edges
for 150 m with a pulse running toward the lip, three big cyan chevrons further out, amber hazard stripes on the ramp
face with a bright lip edge, two 8 m hazard poles with blinking beacons, and a `▲ JUMP ▲` gate where nothing passes
overhead. One merged mesh + one sign mesh per map (<= 3.7k tris). Kage and Legacy: nothing added, geometry untouched.
Every redesigned map already had >= 1 trickable main-route jump at boost pace, so no ramp geometry changed.

## Tests
- `npm test` (adds `tests/unit/r7-airfeel.test.mjs`, 9 tests), `npm run test:net`.
- Browser: `NG_CHROME=/usr/bin/google-chrome node tests/e2e/r7-jump-feel.mjs` (screens + results in `/tmp/r7-jump`).
