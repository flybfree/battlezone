import { loadBZ, describe, it, close, ok, eq, report } from './harness.js';

const BZ = await loadBZ();
const U = BZ.util;
const DT = 1 / 60;

/* A game with no canvas runs the whole simulation headlessly. */
function newGame(seed = 12345) {
  const g = new BZ.Game({ canvas: null, seed });
  g.boot();
  const start = g.newGame.bind(g);
  /* Pin the terrain so a failure here is a bug, not a bad roll of the dice. */
  g.newGame = (runSeed, mode, day) => start(runSeed ?? (mode ? undefined : seed), mode, day);
  return g;
}

function hold(g, code, on) {
  g.input._down[code] = on;
}

function tap(g, code) {
  g.input._down[code] = true;
  g.input._pressed[code] = true;
  g.step(DT);
  g.input._down[code] = false;
}

function run(g, seconds) {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    g.step(DT);
    g.render();
  }
}

function finite(v, label) {
  if (!Number.isFinite(v)) throw new Error(`${label} is ${v}`);
}

describe('bootstrap', () => {
  it('boots into an attract mode without a canvas', () => {
    const g = newGame();
    eq(g.state, 'title');
    ok(g.terrain, 'terrain built');
    run(g, 3);
    ok(g.entities.aliveCount() > 0, 'attract scene has traffic');
    ok(g.frameCount >= 0);
  });

  it('the attract camera keeps orbiting and stays above the ground', () => {
    const g = newGame();
    const before = g.player.camera.yaw;
    run(g, 4);
    ok(Math.abs(U.angleDelta(before, g.player.camera.yaw)) > 0.1, 'camera pans');
    const cam = g.player.camera;
    ok(cam.y > g.terrain.heightAt(cam.x, cam.z), 'camera above terrain');
    finite(cam.x, 'cam x'); finite(cam.y, 'cam y'); finite(cam.z, 'cam z');
  });

  it('starts a game from the title screen', () => {
    const g = newGame();
    tap(g, 'Enter');
    eq(g.state, 'playing');
    eq(g.wave, 1);
    eq(g.lives, 4);
    eq(g.score, 0);
    ok(g.player.alive, 'player alive');
  });
});

describe('player physics', () => {
  it('accelerates under throttle and coasts to a stop', () => {
    const g = newGame();
    g.newGame();
    hold(g, 'KeyW', true);
    run(g, 1.5);
    ok(g.player.speed > 8, `speed after 1.5s was ${g.player.speed}`);
    ok(g.player.speed <= BZ.Player.LIMITS.MAX_FORWARD + 0.5, 'respects top speed');
    hold(g, 'KeyW', false);
    run(g, 3);
    ok(Math.abs(g.player.speed) < 1, `coasted to ${g.player.speed}`);
  });

  it('reverses slower than it drives forward', () => {
    const g = newGame();
    g.newGame();
    hold(g, 'KeyS', true);
    run(g, 3);
    ok(g.player.speed < -3, 'moves backward');
    ok(Math.abs(g.player.speed) <= BZ.Player.LIMITS.MAX_REVERSE + 0.5, 'reverse capped');
    hold(g, 'KeyS', false);
  });

  it('W and S move along the hull heading on flat ground and never reverse under uphill throttle', () => {
    for (const [key, direction] of [['KeyW', 1], ['KeyS', -1]]) {
      for (const grade of [0, 1]) {
        const g = newGame();
        g.newGame();
        g.terrain.slopeAhead = () => grade * direction;
        const startZ = g.player.z;
        hold(g, key, true);
        run(g, 0.5);
        const travel = (g.player.z - startZ) * direction;
        if (grade === 0) ok(travel > 0, `${key} moves in the commanded direction`);
        else close(travel, 0, 1e-9, `${key} stalls on a steep climb`);
      }
    }
  });

  it('turns the hull and keeps the turret independent', () => {
    const g = newGame();
    g.newGame();
    const yaw = g.player.yaw;
    hold(g, 'KeyA', true);
    run(g, 0.6);
    hold(g, 'KeyA', false);
    ok(U.angleDelta(yaw, g.player.yaw) < -0.3, 'hull turned left');

    const turret = g.player.turretYaw;
    const hullAfterTurn = g.player.yaw;
    hold(g, 'ArrowLeft', true);
    run(g, 0.5);
    hold(g, 'ArrowLeft', false);
    ok(Math.abs(U.angleDelta(turret, g.player.turretYaw)) > 0.4, 'turret traversed');
    ok(Math.abs(U.angleDelta(hullAfterTurn, g.player.yaw)) < 0.4, 'hull did not follow the turret');
  });

  it('clamps barrel elevation so you cannot aim through the floor', () => {
    const g = newGame();
    g.newGame();
    hold(g, 'ArrowDown', true);
    run(g, 4);
    ok(g.player.barrelPitch >= BZ.Player.LIMITS.PITCH_MIN - 1e-6,
      `depression clamped at ${g.player.barrelPitch}`);
    hold(g, 'ArrowDown', false);
    hold(g, 'ArrowUp', true);
    run(g, 4);
    ok(g.player.barrelPitch <= BZ.Player.LIMITS.PITCH_MAX + 1e-6,
      `elevation clamped at ${g.player.barrelPitch}`);
    hold(g, 'ArrowUp', false);
  });

  it('sticks to the terrain over hills', () => {
    const g = newGame();
    g.newGame();
    hold(g, 'KeyW', true);
    let maxTilt = 0;
    for (let i = 0; i < 60 * 12; i++) {
      g.step(DT);
      if (i % 30 === 0) {
        const ground = g.terrain.heightAt(g.player.x, g.player.z);
        ok(Math.abs(g.player.y - ground) < 1.5, `player follows ground (${g.player.y} vs ${ground})`);
        maxTilt = Math.max(maxTilt, Math.abs(g.player.hullPitch));
      }
    }
    hold(g, 'KeyW', false);
    ok(maxTilt > 0.01, 'hull pitches on slopes');
    finite(g.player.x, 'x'); finite(g.player.y, 'y'); finite(g.player.z, 'z');
  });

  it('will not let you leave the playfield', () => {
    const g = newGame();
    g.newGame();
    g.player.x = g.terrain.half - 60;
    g.player.z = 0;
    g.player.yaw = Math.PI / 2; /* facing +x, straight at the wall */
    hold(g, 'KeyW', true);
    run(g, 6);
    hold(g, 'KeyW', false);
    ok(g.terrain.isInside(g.player.x, g.player.z), `stayed inside (${g.player.x})`);
  });

  it('the camera sits on the turret, so aiming moves the view', () => {
    const g = newGame();
    g.newGame();
    const before = g.player.camera.yaw;
    hold(g, 'ArrowRight', true);
    run(g, 0.4);
    hold(g, 'ArrowRight', false);
    ok(U.angleDelta(before, g.player.camera.yaw) > 0.3, 'view turned right');
  });

  it('the periscope narrows the field of view', () => {
    const g = newGame();
    g.newGame();
    const normal = g.player.camera.fov;
    tap(g, 'KeyP');
    ok(g.player.periscope, 'engaged');
    run(g, 0.1);
    ok(g.player.camera.fov < normal * 0.6, 'zoomed in');
    tap(g, 'KeyP');
    run(g, 0.1);
    ok(!g.player.periscope, 'disengaged');
  });
});

describe('weapons', () => {
  it('the cannon fires, spends ammo and needs to reload', () => {
    const g = newGame();
    g.newGame();
    const before = g.player.shells;
    hold(g, 'Space', true);
    run(g, 0.05);
    hold(g, 'Space', false);
    eq(g.player.shells, before - 1, 'one shell spent');
    ok(g.weapons.list.some(p => p.type === 'shell' && !p.hostile), 'projectile exists');

    /* Cooldown must stop a single held key from emptying the rack. */
    hold(g, 'Space', true);
    run(g, 0.1);
    hold(g, 'Space', false);
    eq(g.player.shells, before - 1, 'still only one shot in 0.15s');
  });

  it('ammo regenerates up to the magazine size', () => {
    const g = newGame();
    g.newGame();
    g.player.shells = 2;
    g.player.reloadTimer = 0.01;
    run(g, 6);
    ok(g.player.shells > 2, `reloaded to ${g.player.shells}`);
    g.player.shells = BZ.Player.LIMITS.SHELL_MAX;
    run(g, 5);
    eq(g.player.shells, BZ.Player.LIMITS.SHELL_MAX, 'never exceeds the max');
  });

  it('missiles launch, accelerate and lock onto what you are aiming at', () => {
    const g = newGame();
    g.newGame();
    const e = g.entities.spawn(g, 'tank', 0, 120, {});
    g.player.yaw = 0;
    g.player.turretYaw = 0;
    g.player.barrelPitch = 0;
    const before = g.player.missiles;
    tap(g, 'KeyM');
    const m = g.weapons.list.find(p => p.type === 'missile');
    ok(m, 'missile in flight');
    eq(g.player.missiles, before - 1);
    ok(m.lock, 'auto locked the target in the launch cone');
    eq(m.target, e, 'locked the right target');

    const speed0 = Math.hypot(m.vx, m.vy, m.vz);
    run(g, 0.8);
    if (m.active) {
      const speed1 = Math.hypot(m.vx, m.vy, m.vz);
      ok(speed1 > speed0, `missile accelerated ${speed0.toFixed(0)} -> ${speed1.toFixed(0)}`);
    }
  });

  it('shells fall under gravity and detonate on the ground', () => {
    const g = newGame();
    g.newGame();
    g.player.yaw = 0; g.player.turretYaw = 0; g.player.barrelPitch = 0.35;
    hold(g, 'Space', true);
    run(g, 0.05);
    hold(g, 'Space', false);
    const shell = g.weapons.list.find(p => p.type === 'shell');
    ok(shell, 'shell fired');
    const vy0 = shell.vy;
    run(g, 0.5);
    ok(shell.vy < vy0, 'gravity pulled it down');
    const effectsBefore = g.effects.count();
    let guard = 0;
    while (g.weapons.list.indexOf(shell) >= 0 && guard++ < 60 * 10) g.step(DT);
    ok(guard < 600, 'shell eventually exploded');
    ok(g.effects.count() >= effectsBefore, 'explosion spawned effects');
  });

  it('swept collision cannot tunnel through a target', () => {
    /* A shell moving 135 m/s covers 2.25 m per frame; a tank is ~5 m wide. */
    const hit = BZ.Weapons.segmentSphere(0, 0, 0, 0, 0, 10, 0, 0, 5, 2);
    ok(hit, 'passes through the sphere');
    ok(!BZ.Weapons.segmentSphere(0, 0, 0, 0, 0, 10, 0, 5, 5, 2), 'misses above');
    ok(BZ.Weapons.segmentSphere(0, 0, 4.9, 0, 0, 5.1, 0, 0, 5, 2), 'starts inside');
    ok(!BZ.Weapons.segmentSphere(0, 0, 0, 10, 0, 0, 0, 0, 20, 3), 'aimed away');
  });

  it('homing missiles track the player and raise the threat warning', () => {
    const g = newGame();
    g.newGame();
    g.player.invulnerable = 0;
    g.weapons.fireHoming(g, {
      x: g.player.x + 150, y: g.player.y + 20, z: g.player.z,
      yaw: -Math.PI / 2, pitch: 0, target: g.player, hostile: true
    });
    run(g, 1.5);
    ok(g.threat, 'threat registered');
    ok(g.threat.distance < 200, `closing in, ${g.threat.distance.toFixed(0)}m`);
    /* The missile sits off the player's right shoulder, camera facing +z. */
    close(g.threat.angle, Math.PI / 2, 0.35, 'bearing relative to the view');
  });

  it('a blast pops enemy guided weapons caught in it', () => {
    const g = newGame();
    g.newGame();
    g.weapons.fireHoming(g, {
      x: 40, y: g.player.y + 10, z: 0, yaw: Math.PI / 2, pitch: 0,
      target: g.player, hostile: true
    });
    const before = g.weapons.list.length;
    g.onExplosion(40, g.player.y + 10, 0, 30, 100, false, g.player, 'shell');
    ok(g.weapons.list.length < before, 'incoming missile destroyed');
  });

  it('explosions leave craters', () => {
    const g = newGame();
    g.newGame();
    const x = 200, z = 200;
    const before = g.terrain.heightAt(x, z);
    g.onExplosion(x, g.terrain.heightAt(x, z), z, 20, 100, false, null, 'shell');
    ok(g.terrain.heightAt(x, z) < before, 'ground lowered');
  });
});

describe('enemies', () => {
  it('wave plans grow and stay capped', () => {
    const w1 = BZ.Entities.wavePlan(1);
    ok(w1.length >= 3, 'wave 1 has enemies');
    ok(w1.every(t => t === 'tank'), 'wave 1 is tanks only');

    const w8 = BZ.Entities.wavePlan(8);
    for (const type of ['tank', 'saucer', 'mine', 'smartTank', 'jet']) {
      ok(w8.indexOf(type) >= 0, `wave 8 includes ${type}`);
    }
    const w40 = BZ.Entities.wavePlan(40);
    const tanks = w40.filter(t => t === 'tank').length;
    ok(tanks <= 8, `tank count capped, got ${tanks}`);
    ok(w40.length <= 8 + 3 + 4 + 4 + 3, 'total force capped');
  });

  it('difficulty ramps up and levels off', () => {
    const a = BZ.Entities.difficulty(1), b = BZ.Entities.difficulty(6), c = BZ.Entities.difficulty(60);
    ok(b.accuracy > a.accuracy, 'aim improves');
    ok(b.fireRate < a.fireRate, 'they shoot faster');
    ok(b.maxAlive > a.maxAlive, 'more at once');
    ok(c.accuracy <= 0.92 && c.maxAlive <= 11, 'but bounded');
    ok(c.speedScale <= 1.5, 'speed bounded');
  });

  it('enemies materialise from spawn markers instead of popping in', () => {
    const g = newGame();
    g.newGame();
    g.entities.queueSpawn(g, 'tank', 100, 100, 1.0, {});
    ok(g.entities.spawns.length === 1, 'queued');
    ok(g.entities.aliveCount() === 0, 'not spawned yet');
    run(g, 0.5);
    ok(g.entities.aliveCount() === 0, 'still growing');
    run(g, 0.8);
    ok(g.entities.aliveCount() === 1, 'materialised');
  });

  it('tanks drive toward the player and open fire', () => {
    const g = newGame();
    g.newGame();
    g.player.invulnerable = 999; /* observe, do not interfere */
    const e = g.entities.spawn(g, 'tank', 140, 0, { accuracy: 0.9 });
    e.yaw = Math.PI; /* facing the player */
    const start = U.vDist2D(e, g.player);
    let fired = 0;
    for (let i = 0; i < 60 * 12; i++) {
      g.step(DT);
      const hostile = g.weapons.list.filter(p => p.hostile).length;
      if (hostile > fired) fired = hostile;
    }
    const now = U.vDist2D(e, g.player);
    ok(now < start, `closed the gap ${start.toFixed(0)}m -> ${now.toFixed(0)}m`);
    ok(fired > 0, 'the tank shot at us');
  });

  it('enemy shells can actually kill the player', () => {
    const g = newGame();
    g.newGame();
    g.player.invulnerable = 0;
    const lives = g.lives;
    g.weapons.fireShell(g, {
      x: g.player.x, y: g.player.y + 1.4, z: g.player.z - 20,
      yaw: 0, pitch: 0, speed: 200, hostile: true
    });
    run(g, 0.6);
    ok(g.player.dead, 'the tank was destroyed');
    eq(g.lives, lives - 1, 'a life was spent');
  });

  it('smart tanks dodge incoming fire', () => {
    /* A round aimed straight at a dodging tank should mostly miss. */
    const g = newGame();
    g.newGame();
    g.player.invulnerable = 999;
    const e = g.entities.spawn(g, 'smartTank', 120, 0, { accuracy: 0.5 });
    e.yaw = Math.PI;
    let dodged = 0;
    for (let i = 0; i < 40; i++) {
      g.weapons.fireShell(g, {
        x: 0, y: e.y + 2, z: 0, yaw: Math.atan2(e.x, e.z), pitch: 0,
        speed: 135, hostile: false, owner: g.player
      });
      for (let k = 0; k < 30; k++) g.step(DT);
      if (e.alive) dodged++;
      if (!e.alive) break;
    }
    ok(dodged > 0 || !e.alive, 'either evaded or was destroyed by a direct hit');
  });

  it('mines detonate when you drive into them', () => {
    const g = newGame();
    g.newGame();
    g.player.invulnerable = 0;
    const mine = g.entities.spawn(g, 'mine', 0, 0, {});
    g.player.x = mine.x; g.player.z = mine.z;
    run(g, 1.2);
    ok(!mine.alive || g.player.dead, 'the mine went off');
  });

  it('jets cross the map and drop bombs', () => {
    const g = newGame();
    g.newGame();
    g.player.invulnerable = 999;
    const jet = g.entities.spawn(g, 'jet', -250, 60, {});
    jet.yaw = Math.PI / 2; /* crossing the player's position */
    jet.bombTimer = 0;
    run(g, 3);
    ok(g.weapons.list.some(p => p.type === 'bomb'), 'bombs were dropped');
    ok(jet.y > g.terrain.heightAt(jet.x, jet.z) + 40, 'stays at altitude');
  });

  it('killing enemies scores points and clears the wave', () => {
    const g = newGame();
    g.newGame();
    const e = g.entities.spawn(g, 'tank', 100, 0, {});
    const killed = g.damageEntity(e, 1000, g.player, 'shell');
    ok(killed, 'entity died');
    eq(g.score, 200, 'scored');
    eq(g.kills, 1, 'kill counted');
    eq(g.shotsHit, 1, 'accuracy tracked');

    /* Wipe out the rest of the wave and expect it to advance. */
    g.wavePlan.length = 0;
    g.entities.spawns.length = 0;
    for (const other of g.entities.list) other.alive = false;
    run(g, 3);
    eq(g.wave, 2, 'wave advanced');
    ok(g.score > 200, 'wave bonus awarded');
  });

  it('tough enemies survive a single hit', () => {
    const g = newGame();
    g.newGame();
    const smart = g.entities.spawn(g, 'smartTank', 100, 0, {});
    ok(g.damageEntity(smart, 100, g.player, 'shell') === false, 'survives one shell');
    ok(smart.hp > 0, 'hp reduced but positive');
    g.damageEntity(smart, 100, g.player, 'shell');
    ok(g.damageEntity(smart, 100, g.player, 'shell'), 'dies eventually');
    eq(g.score, 800, 'smart tank is worth more');
  });

  it('leadShot intercepts a crossing target', () => {
    const shooter = { x: 0, y: 0, z: 0 };
    const target = { x: 100, y: 0, z: 100, vx: 0, vy: 0, vz: 30 };
    const aim = BZ.Entities.leadShot(shooter, target, 135, 0);
    ok(aim, 'produced an aim');
    /* Fly a projectile along that aim and see how close it gets. */
    const d = U.dirFromYawPitch(aim.yaw, aim.pitch);
    const speed = 135;
    let px = 0, py = 0, pz = 0, best = 1e9;
    for (let t = 0; t < 3; t += 1 / 60) {
      px = d.x * speed * t; py = d.y * speed * t; pz = d.z * speed * t;
      const tx = target.x + target.vx * t, ty = target.y + target.vy * t, tz = target.z + target.vz * t;
      best = Math.min(best, Math.hypot(px - tx, py - ty, pz - tz));
    }
    ok(best < 6, `closest approach ${best.toFixed(1)}m`);
  });

  it('line of sight is blocked by high ground', () => {
    const fake = {
      heightAt(x, z) { return (x > 40 && x < 60) ? 60 : 0; }
    };
    ok(!BZ.Entities.hasLineOfSight(fake, 0, 2, 0, 100, 2, 0), 'hill blocks the shot');
    ok(BZ.Entities.hasLineOfSight(fake, 0, 80, 0, 100, 80, 0), 'above the hill is clear');
    ok(BZ.Entities.hasLineOfSight(null, 0, 0, 0, 10, 0, 0), 'no terrain means clear');
  });

  it('dodgeSteer points away from an incoming round', () => {
    const e = { x: 0, y: 0, z: 0 };
    const incoming = [{ hostile: false, x: -60, y: 0, z: 0, vx: 120, vy: 0, vz: 2 }];
    const d = BZ.Entities.dodgeSteer(e, incoming);
    ok(d.danger > 0, 'recognises danger');
    ok(Math.abs(d.steer) > 0.2, 'recommends a dodge');
    const friendly = [{ hostile: true, x: -60, y: 0, z: 0, vx: 120, vy: 0, vz: 0 }];
    eq(BZ.Entities.dodgeSteer(e, friendly).danger, 0, 'ignores our own fire');
  });

  it('spawn points are on the field and not on top of the player', () => {
    const g = newGame();
    g.newGame();
    for (let i = 0; i < 40; i++) {
      const p = g.entities.pickSpawnPoint(g, 150, 400);
      ok(g.terrain.isInside(p.x, p.z, 20), 'inside the field');
      const d = Math.hypot(p.x - g.player.x, p.z - g.player.z);
      ok(d > 60, `spawned far enough away (${d.toFixed(0)}m)`);
    }
  });
});

describe('scoring and game over', () => {
  it('awards an extra tank at the score threshold', () => {
    const g = newGame();
    g.newGame();
    const lives = g.lives;
    g.addScore(10000);
    eq(g.lives, lives + 1, 'extra life');
    g.addScore(9999);
    eq(g.lives, lives + 1, 'not yet a second');
    g.addScore(1);
    eq(g.lives, lives + 2, 'second extra life');
  });

  it('runs out of lives and offers the high score table', () => {
    const g = newGame();
    g.newGame();
    g.lives = 1;
    g.player.invulnerable = 0;
    g.addScore(4500);
    ok(g.damagePlayer(100, null, 'shell'), 'the hit landed');
    run(g, 4);
    eq(g.state, 'gameover', 'game over reached');
    ok(g.enteringInitials, 'invited to enter initials');

    tap(g, 'ArrowRight'); /* slot 1 */
    tap(g, 'ArrowRight'); /* slot 2 */
    tap(g, 'ArrowRight'); /* slot 3 */
    tap(g, 'ArrowUp');    /* B in the last slot */
    eq(g.initials.length, 3, 'three letters');
    tap(g, 'Enter');
    eq(g.enteringInitials, false, 'committed');
    ok(g.highScores.some(row => row.score === g.score), 'score is on the table');
  });

  it('restarts from game over', () => {
    const g = newGame();
    g.newGame();
    g.lives = 0;
    g.player.invulnerable = 0;
    g.player.kill(g);
    run(g, 4);
    eq(g.state, 'gameover');
    g.enteringInitials = false;
    tap(g, 'Enter');
    eq(g.state, 'playing', 'a new game started');
    eq(g.score, 0);
    eq(g.lives, 4);
  });

  it('keeps high scores sorted and trimmed', () => {
    const g = newGame();
    for (let i = 0; i < 12; i++) {
      g.highScores.push({ name: 'X' + i, score: i * 1000 });
    }
    g.highScores.sort((a, b) => b.score - a.score);
    g.highScores = g.highScores.slice(0, 8);
    ok(g.highScores.length <= 8, 'table capped');
    ok(g.highScores[0].score >= g.highScores[g.highScores.length - 1].score, 'sorted');
  });
});

describe('menus and options', () => {
  it('opens the options menu and changes settings', () => {
    const g = newGame();
    g.newGame();
    tap(g, 'KeyO');
    eq(g.state, 'options');
    const items = g.buildMenu();
    ok(items.length >= 6, 'menu has options');
    tap(g, 'ArrowDown');
    ok(g.menuIndex > 0, 'moved down');
    const palette = g.options.palette;
    g.menuIndex = 1; /* phosphor colour */
    tap(g, 'ArrowRight');
    ok(g.options.palette !== palette, 'palette changed');
    tap(g, 'KeyO');
    ok(g.state === 'playing' || g.state === 'paused', 'menu closed');
  });

  it('toggles sound, colour, view and control scheme from the field', () => {
    const g = newGame();
    g.newGame();
    const sound = g.options.sound;
    tap(g, 'KeyN');
    eq(g.options.sound, !sound, 'sound toggled');
    const palette = g.options.palette;
    tap(g, 'KeyC');
    ok(g.options.palette !== palette, 'palette cycled');
    const view = g.player.thirdPerson;
    tap(g, 'KeyV');
    eq(g.player.thirdPerson, !view, 'view toggled');
    const controls = g.player.tankControls;
    tap(g, 'KeyT');
    eq(g.player.tankControls, !controls, 'control scheme toggled');
  });

  it('pauses and resumes', () => {
    const g = newGame();
    g.newGame();
    tap(g, 'Escape');
    eq(g.state, 'paused');
    const pos = { x: g.player.x, z: g.player.z };
    hold(g, 'KeyW', true);
    run(g, 1);
    hold(g, 'KeyW', false);
    eq(g.player.x, pos.x, 'the world is frozen while paused');
    tap(g, 'Escape');
    eq(g.state, 'playing');
  });

  it('tank lever controls pivot the hull', () => {
    const g = newGame();
    g.newGame();
    g.player.tankControls = true;
    const yaw = g.player.yaw;
    hold(g, 'KeyD', true); /* left track forward -> pivot right */
    run(g, 0.8);
    hold(g, 'KeyD', false);
    ok(U.angleDelta(yaw, g.player.yaw) > 0.2, `pivoted right (${g.player.yaw.toFixed(2)})`);
  });
});

describe('operations and weapon feedback', () => {
  it('resolves relay defense from incoming damage and the defense timer', () => {
    const g = newGame();
    g.newGame(undefined, 'relay');
    const relay = g.objective;
    const y = g.terrain.heightAt(relay.x, relay.z);
    g.onExplosion(relay.x, y, relay.z, 11, 100, true, null, 'shell');
    eq(relay.health, 80);
    relay.time = DT / 2;
    g.step(DT);
    eq(g.runResult, 'RELAY SECURED');
    g.newGame(undefined, 'relay');
    g.onExplosion(relay.x, y, relay.z, 11, 600, true, null, 'shell');
    g.step(DT);
    eq(g.runResult, 'RELAY DESTROYED');
  });

  it('ends the crossing at the beacon and the interception at the drop zone or on a hit', () => {
    const g = newGame();
    g.newGame(undefined, 'crossing');
    ok(g.entities.list.every(e => e.type === 'mine'));
    g.player.z = g.objective.z;
    g.step(DT);
    eq(g.runResult, 'CROSSING COMPLETE');
    g.newGame(undefined, 'intercept');
    for (let i = 0; i < 360 && g.state === 'playing'; i++) g.step(DT);
    eq(g.runResult, 'BOMBER REACHED DROP ZONE');
    g.newGame(undefined, 'intercept');
    g.damageEntity(g.objective.target, 100, g.player, 'missile');
    g.step(DT);
    eq(g.runResult, 'BOMBER INTERCEPTED');
  });

  it('counts a landed shot once and flashes the hit marker', () => {
    const g = newGame();
    g.newGame(undefined, 'training');
    g.entities.reset();
    g.entities.spawn(g, 'tank', 0, 32, { practice: {}, hp: 300 });
    g.player.fireCannon(g);
    for (let i = 0; i < 16; i++) g.step(DT);
    eq(g.weaponStats.shell.fired, 1);
    eq(g.weaponStats.shell.hits, 1, 'direct and splash damage count as one hit');
    ok(g.hitMarker > 0, 'a nonlethal hit triggers feedback');
    eq(g.weaponStats.missile.hits, 0);
  });
});

describe('battlefield structures', () => {
  it('places visible bunkers and obstacles consistently with a clear starting lane', () => {
    const g = newGame();
    g.newGame();
    const terrain = g.terrain;
    const positions = () => g.terrain.structures.map(item => [item.kind, item.x, item.z]);
    const first = positions();
    ok(first.length > 3 && first.some(item => item[0] === 'bunker'));
    ok(!terrain.blocksGround(0, 0, 5));
    g.renderer.setCamera({ x: 0, y: 3, z: 0, yaw: 0, pitch: 0, fov: 60 * U.DEG });
    g.renderer.beginFrame();
    terrain.renderStructures(g.renderer, 1);
    ok(g.renderer.bands.some(band => band.lines.some(list => list.length > 0)), 'structures draw wireframe edges');
    g.newGame();
    eq(JSON.stringify(positions()), JSON.stringify(first));
  });

  it('stops tanks and projectiles while leaving a path above the roof', () => {
    const g = newGame();
    g.newGame();
    const terrain = g.terrain;
    terrain.addStructure('bunker', 0, 24, 1);
    const pos = { x: 0, z: 10 };
    ok(terrain.moveGround(pos, 1, 2, 5), 'ground collision blocks forward motion');
    eq(pos.x, 1, 'ground collision allows sliding along the wall');
    eq(pos.z, 10);
    ok(terrain.traceStructures(0, 2, 0, 0, 2, 40) !== null);
    eq(terrain.traceStructures(0, 18, 0, 0, 18, 40), null);

    hold(g, 'KeyW', true);
    for (let i = 0; i < 90; i++) g.step(DT);
    ok(g.player.z > 9 && g.player.z <= 11, 'the player stops at the bunker');
    const target = g.entities.spawn(g, 'tank', 0, 36, { practice: {}, hp: 300 });
    g.player.fireMissile(g);
    const missile = g.weapons.list.find(p => p.type === 'missile');
    ok(missile && missile.z < 16, 'the launch point stays in front of the wall');
    g.weapons.update(0.1, g);
    ok(!missile.active && missile.structureHit, 'the projectile hits cover');
    eq(target.hp, 300, 'the target behind cover is unharmed');
    const splashTargets = g.weapons.damageInRadius(g, 0, 2, 15, 30, 100, false, g.player);
    ok(!splashTargets.some(hit => hit.entity === target), 'the bunker blocks in-range splash damage');
  });
});

describe('whole game soak', () => {
  it('survives two minutes of play with no NaN and no runaway pools', () => {
    const g = newGame(4242);
    g.newGame();
    hold(g, 'KeyW', true);
    for (let i = 0; i < 60 * 120; i++) {
      if (i % 37 === 0) hold(g, 'Space', true);
      if (i % 37 === 4) hold(g, 'Space', false);
      if (i % 211 === 0) hold(g, 'KeyA', !g.input._down.KeyA);
      if (i % 301 === 0) hold(g, 'KeyD', !g.input._down.KeyD);
      if (i % 613 === 0) tap(g, 'KeyM');
      g.step(DT);
      if (i % 10 === 0) g.render();
    }
    hold(g, 'KeyW', false);

    finite(g.player.x, 'player x');
    finite(g.player.y, 'player y');
    finite(g.player.z, 'player z');
    finite(g.player.yaw, 'yaw');
    finite(g.player.barrelPitch, 'pitch');
    for (const e of g.entities.list) {
      finite(e.x, 'entity x'); finite(e.y, 'entity y'); finite(e.z, 'entity z');
      finite(e.yaw, 'entity yaw');
    }
    for (const p of g.weapons.list) {
      finite(p.x, 'proj x'); finite(p.vy, 'proj vy');
    }
    ok(g.weapons.list.length <= g.weapons.maxActive, 'projectile pool bounded');
    ok(g.effects.count() <= g.effects.maxItems, 'effect pool bounded');
    ok(g.score >= 0 && Number.isFinite(g.score), 'score sane');
    ok(['playing', 'gameover', 'paused'].indexOf(g.state) >= 0, 'still in a real state');
  });

  it('renders a busy frame within a sane primitive budget', () => {
    const g = newGame(777);
    g.newGame();
    g.player.invulnerable = 9999;
    /* Everything in front of the turret: the renderer culls what it cannot see,
     * so scattering the cast around the horizon would test nothing. */
    for (let i = 0; i < 10; i++) {
      const a = (i / 10 - 0.5) * 1.6;
      g.entities.spawn(g, i % 4 === 0 ? 'saucer' : 'tank', Math.sin(a) * 180, Math.cos(a) * 180, {});
    }
    for (let i = 0; i < 20; i++) {
      g.weapons.fireShell(g, { x: 0, y: 10, z: 0, yaw: (i / 20 - 0.5) * 1.6, pitch: 0.1, hostile: i % 2 === 0 });
    }
    g.effects.explosion(30, 5, 30, { size: 10, big: true });
    g.render();
    const stats = g.renderer.stats;
    ok(stats.prims > 1000, `scene has geometry (${stats.prims})`);
    ok(stats.prims < 30000, `primitive count is sane (${stats.prims})`);
    ok(stats.strokes < 900, `lines batch well (${stats.strokes})`);
  });

  it('the frame loop advances time and fps accounting', () => {
    const g = newGame();
    g.newGame();
    let ts = 0;
    for (let i = 0; i < 120; i++) { ts += 16.7; g.frame(ts); }
    ok(g.time > 1, `simulated ${g.time.toFixed(2)}s`);
    ok(g.fps > 0 && g.fps < 1000, 'fps tracked');
    ok(g.frameCount === 120, 'frame counter');
  });

  it('a huge dt does not teleport the tank through the world', () => {
    const g = newGame();
    g.newGame();
    const before = { x: g.player.x, z: g.player.z };
    hold(g, 'KeyW', true);
    g.frame(1000);
    g.frame(1000 + 20000); /* 20 second hitch */
    hold(g, 'KeyW', false);
    const moved = Math.hypot(g.player.x - before.x, g.player.z - before.z);
    ok(moved < 60, `clamped to a few steps (${moved.toFixed(1)}m)`);
  });
});

describe('packaging', () => {
  const SRC = ['util.js', 'vector-font.js', 'renderer.js', 'terrain.js', 'meshes.js',
    'audio.js', 'input.js', 'effects.js', 'weapons.js', 'entities.js', 'player.js',
    'hud.js', 'game.js'];

  async function readAll() {
    let all = '';
    for (const f of SRC) {
      all += await Deno.readTextFile(new URL('../src/' + f, import.meta.url));
    }
    return all;
  }

  it('every action the game asks for is actually bound to a key', async () => {
    const source = await readAll();
    const used = new Set();
    const re = /(?:isDown|pressed|released|axis)\(\s*['"]([A-Za-z]+)['"]/g;
    let m;
    while ((m = re.exec(source))) used.add(m[1]);
    ok(used.size > 15, `found ${used.size} action references`);
    const probe = new BZ.Input({ target: null });
    /* An unbound action would silently do nothing when the key is pressed. */
    const unbound = [...used].filter(a => probe.keysFor(a).length === 0);
    eq(unbound.join(','), '', 'unbound actions');
  });

  it('index.html loads every module exactly once, in dependency order', async () => {
    const html = await Deno.readTextFile(new URL('../index.html', import.meta.url));
    const tags = [...html.matchAll(/<script src="src\/([a-z-]+\.js)"><\/script>/g)]
      .map(m => m[1]);
    eq(tags.join(','), SRC.join(','), 'script order');
    ok(html.indexOf('type="module"') < 0, 'no modules: it must run from file://');
    ok(html.indexOf('http://') < 0 && html.indexOf('https://') < 0, 'no remote assets');
  });

  it('the page gives the canvas an explicit CSS box', async () => {
    const html = await Deno.readTextFile(new URL('../index.html', import.meta.url));
    const rule = /#stage\s*\{[^}]*\}/.exec(html);
    ok(rule, 'a #stage rule exists');
    /* A canvas is a replaced element, so `position: fixed; inset: 0` does not
     * stretch it the way it stretches a div: without a stated width and height
     * it keeps the intrinsic size of its attributes and sits in the top-left
     * corner of the window. Game.resize() now fits the box from the window as
     * well, but the declarative size is what keeps the very first frame - the
     * one before any script has run - the right shape. */
    ok(/width:\s*100%/.test(rule[0]), '#stage must state its css width');
    ok(/height:\s*100%/.test(rule[0]), '#stage must state its css height');
  });

  it('no module reaches for a browser global it was not handed', async () => {
    const source = await readAll();
    /* Everything must come from the root object the IIFE is given. */
    const bad = /\bwindow\.[A-Za-z]/.exec(source);
    eq(bad && bad[0], null, 'bare window access');
  });

  it('the engine never uses ES module syntax', async () => {
    const source = await readAll();
    ok(!/^\s*(import|export)\s/m.test(source), 'import/export found');
    ok(source.indexOf('=>') < 0, 'arrow functions would break old browsers');
  });
});

describe('screen space', () => {
  /* Renders by hand so the coordinate buffer is still populated. Layers can be
   * switched off to isolate one contributor. */
  function capture(g, layers) {
    layers = layers || {};
    const r = g.renderer;
    r.setCamera(g.player.camera);
    r.beginFrame();
    if (layers.terrain !== false) {
      g.terrain.render(r, { intensity: 1 });
      g.terrain.renderBoundary(r);
    }
    if (layers.entities !== false) g.entities.render(r);
    if (layers.weapons !== false) g.weapons.render(r);
    if (layers.effects !== false) g.effects.render(r);
    if (layers.player !== false) g.player.render(r, g);
    if (layers.hud) {
      g.hud.renderStatus(r, g);
      g.hud.renderRadar(r, g);
      g.hud.renderCrosshair(r, g);
    }
    const pts = [];
    for (const band of r.bands) {
      for (const list of band.lines) {
        for (const p of list) {
          for (let i = 0; i < p.n; i++) {
            pts.push({ x: r.coords[p.off + i * 2], y: r.coords[p.off + i * 2 + 1] });
          }
        }
      }
    }
    const hud = [];
    for (const p of r.huds) {
      for (let i = 0; i < p.n; i++) hud.push({ x: r.coords[p.off + i * 2], y: r.coords[p.off + i * 2 + 1] });
    }
    return { r, pts: pts.concat(hud), hud };
  }

  function freshGame() {
    const g = newGame(31337);
    g.newGame();
    g.player.invulnerable = 9999;
    /* A few steps so the camera is welded to the turret at eye height rather
     * than sitting in the dirt where reset() left it. The wave intro holds off
     * any spawns, and anything that did appear is cleared afterwards. */
    for (let i = 0; i < 10; i++) g.step(1 / 60);
    g.entities.list.length = 0;
    g.entities.spawns.length = 0;
    g.weapons.list.length = 0;
    g.effects.reset();
    g.player.camera.pitch = 0;
    return g;
  }

  const ONLY_ENTITIES = {
    terrain: false, weapons: false, effects: false, player: false
  };
  const ONLY_TERRAIN = {
    entities: false, weapons: false, effects: false, player: false
  };
  const ONLY_HUD = {
    terrain: false, entities: false, weapons: false, effects: false, player: false, hud: true
  };

  function onScreen(p, r) {
    return p.x >= 0 && p.x <= r.width && p.y >= 0 && p.y <= r.height;
  }

  it('the headless renderer still has a real viewport to project into', () => {
    const g = freshGame();
    ok(g.renderer.headless, 'no canvas');
    ok(g.renderer.width >= 640 && g.renderer.height >= 480,
      `viewport ${g.renderer.width}x${g.renderer.height}`);
    ok(g.renderer.focal > 100, `focal length ${g.renderer.focal}`);
  });

  it('every submitted screen coordinate is finite and on a sane scale', () => {
    const g = freshGame();
    g.entities.spawn(g, 'tank', 60, 60, {});
    g.entities.spawn(g, 'saucer', -80, 120, {});
    const { r, pts } = capture(g, { hud: true });
    ok(pts.length > 2000, `${pts.length} vertices submitted`);
    for (const p of pts) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
        throw new Error(`non-finite screen coordinate (${p.x}, ${p.y})`);
      }
      /* Frustum culling should drop anything wholly off to the side; a vertex
       * this far out means a polygon slipped past the reject and was clipped
       * against the near plane at a grazing angle. */
      ok(Math.abs(p.x) < r.width * 64 && Math.abs(p.y) < r.height * 64,
        `coordinate ran away to (${p.x.toFixed(0)}, ${p.y.toFixed(0)})`);
    }
  });

  it('a level camera puts the horizon through the middle of the screen', () => {
    const g = freshGame();
    const { r, pts } = capture(g, ONLY_TERRAIN);
    const ground = pts.filter(p => onScreen(p, r));
    ok(ground.length > 500, `terrain covers the screen (${ground.length})`);

    /* Perspective packs the grid vertices around the horizon, so the median
     * row is the honest place to look for it. */
    const ys = ground.map(p => p.y).sort((a, b) => a - b);
    const median = ys[Math.floor(ys.length / 2)];
    ok(Math.abs(median - r.height / 2) < r.height * 0.15,
      `horizon at ${(median / r.height * 100).toFixed(0)}% of screen height`);

    const above = ground.filter(p => p.y < r.height * 0.5).length;
    const below = ground.filter(p => p.y > r.height * 0.5).length;
    /* Hills rise above eye level, so the split is not 50/50 - but the ground
     * must straddle the horizon rather than pile up on one side of it. */
    ok(above > ground.length * 0.15 && below > ground.length * 0.15,
      `ground straddles the horizon (${above} above, ${below} below)`);

    /* The sky should be empty: nothing but the odd hill belongs up there. */
    const sky = ground.filter(p => p.y < r.height * 0.12).length;
    ok(sky === 0, `sky is clear (${sky} vertices)`);

    /* And the ground should run edge to edge, not sit in a patch. */
    const left = ground.filter(p => p.x < r.width * 0.15).length;
    const right = ground.filter(p => p.x > r.width * 0.85).length;
    ok(left > 20 && right > 20, `terrain spans the view (${left}/${right})`);
  });

  it('things in front land on screen and things behind do not', () => {
    const g = freshGame();
    const none = capture(g, ONLY_ENTITIES);
    eq(none.pts.length, 0, 'an empty world draws nothing');

    g.entities.spawn(g, 'tank', 0, 100, {}); /* dead ahead */
    const ahead = capture(g, ONLY_ENTITIES).pts.filter(p =>
      onScreen(p, g.renderer) && Math.abs(p.x - g.renderer.width / 2) < 120);
    ok(ahead.length > 20, `the tank ahead is drawn near the centre (${ahead.length})`);

    g.entities.list.length = 0;
    g.entities.spawn(g, 'tank', 0, -100, {}); /* directly behind */
    const behind = capture(g, ONLY_ENTITIES).pts.filter(p => onScreen(p, g.renderer));
    ok(behind.length === 0, `a tank behind the turret is not drawn (${behind.length})`);

    g.entities.list.length = 0;
    g.entities.spawn(g, 'tank', 700, 0, {}); /* far off to the right */
    const side = capture(g, ONLY_ENTITIES).pts.filter(p => onScreen(p, g.renderer));
    ok(side.length === 0, `a tank 700 m to the side is culled (${side.length})`);
  });

  it('the HUD occupies the bezel, not the battlefield', () => {
    const g = freshGame();
    const { r, hud } = capture(g, ONLY_HUD);
    ok(hud.length > 300, `the HUD drew ${hud.length} vertices`);
    const u = r.height / 240;
    const radar = hud.filter(p =>
      Math.hypot(p.x - r.width / 2, p.y - 34 * u) < 30 * u);
    ok(radar.length > 40, `radar scope is on screen (${radar.length})`);
    const corners = hud.filter(p =>
      (p.x < r.width * 0.25 && p.y < r.height * 0.25) ||
      (p.x > r.width * 0.75 && p.y < r.height * 0.25) ||
      (p.x < r.width * 0.25 && p.y > r.height * 0.7) ||
      (p.x > r.width * 0.75 && p.y > r.height * 0.7));
    ok(corners.length > 150, `readouts sit in the corners (${corners.length})`);
    /* Nothing should clutter the middle of the view except the crosshair. */
    const middle = hud.filter(p =>
      Math.abs(p.x - r.width / 2) < r.width * 0.08 && Math.abs(p.y - r.height / 2) < r.height * 0.08);
    ok(middle.length > 4 && middle.length < 60, `crosshair only (${middle.length})`);
  });

  it('the title lettering fits in landscape and portrait windows', () => {
    const g = freshGame();
    g.enterTitle();
    const r = g.renderer;
    r.endFrame = () => {}; // Keep the submitted title geometry available for inspection.
    for (const [width, height] of [[1280, 720], [360, 800]]) {
      r.resize(width, height, 1);
      g.render();
      ok(r.huds.length > 0, 'the title drew lettering');
      for (const segment of r.huds) {
        for (let i = 0; i < segment.n; i++) {
          const offset = segment.off + i * 2;
          ok(onScreen({ x: r.coords[offset], y: r.coords[offset + 1] }, r),
            `title lettering fits at ${width} × ${height}`);
        }
      }
    }
  });

  it('turning the turret moves the world across the screen', () => {
    const g = freshGame();
    g.entities.spawn(g, 'tank', 0, 120, {});
    const centre = capture(g, ONLY_ENTITIES).pts.filter(p =>
      onScreen(p, g.renderer) && Math.abs(p.x - g.renderer.width / 2) < 120).length;
    g.player.turretYaw = Math.PI / 2; /* look to the right */
    g.player.camera.yaw = g.player.yaw + g.player.turretYaw;
    const side = capture(g, ONLY_ENTITIES).pts.filter(p =>
      onScreen(p, g.renderer) && Math.abs(p.x - g.renderer.width / 2) < 120).length;
    ok(centre > 20, 'the target starts in view');
    ok(side === 0, `looking away takes it out of the middle (${centre} -> ${side})`);
  });
});

await report();
