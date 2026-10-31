"""
shotmodem decoder — decode screenshots back to binary data.

Usage as library:
    from shotmodem_decode import decode_screenshot, detect_mode, reassemble_chunks

Usage as CLI:
    python shotmodem_decode.py screenshot1.png screenshot2.png -o output.bin
    python shotmodem_decode.py *.png --no-decompress -o raw.gz

Requires: Pillow (pip install Pillow)
"""

import gzip
import hashlib
import struct
import sys
from pathlib import Path

try:
    from PIL import Image
except ImportError:
    Image = None

HEADER_SIZE = 8
SYNC = (0xDA, 0x7A)
STEP = 17
DEFAULT_TOLERANCE = 8


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _dequantize(value: int, tolerance: int = DEFAULT_TOLERANCE) -> int:
    nibble = round(value / STEP)
    reconstructed = nibble * STEP
    if abs(value - reconstructed) > tolerance:
        raise ValueError(
            f"dequantize: value {value} is {abs(value - reconstructed)} away "
            f"from nearest level {reconstructed}, exceeds tolerance {tolerance}"
        )
    return nibble


def _read_blocks_from_pixels(
    pixels, width: int, cols: int, rows: int, block_size: int, count: int = None
) -> list:
    """Read RGB triplets from pixel data at block centers (the first `count` blocks)."""
    total = cols * rows if count is None else min(count, cols * rows)
    blocks = []
    for idx in range(total):
        col = idx % cols
        row = idx // cols
        cx = col * block_size + block_size // 2
        cy = row * block_size + block_size // 2
        r, g, b = pixels[cx, cy][:3]
        blocks.append((r, g, b))
    return blocks


def _blocks_to_frame_bytes_256(blocks: list) -> bytes:
    """256-level: each block's RGB channels are direct byte values."""
    out = bytearray(len(blocks) * 3)
    for i, (r, g, b) in enumerate(blocks):
        out[i * 3] = r
        out[i * 3 + 1] = g
        out[i * 3 + 2] = b
    return bytes(out)


def _blocks_to_frame_bytes_16(blocks: list, tolerance: int = DEFAULT_TOLERANCE) -> bytes:
    """16-level: dequantize each channel to a nibble, pack nibbles into bytes."""
    nibbles = []
    for r, g, b in blocks:
        nibbles.append(_dequantize(r, tolerance))
        nibbles.append(_dequantize(g, tolerance))
        nibbles.append(_dequantize(b, tolerance))
    byte_len = (len(nibbles) + 1) // 2
    out = bytearray(byte_len)
    for i in range(0, len(nibbles), 2):
        high = nibbles[i]
        low = nibbles[i + 1] if i + 1 < len(nibbles) else 0
        out[i // 2] = (high << 4) | low
    return bytes(out)


def _parse_frame(frame: bytes) -> tuple:
    """Parse a frame, return (payload, mode_dict)."""
    if len(frame) < HEADER_SIZE:
        raise ValueError(f"Frame too short ({len(frame)} bytes, need {HEADER_SIZE})")
    if frame[0] != SYNC[0] or frame[1] != SYNC[1]:
        raise ValueError(
            f"Invalid sync word: 0x{frame[0]:02x}{frame[1]:02x}, expected 0xDA7A"
        )
    block_size = frame[2]
    levels = 256 if frame[3] == 1 else 16
    payload_len = struct.unpack(">I", frame[4:8])[0]
    if HEADER_SIZE + payload_len > len(frame):
        raise ValueError(
            f"Declared payload length {payload_len} exceeds frame "
            f"({len(frame)} - {HEADER_SIZE} = {len(frame) - HEADER_SIZE} available)"
        )
    payload = frame[HEADER_SIZE : HEADER_SIZE + payload_len]
    mode = {"blockSize": block_size, "levels": levels}
    return payload, mode


def detect_mode(
    pixels, width: int, height: int
) -> dict | None:
    """
    Autodetect encoding mode from raw pixel data.

    Tries blockSize 1, 2, 3 at 256-level, then 16-level at 2, 3.
    Returns {"blockSize": int, "levels": int, "cols": int, "rows": int} or None.
    """
    # Try 256-level first (direct byte values in pixels)
    for bs in (1, 2, 3):
        cols = width // bs
        rows = height // bs
        if cols < 3 or rows < 1:
            continue
        first_bytes = bytearray(9)
        for i in range(3):
            col = i % cols
            row = i // cols
            cx = col * bs + bs // 2
            cy = row * bs + bs // 2
            r, g, b = pixels[cx, cy][:3]
            first_bytes[i * 3] = r
            first_bytes[i * 3 + 1] = g
            first_bytes[i * 3 + 2] = b
        if first_bytes[0] == SYNC[0] and first_bytes[1] == SYNC[1]:
            header_bs = first_bytes[2]
            header_levels = 256 if first_bytes[3] == 1 else 16
            if header_bs == bs:
                return {"blockSize": bs, "levels": header_levels, "cols": cols, "rows": rows}

    # Try 16-level (dequantize nibbles, check sync)
    for bs in (2, 3):
        cols = width // bs
        rows = height // bs
        if cols < 3 or rows < 1:
            continue
        try:
            nibbles = []
            for i in range(3):
                col = i % cols
                row = i // cols
                cx = col * bs + bs // 2
                cy = row * bs + bs // 2
                r, g, b = pixels[cx, cy][:3]
                nibbles.append(_dequantize(r, DEFAULT_TOLERANCE))
                nibbles.append(_dequantize(g, DEFAULT_TOLERANCE))
                nibbles.append(_dequantize(b, DEFAULT_TOLERANCE))
            byte0 = (nibbles[0] << 4) | nibbles[1]
            byte1 = (nibbles[2] << 4) | nibbles[3]
            if byte0 == SYNC[0] and byte1 == SYNC[1]:
                byte2 = (nibbles[4] << 4) | nibbles[5]
                byte3 = (nibbles[6] << 4) | nibbles[7]
                if byte2 == bs:
                    return {
                        "blockSize": bs,
                        "levels": 256 if byte3 == 1 else 16,
                        "cols": cols,
                        "rows": rows,
                    }
        except ValueError:
            continue

    return None


def decode_screenshot(
    image_path: str | Path = None,
    *,
    pixels=None,
    width: int = None,
    height: int = None,
    cols: int = None,
    rows: int = None,
    block_size: int = None,
    levels: int = None,
    tolerance: int = DEFAULT_TOLERANCE,
    expected_hash: str = None,
) -> dict:
    """
    Decode a single screenshot into a chunk payload.

    Provide either `image_path` (a PNG file) or `pixels`/`width`/`height`
    (a Pillow pixel access object and dimensions).

    If cols/rows/block_size/levels are omitted, the mode is autodetected
    from the pixel data.

    Returns:
        {
            "payload": bytes,
            "frame_hash": str,     # SHA-256 of header + payload (matches JS chunkHash)
            "verified": bool|None, # True/False if expected_hash given, else None
            "mode": {"blockSize": int, "levels": int},
        }
    """
    if image_path is not None:
        if Image is None:
            raise ImportError("Pillow is required: pip install Pillow")
        img = Image.open(image_path)
        fmt = (img.format or "").upper()
        if fmt in ("JPEG", "JPG", "WEBP"):
            import warnings
            warnings.warn(
                f"Image format is {fmt}, which uses lossy compression. "
                f"Data corruption is likely at 256-level mode. Use PNG for lossless capture.",
                stacklevel=2,
            )
        img = img.convert("RGB")
        pixels = img.load()
        width, height = img.size

    if pixels is None or width is None or height is None:
        raise ValueError("Provide image_path or pixels/width/height")

    if cols is None or rows is None or block_size is None or levels is None:
        mode = detect_mode(pixels, width, height)
        if mode is None:
            raise ValueError("Could not autodetect encoding mode from pixel data")
        cols = mode["cols"]
        rows = mode["rows"]
        block_size = mode["blockSize"]
        levels = mode["levels"]

    # Read the header first, then only the blocks the declared payload occupies.
    # Anything below the frame (zero padding, or a status bar when the capture
    # is taller than the grid) is never decoded or hashed.
    def read(byte_count: int) -> bytes:
        count = -(-byte_count // 3) if levels == 256 else -(-byte_count * 2 // 3)
        blocks = _read_blocks_from_pixels(pixels, width, cols, rows, block_size, count)
        if levels == 256:
            data = _blocks_to_frame_bytes_256(blocks)
        else:
            data = _blocks_to_frame_bytes_16(blocks, tolerance)
        return data[:byte_count]

    header = read(HEADER_SIZE)
    if len(header) < HEADER_SIZE:
        raise ValueError(f"Frame too short ({len(header)} bytes, need {HEADER_SIZE})")
    payload_len = struct.unpack(">I", header[4:8])[0]
    frame_bytes = read(HEADER_SIZE + payload_len)

    payload, frame_mode = _parse_frame(frame_bytes)
    frame_hash = sha256(frame_bytes)

    verified = None
    if expected_hash is not None:
        verified = frame_hash == expected_hash

    return {
        "payload": payload,
        "frame_hash": frame_hash,
        "verified": verified,
        "mode": frame_mode,
    }


def reassemble_chunks(
    payloads: list,
    *,
    compressed: bool = True,
    expected_stream_hash: str = None,
) -> dict:
    """
    Reassemble ordered chunk payloads into the original data.

    Returns:
        {
            "data": bytes,
            "stream_hash": str,    # SHA-256 of the concatenated (compressed) stream
            "verified": bool|None,
        }
    """
    stream = b"".join(payloads)
    stream_hash = sha256(stream)

    verified = None
    if expected_stream_hash is not None:
        verified = stream_hash == expected_stream_hash

    data = gzip.decompress(stream) if compressed else stream
    return {"data": data, "stream_hash": stream_hash, "verified": verified}


def decode_files(
    paths: list,
    *,
    compressed: bool = True,
    expected_stream_hash: str = None,
) -> dict:
    """
    Decode a list of screenshot files (in chunk order) into the original data.

    Returns the same dict as reassemble_chunks, plus "chunk_count".
    """
    payloads = []
    for p in paths:
        result = decode_screenshot(p)
        payloads.append(result["payload"])
        mode = result["mode"]
        print(
            f"  [{len(payloads)}] {Path(p).name}: "
            f"{len(result['payload'])} bytes, "
            f"{mode['levels']}-level {mode['blockSize']}x{mode['blockSize']}px",
            file=sys.stderr,
        )

    result = reassemble_chunks(
        payloads,
        compressed=compressed,
        expected_stream_hash=expected_stream_hash,
    )
    result["chunk_count"] = len(payloads)
    return result


def main():
    import argparse

    parser = argparse.ArgumentParser(
        description="Decode shotmodem screenshots back to binary data."
    )
    parser.add_argument("files", nargs="+", help="PNG screenshot files in chunk order")
    parser.add_argument("-o", "--output", required=True, help="Output file path")
    parser.add_argument(
        "--no-decompress",
        action="store_true",
        help="Skip gzip decompression (output raw compressed stream)",
    )
    parser.add_argument(
        "--stream-hash",
        help="Expected SHA-256 of the compressed stream (for verification)",
    )
    args = parser.parse_args()

    if Image is None:
        print("Error: Pillow is required. Install with: pip install Pillow", file=sys.stderr)
        sys.exit(1)

    result = decode_files(
        args.files,
        compressed=not args.no_decompress,
        expected_stream_hash=args.stream_hash,
    )

    out_path = Path(args.output)
    out_path.write_bytes(result["data"])

    print(f"\n  Decoded {result['chunk_count']} chunks", file=sys.stderr)
    print(f"  Stream hash: {result['stream_hash']}", file=sys.stderr)
    if result["verified"] is not None:
        status = "PASS" if result["verified"] else "FAIL"
        print(f"  Hash verification: {status}", file=sys.stderr)
    print(f"  Output: {out_path} ({len(result['data'])} bytes)", file=sys.stderr)


if __name__ == "__main__":
    main()
