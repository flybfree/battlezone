/* Battlezone - projectiles.
 *
 * Four kinds, all pooled:
 *   shell    ballistic, unguided, used by tanks and the player's cannon
 *   missile  the player's guided weapon, steered with the crosshair
 *   homing   the enemy missile, proportional navigation onto the player
 *   bomb     dropped by jets
 *
 * Everything moves with a swept test (previous position to current) so fast
 * rounds cannot tunnel through a tank in a single step.
 */
(function (root) {
  'use strict';

  var BZ = root.BZ || (root.BZ = {});
  var util = BZ.util;

  var GRAVITY = 9.8 * 1.35;

  var SPECS = {
    shell: {
      speed: 135, gravity: GRAVITY, life: 6, radius: 1.6,
      blast: 11, damage: 100, color: BZ.Renderer.COLOR.SHELL, drag: 0
    },
    missile: {
      speed: 70, maxSpeed: 190, accel: 150, gravity: 0, life: 5.5, radius: 3.2,
      blast: 16, damage: 130, turn: 2.1, color: BZ.Renderer.COLOR.MISSILE, drag: 0
    },
    homing: {
      speed: 46, maxSpeed: 105, accel: 26, gravity: 0, life: 10, radius: 3.4,
      blast: 15, damage: 120, turn: 0.85, color: BZ.Renderer.COLOR.MISSILE, drag: 0
    },
    bomb: {
      speed: 0, gravity: GRAVITY * 0.85, life: 12, radius: 2.6,
      blast: 20, damage: 120, color: BZ.Renderer.COLOR.ENEMY, drag: 0.06
    }
  };

  function Weapons(opts) {
    opts = opts || {};
    this.rng = util.makeRandom(opts.seed != null ? opts.seed : 31337);
    this.pool = [];
    this.list = [];
    this.maxActive = opts.maxActive || 90;
    this.missileAssist = opts.missileAssist !== false;
    this.trailAccum = 0;
  }

  Weapons.prototype.reset = function () {
    while (this.list.length) this.pool.push(this.list.pop());
  };

  Weapons.prototype._take = function () {
    if (this.list.length >= this.maxActive) return null;
    var p = this.pool.pop();
    if (!p) {
      p = {
        type: 'shell', active: false, x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0,
        vx: 0, vy: 0, vz: 0, age: 0, life: 1, hostile: false, owner: null,
        target: null, spec: null, lock: false, smoke: 0, spin: 0
      };
    }
    p.active = true;
    p.age = 0;
    p.hostile = false;
    p.owner = null;
    p.target = null;
    p.lock = false;
    p.smoke = 0;
    this.list.push(p);
    return p;
  };

  Weapons.prototype._release = function (i) {
    var p = this.list[i];
    p.active = false;
    this.list[i] = this.list[this.list.length - 1];
    this.list.pop();
    this.pool.push(p);
  };

  /**
   * @param {Object} world {terrain, effects, audio, entities, onExplosion()}
   * @param {Object} o {type, x, y, z, yaw, pitch, speed, hostile, owner, target, vx, vy, vz}
   */
  Weapons.prototype.fire = function (world, o) {
    var spec = SPECS[o.type] || SPECS.shell;
    var p = this._take();
    if (!p) return null;
    var speed = o.speed != null ? o.speed : spec.speed;
    p.type = o.type || 'shell';
    p.spec = spec;
    p.x = p.px = o.x; p.y = p.py = o.y; p.z = p.pz = o.z;
    if (world && world.terrain && o.owner &&
        (p.type === 'shell' || p.type === 'missile' || p.type === 'homing')) {
      var owner = o.owner;
      var mountY = owner.y + 2.4;
      var muzzleHit = world.terrain.traceStructures(owner.x, mountY, owner.z, p.x, p.y, p.z);
      if (muzzleHit !== null) {
        /* Keep a barrel extending through cover from spawning rounds beyond it. */
        var reach = Math.max(0, muzzleHit - 0.01);
        p.x = p.px = util.lerp(owner.x, p.x, reach);
        p.y = p.py = util.lerp(mountY, p.y, reach);
        p.z = p.pz = util.lerp(owner.z, p.z, reach);
      }
    }

    if (o.vx != null) {
      p.vx = o.vx; p.vy = o.vy; p.vz = o.vz;
    } else {
      var d = util.dirFromYawPitch(o.yaw, o.pitch);
      p.vx = d.x * speed; p.vy = d.y * speed; p.vz = d.z * speed;
    }
    p.hostile = !!o.hostile;
    p.owner = o.owner || null;
    p.target = o.target || null;
    p.life = o.life != null ? o.life : spec.life;
    p.aimYaw = o.yaw;
    p.aimPitch = o.pitch;
    p.lock = !!o.lock;
    p.directHit = false;
    p.structureHit = false;
    p.spin = 0;
    if (world && world.effects) world.effects.smokePuff(p.x, p.y, p.z, spec.color);
    return p;
  };

  Weapons.prototype.fireShell = function (world, o) {
    o.type = 'shell';
    return this.fire(world, o);
  };

  Weapons.prototype.fireMissile = function (world, o) {
    o.type = 'missile';
    /* Lock on when something is already inside the launch cone: steering a
     * dumb missile across the map is 1980 fun, not 2026 fun. */
    if (this.missileAssist && !o.target && world && world.entities) {
      o.target = this.pickLockTarget(world, o.x, o.y, o.z, o.yaw, o.pitch);
      if (o.target) o.lock = true;
    }
    return this.fire(world, o);
  };

  Weapons.prototype.fireHoming = function (world, o) {
    o.type = 'homing';
    return this.fire(world, o);
  };

  Weapons.prototype.fireBomb = function (world, o) {
    o.type = 'bomb';
    return this.fire(world, o);
  };

  /* Nearest enemy within `cone` of the aim direction, for missile lock. */
  Weapons.prototype.pickLockTarget = function (world, x, y, z, yaw, pitch, cone) {
    var dir = util.dirFromYawPitch(yaw, pitch);
    var best = null, bestDot = Math.cos(cone != null ? cone : 0.28);
    var ents = world.entities.list;
    for (var i = 0; i < ents.length; i++) {
      var e = ents[i];
      if (!e.alive || !e.lockable) continue;
      var dx = e.x - x, dy = e.y - y, dz = e.z - z;
      var d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < 1e-3) continue;
      var dot = (dx * dir.x + dy * dir.y + dz * dir.z) / d;
      if (dot > bestDot && (!world.terrain ||
          world.terrain.traceStructures(x, y, z, e.x, e.y + e.hitHeight, e.z) === null)) {
        bestDot = dot;
        best = e;
      }
    }
    return best;
  };

  /* Swept segment vs sphere test. */
  function segmentSphere(ax, ay, az, bx, by, bz, cx, cy, cz, r) {
    var dx = bx - ax, dy = by - ay, dz = bz - az;
    var len2 = dx * dx + dy * dy + dz * dz;
    var t = 0;
    if (len2 > 1e-9) {
      t = ((cx - ax) * dx + (cy - ay) * dy + (cz - az) * dz) / len2;
      t = t < 0 ? 0 : (t > 1 ? 1 : t);
    }
    var px = ax + dx * t - cx, py = ay + dy * t - cy, pz = az + dz * t - cz;
    return px * px + py * py + pz * pz <= r * r;
  }

  Weapons.prototype._explode = function (world, p) {
    if (world && world.onExplosion) {
      world.onExplosion(p.x, p.y, p.z, p.spec.blast, p.spec.damage, p.hostile, p.owner, p.type, p);
    } else if (world && world.effects) {
      world.effects.explosion(p.x, p.y, p.z, {
        size: p.spec.blast * 0.5, color: p.spec.color, big: p.type !== 'shell'
      });
    }
    this._release(this.list.indexOf(p));
  };

  /**
   * @param {Object} world {terrain, effects, entities, player, onExplosion, time}
   */
  Weapons.prototype.update = function (dt, world) {
    var terrain = world.terrain;
    for (var i = this.list.length - 1; i >= 0; i--) {
      var p = this.list[i];
      var spec = p.spec;
      p.age += dt;
      if (p.age >= p.life) {
        if (world.effects) {
          world.effects.explosion(p.x, p.y, p.z, { size: spec.blast * 0.35, color: spec.color });
        }
        this._release(i);
        continue;
      }

      /* --- steering --- */
      if (spec.turn) {
        var want = null;
        if (p.type === 'missile') {
          if (p.lock && p.target && p.target.alive) {
            want = util.aimAt(p, p.target);
          } else if (p.lock) {
            p.lock = false;
          }
          if (!want) {
            /* Unlocked missiles follow the crosshair ray from the launch point. */
            want = { yaw: p.aimYaw, pitch: p.aimPitch };
          }
        } else if (p.type === 'homing') {
          if (p.target && p.target.alive) {
            want = util.aimAt(p, p.target);
            /* Lead a moving target a little. */
            var tv = p.target;
            if (tv.vx != null) {
              var tof = util.vDist(p, p.target) / Math.max(30, Math.hypot(p.vx, p.vy, p.vz));
              want = util.aimAt(p, {
                x: p.target.x + tv.vx * tof,
                y: p.target.y + (tv.vy || 0) * tof,
                z: p.target.z + tv.vz * tof
              });
            }
          }
        }
        if (want) {
          var cur = util.aimAt({ x: 0, y: 0, z: 0 }, { x: p.vx, y: p.vy, z: p.vz });
          var speed = Math.hypot(p.vx, p.vy, p.vz);
          var nyaw = util.turnToward(cur.yaw, want.yaw, spec.turn * dt);
          var npitch = util.clamp(want.pitch, cur.pitch - spec.turn * dt, cur.pitch + spec.turn * dt);
          var d = util.dirFromYawPitch(nyaw, npitch);
          p.vx = d.x * speed; p.vy = d.y * speed; p.vz = d.z * speed;
        }
        if (spec.accel && speed < spec.maxSpeed) {
          var boost = Math.min(spec.accel * dt, spec.maxSpeed - speed);
          var l = Math.hypot(p.vx, p.vy, p.vz) || 1;
          p.vx += (p.vx / l) * boost;
          p.vy += (p.vy / l) * boost;
          p.vz += (p.vz / l) * boost;
        }
      }

      if (spec.gravity) p.vy -= spec.gravity * dt;
      if (spec.drag) {
        var k = 1 - spec.drag * dt;
        p.vx *= k; p.vy *= k; p.vz *= k;
      }

      p.px = p.x; p.py = p.y; p.pz = p.z;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.spin += dt * 12;

      var structureHit = terrain ? terrain.traceStructures(p.px, p.py, p.pz, p.x, p.y, p.z) : null;
      if (structureHit !== null) {
        var impact = Math.max(0, structureHit - 0.001);
        p.x = util.lerp(p.px, p.x, impact);
        p.y = util.lerp(p.py, p.y, impact);
        p.z = util.lerp(p.pz, p.z, impact);
        p.structureHit = true;
        this._explode(world, p);
        continue;
      }

      /* --- smoke trail for guided weapons --- */
      if (spec.accel && world.effects && p.age > 0.05) {
        p.smoke -= dt;
        if (p.smoke <= 0) {
          p.smoke = 0.055;
          world.effects.smokePuff(p.x, p.y, p.z, spec.color);
        }
      }

      /* --- terrain and boundary --- */
      var ground = terrain ? terrain.heightAt(p.x, p.z) : 0;
      if (p.y <= ground) {
        p.y = ground;
        this._explode(world, p);
        continue;
      }
      if (terrain && !terrain.isInside(p.x, p.z, -40)) {
        this._explode(world, p);
        continue;
      }

      /* --- entity hits --- */
      var hit = this._checkHits(world, p, spec);
      if (hit) {
        this._explode(world, p);
        continue;
      }
    }
  };

  Weapons.prototype._checkHits = function (world, p, spec) {
    var r = spec.radius;
    var hitSomething = false;

    if (p.hostile) {
      var player = world.player;
      if (player && player.alive && !player.invulnerable) {
        if (segmentSphere(p.px, p.py, p.pz, p.x, p.y, p.z, player.x, player.y + 1.4, player.z, r + 3.2)) {
          if (world.damagePlayer) world.damagePlayer(spec.damage, p.owner, p.type);
          return true;
        }
      }
      /* Friendly missiles can be shot down by enemy fire, and enemy homing
       * missiles can be popped with the player's own cannon shells. */
    } else if (world.entities) {
      var ents = world.entities.list;
      for (var i = 0; i < ents.length; i++) {
        var e = ents[i];
        if (!e.alive || e === p.owner || !e.hittable) continue;
        if (segmentSphere(p.px, p.py, p.pz, p.x, p.y, p.z, e.x, e.y + e.hitHeight, e.z, r + e.hitRadius)) {
          if (world.damageEntity) world.damageEntity(e, spec.damage, p.owner, p.type);
          p.directHit = true;
          hitSomething = true;
          break;
        }
      }
    }

    return hitSomething;
  };

  /**
   * Detonate guided weapons caught in a blast, so enemy homing missiles can be
   * popped with a well placed cannon shell.
   */
  Weapons.prototype.damageNearby = function (world, x, y, z, radius, wantHostile) {
    var detonated = 0;
    for (var i = this.list.length - 1; i >= 0; i--) {
      var p = this.list[i];
      if (p.type !== 'homing' && p.type !== 'missile') continue;
      if (!!p.hostile !== !!wantHostile) continue;
      var d = Math.hypot(p.x - x, p.y - y, p.z - z);
      if (d < radius) {
        this._explode(world, p);
        detonated++;
      }
    }
    return detonated;
  };

  /* Blast damage from an explosion, used by the world's onExplosion handler. */
  Weapons.prototype.damageInRadius = function (world, x, y, z, radius, damage, hostile, source) {
    var hits = [];
    var terrain = world.terrain;
    if (hostile) {
      var player = world.player;
      if (player && player.alive) {
        var pd = Math.hypot(player.x - x, player.y + 1.4 - y, player.z - z);
        if (pd < radius && (!terrain || terrain.traceStructures(x, y, z, player.x, player.y + 1.4, player.z) === null)) {
          hits.push({ what: 'player', falloff: 1 - pd / radius });
        }
      }
    }
    if (world.entities) {
      var ents = world.entities.list;
      for (var i = 0; i < ents.length; i++) {
        var e = ents[i];
        if (!e.alive || !e.hittable || e === source) continue;
        if (hostile && e.friendly) continue;
        if (!hostile && e.friendly) continue;
        var d = Math.hypot(e.x - x, e.y + e.hitHeight - y, e.z - z);
        if (d < radius && (!terrain || terrain.traceStructures(x, y, z, e.x, e.y + e.hitHeight, e.z) === null)) {
          hits.push({ what: 'entity', entity: e, falloff: 1 - d / radius });
        }
      }
    }
    return hits;
  };

  /* Nearest incoming hostile guided weapon, for the warning klaxon. */
  Weapons.prototype.nearestThreat = function (world) {
    var player = world.player;
    if (!player) return null;
    var best = null, bestD = 1e9;
    for (var i = 0; i < this.list.length; i++) {
      var p = this.list[i];
      if (!p.hostile || (p.type !== 'homing' && p.type !== 'missile')) continue;
      var d = Math.hypot(p.x - player.x, p.y - player.y, p.z - player.z);
      /* Only warn about missiles still closing in. */
      var closing = (p.x - player.x) * p.vx + (p.z - player.z) * p.vz < 0;
      if (closing && d < bestD) { bestD = d; best = p; }
    }
    return best ? { projectile: best, distance: bestD } : null;
  };

  Weapons.prototype.render = function (renderer) {
    for (var i = 0; i < this.list.length; i++) {
      var p = this.list[i];
      var spec = p.spec;
      /* Motion streak: on a vector display a bright dot reads as a line. */
      var speed = Math.hypot(p.vx, p.vy, p.vz) || 1;
      var tail = p.type === 'shell' ? 0.028 : 0.075;
      var tx = p.x - (p.vx / speed) * tail * speed;
      var ty = p.y - (p.vy / speed) * tail * speed;
      var tz = p.z - (p.vz / speed) * tail * speed;
      renderer.pushSeg(tx, ty, tz, p.x, p.y, p.z, {
        color: spec.color, intensity: 1
      });
      if (p.type !== 'shell') {
        var d = util.dirFromYawPitch(Math.atan2(p.vx, p.vz), Math.atan2(p.vy, Math.hypot(p.vx, p.vz)));
        var s = 1.5;
        renderer.pushSeg(
          p.x - d.x * s * 2, p.y - d.y * s * 2, p.z - d.z * s * 2,
          p.x + d.x * s, p.y + d.y * s, p.z + d.z * s,
          { color: spec.color, intensity: 0.8 }
        );
      }
    }
  };

  Weapons.prototype.countActive = function () { return this.list.length; };
  Weapons.SPECS = SPECS;
  Weapons.segmentSphere = segmentSphere;

  BZ.Weapons = Weapons;
})(typeof globalThis !== 'undefined' ? globalThis : this);
