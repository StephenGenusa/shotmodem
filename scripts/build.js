/**
 * Build script: bundles src/ modules into a single dist/shotmodem.js IIFE.
 *
 * No external bundler needed — this reads the source files, strips
 * import/export statements, and wraps them in an IIFE that attaches
 * to globalThis.shotmodem. The result is pasteable into a browser console.
 *
 * Run: node scripts/build.js
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const src = join(root, 'src');

// Order matters: dependencies before dependents.
const modules = [
  'core/errors.js',
  'core/quantize.js',
  'core/packing.js',
  'core/framing.js',
  'core/grid.js',
  'core/compression.js',
  'core/canvas.js',
  'core/codec.js',
  'shotmodem.js',
];

function stripImportsExports(source, filename) {
  const lines = source.split('\n');
  const out = [];
  let inMultiLineImport = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (inMultiLineImport) {
      if (/\bfrom\s+['"]/.test(trimmed)) {
        inMultiLineImport = false;
      }
      continue;
    }
    if (trimmed.startsWith('import ') && /\bfrom\s+['"]/.test(trimmed)) continue;
    if (trimmed.startsWith('import ') || trimmed.startsWith('import{')) {
      inMultiLineImport = true;
      continue;
    }
    if (trimmed.startsWith('export default ')) {
      out.push(line.replace('export default ', 'const __default__ = '));
      continue;
    }
    if (trimmed.startsWith('export ')) {
      out.push(line.replace(/^(\s*)export /, '$1'));
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
}

function build() {
  const parts = [];

  parts.push(`// shotmodem v0.1.0 — visual data-transfer library`);
  parts.push(`// Built: ${new Date().toISOString()}`);
  parts.push(`// This file is auto-generated. Edit src/ and run: node scripts/build.js`);
  parts.push('');
  parts.push('(function(G) {');
  parts.push('"use strict";');
  parts.push('');

  for (const mod of modules) {
    const filepath = join(src, mod);
    const raw = readFileSync(filepath, 'utf-8');
    const stripped = stripImportsExports(raw, mod);
    parts.push(`// ── ${mod} ${'─'.repeat(Math.max(0, 55 - mod.length))}`);
    parts.push(stripped);
    parts.push('');
  }

  // The shotmodem.js module assigns `const __default__ = shotmodem;` after stripping `export default`.
  // Attach to globalThis.
  parts.push('G.shotmodem = shotmodem;');
  parts.push('');
  parts.push('})(typeof globalThis !== "undefined" ? globalThis : typeof window !== "undefined" ? window : typeof self !== "undefined" ? self : this);');

  const output = parts.join('\n');

  mkdirSync(join(root, 'dist'), { recursive: true });
  const outPath = join(root, 'dist', 'shotmodem.js');
  writeFileSync(outPath, output, 'utf-8');

  const kb = (Buffer.byteLength(output) / 1024).toFixed(1);
  console.log(`Built dist/shotmodem.js (${kb} KB)`);
}

build();
