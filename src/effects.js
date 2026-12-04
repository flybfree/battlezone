/* Battlezone - explosions and transient effects.
 *
 * The original's explosions were an expanding wireframe ball with spokes
 * radiating out of it, plus a handful of tumbling debris lines. Everything
 * here is decorative: no effect ever touches gameplay state.
 */
(function (root) {
  'use strict';

  var BZ = root.BZ || (root.BZ = {});
  var util = BZ.util;

  var KIND = { BLAST: 0, SHARD: 1, FLASH: 2, PULSE: 3, SMOKE: 4 };

  function Effects(opts) {
    opts = opts || {};
    this.rng = util.makeRandom(opts.seed != null ? opts.seed : 9001);
    this.items = [];
    this.pool = [];
    this.maxItems = opts.maxItems || 260;
    this.gravity = 9.8 * 2.2;
    this._spokes = null;
  }

  Effects.prototype.reset = function () {
    while (this.items.length) this.pool.push(this.items.pop());
  };

  Effects.prototype._spawn = function () {
    if (this.items.length >= this.maxItems) return null;
    var it = this.pool.pop();
    if (!it) {
      it = {
        kind: 0, x: 0, y: 0, z: 0, age: 0, life: 1, size: 1, color: 0,
        vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, roll: 0,
        avx: 0, avy: 0, avz: 0, seed: 0, bounce: 0
      };
    }
    this.items.push(it);
    return it;
  };

  /**
   * Fireball plus debris.
   * @param {Object} opts {size, color, big, shards, intensity}
   */
  Effects.prototype.explosion = function (x, y, z, opts) {
    opts = opts || {};
    var size = opts.size != null ? opts.size : 6;
    var color = opts.color != null ? opts.color : BZ.Renderer.COLOR.EFFECT;
    var rng = this.rng;

    var blast = this._spawn();
    if (blast) {
      blast.kind = KIND.BLAST;
      blast.x = x; blast.y = y; blast.z = z;
      blast.age = 0;
      blast.life = opts.big ? 1.15 : 0.62;
      blast.size = size * (opts.big ? 1.7 : 1);
      blast.color = color;
      blast.yaw = rng() * util.TAU;
      blast.roll = rng() * util.TAU;
      blast.seed = rng() * 1000;
    }

    var shards = opts.shards != null ? opts.shards : (opts.big ? 11 : 6);
    for (var i = 0; i < shards; i++) {
      var s = this._spawn();
      if (!s) break;
      var a = rng() * util.TAU;
      var elev = util.randRange(rng, 0.15, 1.25);
      var sp = util.randRange(rng, 8, 26) * (opts.big ? 1.4 : 1);
      s.kind = KIND.SHARD;
      s.x = x; s.y = y + 0.5; s.z = z;
      s.vx = Math.cos(a) * Math.cos(elev) * sp;
      s.vy = Math.sin(elev) * sp;
      s.vz = Math.sin(a) * Math.cos(elev) * sp;
      s.age = 0;
      s.life = util.randRange(rng, 0.7, 1.7);
      s.size = util.randRange(rng, 0.5, 1.5) * (opts.big ? 1.5 : 1);
      s.color = color;
      s.yaw = rng() * util.TAU;
      s.pitch = rng() * util.TAU;
      s.roll = rng() * util.TAU;
      s.avx = util.randRange(rng, -7, 7);
      s.avy = util.randRange(rng, -7, 7);
      s.avz = util.randRange(rng, -7, 7);
      s.bounce = 0;
    }

    for (var p = 0; p < (opts.big ? 5 : 3); p++) {
      var sm = this._spawn();
      if (!sm) break;
      sm.kind = KIND.SMOKE;
      sm.x = x + util.randRange(rng, -size * 0.4, size * 0.4);
      sm.y = y + util.randRange(rng, 0, size * 0.3);
      sm.z = z + util.randRange(rng, -size * 0.4, size * 0.4);
      sm.vy = util.randRange(rng, 1.5, 5);
      sm.age = -p * 0.05;
      sm.life = util.randRange(rng, 0.5, 1.1);
      sm.size = size * util.randRange(rng, 0.35, 0.8);
      sm.color = color;
      sm.yaw = rng() * util.TAU;
    }
  };

  /* Muzzle flash: a short burst of lines along the barrel axis. */
  Effects.prototype.muzzle = function (x, y, z, yaw, pitch, color) {
    var it = this._spawn();
    if (!it) return;
    it.kind = KIND.FLASH;
    it.x = x; it.y = y; it.z = z;
    it.yaw = yaw; it.pitch = pitch;
    it.age = 0; it.life = 0.09;
    it.size = 2.6;
    it.color = color != null ? color : BZ.Renderer.COLOR.SHELL;
  };

  /* The pulsing polygon an enemy materialises out of. */
  Effects.prototype.spawnPulse = function (x, y, z, color) {
    var it = this._spawn();
    if (!it) return;
    it.kind = KIND.PULSE;
    it.x = x; it.y = y; it.z = z;
    it.age = 0; it.life = 1.6;
    it.size = 7;
    it.color = color != null ? color : BZ.Renderer.COLOR.ENEMY;
    it.yaw = 0;
  };

  Effects.prototype.smokePuff = function (x, y, z, color) {
    var it = this._spawn();
    if (!it) return;
    it.kind = KIND.SMOKE;
    it.x = x; it.y = y; it.z = z;
    it.vy = 2.5;
    it.age = 0; it.life = 0.7;
    it.size = 2.2;
    it.color = color != null ? color : BZ.Renderer.COLOR.EFFECT;
    it.yaw = this.rng() * util.TAU;
  };

  Effects.prototype.update = function (dt, terrain) {
    var items = this.items;
    for (var i = items.length - 1; i >= 0; i--) {
      var it = items[i];
      it.age += dt;
      if (it.age >= it.life) {
        items[i] = items[items.length - 1];
        items.pop();
        this.pool.push(it);
        continue;
      }
      if (it.kind === KIND.SHARD) {
        it.vy -= this.gravity * dt;
        it.x += it.vx * dt;
        it.y += it.vy * dt;
        it.z += it.vz * dt;
        it.yaw += it.avx * dt;
        it.pitch += it.avy * dt;
        it.roll += it.avz * dt;
        if (terrain) {
          var ground = terrain.heightAt(it.x, it.z);
          if (it.y < ground) {
            it.y = ground;
            if (it.bounce < 2 && Math.abs(it.vy) > 3) {
              it.vy = -it.vy * 0.35;
              it.vx *= 0.55; it.vz *= 0.55;
              it.avx *= 0.6; it.avy *= 0.6; it.avz *= 0.6;
              it.bounce++;
            } else {
              it.vy = 0;
              it.vx *= 0.8; it.vz *= 0.8;
              it.avx *= 0.7; it.avy *= 0.7; it.avz *= 0.7;
            }
          }
        }
      } else if (it.kind === KIND.SMOKE) {
        it.y += it.vy * dt;
        it.vy *= 0.96;
      } else if (it.kind === KIND.PULSE) {
        it.yaw += dt * 2.4;
      }
    }
  };

  Effects.prototype.render = function (renderer) {
    var items = this.items;
    var mesh = BZ.meshes.get('icosahedron');
    var shardMesh = BZ.meshes.get('shard');
    var pulseMesh = BZ.meshes.get('spawnMarker');
    var t = this._t || (this._t = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, scale: 1 });

    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.age < 0) continue;
      var t01 = it.age / it.life;

      if (it.kind === KIND.BLAST) {
        /* Fast out, slow stop: easeOut on the radius, linear fade on the beam. */
        var grow = 1 - (1 - t01) * (1 - t01);
        var radius = it.size * grow;
        var inten = (1 - t01) * (1 - t01) * 0.9 + 0.1;
        t.x = it.x; t.y = it.y; t.z = it.z;
        t.yaw = it.yaw + t01 * 1.6; t.pitch = 0; t.roll = it.roll + t01;
        t.scale = radius;
        BZ.drawMesh(renderer, mesh, t, {
          color: it.color, intensity: inten, fill: false
        });
        /* Spokes: one line per icosahedron vertex, reaching a little further. */
        var v = mesh.v, n = mesh.count;
        var cy = Math.cos(t.yaw), sy = Math.sin(t.yaw);
        for (var k = 0; k < n; k++) {
          var lx = v[k * 3] * radius * 1.45;
          var ly = v[k * 3 + 1] * radius * 1.45;
          var lz = v[k * 3 + 2] * radius * 1.45;
          renderer.pushSeg(
            it.x, it.y, it.z,
            it.x + lx * cy + lz * sy, it.y + ly, it.z - lx * sy + lz * cy,
            { color: it.color, intensity: inten * 0.75 }
          );
        }
      } else if (it.kind === KIND.SHARD) {
        var fade = 1 - t01;
        t.x = it.x; t.y = it.y; t.z = it.z;
        t.yaw = it.yaw; t.pitch = it.pitch; t.roll = it.roll;
        t.scale = it.size;
        BZ.drawMesh(renderer, shardMesh, t, {
          color: it.color, intensity: fade * 0.85, fill: false
        });
      } else if (it.kind === KIND.FLASH) {
        var f = 1 - t01;
        var d = util.dirFromYawPitch(it.yaw, it.pitch);
        var px = -d.z, pz = d.x; /* barrel right vector */
        for (var s2 = 0; s2 < 5; s2++) {
          var spread = (s2 - 2) * 0.28 * it.size * f;
          var len = it.size * (0.6 + 0.8 * f) * (s2 === 2 ? 1.4 : 1);
          renderer.pushSeg(
            it.x, it.y, it.z,
            it.x + d.x * len + px * spread,
            it.y + d.y * len,
            it.z + d.z * len + pz * spread,
            { color: it.color, intensity: f }
          );
        }
      } else if (it.kind === KIND.PULSE) {
        var pulse = 0.55 + 0.45 * Math.sin(t01 * Math.PI * 6);
        t.x = it.x; t.y = it.y + 3 + Math.sin(t01 * Math.PI) * 2.5; t.z = it.z;
        t.yaw = it.yaw; t.pitch = 0; t.roll = 0;
        t.scale = it.size * (0.35 + t01 * 0.9);
        BZ.drawMesh(renderer, pulseMesh, t, {
          color: it.color, intensity: pulse, fill: false
        });
      } else if (it.kind === KIND.SMOKE) {
        var sf = (1 - t01) * 0.5;
        var r = it.size * (0.5 + t01 * 1.6);
        for (var q = 0; q < 3; q++) {
          var a = it.yaw + q * 2.094;
          renderer.pushSeg(
            it.x + Math.cos(a) * r, it.y, it.z + Math.sin(a) * r,
            it.x + Math.cos(a + 2.094) * r, it.y + r * 0.3, it.z + Math.sin(a + 2.094) * r,
            { color: it.color, intensity: sf }
          );
        }
      }
    }
  };

  Effects.prototype.count = function () { return this.items.length; };

  BZ.Effects = Effects;
  BZ.Effects.KIND = KIND;
})(typeof globalThis !== 'undefined' ? globalThis : this);
