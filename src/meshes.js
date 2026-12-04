/* Battlezone - wireframe meshes.
 *
 * Every object in the game is a list of vertices, edges and (optional) faces.
 * Faces exist purely so the renderer can fill them with black and hide what is
 * behind them; the visible geometry is always the edges.
 *
 * Units are metres. A tank is roughly 6 wide, 2.5 tall and 9 long, facing +z.
 */
(function (root) {
  'use strict';

  var BZ = root.BZ || (root.BZ = {});

  function Mesh() {
    this.v = []; /* flat x,y,z */
    this.e = []; /* flat i,j pairs */
    this.f = []; /* array of index arrays */
    this._seen = {};
  }

  Mesh.prototype.vert = function (x, y, z) {
    this.v.push(x, y, z);
    return this.v.length / 3 - 1;
  };

  Mesh.prototype.edge = function (a, b) {
    if (a === b) return;
    var key = a < b ? a * 4096 + b : b * 4096 + a;
    if (this._seen[key]) return;
    this._seen[key] = 1;
    this.e.push(a, b);
  };

  Mesh.prototype.face = function (idx) {
    if (idx.length < 3) return;
    this.f.push(idx.slice());
    for (var i = 0; i < idx.length; i++) {
      this.edge(idx[i], idx[(i + 1) % idx.length]);
    }
  };

  Mesh.prototype.ring = function (count, radius, y, phase) {
    var out = [];
    for (var i = 0; i < count; i++) {
      var a = (i / count) * Math.PI * 2 + (phase || 0);
      out.push(this.vert(Math.cos(a) * radius, y, Math.sin(a) * radius));
    }
    return out;
  };

  /* Connect two rings of equal length into a band of quads. */
  Mesh.prototype.band = function (upper, lower, closeTop, closeBottom) {
    var n = Math.min(upper.length, lower.length);
    for (var i = 0; i < n; i++) {
      var j = (i + 1) % n;
      this.face([upper[i], upper[j], lower[j], lower[i]]);
    }
    if (closeTop && upper.length > 2) this.face(upper);
    if (closeBottom && lower.length > 2) this.face(lower.slice().reverse());
  };

  /* Axis aligned box. Returns the 8 vertex indices. */
  Mesh.prototype.box = function (cx, cy, cz, sx, sy, sz) {
    var hx = sx / 2, hy = sy / 2, hz = sz / 2;
    var i = [];
    for (var k = 0; k < 8; k++) {
      i.push(this.vert(
        cx + ((k & 1) ? hx : -hx),
        cy + ((k & 2) ? hy : -hy),
        cz + ((k & 4) ? hz : -hz)
      ));
    }
    /* Faces wound so each quad is a loop around the box. */
    this.face([i[0], i[1], i[3], i[2]]);
    this.face([i[4], i[5], i[7], i[6]]);
    this.face([i[0], i[1], i[5], i[4]]);
    this.face([i[2], i[3], i[7], i[6]]);
    this.face([i[0], i[2], i[6], i[4]]);
    this.face([i[1], i[3], i[7], i[5]]);
    return i;
  };

  /* Square tube along +z, used for gun barrels and missiles. */
  Mesh.prototype.tube = function (cx, cy, cz, length, size, dir) {
    var h = size / 2;
    var d = dir || 'z';
    var a = [];
    for (var k = 0; k < 8; k++) {
      var s1 = (k & 1) ? h : -h;
      var s2 = (k & 2) ? h : -h;
      var along = (k & 4) ? length : 0;
      if (d === 'z') a.push(this.vert(cx + s1, cy + s2, cz + along));
      else if (d === 'x') a.push(this.vert(cx + along, cy + s2, cz + s1));
      else a.push(this.vert(cx + s1, cy + along, cz + s2));
    }
    this.face([a[0], a[1], a[3], a[2]]);
    this.face([a[4], a[5], a[7], a[6]]);
    this.face([a[0], a[1], a[5], a[4]]);
    this.face([a[2], a[3], a[7], a[6]]);
    this.face([a[0], a[2], a[6], a[4]]);
    this.face([a[1], a[3], a[7], a[5]]);
    return a;
  };

  Mesh.prototype.finalize = function () {
    return {
      v: new Float64Array(this.v),
      e: new Int32Array(this.e),
      f: this.f,
      count: this.v.length / 3
    };
  };

  /* ------------------------------------------------------------------ */

  function enemyTank() {
    var m = new Mesh();
    /* hull */
    m.box(0, 1.0, 0, 5.6, 1.6, 8.4);
    /* track skirts */
    m.box(-3.1, 0.75, 0, 1.1, 1.5, 8.8);
    m.box(3.1, 0.75, 0, 1.1, 1.5, 8.8);
    /* track run detail: a few cross ties */
    for (var i = -3; i <= 3; i++) {
      var z = i * 1.2;
      var a = m.vert(-3.65, 0.75, z), b = m.vert(-2.55, 0.75, z);
      m.edge(a, b);
      var c = m.vert(2.55, 0.75, z), d = m.vert(3.65, 0.75, z);
      m.edge(c, d);
    }
    /* turret */
    m.box(0, 2.35, -0.6, 3.6, 1.5, 4.2);
    /* commander cupola */
    var cup = m.ring(6, 0.9, 3.25, 0.2);
    var cupBase = m.ring(6, 0.9, 2.95, 0.2);
    m.band(cup, cupBase, true, false);
    /* gun barrel: square tube with a muzzle block */
    m.tube(0, 2.35, 1.5, 5.6, 0.55);
    m.box(0, 2.35, 6.6, 0.9, 0.9, 0.7);
    /* rear deck struts */
    var p1 = m.vert(-1.6, 1.8, -4.2), p2 = m.vert(1.6, 1.8, -4.2);
    var p3 = m.vert(-1.6, 1.8, -2.6), p4 = m.vert(1.6, 1.8, -2.6);
    m.edge(p1, p2); m.edge(p3, p4); m.edge(p1, p3); m.edge(p2, p4);
    return m.finalize();
  }

  /* Player tank, only used by the optional third person camera. */
  function playerTank() {
    var m = new Mesh();
    m.box(0, 1.0, 0, 5.2, 1.5, 8.0);
    m.box(-2.9, 0.7, 0, 1.0, 1.4, 8.4);
    m.box(2.9, 0.7, 0, 1.0, 1.4, 8.4);
    for (var i = -3; i <= 3; i++) {
      var z = i * 1.15;
      m.edge(m.vert(-3.4, 0.7, z), m.vert(-2.4, 0.7, z));
      m.edge(m.vert(2.4, 0.7, z), m.vert(3.4, 0.7, z));
    }
    return m.finalize();
  }

  /* Turret + barrel, transformed by turret yaw and barrel pitch. */
  function playerTurret() {
    var m = new Mesh();
    m.box(0, 2.2, -0.3, 3.2, 1.4, 3.8);
    m.tube(0, 2.2, 1.6, 6.2, 0.5);
    m.box(0, 2.2, 7.2, 0.8, 0.8, 0.6);
    /* sight post */
    var s1 = m.vert(0, 2.9, 1.9), s2 = m.vert(0, 3.4, 1.9);
    m.edge(s1, s2);
    var h1 = m.vert(-0.5, 3.4, 1.9), h2 = m.vert(0.5, 3.4, 1.9);
    m.edge(h1, h2);
    return m.finalize();
  }

  function saucer() {
    var m = new Mesh();
    var rim = m.ring(14, 8.5, 0, 0);
    var upper = m.ring(14, 5.6, 1.5, 0);
    var dome = m.ring(8, 3.0, 3.1, Math.PI / 8);
    var apex = m.vert(0, 4.6, 0);
    var under = m.ring(10, 4.2, -1.3, 0);
    var hub = m.vert(0, -2.4, 0);

    m.band(upper, rim, false, false);
    /* rim underside */
    for (var i = 0; i < rim.length; i++) {
      m.face([rim[i], rim[(i + 1) % rim.length], under[(i + 1) % under.length], under[i % under.length]]);
    }
    m.band(dome, upper, false, false);
    for (var d = 0; d < dome.length; d++) m.edge(dome[d], apex);
    for (var u = 0; u < under.length; u++) m.edge(under[u], hub);

    /* rim lights: little squares that read as a pulsing band */
    for (var l = 0; l < 14; l += 2) {
      var a = rim[l];
      var ax = m.v[a * 3], az = m.v[a * 3 + 2];
      var nx = ax / 8.5, nz = az / 8.5;
      var q = [
        m.vert(ax + nx * 0.7, 0.55, az + nz * 0.7),
        m.vert(ax - nx * 0.7, 0.55, az - nz * 0.7),
        m.vert(ax - nx * 0.7, -0.55, az - nz * 0.7),
        m.vert(ax + nx * 0.7, -0.55, az + nz * 0.7)
      ];
      m.face(q);
    }
    return m.finalize();
  }

  function jet() {
    var m = new Mesh();
    /* fuselage: tapered front, tapered back */
    var nose = m.vert(0, 0, 7.5);
    var f1 = m.ring(4, 0.9, 4.0, Math.PI / 4);
    var f2 = m.ring(4, 1.1, -1.0, Math.PI / 4);
    var tail = m.vert(0, 0, -6.5);
    m.band(f1, f2, false, false);
    for (var i = 0; i < 4; i++) { m.edge(f1[i], nose); m.edge(f2[i], tail); }
    /* swept wings */
    var wl = [
      m.vert(-1.0, -0.2, 1.6), m.vert(-7.5, -0.2, -2.6),
      m.vert(-7.5, -0.2, -4.2), m.vert(-1.0, -0.2, -1.4)
    ];
    m.face(wl);
    var wr = [
      m.vert(1.0, -0.2, 1.6), m.vert(7.5, -0.2, -2.6),
      m.vert(7.5, -0.2, -4.2), m.vert(1.0, -0.2, -1.4)
    ];
    m.face(wr);
    /* tail fin and stabilisers */
    m.face([m.vert(0, 0.2, -4.2), m.vert(0, 3.0, -6.6), m.vert(0, 0.2, -6.6)]);
    m.face([m.vert(-0.2, 0, -5.0), m.vert(-3.2, 0, -6.4), m.vert(-3.2, 0, -7.2), m.vert(-0.2, 0, -6.6)]);
    m.face([m.vert(0.2, 0, -5.0), m.vert(3.2, 0, -6.4), m.vert(3.2, 0, -7.2), m.vert(0.2, 0, -6.6)]);
    return m.finalize();
  }

  function missile() {
    var m = new Mesh();
    var body = m.tube(0, 0, -1.6, 3.2, 0.7);
    var tip = m.vert(0, 0, 2.6);
    for (var i = 4; i < 8; i++) m.edge(body[i], tip);
    /* four fins */
    var fins = [
      [m.vert(0, 0.35, -1.6), m.vert(0, 1.1, -2.6), m.vert(0, 1.1, -1.0)],
      [m.vert(0, -0.35, -1.6), m.vert(0, -1.1, -2.6), m.vert(0, -1.1, -1.0)],
      [m.vert(0.35, 0, -1.6), m.vert(1.1, 0, -2.6), m.vert(1.1, 0, -1.0)],
      [m.vert(-0.35, 0, -1.6), m.vert(-1.1, 0, -2.6), m.vert(-1.1, 0, -1.0)]
    ];
    for (var f = 0; f < fins.length; f++) m.face(fins[f]);
    return m.finalize();
  }

  /* Proximity mine: an octahedron with spikes, scaled by a pulse in game code. */
  function mine() {
    var m = new Mesh();
    var eq = m.ring(6, 1.6, 0, 0);
    var top = m.vert(0, 1.7, 0), bot = m.vert(0, -1.7, 0);
    for (var i = 0; i < eq.length; i++) {
      m.face([eq[i], eq[(i + 1) % eq.length], top]);
      m.face([eq[i], eq[(i + 1) % eq.length], bot]);
    }
    for (var s = 0; s < eq.length; s++) {
      var a = eq[s];
      var x = m.v[a * 3] * 1.9, z = m.v[a * 3 + 2] * 1.9;
      var spike = m.vert(x, 0, z);
      m.edge(a, spike);
      m.edge(spike, eq[(s + 1) % eq.length]);
      m.edge(spike, eq[(s + eq.length - 1) % eq.length]);
    }
    return m.finalize();
  }

  /* Spawn marker: the pulsing polygon a tank materialises out of. */
  function spawnMarker() {
    var m = new Mesh();
    var a = m.ring(4, 1, 0, Math.PI / 4);
    var b = m.ring(4, 0.6, 0, 0);
    for (var i = 0; i < 4; i++) {
      m.edge(a[i], a[(i + 1) % 4]);
      m.edge(b[i], b[(i + 1) % 4]);
      m.edge(a[i], b[i]);
      m.edge(a[i], b[(i + 3) % 4]);
    }
    var c = m.ring(8, 1.35, 0, 0);
    for (var j = 0; j < 8; j += 2) m.edge(c[j], c[(j + 4) % 8]);
    return m.finalize();
  }

  /* Unit icosahedron used as the skeleton of an explosion. */
  function icosahedron() {
    var m = new Mesh();
    var t = (1 + Math.sqrt(5)) / 2;
    var raw = [
      [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
      [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
      [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]
    ];
    var idx = [];
    for (var i = 0; i < raw.length; i++) {
      var l = Math.sqrt(raw[i][0] * raw[i][0] + raw[i][1] * raw[i][1] + raw[i][2] * raw[i][2]);
      idx.push(m.vert(raw[i][0] / l, raw[i][1] / l, raw[i][2] / l));
    }
    var faces = [
      [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
      [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
      [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]
    ];
    for (var f = 0; f < faces.length; f++) m.face([idx[faces[f][0]], idx[faces[f][1]], idx[faces[f][2]]]);
    return m.finalize();
  }

  /* Debris shard for explosions: a small tumbling tetrahedron. */
  function shard() {
    var m = new Mesh();
    m.vert(0, 0, 0);
    m.vert(1.6, 0.25, 0.3);
    m.vert(0.45, 0.15, 1.4);
    m.vert(0.8, 1.0, 0.5);
    m.face([0, 2, 1]);
    m.face([0, 1, 3]);
    m.face([1, 2, 3]);
    m.face([0, 3, 2]);
    return m.finalize();
  }

  var cache = null;
  function all() {
    if (cache) return cache;
    cache = {
      enemyTank: enemyTank(),
      playerHull: playerTank(),
      playerTurret: playerTurret(),
      saucer: saucer(),
      jet: jet(),
      missile: missile(),
      mine: mine(),
      spawnMarker: spawnMarker(),
      icosahedron: icosahedron(),
      shard: shard()
    };
    for (var k in cache) bounds(cache[k]);
    return cache;
  }

  /* Bounding radius, used for quick distance culling. */
  function bounds(mesh) {
    if (mesh.radius != null) return mesh;
    var r = 0;
    for (var i = 0; i < mesh.count; i++) {
      var x = mesh.v[i * 3], y = mesh.v[i * 3 + 1], z = mesh.v[i * 3 + 2];
      var d = x * x + y * y + z * z;
      if (d > r) r = d;
    }
    mesh.radius = Math.sqrt(r);
    return mesh;
  }

  /* Scratch buffer shared by every draw call: one frame never nests transforms. */
  var xf = new Float64Array(4096);

  /**
   * Draw a mesh in world space.
   * @param {Object} renderer
   * @param {Object} mesh result of Mesh.finalize()
   * @param {Object} t {x, y, z, yaw, pitch, roll, scale}
   * @param {Object} opts {color, intensity, fill, stroke}
   */
  function drawMesh(renderer, mesh, t, opts) {
    opts = opts || {};
    var scale = t.scale != null ? t.scale : 1;
    var cam = renderer.camera;
    var dx = t.x - cam.x, dy = t.y - cam.y, dz = t.z - cam.z;
    var view = Math.sqrt(dx * dx + dy * dy + dz * dz) - (mesh.radius || 0) * scale;
    if (view > renderer.drawDistance || view < -mesh.radius * scale * 2) return 0;

    var cy = Math.cos(t.yaw || 0), sy = Math.sin(t.yaw || 0);
    var cp = Math.cos(t.pitch || 0), sp = Math.sin(t.pitch || 0);
    var cr = Math.cos(t.roll || 0), sr = Math.sin(t.roll || 0);

    var n = mesh.count;
    if (n * 3 > xf.length) return 0;
    var v = mesh.v;
    for (var i = 0; i < n; i++) {
      var lx = v[i * 3] * scale, ly = v[i * 3 + 1] * scale, lz = v[i * 3 + 2] * scale;
      /* pitch about x, roll about z, yaw about y */
      var y1 = ly * cp - lz * sp;
      var z1 = ly * sp + lz * cp;
      var x2 = lx * cr - y1 * sr;
      var y2 = lx * sr + y1 * cr;
      xf[i * 3] = t.x + x2 * cy + z1 * sy;
      xf[i * 3 + 1] = t.y + y2;
      xf[i * 3 + 2] = t.z - x2 * sy + z1 * cy;
    }

    var drawn = 0;
    var faces = mesh.f;
    if (opts.fill !== false) {
      for (var f = 0; f < faces.length; f++) {
        var face = faces[f];
        /* Faces are stored as index lists; gather them into a contiguous run. */
        var tmp = faceScratch(face.length);
        for (var k = 0; k < face.length; k++) {
          var fi = face[k] * 3;
          tmp[k * 3] = xf[fi];
          tmp[k * 3 + 1] = xf[fi + 1];
          tmp[k * 3 + 2] = xf[fi + 2];
        }
        if (renderer.pushPoly(tmp, face.length, opts, 0)) drawn++;
      }
    }

    if (opts.stroke !== false) {
      var e = mesh.e;
      for (var s = 0; s < e.length; s += 2) {
        var a = e[s] * 3, b = e[s + 1] * 3;
        if (renderer.pushSeg(
          xf[a], xf[a + 1], xf[a + 2],
          xf[b], xf[b + 1], xf[b + 2],
          opts
        )) drawn++;
      }
    }
    return drawn;
  }

  /* Small pooled buffers for face vertex runs, keyed by vertex count. */
  var facePool = {};
  function faceScratch(size) {
    var buf = facePool[size];
    if (!buf || buf.length < size * 3) buf = facePool[size] = new Float64Array(size * 3);
    return buf;
  }

  BZ.Mesh = Mesh;
  BZ.drawMesh = drawMesh;
  BZ.meshBounds = bounds;
  BZ.meshes = {
    build: {
      enemyTank: enemyTank,
      saucer: saucer,
      jet: jet,
      missile: missile,
      mine: mine,
      icosahedron: icosahedron
    },
    all: all,
    get: function (name) { return all()[name]; }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
