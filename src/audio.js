/* Battlezone - synthesized arcade audio.
 *
 * Everything is generated with Web Audio: the original cabinet had a handful of
 * analogue sound effects and nothing else, so there are no sample files here.
 * The engine note is continuous and tracks throttle; every other sound is a
 * one-shot built from noise bursts and swept oscillators.
 */
(function (root) {
  'use strict';

  var BZ = root.BZ || (root.BZ = {});
  var util = BZ.util;

  function Audio() {
    this.ctx = null;
    this.ready = false;
    this.muted = false;
    this.volume = 0.7;
    this.master = null;
    this.noiseBuffer = null;
    this.engine = null;
    this.lastWarn = 0;
    this.lastSaucer = 0;
    this._failed = false;
  }

  /* Called from the first user gesture; browsers refuse to start before that. */
  Audio.prototype.init = function () {
    if (this.ready || this._failed) return this.ready;
    var Ctor = root.AudioContext || root.webkitAudioContext;
    if (!Ctor) { this._failed = true; return false; }
    try {
      this.ctx = new Ctor();
    } catch (err) {
      this._failed = true;
      return false;
    }

    var ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;

    /* Keep the mix from clipping when several explosions overlap. */
    var comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 20;
    comp.ratio.value = 8;
    comp.attack.value = 0.003;
    comp.release.value = 0.25;

    this.master.connect(comp);
    comp.connect(ctx.destination);

    var len = Math.floor(ctx.sampleRate * 1.2);
    this.noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = this.noiseBuffer.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    this.ready = true;
    return true;
  };

  Audio.prototype.resume = function () {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  };

  Audio.prototype.setMuted = function (muted) {
    this.muted = !!muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
  };

  Audio.prototype.setVolume = function (v) {
    this.volume = util.clamp(v, 0, 1);
    if (this.master && !this.muted) this.master.gain.value = this.volume;
  };

  Audio.prototype._now = function () {
    return this.ctx.currentTime;
  };

  /* A swept oscillator with an exponential amplitude envelope. */
  Audio.prototype._tone = function (o) {
    var ctx = this.ctx, t0 = this._now() + (o.delay || 0);
    var osc = ctx.createOscillator();
    osc.type = o.type || 'square';
    osc.frequency.setValueAtTime(Math.max(20, o.freq), t0);
    if (o.freqEnd) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.freqEnd), t0 + o.dur);
    }
    var g = ctx.createGain();
    var peak = o.gain != null ? o.gain : 0.2;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + (o.attack || 0.005));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);

    var node = osc;
    if (o.filter) {
      var bq = ctx.createBiquadFilter();
      bq.type = o.filter;
      bq.frequency.setValueAtTime(o.cutoff || 1000, t0);
      if (o.cutoffEnd) bq.frequency.exponentialRampToValueAtTime(o.cutoffEnd, t0 + o.dur);
      bq.Q.value = o.q || 1;
      node.connect(bq);
      node = bq;
    }
    node.connect(g);
    g.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + o.dur + 0.02);
  };

  /* A burst of filtered noise. */
  Audio.prototype._noise = function (o) {
    var ctx = this.ctx, t0 = this._now() + (o.delay || 0);
    var src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    var bq = ctx.createBiquadFilter();
    bq.type = o.filter || 'lowpass';
    bq.frequency.setValueAtTime(o.cutoff || 1200, t0);
    if (o.cutoffEnd) {
      bq.frequency.exponentialRampToValueAtTime(Math.max(40, o.cutoffEnd), t0 + o.dur);
    }
    bq.Q.value = o.q || 1;
    var g = ctx.createGain();
    var peak = o.gain != null ? o.gain : 0.3;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + (o.attack || 0.008));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    src.connect(bq);
    bq.connect(g);
    g.connect(this.master);
    src.start(t0);
    src.stop(t0 + o.dur + 0.02);
  };

  var RECIPES = {
    fire: function (a, p) {
      a._noise({ dur: 0.28, gain: 0.5, cutoff: 2600, cutoffEnd: 180, filter: 'lowpass', q: 1.2 });
      a._tone({ type: 'square', freq: 180, freqEnd: 40, dur: 0.22, gain: 0.28 });
    },
    explosion: function (a, p) {
      var size = p && p.size || 1;
      a._noise({ dur: 0.55 * size, gain: 0.55, cutoff: 1400, cutoffEnd: 70, filter: 'lowpass', q: 0.8 });
      a._tone({ type: 'triangle', freq: 110 / size, freqEnd: 28, dur: 0.5 * size, gain: 0.4 });
    },
    bigExplosion: function (a) {
      a._noise({ dur: 1.1, gain: 0.7, cutoff: 1800, cutoffEnd: 45, filter: 'lowpass', q: 0.7 });
      a._tone({ type: 'triangle', freq: 90, freqEnd: 22, dur: 0.95, gain: 0.5 });
      a._noise({ dur: 0.4, gain: 0.3, cutoff: 3000, cutoffEnd: 600, delay: 0.12 });
    },
    missile: function (a) {
      a._noise({ dur: 0.7, gain: 0.28, cutoff: 300, cutoffEnd: 2400, filter: 'bandpass', q: 3 });
      a._tone({ type: 'sawtooth', freq: 90, freqEnd: 420, dur: 0.6, gain: 0.12, filter: 'lowpass', cutoff: 900 });
    },
    lock: function (a) {
      a._tone({ type: 'square', freq: 1200, dur: 0.07, gain: 0.16 });
      a._tone({ type: 'square', freq: 1600, dur: 0.07, gain: 0.16, delay: 0.1 });
    },
    warn: function (a) {
      a._tone({ type: 'square', freq: 880, dur: 0.09, gain: 0.2 });
    },
    blip: function (a) {
      a._tone({ type: 'square', freq: 1500, dur: 0.05, gain: 0.12 });
    },
    spawn: function (a) {
      a._tone({ type: 'sawtooth', freq: 200, freqEnd: 900, dur: 0.35, gain: 0.14, filter: 'lowpass', cutoff: 2000 });
    },
    score: function (a, p) {
      var base = (p && p.base) || 700;
      a._tone({ type: 'square', freq: base, dur: 0.06, gain: 0.16 });
      a._tone({ type: 'square', freq: base * 1.5, dur: 0.08, gain: 0.16, delay: 0.06 });
    },
    extra: function (a) {
      var notes = [523, 659, 784, 1046];
      for (var i = 0; i < notes.length; i++) {
        a._tone({ type: 'square', freq: notes[i], dur: 0.12, gain: 0.18, delay: i * 0.09 });
      }
    },
    death: function (a) {
      a._noise({ dur: 1.3, gain: 0.6, cutoff: 2200, cutoffEnd: 60 });
      a._tone({ type: 'sawtooth', freq: 400, freqEnd: 40, dur: 1.2, gain: 0.3 });
    },
    gameover: function (a) {
      var notes = [392, 330, 262, 196];
      for (var i = 0; i < notes.length; i++) {
        a._tone({ type: 'square', freq: notes[i], dur: 0.3, gain: 0.2, delay: i * 0.22 });
      }
    },
    start: function (a) {
      var notes = [262, 330, 392, 523, 659];
      for (var i = 0; i < notes.length; i++) {
        a._tone({ type: 'square', freq: notes[i], dur: 0.14, gain: 0.2, delay: i * 0.07 });
      }
    },
    ui: function (a) {
      a._tone({ type: 'square', freq: 900, dur: 0.035, gain: 0.1 });
    },
    saucer: function (a) {
      /* Warble: a handful of detuned partials wobbling over a fifth. */
      for (var i = 0; i < 3; i++) {
        a._tone({
          type: 'sine',
          freq: 620 + i * 210,
          freqEnd: 470 + i * 160,
          dur: 0.85,
          gain: 0.055,
          attack: 0.12
        });
      }
    },
    boundary: function (a) {
      a._tone({ type: 'sawtooth', freq: 120, freqEnd: 70, dur: 0.18, gain: 0.16, filter: 'lowpass', cutoff: 500 });
    },
    bomb: function (a) {
      a._tone({ type: 'sine', freq: 700, freqEnd: 120, dur: 0.5, gain: 0.14 });
    }
  };

  Audio.prototype.play = function (name, params) {
    if (!this.ready || this.muted) return;
    var recipe = RECIPES[name];
    if (!recipe) return;
    if (this.ctx.state === 'suspended') return; /* never queue up a burst on resume */
    try {
      recipe(this, params);
    } catch (err) {
      /* Audio hiccups must never take the game down. */
    }
  };

  /* Rate limited helpers for sounds the sim would otherwise spam. */
  Audio.prototype.warnAt = function (time, minGap) {
    if (time - this.lastWarn < (minGap || 0.5)) return;
    this.lastWarn = time;
    this.play('warn');
  };

  Audio.prototype.saucerAt = function (time, minGap) {
    if (time - this.lastSaucer < (minGap || 1.6)) return;
    this.lastSaucer = time;
    this.play('saucer');
  };

  /* Continuous engine note: two detuned saws plus a track rumble. */
  Audio.prototype.startEngine = function () {
    if (!this.ready || this.engine) return;
    var ctx = this.ctx;
    var g = ctx.createGain();
    g.gain.value = 0;
    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 260;
    lp.Q.value = 2;

    var a = ctx.createOscillator(); a.type = 'sawtooth'; a.frequency.value = 34;
    var b = ctx.createOscillator(); b.type = 'sawtooth'; b.frequency.value = 34 * 1.01;
    var sub = ctx.createOscillator(); sub.type = 'triangle'; sub.frequency.value = 17;

    var subG = ctx.createGain(); subG.gain.value = 0.5;
    a.connect(lp); b.connect(lp);
    sub.connect(subG); subG.connect(lp);
    lp.connect(g);
    g.connect(this.master);
    a.start(); b.start(); sub.start();

    this.engine = { a: a, b: b, sub: sub, gain: g, filter: lp };
  };

  Audio.prototype.stopEngine = function () {
    if (!this.engine) return;
    try {
      this.engine.a.stop();
      this.engine.b.stop();
      this.engine.sub.stop();
    } catch (err) { /* already stopped */ }
    this.engine = null;
  };

  /**
   * @param {Object} state {throttle: -1..1, speed: m/s, load: 0..1}
   */
  Audio.prototype.updateEngine = function (state) {
    if (!this.engine || !this.ready) return;
    var t = this._now();
    var load = util.clamp(Math.abs(state.throttle || 0), 0, 1);
    var speed = util.clamp(Math.abs(state.speed || 0) / 26, 0, 1);
    var freq = 30 + load * 46 + speed * 22;
    this.engine.a.frequency.setTargetAtTime(freq, t, 0.08);
    this.engine.b.frequency.setTargetAtTime(freq * 1.012, t, 0.08);
    this.engine.sub.frequency.setTargetAtTime(freq * 0.5, t, 0.1);
    this.engine.filter.frequency.setTargetAtTime(200 + load * 500 + speed * 400, t, 0.1);
    this.engine.gain.gain.setTargetAtTime(0.05 + load * 0.09 + speed * 0.04, t, 0.12);
  };

  Audio.prototype.silence = function () {
    this.stopEngine();
  };

  BZ.Audio = Audio;
  BZ.Audio.RECIPES = RECIPES;
})(typeof globalThis !== 'undefined' ? globalThis : this);
