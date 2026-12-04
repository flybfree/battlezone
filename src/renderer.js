/* Battlezone - wireframe vector renderer.
 *
 * Emulates a 1980 vector display: the beam draws straight lines in a single
 * colour, there are no filled surfaces, and the phosphor leaves a short trail.
 *
 * Hidden line removal uses the painter's algorithm over depth bands. Every
 * polygon is filled with opaque black *and* stroked, so a nearer polygon's
 * fill erases the lines of everything behind it, which is what gives the
 * wireframe its solid, occluding look.
 *
 * Drawing happens on an offscreen "beam" canvas which is then composited onto
 * the visible canvas with one or two blurred copies for bloom, plus a fading
 * persistence layer for phosphor trails.
 */
(function (root) {
  'use strict';

  var BZ = root.BZ || (root.BZ = {});
  var util = BZ.util;

  var NEAR = 0.35;
  var BANDS = 64;
  var INTENSITY_STEPS = 6;
  var MAX_COORDS = 1 << 17;
  /* Ceiling on the drawing buffer, in pixels: the beam, bloom and persistence
   * layers are all full size, so the budget is per frame, not per canvas. */
  var MAX_PIXELS = 4.2e6;

  /* Logical colour slots. Palettes decide what each slot looks like. */
  var COLOR = {
    TERRAIN: 0,
    PLAYER: 1,
    ENEMY: 2,
    MISSILE: 3,
    SHELL: 4,
    UFO: 5,
    EFFECT: 6,
    HUD: 7
  };
  var COLOR_COUNT = 8;

  var PALETTES = {
    /* Single green phosphor, like the vector monitors of the era. */
    green: {
      bg: '#000000',
      colors: ['#00e676', '#33ff9c', '#00c864', '#00ffa2', '#66ffb8', '#00e676',
        '#2bffa0', '#00e676']
    },
    amber: {
      bg: '#000000',
      colors: ['#ffb000', '#ffd27f', '#e08a00', '#ffc240', '#ffe0a0', '#ffb000',
        '#ffc240', '#ffb000']
    },
    /* Black & white beam with the coloured gel filters Atari laid over the tube. */
    color: {
      bg: '#000000',
      colors: ['#7dffb0', '#ffffff', '#ff4d4d', '#4dd2ff', '#ffe14d', '#b06bff',
        '#ff9d3c', '#9dffb8']
    },
    white: {
      bg: '#000000',
      colors: ['#dcdcdc', '#ffffff', '#b8b8b8', '#ffffff', '#f2f2f2', '#c8c8c8',
        '#ffffff', '#e8e8e8']
    }
  };

  function Renderer(canvas, opts) {
    opts = opts || {};
    this.canvas = canvas || null;
    this.headless = !canvas || typeof document === 'undefined';
    this.ctx = this.headless ? null : canvas.getContext('2d');

    if (this.headless) {
      /* No DOM (unit tests): geometry pipeline still runs, compositing is skipped. */
      this.beam = this.beamCtx = this.glow = this.glowCtx = null;
      this.persist = this.persistCtx = null;
      this.canFilter = false;
    } else {
      this.beam = document.createElement('canvas');
      this.beamCtx = this.beam.getContext('2d');
      this.glow = document.createElement('canvas');
      this.glowCtx = this.glow.getContext('2d');
      this.persist = document.createElement('canvas');
      this.persistCtx = this.persist.getContext('2d');
      this.canFilter = typeof this.glowCtx.filter === 'string';
    }

    /* Headless still needs a viewport: projection and the HUD layout are
     * meaningless at 1x1, and tests project geometry without a DOM. */
    this.width = opts.width || (this.headless ? 1280 : 1);
    this.height = opts.height || (this.headless ? 720 : 1);
    this.dpr = 1;
    this.scale = 1; /* internal resolution multiplier, for performance */

    this.palette = PALETTES[opts.palette || 'green'];
    this.paletteName = opts.palette || 'green';
    this.glowEnabled = opts.glow !== false;
    this.glowStrength = opts.glowStrength != null ? opts.glowStrength : 0.85;
    this.glowRadius = opts.glowRadius != null ? opts.glowRadius : 3.5;
    this.persistence = opts.persistence != null ? opts.persistence : 0.35;
    this.lineWidth = opts.lineWidth || 1;

    this.shakeX = 0;
    this.shakeY = 0;
    this.shakeAmount = 0;

    this.camera = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 60 * util.DEG };
    this.drawDistance = 900;
    this.fogStart = 0.55; /* fraction of drawDistance where fading begins */
    /* Build the basis up front: callers may project before the first frame. */
    this.setCamera(this.camera);

    /* Primitive storage: screen coordinates live in one big flat buffer and
     * primitives only remember an offset into it. */
    this.coords = new Float64Array(MAX_COORDS);
    this.coordCursor = 0;
    this.primPool = [];
    this.prims = [];
    this.hudPool = [];
    this.huds = [];

    /* Scratch space for camera-space polygon clipping. */
    this.scratch = new Float64Array(64 * 3);
    this.clipBuf = new Float64Array(96 * 3);

    /* band -> key -> primitive list, allocated once. */
    this.bands = new Array(BANDS);
    for (var b = 0; b < BANDS; b++) {
      var keys = new Array(COLOR_COUNT * INTENSITY_STEPS);
      for (var k = 0; k < keys.length; k++) keys[k] = [];
      this.bands[b] = { fills: [], lines: keys, hasLines: 0 };
    }

    this.stats = { prims: 0, strokes: 0 };
  }

  Renderer.COLOR = COLOR;
  Renderer.PALETTES = PALETTES;

  Renderer.prototype.setPalette = function (name) {
    if (PALETTES[name]) {
      this.paletteName = name;
      this.palette = PALETTES[name];
    }
    return this.paletteName;
  };

  /**
   * Set the drawing buffer size. `cssW`/`cssH` are the canvas's CSS box in
   * device-independent pixels; the CSS owns that box (see #stage in
   * index.html), so this only ever touches the backing store. Writing
   * canvas.style here would pin the element to whatever size it measured on
   * the first call and the game would stop following the window.
   */
  Renderer.prototype.resize = function (cssW, cssH, scale) {
    if (scale != null) this.scale = scale;
    var dpr = Math.min(root.devicePixelRatio || 1, 2);
    var w = Math.max(1, Math.round(cssW * dpr * this.scale));
    var h = Math.max(1, Math.round(cssH * dpr * this.scale));
    /* Three full-size offscreen canvases plus a blurred bloom copy: a 4K
     * window at dpr 2 would be 25 M pixels a frame, so trade resolution for
     * frame rate past a certain area. */
    var pixels = w * h;
    if (pixels > MAX_PIXELS) {
      var shrink = Math.sqrt(MAX_PIXELS / pixels);
      w = Math.max(1, Math.floor(w * shrink));
      h = Math.max(1, Math.floor(h * shrink));
    }
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    if (this.headless) return;
    this.canvas.width = w;
    this.canvas.height = h;
    this.beam.width = w;
    this.beam.height = h;
    this.glow.width = w;
    this.glow.height = h;
    this.persist.width = w;
    this.persist.height = h;
    this.beamCtx.lineCap = 'round';
    this.beamCtx.lineJoin = 'round';
    this.glowCtx.lineCap = 'round';
  };

  Renderer.prototype.setCamera = function (cam) {
    var c = this.camera;
    c.x = cam.x; c.y = cam.y; c.z = cam.z;
    c.yaw = cam.yaw; c.pitch = cam.pitch;
    c.fov = cam.fov;

    var sy = Math.sin(c.yaw), cy = Math.cos(c.yaw);
    var sp = Math.sin(c.pitch), cp = Math.cos(c.pitch);

    /* Camera basis: forward, level right, up = forward x right. */
    this.fwd = { x: sy * cp, y: sp, z: cy * cp };
    this.right = { x: cy, y: 0, z: -sy };
    this.up = {
      x: sp * -sy, /* -sin(pitch) * sin(yaw) */
      y: cp,
      z: sp * -cy
    };

    this.focal = (this.height * 0.5) / Math.tan(c.fov * 0.5);
    this.halfW = this.width * 0.5;
    this.halfH = this.height * 0.5;
    /* Tangent of the view half-angles, for the frustum reject below. */
    this.tanH = this.halfW / this.focal;
    this.tanV = this.halfH / this.focal;
  };

  /* World point -> camera space. Returns the depth so callers can early-out. */
  Renderer.prototype.toCamera = function (x, y, z, out) {
    var dx = x - this.camera.x, dy = y - this.camera.y, dz = z - this.camera.z;
    out.x = dx * this.right.x + dy * this.right.y + dz * this.right.z;
    out.y = dx * this.up.x + dy * this.up.y + dz * this.up.z;
    out.z = dx * this.fwd.x + dy * this.fwd.y + dz * this.fwd.z;
    return out.z;
  };

  /* World point -> screen pixels. Returns camera depth, or null if behind. */
  Renderer.prototype.project = function (x, y, z, out) {
    var d = this.toCamera(x, y, z, out);
    if (d <= NEAR) { out.visible = false; return d; }
    var s = this.focal / d;
    out.x = this.halfW + out.x * s;
    out.y = this.halfH - out.y * s;
    out.visible = true;
    return d;
  };

  Renderer.prototype.beginFrame = function () {
    this.prims.length = 0;
    this.huds.length = 0;
    this.coordCursor = 0;
    this.stats.prims = 0;
    this.stats.strokes = 0;
    for (var b = 0; b < BANDS; b++) {
      var band = this.bands[b];
      band.fills.length = 0;
      band.hasLines = 0;
      for (var k = 0; k < band.lines.length; k++) band.lines[k].length = 0;
    }
  };

  Renderer.prototype._allocPrim = function () {
    var p = this.primPool.pop();
    if (!p) p = { kind: 0, off: 0, n: 0, depth: 0, color: 0, level: 0, closed: true };
    this.prims.push(p);
    return p;
  };

  Renderer.prototype._fog = function (depth) {
    var far = this.drawDistance;
    if (depth >= far) return 0;
    var start = far * this.fogStart;
    if (depth <= start) return 1;
    var t = (depth - start) / (far - start);
    return (1 - t) * (1 - t);
  };

  /* Reserve room in the coordinate buffer. */
  Renderer.prototype._take = function (count) {
    var off = this.coordCursor;
    this.coordCursor += count * 2;
    if (this.coordCursor >= this.coords.length) {
      /* Overflow guard: drop the frame's remaining geometry rather than crash. */
      this.coordCursor = off;
      return -1;
    }
    return off;
  };

  /**
   * Push a world-space polygon.
   * @param {ArrayLike<number>} verts flat [x,y,z, x,y,z, ...]
   * @param {number} count vertex count
   * @param {Object} opts {color, intensity, fill, stroke, closed, depthBias}
   */
  Renderer.prototype.pushPoly = function (verts, count, opts, offset) {
    if (count < 2) return false;
    var i, sc = this.scratch;
    offset = offset || 0;
    var minZ = Infinity, maxZ = -Infinity;
    for (i = 0; i < count; i++) {
      var o = offset + i * 3;
      var dx = verts[o] - this.camera.x;
      var dy = verts[o + 1] - this.camera.y;
      var dz = verts[o + 2] - this.camera.z;
      var cx = dx * this.right.x + dy * this.right.y + dz * this.right.z;
      var cy = dx * this.up.x + dy * this.up.y + dz * this.up.z;
      var cz = dx * this.fwd.x + dy * this.fwd.y + dz * this.fwd.z;
      sc[o] = cx; sc[o + 1] = cy; sc[o + 2] = cz;
      if (cz < minZ) minZ = cz;
      if (cz > maxZ) maxZ = cz;
    }
    if (maxZ < NEAR || minZ > this.drawDistance) return false;

    /* Frustum reject. A polygon whose vertices all fail the same view plane
     * cannot be seen; without this, a terrain cell off to the side gets
     * clipped to the near plane and submitted as a path a million pixels
     * wide, which the rasteriser still has to walk. */
    if (this._outsideFrustum(count, offset)) return false;

    var n = count, clipped = sc;
    if (minZ < NEAR) {
      n = this._clipNear(count);
      if (n < 2) return false;
      clipped = this.clipBuf;
    }

    var depth = 0;
    for (i = 0; i < n; i++) depth += clipped[i * 3 + 2];
    depth /= n;
    if (depth >= this.drawDistance) return false;

    var off = this._take(n);
    if (off < 0) return false;

    var coords = this.coords;
    var fx = this.focal, hw = this.halfW, hh = this.halfH;
    for (i = 0; i < n; i++) {
      var s = fx / clipped[i * 3 + 2];
      coords[off + i * 2] = hw + clipped[i * 3] * s;
      coords[off + i * 2 + 1] = hh - clipped[i * 3 + 1] * s;
    }

    var fog = this._fog(depth);
    var intensity = (opts.intensity != null ? opts.intensity : 1) * fog;
    if (intensity <= 0.02) return false;

    var p = this._allocPrim();
    p.kind = 1;
    p.off = off;
    p.n = n;
    p.depth = depth + (opts.depthBias || 0);
    p.color = opts.color || 0;
    p.level = Math.min(INTENSITY_STEPS - 1, Math.round(intensity * (INTENSITY_STEPS - 1)));
    p.closed = opts.closed !== false;
    p.fill = opts.fill !== false;
    p.stroke = opts.stroke !== false;

    var band = this._bandOf(p.depth);
    if (band < 0) { this.prims.pop(); this.primPool.push(p); return false; }
    if (p.fill) this.bands[band].fills.push(p);
    if (p.stroke) {
      var key = p.color * INTENSITY_STEPS + p.level;
      var list = this.bands[band].lines[key];
      if (list.length === 0) this.bands[band].hasLines++;
      list.push(p);
    }
    this.stats.prims++;
    return true;
  };

  /** Push a world-space line segment. */
  Renderer.prototype.pushSeg = function (x1, y1, z1, x2, y2, z2, opts) {
    opts = opts || {};
    var r = this.right, u = this.up, f = this.fwd, cam = this.camera;
    var ax = x1 - cam.x, ay = y1 - cam.y, az = z1 - cam.z;
    var bx = x2 - cam.x, by = y2 - cam.y, bz = z2 - cam.z;

    var aX = ax * r.x + ay * r.y + az * r.z;
    var aY = ax * u.x + ay * u.y + az * u.z;
    var aZ = ax * f.x + ay * f.y + az * f.z;
    var bX = bx * r.x + by * r.y + bz * r.z;
    var bY = bx * u.x + by * u.y + bz * u.z;
    var bZ = bx * f.x + by * f.y + bz * f.z;

    if ((aZ < NEAR && bZ < NEAR) || (aZ > this.drawDistance && bZ > this.drawDistance)) {
      return false;
    }

    /* Same frustum reject as polygons, on the unclipped endpoints. */
    var th = this.tanH, tv = this.tanV;
    if ((aX < -aZ * th && bX < -bZ * th) || (aX > aZ * th && bX > bZ * th) ||
        (aY < -aZ * tv && bY < -bZ * tv) || (aY > aZ * tv && bY > bZ * tv)) {
      return false;
    }

    /* Clip the segment to the near plane. */
    if (aZ < NEAR || bZ < NEAR) {
      if (aZ < NEAR) {
        var t = (NEAR - aZ) / (bZ - aZ);
        aX += (bX - aX) * t; aY += (bY - aY) * t; aZ = NEAR;
      } else {
        var t2 = (NEAR - bZ) / (aZ - bZ);
        bX += (aX - bX) * t2; bY += (aY - bY) * t2; bZ = NEAR;
      }
    }

    var depth = (aZ + bZ) * 0.5;
    var fog = this._fog(depth);
    var intensity = (opts.intensity != null ? opts.intensity : 1) * fog;
    if (intensity <= 0.02) return false;

    var off = this._take(2);
    if (off < 0) return false;
    var coords = this.coords;
    var sa = this.focal / aZ, sb = this.focal / bZ;
    coords[off] = this.halfW + aX * sa;
    coords[off + 1] = this.halfH - aY * sa;
    coords[off + 2] = this.halfW + bX * sb;
    coords[off + 3] = this.halfH - bY * sb;

    var band = this._bandOf(depth);
    if (band < 0) return false;

    var p = this._allocPrim();
    p.kind = 0;
    p.off = off;
    p.n = 2;
    p.depth = depth;
    p.color = opts.color || 0;
    p.level = Math.min(INTENSITY_STEPS - 1, Math.round(intensity * (INTENSITY_STEPS - 1)));
    p.closed = false;
    p.stroke = true;

    var key = p.color * INTENSITY_STEPS + p.level;
    var list = this.bands[band].lines[key];
    if (list.length === 0) this.bands[band].hasLines++;
    list.push(p);
    this.stats.prims++;
    return true;
  };

  Renderer.prototype._bandOf = function (depth) {
    /* Logarithmic bands: fine detail close up, coarse in the distance. */
    if (depth < NEAR) return -1;
    var t = Math.log(depth / NEAR + 1) / Math.log(this.drawDistance / NEAR + 1);
    var band = Math.floor(util.clamp(t, 0, 0.9999) * BANDS);
    return BANDS - 1 - band; /* index 0 is the farthest band */
  };

  /**
   * True when every camera-space vertex of `scratch` fails the same view
   * plane, so the polygon lies wholly outside the frustum.
   */
  Renderer.prototype._outsideFrustum = function (count, offset) {
    var sc = this.scratch, th = this.tanH, tv = this.tanV;
    var outL = 1, outR = 1, outB = 1, outT = 1;
    for (var i = 0; i < count; i++) {
      var o = offset + i * 3;
      var x = sc[o], y = sc[o + 1], z = sc[o + 2];
      if (x >= -z * th) outL = 0;
      if (x <= z * th) outR = 0;
      if (y >= -z * tv) outB = 0;
      if (y <= z * tv) outT = 0;
      if (!(outL || outR || outB || outT)) return false;
    }
    return !!(outL || outR || outB || outT);
  };

  /* Sutherland-Hodgman clip of `scratch` (count verts) against z >= NEAR. */
  Renderer.prototype._clipNear = function (count) {
    var src = this.scratch, dst = this.clipBuf;
    var out = 0;
    for (var i = 0; i < count; i++) {
      var j = (i + 1) % count;
      var io = i * 3, jo = j * 3;
      var zi = src[io + 2], zj = src[jo + 2];
      var insideI = zi >= NEAR, insideJ = zj >= NEAR;
      if (insideI) {
        dst[out++] = src[io]; dst[out++] = src[io + 1]; dst[out++] = zi;
      }
      if (insideI !== insideJ) {
        var t = (NEAR - zi) / (zj - zi);
        dst[out++] = src[io] + (src[jo] - src[io]) * t;
        dst[out++] = src[io + 1] + (src[jo + 1] - src[io + 1]) * t;
        dst[out++] = NEAR;
      }
      if (out >= 96 * 3) break;
    }
    return out / 3;
  };

  /* --- HUD primitives: screen space, drawn last so they are never occluded --- */

  Renderer.prototype.pushHudSeg = function (x1, y1, x2, y2, opts) {
    opts = opts || {};
    var p = this.hudPool.pop() || { kind: 0, off: 0, n: 0, depth: 0, color: 0, level: 0 };
    var off = this._take(2);
    if (off < 0) return;
    var c = this.coords;
    c[off] = x1; c[off + 1] = y1; c[off + 2] = x2; c[off + 3] = y2;
    p.kind = 0; p.off = off; p.n = 2; p.depth = 0;
    p.color = opts.color != null ? opts.color : COLOR.HUD;
    p.level = Math.min(INTENSITY_STEPS - 1,
      Math.round(util.clamp(opts.intensity != null ? opts.intensity : 1, 0, 1) * (INTENSITY_STEPS - 1)));
    p.closed = false;
    this.huds.push(p);
  };

  Renderer.prototype.pushHudPoly = function (pts, count, opts) {
    opts = opts || {};
    var off = this._take(count);
    if (off < 0) return;
    var c = this.coords;
    for (var i = 0; i < count; i++) {
      c[off + i * 2] = pts[i * 2];
      c[off + i * 2 + 1] = pts[i * 2 + 1];
    }
    var p = this.hudPool.pop() || { kind: 1, off: 0, n: 0, depth: 0, color: 0, level: 0 };
    p.kind = 1; p.off = off; p.n = count; p.depth = 0;
    p.color = opts.color != null ? opts.color : COLOR.HUD;
    p.level = Math.min(INTENSITY_STEPS - 1,
      Math.round(util.clamp(opts.intensity != null ? opts.intensity : 1, 0, 1) * (INTENSITY_STEPS - 1)));
    p.closed = opts.closed !== false;
    this.huds.push(p);
  };

  Renderer.prototype.pushHudText = function (text, x, y, scale, align, opts) {
    opts = opts || {};
    var self = this;
    var ox = align === 0 ? -BZ.font.measure(text, scale) / 2
      : (align === 1 ? -BZ.font.measure(text, scale) : 0);
    BZ.font.path(text, x + ox, y, scale, function (x1, y1, x2, y2) {
      self.pushHudSeg(x1, y1, x2, y2, opts);
    });
  };

  Renderer.prototype.shake = function (amount) {
    this.shakeAmount = Math.min(28, this.shakeAmount + amount);
  };

  Renderer.prototype.updateShake = function (dt) {
    this.shakeAmount *= Math.exp(-6 * dt);
    if (this.shakeAmount < 0.05) this.shakeAmount = 0;
    var a = this.shakeAmount;
    this.shakeX = (Math.random() * 2 - 1) * a;
    this.shakeY = (Math.random() * 2 - 1) * a;
  };

  Renderer.prototype.endFrame = function () {
    var bc = this.beamCtx;
    var i, b, k;

    if (this.headless) {
      /* Keep the bookkeeping honest so tests exercise the real code paths. */
      for (b = 0; b < BANDS; b++) {
        var bd = this.bands[b];
        for (k = 0; k < bd.lines.length; k++) if (bd.lines[k].length) this.stats.strokes++;
      }
      for (i = 0; i < this.prims.length; i++) this.primPool.push(this.prims[i]);
      this.prims.length = 0;
      this.huds.length = 0;
      return;
    }

    bc.setTransform(1, 0, 0, 1, 0, 0);
    bc.clearRect(0, 0, this.width, this.height);

    /* Far to near: nearer black fills erase the lines of what they cover. */
    for (b = 0; b < BANDS; b++) {
      var band = this.bands[b];

      for (i = 0; i < band.fills.length; i++) {
        var fp = band.fills[i];
        bc.globalCompositeOperation = 'source-over';
        bc.fillStyle = '#000000';
        this._tracePath(fp);
        bc.fill();
      }

      if (!band.hasLines) continue;
      bc.globalCompositeOperation = 'source-over';
      for (k = 0; k < band.lines.length; k++) {
        var list = band.lines[k];
        if (list.length === 0) continue;
        var lvl = k % INTENSITY_STEPS;
        var col = (k - lvl) / INTENSITY_STEPS;
        bc.strokeStyle = this.palette.colors[col] || this.palette.colors[0];
        bc.globalAlpha = Math.max(0.08, lvl / (INTENSITY_STEPS - 1));
        bc.lineWidth = this.lineWidth * this.dpr * this.scale;
        bc.beginPath();
        for (i = 0; i < list.length; i++) this._tracePath(list[i]);
        bc.stroke();
        bc.globalAlpha = 1;
        this.stats.strokes++;
      }
    }

    /* HUD sits on top of the scene. */
    if (this.huds.length) {
      bc.globalCompositeOperation = 'source-over';
      var byColor = {};
      for (i = 0; i < this.huds.length; i++) {
        var hp = this.huds[i];
        var key = hp.color * INTENSITY_STEPS + hp.level;
        (byColor[key] || (byColor[key] = [])).push(hp);
      }
      for (var hk in byColor) {
        var hl = byColor[hk];
        var hLvl = hk % INTENSITY_STEPS;
        var hCol = (hk - hLvl) / INTENSITY_STEPS;
        bc.strokeStyle = this.palette.colors[hCol] || this.palette.colors[0];
        bc.globalAlpha = Math.max(0.08, hLvl / (INTENSITY_STEPS - 1));
        bc.lineWidth = this.lineWidth * this.dpr * this.scale;
        bc.beginPath();
        for (i = 0; i < hl.length; i++) this._tracePath(hl[i]);
        bc.stroke();
        this.stats.strokes++;
      }
      bc.globalAlpha = 1;
      for (i = 0; i < this.huds.length; i++) this.hudPool.push(this.huds[i]);
      this.huds.length = 0;
    }

    this._composite();

    for (i = 0; i < this.prims.length; i++) this.primPool.push(this.prims[i]);
    this.prims.length = 0;
  };

  Renderer.prototype._tracePath = function (p) {
    var bc = this.beamCtx, c = this.coords, off = p.off;
    bc.moveTo(c[off], c[off + 1]);
    for (var i = 1; i < p.n; i++) bc.lineTo(c[off + i * 2], c[off + i * 2 + 1]);
    if (p.kind === 1 && p.closed) bc.closePath();
  };

  Renderer.prototype._composite = function () {
    var ctx = this.ctx;
    var sx = this.shakeX * this.dpr * this.scale;
    var sy = this.shakeY * this.dpr * this.scale;

    /* Phosphor persistence: fade the previous frame, then add this one. */
    var pc = this.persistCtx;
    if (this.persistence > 0.01) {
      pc.globalCompositeOperation = 'destination-out';
      pc.fillStyle = 'rgba(0,0,0,' + util.clamp(1 - Math.pow(this.persistence, 1 / 6), 0.05, 1) + ')';
      pc.fillRect(0, 0, this.width, this.height);
      pc.globalCompositeOperation = 'source-over';
      pc.drawImage(this.beam, 0, 0);
    } else {
      pc.globalCompositeOperation = 'source-over';
      pc.clearRect(0, 0, this.width, this.height);
      pc.drawImage(this.beam, 0, 0);
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = this.palette.bg;
    ctx.fillRect(0, 0, this.width, this.height);

    ctx.setTransform(1, 0, 0, 1, sx, sy);
    if (this.persistence > 0.01) ctx.drawImage(this.persist, 0, 0);
    else ctx.drawImage(this.beam, 0, 0);

    if (this.glowEnabled && this.canFilter) {
      var gc = this.glowCtx;
      gc.setTransform(1, 0, 0, 1, 0, 0);
      gc.globalCompositeOperation = 'source-over';
      gc.clearRect(0, 0, this.width, this.height);
      gc.filter = 'blur(' + (this.glowRadius * this.dpr * this.scale).toFixed(2) + 'px)';
      gc.drawImage(this.beam, 0, 0);
      gc.filter = 'none';

      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = this.glowStrength;
      ctx.drawImage(this.glow, 0, 0);
      ctx.globalAlpha = this.glowStrength * 0.5;
      ctx.drawImage(this.glow, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };

  /* Full clear used when leaving a scene (menu transitions). */
  Renderer.prototype.clearHard = function () {
    if (this.headless) return;
    this.persistCtx.clearRect(0, 0, this.width, this.height);
    this.beamCtx.clearRect(0, 0, this.width, this.height);
    this.ctx.clearRect(0, 0, this.width, this.height);
  };

  BZ.Renderer = Renderer;
})(typeof globalThis !== 'undefined' ? globalThis : this);
