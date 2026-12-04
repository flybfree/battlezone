# BATTLEZONE

A wireframe remake of Atari's 1980 vector arcade classic, written from scratch
in plain HTML and JavaScript. No build step, no dependencies, no assets: open
`index.html` and it runs.

Everything on screen is a line. There are no sprites, no textures and no fills
you can see — the terrain is a grid of edges, tanks are wireframe meshes, and
even the text is stroked from a hand-drawn vector font. The glow, phosphor
persistence and scanlines are all faked on top of a single 2D canvas.

```
                    B A T T L E Z O N E
        ___________  /  __  __  __  __  \  ___________
       /   / / / / /  /  /  /  /  /  /  \  \ \ \ \   \
      /___/_/_/_/_/__\__/__/_/_/_/_/____/___\_\_\_\____\
```

## Play it

```
open index.html            # works straight off the filesystem
python3 tools/serve.py     # or serve it: http://localhost:8000
```

Serving is recommended: pointer lock, saved high scores and the Web Audio
autoplay policy all behave better on a real origin than on `file://`. Click the
screen once to capture the mouse and unlock sound.

## Controls

| Key | Action |
| --- | --- |
| `W` `S` | Drive forward / reverse |
| `A` `D` | Turn the hull |
| `↑` `↓` | Elevate the gun |
| `←` `→` | Traverse the turret |
| Mouse | Aim the turret (click to capture) |
| `Space` / left click | Fire the cannon |
| `M` / right click | Fire a guided missile |
| `Shift` | Brake |
| `P` | Periscope view — zoomed, with an elevation ladder |
| `V` | First person / third person chase view |
| `T` | Tank levers: `W`/`S` drive the right track, `A`/`D` the left |
| `C` | Phosphor colour: green, amber, white, colour |
| `N` | Mute |
| `O` | Options |
| `B` | Operations from the title screen, or end the run from Pause |
| `K` | Control settings from the title screen or Options |
| `F1` | Controls |
| `Esc` | Pause |

The turret is independent of the hull and the camera is welded to the turret,
exactly like the cabinet: you drive with the left hand and aim with the right.
`T` switches to the original's dual-throttle feel, where each lever drives one
track and opposing them pivots the tank on the spot.

## Operations

Use the arrow keys and **Enter** to choose a mode directly on the title screen.

- **Arcade** plays the original endless wave sequence.
- **Training** gives you unlimited ammunition, a stationary target, and a moving target. Clear both to reset the range.
- **Daily** uses the UTC date to set the terrain and random sequence. It starts with the standard arcade loadout and missile assist enabled. Your best score for each date is saved in this browser.
- **Defend** asks you to keep the relay alive for 40 seconds or eliminate the attackers.
- **Crossing** sends you through a minefield to a marked beacon, with distance and direction shown on the HUD.
- **Intercept** gives you one pass to shoot down a bomber before it reaches the drop zone.

The crosshair shows missile lock, cooldown, and empty-rack feedback and flashes when a shot lands. The results screen reports progress, what ended the run, and hits versus shots fired for each weapon. Press **Esc**, then **B**, to end a run and see the results.

Press **K** at the title screen or in Options to change mouse sensitivity, invert vertical mouse aim, or rebind gameplay keys. Use the arrows to select or adjust settings and **Enter** to bind a key. Settings save locally when browser storage is available.

## What is in it

**Enemies.** Tanks that drive at you and shoot, smart tanks that lead their
shots and dodge yours, saucers that hover and weave and are worth a fortune,
mines that wait for you to drive over them, and jets that cross the map
dropping bombs. Waves are built from a plan that grows with the wave number and
caps out so late waves stay playable; difficulty also scales accuracy, fire
rate, speed and how many can be alive at once.

**Weapons.** The cannon fires a ballistic shell with a real arc — lead your
shots and arc them over hills. Guided missiles lock onto whatever the
crosshair is on, accelerate off the rail and can be steered; enemy homing
missiles chase you and raise a flashing warning with a bearing indicator.
Blasts do area damage, crater the terrain, and can pop an incoming missile out
of the sky.

**World.** A seeded heightmap with rolling hills, a flattened centre and a
rimmed edge, rendered as LOD rings that thin out with distance. Bunkers,
barriers, and blocks give tanks solid cover from direct fire and nearby blasts.
Terrain deforms under explosions and stays deformed. Random sandstorms cut visibility.
Every fourth wave is a night operation.

**Feel.** Logarithmic depth bands batch thousands of lines into a few hundred
stroke calls. A blurred copy of the beam provides bloom, a fading canvas
provides phosphor persistence, and CSS adds scanlines, vignette and flicker.
All sound is synthesised with Web Audio — eighteen recipes including the engine
drone, which tracks your throttle.

**Game.** Four lives, an extra tank every 10,000 points, limited shells that
reload and a rack of six missiles, wave bonuses scaled by your accuracy, a
persisted high-score table with three-letter initials, and an options menu for
difficulty, phosphor, glow, scanlines, persistence, sound, missile assist, view
distance and resolution.

## How it works

| File | Role |
| --- | --- |
| `src/util.js` | Math, seeded RNG, value noise, easing |
| `src/vector-font.js` | Stroke font: letters as polylines |
| `src/renderer.js` | Wireframe pipeline, hidden lines, bloom, persistence |
| `src/terrain.js` | Heightmap, LOD rings, craters, battlefield structures |
| `src/meshes.js` | Vertex/edge/face definitions for every object |
| `src/audio.js` | Synthesised sound effects and the engine voice |
| `src/input.js` | Keyboard, mouse, pointer lock, rebinding |
| `src/effects.js` | Explosions, debris, smoke, spawn pulses |
| `src/weapons.js` | Shells, missiles, bombs, mines, area damage |
| `src/entities.js` | Enemy AI, wave plans, spawning |
| `src/player.js` | Tank physics, turret, camera, ammo |
| `src/hud.js` | Radar, readouts, crosshair, menus |
| `src/game.js` | World, fixed-step loop, state machine, scores |

Every module is an IIFE handed a `root` object that it writes into as `BZ`, so
the scripts load in plain `<script>` tags in dependency order and work from
`file://`. There is no `import`, no bundler and no network access.

The renderer does hidden-line removal the way a vector monitor effectively
did: polygons are filled black back to front, then every edge is stroked on
top. Geometry is bucketed into 64 logarithmic depth bands, and each band is
flushed as one path per colour-and-brightness pair, which is what keeps a busy
frame down to a few hundred canvas calls. Polygons that fall outside the view
pyramid are dropped before they ever reach the canvas — without that, a terrain
cell off to the side gets clipped to the near plane and submitted as a path a
million pixels wide.

Sizing has one rule worth knowing if you move the canvas yourself: the window
is the authority, and nothing reads the element's size back. A `<canvas>` is a
replaced element, so `position: fixed; inset: 0` does not stretch it the way it
stretches a div — left unstated it keeps the intrinsic 300x150 of its
`width`/`height` attributes, and the browser squashes whatever buffer you put in
it into that stamp in the top-left corner. So `#stage` states `width: 100%;
height: 100%`, `Game.resize()` measures `innerWidth`/`innerHeight`, and from
that fits both the element's CSS box and the drawing buffer. The original bug
was reading `canvas.clientWidth` and writing the answer back into
`canvas.style.width`: the element pinned itself to its first measurement and
never grew again. A `ResizeObserver` plus a quarterly poll from the frame loop
catch the viewport changes that fire no `resize` event — browser zoom, a
docked devtools pane, a fullscreen toggle. `new Game({ fit: 'element' })`
opts into measuring the element instead, for embedding the canvas in a page.

## Looking under the hood

There is no display in the box this was built on, so `tools/preview.js` renders
a frame headlessly and prints it as ASCII art. It is a crude but effective way
to eyeball the projection, the terrain grid and the HUD layout:

```
.tools/deno run --allow-read tools/preview.js --seed 7 --wave 3
```

From the browser console, `window.game` is the live `Game` instance:
`game.wave`, `game.score`, `game.player`, `game.entities.list`, and
`game.renderer.stats` are all worth poking at. If the picture is ever the
wrong shape, `game.debugSize()` prints every size in the chain — window,
element box, drawing buffer, renderer — and `game.resize()` forces a re-fit.
The same line is logged to the console once at startup.

## Tests

144 tests, no framework, run with the Deno binary in `.tools/`:

```
.tools/deno run --allow-read --allow-run test/run-all.js
```

- `test/core-test.js` — projection and the camera basis, near-plane clipping,
  frustum culling, fog and depth bands, palettes, terrain determinism and
  relief, mesh index validity, font metrics.
- `test/game-test.js` — tank physics and ammo economy, weapon ballistics and
  swept collision, enemy AI and wave plans, scoring and game over, menus,
  screen-space layout of the world and the HUD, plus a two minute soak that
  asserts nothing ever becomes NaN and no pool runs away.
- `test/dom-test.js` — the real browser path against a recording canvas and
  Web Audio stub: every drawn coordinate is checked for finiteness, stroke
  calls are counted, and keyboard and mouse events are dispatched through the
  actual handlers. The canvas double models layout honestly — writing
  `canvas.style.width` moves the box, as in a browser — so the display sizing
  is covered too: filling the window, following it in both directions,
  surviving a stylesheet that never sized the element, and the buffer cap.

## Tuning

The knobs worth turning are at the top of each module: `MAX_FORWARD`,
`SHELL_MAX` and `FOV` in `player.js`; `SPECS` in `weapons.js`; `wavePlan()` and
`difficulty()` in `entities.js`; `DRAW_DISTANCES` and `EXTRA_LIFE_EVERY` in
`game.js`; `glowRadius`, `INTENSITY_STEPS` and `MAX_PIXELS` in `renderer.js`.

If the frame rate is short, drop view distance to `NEAR` and resolution to
`ECONOMY` in the options menu, or turn persistence off — it costs a full-screen
composite every frame. `MAX_PIXELS` is the ceiling on the drawing buffer: past
about four megapixels the buffer is scaled back to keep the bloom and
persistence layers affordable, so a 4K window renders at a reduced internal
resolution rather than at a crawl.
