// @ts-check
import { test, expect } from '@playwright/test';

test.use({
  launchOptions: { slowMo: 500 },
});

const PAYLOADS = {
  'pseudo-random (incompressible)': (size) => {
    let seed = 0xDEADBEEF;
    const data = new Uint8Array(size);
    for (let i = 0; i < data.length; i++) {
      seed ^= seed << 13;
      seed ^= seed >> 17;
      seed ^= seed << 5;
      data[i] = (seed >>> 0) & 0xFF;
    }
    return data;
  },
  'repeating pattern (compressible)': (size) => {
    const data = new Uint8Array(size);
    for (let i = 0; i < data.length; i++) data[i] = i & 0xFF;
    return data;
  },
  'JSON-like text (moderate)': (size) => {
    const row = '{"id":12345,"name":"Jane Doe","email":"jane@example.com","active":true,"score":98.7},\n';
    let text = '';
    while (text.length < size) text += row;
    return new TextEncoder().encode(text.slice(0, size));
  },
  'zeros (maximum compression)': (size) => {
    return new Uint8Array(size);
  },
};

test.describe('compression experiment (200 KB payloads, 500ms slowMo)', () => {
  test('compare compression across data types and level modes', async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto('http://localhost:3777/');

    const SIZES = [200 * 1024, 1024 * 1024, 5 * 1024 * 1024];

    console.log(`\n  ┌──────────────────────────────────────┬──────────┬────────┬────────────┬────────┬────────────┐`);
    console.log(`  │ Data type                            │ Raw      │ Levels │ Compressed │ Chunks │ Ratio      │`);
    console.log(`  ├──────────────────────────────────────┼──────────┼────────┼────────────┼────────┼────────────┤`);

    for (const SIZE of SIZES) {
     for (const [label, generator] of Object.entries(PAYLOADS)) {
      for (const levels of [16, 256]) {
        const result = await page.evaluate(async ({ lvl, size, label }) => {
          shotmodem.configure({ levels: lvl });

          let data;
          if (label === 'pseudo-random (incompressible)') {
            let seed = 0xDEADBEEF;
            data = new Uint8Array(size);
            for (let i = 0; i < data.length; i++) {
              seed ^= seed << 13;
              seed ^= seed >> 17;
              seed ^= seed << 5;
              data[i] = (seed >>> 0) & 0xFF;
            }
          } else if (label === 'repeating pattern (compressible)') {
            data = new Uint8Array(size);
            for (let i = 0; i < data.length; i++) data[i] = i & 0xFF;
          } else if (label === 'JSON-like text (moderate)') {
            const row = '{"id":12345,"name":"Jane Doe","email":"jane@example.com","active":true,"score":98.7},\n';
            let text = '';
            while (text.length < size) text += row;
            data = new TextEncoder().encode(text.slice(0, size));
          } else {
            data = new Uint8Array(size);
          }

          const plan = await shotmodem.load(data, `experiment-${lvl}.bin`);

          // Walk through every chunk so the user can see the frames
          for (let i = 1; i < plan.chunks; i++) {
            shotmodem.go(i);
            await new Promise(r => setTimeout(r, 400));
          }

          shotmodem.unload();
          shotmodem.configure({ levels: 16 });

          return {
            compressed: plan.compressedBytes,
            chunks: plan.chunks,
            ratio: (size / plan.compressedBytes).toFixed(2),
          };
        }, { lvl: levels, size: SIZE, label });

        const padLabel = label.padEnd(36);
        const padRaw = `${(SIZE / 1024).toFixed(0)} KB`.padStart(8);
        const padLvl = String(levels).padStart(4);
        const padComp = `${(result.compressed / 1024).toFixed(1)} KB`.padStart(10);
        const padChunks = String(result.chunks).padStart(6);
        const padRatio = `${result.ratio}x`.padStart(10);
        console.log(`  │ ${padLabel} │ ${padRaw} │ ${padLvl}   │ ${padComp} │ ${padChunks} │ ${padRatio} │`);
      }
     }
    }

    console.log(`  └──────────────────────────────────────┴──────────┴────────┴────────────┴────────┴────────────┘`);
  });
});
