/* Battlezone - heads up display.
 *
 * Everything is drawn with the same vector beam as the world: the cabinet had
 * no character generator, so even the text was a stroke font.
 *
 * Layout uses a 240-unit reference height and scales down in narrow windows.
 */
(function (root) {
  'use strict';

  var BZ = root.BZ || (root.BZ = {});
  var util = BZ.util;
  var COLOR = BZ.Renderer.COLOR;

  var RADAR_RANGE = 520;

  function Hud(opts) {
    opts = opts || {};
    this.radarRange = opts.radarRange || RADAR_RANGE;
    this.sweep = 0;
    this.blink = 0;
    this.message = '';
    this.messageSub = '';
    this.messageTimer = 0;
    this.flash = 0;
    this.damageFlash = 0;
  }

  Hud.prototype.say = function (text, sub, seconds) {
    this.message = text || '';
    this.messageSub = sub || '';
    this.messageTimer = seconds != null ? seconds : 2.2;
  };

  Hud.prototype.update = function (dt) {
    this.sweep = (this.sweep + dt * 1.9) % util.TAU;
    this.blink += dt;
    if (this.messageTimer > 0) this.messageTimer -= dt;
    if (this.flash > 0) this.flash -= dt * 3;
    if (this.damageFlash > 0) this.damageFlash -= dt * 2.2;
  };

  /* Layout helpers ------------------------------------------------------- */

  function U(renderer) {
    return Math.min(renderer.height, renderer.width) / 240;
  }

  function text(renderer, str, x, y, size, align, intensity, color) {
    renderer.pushHudText(str, x, y, size / BZ.font.height(1), align, {
      color: color != null ? color : COLOR.HUD,
      intensity: intensity != null ? intensity : 1
    });
  }

  function line(renderer, x1, y1, x2, y2, intensity, color) {
    renderer.pushHudSeg(x1, y1, x2, y2, {
      color: color != null ? color : COLOR.HUD,
      intensity: intensity != null ? intensity : 1
    });
  }

  function poly(renderer, pts, intensity, color, closed) {
    renderer.pushHudPoly(pts, pts.length / 2, {
      color: color != null ? color : COLOR.HUD,
      intensity: intensity != null ? intensity : 1,
      closed: closed !== false
    });
  }

  /* A tiny tank glyph used for the life counter. */
  function tankIcon(renderer, x, y, s, intensity, color) {
    poly(renderer, [x - 4 * s, y + 2 * s, x + 4 * s, y + 2 * s, x + 4 * s, y + 4 * s,
      x - 4 * s, y + 4 * s], intensity, color);
    poly(renderer, [x - 2 * s, y - 1 * s, x + 2 * s, y - 1 * s, x + 2 * s, y + 2 * s,
      x - 2 * s, y + 2 * s], intensity, color);
    line(renderer, x + 2 * s, y + 0.5 * s, x + 6.5 * s, y + 0.5 * s, intensity, color);
  }

  /* Radar ---------------------------------------------------------------- */

  /**
   * Circular scope at the top centre: sweep line, contacts, own-ship marker.
   */
  Hud.prototype.renderRadar = function (renderer, world) {
    var u = U(renderer);
    var cx = renderer.width * 0.5;
    var cy = 34 * u;
    var r = 26 * u;
    var HUD = COLOR.HUD;

    /* bezel */
    var segs = 32;
    var ring = [];
    for (var i = 0; i < segs; i++) {
      var a = (i / segs) * util.TAU;
      ring.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    poly(renderer, ring, 0.75, HUD);
    var ring2 = [];
    for (var j = 0; j < segs; j++) {
      var a2 = (j / segs) * util.TAU;
      ring2.push(cx + Math.cos(a2) * r * 0.55, cy + Math.sin(a2) * r * 0.55);
    }
    poly(renderer, ring2, 0.3, HUD);
    line(renderer, cx - r, cy, cx + r, cy, 0.25, HUD);
    line(renderer, cx, cy - r, cx, cy + r, 0.25, HUD);

    /* sweep */
    var sa = this.sweep - Math.PI / 2;
    line(renderer, cx, cy, cx + Math.cos(sa) * r, cy + Math.sin(sa) * r, 0.5, HUD);

    /* own ship */
    poly(renderer, [cx, cy - 2.6 * u, cx + 2.2 * u, cy + 2.2 * u, cx - 2.2 * u, cy + 2.2 * u],
      1, COLOR.PLAYER);

    var player = world.player;
    var ents = world.entities ? world.entities.list : [];
    var scale = r / this.radarRange;
    for (var e = 0; e < ents.length; e++) {
      var en = ents[e];
      if (!en.alive) continue;
      var dx = en.x - player.x, dz = en.z - player.z;
      /* Radar north is the direction the tank is facing. */
      var cyaw = player.camera.yaw;
      var s = Math.sin(cyaw), c = Math.cos(cyaw);
      var rx = dx * c - dz * s;
      var rz = dx * s + dz * c;
      var d = Math.hypot(rx, rz);
      var bx, by;
      var edge = false;
      if (d > this.radarRange) {
        bx = cx + (rx / d) * r; by = cy - (rz / d) * r;
        edge = true;
      } else {
        bx = cx + rx * scale; by = cy - rz * scale;
      }
      var bright = edge ? 0.35 : util.clamp(1 - d / this.radarRange * 0.55, 0.4, 1);
      /* Blips brighten as the sweep passes over them. */
      var bang = Math.atan2(-(by - cy), bx - cx);
      var diff = Math.abs(util.wrapAngle(bang - sa));
      if (diff < 0.5) bright = util.clamp(bright + (0.5 - diff) * 1.2, 0, 1);
      var size = (en.type === 'saucer' ? 2.4 : en.type === 'jet' ? 2.2 : 1.9) * u;
      poly(renderer, [bx - size, by, bx, by - size, bx + size, by, bx, by + size],
        bright, en.color, true);
    }

    /* Incoming guided weapons get their own flashing marker. */
    if (world.weapons) {
      for (var w = 0; w < world.weapons.list.length; w++) {
        var p = world.weapons.list[w];
        if (!p.hostile || (p.type !== 'homing' && p.type !== 'missile')) continue;
        var pdx = p.x - player.x, pdz = p.z - player.z;
        var pd = Math.hypot(pdx, pdz);
        var prx = pdx * Math.cos(player.camera.yaw) - pdz * Math.sin(player.camera.yaw);
        var prz = pdx * Math.sin(player.camera.yaw) + pdz * Math.cos(player.camera.yaw);
        var px2 = cx + (pd > this.radarRange ? prx / pd * r : prx * scale);
        var py2 = cy - (pd > this.radarRange ? prz / pd * r : prz * scale);
        if (Math.floor(this.blink * 8) % 2 === 0) {
          poly(renderer, [px2 - 3 * u, py2 - 3 * u, px2 + 3 * u, py2 + 3 * u], 1, COLOR.MISSILE);
          poly(renderer, [px2 + 3 * u, py2 - 3 * u, px2 - 3 * u, py2 + 3 * u], 1, COLOR.MISSILE);
        }
      }
    }
  };

  /* Status readouts ------------------------------------------------------ */

  Hud.prototype.renderStatus = function (renderer, world) {
    var u = U(renderer);
    var g = world; /* the world object handed in is the game itself */
    var player = world.player;
    var pad = 10 * u;
    var size = 7 * u;

    text(renderer, 'SCORE', pad, pad, size * 0.62, -1, 0.6);
    text(renderer, padString(g.score, 6), pad, pad + 9 * u, size, -1, 1);
    if (!g.objective) {
      text(renderer, 'HI ' + padString(g.dailyDay ? g.dailyBest : g.highScore, 6),
        pad, pad + 20 * u, size * 0.72, -1, 0.65);
    }

    /* lives */
    var lives = Math.max(0, g.lives);
    for (var i = 0; i < Math.min(lives, 6); i++) {
      tankIcon(renderer, renderer.width - pad - (5 + i * 11) * u, pad + 6 * u, u * 0.9, 0.9, COLOR.PLAYER);
    }
    if (lives > 6) {
      text(renderer, 'X' + lives, renderer.width - pad, pad + 18 * u, size * 0.7, 1, 0.8);
    }

    if (!g.objective) {
      text(renderer, 'WAVE ' + g.wave, renderer.width - pad, pad + 30 * u, size * 0.72, 1, 0.8);
    }

    /* ammo, bottom left */
    var ay = renderer.height - pad - 22 * u;
    text(renderer, 'SHELLS', pad, ay, size * 0.62, -1, 0.6);
    var shells = player ? player.shells : 0;
    for (var s = 0; s < BZ.Player.LIMITS.SHELL_MAX; s++) {
      var on = s < shells;
      line(renderer, pad + s * 2.6 * u, ay + 9 * u, pad + s * 2.6 * u, ay + (on ? 3 : 6) * u,
        on ? 1 : 0.18, COLOR.SHELL);
    }
    text(renderer, 'MISSILES', pad, ay + 15 * u, size * 0.62, -1, 0.6);
    for (var m = 0; m < BZ.Player.LIMITS.MISSILE_MAX; m++) {
      var mon = m < (player ? player.missiles : 0);
      poly(renderer, [
        pad + m * 5 * u, ay + 30 * u,
        pad + (m * 5 + 2.4) * u, ay + 25 * u,
        pad + (m * 5 + 4.8) * u, ay + 30 * u
      ], mon ? 1 : 0.16, COLOR.MISSILE, true);
    }

    /* enemies remaining, bottom right */
    var remaining = g.enemiesRemaining();
    text(renderer, 'CONTACTS ' + remaining, renderer.width - pad, renderer.height - pad - 8 * u,
      size * 0.7, 1, 0.7);

    /* reload tick */
    if (player && player.shells < BZ.Player.LIMITS.SHELL_MAX) {
      var frac = 1 - util.clamp(player.reloadTimer / BZ.Player.LIMITS.SHELL_RELOAD, 0, 1);
      line(renderer, pad, ay + 12.5 * u, pad + 24 * u * frac, ay + 12.5 * u, 0.5, COLOR.SHELL);
    }
  };

  function padString(n, width) {
    var s = String(Math.max(0, Math.floor(n)));
    while (s.length < width) s = '0' + s;
    return s;
  }

  /* Crosshair ------------------------------------------------------------ */

  Hud.prototype.renderCrosshair = function (renderer, world) {
    var u = U(renderer);
    var player = world.player;
    if (!player || player.dead) return;
    var cx = renderer.width * 0.5;
    var cy = renderer.height * 0.5;
    var g = 4 * u, l = 11 * u;
    var col = COLOR.PLAYER;

    line(renderer, cx - l, cy, cx - g, cy, 0.95, col);
    line(renderer, cx + g, cy, cx + l, cy, 0.95, col);
    line(renderer, cx, cy - l, cx, cy - g, 0.95, col);
    line(renderer, cx, cy + g, cx, cy + l, 0.95, col);

    /* Elevation ladder: ticks every 5 degrees of barrel pitch. */
    for (var i = -2; i <= 2; i++) {
      if (i === 0) continue;
      var yy = cy - i * 9 * u;
      line(renderer, cx + l + 2 * u, yy, cx + l + (i === Math.round(player.barrelPitch / 0.087) ? 7 : 4) * u,
        yy, 0.4, col);
    }
    /* Range/lead bracket that tightens as the locked target closes. */
    var target = world.lockedTarget;
    var sc = this.lockProjection || (this.lockProjection = {});
    if (target) renderer.project(target.x, target.y + target.hitHeight, target.z, sc);
    if (target && sc.visible) {
      var sz = util.clamp(26 * u * (1 - util.clamp(sc.z / 500, 0, 0.8)), 7 * u, 26 * u);
      var c2 = COLOR.MISSILE;
      line(renderer, sc.x - sz, sc.y - sz * 0.6, sc.x - sz, sc.y - sz, 1, c2);
      line(renderer, sc.x - sz, sc.y - sz, sc.x - sz * 0.6, sc.y - sz, 1, c2);
      line(renderer, sc.x + sz * 0.6, sc.y - sz, sc.x + sz, sc.y - sz, 1, c2);
      line(renderer, sc.x + sz, sc.y - sz, sc.x + sz, sc.y - sz * 0.6, 1, c2);
      line(renderer, sc.x - sz, sc.y + sz * 0.6, sc.x - sz, sc.y + sz, 1, c2);
      line(renderer, sc.x - sz, sc.y + sz, sc.x - sz * 0.6, sc.y + sz, 1, c2);
      line(renderer, sc.x + sz * 0.6, sc.y + sz, sc.x + sz, sc.y + sz, 1, c2);
      line(renderer, sc.x + sz, sc.y + sz, sc.x + sz, sc.y + sz * 0.6, 1, c2);
    }
    if (world.hitMarker > 0) {
      for (var dx = -1; dx <= 1; dx += 2) {
        for (var dy = -1; dy <= 1; dy += 2) {
          line(renderer, cx + dx * 5 * u, cy + dy * 5 * u,
            cx + dx * 9 * u, cy + dy * 9 * u, 1, COLOR.SHELL);
        }
      }
    }
    if (target || world.missileNotice > 0) {
      var status = player.missiles === 0 ? 'MISSILES EMPTY' : player.missileCooldown > 0 ?
        'MISSILE COOLDOWN ' + player.missileCooldown.toFixed(1) + 'S' :
        target ? 'MISSILE LOCK' : 'MISSILE READY';
      text(renderer, status, cx, cy + 46 * u, 5.5 * u, 0, 1, COLOR.MISSILE);
    }
    if (player.periscope) {
      /* Periscope reticle: mil marks. */
      for (var m = 0; m < 8; m++) {
        var a = (m / 8) * util.TAU;
        var r1 = 30 * u, r2 = 34 * u;
        line(renderer, cx + Math.cos(a) * r1, cy + Math.sin(a) * r1,
          cx + Math.cos(a) * r2, cy + Math.sin(a) * r2, 0.6, col);
      }
    }
  };

  Hud.prototype.renderPeriscope = function (renderer, world) {
    var player = world.player;
    if (!player || !player.periscope) return;
    var u = U(renderer);
    var cx = renderer.width * 0.5, cy = renderer.height * 0.5;
    var r = Math.min(renderer.width, renderer.height) * 0.42;
    var segs = 48, pts = [];
    for (var i = 0; i < segs; i++) {
      var a = (i / segs) * util.TAU;
      pts.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    poly(renderer, pts, 0.8, COLOR.HUD);
    /* Height markers every 10 degrees of periscope elevation. */
    for (var d = -30; d <= 30; d += 10) {
      var yy = cy - Math.tan(d * util.DEG) * (renderer.height * 0.5) / Math.tan(BZ.Player.LIMITS.PERISCOPE_FOV / 2) * 0.5;
      var half = Math.sqrt(Math.max(0, r * r - (yy - cy) * (yy - cy))) * 0.16;
      line(renderer, cx - half, yy, cx - half * 0.55, yy, 0.45, COLOR.HUD);
      line(renderer, cx + half * 0.55, yy, cx + half, yy, 0.45, COLOR.HUD);
    }
    text(renderer, 'PERISCOPE', cx, cy + r * 0.78, 5.5 * u, 0, 0.55);
  };

  /* Messages and alerts -------------------------------------------------- */

  Hud.prototype.renderMessages = function (renderer, world) {
    var u = U(renderer);
    var cx = renderer.width * 0.5;
    if (this.messageTimer > 0 && this.message) {
      var size = 13 * u;
      var blink = this.messageTimer < 0.9 && Math.floor(this.blink * 10) % 2 === 0;
      if (!blink) {
        text(renderer, this.message, cx, renderer.height * 0.30, size, 0, 1);
        if (this.messageSub) {
          text(renderer, this.messageSub, cx, renderer.height * 0.30 + 18 * u, 6.5 * u, 0, 0.75);
        }
      }
    }

    /* Homing missile warning. */
    var threat = world.threat;
    if (threat && threat.distance < 320) {
      var urgency = util.clamp(1 - threat.distance / 320, 0, 1);
      if (Math.floor(this.blink * (4 + urgency * 10)) % 2 === 0) {
        var ty = renderer.height * 0.16;
        text(renderer, 'MISSILE', cx, ty, 9 * u, 0, 0.5 + urgency * 0.5, COLOR.MISSILE);
        /* Chevron pointing at the incoming missile. */
        var bx = cx + util.clamp(Math.tan(threat.angle || 0) * renderer.width * 0.22,
          -renderer.width * 0.34, renderer.width * 0.34);
        poly(renderer, [bx - 5 * u, ty - 14 * u, bx + 5 * u, ty - 4 * u], 1, COLOR.MISSILE);
        poly(renderer, [bx + 5 * u, ty - 14 * u, bx - 5 * u, ty - 4 * u], 1, COLOR.MISSILE);
      }
    }

    if (this.damageFlash > 0) {
      /* Damage vignette: four corner brackets in the threat colour. */
      var w = renderer.width, h = renderer.height, m = 16 * u, len = 26 * u;
      var i2 = util.clamp(this.damageFlash, 0, 1);
      line(renderer, m, m, m + len, m, i2, COLOR.ENEMY);
      line(renderer, m, m, m, m + len, i2, COLOR.ENEMY);
      line(renderer, w - m, m, w - m - len, m, i2, COLOR.ENEMY);
      line(renderer, w - m, m, w - m, m + len, i2, COLOR.ENEMY);
      line(renderer, m, h - m, m + len, h - m, i2, COLOR.ENEMY);
      line(renderer, m, h - m, m, h - m - len, i2, COLOR.ENEMY);
      line(renderer, w - m, h - m, w - m - len, h - m, i2, COLOR.ENEMY);
      line(renderer, w - m, h - m, w - m, h - m - len, i2, COLOR.ENEMY);
    }
  };

  /* Panels: title, options, help, game over ------------------------------ */

  function panel(renderer, x, y, w, h, intensity) {
    poly(renderer, [x, y, x + w, y, x + w, y + h, x, y + h], intensity != null ? intensity : 0.5);
  }

  Hud.prototype.renderOperation = function (renderer, world) {
    var objective = world.objective;
    var info;
    if (objective) {
      info = objective.label;
      if (world.mode === 'relay') {
        info += '   ' + Math.ceil(objective.health) + '%   ' + Math.ceil(objective.time) + 'S';
      } else if (world.mode === 'crossing' || world.mode === 'intercept') {
        var position = objective.target || world.player;
        var distance = Math.hypot(position.x - objective.x, position.z - objective.z);
        info += '   ' + Math.round(distance) + 'M';
        if (world.mode === 'crossing') {
          var heading = util.angleDelta(world.player.yaw, util.yawTo(world.player, objective));
          if (Math.abs(heading) > 0.15) info += heading < 0 ? '   LEFT' : '   RIGHT';
        }
      } else info += '   UNLIMITED AMMO';
    } else if (world.dailyDay) {
      info = 'DAILY ' + world.dailyDay;
    }
    if (info) text(renderer, info, renderer.width * 0.5, 64 * U(renderer), 5.5 * U(renderer), 0, 0.9);
  };

  Hud.prototype.renderTitle = function (renderer, world) {
    var u = U(renderer);
    var cx = renderer.width * 0.5;
    var g = world; /* the world object handed in is the game itself */
    var top = renderer.height * 0.16;

    text(renderer, 'BATTLEZONE', cx, top, 26 * u, 0, 1);
    text(renderer, 'VECTOR  ARCADE', cx, top + 32 * u, 6 * u, 0, 0.6);

    var promptOn = Math.floor(this.blink * 2.2) % 2 === 0;
    if (promptOn) {
      text(renderer, 'PRESS  ENTER  TO  PLAY', cx, renderer.height * 0.52, 9 * u, 0, 1);
    }
    text(renderer, 'CREDIT  ' + g.credits, 12 * u, renderer.height - 14 * u, 6 * u, -1, 0.7);
    text(renderer, '1980  VECTOR  REMAKE', renderer.width - 12 * u, renderer.height - 14 * u,
      6 * u, 1, 0.5);

    /* high scores */
    var scores = g.highScores;
    var sy = renderer.height * 0.63;
    text(renderer, 'HIGH  SCORES', cx, sy, 7 * u, 0, 0.85);
    for (var i = 0; i < Math.min(5, scores.length); i++) {
      var row = scores[i];
      var yy = sy + (12 + i * 9) * u;
      text(renderer, String(i + 1) + '.', cx - 62 * u, yy, 6 * u, -1, 0.6);
      text(renderer, row.name, cx - 52 * u, yy, 6 * u, -1, 0.95);
      text(renderer, padString(row.score, 6), cx + 62 * u, yy, 6 * u, 1, 0.95);
    }
    text(renderer, 'B  OPERATIONS      K  CONTROLS      O  OPTIONS',
      cx, renderer.height - 30 * u, 5.5 * u, 0, 0.5);
  };

  /**
   * Generic menu. `items` is [{label, value, enabled}] with `index` selected.
   */
  Hud.prototype.renderMenu = function (renderer, title, items, index, footer) {
    var u = U(renderer);
    var cx = renderer.width * 0.5;
    var rowH = 12 * u;
    var w = 180 * u;
    var h = (items.length + 2.4) * rowH;
    var x = cx - w / 2;
    var y = renderer.height * 0.5 - h / 2;

    panel(renderer, x, y, w, h, 0.45);
    text(renderer, title, cx, y + 4 * u, 8 * u, 0, 1);

    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var yy = y + (1.5 + i) * rowH;
      var selected = i === index;
      var inten = selected ? 1 : 0.55;
      if (selected) {
        line(renderer, x + 4 * u, yy + 3.5 * u, x + 9 * u, yy + 3.5 * u, 1);
        line(renderer, x + w - 9 * u, yy + 3.5 * u, x + w - 4 * u, yy + 3.5 * u, 1);
      }
      text(renderer, it.label, x + 13 * u, yy, 6 * u, -1, inten,
        it.enabled === false ? COLOR.HUD : (it.color != null ? it.color : COLOR.HUD));
      if (it.value != null) {
        text(renderer, it.value, x + w - 13 * u, yy, 6 * u, 1, inten,
          it.color != null ? it.color : COLOR.HUD);
      }
    }

    if (footer) {
      text(renderer, footer, cx, y + h - 8 * u, 5 * u, 0, 0.55);
    }
  };

  Hud.prototype.renderHelp = function (renderer, world) {
    var u = U(renderer);
    var cx = renderer.width * 0.5;
    var keys = world.input.keyLabel.bind(world.input);
    var rows = [
      [keys('forward') + ' / ' + keys('back'), 'DRIVE FORWARD / REVERSE'],
      [keys('turnLeft') + ' / ' + keys('turnRight'), 'TURN HULL'],
      [keys('turretLeft') + ' / ' + keys('turretRight'), 'TRAVERSE TURRET'],
      [keys('aimUp') + ' / ' + keys('aimDown'), 'ELEVATE GUN'],
      ['MOUSE', 'AIM TURRET'],
      [keys('fire') + ' / CLICK', 'FIRE CANNON'],
      [keys('missile') + ' / RMB', 'FIRE GUIDED MISSILE'],
      [keys('periscope'), 'PERISCOPE'],
      [keys('controls'), 'TANK LEVERS ON / OFF'],
      [keys('view'), 'FIRST / THIRD PERSON'],
      ['C', 'PHOSPHOR COLOR'],
      ['N', 'MUTE SOUND'],
      ['K', 'REBIND FROM TITLE OR OPTIONS'],
      ['ESC', 'PAUSE']
    ];
    var rowH = 9 * u;
    var h = (rows.length + 2.6) * rowH;
    var y = renderer.height * 0.5 - h / 2;
    panel(renderer, cx - 95 * u, y, 190 * u, h, 0.4);
    text(renderer, 'CONTROLS', cx, y + 3 * u, 8 * u, 0, 1);
    for (var i = 0; i < rows.length; i++) {
      var yy = y + (2 + i) * rowH;
      text(renderer, rows[i][0], cx - 85 * u, yy, 5.5 * u, -1, 1);
      text(renderer, rows[i][1], cx - 30 * u, yy, 5.5 * u, -1, 0.65);
    }
    text(renderer, 'PRESS ESC TO GO BACK', cx, y + h - 7 * u, 5.5 * u, 0, 0.6);
  };

  Hud.prototype.renderGameOver = function (renderer, world) {
    var u = U(renderer);
    var cx = renderer.width * 0.5;
    var g = world; /* the world object handed in is the game itself */
    var y = renderer.height * 0.22;
    text(renderer, g.runResult || 'GAME OVER', cx, y, 12 * u, 0, 1);
    var progress = g.objective ? g.objective.label : 'WAVE ' + g.wave;
    text(renderer, 'SCORE ' + g.score + '   ' + progress + '   KILLS ' + g.kills, cx, y + 17 * u, 7 * u, 0, 0.9);
    if (!g.runResult && g.lastDamageKind) {
      text(renderer, 'FINAL HIT: ' + g.lastDamageKind.toUpperCase(), cx, y + 28 * u, 6 * u, 0, 0.8);
    }
    if (g.weaponStats) {
      var shell = g.weaponStats.shell, missile = g.weaponStats.missile;
      text(renderer, 'HITS / FIRED', cx, y + 40 * u, 5.5 * u, 0, 0.7);
      text(renderer, 'CANNON ' + shell.hits + '/' + shell.fired + '   MISSILES ' + missile.hits + '/' + missile.fired,
        cx, y + 50 * u, 7 * u, 0, 0.9);
    }
    if (g.dailyDay) {
      text(renderer, g.dailyDay + '   DAILY BEST ' + g.dailyBest, cx, y + 62 * u, 6 * u, 0, 0.8);
    }

    if (g.enteringInitials) {
      var typed = g.initials + (Math.floor(this.blink * 3) % 2 === 0 ? '_' : ' ');
      text(renderer, 'ENTER  INITIALS', cx, renderer.height * 0.60, 7 * u, 0, 0.8);
      text(renderer, typed, cx, renderer.height * 0.60 + 14 * u, 12 * u, 0, 1);
      text(renderer, 'LEFT/RIGHT  SLOT      UP/DOWN  LETTER      ENTER  SAVE', cx,
        renderer.height * 0.60 + 34 * u, 5 * u, 0, 0.5);
    } else {
      text(renderer, 'ENTER  RETRY      ESC  TITLE', cx, renderer.height * 0.66, 7.5 * u, 0, 0.9);
    }
  };

  Hud.prototype.renderPaused = function (renderer, world) {
    var u = U(renderer);
    text(renderer, 'PAUSED', renderer.width * 0.5, renderer.height * 0.42, 16 * u, 0, 1);
    text(renderer, 'ESC RESUME   O OPTIONS   R RESTART   B END RUN',
      renderer.width * 0.5, renderer.height * 0.52, 6 * u, 0, 0.6);
  };

  Hud.prototype.renderWaveIntro = function (renderer, world) {
    var u = U(renderer);
    var g = world; /* the world object handed in is the game itself */
    var t = g.waveIntroTimer;
    if (t <= 0) return;
    var scale = 10 + util.smoothstep(0, 0.4, 1 - t) * 6;
    text(renderer, 'WAVE  ' + g.wave, renderer.width * 0.5, renderer.height * 0.4, scale * u, 0,
      util.clamp(t * 2, 0, 1));
    if (g.waveBonus) {
      text(renderer, 'BONUS  ' + g.waveBonus, renderer.width * 0.5, renderer.height * 0.4 + 20 * u,
        6 * u, 0, util.clamp(t * 2, 0, 1) * 0.8);
    }
  };

  BZ.Hud = Hud;
})(typeof globalThis !== 'undefined' ? globalThis : this);
