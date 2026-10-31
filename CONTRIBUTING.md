# Contributing to shotmodem

Thanks for your interest. Bug reports, fixes and new tests are welcome.

## Setup

```bash
git clone https://github.com/StephenGenusa/shotmodem.git
cd shotmodem
npm install
npm run setup:browsers
```

For the Python decoder:

```bash
python -m venv .venv
.venv/bin/pip install -r python/requirements.txt
.venv/bin/python -m playwright install chromium
```

## Running the tests

```bash
npm test             # unit tests: pure logic, no DOM, fast
npm run test:e2e     # Playwright browser tests (headed locally, headless when CI=1)
npm run test:python  # Python decoder + capture suites (starts the fixture server itself)
npm run test:all     # everything
```

`test:e2e` and `test:python` rebuild `dist/shotmodem.js` first.

## Guidelines

- **Write the test first.** Every behaviour change comes with a unit or e2e test that fails without it.
- **No retries for flaky tests.** A flaky test is a bug. Fix the cause rather than adding retries.
- **Keep the browser bundle dependency-free.** `dist/shotmodem.js` must stay a single pasteable
  file with no runtime dependencies.
- **Keep the decoders in step.** A change to the wire format must update `src/core/`, `src/decode.js`
  and `python/shotmodem_decode.py` together, with tests on both sides.
- **Update the docs.** Note user-facing changes under `[Unreleased]` in `CHANGELOG.md`, and run
  `npm run docs:screenshots` if the overlay UI changes.

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Make your change with tests.
3. Make sure `npm run test:all` passes.
4. Open a pull request describing what changed and why.
