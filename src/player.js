/* Battlezone - the player's tank.
 *
 * First person, like the cabinet: the camera is welded to the turret, so where
 * you look is where the gun points. The hull drives independently, which is
 * what makes the dual-stick feel of the original work on a keyboard.
 */
(function (root) {
  'use strict';

  var BZ = root.BZ || (root.BZ = {});
  var util = BZ.util;

  var MAX_FORWARD = 26;
  var MAX_REVERSE = 11;
  /* Speed changes are exponential approach rates (per second), which keeps the
   * tank stable at any step size and stops it from overshooting. */
  var ACCEL = 2.6;
  var BRAKE = 6.0;
  var FRICTION = 2.4;
  var TURN_RATE = 1.25;
  var TURRET_RATE = 1.9;
  var PITCH_MIN = -0.14;
  var PITCH_MAX = 0.9;
  var EYE_HEIGHT = 2.75;
  var FOV = 62 * util.DEG;
  var PERISCOPE_FOV = 20 * util.DEG;
  var SHELL_MAX = 24;
  var MISSILE_MAX = 6;
  var SHELL_RELOAD = 2.1;
  var CANNON_COOLDOWN = 0.34;
  var MISSILE_COOLDOWN = 0.9;

  function Player(opts) {
    opts = opts || {};
    this.rng = util.makeRandom(opts.seed != null ? opts.seed : 7717);
    this.tankControls = !!opts.tankControls;
    this.thirdPerson = !!opts.thirdPerson;
    this.camera = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: FOV };
    this.periscope = false;
    this.reset(opts.spawn || { x: 0, z: 0 });
  }

  Player.prototype.reset = function (spawn) {
    this.x = spawn ? spawn.x || 0 : 0;
    this.z = spawn ? spawn.z || 0 : 0;
    this.y = 0;
    this.yaw = 0;
    this.turretYaw = 0;
    this.barrelPitch = 0;
    this.hullPitch = 0;
    this.hullRoll = 0;
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.speed = 0;
    this.throttle = 0;
    this.alive = true;
    this.dead = false;
    this.respawnTimer = 0;
    this.invulnerable = 2.5;
    this.shells = SHELL_MAX;
    this.missiles = 4;
    this.cannonCooldown = 0;
    this.missileCooldown = 0;
    this.reloadTimer = SHELL_RELOAD;
    this.recoil = 0;
    this.bob = 0;
    this.engineLoad = 0;
    this.hitRadius = 3.4;
    this.hitHeight = 1.5;
    this.hittable = true;
    this.friendly = true;
    this.lastBoundaryWarn = -10;
    this.shotsFired = 0;
    this.shotsHit = 0;
  };

  Player.prototype.respawn = function (spawn) {
    this.reset(spawn);
    this.invulnerable = 3;
  };

  /**
   * @param {Object} world {terrain, effects, audio, weapons, time}
   * @param {Object} input BZ.Input
   */
  Player.prototype.update = function (dt, world, input) {
    var terrain = world.terrain;

    if (this.dead) {
      this.respawnTimer -= dt;
      this.speed = util.approach(this.speed, 0, 4, dt);
      return;
    }

    if (this.invulnerable > 0) this.invulnerable -= dt;
    this.cannonCooldown -= dt;
    this.missileCooldown -= dt;
    this.recoil = util.approach(this.recoil, 0, 9, dt);

    /* --- throttle and steering --- */
    var fwd = input.isDown('forward');
    var back = input.isDown('back');
    var left = input.isDown('turnLeft');
    var right = input.isDown('turnRight');
    var brake = input.isDown('brake');

    if (this.tankControls) {
      /* Dual lever, like the cabinet's two throttle handles:
       * W/S drive the right track, A/D the left. */
      var lt = (input.isDown('turnRight') ? 1 : 0) - (input.isDown('turnLeft') ? 1 : 0);
      var rt = (input.isDown('forward') ? 1 : 0) - (input.isDown('back') ? 1 : 0);
      this.throttle = (lt + rt) * 0.5;
      var turn = (rt - lt) * 0.5;
      if (turn !== 0) this.yaw = util.wrapAngle(this.yaw - turn * TURN_RATE * 1.8 * dt);
    } else {
      this.throttle = (fwd ? 1 : 0) - (back ? 1 : 0);
      var steer = (right ? 1 : 0) - (left ? 1 : 0);
      /* Pivot in place, but turn slower at speed, like a real tracked vehicle. */
      var speedFactor = 1 - util.clamp(Math.abs(this.speed) / MAX_FORWARD, 0, 1) * 0.45;
      if (steer !== 0) {
        var dir = this.speed < -0.2 ? -1 : 1;
        this.yaw = util.wrapAngle(this.yaw + steer * TURN_RATE * speedFactor * dt * dir);
      }
    }

    if (brake) {
      this.speed = util.approach(this.speed, 0, BRAKE * 1.6, dt);
    }

    /* --- longitudinal physics with slope drag --- */
    var dir = util.dirFromYawPitch(this.yaw, 0);
    var slope = terrain ? terrain.slopeAhead(this.x, this.z, this.yaw, 6) : 0;
    var target;

    if (this.throttle !== 0) {
      var forward = this.throttle > 0;
      var travelSlope = forward ? slope : -slope;
      var targetSpeed = Math.abs(this.throttle) * (forward ? MAX_FORWARD : MAX_REVERSE);
      /* Measure the grade along the commanded travel direction. Uphill drag
       * can stall the tank at zero speed. */
      targetSpeed -= travelSlope * (travelSlope > 0 ? (forward ? 34 : 34 * 0.35) : 12);
      target = Math.max(0, targetSpeed) * Math.sign(this.throttle);
      /* Too steep to climb: the tracks spin and the tank stalls. */
      if (this.throttle > 0 && slope > 0.62 && Math.abs(this.speed) < 3) target = 0;
    } else {
      /* Coasting: drivetrain drag holds the tank on moderate grades, so it only
       * rolls away on ground steep enough to actually slide on. */
      target = slope < -0.22 ? -slope * 14 : (slope > 0.26 ? -slope * 14 : 0);
    }

    var rate = this.throttle !== 0 ? ACCEL : FRICTION;
    if ((this.throttle > 0 && this.speed < 0) || (this.throttle < 0 && this.speed > 0)) {
      rate = BRAKE;
    }
    this.speed = util.approach(this.speed, target, rate, dt);
    if (Math.abs(this.speed) < 0.12) this.speed = 0;

    this.vx = dir.x * this.speed;
    this.vz = dir.z * this.speed;
    var startX = this.x, startZ = this.z;
    if (terrain) {
      if (terrain.moveGround(this, this.vx * dt, this.vz * dt, 5)) {
        this.vx = (this.x - startX) / dt;
        this.vz = (this.z - startZ) / dt;
        if (this.vx === 0 && this.vz === 0) this.speed = 0;
      }
    } else {
      this.x += this.vx * dt;
      this.z += this.vz * dt;
    }
    this.engineLoad = util.clamp(Math.abs(this.throttle) * 0.6 + Math.abs(this.speed) / MAX_FORWARD * 0.4, 0, 1);

    if (terrain) {
      var ground = terrain.heightAt(this.x, this.z);
      var prevY = this.y;
      this.y = util.approach(this.y, ground, 14, dt);
      this.vy = (this.y - prevY) / Math.max(dt, 1e-4);

      var n = terrain.normalAt(this.x, this.z, this._n || (this._n = util.vec3()));
      var fwdDot = n.x * dir.x + n.z * dir.z;
      this.hullPitch = util.approach(this.hullPitch, -Math.asin(util.clamp(fwdDot, -1, 1)) * 0.9, 8, dt);
      var rightV = util.vCross(dir, n);
      this.hullRoll = util.approach(this.hullRoll, Math.asin(util.clamp(rightV.y, -1, 1)) * 0.75, 7, dt);

      if (terrain.clampToField(this, 2)) {
        this.speed *= 0.35;
        if (world.time - this.lastBoundaryWarn > 1.2) {
          this.lastBoundaryWarn = world.time;
          if (world.audio) world.audio.play('boundary');
        }
      }
    }

    /* Ride bob so the world feels connected to the tracks. */
    this.bob += dt * (2 + Math.abs(this.speed) * 0.55);
    var bobAmp = util.clamp(Math.abs(this.speed) / MAX_FORWARD, 0, 1) * 0.055;

    /* --- turret --- */
    var traverse = input.axis('turretLeft', 'turretRight');
    var mouse = input.consumeMouseAim();
    if (traverse !== 0) {
      this.turretYaw = util.wrapAngle(this.turretYaw + traverse * TURRET_RATE * dt);
    }
    if (mouse) {
      this.turretYaw = util.wrapAngle(this.turretYaw + mouse.dx * 1.35);
      this.barrelPitch = util.clamp(this.barrelPitch - mouse.dy * 1.1, PITCH_MIN, PITCH_MAX);
    }
    var elev = input.axis('aimDown', 'aimUp');
    if (elev !== 0) {
      this.barrelPitch = util.clamp(this.barrelPitch + elev * 0.85 * dt, PITCH_MIN, PITCH_MAX);
    }
    if (input.pressed('periscope')) {
      this.periscope = !this.periscope;
      if (world.audio) world.audio.play('ui');
    }

    /* --- ammo --- */
    if (this.shells < SHELL_MAX) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.shells++;
        this.reloadTimer = SHELL_RELOAD;
      }
    } else {
      this.reloadTimer = SHELL_RELOAD;
    }

    /* --- firing --- */
    var fired = false, launched = false;
    if (input.isDown('fire') && this.cannonCooldown <= 0 && this.shells > 0) {
      fired = this.fireCannon(world);
    }
    if (input.pressed('missile')) {
      if (this.missileCooldown <= 0 && this.missiles > 0) launched = this.fireMissile(world);
      world.missileNotice = 1.2;
    }
    if ((fired || launched) && world.audio) {
      if (fired) world.audio.play('fire');
      if (launched) world.audio.play('missile');
    }

    /* --- camera --- */
    var aimYaw = util.wrapAngle(this.yaw + this.turretYaw);
    var cam = this.camera;
    if (this.thirdPerson) {
      var hd = util.dirFromYawPitch(this.yaw, 0);
      cam.x = this.x - hd.x * 26;
      cam.z = this.z - hd.z * 26;
      cam.y = this.y + 11 + (terrain ? terrain.heightAt(cam.x, cam.z) : 0) * 0.0;
      cam.yaw = this.yaw;
      cam.pitch = -0.34;
    } else {
      cam.x = this.x;
      cam.z = this.z;
      cam.y = this.y + EYE_HEIGHT + Math.sin(this.bob) * bobAmp - this.recoil * 0.45;
      cam.yaw = aimYaw;
      cam.pitch = util.clamp(this.barrelPitch + this.hullPitch * 0.55 - this.recoil * 0.5, -1.2, 1.2);
    }
    cam.fov = this.periscope ? PERISCOPE_FOV : FOV;
  };

  /* Muzzle world position and aim angles, shared by firing and the HUD. */
  Player.prototype.muzzlePoint = function () {
    var aimYaw = util.wrapAngle(this.yaw + this.turretYaw);
    var d = util.dirFromYawPitch(aimYaw, this.barrelPitch + this.hullPitch * 0.4);
    var out = this._muzzle || (this._muzzle = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 });
    out.x = this.x + d.x * 7.6;
    out.y = this.y + 2.3 + d.y * 7.6;
    out.z = this.z + d.z * 7.6;
    out.yaw = aimYaw;
    out.pitch = this.barrelPitch + this.hullPitch * 0.4;
    return out;
  };

  Player.prototype.fireCannon = function (world) {
    var m = this.muzzlePoint();
    var shell = world.weapons.fireShell(world, {
      x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: m.pitch, hostile: false, owner: this
    });
    if (!shell) return false;
    if (world.weaponStats) world.weaponStats.shell.fired++;
    if (world.effects) world.effects.muzzle(shell.x, shell.y, shell.z, m.yaw, m.pitch, BZ.Renderer.COLOR.SHELL);
    this.shells--;
    this.cannonCooldown = CANNON_COOLDOWN;
    this.recoil = 1;
    this.shotsFired++;
    if (world.renderer) world.renderer.shake(1.6);
    return true;
  };

  Player.prototype.missileLaunchPoint = function () {
    var m = this.muzzlePoint();
    /* Missiles leave from the side of the turret so they do not cross the barrel. */
    var side = util.dirFromYawPitch(m.yaw + Math.PI / 2, 0);
    return {
      x: m.x + side.x * 2, y: m.y + 0.3, z: m.z + side.z * 2,
      yaw: m.yaw, pitch: Math.max(0.06, m.pitch), hostile: false, owner: this
    };
  };

  Player.prototype.fireMissile = function (world) {
    var missile = world.weapons.fireMissile(world, this.missileLaunchPoint());
    if (!missile) return false;
    if (world.weaponStats) world.weaponStats.missile.fired++;
    if (world.effects) {
      world.effects.muzzle(missile.x, missile.y, missile.z, missile.aimYaw, missile.aimPitch,
        BZ.Renderer.COLOR.MISSILE);
    }
    this.missiles--;
    this.missileCooldown = MISSILE_COOLDOWN;
    if (world.renderer) world.renderer.shake(1.1);
    return true;
  };

  Player.prototype.damage = function (world, amount, source, kind) {
    if (!this.alive || this.dead || this.invulnerable > 0) return false;
    this.kill(world, source, kind);
    return true;
  };

  Player.prototype.kill = function (world, source, kind) {
    if (this.dead) return;
    this.dead = true;
    this.alive = false;
    this.speed = 0;
    this.respawnTimer = 2.4;
    if (world.effects) {
      world.effects.explosion(this.x, this.y + 1.6, this.z, {
        size: 11, color: BZ.Renderer.COLOR.PLAYER, big: true, shards: 14
      });
    }
    if (world.audio) world.audio.play('death');
    if (world.renderer) world.renderer.shake(16);
  };

  /* Called by the world when the respawn timer expires. */
  Player.prototype.readyToRespawn = function () {
    return this.dead && this.respawnTimer <= 0;
  };

  Player.prototype.render = function (renderer, world) {
    if (!this.alive) return;
    if (!this.thirdPerson) return; /* first person: no hull on screen */
    var hull = BZ.meshes.get('playerHull');
    var turret = BZ.meshes.get('playerTurret');
    var t = this._t || (this._t = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, scale: 1 });
    var blink = this.invulnerable > 0 && Math.floor(this.invulnerable * 12) % 2 === 0;
    var inten = blink ? 0.35 : 1;

    t.x = this.x; t.y = this.y; t.z = this.z;
    t.yaw = this.yaw; t.pitch = this.hullPitch; t.roll = this.hullRoll; t.scale = 1;
    BZ.drawMesh(renderer, hull, t, { color: BZ.Renderer.COLOR.PLAYER, intensity: inten });

    t.yaw = util.wrapAngle(this.yaw + this.turretYaw);
    t.pitch = this.barrelPitch + this.hullPitch * 0.4;
    t.roll = 0;
    BZ.drawMesh(renderer, turret, t, { color: BZ.Renderer.COLOR.PLAYER, intensity: inten });
  };

  Player.LIMITS = {
    MAX_FORWARD: MAX_FORWARD, MAX_REVERSE: MAX_REVERSE, TURN_RATE: TURN_RATE,
    TURRET_RATE: TURRET_RATE, PITCH_MIN: PITCH_MIN, PITCH_MAX: PITCH_MAX,
    SHELL_MAX: SHELL_MAX, MISSILE_MAX: MISSILE_MAX, SHELL_RELOAD: SHELL_RELOAD,
    CANNON_COOLDOWN: CANNON_COOLDOWN, FOV: FOV, PERISCOPE_FOV: PERISCOPE_FOV
  };

  BZ.Player = Player;
})(typeof globalThis !== 'undefined' ? globalThis : this);
