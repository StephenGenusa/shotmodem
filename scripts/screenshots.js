/**
 * Regenerates the README images in docs/images/ from the real library.
 *
 * Every image is a genuine Playwright capture of dist/shotmodem.js running
 * in headless Chromium at 1x DPR, so the frames shown in the README are
 * decodable. Pass --raw <dir> to also save the full-resolution frame PNGs
 * so they can be fed to python/shotmodem_decode.py as a check.
 *
 * Run: npm run build && npm run docs:screenshots
 */

import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const outDir = join(root, 'docs', 'images');
const distPath = join(root, 'dist', 'shotmodem.js');

const rawIdx = process.argv.indexOf('--raw');
const rawDir = rawIdx > -1 ? process.argv[rawIdx + 1] : null;

const VIEWPORT = { width: 1280, height: 720 };
const HOST_URL = 'http://localhost/orders';

// A plausible "host application" that the agent is extracting data from.
const HOST_PAGE = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Orders</title>
<style>
  body { margin: 0; font: 14px/1.4 system-ui, sans-serif; background: #f5f6f8; color: #1f2328; }
  header { background: #24292f; color: #fff; padding: 14px 24px; font-weight: 600; }
  header span { font-weight: 400; opacity: .7; margin-left: 12px; }
  main { padding: 20px 24px; }
  .meta { margin-bottom: 12px; color: #57606a; }
  table { border-collapse: collapse; width: 100%; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.08); }
  th, td { text-align: left; padding: 7px 12px; border-bottom: 1px solid #eaeef2; }
  th { background: #f6f8fa; font-weight: 600; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
</style></head>
<body>
  <header>Acme Back Office <span>Orders</span></header>
  <main>
    <div class="meta" id="meta"></div>
    <table><thead><tr><th>Order</th><th>Customer</th><th>Region</th><th>Status</th><th class="num">Total</th></tr></thead>
    <tbody id="rows"></tbody></table>
  </main>
</body></html>`;

/** Deterministic synthetic records so the images are reproducible. */
function makeRecords(n) {
  let seed = 42;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const names = ['Avery', 'Blake', 'Casey', 'Devon', 'Emery', 'Finley', 'Harper', 'Jordan', 'Kendall', 'Morgan'];
  const surnames = ['Nguyen', 'Garcia', 'Okafor', 'Schmidt', 'Rossi', 'Tanaka', 'Silva', 'Kowalski'];
  const regions = ['NA-East', 'NA-West', 'EMEA', 'APAC', 'LATAM'];
  const statuses = ['shipped', 'pending', 'delivered', 'returned'];
  const rows = [];
  for (let i = 0; i < n; i++) {
    rows.push({
      order: `SO-${(100000 + i).toString()}`,
      customer: `${names[Math.floor(rand() * names.length)]} ${surnames[Math.floor(rand() * surnames.length)]}`,
      region: regions[Math.floor(rand() * regions.length)],
      status: statuses[Math.floor(rand() * statuses.length)],
      total: Math.round(rand() * 500000) / 100,
      sku: Math.floor(rand() * 2 ** 31).toString(36),
    });
  }
  return rows;
}

const RECORDS = makeRecords(250000);

async function newPage(browser) {
  const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  // http://localhost is a secure context (needed for crypto.subtle); about:blank
  // from setContent() is not. The route serves the page without a real server.
  await page.route(HOST_URL, (route) => route.fulfill({ contentType: 'text/html', body: HOST_PAGE }));
  await page.goto(HOST_URL);
  await page.evaluate((rows) => {
    window.__records = rows;
    document.getElementById('meta').textContent =
      `${rows.length.toLocaleString()} orders · showing 1–18`;
    document.getElementById('rows').innerHTML = rows.slice(0, 18).map((r) =>
      `<tr><td>${r.order}</td><td>${r.customer}</td><td>${r.region}</td><td>${r.status}</td>` +
      `<td class="num">$${r.total.toFixed(2)}</td></tr>`).join('');
  }, RECORDS);
  return page;
}

/** Injects the library and loads the records; returns the load plan. */
async function encode(page, preset) {
  await page.addScriptTag({ path: distPath });
  return page.evaluate(async (p) => {
    shotmodem.configure(p);
    return shotmodem.loadRecords(window.__records, 'orders.csv');
  }, preset);
}

/** Renders a pixelated zoom of a clip from each frame, side by side, with labels. */
async function zoomComparison(browser, panels) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 520 }, deviceScaleFactor: 1 });
  const cells = panels.map((p) => `
    <figure>
      <img src="data:image/png;base64,${p.png.toString('base64')}">
      <figcaption><b>${p.title}</b><br>${p.caption}</figcaption>
    </figure>`).join('');
  await page.setContent(`<!DOCTYPE html><html><head><style>
    body { margin: 0; padding: 24px; background: #0d1117; color: #c9d1d9;
           font: 15px/1.45 system-ui, sans-serif; display: flex; gap: 24px; }
    figure { margin: 0; flex: 1; }
    img { width: 100%; image-rendering: pixelated; display: block; border: 1px solid #30363d; }
    figcaption { margin-top: 10px; color: #8b949e; }
    b { color: #e6edf3; }
  </style></head><body>${cells}</body></html>`);
  const buf = await page.screenshot({ fullPage: true });
  await page.close();
  return buf;
}

/**
 * Renders the "How it works" pipeline diagram as a static PNG. (A Mermaid
 * block in the README would get GitHub's pan/zoom controls drawn over it.)
 */
async function pipelineDiagram(browser) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 600 }, deviceScaleFactor: 2 });
  const steps = (items) => items.map(([title, sub], i) =>
    `${i ? '<div class="arrow">→</div>' : ''}<div class="step"><b>${title}</b><span>${sub}</span></div>`).join('');
  await page.setContent(`<!DOCTYPE html><html><head><style>
    body { margin: 0; padding: 28px; background: #0d1117; color: #c9d1d9;
           font: 15px/1.35 system-ui, sans-serif; display: inline-flex; flex-direction: column;
           align-items: stretch; gap: 6px; }
    .lane { border: 1px solid #30363d; border-radius: 12px; padding: 14px 16px 18px; background: #161b22; }
    .lane h3 { margin: 0 0 12px; font-size: 13px; font-weight: 600; letter-spacing: .06em;
               text-transform: uppercase; color: #8b949e; }
    .row { display: flex; align-items: stretch; gap: 8px; }
    .row .arrow { align-self: center; }
    .step { width: 128px; min-height: 70px; padding: 10px; box-sizing: border-box; border-radius: 8px;
            background: #21262d; border: 1px solid #3d444d; display: flex; flex-direction: column;
            justify-content: center; text-align: center; }
    .step b { color: #e6edf3; font-weight: 600; }
    .step span { color: #8b949e; font-size: 12.5px; margin-top: 3px; }
    .arrow { color: #6e7681; font-size: 18px; }
    .wire { display: flex; align-items: center; justify-content: center; gap: 10px; color: #3fb950;
            font-size: 13px; font-weight: 600; padding: 2px 0; }
    .wire .big { font-size: 24px; line-height: 1; }
    .nb { white-space: nowrap; }
  </style></head><body>
    <div class="lane"><h3>Browser · remote app</h3><div class="row">${steps([
      ['Data', 'bytes, JSON, records'], ['gzip', 'compress'], ['Chunk', 'frame-sized slices'],
      ['Paint', 'pixel blocks on canvas']])}</div></div>
    <div class="wire"><span>screenshot</span><span class="big">↓</span><span>PNG</span></div>
    <div class="lane"><h3>Agent VM</h3><div class="row">${steps([
      ['Detect', 'mode from sync word'], ['Decode', 'blocks to bytes'], ['Verify', 'chunk <span class="nb">SHA-256</span>'],
      ['Reassemble', 'join + gunzip'], ['Verify', 'stream <span class="nb">SHA-256</span>']])}</div></div>
  </body></html>`);
  const buf = await page.locator('body').screenshot();
  await page.close();
  return buf;
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  if (rawDir) mkdirSync(rawDir, { recursive: true });

  // channel 'chromium' = full build in new-headless mode (the e2e suite already installs it).
  const browser = await chromium.launch({ channel: 'chromium' });
  const clip = { x: 0, y: 0, width: 64, height: 40 }; // top-left: header + first data blocks
  const panels = [];

  try {
    // 1. The host app before anything happens.
    const page = await newPage(browser);
    await page.screenshot({ path: join(outDir, 'host-app.png') });

    // 2. The same page with shotmodem painting a frame ('safe' = default preset).
    const plan = await encode(page, 'safe');
    const frame = await page.screenshot({ path: join(outDir, 'frame-safe.png') });
    if (rawDir) writeFileSync(join(rawDir, 'safe-0.png'), frame);
    const state = await page.evaluate(() => shotmodem.getState());
    if (rawDir) writeFileSync(join(rawDir, 'safe-state.json'), JSON.stringify(state, null, 2));
    console.log(`safe: ${plan.chunks} chunk(s)`, JSON.stringify(plan));
    panels.push({
      png: await page.screenshot({ clip }),
      title: "'safe' — 16 levels, 2×2 blocks",
      caption: '1.5 bytes per block. Coarse colour steps survive mild JPEG noise.',
    });
    await page.close();

    // 3. Same data with 'max' for the zoom comparison.
    const maxPage = await newPage(browser);
    const maxPlan = await encode(maxPage, 'max');
    const maxFrame = await maxPage.screenshot(); // 2.6 MB of noise: too heavy for the README
    if (rawDir) writeFileSync(join(rawDir, 'max-0.png'), maxFrame);
    console.log(`max: ${maxPlan.chunks} chunk(s)`, JSON.stringify(maxPlan));
    panels.push({
      png: await maxPage.screenshot({ clip }),
      title: "'max' — 256 levels, 1×1 blocks",
      caption: '3 bytes per pixel, 8× the density of safe. Needs lossless PNG at 1× DPR.',
    });
    await maxPage.close();

    writeFileSync(join(outDir, 'blocks-zoom.png'), await zoomComparison(browser, panels));
    writeFileSync(join(outDir, 'how-it-works.png'), await pipelineDiagram(browser));
  } finally {
    await browser.close();
  }
  console.log(`Wrote images to ${outDir}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
