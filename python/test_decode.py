"""
Integration test: encode in browser (JS) → screenshot (PNG) → decode in Python.

Requires:
  - Node test server running (node test/fixtures/server.js)
  - Playwright browsers installed
  - Pillow installed

Run: python python/test_decode.py
"""

import subprocess
import sys
import tempfile
from pathlib import Path

project_root = Path(__file__).resolve().parent.parent

sys.path.insert(0, str(project_root / "python"))
from shotmodem_decode import decode_screenshot, reassemble_chunks, detect_mode, sha256

try:
    from PIL import Image
except ImportError:
    print("Pillow required: pip install Pillow")
    sys.exit(1)


def test_roundtrip():
    """Use Playwright to encode data, screenshot, then decode with Python."""
    # We'll use a small Node script to do the browser work and save PNGs
    script = r"""
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

(async () => {
    const outDir = process.argv[2];
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto('http://localhost:3777/');

    // Encode test data
    const result = await page.evaluate(async () => {
        shotmodem.configure('max');
        const text = 'Hello from Python decoder test! This verifies cross-language compatibility.';
        const data = new TextEncoder().encode(text);
        const plan = await shotmodem.load(data, 'python-test.txt');
        const state = shotmodem.getState();
        return {
            chunks: plan.chunks,
            streamHash: plan.streamHash,
            text: text,
            chunkHashes: [],
        };
    });

    // Screenshot each chunk
    const meta = { ...result, chunkHashes: [] };
    for (let i = 0; i < result.chunks; i++) {
        if (i > 0) await page.evaluate(idx => shotmodem.go(idx), i);
        const state = await page.evaluate(() => shotmodem.getState());
        meta.chunkHashes.push(state.chunkHash);

        const canvas = await page.$('#shotmodem-canvas');
        await canvas.screenshot({ path: path.join(outDir, `chunk_${i}.png`), type: 'png' });
    }

    // Write metadata
    fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 2));

    await browser.close();
    console.log(JSON.stringify(meta));
})();
""".strip()

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        script_path = project_root / "python" / "_capture_helper.cjs"
        script_path.write_text(script)

        try:
            print("  Encoding in browser and capturing screenshots...")
            proc = subprocess.run(
                ["node", str(script_path), str(tmp_path)],
                capture_output=True, text=True, cwd=str(project_root),
                timeout=30,
            )
            if proc.returncode != 0:
                print(f"  Node script failed:\n{proc.stderr}")
                sys.exit(1)

            import json
            meta = json.loads(proc.stdout.strip())
            print(f"  Captured {meta['chunks']} chunk(s), stream hash: {meta['streamHash'][:16]}...")

            # Decode with Python
            print("  Decoding with Python...")
            payloads = []
            for i in range(meta["chunks"]):
                png_path = tmp_path / f"chunk_{i}.png"
                result = decode_screenshot(png_path, expected_hash=meta["chunkHashes"][i])
                payloads.append(result["payload"])
                mode = result["mode"]
                verified = "PASS" if result["verified"] else "FAIL"
                print(f"    chunk {i}: {len(result['payload'])} bytes, hash {verified}, "
                      f"{mode['levels']}-level {mode['blockSize']}x{mode['blockSize']}px")
                assert result["verified"], f"Chunk {i} hash mismatch!"

            # Reassemble
            assembled = reassemble_chunks(
                payloads,
                expected_stream_hash=meta["streamHash"],
            )
            assert assembled["verified"], "Stream hash mismatch!"

            recovered_text = assembled["data"].decode("utf-8")
            assert recovered_text == meta["text"], (
                f"Text mismatch!\n  Expected: {meta['text']}\n  Got: {recovered_text}"
            )

            print(f"\n  SUCCESS: Recovered {len(assembled['data'])} bytes")
            print(f"  Text: {recovered_text}")
            print(f"  Stream hash verified: PASS")
        finally:
            script_path.unlink(missing_ok=True)


def test_autodetect():
    """Verify detect_mode works on a real screenshot."""
    script = r"""
const { chromium } = require('playwright');
const path = require('path');

(async () => {
    const outDir = process.argv[2];
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto('http://localhost:3777/');

    const presets = ['safe', 'balanced', 'max'];
    const results = [];

    for (const preset of presets) {
        await page.evaluate(async (p) => {
            shotmodem.configure(p);
            const data = new TextEncoder().encode('autodetect test ' + p);
            await shotmodem.load(data, 'detect.txt');
        }, preset);

        const state = await page.evaluate(() => shotmodem.getState());
        const canvas = await page.$('#shotmodem-canvas');
        const file = path.join(outDir, `detect_${preset}.png`);
        await canvas.screenshot({ path: file, type: 'png' });

        results.push({
            preset,
            blockSize: state.blockSize,
            levels: state.levels,
            file: `detect_${preset}.png`,
        });

        await page.evaluate(() => shotmodem.unload());
    }

    await browser.close();
    console.log(JSON.stringify(results));
})();
""".strip()

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        script_path = project_root / "python" / "_detect_helper.cjs"
        script_path.write_text(script)

        try:
            print("  Capturing screenshots for autodetect test...")
            proc = subprocess.run(
                ["node", str(script_path), str(tmp_path)],
                capture_output=True, text=True, cwd=str(project_root),
                timeout=30,
            )
            if proc.returncode != 0:
                print(f"  Node script failed:\n{proc.stderr}")
                sys.exit(1)

            import json
            cases = json.loads(proc.stdout.strip())

            print("  Testing autodetect...")
            for case in cases:
                img = Image.open(tmp_path / case["file"]).convert("RGB")
                pixels = img.load()
                w, h = img.size
                mode = detect_mode(pixels, w, h)
                assert mode is not None, f"detect_mode returned None for {case['preset']}"
                assert mode["blockSize"] == case["blockSize"], (
                    f"{case['preset']}: blockSize {mode['blockSize']} != {case['blockSize']}"
                )
                assert mode["levels"] == case["levels"], (
                    f"{case['preset']}: levels {mode['levels']} != {case['levels']}"
                )
                print(f"    {case['preset']}: detected {mode['levels']}-level "
                      f"{mode['blockSize']}x{mode['blockSize']}px OK")

            print("\n  AUTODETECT: All presets detected correctly")
        finally:
            script_path.unlink(missing_ok=True)


def test_full_viewport():
    """Full-viewport screenshots (status bar included) must verify every chunk hash.

    Each preset gets enough incompressible data that chunk 0 fills the grid
    completely, so the last data row sits directly above the status bar.
    """
    script = r"""
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

(async () => {
    const outDir = process.argv[2];
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto('http://localhost:3777/');

    const cases = [];
    for (const [preset, size] of [['safe', 400000], ['balanced', 700000], ['max', 2600000]]) {
        const plan = await page.evaluate(async ({ preset, size }) => {
            shotmodem.configure(preset);
            let x = 12345;
            const data = new Uint8Array(size).map(() => (x = (x * 1103515245 + 12345) >>> 0) >>> 24);
            const plan = await shotmodem.load(data, preset + '.bin', { compress: false });
            return { chunks: plan.chunks, streamHash: plan.streamHash };
        }, { preset, size });

        const chunkHashes = [];
        for (let i = 0; i < plan.chunks; i++) {
            if (i > 0) await page.evaluate(idx => shotmodem.go(idx), i);
            chunkHashes.push(await page.evaluate(() => shotmodem.getState().chunkHash));
            // Whole viewport, status bar and all: what an agent naturally captures.
            await page.screenshot({ path: path.join(outDir, `${preset}_${i}.png`), type: 'png' });
        }
        cases.push({ preset, size, chunks: plan.chunks, streamHash: plan.streamHash, chunkHashes });
        await page.evaluate(() => shotmodem.unload());
    }
    await browser.close();
    console.log(JSON.stringify(cases));
})();
""".strip()

    project_root = Path(__file__).parent.parent
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        script_path = project_root / "python" / "_capture_viewport_helper.cjs"
        script_path.write_text(script)
        try:
            proc = subprocess.run(
                ["node", str(script_path), str(tmp_path)],
                capture_output=True, text=True, cwd=str(project_root),
                timeout=120,
            )
            if proc.returncode != 0:
                print(f"  Node script failed:\n{proc.stderr}")
                sys.exit(1)

            import json
            for case in json.loads(proc.stdout.strip()):
                assert case["chunks"] >= 2, f"{case['preset']}: expected a full first chunk"
                payloads = []
                for i in range(case["chunks"]):
                    result = decode_screenshot(
                        tmp_path / f"{case['preset']}_{i}.png",
                        expected_hash=case["chunkHashes"][i],
                    )
                    assert result["verified"], f"{case['preset']} chunk {i}: hash mismatch"
                    payloads.append(result["payload"])
                assembled = reassemble_chunks(
                    payloads, compressed=False, expected_stream_hash=case["streamHash"],
                )
                assert assembled["verified"], f"{case['preset']}: stream hash mismatch"
                assert len(assembled["data"]) == case["size"]
                print(f"    {case['preset']}: {case['chunks']} full-viewport chunks, "
                      f"all chunk hashes + stream hash PASS")
        finally:
            script_path.unlink(missing_ok=True)


if __name__ == "__main__":
    print("\n=== Test 1: Full round-trip (JS encode -> PNG -> Python decode) ===\n")
    test_roundtrip()
    print("\n=== Test 2: Autodetect mode from screenshots ===\n")
    test_autodetect()
    print("\n=== Test 3: Full-viewport screenshots (status bar included) ===\n")
    test_full_viewport()
    print("\n=== All tests passed ===\n")
