/* Runs every suite in its own Deno process and reports the combined result.
 *
 *   deno run --allow-read --allow-run test/run-all.js
 */
const SUITES = ['core-test.js', 'game-test.js', 'dom-test.js'];

let failed = 0;
for (const suite of SUITES) {
  console.log(`\n=== ${suite} ===`);
  const command = new Deno.Command(Deno.execPath(), {
    args: ['run', '--allow-read', 'test/' + suite],
    stdout: 'inherit',
    stderr: 'inherit'
  });
  const status = await command.output();
  if (!status.success) failed++;
}

console.log(`\n${SUITES.length - failed}/${SUITES.length} suites passed`);
if (failed) Deno.exit(1);
