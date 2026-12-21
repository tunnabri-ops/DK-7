'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const scan = require('../src/scan.js');
const { encodeGrayPNG } = require('../src/png.js');
const { makeSample } = require('../examples/make-sample.js');

function imageFromGray(width, height, fn) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const j = (y * width + x) * 4;
      const v = fn(x, y);
      data[j] = v; data[j + 1] = v; data[j + 2] = v; data[j + 3] = 255;
    }
  }
  return { width, height, data };
}

test('toGray uses luma weights', () => {
  const img = { width: 3, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]) };
  assert.deepEqual([...scan.toGray(img).data], [76, 150, 29]);
});

test('boxBlur averages a neighbourhood and keeps flat areas flat', () => {
  const gray = { width: 5, height: 5, data: new Uint8ClampedArray(25).fill(200) };
  gray.data[12] = 0;
  const blurred = scan.boxBlur(gray, 1);
  assert.equal(blurred.data[0], 200);
  assert.ok(blurred.data[12] > 150 && blurred.data[12] < 200);
});

test('flattenIllumination removes a shadow gradient but keeps ink dark', () => {
  const img = imageFromGray(200, 100, (x, y) => {
    const paper = 255 - (x / 200) * 130;
    const ink = y > 45 && y < 55 && x > 20 && x < 180;
    return ink ? 40 : paper;
  });
  const flat = scan.flattenIllumination(scan.toGray(img));
  const leftPaper = flat.data[10 * 200 + 10];
  const rightPaper = flat.data[10 * 200 + 190];
  assert.ok(leftPaper > 235 && rightPaper > 235, `paper ${leftPaper}/${rightPaper}`);
  assert.ok(flat.data[50 * 200 + 100] < 110, 'ink stays dark');
});

test('otsu finds a threshold between ink and paper', () => {
  const gray = { width: 100, height: 10, data: new Uint8ClampedArray(1000) };
  gray.data.fill(230, 0, 800); gray.data.fill(30, 800);
  const { threshold, plane } = scan.otsu(gray);
  assert.ok(threshold >= 30 && threshold < 230);
  assert.equal(plane.data[0], 255);
  assert.equal(plane.data[999], 0);
});

test('adaptiveThreshold keeps ink under a gradient that defeats a global cut', () => {
  const img = imageFromGray(200, 100, (x, y) => {
    const paper = 255 - (x / 200) * 140;
    const ink = y > 45 && y < 55;
    return ink ? paper - 90 : paper;
  });
  const binary = scan.adaptiveThreshold(scan.toGray(img));
  assert.equal(binary.data[50 * 200 + 190], 0, 'ink in the dark corner is still ink');
  assert.equal(binary.data[10 * 200 + 190], 255, 'dark-corner paper is still paper');
});

test('despeckle removes isolated specks, keeps strokes', () => {
  const binary = { width: 20, height: 20, data: new Uint8ClampedArray(400).fill(255) };
  binary.data[2 * 20 + 2] = 0; // speck
  for (let x = 5; x < 15; x++) binary.data[10 * 20 + x] = 0; // stroke
  const clean = scan.despeckle(binary);
  assert.equal(clean.data[2 * 20 + 2], 255);
  assert.equal(clean.data[10 * 20 + 10], 0);
});

test('contrastStretch expands a washed-out range', () => {
  const gray = { width: 100, height: 1, data: new Uint8ClampedArray(100) };
  for (let i = 0; i < 100; i++) gray.data[i] = 100 + i;
  const out = scan.contrastStretch(gray, 0, 1);
  assert.equal(out.data[0], 0);
  assert.equal(out.data[99], 255);
});

test('inkBounds and cropGray trim margins', () => {
  const binary = { width: 50, height: 40, data: new Uint8ClampedArray(2000).fill(255) };
  binary.data[10 * 50 + 20] = 0; binary.data[30 * 50 + 40] = 0;
  const bounds = scan.inkBounds(binary, 5);
  assert.deepEqual(bounds, { x: 15, y: 5, width: 31, height: 31 });
  const cropped = scan.cropGray(binary, bounds);
  assert.equal(cropped.width, 31);
  assert.equal(scan.inkBounds({ width: 4, height: 4, data: new Uint8ClampedArray(16).fill(255) }), null);
});

test('estimateSkew recovers a known skew within 0.3 degrees', () => {
  const sample = makeSample({ skew: 2.4 });
  const binary = scan.adaptiveThreshold(scan.flattenIllumination(scan.toGray(sample)));
  const { angle } = scan.estimateSkew(binary);
  assert.ok(Math.abs(angle - 2.4) <= 0.3, `estimated ${angle}`);
});

test('estimateSkew recovers a negative skew', () => {
  const sample = makeSample({ skew: -3.1 });
  const binary = scan.adaptiveThreshold(scan.flattenIllumination(scan.toGray(sample)));
  const { angle } = scan.estimateSkew(binary);
  assert.ok(Math.abs(angle + 3.1) <= 0.3, `estimated ${angle}`);
});

test('estimateSkew on a blank page reports zero, no crash', () => {
  const binary = { width: 100, height: 100, data: new Uint8ClampedArray(10000).fill(255) };
  assert.equal(scan.estimateSkew(binary).angle, 0);
});

test('rotateGray by 0 keeps pixels; by 90 swaps dimensions', () => {
  const gray = { width: 40, height: 20, data: new Uint8ClampedArray(800).fill(180) };
  gray.data[5 * 40 + 5] = 0;
  const same = scan.rotateGray(gray, 0);
  assert.equal(same.width, 40);
  assert.equal(same.data[5 * 40 + 5], 0);
  const turned = scan.rotateGray(gray, 90);
  assert.equal(turned.width, 20);
  assert.equal(turned.height, 40);
});

test('analyze flags shadow, skew, and ink on the sample', () => {
  const report = scan.analyze(makeSample());
  assert.ok(report.unevennessPct > 25, JSON.stringify(report));
  assert.ok(Math.abs(report.skewDegrees - 2.4) <= 0.3);
  assert.ok(report.inkCoveragePct > 2 && report.inkCoveragePct < 40);
  assert.ok(report.issues.length >= 2);
});

test('restore bw: deskews, crops, and yields clean black on white', () => {
  const sample = makeSample();
  const { image, report } = scan.restore(sample, { mode: 'bw' });
  assert.ok(Math.abs(report.skewCorrectedDegrees - 2.4) <= 0.3);
  assert.ok(report.cropped, 'margins trimmed');
  let black = 0, white = 0, grey = 0;
  for (let j = 0; j < image.data.length; j += 4) {
    if (image.data[j] === 0) black++;
    else if (image.data[j] === 255) white++;
    else grey++;
  }
  assert.equal(grey, 0, 'bw output is strictly two-level');
  assert.ok(black > 1000 && white > black, `black ${black} white ${white}`);
});

test('restore gray keeps anti-aliased grey levels', () => {
  const { image } = scan.restore(makeSample(), { mode: 'gray' });
  const levels = new Set();
  for (let j = 0; j < image.data.length; j += 4) levels.add(image.data[j]);
  assert.ok(levels.size > 20, `levels ${levels.size}`);
});

test('restore honours deskew/crop opt-outs and rejects bad modes', () => {
  const { report } = scan.restore(makeSample(), { deskew: false, crop: false });
  assert.equal(report.skewCorrectedDegrees, 0);
  assert.equal(report.cropped, null);
  assert.throws(() => scan.restore(makeSample(), { mode: 'sepia' }), /mode must be/);
});

test('Netpbm round-trip: PGM out, parse back identical', () => {
  const gray = scan.toGray(makeSample({ width: 120, height: 90 }));
  const parsed = scan.parseNetpbm(scan.toPGM(gray));
  assert.equal(parsed.width, gray.width);
  assert.equal(parsed.height, gray.height);
  assert.deepEqual([...scan.toGray(parsed).data], [...gray.data]);
});

test('parseNetpbm reads ASCII PPM with comments and scales maxval', () => {
  const text = 'P3\n# a comment\n2 1\n100\n100 0 0  0 50 100\n';
  const img = scan.parseNetpbm(Buffer.from(text));
  assert.deepEqual([...img.data], [255, 0, 0, 255, 0, 128, 255, 255]);
});

test('parseNetpbm rejects PNG/JPEG with a pointer to the studio', () => {
  assert.throws(() => scan.parseNetpbm(Buffer.from([137, 80, 78, 71])), /studio/);
});

test('PNG encoder emits a valid signature, IHDR, and IEND', () => {
  const png = encodeGrayPNG({ width: 4, height: 3, data: new Uint8ClampedArray(12).fill(128) });
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.readUInt32BE(16), 4);
  assert.equal(png.readUInt32BE(20), 3);
  assert.equal(png.subarray(png.length - 8, png.length - 4).toString('ascii'), 'IEND');
});

test('MCP tools analyse and restore inline data', () => {
  const { callTool, TOOLS } = require('../src/mcp.js');
  assert.equal(TOOLS.length, 3);
  const pgm = Buffer.from(scan.toPGM(scan.toGray(makeSample({ width: 320, height: 400 })))).toString('base64');
  const analysis = callTool('dk7_analyze', { image_base64: pgm });
  assert.ok(analysis.inkCoveragePct > 0);
  const restored = callTool('dk7_restore', { image_base64: pgm, mode: 'bw' });
  const back = scan.parseNetpbm(Buffer.from(restored.image_pgm_base64, 'base64'));
  assert.ok(back.width > 0 && back.height > 0);
  assert.throws(() => callTool('nope', {}), /unknown tool/);
});

test('studio server serves the page and the core script, 404s the rest', async () => {
  const { serve } = require('../src/server.js');
  const server = serve(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const port = server.address().port;
  try {
    const page = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /DK-7/);
    const core = await fetch(`http://127.0.0.1:${port}/scan.js`);
    assert.match(await core.text(), /window\.DK7/);
    const missing = await fetch(`http://127.0.0.1:${port}/../package.json`);
    assert.equal(missing.status, 404);
  } finally {
    server.close();
  }
});
