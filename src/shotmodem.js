/**
 * shotmodem — visual data-transfer library.
 *
 * Encodes bytes as pixel blocks on a canvas for screenshot-based
 * extraction by vision/computer-use agents.
 *
 * Public API attaches to globalThis.shotmodem.
 */

import { ShotmodemError } from './core/errors.js';
import { fitGrid, DEFAULT_BLOCK_SIZE } from './core/grid.js';
import { prepareTransmission, decodeChunkBlocks, reassemble, verifyChunkHash, verifyStreamHash } from './core/codec.js';
import { paintBlocksDirect, readBlocks } from './core/canvas.js';
import { sha256, gzipCompress } from './core/compression.js';

// ── Configuration ──────────────────────────────────────────────

const DEFAULT_CONFIG = {
  blockSize: DEFAULT_BLOCK_SIZE,
  levels: 16,
  tolerance: 8,
  compress: true,
  uiVisible: true,
  statusBarHeight: 48,
};

const PRESETS = {
  max:      { levels: 256, blockSize: 1 },
  fast:     { levels: 256, blockSize: 1 },
  balanced: { levels: 256, blockSize: 2 },
  safe:     { levels: 16,  blockSize: 2 },
};

// ── Internal state ─────────────────────────────────────────────

let config = { ...DEFAULT_CONFIG };
let canvas = null;
let ctx = null;
let statusEl = null;
let overlayEl = null;
let transmission = null; // TransmissionPlan from codec
let currentChunk = -1;
let loadedName = '';

// Event callbacks
let onReadyCb = null;
let onChunkCb = null;
let onErrorCb = null;
let uplinkHandler = null;

// ── Helpers ────────────────────────────────────────────────────

function ensureLoaded() {
  if (!transmission) {
    throw new ShotmodemError('NOT_LOADED', 'No data loaded. Call shotmodem.load() first.');
  }
}

function ensureDOM() {
  if (typeof document === 'undefined') {
    throw new ShotmodemError('NO_CANVAS', 'No DOM available. The shotmodem UI requires a browser environment.');
  }
}

function detectDPR() {
  if (typeof window !== 'undefined' && window.devicePixelRatio !== undefined) {
    return window.devicePixelRatio;
  }
  return 1;
}

// ── UI ─────────────────────────────────────────────────────────

function createUI() {
  ensureDOM();

  // Create overlay container
  overlayEl = document.createElement('div');
  overlayEl.id = 'shotmodem-overlay';
  overlayEl.style.cssText = `
    position: fixed; inset: 0; z-index: 2147483647;
    display: flex; flex-direction: column;
    background: #000; font-family: monospace;
  `;

  // Canvas
  canvas = document.createElement('canvas');
  canvas.id = 'shotmodem-canvas';
  canvas.style.cssText = 'flex: 1; display: block;';
  overlayEl.appendChild(canvas);

  // Status bar
  statusEl = document.createElement('div');
  statusEl.id = 'shotmodem-status';
  statusEl.style.cssText = `
    height: ${config.statusBarHeight}px; padding: 4px 8px;
    background: #111; color: #0f0; font-size: 11px;
    line-height: 1.4; overflow: hidden; white-space: pre;
    border-top: 1px solid #333;
  `;
  overlayEl.appendChild(statusEl);

  document.body.appendChild(overlayEl);

  // Size the canvas to the available area
  sizeCanvas();

  // Keyboard handler
  document.addEventListener('keydown', handleKey);
}

function destroyUI() {
  if (overlayEl && overlayEl.parentNode) {
    overlayEl.parentNode.removeChild(overlayEl);
  }
  document.removeEventListener('keydown', handleKey);
  overlayEl = null;
  canvas = null;
  ctx = null;
  statusEl = null;
}

function sizeCanvas() {
  if (!canvas || !overlayEl) return { width: 0, height: 0 };
  const rect = overlayEl.getBoundingClientRect();
  const w = Math.floor(rect.width);
  const h = Math.floor(rect.height - config.statusBarHeight);
  // Set backing store size (CSS pixels, not device pixels)
  canvas.width = w;
  canvas.height = h;
  ctx = canvas.getContext('2d', { willReadFrequently: true });
  return { width: w, height: h };
}

function updateStatus(text) {
  if (statusEl) {
    statusEl.textContent = text;
  }
}

function handleKey(e) {
  if (!transmission) return;

  switch (e.key) {
    case 'ArrowRight':
    case 'n':
      e.preventDefault();
      shotmodem.next();
      break;
    case 'ArrowLeft':
    case 'p':
      e.preventDefault();
      shotmodem.prev();
      break;
    case 'Home':
      e.preventDefault();
      shotmodem.go(0);
      break;
    case 'End':
      e.preventDefault();
      shotmodem.go(transmission.chunks.length - 1);
      break;
    case 'Escape':
    case 'q':
      e.preventDefault();
      shotmodem.unload();
      break;
  }
}

// ── File upload (reverse channel) ──────────────────────────────

function setupUplink() {
  ensureDOM();

  // Check if uplink input already exists
  if (document.getElementById('shotmodem-uplink-input')) return;

  const input = document.createElement('input');
  input.type = 'file';
  input.id = 'shotmodem-uplink-input';
  input.style.cssText = 'position: fixed; top: -9999px; left: -9999px;';
  input.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const data = new Uint8Array(buf);
      const handler = uplinkHandler || defaultUplinkHandler;
      await handler(data, file.name, file.type);
    } catch (err) {
      if (onErrorCb) onErrorCb(err);
      else console.error('[shotmodem] uplink error:', err);
    }
    input.value = ''; // reset for next upload
  });
  document.body.appendChild(input);
}

function defaultUplinkHandler(data, name, type) {
  console.log(`[shotmodem] received upload: ${name} (${type}), ${data.length} bytes`);
}

// ── Core paint/display ─────────────────────────────────────────

function paintCurrentChunk() {
  if (!transmission || currentChunk < 0 || !ctx) return null;

  const chunk = transmission.chunks[currentChunk];
  const { cols, rows } = transmission.grid;
  paintBlocksDirect(ctx, chunk.blocks, cols, rows, config.blockSize);

  const total = transmission.chunks.length;
  const lvl = transmission.levels || 16;
  const bs = transmission.blockSize || config.blockSize;
  const statusText = [
    `[${currentChunk + 1}/${total}]`,
    `chunk: ${chunk.hash.slice(0, 16)}…`,
    `stream: ${transmission.streamHash.slice(0, 16)}…`,
    loadedName ? `name: ${loadedName}` : '',
    `${transmission.totalBytes}B → ${transmission.compressedBytes}B gz`,
    `grid: ${cols}×${rows} (${cols * rows} blocks)`,
    `${lvl}-level ${bs}×${bs}px`,
  ].filter(Boolean).join('  |  ');
  updateStatus(statusText);

  if (onChunkCb) {
    onChunkCb({
      index: currentChunk,
      total,
      hash: chunk.hash,
      streamHash: transmission.streamHash,
      payloadBytes: chunk.payloadBytes,
    });
  }

  return getChunkInfo();
}

function getChunkInfo() {
  if (!transmission || currentChunk < 0) return null;
  const chunk = transmission.chunks[currentChunk];
  return {
    index: currentChunk,
    total: transmission.chunks.length,
    hash: chunk.hash,
    streamHash: transmission.streamHash,
    payloadBytes: chunk.payloadBytes,
    isFirst: currentChunk === 0,
    isLast: currentChunk === transmission.chunks.length - 1,
  };
}

// ── Self-check ─────────────────────────────────────────────────

async function selfCheck() {
  ensureLoaded();
  if (!ctx) throw new ShotmodemError('NO_CANVAS', 'No canvas context available for self-check.');

  const chunk = transmission.chunks[currentChunk];
  const { cols, rows } = transmission.grid;

  // Read back what we painted
  const readBackBlocks = readBlocks(ctx, cols, rows, config.blockSize);

  // Decode using the same level mode the transmission was prepared with
  const levels = transmission.levels || config.levels;
  const { frameBytes } = decodeChunkBlocks(readBackBlocks, { levels, tolerance: config.tolerance });

  // Verify hash
  const hashOk = await verifyChunkHash(frameBytes, chunk.hash);
  return {
    ok: hashOk,
    chunkIndex: currentChunk,
    expectedHash: chunk.hash,
    actualHash: hashOk ? chunk.hash : await sha256(frameBytes),
  };
}

// ── Public API ─────────────────────────────────────────────────

const shotmodem = {
  /**
   * Load raw bytes for transmission.
   * @param {Uint8Array | ArrayBuffer} data
   * @param {string} [name]
   * @param {{ compress?: boolean }} [opts]
   * @returns {Promise<{ chunks: number, grid: { cols: number, rows: number }, streamHash: string }>}
   */
  async load(data, name, opts) {
    if (data instanceof ArrayBuffer) data = new Uint8Array(data);
    if (!(data instanceof Uint8Array)) {
      throw new ShotmodemError('EMPTY_PAYLOAD', 'load() expects a Uint8Array or ArrayBuffer.');
    }

    const compress = opts?.compress ?? config.compress;
    loadedName = name || '';

    // Check prerequisites
    if (compress && typeof CompressionStream === 'undefined') {
      throw new ShotmodemError('NO_COMPRESSION_STREAM', 'CompressionStream not available. Pass { compress: false } or use a secure context.');
    }

    // Create UI if in browser and visible
    if (config.uiVisible && typeof document !== 'undefined') {
      if (!overlayEl) createUI();
      setupUplink();
    }

    // Compute grid from canvas size (or from configured overrides)
    let cols, rows;
    if (canvas) {
      const grid = fitGrid(canvas.width, canvas.height, config.blockSize);
      cols = grid.cols;
      rows = grid.rows;
    } else {
      // Headless mode: caller must configure grid dimensions
      cols = config.gridCols || 100;
      rows = config.gridRows || 50;
    }

    // DPR warning
    const dpr = detectDPR();
    if (dpr !== 1 && config.uiVisible) {
      console.warn(`[shotmodem] devicePixelRatio is ${dpr}, not 1. Screenshots may not decode correctly. Zoom to 100% or set the browser to 1× scaling.`);
    }

    const levels = opts?.levels ?? config.levels;
    transmission = await prepareTransmission(data, cols, rows, { compress, levels, blockSize: config.blockSize });
    currentChunk = 0;

    // Paint the first chunk
    if (ctx) paintCurrentChunk();

    const result = {
      chunks: transmission.chunks.length,
      grid: { cols, rows },
      streamHash: transmission.streamHash,
      totalBytes: transmission.totalBytes,
      compressedBytes: transmission.compressedBytes,
    };

    if (onReadyCb) onReadyCb(result);
    return result;
  },

  /**
   * Load a JSON-serializable value.
   */
  async loadJSON(value, name, opts) {
    const json = JSON.stringify(value);
    const bytes = new TextEncoder().encode(json);
    return shotmodem.load(bytes, name || 'data.json', opts);
  },

  /**
   * Load an array of record objects as CSV.
   */
  async loadRecords(rows, name, columns) {
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new ShotmodemError('EMPTY_PAYLOAD', 'loadRecords() requires a non-empty array of objects.');
    }
    const cols = columns || Object.keys(rows[0]);
    const escape = (v) => {
      const s = String(v ?? '');
      return s.includes(',') || s.includes('"') || s.includes('\n')
        ? '"' + s.replace(/"/g, '""') + '"'
        : s;
    };
    const lines = [cols.map(escape).join(',')];
    for (const row of rows) {
      lines.push(cols.map(c => escape(row[c])).join(','));
    }
    const csv = lines.join('\n');
    const bytes = new TextEncoder().encode(csv);
    return shotmodem.load(bytes, name || 'data.csv');
  },

  /**
   * Advance to the next chunk.
   * @returns {object | null} ChunkInfo, or null if already at the end.
   */
  next() {
    ensureLoaded();
    if (currentChunk >= transmission.chunks.length - 1) return null;
    currentChunk++;
    return paintCurrentChunk();
  },

  /**
   * Go to the previous chunk.
   * @returns {object | null} ChunkInfo, or null if already at the start.
   */
  prev() {
    ensureLoaded();
    if (currentChunk <= 0) return null;
    currentChunk--;
    return paintCurrentChunk();
  },

  /**
   * Jump to a specific chunk index.
   * @param {number} i - 0-based chunk index.
   * @returns {object} ChunkInfo.
   */
  go(i) {
    ensureLoaded();
    if (i < 0 || i >= transmission.chunks.length) {
      throw new ShotmodemError('CHUNK_OUT_OF_RANGE', `Chunk ${i} is out of range [0, ${transmission.chunks.length - 1}].`);
    }
    currentChunk = i;
    return paintCurrentChunk();
  },

  /**
   * Repaint the current chunk (e.g., after a resize).
   * @returns {object} ChunkInfo.
   */
  repaint() {
    ensureLoaded();
    return paintCurrentChunk();
  },

  /**
   * Human-readable status string for the current state.
   */
  status() {
    if (!transmission) return 'idle — no data loaded';
    const chunk = transmission.chunks[currentChunk];
    return [
      `chunk ${currentChunk + 1}/${transmission.chunks.length}`,
      `hash: ${chunk.hash}`,
      `stream: ${transmission.streamHash}`,
      `${transmission.totalBytes} bytes (${transmission.compressedBytes} compressed)`,
      `grid: ${transmission.grid.cols}×${transmission.grid.rows}`,
      `${transmission.levels || 16}-level ${transmission.blockSize || config.blockSize}×${transmission.blockSize || config.blockSize}px`,
      loadedName ? `name: ${loadedName}` : null,
    ].filter(Boolean).join('\n');
  },

  /**
   * Machine-readable state snapshot for automated drivers.
   */
  getState() {
    if (!transmission) {
      return { loaded: false, chunkIndex: -1, totalChunks: 0 };
    }
    const chunk = transmission.chunks[currentChunk];
    return {
      loaded: true,
      chunkIndex: currentChunk,
      totalChunks: transmission.chunks.length,
      chunkHash: chunk.hash,
      streamHash: transmission.streamHash,
      totalBytes: transmission.totalBytes,
      compressedBytes: transmission.compressedBytes,
      grid: { ...transmission.grid },
      blockSize: config.blockSize,
      levels: transmission.levels || 16,
      name: loadedName,
      isFirst: currentChunk === 0,
      isLast: currentChunk === transmission.chunks.length - 1,
    };
  },

  /**
   * Run a self-check: paint, read back, decode, verify hash.
   */
  selfCheck,

  /**
   * Unload data and remove the UI overlay.
   */
  unload() {
    transmission = null;
    currentChunk = -1;
    loadedName = '';
    if (config.uiVisible && overlayEl) {
      destroyUI();
    }
  },

  // ── Event hooks ──────────────────────────────────────────────

  onReady(cb) { onReadyCb = cb; },
  onChunk(cb) { onChunkCb = cb; },
  onError(cb) { onErrorCb = cb; },
  setUplinkHandler(fn) { uplinkHandler = fn; },

  /**
   * Trigger the file upload input (reverse channel).
   */
  triggerUplink() {
    const input = document.getElementById('shotmodem-uplink-input');
    if (input) input.click();
  },

  // ── Configuration ────────────────────────────────────────────

  /**
   * Update configuration. Takes effect on the next load().
   */
  configure(opts) {
    if (typeof opts === 'string') {
      const preset = PRESETS[opts];
      if (!preset) {
        throw new ShotmodemError('INVALID_PRESET', `Unknown preset "${opts}". Valid: ${Object.keys(PRESETS).join(', ')}`);
      }
      Object.assign(config, preset);
      return;
    }
    if (opts.blockSize !== undefined) config.blockSize = opts.blockSize;
    if (opts.levels !== undefined) config.levels = opts.levels;
    if (opts.tolerance !== undefined) config.tolerance = opts.tolerance;
    if (opts.compress !== undefined) config.compress = opts.compress;
    if (opts.uiVisible !== undefined) config.uiVisible = opts.uiVisible;
    if (opts.statusBarHeight !== undefined) config.statusBarHeight = opts.statusBarHeight;
    if (opts.gridCols !== undefined) config.gridCols = opts.gridCols;
    if (opts.gridRows !== undefined) config.gridRows = opts.gridRows;
  },

  // ── Expose internals for testing ─────────────────────────────

  _internal: {
    get config() { return { ...config }; },
    get transmission() { return transmission; },
    get currentChunk() { return currentChunk; },
    get canvas() { return canvas; },
    get ctx() { return ctx; },
    decodeChunkBlocks,
    reassemble,
    verifyChunkHash,
    verifyStreamHash,
    readBlocks,
    paintBlocksDirect,
    prepareTransmission,
    fitGrid,
    sha256,
  },
};

// Attach to globalThis for console-paste and <script> delivery
if (typeof globalThis !== 'undefined') {
  globalThis.shotmodem = shotmodem;
}

export default shotmodem;
