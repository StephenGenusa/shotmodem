"""
Integration test for shotmodem_capture — the Python browser driver.

Encodes known data via the capture module's inject+load flow,
screenshots each chunk, decodes, and verifies the round-trip.

Requires:
    pip install Pillow playwright
    playwright install chromium
"""

import asyncio
import hashlib
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))

from playwright.async_api import async_playwright
from shotmodem_capture import ShotmodemCapture


SERVER = "http://localhost:3777"


async def test_capture_roundtrip():
    """Full round-trip: inject -> load -> capture_all -> verify."""
    print("test_capture_roundtrip ...")

    test_data = b"Hello from the capture module! " * 100
    expected_hash = hashlib.sha256(test_data).hexdigest()

    async with async_playwright() as p:
        browser = await p.chromium.launch()
        page = await browser.new_page(viewport={"width": 1280, "height": 720})
        await page.goto(f"{SERVER}/test-page.html")

        capture = ShotmodemCapture(page)
        await capture.inject(preset="max")

        # Encode the data via JS: pass as hex string, decode in browser
        hex_str = test_data.hex()
        plan = await capture.load_js(
            f"Uint8Array.from('{hex_str}'.match(/.{{2}}/g), h => parseInt(h, 16))",
            name="test.bin",
        )

        assert plan["chunks"] >= 1, f"Expected at least 1 chunk, got {plan['chunks']}"
        print(f"  Encoded into {plan['chunks']} chunk(s)")

        result = await capture.capture_all(verify_chunks=True)

        assert result["verified"], "Stream hash verification failed"
        assert result["data"] == test_data, (
            f"Data mismatch: got {len(result['data'])} bytes, "
            f"expected {len(test_data)} bytes"
        )
        recovered_hash = hashlib.sha256(result["data"]).hexdigest()
        assert recovered_hash == expected_hash, "SHA-256 mismatch"

        print(f"  Recovered {len(result['data'])} bytes, hash verified")
        print(f"  Chunks: {result['chunks']}, stream_hash: {result['stream_hash'][:16]}...")

        await capture.unload()
        await browser.close()

    print("  PASS")


async def test_capture_json():
    """Round-trip with load_json helper."""
    print("test_capture_json ...")

    async with async_playwright() as p:
        browser = await p.chromium.launch()
        page = await browser.new_page(viewport={"width": 1280, "height": 720})
        await page.goto(f"{SERVER}/test/fixtures/test-page.html")

        capture = ShotmodemCapture(page)
        await capture.inject(preset="max")

        test_obj = {"users": [{"id": i, "name": f"user_{i}"} for i in range(50)]}

        import json
        expected_json = json.dumps(test_obj)
        escaped_json = expected_json.replace("\\", "\\\\").replace("'", "\\'")

        await capture.load_json(
            f"JSON.parse('{escaped_json}')",
            name="users.json",
        )

        result = await capture.capture_all()

        assert result["verified"], "Stream hash verification failed"
        recovered = json.loads(result["data"].decode("utf-8"))
        assert recovered == test_obj, "JSON data mismatch"

        print(f"  Recovered JSON with {len(recovered['users'])} users")

        await capture.unload()
        await browser.close()

    print("  PASS")


async def test_capture_presets():
    """Verify capture works with different presets."""
    print("test_capture_presets ...")

    test_data = bytes(range(256)) * 4

    async with async_playwright() as p:
        browser = await p.chromium.launch()

        for preset in ("max", "balanced", "safe"):
            page = await browser.new_page(viewport={"width": 1280, "height": 720})
            await page.goto(f"{SERVER}/test/fixtures/test-page.html")

            capture = ShotmodemCapture(page)
            await capture.inject(preset=preset)

            hex_str = test_data.hex()
            await capture.load_js(
                f"Uint8Array.from('{hex_str}'.match(/.{{2}}/g), h => parseInt(h, 16))",
                name="test.bin",
            )

            result = await capture.capture_all()
            assert result["verified"], f"Preset '{preset}' failed hash verification"
            assert result["data"] == test_data, f"Preset '{preset}' data mismatch"

            mode = result["chunk_results"][0]["mode"]
            print(f"  {preset}: {mode['levels']}-level, verified")

            await capture.unload()
            await page.close()

        await browser.close()

    print("  PASS")


async def main():
    await test_capture_roundtrip()
    await test_capture_json()
    await test_capture_presets()
    print("\nAll capture tests passed.")


if __name__ == "__main__":
    asyncio.run(main())
