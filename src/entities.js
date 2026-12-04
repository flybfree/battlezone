/* Battlezone - enemies.
 *
 * Five hostile types, matching the original's roster:
 *   tank       drives at you and fires shells
 *   smartTank  tougher, dodges incoming shells and launches homing missiles
 *   saucer     high value, erratic flight, hard to hit
 *   jet        screams across the map and drops bombs
 *   mine       drifts, pulses, detonates when you get close
 *
 * Enemies never pop into existence: they grow out of a pulsing spawn marker,
 * which also gives the radar a "new contact" blip to announce.
 */
(function (root) {
  'use strict';

  var BZ = root.BZ || (root.BZ = {});
  var util = BZ.util;

  var TYPES = {
    tank: {
      mesh: 'enemyTank', color: BZ.Renderer.COLOR.ENEMY,
      hp: 100, score: 200, speed: 13, radius: 6, hitRadius: 5.2, hitHeight: 1.8,
      hittable: true, lockable: true, flying: false,
      fireRange: 320, fireCooldown: 2.6, weapon: 'shell'
    },
    smartTank: {
      mesh: 'enemyTank', color: BZ.Renderer.COLOR.ENEMY,
      hp: 280, score: 800, speed: 17, radius: 6, hitRadius: 5.2, hitHeight: 1.8,
      hittable: true, lockable: true, flying: false,
      fireRange: 380, fireCooldown: 2.0, weapon: 'shell',
      missileCooldown: 9, dodges: true
    },
    saucer: {
      mesh: 'saucer', color: BZ.Renderer.COLOR.UFO,
      hp: 100, score: 1000, speed: 30, radius: 9, hitRadius: 7.5, hitHeight: 1.5,
      hittable: true, lockable: true, flying: true,
      altitude: [26, 62], fireRange: 260, fireCooldown: 4.5, weapon: 'shell'
    },
    jet: {
      mesh: 'jet', color: BZ.Renderer.COLOR.ENEMY,
      hp: 100, score: 600, speed: 78, radius: 8, hitRadius: 6.5, hitHeight: 0,
      hittable: true, lockable: true, flying: true,
      altitude: [70, 130], weapon: 'bomb', bombCooldown: 1.2
    },
    mine: {
      mesh: 'mine', color: BZ.Renderer.COLOR.MISSILE,
      hp: 60, score: 300, speed: 4, radius: 4, hitRadius: 3.4, hitHeight: 2,
      hittable: true, lockable: true, flying: false,
      trigger: 26, pulse: 1.4
    }
  };

  function Entities(opts) {
    opts = opts || {};
    this.rng = util.makeRandom(opts.seed != null ? opts.seed : 2024);
    this.list = [];
    this.pool = [];
    this.spawns = [];
    this.maxAlive = opts.maxAlive || 12;
  }

  Entities.prototype.reset = function () {
    while (this.list.length) this.pool.push(this.list.pop());
    this.list.length = 0;
    this.spawns.length = 0;
  };

  Entities.prototype._acquire = function () {
    var e = this.pool.pop();
    if (!e) {
      e = {
        type: 'tank', alive: false, x: 0, y: 0, z: 0,
        yaw: 0, pitch: 0, roll: 0, vx: 0, vy: 0, vz: 0, speed: 0,
        hp: 1, age: 0, spawnTime: 0, state: 'idle', timer: 0, timer2: 0,
        hitRadius: 5, hitHeight: 1.5, radius: 6, color: 0, mesh: null,
        score: 0, hittable: true, lockable: true, flying: false, friendly: false,
        accuracy: 0.5, fireCooldown: 2, fireTimer: 0, targetAlt: 30,
        wanderYaw: 0, orbit: 1, dodges: false, missileTimer: 0, pulse: 0,
        lastSeenX: 0, lastSeenZ: 0, alerted: false,
        speedTarget: 0, speedNow: 0, aimYaw: null, aimPitch: null,
        dodgeFlash: 0, fuse: 0, bombTimer: 0, weapon: 'shell'
      };
    }
    return e;
  };

  /**
   * Create an enemy immediately.
   * @param {Object} world {terrain, effects, audio}
   */
  Entities.prototype.spawn = function (world, type, x, z, opts) {
    opts = opts || {};
    var spec = TYPES[type];
    if (!spec) return null;
    var e = this._acquire();
    var terrain = world.terrain;

    e.type = type;
    e.alive = true;
    e.age = 0;
    e.spawnTime = 0;
    e.x = x; e.z = z;
    e.y = spec.flying ? (terrain ? terrain.heightAt(x, z) : 0) + util.randRange(this.rng,
      spec.altitude[0], spec.altitude[1]) : (terrain ? terrain.heightAt(x, z) : 0);
    e.yaw = this.rng() * util.TAU;
    e.pitch = 0; e.roll = 0;
    e.vx = 0; e.vy = 0; e.vz = 0;
    e.speed = spec.speed;
    e.hp = opts.hp != null ? opts.hp : spec.hp;
    e.radius = spec.radius;
    e.hitRadius = spec.hitRadius;
    e.hitHeight = spec.hitHeight;
    e.color = spec.color;
    e.mesh = BZ.meshes.get(spec.mesh);
    e.score = spec.score;
    e.hittable = spec.hittable;
    e.lockable = spec.lockable;
    e.flying = spec.flying;
    e.friendly = false;
    e.practice = opts.practice || null;
    e.bombTimer = 0;
    e.fuse = 0;
    e.speedNow = 0;
    e.speedTarget = 0;
    e.aimYaw = null;
    e.aimPitch = null;
    e.dodgeFlash = 0;
    e.dodges = !!spec.dodges;
    e.state = 'spawn';
    e.timer = 0;
    e.timer2 = 0;
    e.accuracy = opts.accuracy != null ? opts.accuracy : 0.5;
    e.fireCooldown = spec.fireCooldown || 2;
    e.fireTimer = util.randRange(this.rng, 0.6, 1.8);
    e.missileTimer = (spec.missileCooldown || 8) * 0.5;
    e.weapon = spec.weapon;
    e.targetAlt = spec.flying ? util.randRange(this.rng, spec.altitude[0], spec.altitude[1]) : 0;
    e.wanderYaw = e.yaw;
    e.orbit = this.rng() < 0.5 ? 1 : -1;
    e.pulse = 0;
    e.alerted = false;
    e.threat = 0;
    this.list.push(e);
    return e;
  };

  /* Delayed spawn with the pulsing materialisation effect. */
  Entities.prototype.queueSpawn = function (world, type, x, z, delay, opts) {
    this.spawns.push({
      type: type, x: x, z: z, timer: delay != null ? delay : 1.6,
      opts: opts || {}, world: world
    });
    if (world && world.effects) {
      world.effects.spawnPulse(x, world.terrain ? world.terrain.heightAt(x, z) : 0, z,
        (TYPES[type] || TYPES.tank).color);
    }
    if (world && world.audio) world.audio.play('spawn');
    return this.spawns[this.spawns.length - 1];
  };

  Entities.prototype.aliveCount = function () {
    var n = 0;
    for (var i = 0; i < this.list.length; i++) if (this.list[i].alive) n++;
    return n;
  };

  Entities.prototype.countType = function (type) {
    var n = 0;
    for (var i = 0; i < this.list.length; i++) {
      if (this.list[i].alive && this.list[i].type === type) n++;
    }
    return n;
  };

  Entities.prototype.nearest = function (x, z, filter) {
    var best = null, bestD = 1e18;
    for (var i = 0; i < this.list.length; i++) {
      var e = this.list[i];
      if (!e.alive) continue;
      if (filter && !filter(e)) continue;
      var d = (e.x - x) * (e.x - x) + (e.z - z) * (e.z - z);
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  };

  Entities.prototype.kill = function (e) {
    e.alive = false;
  };

  /* Terrain occlusion test used before an enemy commits to a shot. */
  function hasLineOfSight(terrain, ax, ay, az, bx, by, bz) {
    if (!terrain) return true;
    if (terrain.traceStructures && terrain.traceStructures(ax, ay, az, bx, by, bz) !== null) return false;
    var dx = bx - ax, dy = by - ay, dz = bz - az;
    var dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    var steps = Math.min(28, Math.max(4, Math.floor(dist / 14)));
    for (var i = 1; i < steps; i++) {
      var t = i / steps;
      var x = ax + dx * t, y = ay + dy * t, z = az + dz * t;
      if (terrain.heightAt(x, z) > y + 0.6) return false;
    }
    return true;
  }

  /**
   * Aim a projectile at where a moving target will be.
   * @returns {?{yaw, pitch}} null when the target cannot be intercepted
   */
  function leadShot(shooter, target, projSpeed, gravity) {
    var tx = target.x - shooter.x, ty = target.y - shooter.y, tz = target.z - shooter.z;
    var vx = (target.vx || 0), vy = (target.vy || 0), vz = (target.vz || 0);
    var t = Math.sqrt(tx * tx + ty * ty + tz * tz) / Math.max(20, projSpeed);
    /* Two refinement passes is plenty at these speeds. */
    for (var i = 0; i < 2; i++) {
      tx = target.x + vx * t - shooter.x;
      ty = target.y + vy * t - shooter.y;
      tz = target.z + vz * t - shooter.z;
      var flat = Math.sqrt(tx * tx + tz * tz);
      t = Math.max(0.05, Math.sqrt(tx * tx + ty * ty + tz * tz) / Math.max(20, projSpeed));
      if (gravity) ty += 0.5 * gravity * t * t;
    }
    var flat2 = Math.sqrt(tx * tx + tz * tz);
    return { yaw: Math.atan2(tx, tz), pitch: Math.atan2(ty, flat2) };
  }

  /* Lateral steering to slide out of the path of an incoming round. */
  function dodgeSteer(entity, projectiles, lookAhead) {
    var la = lookAhead || 1.1;
    var steer = 0, danger = 0;
    for (var i = 0; i < projectiles.length; i++) {
      var p = projectiles[i];
      if (p.hostile) continue;
      var dx = entity.x - p.x, dz = entity.z - p.z;
      var d = Math.hypot(dx, dz);
      if (d > 110) continue;
      /* Is the round roughly aimed at us? */
      var tof = d / Math.max(20, Math.hypot(p.vx, p.vz));
      if (tof > la) continue;
      var px = p.x + p.vx * tof - entity.x;
      var pz = p.z + p.vz * tof - entity.z;
      var miss = Math.hypot(px, pz);
      if (miss > 14) continue;
      danger = Math.max(danger, 1 - miss / 14);
      /* Cross product sign tells us which side to run to. */
      var cross = p.vx * dz - p.vz * dx;
      steer += (cross > 0 ? -1 : 1) * danger;
    }
    return { steer: util.clamp(steer, -1, 1), danger: danger };
  }

  Entities.prototype.update = function (dt, world) {
    var terrain = world.terrain;
    var player = world.player;

    /* pending materialisations */
    for (var s = this.spawns.length - 1; s >= 0; s--) {
      var sp = this.spawns[s];
      sp.timer -= dt;
      if (sp.timer <= 0) {
        this.spawns.splice(s, 1);
        this.spawn(sp.world || world, sp.type, sp.x, sp.z, sp.opts);
      }
    }

    for (var i = this.list.length - 1; i >= 0; i--) {
      var e = this.list[i];
      if (!e.alive) {
        this.list[i] = this.list[this.list.length - 1];
        this.list.pop();
        this.pool.push(e);
        continue;
      }
      e.age += dt;
      e.timer += dt;
      if (e.dodgeFlash > 0) e.dodgeFlash -= dt;

      var px = player ? player.x : 0;
      var pz = player ? player.z : 0;
      var dist = Math.hypot(e.x - px, e.z - pz);

      if (e.practice) {
        if (e.practice.moving) {
          e.x = e.practice.x + Math.sin(e.age * 0.8) * 34;
          e.vx = Math.cos(e.age * 0.8) * 27.2;
        }
      } else if (e.type === 'tank' || e.type === 'smartTank') {
        this._updateGroundTank(e, dt, world, dist, px, pz);
      } else if (e.type === 'saucer') {
        this._updateSaucer(e, dt, world, dist, px, pz);
      } else if (e.type === 'jet') {
        this._updateJet(e, dt, world, dist, px, pz);
      } else if (e.type === 'mine') {
        this._updateMine(e, dt, world, dist);
      }

      if (terrain && terrain.clampToField(e, 30)) {
        /* Bounced off the playfield edge: turn back inward. */
        e.yaw = util.wrapAngle(Math.atan2(-e.x, -e.z) + util.randRange(this.rng, -0.5, 0.5));
        e.wanderYaw = e.yaw;
      }
    }
  };

  Entities.prototype._steerGround = function (e, dt, world, px, pz, dist) {
    var wantYaw = util.yawTo(e, { x: px, z: pz });
    var keep = 95; /* preferred stand-off range */

    if (dist > keep + 25) e.speedTarget = e.speed;
    else if (dist < keep - 25) e.speedTarget = -e.speed * 0.55;
    else e.speedTarget = e.speed * 0.18;

    /* Orbit sideways so the tank is not a static target. */
    var orbitAngle = wantYaw + e.orbit * 1.15;
    if (e.timer > 4.5) {
      e.orbit *= -1;
      e.timer = 0;
    }
    var yawError = util.angleDelta(e.yaw, dist > keep + 40 ? wantYaw : orbitAngle);
    e.yaw = util.turnToward(e.yaw, e.yaw + yawError, 1.15 * dt);

    if (e.dodges && world.weapons) {
      var dodge = dodgeSteer(e, world.weapons.list);
      if (dodge.danger > 0.15) {
        e.yaw += dodge.steer * 2.6 * dt;
        e.speedTarget = e.speed * (1 + dodge.danger * 0.5);
        if (dodge.danger > 0.6) e.dodgeFlash = 0.2;
      }
    }

    var target = e.speedTarget || 0;
    e.speedNow = util.approach(e.speedNow || 0, target, 2.2, dt);
    var d = util.dirFromYawPitch(e.yaw, 0);
    e.vx = d.x * e.speedNow;
    e.vz = d.z * e.speedNow;
    if (world.terrain) {
      if (world.terrain.moveGround(e, e.vx * dt, e.vz * dt, 5)) {
        e.yaw = util.wrapAngle(e.yaw + e.orbit * 4 * dt);
        e.speedNow *= 0.7;
      }
    } else {
      e.x += e.vx * dt;
      e.z += e.vz * dt;
    }
    if (world.terrain) {
      var ground = world.terrain.heightAt(e.x, e.z);
      /* Climb rates are limited so tanks cannot scale sheer faces. */
      e.y = util.approach(e.y, ground, 9, dt);
      var n = world.terrain.normalAt(e.x, e.z, this._n || (this._n = util.vec3()));
      e.pitch = util.clamp(-Math.asin(util.vDot(n, d)) * 0.85, -0.55, 0.55);
      var right = util.vCross(d, n);
      e.roll = util.clamp(Math.asin(util.clamp(right.y, -1, 1)) * 0.6, -0.4, 0.4);
    }
  };

  Entities.prototype._updateGroundTank = function (e, dt, world, dist, px, pz) {
    var aimHeight = world.player ? world.player.y + 1.4 : 0;
    if (world.mode === 'relay' && world.objective) {
      px = world.objective.x;
      pz = world.objective.z;
      aimHeight = world.terrain.heightAt(px, pz) + 1.4;
      dist = Math.hypot(e.x - px, e.z - pz);
    }
    this._steerGround(e, dt, world, px, pz, dist);

    /* Aim at the current objective with a wave-scaled error. */
    var spec = TYPES[e.type];
    var aim = leadShot(e, { x: px, y: aimHeight, z: pz },
      BZ.Weapons.SPECS.shell.speed, BZ.Weapons.SPECS.shell.gravity);
    if (aim) {
      e.aimYaw = util.approach(e.aimYaw != null ? e.aimYaw : aim.yaw, aim.yaw, 6, dt);
      e.aimPitch = util.approach(e.aimPitch != null ? e.aimPitch : aim.pitch, aim.pitch, 6, dt);
    }

    e.fireTimer -= dt;
    if (e.fireTimer <= 0 && dist < spec.fireRange && aim) {
      var aligned = Math.abs(util.angleDelta(e.aimYaw, aim.yaw)) < 0.12;
      if (aligned && hasLineOfSight(world.terrain, e.x, e.y + 2.4, e.z, px, aimHeight, pz)) {
        var err = (1 - e.accuracy);
        var yaw = e.aimYaw + util.randRange(this.rng, -1, 1) * err * 0.16;
        var pitch = e.aimPitch + util.randRange(this.rng, -1, 1) * err * 0.09;
        var d = util.dirFromYawPitch(e.yaw, 0);
        world.weapons.fireShell(world, {
          x: e.x + d.x * 7, y: e.y + 2.4, z: e.z + d.z * 7,
          yaw: yaw, pitch: pitch, hostile: true, owner: e
        });
        if (world.effects) world.effects.muzzle(e.x + d.x * 7, e.y + 2.4, e.z + d.z * 7, yaw, pitch, e.color);
        if (world.audio) world.audio.play('fire');
        e.fireTimer = e.fireCooldown * util.randRange(this.rng, 0.8, 1.3);
      } else {
        e.fireTimer = 0.25;
      }
    }

    /* Smart tanks add homing missiles to the mix. */
    if (e.type === 'smartTank' && world.player) {
      e.missileTimer -= dt;
      if (e.missileTimer <= 0 && dist < 420 && dist > 60 &&
          hasLineOfSight(world.terrain, e.x, e.y + 2.4, e.z, px, 1.5, pz)) {
        var dd = util.dirFromYawPitch(e.yaw, 0);
        world.weapons.fireHoming(world, {
          x: e.x + dd.x * 6, y: e.y + 3, z: e.z + dd.z * 6,
          yaw: e.aimYaw != null ? e.aimYaw : e.yaw,
          pitch: 0.12,
          target: world.player, hostile: true, owner: e
        });
        if (world.audio) world.audio.play('missile');
        e.missileTimer = util.randRange(this.rng, 7, 13);
      }
    }
  };

  Entities.prototype._updateSaucer = function (e, dt, world, dist, px, pz) {
    /* Lazy figure-eight drift with occasional dashes. */
    e.wanderYaw += util.randRange(this.rng, -1, 1) * 2.4 * dt;
    var dir = util.dirFromYawPitch(e.wanderYaw, 0);
    e.speedNow = util.approach(e.speedNow || 0, e.speed * (0.6 + 0.5 * Math.sin(e.age * 0.7)), 1.6, dt);
    e.vx = dir.x * e.speedNow;
    e.vz = dir.z * e.speedNow;
    e.x += e.vx * dt;
    e.z += e.vz * dt;
    e.yaw = e.wanderYaw;

    var base = world.terrain ? world.terrain.heightAt(e.x, e.z) : 0;
    var want = base + e.targetAlt + Math.sin(e.age * 1.3) * 6;
    e.vy = (want - e.y) * 0.8;
    e.y += e.vy * dt;
    e.roll = util.approach(e.roll, Math.sin(e.age * 1.9) * 0.18, 3, dt);

    if (world.audio && dist < 420) world.audio.saucerAt(world.time || e.age, 1.9);

    e.fireTimer -= dt;
    if (e.fireTimer <= 0 && dist < TYPES.saucer.fireRange && world.player) {
      var aim = leadShot(e, { x: px, y: 1.4, z: pz }, BZ.Weapons.SPECS.shell.speed,
        BZ.Weapons.SPECS.shell.gravity);
      if (aim && hasLineOfSight(world.terrain, e.x, e.y, e.z, px, 1.5, pz)) {
        world.weapons.fireShell(world, {
          x: e.x, y: e.y - 1.5, z: e.z,
          yaw: aim.yaw + util.randRange(this.rng, -1, 1) * (1 - e.accuracy) * 0.2,
          pitch: aim.pitch, hostile: true, owner: e
        });
        if (world.audio) world.audio.play('fire');
        e.fireTimer = TYPES.saucer.fireCooldown * util.randRange(this.rng, 0.7, 1.4);
      } else {
        e.fireTimer = 0.5;
      }
    }
  };

  Entities.prototype._updateJet = function (e, dt, world, dist, px, pz) {
    var dir = util.dirFromYawPitch(e.yaw, 0);
    e.vx = dir.x * e.speed;
    e.vz = dir.z * e.speed;
    e.x += e.vx * dt;
    e.z += e.vz * dt;
    var base = world.terrain ? world.terrain.heightAt(e.x, e.z) : 0;
    e.y = Math.max(e.y, base + e.targetAlt);

    /* Pass over the player, then loop back around. */
    e.bombTimer = (e.bombTimer || 0) - dt;
    if (world.player && dist < 260 && e.bombTimer <= 0 &&
        !(world.mode === 'intercept' && world.objective.target === e)) {
      world.weapons.fireBomb(world, {
        x: e.x, y: e.y - 1, z: e.z,
        vx: e.vx * 0.55, vy: -6, vz: e.vz * 0.55,
        hostile: true, owner: e
      });
      if (world.audio) world.audio.play('bomb');
      e.bombTimer = TYPES.jet.bombCooldown;
    }
    if (dist > 900) {
      /* Turn back so the jet stays a live threat. */
      e.yaw = util.yawTo(e, { x: px, z: pz }) + util.randRange(this.rng, -0.6, 0.6);
      e.targetAlt = util.randRange(this.rng, TYPES.jet.altitude[0], TYPES.jet.altitude[1]);
    }
  };

  Entities.prototype._updateMine = function (e, dt, world, dist) {
    e.pulse += dt;
    e.wanderYaw += util.randRange(this.rng, -1, 1) * 1.2 * dt;
    var dir = util.dirFromYawPitch(e.wanderYaw, 0);
    e.speedNow = util.approach(e.speedNow || 0, e.speed * (0.4 + 0.6 * Math.abs(Math.sin(e.pulse * 0.8))), 1.5, dt);
    e.vx = dir.x * e.speedNow;
    e.vz = dir.z * e.speedNow;
    e.x += e.vx * dt;
    e.z += e.vz * dt;
    e.yaw += dt * 0.9;
    if (world.terrain) e.y = util.approach(e.y, world.terrain.heightAt(e.x, e.z) + 1.6, 6, dt);

    if (world.player && dist < TYPES.mine.trigger) {
      e.fuse = (e.fuse || 0) + dt;
      if (e.fuse > 0.55) {
        e.alive = false;
        if (world.onExplosion) {
          world.onExplosion(e.x, e.y, e.z, 30, 140, true, e, 'mine');
        }
      }
    } else if (e.fuse) {
      e.fuse = Math.max(0, e.fuse - dt * 0.5);
    }
  };

  Entities.prototype.render = function (renderer) {
    var t = this._t || (this._t = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, scale: 1 });
    for (var i = 0; i < this.list.length; i++) {
      var e = this.list[i];
      if (!e.alive || !e.mesh) continue;
      t.x = e.x; t.y = e.y; t.z = e.z;
      t.yaw = e.yaw; t.pitch = e.pitch || 0; t.roll = e.roll || 0;
      var scale = 1;
      var intensity = 1;
      if (e.type === 'mine') {
        /* Mines breathe: the pulse is the warning. */
        var p = TYPES.mine.pulse;
        scale = 1 + 0.22 * Math.sin(e.pulse * (Math.PI * 2) / p);
        intensity = 0.75 + 0.25 * Math.sin(e.pulse * (Math.PI * 2) / p);
        if (e.fuse > 0) {
          scale *= 1 + 0.3 * Math.sin(e.fuse * 40);
          intensity = 1;
        }
      }
      if (e.dodgeFlash > 0) intensity = 1;
      t.scale = scale;
      BZ.drawMesh(renderer, e.mesh, t, { color: e.color, intensity: intensity });
    }
  };

  /* --- wave planning ---------------------------------------------------- */

  /** Composition for a wave number (1 based). */
  function wavePlan(wave) {
    var plan = [];
    function add(type, count) {
      for (var i = 0; i < count; i++) plan.push(type);
    }
    add('tank', Math.min(8, 3 + Math.floor(wave * 0.7)));
    if (wave >= 2) add('saucer', Math.min(3, Math.floor(wave / 3) + (wave >= 4 ? 1 : 0)));
    if (wave >= 3) add('mine', Math.min(4, Math.floor((wave - 1) / 2)));
    if (wave >= 4) add('smartTank', Math.min(4, Math.floor((wave - 2) / 2)));
    if (wave >= 5) add('jet', Math.min(3, Math.floor((wave - 3) / 3) + 1));
    return plan;
  }

  /** Difficulty knobs for a wave number. */
  function difficulty(wave) {
    return {
      accuracy: util.clamp(0.34 + wave * 0.055, 0, 0.92),
      fireRate: util.clamp(1 - wave * 0.045, 0.45, 1),
      speedScale: util.clamp(1 + wave * 0.035, 1, 1.5),
      maxAlive: Math.min(11, 4 + Math.floor(wave * 0.8)),
      spawnDelay: util.clamp(2.2 - wave * 0.12, 0.7, 2.2)
    };
  }

  /** A spawn position: away from the player, on the field, not on top of them. */
  Entities.prototype.pickSpawnPoint = function (world, minDist, maxDist) {
    var terrain = world.terrain;
    var px = world.player ? world.player.x : 0;
    var pz = world.player ? world.player.z : 0;
    var lim = terrain ? terrain.half - 90 : 800;
    for (var attempt = 0; attempt < 24; attempt++) {
      var a = this.rng() * util.TAU;
      var d = util.randRange(this.rng, minDist || 150, maxDist || 460);
      var x = util.clamp(px + Math.cos(a) * d, -lim, lim);
      var z = util.clamp(pz + Math.sin(a) * d, -lim, lim);
      if (!terrain || (terrain.isInside(x, z, 60) && !terrain.blocksGround(x, z, 8))) return { x: x, z: z };
    }
    return { x: util.clamp(px + (this.rng() * 2 - 1) * 300, -lim, lim),
      z: util.clamp(pz + (this.rng() * 2 - 1) * 300, -lim, lim) };
  };

  Entities.TYPES = TYPES;
  Entities.wavePlan = wavePlan;
  Entities.difficulty = difficulty;
  Entities.leadShot = leadShot;
  Entities.dodgeSteer = dodgeSteer;
  Entities.hasLineOfSight = hasLineOfSight;

  BZ.Entities = Entities;
})(typeof globalThis !== 'undefined' ? globalThis : this);
