'use strict';
/*
 * Generates a synthetic "bad phone photo of a page": text-like bars on
 * paper, a diagonal shadow gradient, speckle noise, and a 2.4-degree
 * skew. Used by `dk7 demo` and the tests, so restoration quality is
 * measurable against known ground truth.
 */
const { rotateGray } = require('../src/scan.js');

function makeSample(options) {
  const opts = options || {};
  const width = opts.width || 640;
  const height = opts.height || 800;
  const skew = opts.skew === undefined ? 2.4 : opts.skew;
  let seed = opts.seed || 42;
  const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

  // Clean page: title bar + paragraphs of word-like bars.
  const page = new Uint8ClampedArray(width * height).fill(255);
  const bar = (x, y, w, h, v) => {
    for (let yy = y; yy < Math.min(height, y + h); yy++) {
      for (let xx = x; xx < Math.min(width, x + w); xx++) page[yy * width + xx] = v;
    }
  };
  bar(70, 60, 300, 22, 30); // title
  let y = 130;
  while (y < height - 90) {
    let x = 70;
    const lineEnd = width - 70 - Math.floor(rand() * 120);
    while (x < lineEnd) {
      const word = 22 + Math.floor(rand() * 46);
      bar(x, y, Math.min(word, lineEnd - x), 9, 35);
      x += word + 12;
    }
    y += 30;
    if (rand() < 0.22) y += 26; // paragraph gap
  }

  // Bad lighting: diagonal gradient, paper from 255 down to ~120.
  const lit = new Uint8ClampedArray(width * height);
  for (let yy = 0; yy < height; yy++) {
    for (let xx = 0; xx < width; xx++) {
      const t = (xx / width) * 0.65 + (yy / height) * 0.35;
      const paper = 255 - t * 135;
      const v = page[yy * width + xx];
      lit[yy * width + xx] = Math.round(v === 255 ? paper : v + t * 55);
    }
  }
  // Speckle noise.
  for (let i = 0; i < width * height; i++) {
    if (rand() < 0.004) lit[i] = 90 + Math.floor(rand() * 80);
  }

  const skewed = skew === 0
    ? { width, height, data: lit }
    : rotateGray({ width, height, data: lit }, skew);

  const data = new Uint8ClampedArray(skewed.width * skewed.height * 4);
  for (let i = 0, j = 0; i < skewed.data.length; i++, j += 4) {
    data[j] = skewed.data[i]; data[j + 1] = skewed.data[i]; data[j + 2] = skewed.data[i]; data[j + 3] = 255;
  }
  return { width: skewed.width, height: skewed.height, data, groundTruthSkew: skew };
}

if (require.main === module) {
  const fs = require('node:fs');
  const { toPGM, toGray } = require('../src/scan.js');
  const sample = makeSample();
  fs.writeFileSync(process.argv[2] || 'sample.pgm', toPGM(toGray(sample)));
  console.log('wrote', process.argv[2] || 'sample.pgm', sample.width + 'x' + sample.height);
}

module.exports = { makeSample };
