"""
Full-viewport capture test for the Python decoder (no browser needed).

A full-viewport screenshot contains the data grid with shotmodem's status bar
below it. The decoder must ignore those extra rows: the chunk hash produced by
the JS encoder has to verify, and the payload must come back intact.

Chunks and hashes come from the real JS encoder (src/core/codec.js) via a short
Node subprocess, so this is also a cross-language compatibility check.

Run: python python/test_viewport.py   (requires Node.js and Pillow)
"""

import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from PIL import Image

from shotmodem_decode import decode_screenshot

ROOT = Path(__file__).resolve().parent.parent
COLS, ROWS, STATUS_BAR_PX = 40, 20, 48

NODE_SCRIPT = r"""
import { prepareTransmission } from './src/core/codec.js';
const [levels, blockSize, size] = process.argv.slice(1).map(Number);
const data = new Uint8Array(size).map((_, i) => (i * 31 + 7) & 0xff);
const plan = await prepareTransmission(data, %d, %d, { compress: false, levels, blockSize });
const c = plan.chunks[0];
console.log(JSON.stringify({
  blocks: c.blocks, hash: c.hash,
  payload: Array.from(data.subarray(0, c.payloadBytes)),
}));
""" % (COLS, ROWS)


def encode_chunk(levels: int, block_size: int, size: int) -> dict:
    out = subprocess.run(
        ["node", "--input-type=module", "-e", NODE_SCRIPT, str(levels), str(block_size), str(size)],
        cwd=ROOT, capture_output=True, text=True, check=True,
    )
    return json.loads(out.stdout)


def screenshot_with_status_bar(blocks, block_size: int) -> Image.Image:
    width = COLS * block_size
    grid_h = ROWS * block_size
    img = Image.new("RGB", (width, grid_h + STATUS_BAR_PX))
    px = img.load()
    for i, (r, g, b) in enumerate(blocks):
        x0 = (i % COLS) * block_size
        y0 = (i // COLS) * block_size
        for dy in range(block_size):
            for dx in range(block_size):
                px[x0 + dx, y0 + dy] = (r, g, b)
    # Status bar: border, background, green text, and an anti-aliased edge (9)
    # that is outside the 16-level tolerance if it were decoded as data.
    palette = [(51, 51, 51), (17, 17, 17), (0, 255, 0), (9, 120, 9)]
    for y in range(grid_h, grid_h + STATUS_BAR_PX):
        for x in range(width):
            px[x, y] = palette[(x + y) % len(palette)]
    return img


CASES = [(256, 1), (256, 2), (16, 2)]


def main() -> int:
    failures = 0
    for levels, block_size in CASES:
        for fill, size in (("full", 2000), ("partial", 100)):
            name = f"{levels}-level {block_size}x{block_size}, {fill} chunk"
            chunk = encode_chunk(levels, block_size, size)
            img = screenshot_with_status_bar(chunk["blocks"], block_size)
            try:
                result = decode_screenshot(
                    pixels=img.load(), width=img.width, height=img.height,
                    expected_hash=chunk["hash"],
                )
                ok = result["verified"] is True and result["payload"] == bytes(chunk["payload"])
                detail = f"verified={result['verified']}"
            except Exception as exc:  # report every case, not just the first
                ok, detail = False, f"{type(exc).__name__}: {exc}"
            print(f"  {'PASS' if ok else 'FAIL'}  {name}  ({detail})")
            failures += not ok
    print("=== All tests passed ===" if failures == 0 else f"=== {failures} FAILED ===")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
