/**
 * Minimal static file server for Playwright e2e tests.
 * Serves from the project root on port 3777.
 */

import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const root = join(__dirname, '..', '..');

const mimeTypes = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
};

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:3777`);
  let filepath = join(root, url.pathname === '/' ? 'test/fixtures/test-page.html' : url.pathname);

  if (!existsSync(filepath)) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  const ext = extname(filepath);
  const contentType = mimeTypes[ext] || 'application/octet-stream';

  try {
    const data = readFileSync(filepath);
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(data);
  } catch {
    res.writeHead(500);
    res.end('Server error');
  }
});

server.listen(3777, () => {
  console.log('Test server running on http://localhost:3777');
});
