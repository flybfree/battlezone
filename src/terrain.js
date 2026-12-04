/* Battlezone - procedural terrain.
 *
 * A heightmap sampled bilinearly for tank placement, plus a level-of-detail
 * grid emitter for the renderer. Close cells are drawn at full resolution and
 * the stride doubles with distance, which keeps the wireframe density roughly
 * constant on screen the way the original's fixed draw list did.
 */
(function (root) {
  'use strict';

  var BZ = root.BZ || (root.BZ = {});
  var util = BZ.util;

  /* Ring boundaries in world units, with the cell stride used past each one. */
  var LOD_RINGS = [
    { r: 130, stride: 1 },
    { r: 320, stride: 2 },
    { r: 620, stride: 4 },
    { r: 1200, stride: 8 }
  ];

  /**
   * @param {Object} opts {seed, size (world units across), sample (heightmap spacing),
   *                       cell (base wireframe cell size)}
   */
  function Terrain(opts) {
    opts = opts || {};
    this.seed = (opts.seed != null ? opts.seed : 1337) >>> 0;
    this.size = opts.size || 2048;
    this.half = this.size / 2;
    this.sample = opts.sample || 4;
    this.cell = opts.cell || 16;
    this.n = Math.floor(this.size / this.sample) + 1;
    this.heights = new Float32Array(this.n * this.n);
    this.maxHeight = 0;
    this.structures = [];
    this.generate();
    if (opts.structures) this.placeStructures();
  }

  /* Each piece uses the same dimensions for rendering and collision. Local
   * boxes are [x offset, base height, z offset, width, height, depth]. */
  var STRUCTURE_PARTS = {
    bunker: [[0, 0, 0, 24, 7, 16], [0, 7, 0, 17, 3, 11]],
    barrier: [[0, 0, 0, 16, 4, 5]],
    block: [[0, 0, 0, 8, 7, 8]]
  };

  Terrain.prototype.addStructure = function (kind, x, z, scale) {
    var parts = STRUCTURE_PARTS[kind];
    var ground = this.heightAt(x, z);
    var mesh = new BZ.Mesh();
    var boxes = parts.map(function (part) {
      var cx = x + part[0] * scale, cz = z + part[2] * scale;
      var hw = part[3] * scale / 2, hd = part[5] * scale / 2;
      var bottom = ground + (part[1] ? part[1] * scale : -3);
      var top = ground + (part[1] + part[4]) * scale;
      mesh.box(cx - x, (bottom + top) / 2 - ground, cz - z, hw * 2, top - bottom, hd * 2);
      return { min: [cx - hw, bottom, cz - hd], max: [cx + hw, top, cz + hd] };
    });
    var structure = { kind: kind, x: x, y: ground, z: z, boxes: boxes, mesh: mesh.finalize() };
    this.structures.push(structure);
    return structure;
  };

  Terrain.prototype.placeStructures = function () {
    var rng = util.makeRandom(this.seed ^ 0x54d7);
    var kinds = ['bunker', 'barrier', 'block'];
    /* Keep the starting lane and scripted objectives clear. Put recognizable
     * structures either side of the initial view. */
    this.addStructure('bunker', -53, 115, 1);
    this.addStructure('barrier', 48, 123, 1.15);
    this.addStructure('block', 72, 106, 0.8);
    var limit = this.half - 100;
    for (var i = 0; i < 140 && this.structures.length < 44; i++) {
      var x = util.randRange(rng, -limit, limit), z = util.randRange(rng, -limit, limit);
      if (Math.abs(x) < 135 && z > -60 && z < 490) continue;
      var slopeX = Math.abs(this.heightAt(x + 10, z) - this.heightAt(x - 10, z));
      var slopeZ = Math.abs(this.heightAt(x, z + 10) - this.heightAt(x, z - 10));
      if (slopeX > 4 || slopeZ > 4 || this.blocksGround(x, z, 34)) continue;
      this.addStructure(kinds[Math.floor(rng() * kinds.length)], x, z, util.randRange(rng, 0.7, 1.4));
    }
  };

  Terrain.prototype.blocksGround = function (x, z, clearance) {
    for (var i = 0; i < this.structures.length; i++) {
      var box = this.structures[i].boxes[0];
      if (x > box.min[0] - clearance && x < box.max[0] + clearance &&
          z > box.min[2] - clearance && z < box.max[2] + clearance) return true;
    }
    return false;
  };

  /* Ground movers take one axis at a time, so a glancing collision slides
   * along the wall instead of stopping both components of motion. */
  Terrain.prototype.moveGround = function (pos, dx, dz, clearance) {
    var x = pos.x, z = pos.z;
    if (!this.blocksGround(x + dx, z, clearance)) pos.x += dx;
    if (!this.blocksGround(pos.x, z + dz, clearance)) pos.z += dz;
    return (dx !== 0 && pos.x === x) || (dz !== 0 && pos.z === z);
  };

  function intersectBox(box, origin, delta, limit) {
    var enter = 0, exit = limit;
    for (var axis = 0; axis < 3; axis++) {
      if (Math.abs(delta[axis]) < 1e-9) {
        if (origin[axis] < box.min[axis] || origin[axis] > box.max[axis]) return null;
      } else {
        var a = (box.min[axis] - origin[axis]) / delta[axis];
        var b = (box.max[axis] - origin[axis]) / delta[axis];
        enter = Math.max(enter, Math.min(a, b));
        exit = Math.min(exit, Math.max(a, b));
        if (enter > exit) return null;
      }
    }
    return enter;
  }

  Terrain.prototype.traceStructures = function (ax, ay, az, bx, by, bz) {
    var start = [ax, ay, az], delta = [bx - ax, by - ay, bz - az];
    var nearest = null;
    for (var i = 0; i < this.structures.length; i++) {
      var boxes = this.structures[i].boxes;
      for (var j = 0; j < boxes.length; j++) {
        var hit = intersectBox(boxes[j], start, delta, nearest === null ? 1 : nearest);
        if (hit !== null) nearest = hit;
      }
    }
    return nearest;
  };

  Terrain.prototype.renderStructures = function (renderer, intensity) {
    var opts = { color: BZ.Renderer.COLOR.TERRAIN, intensity: intensity };
    var range = renderer.drawDistance + 28;
    for (var i = 0; i < this.structures.length; i++) {
      var item = this.structures[i];
      if (Math.hypot(item.x - renderer.camera.x, item.z - renderer.camera.z) <= range) {
        BZ.drawMesh(renderer, item.mesh, item, opts);
      }
    }
  };

  Terrain.prototype.generate = function () {
    var rng = util.makeRandom(this.seed);
    var n = this.n, half = this.half, sample = this.sample;

    /* A handful of gaussian hills on top of fractal noise give the field
     * readable landmarks instead of uniform noise. */
    var hills = [];
    var hillCount = 26;
    for (var i = 0; i < hillCount; i++) {
      hills.push({
        x: util.randRange(rng, -half * 0.95, half * 0.95),
        z: util.randRange(rng, -half * 0.95, half * 0.95),
        r: util.randRange(rng, 55, 190),
        h: util.randRange(rng, 12, 52) * (util.chance(rng, 0.25) ? -1 : 1)
      });
    }

    var maxH = 0;
    for (var iz = 0; iz < n; iz++) {
      var wz = -half + iz * sample;
      for (var ix = 0; ix < n; ix++) {
        var wx = -half + ix * sample;

        var h = util.fbm(wx / 260, wz / 260, 4, this.seed) * 24;
        h += util.fbm(wx / 74, wz / 74, 3, this.seed + 7717) * 5.5;
        h += util.fbm(wx / 17, wz / 17, 2, this.seed + 4211) * 1.1;

        for (var k = 0; k < hills.length; k++) {
          var hill = hills[k];
          var dx = wx - hill.x, dz = wz - hill.z;
          var d2 = dx * dx + dz * dz;
          var r2 = hill.r * hill.r;
          if (d2 < r2 * 4) {
            var t = d2 / r2;
            h += hill.h * Math.exp(-t * 1.6);
          }
        }

        /* Keep the centre flat so the player always spawns on level ground. */
        var dc = Math.sqrt(wx * wx + wz * wz);
        if (dc < 120) {
          var blend = util.smoothstep(40, 120, dc);
          h *= blend;
        }

        /* Rim the field so the boundary reads as a plateau edge. */
        var edge = this.half - Math.max(Math.abs(wx), Math.abs(wz));
        if (edge < 90) h += (90 - edge) * 0.35;

        this.heights[iz * n + ix] = h;
        var ah = h < 0 ? -h : h;
        if (ah > maxH) maxH = ah;
      }
    }
    this.maxHeight = maxH;
  };

  /* Bilinear height sample, clamped at the field edge. Non-finite input reads
   * as sea level: a stray NaN in the sim should degrade, never cascade. */
  Terrain.prototype.heightAt = function (x, z) {
    if (!(x >= -1e9 && x <= 1e9)) x = 0;
    if (!(z >= -1e9 && z <= 1e9)) z = 0;
    var s = this.sample, n = this.n, half = this.half;
    var fx = (x + half) / s, fz = (z + half) / s;
    if (fx < 0) fx = 0; else if (fx > n - 1.001) fx = n - 1.001;
    if (fz < 0) fz = 0; else if (fz > n - 1.001) fz = n - 1.001;
    var ix = fx | 0, iz = fz | 0;
    var tx = fx - ix, tz = fz - iz;
    var row = iz * n, next = row + n;
    var h = this.heights;
    return util.bilinear(h[row + ix], h[row + ix + 1], h[next + ix], h[next + ix + 1], tx, tz);
  };

  /* Surface normal via central differences. */
  Terrain.prototype.normalAt = function (x, z, out) {
    var e = this.sample;
    var hl = this.heightAt(x - e, z), hr = this.heightAt(x + e, z);
    var hd = this.heightAt(x, z - e), hu = this.heightAt(x, z + e);
    var nx = (hl - hr), ny = 2 * e, nz = (hd - hu);
    var l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    out.x = nx / l; out.y = ny / l; out.z = nz / l;
    return out;
  };

  /* Height difference over `dist` in the direction of `yaw`; used for slope checks. */
  Terrain.prototype.slopeAhead = function (x, z, yaw, dist) {
    var d = util.dirFromYawPitch(yaw, 0);
    return (this.heightAt(x + d.x * dist, z + d.z * dist) - this.heightAt(x, z)) / dist;
  };

  Terrain.prototype.isInside = function (x, z, margin) {
    margin = margin || 0;
    var lim = this.half - 24 - margin;
    return x >= -lim && x <= lim && z >= -lim && z <= lim;
  };

  /* Pull a position back inside the playfield, returning true if it was clamped. */
  Terrain.prototype.clampToField = function (pos, margin) {
    margin = margin || 0;
    var lim = this.half - 24 - margin;
    var clamped = false;
    if (pos.x < -lim) { pos.x = -lim; clamped = true; }
    else if (pos.x > lim) { pos.x = lim; clamped = true; }
    if (pos.z < -lim) { pos.z = -lim; clamped = true; }
    else if (pos.z > lim) { pos.z = lim; clamped = true; }
    return clamped;
  };

  /* Dig a crater; big explosions leave their mark on the wireframe. */
  Terrain.prototype.crater = function (x, z, radius, depth) {
    var s = this.sample, n = this.n, half = this.half;
    var ix0 = Math.max(0, Math.floor((x - radius + half) / s));
    var ix1 = Math.min(n - 1, Math.ceil((x + radius + half) / s));
    var iz0 = Math.max(0, Math.floor((z - radius + half) / s));
    var iz1 = Math.min(n - 1, Math.ceil((z + radius + half) / s));
    for (var iz = iz0; iz <= iz1; iz++) {
      for (var ix = ix0; ix <= ix1; ix++) {
        var wx = -half + ix * s, wz = -half + iz * s;
        var dx = wx - x, dz = wz - z;
        var d = Math.sqrt(dx * dx + dz * dz);
        if (d >= radius) continue;
        var t = d / radius;
        /* Bowl in the middle, a raised lip near the rim. */
        var bowl = -depth * (1 - t * t);
        var lip = depth * 0.35 * util.smoothstep(0.65, 1, t) * (1 - util.smoothstep(1, 1.25, t));
        this.heights[iz * n + ix] += bowl + lip;
      }
    }
  };

  /**
   * Emit the terrain mesh as filled-and-stroked quads.
   * @param {Object} renderer
   * @param {Object} opts {color, intensity, showGrid}
   */
  Terrain.prototype.render = function (renderer, opts) {
    opts = opts || {};
    var cam = renderer.camera;
    var color = opts.color != null ? opts.color : BZ.Renderer.COLOR.TERRAIN;
    var baseIntensity = opts.intensity != null ? opts.intensity : 1;
    var verts = this._quad || (this._quad = new Float64Array(12));
    var h = this.heights, n = this.n, s = this.sample, half = this.half;

    /* Sample the heightmap directly (nearest cell) for speed: the wireframe is
     * a grid, so snapping to cell centres is invisible. */
    function sampleCell(gx, gz) {
      var ix = (gx + half) / s, iz = (gz + half) / s;
      if (ix < 0) ix = 0; else if (ix > n - 1) ix = n - 1;
      if (iz < 0) iz = 0; else if (iz > n - 1) iz = n - 1;
      return h[(iz | 0) * n + (ix | 0)];
    }

    var emitted = 0;
    var viewDist = Math.min(renderer.drawDistance, this.half * 1.5);
    for (var ring = 0; ring < LOD_RINGS.length; ring++) {
      var spec = LOD_RINGS[ring];
      var cell = this.cell * spec.stride;
      var r = Math.min(spec.r, viewDist);
      var inner = ring > 0 ? Math.min(LOD_RINGS[ring - 1].r, viewDist) : 0;
      if (r <= inner) continue;

      var x0 = Math.floor((cam.x - r) / cell) * cell;
      var x1 = cam.x + r;
      var z0 = Math.floor((cam.z - r) / cell) * cell;
      var z1 = cam.z + r;

      for (var wz = z0; wz < z1; wz += cell) {
        for (var wx = x0; wx < x1; wx += cell) {
          var mx = wx + cell * 0.5, mz = wz + cell * 0.5;
          var ddx = mx - cam.x, ddz = mz - cam.z;
          var dist = Math.sqrt(ddx * ddx + ddz * ddz);
          if (dist < inner || dist > r) continue;

          var h00 = sampleCell(wx, wz);
          var h10 = sampleCell(wx + cell, wz);
          var h01 = sampleCell(wx, wz + cell);
          var h11 = sampleCell(wx + cell, wz + cell);

          /* Backface-free: skip flat distant cells, they only add flicker. */
          if (dist > 200) {
            var rough = Math.abs(h00 - h11) + Math.abs(h10 - h01);
            if (rough < 0.35) continue;
          }

          verts[0] = wx; verts[1] = h00; verts[2] = wz;
          verts[3] = wx + cell; verts[4] = h10; verts[5] = wz;
          verts[6] = wx + cell; verts[7] = h11; verts[8] = wz + cell;
          verts[9] = wx; verts[10] = h01; verts[11] = wz + cell;

          var fade = baseIntensity;
          if (dist > r * 0.7) fade *= util.smoothstep(1, 0.7, dist / r);

          renderer.pushPoly(verts, 4, {
            color: color,
            intensity: fade,
            fill: true,
            stroke: true
          });
          emitted++;
        }
      }
    }
    return emitted;
  };

  /* The playfield edge: a low wireframe fence so the limit is readable. */
  Terrain.prototype.renderBoundary = function (renderer) {
    var cam = renderer.camera;
    var lim = this.half - 24;
    var post = 40;
    var color = BZ.Renderer.COLOR.TERRAIN;
    var pts = this._seg || (this._seg = new Float64Array(6));

    for (var side = 0; side < 4; side++) {
      for (var i = -lim; i < lim; i += post) {
        var ax, az, bx, bz;
        if (side === 0) { ax = i; az = -lim; bx = i + post; bz = -lim; }
        else if (side === 1) { ax = lim; az = i; bx = lim; bz = i + post; }
        else if (side === 2) { ax = i; az = lim; bx = i + post; bz = lim; }
        else { ax = -lim; az = i; bx = -lim; bz = i + post; }

        var d = Math.sqrt(
          Math.pow((ax + bx) * 0.5 - cam.x, 2) + Math.pow((az + bz) * 0.5 - cam.z, 2)
        );
        if (d > renderer.drawDistance) continue;
        var inten = 0.55 * util.smoothstep(600, 200, d);
        if (inten <= 0.02) continue;

        var ha = this.heightAt(ax, az), hb = this.heightAt(bx, bz);
        renderer.pushSeg(ax, ha + 3, az, bx, hb + 3, bz, { color: color, intensity: inten });
        renderer.pushSeg(ax, ha, az, ax, ha + 3, az, { color: color, intensity: inten * 0.8 });
      }
    }
  };

  BZ.Terrain = Terrain;
  BZ.Terrain.LOD_RINGS = LOD_RINGS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
