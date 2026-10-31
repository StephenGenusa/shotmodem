/**
 * Runs the Python decoder test suites against the fixture server.
 *
 * Starts test/fixtures/server.js (unless something already answers on
 * port 3777), runs each python/test_*.py, then stops the server.
 * Uses .venv/bin/python when present, otherwise $PYTHON or python3.
 *
 * Run: npm run test:python   (after npm run build)
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const venvPython = join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const python = process.env.PYTHON || (existsSync(venvPython) ? venvPython : 'python3');
const SUITES = ['test_viewport.py', 'test_decode.py', 'test_capture.py'];
const URL = 'http://localhost:3777/';

async function serverUp() {
  try { return (await fetch(URL)).ok; } catch { return false; }
}

async function main() {
  let server = null;
  if (!(await serverUp())) {
    server = spawn(process.execPath, [join(root, 'test/fixtures/server.js')], { stdio: 'ignore' });
    for (let i = 0; i < 50 && !(await serverUp()); i++) await new Promise((r) => setTimeout(r, 100));
    if (!(await serverUp())) throw new Error('fixture server did not start on port 3777');
  }

  const failed = [];
  try {
    for (const suite of SUITES) {
      console.log(`\n### python/${suite}`);
      const { status } = spawnSync(python, [join(root, 'python', suite)], { cwd: root, stdio: 'inherit' });
      if (status !== 0) failed.push(suite);
    }
  } finally {
    server?.kill();
  }

  if (failed.length) {
    console.error(`\nPython suites failed: ${failed.join(', ')}`);
    process.exit(1);
  }
  console.log(`\nAll ${SUITES.length} Python suites passed.`);
}

main().catch((err) => { console.error(err); process.exit(1); });
