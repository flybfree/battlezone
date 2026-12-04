/* Battlezone - keyboard and mouse input.
 *
 * Actions are named, never raw key codes, so the control scheme can be changed
 * in one place (and rebound from the options screen).
 */
(function (root) {
  'use strict';

  var BZ = root.BZ || (root.BZ = {});

  var DEFAULTS = {
    forward: ['KeyW'],
    back: ['KeyS'],
    turnLeft: ['KeyA'],
    turnRight: ['KeyD'],
    turretLeft: ['ArrowLeft'],
    turretRight: ['ArrowRight'],
    aimUp: ['ArrowUp'],
    aimDown: ['ArrowDown'],
    fire: ['Space'],
    missile: ['KeyM', 'Enter'],
    periscope: ['KeyP'],
    brake: ['ShiftLeft', 'ShiftRight'],
    start: ['Enter', 'NumpadEnter'],
    pause: ['Escape', 'KeyH'],
    options: ['KeyO'],
    help: ['F1'],
    mute: ['KeyN'],
    palette: ['KeyC'],
    view: ['KeyV'],
    controls: ['KeyT'],
    restart: ['KeyR'],
    up: ['KeyW', 'ArrowUp'],
    down: ['KeyS', 'ArrowDown'],
    left: ['KeyA', 'ArrowLeft'],
    right: ['KeyD', 'ArrowRight'],
    yes: ['Enter', 'Space'],
    no: ['Escape']
  };

  var BLOCK_DEFAULT = {
    Space: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1,
    Tab: 1, F1: 1, Enter: 1
  };

  function Input(opts) {
    opts = opts || {};
    /* In a browser `root` is the window itself; falling back to it keeps the
     * class usable when the engine is embedded or driven from tests. */
    this.target = opts.target ||
      (root && root.addEventListener ? root :
        (typeof window !== 'undefined' ? window : null));
    this.bindings = {};
    for (var k in DEFAULTS) this.bindings[k] = DEFAULTS[k].slice();

    this.down = {};
    this._down = {};
    this._pressed = {};
    this._released = {};
    this.anyKey = false;
    this.lastKeyTime = 0;

    this.mouse = { dx: 0, dy: 0, wheel: 0, left: false, right: false, locked: false };
    this.mouseEnabled = opts.mouseEnabled !== false;
    this.mouseSensitivity = opts.mouseSensitivity != null ? opts.mouseSensitivity : 0.0022;
    this.invertMouseY = !!opts.invertMouseY;

    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp = this._onKeyUp.bind(this);
    this._onBlur = this._onBlur.bind(this);
    this._onMouseMove = this._onMouseMove.bind(this);
    this._onMouseDown = this._onMouseDown.bind(this);
    this._onMouseUp = this._onMouseUp.bind(this);
    this._onWheel = this._onWheel.bind(this);
    this._onContext = this._onContext.bind(this);
    this._onLockChange = this._onLockChange.bind(this);
    this.attached = false;
  }

  Input.prototype.attach = function (element) {
    if (!this.target || this.attached) return;
    this.element = element || this.target.document && this.target.document.body;
    this.target.addEventListener('keydown', this._onKeyDown, false);
    this.target.addEventListener('keyup', this._onKeyUp, false);
    this.target.addEventListener('blur', this._onBlur, false);
    if (this.target.addEventListener && this.mouseEnabled) {
      this.target.addEventListener('mousemove', this._onMouseMove, false);
      this.target.addEventListener('mousedown', this._onMouseDown, false);
      this.target.addEventListener('mouseup', this._onMouseUp, false);
      this.target.addEventListener('wheel', this._onWheel, { passive: true });
      if (this.target.document) {
        this.target.document.addEventListener('contextmenu', this._onContext, false);
        this.target.document.addEventListener('pointerlockchange', this._onLockChange, false);
      }
    }
    this.attached = true;
  };

  Input.prototype.detach = function () {
    if (!this.target || !this.attached) return;
    this.target.removeEventListener('keydown', this._onKeyDown);
    this.target.removeEventListener('keyup', this._onKeyUp);
    this.target.removeEventListener('blur', this._onBlur);
    this.target.removeEventListener('mousemove', this._onMouseMove);
    this.target.removeEventListener('mousedown', this._onMouseDown);
    this.target.removeEventListener('mouseup', this._onMouseUp);
    this.target.removeEventListener('wheel', this._onWheel);
    if (this.target.document) {
      this.target.document.removeEventListener('contextmenu', this._onContext);
      this.target.document.removeEventListener('pointerlockchange', this._onLockChange);
    }
    this.attached = false;
  };

  Input.prototype._onKeyDown = function (e) {
    if (BLOCK_DEFAULT[e.code] || this.bindings.fire.indexOf(e.code) !== -1) {
      if (e.preventDefault) e.preventDefault();
    }
    if (!this._down[e.code]) {
      this._down[e.code] = true;
      this._pressed[e.code] = true;
      this.anyKey = true;
      this.lastKeyTime = Date.now();
    }
  };

  Input.prototype._onKeyUp = function (e) {
    if (this._down[e.code]) {
      this._down[e.code] = false;
      this._released[e.code] = true;
    }
  };

  Input.prototype._onBlur = function () {
    this._down = {};
    this.down = {};
    this.mouse.left = false;
    this.mouse.right = false;
    this._leftEdge = false;
    this._rightEdge = false;
  };

  Input.prototype._onMouseMove = function (e) {
    if (!this.mouseEnabled) return;
    var dx = e.movementX != null ? e.movementX : 0;
    var dy = e.movementY != null ? e.movementY : 0;
    /* Without pointer lock, movementX is unreliable, so derive it from deltas. */
    if (!this.mouse.locked && this.element && this.element.getBoundingClientRect) {
      dx = e.movementX || 0;
      dy = e.movementY || 0;
    }
    this.mouse.dx += dx;
    this.mouse.dy += dy;
  };

  Input.prototype._onMouseDown = function (e) {
    if (e.button === 0 && !this.mouse.left) {
      this.mouse.left = true;
      this._leftEdge = true;
    }
    if (e.button === 2 && !this.mouse.right) {
      this.mouse.right = true;
      this._rightEdge = true;
    }
  };

  Input.prototype._onMouseUp = function (e) {
    if (e.button === 0) this.mouse.left = false;
    if (e.button === 2) this.mouse.right = false;
  };

  Input.prototype._onWheel = function (e) {
    this.mouse.wheel += Math.sign(e.deltaY);
  };

  Input.prototype._onContext = function (e) {
    if (e.preventDefault) e.preventDefault();
  };

  Input.prototype._onLockChange = function () {
    var d = this.target.document;
    this.mouse.locked = !!(d && d.pointerLockElement);
  };

  Input.prototype.requestPointerLock = function (element) {
    var el = element || this.element;
    if (el && el.requestPointerLock && this.target.document) {
      if (this.target.document.pointerLockElement !== el) el.requestPointerLock();
    }
  };

  Input.prototype.exitPointerLock = function () {
    if (this.target.document && this.target.document.exitPointerLock) {
      this.target.document.exitPointerLock();
    }
  };

  /* Refresh the held-key state before a simulation step. */
  Input.prototype.update = function () {
    this.down = this._down;
  };

  /* Call after a simulation step so an edge is never consumed twice. */
  Input.prototype.endStep = function () {
    this._pressed = {};
    this._released = {};
    this._leftEdge = false;
    this._rightEdge = false;
    this.anyKey = false;
  };

  /* Call at the end of a frame to flush one-shot mouse deltas. */
  Input.prototype.endFrame = function () {
    this.mouse.dx = 0;
    this.mouse.dy = 0;
    this.mouse.wheel = 0;
  };

  Input.prototype.isDown = function (action) {
    /* The mouse buttons behave like held keys. */
    if (action === 'fire' && this.mouse.left) return true;
    if (action === 'missile' && this.mouse.right) return true;
    var keys = this.bindings[action];
    if (!keys) return false;
    for (var i = 0; i < keys.length; i++) if (this._down[keys[i]]) return true;
    return false;
  };

  Input.prototype.pressed = function (action) {
    var keys = this.bindings[action];
    if (!keys) return false;
    for (var i = 0; i < keys.length; i++) if (this._pressed[keys[i]]) return true;
    if (action === 'fire' && this._leftEdge) return true;
    if (action === 'missile' && this._rightEdge) return true;
    return false;
  };

  Input.prototype.released = function (action) {
    var keys = this.bindings[action];
    if (!keys) return false;
    for (var i = 0; i < keys.length; i++) if (this._released[keys[i]]) return true;
    return false;
  };

  Input.prototype.pressedCode = function (code) {
    return !!this._pressed[code];
  };

  Input.prototype.firstPressedCode = function () {
    return Object.keys(this._pressed)[0];
  };

  /* -1 when the negative action is held, +1 for the positive one. */
  Input.prototype.axis = function (neg, pos) {
    return (this.isDown(pos) ? 1 : 0) - (this.isDown(neg) ? 1 : 0);
  };

  Input.prototype.consumeMouseAim = function () {
    if (!this.mouseEnabled) return null;
    if (this.mouse.dx === 0 && this.mouse.dy === 0) return null;
    var out = {
      dx: this.mouse.dx * this.mouseSensitivity,
      dy: this.mouse.dy * this.mouseSensitivity * (this.invertMouseY ? -1 : 1)
    };
    this.mouse.dx = 0;
    this.mouse.dy = 0;
    return out;
  };

  Input.prototype.rebind = function (action, codes) {
    if (!this.bindings.hasOwnProperty(action)) return false;
    this.bindings[action] = [].concat(codes);
    return true;
  };

  Input.prototype.resetBindings = function () {
    for (var k in DEFAULTS) this.bindings[k] = DEFAULTS[k].slice();
  };

  Input.prototype.keysFor = function (action) {
    return (this.bindings[action] || []).slice();
  };

  Input.prototype.keyLabel = function (action) {
    return this.keysFor(action).join(' / ').replace(/Key|Digit|Arrow/g, '').toUpperCase();
  };

  BZ.Input = Input;
  BZ.Input.DEFAULTS = DEFAULTS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
