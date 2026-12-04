/* Minimal test harness.
 *
 * The game ships as classic scripts that hang off a single `BZ` namespace, so
 * the whole engine can be loaded into a throwaway object and exercised from
 * Deno with `deno run --allow-read test/run-tests.js`.
 */

const SRC_FILES = [
  'util.js',
  'vector-font.js',
  'renderer.js',
  'terrain.js',
  'meshes.js',
  'audio.js',
  'input.js',
  'effects.js',
  'weapons.js',
  'entities.js',
  'player.js',
  'hud.js',
  'game.js'
];

/* Browser globals the engine touches, shadowed so tests are deterministic. */
const SHADOWED = ['document', 'window', 'performance', 'requestAnimationFrame', 'localStorage'];

/* Load the engine into an isolated root object, no DOM required. */
export async function loadBZ(only, env) {
  const files = only || SRC_FILES;
  let code = '';
  for (const f of files) {
    const url = new URL('../src/' + f, import.meta.url);
    code += `\n/* ---- ${f} ---- */\n` + await Deno.readTextFile(url);
  }
  const root = (env && env.root) || {};
  const args = SHADOWED.slice();
  const values = args.map((name) => (env && env[name] !== undefined) ? env[name] : undefined);
  /* Shadowing `globalThis` keeps the IIFEs writing into `root`. */
  new Function(...args.concat(['globalThis', code])).apply(undefined,
    values.concat([root]));
  if (!root.BZ) throw new Error('engine did not define BZ');
  return root.BZ;
}

/* Only the modules needed by the low level tests. */
export const CORE = ['util.js', 'vector-font.js', 'renderer.js', 'terrain.js', 'meshes.js'];

const results = { pass: 0, fail: 0, errors: [] };
const queue = [];
let group = '';

/* Tests run when report() is called, in declaration order, so async bodies can
 * be awaited without the output interleaving. */
export function describe(name, fn) {
  const parent = group;
  queue.push(async () => {
    group = name;
    await fn();
    group = parent;
  });
}

export function it(name, fn) {
  const where = group ? group + ' > ' + name : name;
  queue.push(async () => {
    try {
      await fn();
      results.pass++;
      console.log(`  ok   ${where}`);
    } catch (err) {
      results.fail++;
      const message = err && err.message || String(err);
      results.errors.push({ where, message, stack: err && err.stack });
      console.log(`  FAIL ${where}: ${message}`);
    }
  });
}

export function close(actual, expected, tol, label) {
  if (!Number.isFinite(actual)) {
    throw new Error(`${label || 'value'} is not finite (${actual})`);
  }
  if (Math.abs(actual - expected) > (tol == null ? 1e-6 : tol)) {
    throw new Error(`${label || 'value'}: expected ${expected} +/- ${tol}, got ${actual}`);
  }
}

export function ok(cond, label) {
  if (!cond) throw new Error(label || 'expected truthy value');
}

export function eq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`${label || 'value'}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

export async function report() {
  for (const run of queue) await run();
  console.log(`\n${results.pass} passed, ${results.fail} failed`);
  if (results.fail) {
    console.log('\nfailures:');
    for (const e of results.errors) {
      console.log(`\n  ${e.where}\n    ${e.message}`);
      if (e.stack) console.log('    ' + e.stack.split('\n').slice(1, 4).join('\n    '));
    }
    Deno.exit(1);
  }
}
