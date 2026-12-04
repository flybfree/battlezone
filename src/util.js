/* Battlezone - shared math and helper utilities.
 *
 * Coordinate system (right handed):
 *   +x = east/right, +y = up, +z = south/forward
 * Headings are measured in radians from +z toward +x (clockwise seen from above),
 * so a heading of 0 faces +z and a heading of PI/2 faces +x.
 */
(function (root) {
  'use strict';

  var BZ = root.BZ || (root.BZ = {});

  var TAU = Math.PI * 2;
  var DEG = Math.PI / 180;

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  /* Frame-rate independent exponential smoothing. `rate` is the fraction of the
   * remaining distance covered per second (e.g. 8 == ~63% in 1/8 s). */
  function approach(current, target, rate, dt) {
    return target + (current - target) * Math.exp(-rate * dt);
  }

  function smoothstep(edge0, edge1, x) {
    var t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  /* Wrap an angle into [-PI, PI]. */
  function wrapAngle(a) {
    a = (a + Math.PI) % TAU;
    if (a < 0) a += TAU;
    return a - Math.PI;
  }

  /* Shortest signed rotation from `a` to `b`. */
  function angleDelta(a, b) {
    return wrapAngle(b - a);
  }

  /* Rotate `a` toward `b` by at most `maxStep` radians. The result is wrapped so
   * headings never grow without bound. */
  function turnToward(a, b, maxStep) {
    var d = angleDelta(a, b);
    if (d > maxStep) d = maxStep;
    else if (d < -maxStep) d = -maxStep;
    return wrapAngle(a + d);
  }

  /* Deterministic 32 bit generator (mulberry32). Same seed -> same game. */
  function makeRandom(seed) {
    var state = (seed >>> 0) || 0x9e3779b9;
    return function random() {
      state = (state + 0x6d2b79f5) >>> 0;
      var t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randRange(rng, lo, hi) {
    return lo + (hi - lo) * rng();
  }

  function randInt(rng, lo, hi) {
    return Math.floor(lo + (hi - lo + 1) * rng());
  }

  function pick(rng, list) {
    return list[Math.floor(rng() * list.length)];
  }

  function chance(rng, p) {
    return rng() < p;
  }

  /* --- 3 component vectors, plain objects so they stay readable in a debugger --- */

  function vec3(x, y, z) {
    return { x: x || 0, y: y || 0, z: z || 0 };
  }

  function vLen(v) {
    return Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  }

  function vDist(a, b) {
    var dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  /* Ground plane distance, ignores height. */
  function vDist2D(a, b) {
    var dx = a.x - b.x, dz = a.z - b.z;
    return Math.sqrt(dx * dx + dz * dz);
  }

  function vNormalize(v) {
    var l = vLen(v);
    if (l < 1e-9) return vec3(0, 0, 0);
    return vec3(v.x / l, v.y / l, v.z / l);
  }

  function vCross(a, b) {
    return vec3(
      a.y * b.z - a.z * b.y,
      a.z * b.x - a.x * b.z,
      a.x * b.y - a.y * b.x
    );
  }

  function vDot(a, b) {
    return a.x * b.x + a.y * b.y + a.z * b.z;
  }

  /* Unit vector for a heading (yaw) and optional pitch. */
  function dirFromYawPitch(yaw, pitch) {
    var cp = Math.cos(pitch || 0);
    return vec3(Math.sin(yaw) * cp, Math.sin(pitch || 0), Math.cos(yaw) * cp);
  }

  /* Heading that points from `a` to `b` on the ground plane. */
  function yawTo(a, b) {
    return Math.atan2(b.x - a.x, b.z - a.z);
  }

  /* Full 3D aim angle from a to b: yaw plus the pitch needed to hit it. */
  function aimAt(from, to) {
    var dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
    var flat = Math.sqrt(dx * dx + dz * dz);
    return { yaw: Math.atan2(dx, dz), pitch: Math.atan2(dy, flat) };
  }

  /* Bilinear sample helper shared by the terrain and noise code. */
  function bilinear(v00, v10, v01, v11, tx, ty) {
    return lerp(lerp(v00, v10, tx), lerp(v01, v11, tx), ty);
  }

  /* Hash based value noise: no tables to allocate, stable across platforms. */
  function hash2(ix, iz, seed) {
    var h = Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iz, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h ^= h >>> 13;
    return (h >>> 0) / 4294967296;
  }

  function valueNoise(x, z, seed) {
    var x0 = Math.floor(x), z0 = Math.floor(z);
    var tx = x - x0, tz = z - z0;
    /* Smooth the cell coordinates so the grid is not visible. */
    var sx = tx * tx * (3 - 2 * tx);
    var sz = tz * tz * (3 - 2 * tz);
    return bilinear(
      hash2(x0, z0, seed),
      hash2(x0 + 1, z0, seed),
      hash2(x0, z0 + 1, seed),
      hash2(x0 + 1, z0 + 1, seed),
      sx, sz
    );
  }

  /* Fractal noise in roughly [-1, 1]. */
  function fbm(x, z, octaves, seed) {
    var sum = 0, amp = 1, freq = 1, norm = 0;
    for (var i = 0; i < octaves; i++) {
      sum += amp * (valueNoise(x * freq, z * freq, seed + i * 1013) * 2 - 1);
      norm += amp;
      amp *= 0.5;
      freq *= 2;
    }
    return sum / norm;
  }

  BZ.util = {
    TAU: TAU,
    DEG: DEG,
    clamp: clamp,
    lerp: lerp,
    approach: approach,
    smoothstep: smoothstep,
    wrapAngle: wrapAngle,
    angleDelta: angleDelta,
    turnToward: turnToward,
    makeRandom: makeRandom,
    randRange: randRange,
    randInt: randInt,
    pick: pick,
    chance: chance,
    vec3: vec3,
    vLen: vLen,
    vDist: vDist,
    vDist2D: vDist2D,
    vNormalize: vNormalize,
    vCross: vCross,
    vDot: vDot,
    dirFromYawPitch: dirFromYawPitch,
    yawTo: yawTo,
    aimAt: aimAt,
    bilinear: bilinear,
    hash2: hash2,
    valueNoise: valueNoise,
    fbm: fbm
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
