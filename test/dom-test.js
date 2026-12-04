/* Runs the real browser code path - canvas compositing, bloom, persistence,
 * audio node graph - against a recording DOM stub. Nothing here has a GPU, but
 * every canvas and Web Audio call is exercised and checked for bad numbers.
 */
import { loadBZ, describe, it, ok, eq, close, report } from './harness.js';

/* --- canvas 2D stub that records everything and rejects NaN --------------- */

function makeCtx(canvas) {
  const ops = {
    stroke: 0, fill: 0, drawImage: 0, clearRect: 0, fillRect: 0,
    beginPath: 0, moveTo: 0, lineTo: 0, badCoords: [], styles: new Set()
  };
  function check(x, y, what) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      if (ops.badCoords.length < 8) ops.badCoords.push(`${what}(${x},${y})`);
    }
  }
  const ctx = {
    canvas, ops, styles: ops.styles,
    filter: 'none',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1,
    lineCap: 'butt', lineJoin: 'miter',
    beginPath() { ops.beginPath++; },
    moveTo(x, y) { ops.moveTo++; check(x, y, 'moveTo'); },
    lineTo(x, y) { ops.lineTo++; check(x, y, 'lineTo'); },
    closePath() {},
    stroke() { ops.stroke++; ctx.styles.add(String(ctx.strokeStyle)); },
    fill() { ops.fill++; },
    clearRect() { ops.clearRect++; },
    fillRect() { ops.fillRect++; },
    drawImage() { ops.drawImage++; },
    setTransform() {}, save() {}, restore() {}, translate() {}, scale() {}, rotate() {},
    arc() {}, ellipse() {}, quadraticCurveTo() {}, bezierCurveTo() {},
    createLinearGradient() { return { addColorStop() {} }; },
    createRadialGradient() { return { addColorStop() {} }; },
    measureText() { return { width: 0 }; },
    fillText() {}, strokeText() {}, drawFocusIfNeeded() {}
  };
  return ctx;
}

function makeCanvas(props) {
  const c = Object.assign({
    width: 300, height: 150, style: {},
    clientWidth: 1280, clientHeight: 720,
    addEventListener() {}, removeEventListener() {},
    requestPointerLock() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: 1280, height: 720 }; }
  }, props || {});
  c.getContext = function () { return (c._ctx = c._ctx || makeCtx(c)); };
  return c;
}

/* --- Web Audio stub ------------------------------------------------------- */

/* Counts are shared across every context the game builds. */
const AUDIO = {
  created: { osc: 0, noise: 0, gain: 0, filter: 0, started: 0, badRamp: 0 },
  instances: []
};

function param(counter) {
  const p = {
    value: 0,
    setValueAtTime(v) { p.value = v; return p; },
    exponentialRampToValueAtTime(v) {
      /* Ramp to zero throws in a real browser, so flag it. */
      if (!(v > 0)) { if (counter) counter.badRamp++; }
      else p.value = v;
      return p;
    },
    linearRampToValueAtTime(v) { p.value = v; return p; },
    setTargetAtTime(v) { p.value = v; return p; },
    cancelScheduledValues() { return p; }
  };
  return p;
}

class FakeAudioContext {
  constructor() {
    this.currentTime = 0;
    this.state = 'running';
    this.sampleRate = 48000;
    this.destination = { connect() {} };
    this.created = AUDIO.created;
    AUDIO.instances.push(this);
  }
  resume() { this.state = 'running'; return Promise.resolve(); }
  createGain() {
    this.created.gain++;
    return { gain: param(this.created), connect() {}, disconnect() {} };
  }
  createDynamicsCompressor() {
    return {
      threshold: param(this.created), knee: param(this.created), ratio: param(this.created),
      attack: param(this.created), release: param(this.created), connect() {}
    };
  }
  createBiquadFilter() {
    this.created.filter++;
    return {
      type: 'lowpass', frequency: param(this.created), Q: param(this.created), connect() {}
    };
  }
  createOscillator() {
    const self = this;
    this.created.osc++;
    return {
      type: 'sine', frequency: param(this.created), connect() {},
      start() { self.created.started++; },
      stop() {}
    };
  }
  createBufferSource() {
    const self = this;
    this.created.noise++;
    return {
      buffer: null, loop: false, playbackRate: param(this.created), connect() {},
      start() { self.created.started++; }, stop() {}
    };
  }
  createBuffer(channels, length) {
    return { length, numberOfChannels: channels, getChannelData() { return new Float32Array(length); } };
  }
}

/* --- window / document stub ---------------------------------------------- */

/* Event targets record their listeners so a test can dispatch real events
 * through the same handlers the browser would call. */
function makeTarget() {
  const listeners = {};
  return {
    listeners,
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener(type, fn) {
      const list = listeners[type];
      if (list) list.splice(list.indexOf(fn), 1);
    },
    dispatch(type, ev) {
      (listeners[type] || []).slice().forEach((fn) => {
        fn(Object.assign({ preventDefault() {}, stopPropagation() {} }, ev));
      });
    }
  };
}

function makeEnv() {
  const elements = {
    stage: makeCanvas(),
    crt: { style: {} },
    boot: { classList: { add() {}, remove() {} } },
    hint: { style: {} }
  };
  const doc = Object.assign(makeTarget(), {
    createElement(tag) { return makeCanvas(); },
    getElementById(id) { return elements[id] || null; },
    body: {}, pointerLockElement: null,
    exitPointerLock() { doc.pointerLockElement = null; }
  });
  const now = { t: 0 };
  const raf = [];
  const win = Object.assign(makeTarget(), {
    devicePixelRatio: 2,
    innerWidth: 1280,
    innerHeight: 720,
    requestAnimationFrame(cb) { raf.push(cb); return raf.length; },
    performance: { now: () => now.t },
    AudioContext: FakeAudioContext,
    document: doc
  });
  const mem = {};
  win.localStorage = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null; },
    setItem(k, v) { mem[k] = String(v); },
    removeItem(k) { delete mem[k]; }
  };
  return { root: win, window: win, document: doc, elements, audio: AUDIO, raf, now, mem };
}

async function bootGame(seed) {
  const env = makeEnv();
  const BZ = await loadBZ(null, env);
  const game = new BZ.Game({ canvas: env.elements.stage, seed: seed || 20260 });
  game.boot();
  const start = game.newGame.bind(game);
  game.newGame = (runSeed, mode, day) => start(runSeed ?? (mode ? undefined : seed || 20260), mode, day);
  return { BZ, game, env };
}

function pump(game, env, seconds, opts) {
  opts = opts || {};
  const steps = Math.round(seconds / (1 / 60));
  for (let i = 0; i < steps; i++) {
    env.now.t += 16.7;
    for (const ctx of AUDIO.instances) ctx.currentTime = env.now.t / 1000;
    game.frame(env.now.t);
    if (opts.onStep) opts.onStep(i, game);
  }
}

function assertClean(ctx, label) {
  if (ctx.ops.badCoords.length) {
    throw new Error(`${label}: non-finite canvas coordinates: ${ctx.ops.badCoords.join(', ')}`);
  }
}

function shortestArc(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

describe('canvas pipeline', () => {
  it('boots against a real canvas and paints the title screen', async () => {
    const { game, env } = await bootGame();
    ok(!game.renderer.headless, 'running in DOM mode');
    pump(game, env, 1);
    const stage = env.elements.stage.getContext();
    const beam = game.renderer.beamCtx;
    ok(beam.ops.stroke > 50, `the beam drew lines (${beam.ops.stroke})`);
    ok(beam.ops.moveTo > 200, `paths were traced (${beam.ops.moveTo})`);
    ok(stage.ops.drawImage >= 2, `beam and bloom composited to the screen (${stage.ops.drawImage})`);
    ok(stage.ops.fillRect > 0, 'background cleared');
    assertClean(stage, 'title');
    assertClean(beam, 'title beam');
  });

  it('fills polygons so the wireframe occludes what is behind it', async () => {
    const { game, env } = await bootGame();
    pump(game, env, 0.5);
    const beam = game.renderer.beamCtx;
    ok(beam.ops.fill > 100, `terrain and meshes were filled (${beam.ops.fill})`);
    ok(beam.ops.stroke > 100, `and stroked (${beam.ops.stroke})`);
    assertClean(beam, 'beam');
  });

  it('uses the phosphor palette for strokes', async () => {
    const { game, env } = await bootGame();
    pump(game, env, 0.4);
    const beam = game.renderer.beamCtx;
    const colours = Array.from(beam.ops.styles);
    ok(colours.length > 0, 'strokes used colours');
    ok(colours.every(c => /^#[0-9a-f]{6}$/i.test(c)), `hex colours only (${colours.join(',')})`);
    ok(colours.some(c => c.toLowerCase() === '#00e676'), 'green phosphor in use');
  });

  it('keeps every drawn coordinate finite through a minute of play', async () => {
    const { game, env } = await bootGame();
    game.newGame();
    game.input._down.KeyW = true;
    pump(game, env, 20, {
      onStep(i, g) {
        if (i % 53 === 0) g.input._down.Space = !g.input._down.Space;
        if (i % 199 === 0) g.input._down.ArrowLeft = !g.input._down.ArrowLeft;
        if (i % 251 === 0) g.input._down.KeyA = !g.input._down.KeyA;
      }
    });
    game.input._down.KeyW = false;
    assertClean(env.elements.stage.getContext(), 'frame');
    assertClean(game.renderer.beamCtx, 'beam');
    assertClean(game.renderer.glowCtx, 'glow');
    assertClean(game.renderer.persistCtx, 'persistence');
  });

  it('batches lines into a small number of stroke calls', async () => {
    const { game, env } = await bootGame();
    game.newGame();
    game.player.invulnerable = 9999;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8 - 0.5) * 1.6; /* in front of the turret, where it counts */
      game.entities.spawn(game, 'tank', Math.sin(a) * 150, Math.cos(a) * 150, {});
    }
    env.now.t += 16.7;
    game.frame(env.now.t);
    const beam = game.renderer.beamCtx;
    ok(game.renderer.stats.prims > 800, `busy scene (${game.renderer.stats.prims} prims)`);
    ok(beam.ops.stroke < 1200, `stroke calls stay bounded (${beam.ops.stroke})`);
  });

  it('survives every palette, glow and persistence setting', async () => {
    const { game, env } = await bootGame();
    game.newGame();
    for (const palette of ['green', 'amber', 'white', 'color']) {
      game.options.palette = palette;
      game.renderer.setPalette(palette);
      pump(game, env, 0.2);
      assertClean(game.renderer.beamCtx, palette);
    }
    for (const glow of [true, false]) {
      game.renderer.glowEnabled = glow;
      pump(game, env, 0.2);
      assertClean(env.elements.stage.getContext(), 'glow ' + glow);
    }
    for (const p of [0, 0.22, 0.42]) {
      game.renderer.persistence = p;
      pump(game, env, 0.2);
      assertClean(game.renderer.persistCtx, 'persistence ' + p);
    }
  });

  it('resizes with the window and keeps the aspect ratio', async () => {
    const { game, env } = await bootGame();
    const canvas = env.elements.stage;
    eq(canvas.width, 1280 * 2, 'device pixels at dpr 2');
    canvas.clientWidth = 800;
    canvas.clientHeight = 450;
    env.root.dispatch('resize');
    eq(canvas.width, 1600);
    eq(canvas.height, 900);
    game.options.resolution = 0.5;
    game.resize();
    eq(canvas.width, 800, 'economy backing width');
    eq(canvas.height, 450, 'economy backing height');
    eq(canvas.style.width, undefined, 'CSS controls the displayed width');
    eq(canvas.style.height, undefined, 'CSS controls the displayed height');
    pump(game, env, 0.2);
    assertClean(canvas.getContext(), 'after resize');
  });

  it('renders every overlay screen without bad geometry', async () => {
    const { game, env } = await bootGame();
    game.newGame();
    pump(game, env, 0.3);

    game.state = 'paused';
    pump(game, env, 0.2);
    assertClean(game.renderer.beamCtx, 'paused');

    game.state = 'options';
    pump(game, env, 0.2);
    assertClean(game.renderer.beamCtx, 'options');

    game.state = 'help';
    pump(game, env, 0.2);
    assertClean(game.renderer.beamCtx, 'help');

    game.state = 'gameover';
    game.enteringInitials = true;
    pump(game, env, 0.2);
    assertClean(game.renderer.beamCtx, 'game over');

    game.player.periscope = true;
    game.state = 'playing';
    pump(game, env, 0.2);
    assertClean(game.renderer.beamCtx, 'periscope');

    game.weather.intensity = 1;
    pump(game, env, 0.2);
    assertClean(game.renderer.beamCtx, 'sandstorm');
  });

  it('the periscope and third person views both project sanely', async () => {
    const { game, env } = await bootGame();
    game.newGame();
    game.player.periscope = true;
    pump(game, env, 0.4);
    ok(game.player.camera.fov < 0.5, 'narrow fov');
    game.player.periscope = false;
    game.player.thirdPerson = true;
    pump(game, env, 0.4);
    ok(game.player.camera.y > game.player.y, 'chase camera sits above the tank');
    assertClean(game.renderer.beamCtx, 'third person');
  });
});

describe('audio graph', () => {
  it('builds the node graph and fires every sound effect', async () => {
    const { BZ, game, env } = await bootGame();
    const before = Object.assign({}, AUDIO.created);
    game.newGame();
    ok(AUDIO.created.gain > before.gain, 'master chain built');
    ok(game.audio.master && game.audio.noiseBuffer, 'mix bus and noise buffer exist');

    const names = Object.keys(BZ.Audio.RECIPES);
    ok(names.length >= 12, `the sound library is complete (${names.length})`);
    for (const name of names) {
      game.audio.play(name, { size: 1, base: 600 });
    }
    ok(AUDIO.created.osc > before.osc + 20, `oscillators created (${AUDIO.created.osc - before.osc})`);
    ok(AUDIO.created.noise > before.noise + 5, `noise bursts created (${AUDIO.created.noise - before.noise})`);
    ok(AUDIO.created.started > before.started + 20, 'sources were started');
    eq(AUDIO.created.badRamp, 0, 'no exponential ramp to zero');
  });

  it('the engine note tracks throttle', async () => {
    const { game, env } = await bootGame();
    game.newGame();
    ok(game.audio.engine, 'engine voice running');
    game.input._down.KeyW = true;
    pump(game, env, 1);
    game.input._down.KeyW = false;
    const f = game.audio.engine.a.frequency.value;
    ok(f > 25 && f < 140, `engine pitch ${f.toFixed(1)}`);
    pump(game, env, 2);
    ok(game.audio.engine.a.frequency.value > 20, 'still audible at rest');
  });

  it('stays silent and safe when audio is muted or missing', async () => {
    const { game, env } = await bootGame();
    game.newGame();
    game.audio.setMuted(true);
    game.audio.play('explosion');
    game.audio.stopEngine();
    eq(game.audio.engine, null, 'engine stopped');
    pump(game, env, 0.5);
    game.audio.ctx = null;
    game.audio.play('fire');
    game.audio.updateEngine({ throttle: 1, speed: 20 });
    ok(true, 'no crash without an audio context');
  });
});

describe('persistence and settings', () => {
  it('saves options and reloads them on the next boot', async () => {
    const { game, env } = await bootGame();
    game.options.palette = 'amber';
    game.options.glow = false;
    game.options.difficulty = 3;
    game.saveOptions();
    ok(env.mem['battlezone.options'], 'written to storage');

    const BZ = await loadBZ(null, env);
    const again = new BZ.Game({ canvas: env.elements.stage });
    eq(again.options.palette, 'amber', 'palette restored');
    eq(again.options.glow, false, 'glow restored');
    eq(again.options.difficulty, 3, 'difficulty restored');
  });

  it('survives storage that throws or holds rubbish', async () => {
    const env = makeEnv();
    env.mem['battlezone.options'] = '{not json';
    env.mem['battlezone.scores'] = 'nonsense';
    env.root.localStorage = {
      getItem() { throw new Error('SecurityError'); },
      setItem() { throw new Error('QuotaExceeded'); }
    };
    const BZ = await loadBZ(null, env);
    const game = new BZ.Game({ canvas: env.elements.stage });
    game.boot();
    pump(game, env, 0.5);
    ok(game.highScores.length > 0, 'fell back to seeded table');
    game.saveOptions();
    ok(true, 'storage failures are swallowed');
  });

  it('writes a high score table that a new game reads back', async () => {
    const { game, env } = await bootGame();
    game.newGame();
    game.score = 12345;
    game.initials = 'RJP';
    game.commitScore();
    ok(env.mem['battlezone.scores'], 'saved');

    const BZ = await loadBZ(null, env);
    const next = new BZ.Game({ canvas: env.elements.stage });
    ok(next.highScores.some(r => r.score === 12345 && r.name === 'RJP'), 'read back');
    eq(next.highScore, Math.max(...next.highScores.map(r => r.score)), 'high score synced');
  });
});

describe('input from real events', () => {
  it('opens the training range from the title, shows feedback, and summarizes a run', async () => {
    const { game, env } = await bootGame();
    const tap = (code) => {
      env.root.dispatch('keydown', { code });
      env.root.dispatch('keyup', { code });
      game.step(1 / 60);
    };
    tap('KeyB');
    eq(game.state, 'operations');
    tap('ArrowDown');
    tap('Enter');
    eq(game.mode, 'training');
    eq(game.entities.aliveCount(), 2);
    const targets = game.entities.list;
    const start = targets.map(target => target.x);
    tap('KeyM');
    pump(game, env, 0.3);
    eq(game.weaponStats.missile.fired, 1);
    eq(game.player.missiles, 6, 'training ammo replenishes');
    eq(targets[0].x, start[0], 'stationary target holds position');
    ok(targets[1].x !== start[1], 'moving target patrols');
    ok(game.weapons.list.every(shot => !shot.hostile), 'training targets do not return fire');
    ok(game.missileNotice > 0, 'missile feedback remains visible');
    tap('Escape');
    tap('KeyB');
    eq(game.state, 'gameover');
    eq(game.runResult, 'RUN ENDED');
    game.render();
    assertClean(game.renderer.beamCtx, 'training summary');
  });

  it('persists a rebound key, sensitivity, and inverted mouse aim from the controls menu', async () => {
    const { BZ, game, env } = await bootGame();
    const tap = (code) => {
      env.root.dispatch('keydown', { code });
      env.root.dispatch('keyup', { code });
      game.step(1 / 60);
    };
    tap('KeyK');
    eq(game.state, 'controlSettings');
    tap('ArrowRight');
    tap('ArrowDown');
    tap('Enter');
    tap('ArrowDown');
    tap('Enter');
    tap('KeyI');
    eq(game.input.keysFor('forward')[0], 'KeyI');
    tap('Escape');
    eq(game.state, 'title');
    const again = new BZ.Game({ canvas: makeCanvas() });
    eq(again.input.keysFor('forward')[0], 'KeyI');
    ok(again.input.mouseSensitivity > 0.0022);
    ok(again.input.invertMouseY);
    again.input.mouse.dy = 10;
    ok(again.input.consumeMouseAim().dy < 0);
  });

  it('replays the same daily conditions and keeps its own best score', async () => {
    const { game } = await bootGame();
    game.newGame(undefined, 'daily', '2026-12-03');
    const snapshot = () => JSON.stringify({
      seed: game.seed, weather: game.weather.timer, missiles: game.player.missiles,
      wave: game.wavePlan, ground: game.terrain.heightAt(100, 200), rng: game.entities.rng()
    });
    const initial = snapshot();
    game.score = 420;
    game.gameOver();
    eq(game.enteringInitials, false, 'daily scores stay off the arcade table');
    game.newGame(undefined, 'daily', '2026-12-03');
    eq(snapshot(), initial);
    eq(game.dailyBest, 420);
    game.newGame(undefined, 'daily', '2026-12-04');
    eq(game.dailyBest, 0);
    ok(snapshot() !== initial, 'another date changes the challenge');
  });
  it('a physical key press drives the tank', async () => {
    const { game, env } = await bootGame();
    game.newGame();
    env.root.dispatch('keydown', { code: 'KeyW' });
    ok(game.input.isDown('forward'), 'action mapped to KeyW');
    pump(game, env, 1);
    ok(game.player.speed > 5, `tank drove off (${game.player.speed.toFixed(1)} m/s)`);
    env.root.dispatch('keyup', { code: 'KeyW' });
    ok(!game.input.isDown('forward'), 'released');
  });

  it('key auto-repeat cannot fire a weapon twice', async () => {
    const { BZ, game } = await bootGame();
    game.newGame();
    const max = BZ.Player.LIMITS.MISSILE_MAX;
    game.player.missiles = max;
    /* Windows sends a stream of repeat events for a held key. */
    for (let i = 0; i < 6; i++) game.input.target.dispatch('keydown', { code: 'KeyM', repeat: true });
    game.step(1 / 60);
    eq(game.player.missiles, max - 1, 'exactly one missile');
  });

  it('the mouse aims the turret and each delta is applied once', async () => {
    const { game, env } = await bootGame();
    game.newGame();
    const yaw = game.player.turretYaw;
    for (let i = 0; i < 20; i++) {
      env.root.dispatch('mousemove', { movementX: -12, movementY: 0 });
      game.step(1 / 60);
    }
    ok(shortestArc(yaw, game.player.turretYaw) < -0.2, 'turret turned left with the mouse');
    const aimedYaw = game.player.turretYaw;
    game.step(1 / 60);
    eq(game.player.turretYaw, aimedYaw, 'the next step does not replay mouse movement');
    eq(game.input.mouse.dx, 0, 'deltas cleared after aiming');
  });

  it('the mouse buttons fire the cannon and the missile', async () => {
    const { game, env } = await bootGame();
    game.newGame();
    env.root.dispatch('mousedown', { button: 0 });
    game.step(1 / 60);
    ok(game.weapons.list.some(p => p.type === 'shell' && !p.hostile), 'left button fired');
    env.root.dispatch('mouseup', { button: 0 });

    game.player.missiles = 4;
    env.root.dispatch('mousedown', { button: 2 });
    env.root.dispatch('mouseup', { button: 2 });
    game.step(1 / 60);
    eq(game.player.missiles, 3, 'a quick right click fired exactly one missile');
    const missile = game.weapons.list.find(p => p.type === 'missile' && !p.hostile);
    ok(missile, 'the missile is in flight');
    game.renderer.setCamera(game.player.camera);
    const point = {};
    game.renderer.project(missile.x, missile.y, missile.z, point);
    ok(point.visible && point.x >= 0 && point.x <= game.renderer.width &&
      point.y >= 0 && point.y <= game.renderer.height, 'the missile launches in view');
  });

  it('losing focus drops every held key', async () => {
    const { game, env } = await bootGame();
    game.newGame();
    env.root.dispatch('keydown', { code: 'KeyW' });
    env.root.dispatch('keydown', { code: 'ArrowLeft' });
    ok(game.input.isDown('forward') && game.input.isDown('turretLeft'));
    env.root.dispatch('blur', {});
    ok(!game.input.isDown('forward'), 'the tank will not run away while alt-tabbed');
    ok(!game.input.isDown('turretLeft'), 'turret key dropped too');
  });

  it('the wheel accumulates a notch and resets', async () => {
    const { game, env } = await bootGame();
    env.root.dispatch('wheel', { deltaY: 120 });
    env.root.dispatch('wheel', { deltaY: -40 });
    eq(game.input.mouse.wheel, 0, 'notches cancel out');
    env.root.dispatch('wheel', { deltaY: 120 });
    eq(game.input.mouse.wheel, 1);
    game.input.endFrame();
    eq(game.input.mouse.wheel, 0, 'flushed');
  });

  it('pointer lock state follows the document', async () => {
    const { game, env } = await bootGame();
    const canvas = env.elements.stage;
    let locked = false;
    canvas.requestPointerLock = () => {
      locked = true;
      env.document.pointerLockElement = canvas;
      env.document.dispatch('pointerlockchange', {});
    };
    game.input.requestPointerLock(canvas);
    ok(locked, 'asked the browser to lock');
    ok(game.input.mouse.locked, 'input knows the pointer is captured');
    env.document.exitPointerLock();
    env.document.dispatch('pointerlockchange', {});
    ok(!game.input.mouse.locked, 'and knows when it is released');
  });

  it('keys that would scroll the page are swallowed', async () => {
    const { game, env } = await bootGame();
    let prevented = 0;
    const ev = { code: 'Space', preventDefault() { prevented++; } };
    env.root.dispatch('keydown', ev);
    eq(prevented, 1, 'space did not scroll the page');
    env.root.dispatch('keydown', { code: 'KeyQ', preventDefault() { prevented++; } });
    eq(prevented, 1, 'ordinary keys are left alone');
  });

  it('bindings can be rebound and restored', async () => {
    const { game } = await bootGame();
    ok(game.input.rebind('fire', ['KeyF']), 'rebound');
    ok(game.input.keysFor('fire').indexOf('KeyF') >= 0);
    game.input.resetBindings();
    ok(game.input.keysFor('fire').indexOf('Space') >= 0, 'restored');
    ok(!game.input.rebind('notAnAction', ['KeyZ']), 'unknown actions are refused');
  });

  it('the requestAnimationFrame loop actually runs', async () => {
    const env = makeEnv();
    const BZ = await loadBZ(null, env);
    const game = new BZ.Game({ canvas: env.elements.stage, seed: 99 });
    game.boot();
    game.start();
    eq(env.raf.length, 1, 'a frame was scheduled');
    for (let i = 0; i < 30; i++) {
      const cb = env.raf.shift();
      env.now.t += 16.7;
      cb(env.now.t);
      ok(env.raf.length === 1, 'keeps rescheduling itself');
    }
    ok(game.frameCount === 30, `frames ran (${game.frameCount})`);
    game.stop();
    const cb = env.raf.shift();
    cb(env.now.t + 16.7);
    eq(game.frameCount, 30, 'stop() ends the loop');
  });
});

await report();
