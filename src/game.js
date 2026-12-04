/* Battlezone - game loop, world and state machine.
 *
 * The simulation runs on a fixed 60 Hz step so the physics and AI behave the
 * same on any display; rendering happens once per animation frame.
 */
(function (root) {
  'use strict';

  var BZ = root.BZ || (root.BZ = {});
  var util = BZ.util;
  var COLOR = BZ.Renderer.COLOR;

  var STEP = 1 / 60;
  var MAX_STEPS = 5;
  var EXTRA_LIFE_EVERY = 10000;
  var START_LIVES = 4;
  var STORE_SCORES = 'battlezone.scores';
  var STORE_OPTIONS = 'battlezone.options';
  var STORE_DAILY = 'battlezone.daily';
  var OPERATIONS = [
    { mode: 'arcade', label: 'ARCADE', value: 'ENDLESS WAVES' },
    { mode: 'training', label: 'TRAINING', value: 'PRACTICE RANGE' },
    { mode: 'daily', label: 'DAILY', value: 'UTC CHALLENGE' },
    { mode: 'relay', label: 'DEFEND', value: 'GUARD THE RELAY' },
    { mode: 'crossing', label: 'CROSSING', value: 'CROSS THE MINEFIELD' },
    { mode: 'intercept', label: 'INTERCEPT', value: 'STOP THE BOMBER' }
  ];
  var CONTROL_ACTIONS = [
    ['forward', 'FORWARD'], ['back', 'REVERSE'], ['turnLeft', 'TURN LEFT'],
    ['turnRight', 'TURN RIGHT'], ['turretLeft', 'TURRET LEFT'], ['turretRight', 'TURRET RIGHT'],
    ['aimUp', 'AIM UP'], ['aimDown', 'AIM DOWN'], ['fire', 'CANNON'], ['missile', 'MISSILE'],
    ['brake', 'BRAKE'], ['periscope', 'PERISCOPE'], ['view', 'CAMERA'], ['controls', 'DRIVE MODE']
  ];

  var DEFAULT_OPTIONS = {
    palette: 'green',
    glow: true,
    scanlines: true,
    persistence: 1,
    sound: true,
    difficulty: 1,
    drawDistance: 1,
    resolution: 1,
    missileAssist: true,
    mouseSensitivity: 0.0022,
    invertMouseY: false,
    bindings: null,
  };

  var DRAW_DISTANCES = [420, 700, 1000];
  var DIFFICULTY_NAMES = ['EASY', 'NORMAL', 'HARD', 'EXPERT'];
  var PALETTES = ['green', 'amber', 'white', 'color'];

  function store() {
    try {
      return root.localStorage || null;
    } catch (err) {
      return null; /* file:// origins can refuse this */
    }
  }

  function Game(opts) {
    opts = opts || {};
    this.canvas = opts.canvas || null;
    /* 'window' (the default): the canvas is the stage and fills the viewport.
     * 'element': measure the element, for embedding. See Game#measure. */
    this.fit = opts.fit || 'window';
    this._sizeTimer = 0;
    this.options = Object.assign({}, DEFAULT_OPTIONS);
    this.loadOptions();

    this.renderer = new BZ.Renderer(this.canvas, {
      palette: this.options.palette,
      glow: this.options.glow,
      persistence: [0, 0.22, 0.42][this.options.persistence]
    });
    this.audio = new BZ.Audio();
    this.input = new BZ.Input({
      mouseSensitivity: this.options.mouseSensitivity, invertMouseY: this.options.invertMouseY
    });
    CONTROL_ACTIONS.forEach(function (row) {
      var code = this.options.bindings && this.options.bindings[row[0]];
      if (typeof code === 'string') this.input.rebind(row[0], [code]);
    }, this);
    this.hud = new BZ.Hud();
    this.effects = new BZ.Effects();
    this.weapons = new BZ.Weapons({ missileAssist: this.options.missileAssist });
    this.entities = new BZ.Entities();
    this.player = new BZ.Player();
    this.terrain = null;

    this.state = 'title';
    this.optionsReturn = 'title';
    this.hitMarker = 0;
    this.missileNotice = 0;
    this.mode = 'arcade';
    this.objective = null;
    this.controlIndex = 0;
    this.rebindAction = null;
    this.controlNotice = '';
    this.time = 0;
    this.frameCount = 0;
    this.fps = 60;
    this._fpsAccum = 0;
    this._fpsFrames = 0;

    this.score = 0;
    this.lives = START_LIVES;
    this.wave = 1;
    this.kills = 0;
    this.shotsHit = 0;
    this.credits = 1;
    this.nextExtraLife = EXTRA_LIFE_EVERY;

    this.wavePlan = [];
    this.waveSpawnTimer = 0;
    this.waveIntroTimer = 0;
    this.waveBonus = 0;
    this.difficulty = BZ.Entities.difficulty(1);

    this.highScores = this.loadScores();
    this.highScore = this.highScores.length ? this.highScores[0].score : 0;
    this.enteringInitials = false;
    this.initials = '';

    this.menuIndex = 0;
    this.menuItems = [];
    this.paused = false;
    this.ambient = 1;
    this.weather = { type: 'clear', intensity: 0, timer: 30 + Math.random() * 40 };
    this.threat = null;
    this.lockedTarget = null;
    this.attractTimer = 0;
    this.attractYaw = 0;
    this.lastTime = 0;
    this.accumulator = 0;
    this.lastDt = STEP;
    this.running = false;
    this.seed = (opts.seed != null ? opts.seed : Math.floor(Math.random() * 1e9)) >>> 0;
  }

  /* --- persistence ------------------------------------------------------ */

  Game.prototype.loadOptions = function () {
    var s = store();
    if (!s) return;
    try {
      var raw = s.getItem(STORE_OPTIONS);
      if (raw) {
        var saved = JSON.parse(raw);
        for (var k in DEFAULT_OPTIONS) {
          if (saved[k] === undefined) continue;
          var v = saved[k], d = DEFAULT_OPTIONS[k];
          /* A stale entry from an older build, or a hand-edited one, must not
           * hand the renderer a NaN size or a negative view distance. */
          if (typeof d === 'number') {
            if (typeof v !== 'number' || !isFinite(v)) continue;
          } else if (typeof v !== typeof d) continue;
          this.options[k] = v;
        }
      }
    } catch (err) { /* ignore corrupt settings */ }
    /* Everything numeric is an index or a multiplier: keep it in range. */
    var o = this.options;
    o.difficulty = util.clamp(Math.round(o.difficulty), 0, 3);
    o.persistence = util.clamp(Math.round(o.persistence), 0, 2);
    o.drawDistance = util.clamp(Math.round(o.drawDistance), 0, 2);
    o.resolution = util.clamp(o.resolution, 0.5, 1);
  };

  Game.prototype.saveOptions = function () {
    var s = store();
    if (!s) return;
    try { s.setItem(STORE_OPTIONS, JSON.stringify(this.options)); } catch (err) { /* full */ }
  };

  Game.prototype.loadScores = function () {
    var s = store();
    var fallback = [
      { name: 'AAA', score: 12000 }, { name: 'BBB', score: 8000 },
      { name: 'CCC', score: 5000 }, { name: 'DDD', score: 2500 },
      { name: 'EEE', score: 1000 }
    ];
    if (!s) return fallback;
    try {
      var raw = s.getItem(STORE_SCORES);
      if (!raw) return fallback;
      var list = JSON.parse(raw);
      if (!Array.isArray(list) || !list.length) return fallback;
      return list.slice(0, 8);
    } catch (err) {
      return fallback;
    }
  };

  Game.prototype.saveScores = function () {
    var s = store();
    if (!s) return;
    try { s.setItem(STORE_SCORES, JSON.stringify(this.highScores)); } catch (err) { /* full */ }
  };

  /* --- lifecycle -------------------------------------------------------- */

  Game.prototype.boot = function () {
    this.input.attach(this.canvas);
    this.buildTerrain(this.seed);
    this.resize();
    var self = this;
    if (root.addEventListener) {
      root.addEventListener('resize', function () { self.resize(); });
      root.addEventListener('orientationchange', function () { self.resize(); });
      root.addEventListener('blur', function () {
        if (self.state === 'playing') self.setPaused(true);
      });
    }
    /* Fires on any change to the element's box, including ones the window
     * resize event misses. Polled from the frame loop as a fallback. */
    if (root.ResizeObserver && this.canvas) {
      this._observer = new root.ResizeObserver(function () { self.resize(); });
      this._observer.observe(this.canvas);
    }
    if (!this.renderer.headless && root.console && root.console.info) {
      root.console.info('BATTLEZONE display: ' + this.debugSize());
    }
    this.enterTitle();
    return this;
  };

  Game.prototype.buildTerrain = function (seed) {
    this.terrain = new BZ.Terrain({
      seed: seed >>> 0,
      size: 2048,
      sample: 4,
      cell: 16,
      structures: true
    });
  };

  /**
   * The size the drawing buffer should cover, in CSS pixels.
   *
   * The window is the authority, not the element. A canvas is a replaced
   * element, so if the stylesheet ever fails to state a width and height it
   * falls back to the intrinsic 300x150 of its width/height attributes - and
   * measuring that hands the game a postage stamp in the top-left corner.
   * Reading the element back is doubly wrong once the script has written a
   * style to it, because the last size measured feeds itself in as the next.
   *
   * `fit: 'element'` opts into measuring the element instead, for embedding
   * the canvas somewhere other than the viewport.
   */
  Game.prototype.measure = function () {
    if (this.fit !== 'element') {
      var w = root.innerWidth, h = root.innerHeight;
      if (w > 1 && h > 1) return { width: w, height: h };
    }
    var bw = 0, bh = 0;
    if (this.canvas && this.canvas.getBoundingClientRect) {
      var box = this.canvas.getBoundingClientRect();
      bw = box.width; bh = box.height;
    }
    if (!(bw > 1) || !(bh > 1)) { bw = this.canvas && this.canvas.clientWidth; bh = this.canvas && this.canvas.clientHeight; }
    if (!(bw > 1) || !(bh > 1)) { bw = root.innerWidth || 800; bh = root.innerHeight || 600; }
    return { width: bw, height: bh };
  };

  Game.prototype.resize = function () {
    if (!this.canvas) return;
    var box = this.measure();
    this._lastBox = box;
    /* Fit the element's CSS box to the viewport before the renderer sizes the
     * buffer. A canvas is a replaced element: with nothing stating its size it
     * keeps the intrinsic 300x150 of its width/height attributes, and the
     * browser then squashes a full-size buffer into that stamp in the corner.
     * #stage states width/height 100% for the same reason, but the game should
     * not depend on the stylesheet being the one that got loaded. The value
     * comes from the window, never from the element, so it cannot feed itself
     * back in as the next measurement. */
    if (this.fit !== 'element' && this.canvas.style) {
      var cw = box.width + 'px', ch = box.height + 'px';
      /* Only write on change: this runs from a ResizeObserver, and rewriting
       * the same value would keep asking the layout whether it changed. */
      if (this.canvas.style.width !== cw) this.canvas.style.width = cw;
      if (this.canvas.style.height !== ch) this.canvas.style.height = ch;
    }
    this.renderer.resize(box.width, box.height, this.options.resolution);
    return box;
  };

  /* The resize event is not reliable on its own: browser zoom, a docked
   * devtools pane, a fullscreen toggle or a mobile URL bar can all change the
   * viewport without firing it. Called from the frame loop on a timer. */
  Game.prototype.checkSize = function () {
    var box = this.measure();
    var last = this._lastBox;
    if (last && Math.abs(box.width - last.width) <= 0.5 &&
        Math.abs(box.height - last.height) <= 0.5) return null;
    return this.resize();
  };

  /* A compact report of every size in the chain, for the console: the window,
   * the element's box, the drawing buffer and the renderer's own idea of it.
   * If the picture is the wrong shape, the disagreement is in here. */
  Game.prototype.debugSize = function () {
    var r = this.renderer;
    var box = this.measure();
    var el = this.canvas ? { w: this.canvas.width, h: this.canvas.height } : null;
    var rect = this.canvas && this.canvas.getBoundingClientRect
      ? this.canvas.getBoundingClientRect() : null;
    return 'window ' + (root.innerWidth | 0) + 'x' + (root.innerHeight | 0) +
      ' dpr ' + (root.devicePixelRatio || 1) +
      ' | measured ' + Math.round(box.width) + 'x' + Math.round(box.height) +
      ' | rect ' + (rect ? Math.round(rect.width) + 'x' + Math.round(rect.height) : 'n/a') +
      ' | canvas ' + (el ? el.w + 'x' + el.h : 'none') +
      ' | buffer ' + r.width + 'x' + r.height +
      ' | fit ' + this.fit +
      ' | resolution ' + this.options.resolution;
  };

  Game.prototype.start = function () {
    if (this.running) return;
    this.running = true;
    this.lastTime = (root.performance && root.performance.now) ? root.performance.now() : Date.now();
    this.accumulator = 0;
    var self = this;
    this._frame = function (ts) {
      if (!self.running) return;
      self.frame(ts);
      if (root.requestAnimationFrame) root.requestAnimationFrame(self._frame);
    };
    if (root.requestAnimationFrame) root.requestAnimationFrame(this._frame);
  };

  Game.prototype.stop = function () { this.running = false; };

  /* --- state transitions ------------------------------------------------ */

  Game.prototype.enterTitle = function () {
    this.state = 'title';
    this.operationIndex = 0;
    this.mode = 'arcade';
    this.dailyDay = null;
    this.objective = null;
    this.paused = false;
    this.attractTimer = 0;
    this.effects.reset();
    this.weapons.reset();
    this.entities.reset();
    this.player.alive = false;
    this.player.dead = false;
    this.player.periscope = false;
    this.audio.stopEngine();
    this.renderer.clearHard();
    this.spawnAttractScene();
  };

  Game.prototype.spawnAttractScene = function () {
    /* A few tanks roam around the origin so the title screen has a life of its
     * own. The player exists but is not drawn and cannot be hit. */
    this.player.x = 0; this.player.z = 0; this.player.y = this.terrain.heightAt(0, 0);
    this.player.camera.yaw = 0;
    this.player.camera.pitch = -0.06;
    this.player.camera.fov = 62 * util.DEG;
    var rng = util.makeRandom(this.seed ^ 0x5eed);
    for (var i = 0; i < 4; i++) {
      var a = rng() * util.TAU;
      var d = 90 + rng() * 180;
      this.entities.spawn(this, rng() < 0.25 ? 'smartTank' : 'tank',
        Math.cos(a) * d, Math.sin(a) * d, { accuracy: 0.3 });
    }
    this.entities.spawn(this, 'saucer', Math.cos(1.2) * 220, Math.sin(1.2) * 220, {});
  };

  Game.prototype.newGame = function (seed, mode, day) {
    this.mode = mode || 'arcade';
    this.dailyDay = this.mode === 'daily' ? (day || new Date().toISOString().slice(0, 10)) : null;
    if (this.dailyDay) seed = Number(this.dailyDay.replace(/-/g, ''));
    else if (seed == null && this.mode !== 'arcade') seed = 52801;
    this.objective = null;
    this.runResult = '';
    this.lastDamageKind = '';
    this.hitMarker = 0;
    this.weaponStats = { shell: { fired: 0, hits: 0 }, missile: { fired: 0, hits: 0 } };
    this.missileNotice = 0;
    this.audio.init();
    this.audio.resume();
    this.audio.play('start');
    if (this.options.sound) this.audio.startEngine();

    this.seed = seed != null ? (seed >>> 0) : Math.floor(Math.random() * 1e9) >>> 0;
    this.buildTerrain(this.seed);
    this.effects.reset();
    this.weapons.reset();
    this.entities.reset();

    this.score = 0;
    this.lives = START_LIVES;
    this.wave = 1;
    this.kills = 0;
    this.shotsHit = 0;
    this.waveBonus = 0;
    this.lockedTarget = null;
    this.threat = null;
    this.nextExtraLife = EXTRA_LIFE_EVERY;
    this.enteringInitials = false;
    this.initials = '';
    this.weatherRng = util.makeRandom(this.seed ^ 0x138c);
    this.weather = { type: 'clear', intensity: 0, timer: 45 + this.weatherRng() * 45 };
    this.entities.rng = util.makeRandom(this.seed ^ 0x7e8);
    this.weapons.missileAssist = this.dailyDay ? true : this.options.missileAssist;
    this.dailyBest = this.dailyDay ? this.loadDailyBest() : 0;

    this.player = new BZ.Player({
      tankControls: !this.dailyDay && this.player.tankControls,
      thirdPerson: !this.dailyDay && this.player.thirdPerson
    });
    this.player.reset({ x: 0, z: 0 });
    this.player.y = this.terrain.heightAt(0, 0);
    this.player.invulnerable = 3;

    this.state = 'playing';
    this.paused = false;
    if (this.mode === 'arcade' || this.mode === 'daily') this.startWave(1);
    else this.startObjective();
  };

  Game.prototype.setPaused = function (paused) {
    this.paused = paused;
    this.state = paused ? 'paused' : 'playing';
    if (paused) this.audio.stopEngine();
    else if (this.options.sound) this.audio.startEngine();
  };

  Game.prototype.gameOver = function () {
    this.state = 'gameover';
    this.audio.stopEngine();
    this.audio.play('gameover');
    this.entities.reset();
    this.weapons.reset();
    if (this.dailyDay && this.score > this.dailyBest) {
      this.dailyBest = this.score;
      var storage = store();
      try { if (storage) storage.setItem(STORE_DAILY + '.' + this.dailyDay, String(this.score)); }
      catch (err) { /* local storage may be unavailable */ }
    }
    var qualifies = this.mode === 'arcade' && this.score > 0 &&
      (this.highScores.length < 8 || this.score > this.highScores[this.highScores.length - 1].score);
    if (qualifies) {
      this.enteringInitials = true;
      this.initials = '';
    } else {
      this.enteringInitials = false;
    }
  };

  Game.prototype.loadDailyBest = function () {
    var storage = store();
    try { return storage ? Number(storage.getItem(STORE_DAILY + '.' + this.dailyDay)) || 0 : 0; }
    catch (err) { return 0; }
  };

  Game.prototype.startObjective = function () {
    this.wavePlan = [];
    this.waveIntroTimer = 0;
    this.ambient = 1;
    this.lives = this.mode === 'training' ? START_LIVES : 1;
    if (this.mode === 'training') {
      this.objective = { label: 'TRAINING RANGE' };
      this.updateObjective(0);
      this.hud.say('TRAINING RANGE', 'UNLIMITED AMMO', 3);
    } else if (this.mode === 'relay') {
      this.objective = { label: 'DEFEND RELAY', x: 0, z: 20, health: 100, time: 40 };
      this.entities.spawn(this, 'tank', -85, 210, {});
      this.entities.spawn(this, 'tank', 85, 210, {});
      this.entities.spawn(this, 'smartTank', 0, 325, {});
      this.hud.say('DEFEND RELAY', 'HOLD FOR 40 SECONDS', 3);
    } else if (this.mode === 'crossing') {
      this.objective = { label: 'REACH BEACON', x: 0, z: 390 };
      for (var row = 0; row < 7; row++) {
        for (var col = -3; col <= 3; col++) {
          this.entities.spawn(this, 'mine', col * 28 + (row % 2) * 14, 76 + row * 43, {});
        }
      }
      this.hud.say('CROSS THE MINEFIELD', 'REACH THE BEACON', 3);
    } else if (this.mode === 'intercept') {
      this.objective = { label: 'INTERCEPT BOMBER', x: 0, z: 100 };
      var jet = this.entities.spawn(this, 'jet', 0, 460, {});
      jet.yaw = Math.PI;
      this.objective.target = jet;
      this.hud.say('INTERCEPT BOMBER', 'STOP IT BEFORE THE BEACON', 3);
    }
  };

  Game.prototype.resetPracticeTargets = function () {
    this.entities.spawn(this, 'tank', -24, 112, { practice: {} });
    this.entities.spawn(this, 'saucer', 24, 155, { practice: { moving: true, x: 24 } });
  };

  Game.prototype.finishOperation = function (result) {
    this.runResult = result;
    this.gameOver();
  };

  Game.prototype.updateObjective = function (dt) {
    var objective = this.objective;
    if (this.mode === 'training') {
      this.player.shells = BZ.Player.LIMITS.SHELL_MAX;
      this.player.missiles = BZ.Player.LIMITS.MISSILE_MAX;
      if (!this.entities.aliveCount()) this.resetPracticeTargets();
    } else if (this.mode === 'relay') {
      objective.time -= dt;
      if (objective.health <= 0) this.finishOperation('RELAY DESTROYED');
      else if (objective.time <= 0 || !this.entities.aliveCount()) this.finishOperation('RELAY SECURED');
    } else if (this.mode === 'crossing') {
      if (Math.hypot(this.player.x - objective.x, this.player.z - objective.z) < 15) {
        this.finishOperation('CROSSING COMPLETE');
      }
    } else if (this.mode === 'intercept') {
      if (!objective.target.alive) this.finishOperation('BOMBER INTERCEPTED');
      else if (objective.target.z <= objective.z) this.finishOperation('BOMBER REACHED DROP ZONE');
    }
  };

  Game.prototype.commitScore = function () {
    var name = (this.initials || '???').toUpperCase().slice(0, 3);
    while (name.length < 3) name += '-';
    this.highScores.push({ name: name, score: this.score, wave: this.wave });
    this.highScores.sort(function (a, b) { return b.score - a.score; });
    this.highScores = this.highScores.slice(0, 8);
    this.highScore = this.highScores[0].score;
    this.saveScores();
    this.enteringInitials = false;
    this.audio.play('extra');
  };

  /* --- waves ------------------------------------------------------------ */

  Game.prototype.startWave = function (n) {
    this.wave = n;
    this.wavePlan = BZ.Entities.wavePlan(n);
    this.difficulty = BZ.Entities.difficulty(this.dailyDay ? n : n + this.options.difficulty - 1);
    this.waveIntroTimer = 2.2;
    this.waveSpawnTimer = 0;
    this.ambient = (n % 4 === 0) ? 0.72 : 1; /* every fourth wave is a night op */
    this.hud.say('WAVE ' + n, n % 4 === 0 ? 'NIGHT OPERATION' : 'ENEMY CONTACTS INBOUND', 2.2);
  };

  Game.prototype.enemiesRemaining = function () {
    return this.wavePlan.length + this.entities.spawns.length + this.entities.aliveCount();
  };

  Game.prototype.updateWave = function (dt) {
    if (this.waveIntroTimer > 0) {
      this.waveIntroTimer -= dt;
      return;
    }

    var diff = this.difficulty;
    if (this.wavePlan.length &&
        this.entities.aliveCount() + this.entities.spawns.length < diff.maxAlive) {
      this.waveSpawnTimer -= dt;
      if (this.waveSpawnTimer <= 0) {
        var type = this.wavePlan.shift();
        var spot = this.entities.pickSpawnPoint(this,
          type === 'jet' ? 500 : 170, type === 'jet' ? 900 : 470);
        this.entities.queueSpawn(this, type, spot.x, spot.z, diff.spawnDelay, {
          accuracy: diff.accuracy
        });
        this.waveSpawnTimer = util.randRange(this.entities.rng, 0.5, 1.6);
      }
    }

    if (!this.wavePlan.length && !this.entities.spawns.length &&
        this.entities.aliveCount() === 0) {
      var shell = this.weaponStats.shell, missile = this.weaponStats.missile;
      var fired = shell.fired + missile.fired;
      var acc = fired ? (shell.hits + missile.hits) / fired : 0;
      this.waveBonus = 250 * this.wave + Math.round(acc * 500);
      this.addScore(this.waveBonus);
      this.player.missiles = Math.min(BZ.Player.LIMITS.MISSILE_MAX, this.player.missiles + 2);
      this.player.shells = BZ.Player.LIMITS.SHELL_MAX;
      this.startWave(this.wave + 1);
      this.audio.play('extra');
    }
  };

  /* --- scoring and damage ----------------------------------------------- */

  Game.prototype.addScore = function (n) {
    this.score += n;
    if (this.score >= this.nextExtraLife) {
      this.nextExtraLife += EXTRA_LIFE_EVERY;
      this.lives++;
      this.hud.say('EXTRA  TANK', null, 1.6);
      this.audio.play('extra');
    }
  };

  Game.prototype.damageEntity = function (entity, amount, source, kind) {
    if (!entity || !entity.alive) return false;
    entity.hp -= amount;
    if (entity.hp > 0) {
      if (this.effects) {
        this.effects.explosion(entity.x, entity.y + entity.hitHeight, entity.z, {
          size: 2.5, color: entity.color, shards: 2
        });
      }
      return false;
    }
    entity.alive = false;
    this.kills++;
    if (source === this.player) this.shotsHit++;
    this.addScore(entity.score);
    this.effects.explosion(entity.x, entity.y + entity.hitHeight, entity.z, {
      size: entity.radius * 1.1, color: entity.color, big: entity.type === 'saucer',
      shards: entity.type === 'saucer' ? 12 : 8
    });
    this.audio.play(entity.type === 'saucer' ? 'bigExplosion' : 'explosion', { size: 1 });
    this.renderer.shake(entity.type === 'saucer' ? 5 : 3);
    this.hud.flash = 0.4;
    return true;
  };

  Game.prototype.damagePlayer = function (amount, source, kind) {
    if (this.mode === 'training' || !this.player.alive || this.player.dead || this.player.invulnerable > 0) return false;
    this.player.kill(this, source, kind);
    this.lastDamageKind = kind || (source && source.type) || 'unknown';
    this.hud.damageFlash = 1;
    this.lives--;
    return true;
  };

  /**
   * Single entry point for every detonation: visuals, terrain damage and
   * area damage to whatever is nearby.
   */
  Game.prototype.onExplosion = function (x, y, z, radius, damage, hostile, source, kind, projectile) {
    if (hostile && this.mode === 'relay' && this.objective) {
      var relay = this.objective;
      var distance = Math.hypot(x - relay.x, z - relay.z, y - this.terrain.heightAt(relay.x, relay.z));
      var falloff = Math.max(0, 1 - distance / (radius + 10));
      relay.health = Math.max(0, relay.health - damage * 0.2 * falloff);
    }
    var big = radius >= 14;
    this.effects.explosion(x, y, z, {
      size: radius * 0.55, color: hostile ? COLOR.ENEMY : COLOR.SHELL,
      big: big, shards: big ? 10 : 6
    });
    this.audio.play(big ? 'bigExplosion' : 'explosion', { size: big ? 1.3 : 0.9 });

    if (this.terrain && kind !== 'mine' && radius > 8 && !(projectile && projectile.structureHit)) {
      this.terrain.crater(x, z, Math.min(18, radius * 0.8), Math.min(4, radius * 0.16));
    }

    /* Direct area damage: anything inside the blast takes a scaled hit. */
    var hits = this.weapons.damageInRadius(this, x, y, z, radius, damage, hostile, source);
    if (projectile && !hostile && source === this.player && this.weaponStats &&
        this.weaponStats[kind] && (projectile.directHit || hits.length)) {
      this.weaponStats[kind].hits++;
      this.hitMarker = 0.25;
    }
    for (var i = 0; i < hits.length; i++) {
      var h = hits[i];
      if (h.what === 'player') {
        this.damagePlayer(damage * h.falloff, source, kind);
      } else {
        /* Tanks die to one good shell; splash is generous so near misses count. */
        this.damageEntity(h.entity, Math.max(1, damage * h.falloff), source, kind);
      }
    }
    /* Pop enemy guided weapons caught in the blast. */
    if (!hostile) this.weapons.damageNearby(this, x, y, z, radius * 0.9, true);
  };

  /* --- per step --------------------------------------------------------- */

  Game.prototype.step = function (dt) {
    this.time += dt;
    this.input.update();

    switch (this.state) {
      case 'title':
        this.stepAttract(dt);
        break;
      case 'playing':
        this.stepPlaying(dt);
        break;
      case 'paused':
        this.hud.update(dt);
        if (this.input.pressedCode('KeyB')) this.finishOperation('RUN ENDED');
        else this.handleGlobalKeys();
        break;
      case 'options':
        this.hud.update(dt);
        if (this.input.pressedCode('KeyK')) this.openControls('options');
        else if (this.input.pressed('options') || this.input.pressed('pause')) this.state = this.optionsReturn;
        else this.handleMenuInput();
        break;
      case 'controlSettings':
        this.stepControlSettings();
        break;
      case 'operations':
        this.stepOperations();
        break;
      case 'help':
        this.hud.update(dt);
        this.handleGlobalKeys();
        break;
      case 'gameover':
        this.effects.update(dt, this.terrain);
        this.hud.update(dt);
        this.stepGameOver();
        break;
    }
    this.input.endStep();
  };

  var ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

  Game.prototype.stepOperations = function () {
    var i = this.input;
    if (i.pressed('pause') || i.pressedCode('KeyB')) this.state = 'title';
    else if (i.pressed('up') || i.pressed('down')) this.moveOperation(i.pressed('up') ? -1 : 1);
    else if (i.pressed('start')) this.newGame(undefined, OPERATIONS[this.operationIndex].mode);
  };

  Game.prototype.moveOperation = function (delta) {
    this.operationIndex = (this.operationIndex + delta + OPERATIONS.length) % OPERATIONS.length;
    this.audio.play('ui');
  };

  Game.prototype.openControls = function (returnState) {
    this.controlReturn = returnState;
    this.controlIndex = 0;
    this.rebindAction = null;
    this.controlNotice = '';
    this.state = 'controlSettings';
  };

  Game.prototype.controlItems = function () {
    var items = [
      { label: 'MOUSE SENSITIVITY', value: Math.round(this.input.mouseSensitivity / 0.0022 * 100) + '%' },
      { label: 'INVERT MOUSE Y', value: this.input.invertMouseY ? 'ON' : 'OFF' }
    ];
    CONTROL_ACTIONS.forEach(function (row) {
      items.push({ label: row[1], value: this.input.keyLabel(row[0]) });
    }, this);
    items.push({ label: 'RESET CONTROLS', value: 'ENTER' });
    return items;
  };

  Game.prototype.stepControlSettings = function () {
    var i = this.input;
    var code = i.firstPressedCode();
    if (this.rebindAction) {
      if (!code) return;
      if (code === 'Escape') {
        this.rebindAction = null;
        this.controlNotice = '';
        return;
      }
      var action = this.rebindAction;
      var reserved = ['Escape', 'Enter', 'NumpadEnter', 'KeyB', 'KeyH', 'KeyK', 'KeyO',
        'KeyR', 'KeyC', 'KeyN', 'F1'];
      var taken = CONTROL_ACTIONS.some(function (row) {
        return row[0] !== action && i.keysFor(row[0]).indexOf(code) !== -1;
      });
      if (taken || reserved.indexOf(code) !== -1) {
        this.controlNotice = 'KEY IN USE   TRY ANOTHER OR ESC';
        return;
      }
      i.rebind(action, [code]);
      if (!this.options.bindings) this.options.bindings = {};
      this.options.bindings[action] = code;
      this.saveOptions();
      this.rebindAction = null;
      this.controlNotice = '';
      return;
    }

    var count = CONTROL_ACTIONS.length + 3;
    if (i.pressed('pause') || i.pressedCode('KeyK')) this.state = this.controlReturn;
    else if (i.pressed('up')) this.controlIndex = (this.controlIndex + count - 1) % count;
    else if (i.pressed('down')) this.controlIndex = (this.controlIndex + 1) % count;
    else if (this.controlIndex === 0 && (i.pressed('left') || i.pressed('right'))) {
      var delta = i.pressed('left') ? -1 : 1;
      this.options.mouseSensitivity = i.mouseSensitivity = util.clamp(i.mouseSensitivity + delta * 0.00022, 0.00044, 0.0044);
      this.saveOptions();
    } else if (this.controlIndex === 1 && (i.pressed('left') || i.pressed('right') || i.pressed('start'))) {
      this.options.invertMouseY = i.invertMouseY = !i.invertMouseY;
      this.saveOptions();
    } else if (i.pressed('start') && this.controlIndex === count - 1) {
      i.resetBindings();
      this.options.bindings = null;
      this.options.mouseSensitivity = i.mouseSensitivity = DEFAULT_OPTIONS.mouseSensitivity;
      this.options.invertMouseY = i.invertMouseY = DEFAULT_OPTIONS.invertMouseY;
      this.saveOptions();
    } else if (i.pressed('start') && this.controlIndex >= 2) {
      this.rebindAction = CONTROL_ACTIONS[this.controlIndex - 2][0];
      this.controlNotice = 'PRESS NEW KEY   ESC CANCEL';
    }
  };

  Game.prototype.stepGameOver = function () {
    var i = this.input;
    if (this.enteringInitials) {
      var slot = this.initials.length;
      if (i.pressed('left') && slot > 0) this.initials = this.initials.slice(0, -1);
      if (i.pressed('right') && slot < 3) this.initials += 'A';
      if (i.pressed('up')) {
        var c = ALPHABET.indexOf(this.initials.charAt(slot - 1));
        this.initials = this.initials.slice(0, slot - 1) +
          ALPHABET.charAt((c + 1) % ALPHABET.length);
        this.audio.play('ui');
      }
      if (i.pressed('down')) {
        var d = ALPHABET.indexOf(this.initials.charAt(slot - 1));
        this.initials = this.initials.slice(0, slot - 1) +
          ALPHABET.charAt((d + ALPHABET.length - 1) % ALPHABET.length);
        this.audio.play('ui');
      }
      if (i.pressed('start') || i.pressed('fire')) {
        if (this.initials.length >= 3) this.commitScore();
        else this.enterTitle();
      }
      return;
    }
    if (i.pressed('start') || i.pressed('fire') || i.pressed('restart')) {
      this.newGame(this.mode === 'arcade' ? undefined : this.seed, this.mode, this.dailyDay);
      return;
    }
    if (i.pressed('pause')) this.enterTitle();
    this.handleGlobalKeys();
  };

  Game.prototype.stepAttract = function (dt) {
    this.attractTimer += dt;
    this.attractYaw += dt * 0.055;
    var r = 150;
    var cam = this.player.camera;
    cam.x = Math.cos(this.attractYaw) * r;
    cam.z = Math.sin(this.attractYaw) * r;
    cam.y = this.terrain.heightAt(cam.x, cam.z) + 26;
    cam.yaw = util.wrapAngle(this.attractYaw + Math.PI / 2);
    cam.pitch = -0.1;
    cam.fov = 62 * util.DEG;

    this.entities.update(dt, this);
    this.weapons.update(dt, this);
    this.effects.update(dt, this.terrain);
    this.hud.update(dt);

    if (this.entities.aliveCount() < 5 && this.attractTimer > 4) {
      this.attractTimer = 0;
      var a = Math.random() * util.TAU;
      this.entities.spawn(this, Math.random() < 0.2 ? 'saucer' : 'tank',
        cam.x + Math.cos(a) * 220, cam.z + Math.sin(a) * 220, { accuracy: 0.25 });
    }

    if (this.input.pressedCode('KeyB')) {
      this.operationIndex = 0;
      this.state = 'operations';
    } else if (this.input.pressedCode('KeyK')) {
      this.openControls('title');
    } else if (this.input.pressed('up') || this.input.pressed('down')) {
      this.moveOperation(this.input.pressed('up') ? -1 : 1);
    } else if (this.input.pressed('start') || this.input.pressed('fire')) {
      this.newGame(undefined, OPERATIONS[this.operationIndex].mode);
    }
    this.handleGlobalKeys();
  };

  Game.prototype.stepPlaying = function (dt) {
    this.hitMarker = Math.max(0, this.hitMarker - dt);
    this.missileNotice = Math.max(0, this.missileNotice - dt);
    this.player.update(dt, this, this.input);
    this.entities.update(dt, this);
    this.weapons.update(dt, this);
    this.effects.update(dt, this.terrain);
    this.hud.update(dt);
    this.updateWeather(dt);
    if (this.player.dead && this.player.respawnTimer <= 0) {
      if (this.lives <= 0) {
        this.gameOver();
        return;
      } else {
        /* Respawn away from the worst of the fighting. */
        var spot = this.entities.pickSpawnPoint(this, 120, 260);
        this.player.respawn(spot);
        this.player.y = this.terrain.heightAt(spot.x, spot.z);
        this.hud.say('READY', null, 1.4);
      }
    }
    if (!this.player.dead && this.objective) this.updateObjective(dt);
    else if (!this.objective) this.updateWave(dt);
    if (this.state === 'gameover') return;
    this.updateThreat();
    this.updateLockTarget();
    this.audio.updateEngine({ throttle: this.player.throttle, speed: this.player.speed });
    this.handleGlobalKeys();
  };

  Game.prototype.handleGlobalKeys = function () {
    var i = this.input;
    if (i.pressed('pause')) {
      if (this.state === 'playing') this.setPaused(true);
      else if (this.state === 'paused') this.setPaused(false);
      else if (this.state === 'help') this.state = this.helpReturn;
      else if (this.state === 'title') this.enterTitle();
    }
    if (i.pressed('options')) {
      if (this.state === 'playing' || this.state === 'paused' || this.state === 'title') {
        this.optionsReturn = this.state;
        this.state = 'options';
        this.menuIndex = 0;
        this.audio.play('ui');
      }
    }
    if (i.pressed('help')) {
      if (this.state === 'help') this.state = this.helpReturn;
      else {
        this.helpReturn = this.state;
        this.state = 'help';
      }
    }
    if (i.pressed('mute')) {
      this.options.sound = !this.options.sound;
      this.audio.setMuted(!this.options.sound);
      if (this.options.sound) this.audio.startEngine();
      else this.audio.stopEngine();
      this.saveOptions();
    }
    if (i.pressed('palette')) {
      var idx = PALETTES.indexOf(this.options.palette);
      this.options.palette = PALETTES[(idx + 1) % PALETTES.length];
      this.renderer.setPalette(this.options.palette);
      this.saveOptions();
      this.audio.play('ui');
    }
    if (i.pressed('view')) {
      this.player.thirdPerson = !this.player.thirdPerson;
      this.audio.play('ui');
    }
    if (i.pressed('controls')) {
      this.player.tankControls = !this.player.tankControls;
      this.audio.play('ui');
      this.hud.say(this.player.tankControls ? 'TANK  LEVERS' : 'MODERN  CONTROLS', null, 1.2);
    }
    if (i.pressed('restart') && (this.state === 'paused' || this.state === 'gameover')) {
      this.newGame(this.mode === 'arcade' ? undefined : this.seed, this.mode, this.dailyDay);
    }
  };

  Game.prototype.updateWeather = function (dt) {
    var w = this.weather;
    w.timer -= dt;
    if (w.timer <= 0) {
      if (w.type === 'clear') {
        w.type = 'sandstorm';
        w.timer = 18 + this.weatherRng() * 22;
        this.hud.say('SANDSTORM', 'VISIBILITY  REDUCED', 2.5);
      } else {
        w.type = 'clear';
        w.timer = 50 + this.weatherRng() * 60;
      }
    }
    var target = w.type === 'sandstorm' ? 1 : 0;
    w.intensity = util.approach(w.intensity, target, 0.6, dt);
  };

  Game.prototype.updateThreat = function () {
    var t = this.weapons.nearestThreat(this);
    if (!t) { this.threat = null; return; }
    var dx = t.projectile.x - this.player.x;
    var dz = t.projectile.z - this.player.z;
    var bearing = Math.atan2(dx, dz);
    this.threat = {
      distance: t.distance,
      angle: util.wrapAngle(bearing - this.player.camera.yaw),
      projectile: t.projectile
    };
    if (t.distance < 260) this.audio.warnAt(this.time, 0.45);
  };

  /* What the crosshair is currently on, for the lock bracket. */
  Game.prototype.updateLockTarget = function () {
    var launch = this.player.missileLaunchPoint();
    this.lockedTarget = this.weapons.missileAssist && !this.player.dead ?
      this.weapons.pickLockTarget(this, launch.x, launch.y, launch.z, launch.yaw, launch.pitch) : null;
  };

  /* --- rendering -------------------------------------------------------- */

  Game.prototype.render = function () {
    var r = this.renderer;
    var cam = this.player.camera;

    /* Weather and options bend the view. */
    var base = DRAW_DISTANCES[util.clamp(this.options.drawDistance | 0, 0, 2)];
    r.drawDistance = base * (1 - this.weather.intensity * 0.55);
    r.fogStart = 0.55 - this.weather.intensity * 0.3;

    r.setCamera(cam);
    r.beginFrame();

    if (this.terrain) {
      this.terrain.render(r, { intensity: this.ambient });
      this.terrain.renderBoundary(r);
      this.terrain.renderStructures(r, this.ambient);
    }
    this.entities.render(r);
    this.weapons.render(r);
    this.effects.render(r);
    this.player.render(r, this);
    var beacon = this.objective;
    if (beacon && beacon.x != null && this.state !== 'gameover') {
      var ground = this.terrain.heightAt(beacon.x, beacon.z);
      var color = { color: COLOR.HUD, intensity: 0.9 };
      r.pushSeg(beacon.x, ground, beacon.z, beacon.x, ground + 18, beacon.z, color);
      r.pushSeg(beacon.x - 7, ground + 12, beacon.z, beacon.x + 7, ground + 12, beacon.z, color);
    }

    if (this.weather.intensity > 0.05) this.renderWeather(r);

    /* HUD layer. */
    if (this.state === 'title') {
      this.hud.renderTitle(r, this, OPERATIONS);
    } else if (this.state === 'operations') {
      this.hud.renderMenu(r, 'OPERATIONS', OPERATIONS, this.operationIndex, 'UP/DOWN SELECT   ENTER PLAY   ESC BACK');
    } else if (this.state === 'controlSettings') {
      var first = Math.max(0, this.controlIndex - 7);
      this.hud.renderMenu(r, 'CONTROLS', this.controlItems().slice(first, first + 8),
        this.controlIndex - first, this.controlNotice || 'ARROWS SELECT / ADJUST   ENTER BIND   ESC BACK');
    } else if (this.state === 'options') {
      this.hud.renderStatus(r, this);
      this.hud.renderMenu(r, 'OPTIONS', this.buildMenu(), this.menuIndex,
        'ARROWS SELECT / CHANGE   K CONTROLS   O BACK');
    } else if (this.state === 'help') {
      this.hud.renderHelp(r, this);
    } else if (this.state === 'gameover') {
      this.hud.renderGameOver(r, this);
    } else {
      this.hud.renderStatus(r, this);
      this.hud.renderRadar(r, this);
      this.hud.renderCrosshair(r, this);
      this.hud.renderOperation(r, this);
      this.hud.renderPeriscope(r, this);
      this.hud.renderMessages(r, this);
      this.hud.renderWaveIntro(r, this);
      if (this.state === 'paused') this.hud.renderPaused(r, this);
    }

    r.updateShake(this.lastDt || STEP);
    r.endFrame();
  };

  Game.prototype.renderWeather = function (r) {
    /* Wind streaks: cheap, and they sell the storm more than fog alone. */
    var n = Math.round(40 * this.weather.intensity);
    var u = r.height / 240;
    var t = this.time * 6;
    for (var i = 0; i < n; i++) {
      var seed = i * 977.31;
      var x = ((Math.sin(seed) * 0.5 + 0.5) * 1.4 - 0.2) * r.width + Math.sin(t + i) * 40 * u;
      var y = ((Math.cos(seed * 1.7) * 0.5 + 0.5)) * r.height;
      var len = (6 + (i % 5) * 3) * u;
      r.pushHudSeg(x, y, x - len * 1.6, y + len * 0.35, {
        color: COLOR.TERRAIN, intensity: 0.18 * this.weather.intensity
      });
    }
  };

  /* --- options menu ----------------------------------------------------- */

  Game.prototype.buildMenu = function () {
    var o = this.options;
    return [
      { label: 'DIFFICULTY', value: this.dailyDay ? 'DAILY NORMAL' : DIFFICULTY_NAMES[util.clamp(o.difficulty, 0, 3)] },
      { label: 'PHOSPHOR', value: String(o.palette).toUpperCase() },
      { label: 'GLOW', value: o.glow ? 'ON' : 'OFF' },
      { label: 'SCANLINES', value: o.scanlines ? 'ON' : 'OFF' },
      { label: 'PERSISTENCE', value: ['OFF', 'LOW', 'HIGH'][util.clamp(o.persistence, 0, 2)] },
      { label: 'SOUND', value: o.sound ? 'ON' : 'OFF' },
      { label: 'MISSILE ASSIST', value: this.dailyDay && this.optionsReturn !== 'title' ? 'DAILY ON' : (o.missileAssist ? 'ON' : 'OFF') },
      { label: 'VIEW DISTANCE', value: ['NEAR', 'MID', 'FAR'][util.clamp(o.drawDistance, 0, 2)] },
      { label: 'RESOLUTION', value: ['ECONOMY', 'BALANCED', 'FULL'][util.clamp(Math.round((o.resolution - 0.5) * 4), 0, 2)] }
    ];
  };

  Game.prototype.moveMenu = function (delta) {
    var n = this.buildMenu().length;
    this.menuIndex = (this.menuIndex + delta + n) % n;
    this.audio.play('ui');
  };

  Game.prototype.adjustMenu = function (delta) {
    var o = this.options;
    switch (this.menuIndex) {
      case 0:
        if (!this.dailyDay) {
          o.difficulty = util.clamp(o.difficulty + delta, 0, 3);
          this.difficulty = BZ.Entities.difficulty(this.wave + o.difficulty - 1);
        }
        break;
      case 1: {
        var i = PALETTES.indexOf(o.palette);
        o.palette = PALETTES[util.clamp((i + delta + PALETTES.length) % PALETTES.length, 0, 3)];
        this.renderer.setPalette(o.palette);
        break;
      }
      case 2: o.glow = !o.glow; this.renderer.glowEnabled = o.glow; break;
      case 3: o.scanlines = !o.scanlines; this.applyScanlines(); break;
      case 4: o.persistence = util.clamp(o.persistence + delta, 0, 2);
        this.renderer.persistence = [0, 0.22, 0.42][o.persistence]; break;
      case 5: o.sound = !o.sound; this.audio.setMuted(!o.sound);
        if (o.sound) this.audio.startEngine(); else this.audio.stopEngine(); break;
      case 6:
        if (!this.dailyDay || this.optionsReturn === 'title') {
          o.missileAssist = !o.missileAssist;
          this.weapons.missileAssist = o.missileAssist;
        }
        break;
      case 7: o.drawDistance = util.clamp(o.drawDistance + delta, 0, 2); break;
      case 8: o.resolution = util.clamp(o.resolution + delta * 0.25, 0.5, 1);
        this.resize(); break;
    }
    this.audio.play('ui');
    this.saveOptions();
  };

  Game.prototype.applyScanlines = function () {
    if (!this.canvas || !this.canvas.parentElement) return;
    var overlay = root.document && root.document.getElementById('crt');
    if (overlay) overlay.style.opacity = this.options.scanlines ? '1' : '0';
  };

  /* --- main loop -------------------------------------------------------- */

  Game.prototype.frame = function (ts) {
    var now = ts || ((root.performance && root.performance.now) ? root.performance.now() : Date.now());
    var dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (!(dt > 0) || dt > 0.5) dt = STEP;
    this.lastDt = dt;

    this._fpsAccum += dt;
    this._fpsFrames++;
    if (this._fpsAccum >= 0.5) {
      this.fps = this._fpsFrames / this._fpsAccum;
      this._fpsAccum = 0;
      this._fpsFrames = 0;
    }

    /* Keep the drawing buffer honest even when the viewport changes without
     * firing a resize event. Reading the window costs nothing; the element
     * path flushes layout, so it is throttled. */
    this._sizeTimer -= dt;
    if (this._sizeTimer <= 0) {
      this._sizeTimer = 0.25;
      this.checkSize();
    }

    this.accumulator += dt;
    var steps = 0;
    while (this.accumulator >= STEP && steps < MAX_STEPS) {
      this.step(STEP);
      this.accumulator -= STEP;
      steps++;
    }
    if (steps >= MAX_STEPS) this.accumulator = 0;

    this.render();
    if (steps > 0) this.input.endFrame();
    this.frameCount++;
  };

  /* Menu navigation uses the dedicated up/down/left/right actions only: the
   * same arrows also drive the turret, and reading both would fire twice. */
  Game.prototype.handleMenuInput = function () {
    if (this.state !== 'options') return;
    var i = this.input;
    if (i.pressed('up')) this.moveMenu(-1);
    if (i.pressed('down')) this.moveMenu(1);
    if (i.pressed('left')) this.adjustMenu(-1);
    if (i.pressed('right')) this.adjustMenu(1);
  };

  BZ.Game = Game;
  BZ.Game.DEFAULT_OPTIONS = DEFAULT_OPTIONS;
  BZ.Game.STEP = STEP;
})(typeof globalThis !== 'undefined' ? globalThis : this);
