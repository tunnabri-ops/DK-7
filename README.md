# DK-7

**Photo of a page in, clean scan out.** DK-7 restores phone photos of
documents: it flattens shadows and lighting gradients, measures and
corrects page skew, thresholds ink adaptively, removes speckle, and trims
the margins — the steps a scanner app does, as transparent pixel math you
can read, test, and embed.

No model, no network, no API keys, no dependencies. The same photo always
produces the same scan, and in the studio the image never leaves your
browser.

Inspired by [joshpuckett/papero-engine](https://github.com/joshpuckett/papero-engine).

## Quick start

Requires Node.js 18+. Nothing to install.

```bash
git clone https://github.com/tunnabri-ops/DK-7.git
cd DK-7

# See it work on a synthetic bad photo (shadow, speckle, 2.4° skew)
node src/cli.js demo
node src/cli.js demo --mode gray --out restored.png

# Your own image (PPM/PGM on the CLI; any photo in the studio)
node src/cli.js analyze page.pgm
node src/cli.js restore page.pgm scan.png --mode bw
node src/cli.js restore page.ppm scan.png --mode gray --no-crop
```

Or use the local studio — drop in a PNG/JPEG photo, tune the ink
sensitivity live, download the PNG:

```bash
node src/cli.js serve        # http://127.0.0.1:4183/
```

## How it works

1. **Flatten the lighting.** The paper background is estimated with a wide
   box blur (summed-area table, O(1) per pixel) and divided out, so a
   shadow gradient becomes uniform white while ink stays dark.
2. **Measure the skew.** A projection-profile search over ±6° finds the
   angle at which ink rows concentrate most — that is the page's skew,
   recovered to 0.1°. Ink is thinned by list position, never by a 2-D
   grid: a sampling lattice aliases with the row histogram and fakes a
   peak at exactly 0°.
3. **Deskew** with bilinear rotation on a white canvas.
4. **Threshold adaptively.** A pixel is ink when it is darker than its own
   neighbourhood's mean, so the dark corner of the page thresholds as
   cleanly as the bright one. Isolated specks are then removed.
5. **Auto-crop** to the ink bounding box (rows/columns need a few ink
   pixels to count, so one dust speck cannot hold the crop open), with a
   margin.

Modes: `bw` (strict black/white, smallest files, best for OCR), `gray`
(flattened + percentile contrast stretch, keeps anti-aliased edges), and
`soft` (lighting flattening only).

`analyze` reports before you commit: lighting unevenness, ink coverage,
skew angle and confidence, and plain-language issues ("uneven lighting or
shadow across the page", "page is skewed by about 2.4 degrees").

## Library

The core is one file, `src/scan.js`, and runs in Node and the browser
(`window.DK7`). Images are `{ width, height, data }` with RGBA bytes —
the same shape as canvas `ImageData`.

```js
const { restore, analyze } = require('./src/scan.js');

const { image, report } = restore(photo, { mode: 'bw' });
// report: { skewCorrectedDegrees, cropped, unevennessPct, inkCoveragePct, issues, ... }
console.log(analyze(photo));
```

Also exported: `toGray`, `boxBlur`, `flattenIllumination`, `otsu`,
`adaptiveThreshold`, `despeckle`, `contrastStretch`, `inkBounds`,
`estimateSkew`, `rotateGray`, and Netpbm (`parseNetpbm`/`toPGM`) IO.
`src/png.js` is a small grayscale PNG encoder built on Node's zlib.

## MCP server

For coding agents, over stdio — inline data only, nothing touches disk
or network:

```bash
node src/cli.js mcp
```

Tools: `dk7_analyze`, `dk7_restore` (returns the restored PGM as base64),
`dk7_skew`. Input images are base64 PPM/PGM. See [SKILL.md](SKILL.md).

## Tests

```bash
npm test
```

22 tests, including ground-truth checks: a synthetic page with a known
2.4° skew and shadow gradient must be measured back within 0.3°, the
`bw` output must be strictly two-level, and ink in the darkest corner
must survive thresholding while dark-corner paper stays paper.

## Limits, honestly

- **No perspective correction.** If the page was photographed at an angle
  (trapezoid page), DK-7 straightens rotation only; it does not detect
  page corners or unwarp. Shoot roughly straight-on.
- **Grayscale output.** Colour stamps, highlights, and red ink become
  shades of gray; `bw` mode may drop faint pencil.
- **CLI reads PPM/PGM only** (that is what keeps it dependency-free).
  PNG/JPEG photos go through the studio, where the browser decodes them.
- Skew search covers ±6°. A page rotated further needs a manual quarter
  turn first.
- The studio is API-tested locally; it has not been visually tested in a
  real browser yet.

## License

MIT — see [LICENSE](LICENSE).
