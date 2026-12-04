/* ASCII preview: renders a frame headlessly and prints it as text.
 *
 *   deno run --allow-read tools/preview.js [--seed 7] [--wave 3] [--hud]
 *
 * There is no display here, so this is how the projection, the terrain grid
 * and the HUD layout get eyeballed. Brightness becomes a character.
 */
import { loadBZ } from '../test/harness.js';

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const W = 118;
const H = 44;
const RAMP = ' .:-=+*#%@';

const BZ = await loadBZ();
const game = new BZ.Game({ canvas: null, seed: Number(arg('seed', '7')) });
game.boot();
game.newGame(Number(arg('seed', '7')));

const wave = Number(arg('wave', '1'));
game.startWave(wave);
game.waveIntroTimer = 0;
game.player.invulnerable = 9999;

/* A cast of everything, arranged in front of the tank. */
const cast = [
  ['tank', 90, 40], ['tank', -70, 90], ['smartTank', 140, -60],
  ['saucer', 60, 170], ['jet', -180, 120], ['mine', 25, -18]
];
for (const [type, x, z] of cast) game.entities.spawn(game, type, x, z, {});
for (let i = 0; i < 40; i++) game.step(1 / 60);

/* Drive the render by hand so the frame is still in the buffers. */
const r = game.renderer;
const cam = game.player.camera;
r.drawDistance = 1000;
r.setCamera(cam);
r.beginFrame();
game.terrain.render(r, { intensity: 1 });
game.terrain.renderBoundary(r);
game.entities.render(r);
game.weapons.render(r);
game.effects.render(r);
game.player.render(r, game);
if (arg('hud', '1') !== '0') {
  game.hud.renderStatus(r, game);
  game.hud.renderRadar(r, game);
  game.hud.renderCrosshair(r, game);
}

const grid = new Float64Array(W * H);
const sx = W / r.width, sy = H / r.height;

function plot(x, y, v) {
  const gx = x * sx | 0, gy = y * sy | 0;
  if (gx < 0 || gy < 0 || gx >= W || gy >= H) return;
  grid[gy * W + gx] += v;
}

function line(x0, y0, x1, y1, v) {
  const dx = x1 - x0, dy = y1 - y0;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx) * sx, Math.abs(dy) * sy) * 1.6));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    plot(x0 + dx * t, y0 + dy * t, v);
  }
}

let drawn = 0;
function walk(list) {
  for (const p of list) {
    drawn++;
    const v = 0.2 + 0.8 * (p.level / 5);
    for (let i = 0; i < p.n - 1; i++) {
      line(r.coords[p.off + i * 2], r.coords[p.off + i * 2 + 1],
        r.coords[p.off + i * 2 + 2], r.coords[p.off + i * 2 + 3], v);
    }
    if (p.closed && p.n > 2) {
      line(r.coords[p.off + (p.n - 1) * 2], r.coords[p.off + (p.n - 1) * 2 + 1],
        r.coords[p.off], r.coords[p.off + 1], v);
    }
  }
}

for (const band of r.bands) for (const list of band.lines) walk(list);
walk(r.huds);

/* Density is additive then compressed, so a busy field does not saturate. */
let out = '';
for (let y = 0; y < H; y++) {
  let row = '';
  for (let x = 0; x < W; x++) {
    const v = Math.min(1, Math.log1p(grid[y * W + x]) / Math.log(4));
    row += RAMP[Math.min(RAMP.length - 1, Math.round(v * (RAMP.length - 1)))];
  }
  out += row.replace(/\s+$/, '') + '\n';
}

console.log(out);
console.log(`seed ${game.seed}  wave ${game.wave}  prims ${r.stats.prims}` +
  `  polylines ${drawn}  entities ${game.entities.aliveCount()}  camera ` +
  `yaw ${cam.yaw.toFixed(2)} pitch ${cam.pitch.toFixed(2)}`);
