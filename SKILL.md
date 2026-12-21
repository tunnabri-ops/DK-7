---
name: dk-7
description: Restore a photo of a document into a clean scan — flatten shadows, correct skew, adaptive threshold, auto-crop — and analyse page quality (lighting, ink coverage, skew) before OCR or archiving. Use when a user has a phone photo of a page, receipt, or form that needs cleaning up, or asks whether a scan is straight/legible. Zero dependencies, no network.
---

# DK-7

Photo of a page in, clean scan out. Deterministic pixel math, no model,
no uploads.

## When to use

- A document photo has shadows, a lighting gradient, or is slightly rotated.
- Preprocessing before OCR: `bw` mode output is strictly black/white.
- Checking scan quality: `analyze` reports unevenness, ink, and skew.

## How

CLI (PPM/PGM in, PNG/PGM out):

```bash
node src/cli.js analyze page.pgm
node src/cli.js restore page.pgm scan.png --mode bw     # or gray / soft
node src/cli.js serve                                    # studio for PNG/JPEG
```

Library (`src/scan.js`, Node or browser): images are
`{ width, height, data }` RGBA, same shape as canvas `ImageData`.

```js
const { restore, analyze } = require('./src/scan.js');
const { image, report } = restore(photo, { mode: 'bw' });
```

MCP stdio server (`node src/cli.js mcp`), inline base64 PPM/PGM only:
`dk7_analyze`, `dk7_restore`, `dk7_skew`.

## Limits

No perspective unwarping (rotation only, ±6°), grayscale output, CLI
reads PPM/PGM only — route PNG/JPEG through the studio. Faint pencil may
not survive `bw` mode; prefer `gray` for handwriting.
