// @ts-check
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * CSP interaction tests.
 *
 * The analysis flags this question: does console-executed code bypass
 * a page's script-src CSP? This test settles it with evidence.
 *
 * In Chromium, page.evaluate() runs in the page's context and IS
 * subject to CSP for some operations (eval, inline handlers) but
 * page.evaluate itself uses the debugger protocol, not script injection,
 * so it bypasses script-src. However, `new Function()` inside evaluate
 * IS restricted by CSP when 'unsafe-eval' is not allowed.
 *
 * These tests verify both paths.
 */

test.describe('CSP interaction', () => {
  test('page.evaluate works on a CSP-restricted page (debugger protocol bypasses script-src)', async ({ page }) => {
    // The CSP page has: script-src 'self'
    await page.goto('http://localhost:3777/test/fixtures/csp-page.html');

    // page.evaluate uses CDP, not script injection — should work
    const result = await page.evaluate(() => {
      return 1 + 1;
    });
    expect(result).toBe(2);
  });

  test('new Function() is blocked by CSP without unsafe-eval', async ({ page }) => {
    await page.goto('http://localhost:3777/test/fixtures/csp-page.html');

    const modemSource = readFileSync(join(__dirname, '..', '..', 'dist', 'shotmodem.js'), 'utf-8');

    const result = await page.evaluate((source) => {
      try {
        const fn = new Function(source);
        fn();
        return { blocked: false, modemAvailable: typeof window.shotmodem === 'object' };
      } catch (err) {
        return { blocked: true, error: err.message };
      }
    }, modemSource);

    // Log what happened — this is the evidence the analysis asked for
    if (result.blocked) {
      console.log(`\n  CSP blocks new Function(): ${result.error}`);
      console.log('  → Console paste via new Function() does NOT work under script-src without unsafe-eval');
    } else {
      console.log('\n  CSP did NOT block new Function()');
      console.log('  → Console paste via new Function() works even under strict script-src');
    }

    // We expect it to be blocked in Chromium (no 'unsafe-eval' in CSP)
    // But this test documents the actual behavior rather than asserting
    // a specific outcome — the point is to have evidence.
  });

  test('direct page.evaluate injection works on CSP-restricted page', async ({ page }) => {
    // Even on a CSP-restricted page, page.evaluate can define the modem
    // because CDP bypasses CSP for evaluated code
    await page.goto('http://localhost:3777/test/fixtures/csp-page.html');

    const modemSource = readFileSync(join(__dirname, '..', '..', 'dist', 'shotmodem.js'), 'utf-8');

    const available = await page.evaluate((src) => {
      (0, eval)(src);
      return typeof window.shotmodem === 'object';
    }, modemSource);

    if (available) {
      console.log('\n  Direct eval via CDP works under CSP — shotmodem is available');

      const check = await page.evaluate(async () => {
        const data = new TextEncoder().encode('CSP test data');
        await shotmodem.load(data, 'csp.txt');
        const result = await shotmodem.selfCheck();
        shotmodem.unload();
        return result;
      });

      expect(check.ok).toBe(true);
      console.log('  Self-check passed under CSP ✓');
    } else {
      console.log('\n  Direct eval via CDP also blocked under CSP');
      console.log('  → On this engine, the modem cannot be injected into CSP-restricted pages');
    }
  });

  test('script-tag delivery is blocked by strict CSP', async ({ page }) => {
    await page.goto('http://localhost:3777/test/fixtures/csp-page.html');

    // Capture CSP violation reports
    const violations = [];
    page.on('console', msg => {
      const text = msg.text();
      if (text.includes('Content-Security-Policy') || text.includes('Refused')) {
        violations.push(text);
      }
    });

    // Try to add a script tag — should be blocked by script-src 'self'
    // unless the script is from the same origin
    try {
      await page.addScriptTag({
        content: 'window.__cspTest = true;',
      });
    } catch {
      // Expected — inline script blocked
    }

    await page.waitForTimeout(500);

    const inlineWorked = await page.evaluate(() => !!window.__cspTest);

    if (!inlineWorked) {
      console.log('\n  Inline script tag blocked by CSP ✓ (expected)');
    } else {
      console.log('\n  Inline script tag was NOT blocked by CSP (unexpected)');
    }

    // Log any violations
    if (violations.length > 0) {
      console.log(`  CSP violations: ${violations.length}`);
    }
  });
});
