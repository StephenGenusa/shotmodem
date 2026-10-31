// @ts-check
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

test.describe('console-paste delivery mode', () => {
  test('shotmodem.js works when injected via page.evaluate (simulating console paste)', async ({ page }) => {
    await page.goto('http://localhost:3777/test/fixtures/csp-page.html');

    const modemSource = readFileSync(join(__dirname, '..', '..', 'dist', 'shotmodem.js'), 'utf-8');

    const modemAvailable = await page.evaluate((source) => {
      const fn = new Function(source);
      fn();
      return typeof window.shotmodem === 'object';
    }, modemSource);

    expect(modemAvailable).toBe(true);

    // Verify it actually works — load data and self-check
    const result = await page.evaluate(async () => {
      const data = new TextEncoder().encode('Pasted via console!');
      await shotmodem.load(data, 'paste-test.txt');
      const check = await shotmodem.selfCheck();
      shotmodem.unload();
      return check;
    });

    expect(result.ok).toBe(true);
  });

  test('shotmodem.js works when injected via page.addScriptTag', async ({ page }) => {
    await page.goto('http://localhost:3777/test/fixtures/blank.html');

    await page.addScriptTag({ path: join(__dirname, '..', '..', 'dist', 'shotmodem.js') });

    const result = await page.evaluate(async () => {
      const data = new TextEncoder().encode('Script tag injection');
      await shotmodem.load(data, 'script-tag.txt');
      const check = await shotmodem.selfCheck();
      shotmodem.unload();
      return check;
    });

    expect(result.ok).toBe(true);
  });
});
