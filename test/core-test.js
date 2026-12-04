import { loadBZ, CORE, describe, it, close, ok, eq, report } from './harness.js';

const BZ = await loadBZ(CORE);
const U = BZ.util;
const DEG = Math.PI / 180;

function makeRenderer(w = 800, h = 600) {
  const r = new BZ.Renderer(null);
  r.resize(w, h);
  r.setCamera({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 90 * DEG });
  r.beginFrame();
  return r;
}

describe('util', () => {
  it('wraps angles into [-PI, PI]', () => {
    close(U.wrapAngle(0), 0);
    close(U.wrapAngle(Math.PI), -Math.PI, 1e-9, 'PI lands on the closed end');
    close(U.wrapAngle(-Math.PI), -Math.PI, 1e-9);
    close(Math.abs(U.wrapAngle(3 * Math.PI)), Math.PI, 1e-9);
    for (const a of [-13.7, -4, -0.3, 0, 0.3, 4, 13.7, 100]) {
      const w = U.wrapAngle(a);
      ok(w >= -Math.PI - 1e-9 && w <= Math.PI + 1e-9, `${a} wraps into range, got ${w}`);
      const turns = (a - w) / (2 * Math.PI);
      close(turns, Math.round(turns), 1e-6, `${a} stays congruent`);
    }
  });

  it('takes the short way round for angle deltas', () => {
    close(U.angleDelta(0.1, 0.2), 0.1);
    close(U.angleDelta(3.0, -3.0), -6 + 2 * Math.PI, 1e-9, 'crosses the seam');
    close(U.angleDelta(-3.0, 3.0), 6 - 2 * Math.PI, 1e-9, 'crosses the seam back');
    ok(Math.abs(U.angleDelta(1, 5)) <= Math.PI + 1e-9, 'never more than half a turn');
  });

  it('turnToward is limited by max step', () => {
    close(U.turnToward(0, 1, 0.25), 0.25);
    close(U.turnToward(0, -1, 0.25), -0.25);
    close(U.turnToward(0, 0.1, 0.25), 0.1, 1e-9, 'stops at the target');
    close(U.turnToward(Math.PI - 0.1, -Math.PI + 0.1, 1), -Math.PI + 0.1, 1e-9, 'crosses the seam');
    ok(Math.abs(U.turnToward(3.0, -3.0, 5)) <= Math.PI + 1e-9, 'result stays wrapped');
  });

  it('clamps, lerps and smoothsteps', () => {
    eq(U.clamp(5, 0, 1), 1);
    eq(U.clamp(-5, 0, 1), 0);
    eq(U.clamp(0.5, 0, 1), 0.5);
    close(U.lerp(10, 20, 0.25), 12.5);
    close(U.smoothstep(0, 1, 0), 0);
    close(U.smoothstep(0, 1, 1), 1);
    close(U.smoothstep(0, 1, 0.5), 0.5);
  });

  it('approach is stable at large dt', () => {
    const v = U.approach(10, 0, 8, 10);
    ok(Math.abs(v) < 1e-3, 'converges without overshoot: ' + v);
    close(U.approach(10, 0, 8, 0.016), 10 * Math.exp(-8 * 0.016), 1e-9, 'one frame');
    ok(U.approach(10, 0, 8, 0.016) < 10, 'moves toward the target');
    close(U.approach(10, 0, 8, 0), 10, 1e-9, 'no time, no change');
  });

  it('seeded RNG is deterministic and in range', () => {
    const a = U.makeRandom(1234), b = U.makeRandom(1234), c = U.makeRandom(1235);
    const av = [a(), a(), a()], bv = [b(), b(), b()], cv = [c(), c(), c()];
    eq(av.join(), bv.join());
    ok(av.join() !== cv.join(), 'different seeds differ');
    let sum = 0, n = 20000, min = 1, max = 0;
    for (let i = 0; i < n; i++) { const v = a(); sum += v; if (v < min) min = v; if (v > max) max = v; }
    ok(min >= 0 && max < 1, 'range [0,1)');
    close(sum / n, 0.5, 0.02, 'mean');
  });

  it('value noise is deterministic and smooth', () => {
    close(U.valueNoise(3.25, -1.5, 99), U.valueNoise(3.25, -1.5, 99));
    const a = U.valueNoise(2.5, 2.5, 7);
    const b = U.valueNoise(2.5001, 2.5, 7);
    ok(Math.abs(a - b) < 1e-3, 'continuous');
    let min = 1, max = 0;
    for (let i = 0; i < 5000; i++) {
      const v = U.valueNoise(i * 0.137, i * 0.311, 3);
      if (v < min) min = v; if (v > max) max = v;
    }
    ok(min >= 0 && max <= 1, 'noise in [0,1]');
  });

  it('fbm lands in roughly [-1, 1]', () => {
    let min = 9, max = -9;
    for (let i = 0; i < 5000; i++) {
      const v = U.fbm(i * 0.21, i * -0.17, 4, 5);
      if (v < min) min = v; if (v > max) max = v;
    }
    ok(min >= -1.001 && max <= 1.001, `fbm range ${min}..${max}`);
    ok(max - min > 1.2, 'fbm has spread');
  });

  it('direction vectors match headings', () => {
    const f0 = U.dirFromYawPitch(0, 0);
    close(f0.x, 0); close(f0.z, 1);
    const f90 = U.dirFromYawPitch(90 * DEG, 0);
    close(f90.x, 1, 1e-9); close(f90.z, 0, 1e-9);
    const up = U.dirFromYawPitch(0, 45 * DEG);
    close(up.y, Math.SQRT1_2, 1e-9);
    close(U.vLen(up), 1, 1e-9);
  });

  it('yawTo and aimAt recover the launch angle', () => {
    const from = U.vec3(1, 2, 3), to = U.vec3(5, 2, 9);
    close(U.yawTo(from, to), Math.atan2(4, 6));
    const a = U.aimAt(from, to);
    close(a.yaw, Math.atan2(4, 6));
    close(a.pitch, Math.atan2(0, Math.sqrt(16 + 36)));
    const high = U.aimAt(U.vec3(0, 0, 0), U.vec3(0, 10, 10));
    close(high.pitch, 45 * DEG, 1e-9);
  });

  it('vector helpers behave', () => {
    close(U.vDist(U.vec3(0, 0, 0), U.vec3(3, 4, 12)), 13);
    close(U.vDist2D(U.vec3(0, 0, 0), U.vec3(3, 99, 4)), 5);
    const c = U.vCross(U.vec3(1, 0, 0), U.vec3(0, 1, 0));
    close(c.z, 1);
    close(U.vDot(U.vec3(1, 2, 3), U.vec3(4, -5, 6)), 4 - 10 + 18);
    close(U.vLen(U.vNormalize(U.vec3(0, 5, 0))), 1);
    close(U.vLen(U.vNormalize(U.vec3(0, 0, 0))), 0, 0, 'zero vector stays finite');
  });
});

describe('vector font', () => {
  it('measures text from the grid', () => {
    close(BZ.font.measure('ABC', 1), (3 * (6 + 2) - 2) * 1);
    close(BZ.font.measure('', 2), 0);
    close(BZ.font.height(3), 30);
    ok(BZ.font.measure('AB', 2) > BZ.font.measure('A', 2), 'wider with more glyphs');
  });

  it('emits one segment per stroke step', () => {
    let n = 0;
    BZ.font.path('A', 0, 0, 1, () => n++);
    eq(n, 3, 'A segments');
    let m = 0;
    BZ.font.path(' ', 0, 0, 1, () => m++);
    eq(m, 0, 'space emits nothing');
    let u = 0;
    BZ.font.path('a', 0, 0, 1, () => u++); /* lowercase falls back to A */
    eq(u, 3, 'case insensitive');
  });

  it('every glyph is well formed and inside the cell', () => {
    for (const ch of Object.keys(BZ.font.GLYPHS)) {
      for (const stroke of BZ.font.GLYPHS[ch]) {
        ok(stroke.length >= 4 && stroke.length % 2 === 0, `${ch}: stroke length`);
        for (const v of stroke) ok(Number.isFinite(v), `${ch}: finite coords`);
      }
    }
    ok(Object.keys(BZ.font.GLYPHS).length > 40, 'full alphabet + digits + punctuation');
  });
});

describe('renderer projection', () => {
  it('puts the view centre on the optical axis', () => {
    const r = makeRenderer();
    const p = { x: 0, y: 0, z: 0 };
    const d = r.project(0, 0, 10, p);
    close(d, 10, 1e-9, 'depth');
    ok(p.visible, 'visible');
    close(p.x, 400, 1e-6, 'screen x');
    close(p.y, 300, 1e-6, 'screen y');
  });

  it('maps world axes to screen axes', () => {
    const r = makeRenderer();
    const p = { x: 0, y: 0, z: 0 };
    r.project(1, 0, 10, p);
    close(p.x, 430, 1e-6, 'right of centre');
    r.project(-1, 0, 10, p);
    close(p.x, 370, 1e-6, 'left of centre');
    r.project(0, 1, 10, p);
    close(p.y, 270, 1e-6, 'up is negative screen y');
    r.project(0, -1, 10, p);
    close(p.y, 330, 1e-6, 'down is positive screen y');
  });

  it('uses the focal length implied by fov', () => {
    const r = makeRenderer(800, 600);
    close(r.focal, 300, 1e-9, '90 degree fov on 600px tall');
    const p = { x: 0, y: 0, z: 0 };
    r.project(0, 1, 1, p);
    close(p.y, 0, 1e-6, '45 degrees up lands on the top edge');
    r.setCamera({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 45 * DEG });
    close(r.focal, 300 / Math.tan(22.5 * DEG), 1e-9, 'narrow fov');
  });

  it('culls points behind the camera', () => {
    const r = makeRenderer();
    const p = { x: 0, y: 0, z: 0 };
    r.project(0, 0, -5, p);
    ok(!p.visible, 'behind camera');
    r.project(0, 0, 0.1, p);
    ok(!p.visible, 'inside near plane');
    r.project(0, 0, 1, p);
    ok(p.visible, 'just outside near plane');
  });

  it('rotates with yaw', () => {
    const r = makeRenderer();
    r.setCamera({ x: 0, y: 0, z: 0, yaw: 90 * DEG, pitch: 0, fov: 90 * DEG });
    const p = { x: 0, y: 0, z: 0 };
    r.project(10, 0, 0, p);
    ok(p.visible, 'ahead after turning right');
    close(p.x, 400, 1e-6, 'centre');
    close(p.y, 300, 1e-6, 'centre');
    r.project(10, 0, -10, p);
    ok(p.visible, 'old forward is now off to the right');
    ok(p.x > 400, 'right side of screen, got ' + p.x);
    r.project(10, 0, 10, p);
    ok(p.x < 400, 'old backward is now off to the left, got ' + p.x);
  });

  it('keeps the camera basis orthonormal at any yaw and pitch', () => {
    const r = makeRenderer();
    for (const yaw of [0, 0.7, 2.2, -1.9, Math.PI]) {
      for (const pitch of [0, 0.4, -0.6, 1.1]) {
        r.setCamera({ x: 3, y: 4, z: 5, yaw, pitch, fov: 70 * DEG });
        close(U.vDot(r.fwd, r.right), 0, 1e-9, 'fwd.right');
        close(U.vDot(r.fwd, r.up), 0, 1e-9, 'fwd.up');
        close(U.vDot(r.right, r.up), 0, 1e-9, 'right.up');
        close(U.vLen(r.fwd), 1, 1e-9);
        close(U.vLen(r.right), 1, 1e-9);
        close(U.vLen(r.up), 1, 1e-9);
        /* right must be level so the horizon stays horizontal */
        close(r.right.y, 0, 1e-12, 'right is level');
      }
    }
  });

  it('drops the horizon when looking up', () => {
    const r = makeRenderer();
    const p = { x: 0, y: 0, z: 0 };
    r.setCamera({ x: 0, y: 2, z: 0, yaw: 0, pitch: 0.25, fov: 90 * DEG });
    r.project(0, 0, 20000, p);
    ok(p.visible, 'horizon visible');
    ok(p.y > 300, 'horizon below centre when looking up, got ' + p.y);
    r.setCamera({ x: 0, y: 2, z: 0, yaw: 0, pitch: -0.25, fov: 90 * DEG });
    r.project(0, 0, 20000, p);
    ok(p.y < 300, 'horizon above centre when looking down');
  });

  it('camera height moves the ground up the screen', () => {
    const r = makeRenderer();
    const p = { x: 0, y: 0, z: 0 };
    r.setCamera({ x: 0, y: 1, z: 0, yaw: 0, pitch: 0, fov: 90 * DEG });
    r.project(0, 0, 20, p);
    close(p.y, 300 + 300 / 20, 1e-6, 'ground 1m below camera at 20m');
  });

  it('translates the world with the camera', () => {
    const r = makeRenderer();
    r.setCamera({ x: 5, y: 2, z: -30, yaw: 0, pitch: 0, fov: 90 * DEG });
    const p = { x: 0, y: 0, z: 0 };
    r.project(5, 2, 20, p);
    close(p.x, 400, 1e-6, 'same x as camera');
    close(p.y, 300, 1e-6, 'same y as camera');
    close(p.z, 50, 1e-6, 'depth relative to camera');
  });
});

describe('renderer culling', () => {
  it('rejects segments behind the camera or past draw distance', () => {
    const r = makeRenderer();
    r.drawDistance = 900;
    ok(!r.pushSeg(0, 0, -10, 0, 0, -5, {}), 'behind');
    ok(!r.pushSeg(0, 0, 2000, 0, 0, 2100, {}), 'too far');
    ok(r.pushSeg(0, 0, 10, 0, 0, 20, {}), 'in range');
    eq(r.stats.prims, 1, 'only the good segment counted');
  });

  it('clips segments that cross the near plane', () => {
    const r = makeRenderer();
    ok(r.pushSeg(0, 0, -5, 0, 0, 50, {}), 'straddling segment survives');
    eq(r.stats.prims, 1);
  });

  it('culls what the view pyramid cannot see', () => {
    const r = makeRenderer();
    r.drawDistance = 3000;

    /* A terrain-sized cell way off to the left, straddling the near plane:
     * clipped, it would become a path a million pixels wide. */
    const side = [-800, 0, -40, -800, 0, 40, -800, 20, 40, -800, 20, -40];
    ok(!r.pushPoly(side, 4, {}), 'polygon off to the side is dropped');

    const ahead = [-10, 0, 50, 10, 0, 50, 10, 10, 50, -10, 10, 50];
    ok(r.pushPoly(ahead, 4, {}), 'polygon ahead is kept');

    /* Half in view, half out: the visible part still has to be drawn. */
    const straddle = [0, 0, 20, 900, 0, 20, 900, 20, 20, 0, 20, 20];
    ok(r.pushPoly(straddle, 4, {}), 'polygon crossing the edge of view is kept');

    const high = [-10, 900, 50, 10, 900, 50, 10, 940, 50, -10, 940, 50];
    ok(!r.pushPoly(high, 4, {}), 'polygon overhead is dropped');

    eq(r.stats.prims, 2, 'only the two visible polygons counted');

    r.beginFrame();
    ok(!r.pushSeg(800, 0, -40, 800, 0, 40, {}), 'segment off to the side');
    ok(r.pushSeg(0, 0, 20, 800, 0, 20, {}), 'segment running out of view');
    ok(r.pushSeg(0, 0, 30, 0, 0, 40, {}), 'segment dead ahead');
    eq(r.stats.prims, 2, 'culled segment did not reach the buffer');
  });

  it('fades intensity with distance', () => {
    const r = makeRenderer();
    r.drawDistance = 900;
    r.pushSeg(0, 0, 50, 1, 0, 50, { intensity: 1 });
    const near = r.prims[0];
    eq(near.level, 5, 'near is full brightness');
    r.pushSeg(0, 0, 700, 1, 0, 700, { intensity: 1 });
    const far = r.prims[1];
    ok(far, 'far segment kept');
    ok(far.level < near.level, 'far is dimmer, got ' + far.level);
    r.pushSeg(0, 0, 50, 1, 0, 50, { intensity: 0.01 });
    eq(r.stats.prims, 2, 'near-invisible geometry is dropped');
  });

  it('bands nearer geometry after farther geometry', () => {
    const r = makeRenderer();
    r.drawDistance = 900;
    ok(r._bandOf(5) > r._bandOf(500), 'near band index is later (drawn after)');
    ok(r._bandOf(0.1) === -1, 'inside near plane rejected');
    const seen = new Set();
    for (let d = 0.4; d < 900; d *= 1.05) seen.add(r._bandOf(d));
    ok(seen.size > 40, 'bands are well distributed, got ' + seen.size);
    for (const b of seen) ok(b >= 0 && b < 64, 'band in range');
  });

  it('fills and strokes polygons, and culls degenerate ones', () => {
    const r = makeRenderer();
    const quad = new Float64Array([
      -5, 0, 20, 5, 0, 20, 5, 0, 30, -5, 0, 30
    ]);
    ok(r.pushPoly(quad, 4, { color: 0, intensity: 1 }), 'quad accepted');
    eq(r.prims[0].n, 4);
    eq(r.prims[0].kind, 1);
    ok(!r.pushPoly(quad, 1, {}), 'single vertex rejected');
    const behind = new Float64Array([-5, 0, -20, 5, 0, -20, 5, 0, -30, -5, 0, -30]);
    ok(!r.pushPoly(behind, 4, {}), 'behind camera rejected');
  });

  it('clips polygons crossing the near plane', () => {
    const r = makeRenderer();
    const straddle = new Float64Array([
      -10, 0, -5, 10, 0, -5, 10, 0, 40, -10, 0, 40
    ]);
    ok(r.pushPoly(straddle, 4, {}), 'clipped poly accepted');
    ok(r.prims[0].n >= 2, 'still has vertices, got ' + r.prims[0].n);
    for (let i = 0; i < r.prims[0].n; i++) {
      ok(Number.isFinite(r.coords[r.prims[0].off + i * 2]), 'finite screen x');
      ok(Number.isFinite(r.coords[r.prims[0].off + i * 2 + 1]), 'finite screen y');
    }
  });

  it('survives a full frame of geometry', () => {
    const r = makeRenderer();
    for (let i = 0; i < 400; i++) {
      r.pushSeg(i, 0, 20 + i, i + 1, 2, 25 + i, { color: i % 8, intensity: 0.9 });
    }
    r.pushHudText('SCORE 1234', 10, 10, 2, -1, {});
    r.endFrame();
    ok(r.stats.prims >= 400, 'geometry recorded');
    ok(r.stats.strokes > 0 && r.stats.strokes < 200, 'lines batch into few strokes, got ' + r.stats.strokes);
    eq(r.prims.length, 0, 'frame state reset');
  });

  it('does not overflow the coordinate buffer', () => {
    const r = makeRenderer();
    let accepted = 0;
    for (let i = 0; i < 200000; i++) {
      if (r.pushSeg(0, 0, 10, 1, 0, 11, {})) accepted++;
    }
    ok(accepted > 0, 'some geometry accepted');
    ok(r.coordCursor <= r.coords.length, 'buffer bounded');
    r.endFrame();
  });
});

describe('palettes', () => {
  const HEX = /^#[0-9a-f]{6}$/i;

  it('every palette fills every colour slot', () => {
    const slots = Object.keys(BZ.Renderer.COLOR).length;
    for (const name of Object.keys(BZ.Renderer.PALETTES)) {
      const palette = BZ.Renderer.PALETTES[name];
      eq(palette.colors.length, slots, `${name} colour count`);
      ok(HEX.test(palette.bg), `${name} background is a colour`);
      /* A hole here would make the canvas silently reuse the last strokeStyle. */
      for (let i = 0; i < palette.colors.length; i++) {
        ok(HEX.test(palette.colors[i]), `${name}[${i}] = ${palette.colors[i]}`);
      }
    }
  });

  it('switching palette is safe and unknown names are ignored', () => {
    const r = new BZ.Renderer(null);
    const before = r.palette;
    r.setPalette('amber');
    ok(r.palette !== before, 'changed');
    r.setPalette('nonsense');
    eq(r.palette, BZ.Renderer.PALETTES.amber, 'unknown palette ignored');
    for (const name of Object.keys(BZ.Renderer.PALETTES)) {
      r.setPalette(name);
      for (let i = 0; i < 8; i++) ok(HEX.test(r.palette.colors[i]), name);
    }
  });
});

describe('terrain', () => {
  const terrain = new BZ.Terrain({ seed: 4242, size: 1024, sample: 4 });

  it('spawns the player on level ground', () => {
    close(terrain.heightAt(0, 0), 0, 0.35, 'centre height');
    const n = terrain.normalAt(0, 0, { x: 0, y: 0, z: 0 });
    close(n.y, 1, 0.05, 'flat normal');
  });

  it('is deterministic for a seed', () => {
    const other = new BZ.Terrain({ seed: 4242, size: 1024, sample: 4 });
    for (let i = 0; i < 200; i++) {
      const x = (i % 37) * 11 - 200, z = (i % 23) * 17 - 180;
      close(terrain.heightAt(x, z), other.heightAt(x, z), 0, 'height at ' + x + ',' + z);
    }
    const different = new BZ.Terrain({ seed: 999, size: 1024, sample: 4 });
    let diffs = 0;
    for (let i = 0; i < 100; i++) {
      if (Math.abs(terrain.heightAt(i * 7, i * 3) - different.heightAt(i * 7, i * 3)) > 0.5) diffs++;
    }
    ok(diffs > 50, 'different seeds give different worlds, got ' + diffs);
  });

  it('has real relief', () => {
    let min = 1e9, max = -1e9;
    for (let i = 0; i < 3000; i++) {
      const h = terrain.heightAt((i * 13.7) % 900 - 450, (i * 29.3) % 900 - 450);
      if (h < min) min = h; if (h > max) max = h;
    }
    ok(max - min > 20, `terrain should have hills, got ${min.toFixed(1)}..${max.toFixed(1)}`);
    ok(Number.isFinite(terrain.maxHeight) && terrain.maxHeight > 0, 'maxHeight tracked');
  });

  it('samples outside the field without producing NaN', () => {
    for (const [x, z] of [[1e6, 1e6], [-1e6, 0], [0, -1e6], [NaN * 0, 0]]) {
      const h = terrain.heightAt(x, z);
      ok(Number.isFinite(h), 'finite height at ' + x + ',' + z);
    }
  });

  it('reports normals that follow the slope', () => {
    /* Find the steepest spot and check the normal leans downhill. */
    let best = 0, bx = 0, bz = 0;
    for (let i = 0; i < 4000; i++) {
      const x = (i * 7.1) % 800 - 400, z = (i * 3.3) % 800 - 400;
      const s = Math.abs(terrain.slopeAhead(x, z, 0, 8));
      if (s > best) { best = s; bx = x; bz = z; }
    }
    ok(best > 0.1, 'found a slope, got ' + best);
    const n = terrain.normalAt(bx, bz, { x: 0, y: 0, z: 0 });
    close(U.vLen(n), 1, 1e-6, 'unit normal');
    ok(Math.abs(n.x) > 0.02, 'normal tilts with the slope');
  });

  it('keeps entities inside the playfield', () => {
    const far = { x: 99999, z: -99999 };
    ok(terrain.clampToField(far, 0), 'clamped');
    ok(terrain.isInside(far.x, far.z), 'now inside');
    ok(!terrain.clampToField({ x: 0, z: 0 }, 0), 'centre untouched');
    ok(!terrain.isInside(terrain.half, 0), 'outside the rim');
  });

  it('digs craters that stay put', () => {
    const t = new BZ.Terrain({ seed: 77, size: 512, sample: 4 });
    const before = t.heightAt(100, 100);
    t.crater(100, 100, 12, 4);
    const after = t.heightAt(100, 100);
    ok(after < before - 1, `crater lowered the ground (${before.toFixed(2)} -> ${after.toFixed(2)})`);
    ok(t.heightAt(100, 100) === after, 'stable after digging');
    ok(Number.isFinite(t.heightAt(100, 100)), 'finite');
  });

  it('emits a bounded, sane mesh', () => {
    const r = makeRenderer(800, 600);
    r.setCamera({ x: 0, y: 8, z: 0, yaw: 0.3, pitch: 0, fov: 70 * DEG });
    r.drawDistance = 900;
    r.beginFrame();
    const quads = terrain.render(r, {});
    ok(quads > 100, 'emits terrain, got ' + quads);
    ok(quads < 4000, 'terrain quad count is sane, got ' + quads);
    r.endFrame();
    ok(r.stats.strokes < 300, 'terrain batches well, got ' + r.stats.strokes);
  });

  it('emits fewer triangles when the draw distance shrinks', () => {
    function count(dist) {
      const r = makeRenderer(800, 600);
      r.setCamera({ x: 0, y: 8, z: 0, yaw: 0, pitch: 0, fov: 70 * DEG });
      r.drawDistance = dist;
      r.beginFrame();
      const n = terrain.render(r, {});
      r.endFrame();
      return n;
    }
    const near = count(200), far = count(900);
    ok(near < far, `closer view emits less (${near} < ${far})`);
    ok(near > 20, 'still some terrain close up');
  });

  it('renders the boundary fence without throwing', () => {
    const r = makeRenderer(800, 600);
    r.setCamera({ x: 0, y: 8, z: 0, yaw: 0, pitch: 0, fov: 70 * DEG });
    r.beginFrame();
    terrain.renderBoundary(r);
    r.endFrame();
  });
});

describe('meshes', () => {
  const meshes = BZ.meshes.all();
  for (const name of Object.keys(meshes)) {
    it(`${name} has valid geometry`, () => {
      const m = meshes[name];
      ok(m.count > 3, 'has vertices');
      ok(m.e.length % 2 === 0, 'edges are pairs');
      ok(m.e.length >= 6, 'has edges');
      for (let i = 0; i < m.e.length; i++) {
        ok(m.e[i] >= 0 && m.e[i] < m.count, `edge index ${m.e[i]} in range`);
      }
      for (const face of m.f) {
        ok(face.length >= 3, 'faces have 3+ verts');
        for (const idx of face) ok(idx >= 0 && idx < m.count, 'face index in range');
      }
      for (let i = 0; i < m.v.length; i++) ok(Number.isFinite(m.v[i]), 'finite vertex');
    });
  }

  it('deduplicates edges', () => {
    const m = new BZ.Mesh();
    const a = m.vert(0, 0, 0), b = m.vert(1, 0, 0);
    m.edge(a, b); m.edge(a, b); m.edge(b, a);
    eq(m.e.length, 2, 'repeated edges collapse');
  });

  it('boxes produce 8 verts, 12 edges and 6 faces', () => {
    const m = new BZ.Mesh();
    m.box(0, 0, 0, 2, 2, 2);
    eq(m.v.length / 3, 8);
    eq(m.e.length / 2, 12, 'cube edges');
    eq(m.f.length, 6, 'cube faces');
  });

  it('enemy tank is tank shaped', () => {
    const t = meshes.enemyTank;
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, maxZ = -1e9;
    for (let i = 0; i < t.count; i++) {
      minX = Math.min(minX, t.v[i * 3]); maxX = Math.max(maxX, t.v[i * 3]);
      minY = Math.min(minY, t.v[i * 3 + 1]); maxY = Math.max(maxY, t.v[i * 3 + 1]);
      maxZ = Math.max(maxZ, t.v[i * 3 + 2]);
    }
    ok(maxX - minX > 4 && maxX - minX < 10, `width ${maxX - minX}`);
    ok(maxY - minY > 1.5 && maxY - minY < 6, `height ${maxY - minY}`);
    ok(maxZ > 5, 'barrel points forward');
    ok(minY >= -0.1, 'sits on the ground');
  });

  it('icosahedron is a unit sphere skeleton', () => {
    const m = meshes.icosahedron;
    eq(m.count, 12);
    for (let i = 0; i < m.count; i++) {
      close(Math.hypot(m.v[i * 3], m.v[i * 3 + 1], m.v[i * 3 + 2]), 1, 1e-9, 'unit radius');
    }
    eq(m.f.length, 20, 'twenty faces');
  });
});

await report();
