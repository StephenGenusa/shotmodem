"""
shotmodem capture — drive a browser to extract data via visual encoding.

Injects shotmodem.js into a Playwright page, screenshots each chunk,
decodes with the Python decoder, and returns the original data.

Usage:
    from playwright.async_api import async_playwright
    from shotmodem_capture import ShotmodemCapture

    async with async_playwright() as p:
        browser = await p.chromium.launch()
        page = await browser.new_page()
        await page.goto("https://example.com")

        capture = ShotmodemCapture(page)
        await capture.inject()

        # Run your own JS to collect data, then encode it:
        await page.evaluate('''
            const rows = document.querySelectorAll("table tr");
            const data = JSON.stringify([...rows].map(r => r.textContent));
            const bytes = new TextEncoder().encode(data);
            await shotmodem.load(bytes, "table.json");
        ''')

        # Capture and decode all chunks
        result = await capture.capture_all()
        print(f"Recovered {len(result['data'])} bytes")

        await browser.close()

Requires: playwright, Pillow
    pip install playwright Pillow
    playwright install chromium
"""

import io
from pathlib import Path

try:
    from PIL import Image
except ImportError:
    Image = None

from shotmodem_decode import decode_screenshot, reassemble_chunks

_DIST_PATH = Path(__file__).resolve().parent.parent / "dist" / "shotmodem.js"


class ShotmodemCapture:
    """Drives a Playwright page to capture shotmodem-encoded data."""

    def __init__(self, page, *, dist_path: str | Path = None):
        """
        Args:
            page: A Playwright page object (async API).
            dist_path: Path to the built shotmodem.js IIFE. Defaults to
                       dist/shotmodem.js relative to this package.
        """
        self.page = page
        self.dist_path = Path(dist_path) if dist_path else _DIST_PATH
        self._injected = False

    async def inject(self, *, preset: str = "max"):
        """
        Inject shotmodem.js into the page and configure it.

        Args:
            preset: One of 'max', 'fast', 'balanced', 'safe'. Default 'max'.
        """
        if not self.dist_path.exists():
            raise FileNotFoundError(
                f"shotmodem.js not found at {self.dist_path}. "
                f"Run 'node scripts/build.js' first."
            )
        source = self.dist_path.read_text(encoding="utf-8")
        await self.page.evaluate(f"(0, eval)({_js_string(source)})")

        available = await self.page.evaluate("typeof globalThis.shotmodem === 'object'")
        if not available:
            raise RuntimeError("shotmodem injection failed — global not found")

        await self.page.evaluate(f"shotmodem.configure('{preset}')")
        self._injected = True

    async def load_js(self, js_expression: str, name: str = "data.bin", **opts):
        """
        Evaluate a JS expression that returns a Uint8Array or ArrayBuffer,
        then load it into shotmodem.

        Args:
            js_expression: JS code that produces the data to encode.
                           Must return a Uint8Array or ArrayBuffer.
            name: Filename label for the status bar.
            **opts: Passed to shotmodem.load() — e.g. compress=False.

        Returns:
            dict with keys: chunks, streamHash, totalBytes, compressedBytes
        """
        self._ensure_injected()
        opts_js = _opts_to_js(opts)
        return await self.page.evaluate(f"""(async () => {{
            const data = {js_expression};
            const plan = await shotmodem.load(
                data instanceof ArrayBuffer ? new Uint8Array(data) : data,
                {_js_string(name)},
                {opts_js}
            );
            return {{
                chunks: plan.chunks,
                streamHash: plan.streamHash,
                totalBytes: plan.totalBytes,
                compressedBytes: plan.compressedBytes,
            }};
        }})()""")

    async def load_json(self, js_expression: str, name: str = "data.json"):
        """
        Evaluate a JS expression that returns a JSON-serializable value,
        encode it as UTF-8 JSON, and load into shotmodem.

        Args:
            js_expression: JS code that produces the value (array, object, etc.)
            name: Filename label.

        Returns:
            dict with keys: chunks, streamHash, totalBytes, compressedBytes
        """
        self._ensure_injected()
        return await self.page.evaluate(f"""(async () => {{
            const value = {js_expression};
            const json = JSON.stringify(value);
            const data = new TextEncoder().encode(json);
            const plan = await shotmodem.load(data, {_js_string(name)});
            return {{
                chunks: plan.chunks,
                streamHash: plan.streamHash,
                totalBytes: plan.totalBytes,
                compressedBytes: plan.compressedBytes,
            }};
        }})()""")

    async def get_state(self) -> dict:
        """Get the current shotmodem state from the browser."""
        self._ensure_injected()
        return await self.page.evaluate("shotmodem.getState()")

    async def capture_all(
        self,
        *,
        verify_chunks: bool = True,
        save_dir: str | Path = None,
    ) -> dict:
        """
        Screenshot every chunk, decode, reassemble, and return the data.

        Args:
            verify_chunks: If True (default), verify each chunk's SHA-256
                           hash against the browser's reported hash.
            save_dir: If set, save each PNG screenshot to this directory
                      (useful for debugging or archival).

        Returns:
            {
                "data": bytes,           # The original decompressed data
                "stream_hash": str,      # SHA-256 of the compressed stream
                "verified": bool,        # Stream hash match
                "chunks": int,           # Number of chunks decoded
                "chunk_results": [...]   # Per-chunk decode results
            }
        """
        if Image is None:
            raise ImportError("Pillow is required: pip install Pillow")
        self._ensure_injected()

        state = await self.get_state()
        if not state.get("loaded"):
            raise RuntimeError("No data loaded in shotmodem. Call load_js() first.")

        total = state["totalChunks"]
        stream_hash = state["streamHash"]

        if save_dir:
            save_dir = Path(save_dir)
            save_dir.mkdir(parents=True, exist_ok=True)

        payloads = []
        chunk_results = []

        for i in range(total):
            if i > 0:
                await self.page.evaluate(f"shotmodem.go({i})")

            chunk_state = await self.get_state()
            expected_hash = chunk_state["chunkHash"] if verify_chunks else None

            canvas = await self.page.query_selector("#shotmodem-canvas")
            if canvas is None:
                raise RuntimeError("shotmodem canvas not found in page")

            png_bytes = await canvas.screenshot(type="png")

            if save_dir:
                (save_dir / f"chunk_{i:04d}.png").write_bytes(png_bytes)

            img = Image.open(io.BytesIO(png_bytes)).convert("RGB")
            pixels = img.load()

            result = decode_screenshot(
                pixels=pixels,
                width=img.width,
                height=img.height,
                expected_hash=expected_hash,
            )

            if verify_chunks and not result["verified"]:
                raise RuntimeError(
                    f"Chunk {i} hash mismatch: "
                    f"expected {expected_hash}, got {result['frame_hash']}"
                )

            payloads.append(result["payload"])
            chunk_results.append({
                "index": i,
                "payload_bytes": len(result["payload"]),
                "frame_hash": result["frame_hash"],
                "verified": result["verified"],
                "mode": result["mode"],
            })

        assembled = reassemble_chunks(
            payloads,
            expected_stream_hash=stream_hash,
        )

        return {
            "data": assembled["data"],
            "stream_hash": assembled["stream_hash"],
            "verified": assembled["verified"],
            "chunks": total,
            "chunk_results": chunk_results,
        }

    async def unload(self):
        """Unload data and remove the overlay from the page."""
        self._ensure_injected()
        await self.page.evaluate("shotmodem.unload()")

    def _ensure_injected(self):
        if not self._injected:
            raise RuntimeError("Call inject() before using capture methods")


def _js_string(s: str) -> str:
    """Escape a Python string for safe embedding in JS source."""
    return (
        "'"
        + s.replace("\\", "\\\\").replace("'", "\\'").replace("\n", "\\n").replace("\r", "\\r")
        + "'"
    )


def _opts_to_js(opts: dict) -> str:
    """Convert Python kwargs to a JS object literal."""
    if not opts:
        return "{}"
    parts = []
    for k, v in opts.items():
        key = k.replace("_", "")  # compress -> compress
        if isinstance(v, bool):
            parts.append(f"{key}: {'true' if v else 'false'}")
        elif isinstance(v, (int, float)):
            parts.append(f"{key}: {v}")
        elif isinstance(v, str):
            parts.append(f"{key}: '{v}'")
    return "{" + ", ".join(parts) + "}"
