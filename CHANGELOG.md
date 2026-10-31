# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-10-31

First public release.

### Added

- Browser library (`dist/shotmodem.js`), a single-file IIFE that can be pasted into a console or
  injected via CDP, encoding bytes as coloured pixel blocks on a full-viewport canvas.
- Presets `safe` (16-level, 2×2), `balanced` (256-level, 2×2) and `max`/`fast` (256-level, 1×1),
  plus fine-grained `configure()` options.
- `load`, `loadJSON` and `loadRecords` (CSV) loaders with gzip compression and chunking.
- Self-describing 8-byte frame header (sync word `0xDA7A`) for mode autodetection.
- SHA-256 integrity hashes per chunk and for the reassembled stream. A chunk hash covers the
  frame header plus payload (not the zero padding), so it verifies however tall the capture is.
- Decoders read only the blocks the declared payload occupies, so full-viewport screenshots
  that include the status bar decode and verify, in all three presets.
- Overlay UI with status bar and keyboard navigation; `selfCheck()` round-trip test.
- JavaScript decoder (`shotmodem/decode`) with `detectMode`, `decodeScreenshot` and `reassembleChunks`.
- Python decoder (`python/shotmodem_decode.py`, Pillow only) with CLI and library API.
- Python Playwright capture driver (`python/shotmodem_capture.py`).

[Unreleased]: https://github.com/StephenGenusa/shotmodem/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/StephenGenusa/shotmodem/releases/tag/v0.1.0
