#!/usr/bin/env node
'use strict';
/*
 * DK-7 CLI.
 *   dk7 demo [--mode bw|gray|soft] [--out file.png]
 *   dk7 analyze <in.ppm|in.pgm> [--json]
 *   dk7 restore <in.ppm|in.pgm> <out.png|out.pgm> [--mode ...] [--no-deskew] [--no-crop] [--offset N]
 *   dk7 serve [--port N]
 *   dk7 mcp
 */
const fs = require('node:fs');
const scan = require('./scan.js');
const { encodeGrayPNG } = require('./png.js');

function flag(args, name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
}

function printReport(title, report) {
  console.log(title);
  for (const [key, value] of Object.entries(report)) {
    console.log('  ' + key + ': ' + (Array.isArray(value) ? value.join(' x ') : JSON.stringify(value)));
  }
}

function writeImage(image, outPath) {
  const gray = scan.toGray(image);
  if (/\.png$/i.test(outPath)) fs.writeFileSync(outPath, encodeGrayPNG(gray));
  else if (/\.pgm$/i.test(outPath)) fs.writeFileSync(outPath, scan.toPGM(gray));
  else throw new Error('output must end in .png or .pgm');
}

function main(argv) {
  const [command, ...args] = argv;
  if (command === 'demo') {
    const { makeSample } = require('../examples/make-sample.js');
    const sample = makeSample();
    const mode = flag(args, '--mode', 'bw');
    console.log('Synthetic bad photo: ' + sample.width + 'x' + sample.height +
      ', shadow gradient, speckle, skewed ' + sample.groundTruthSkew + ' degrees.');
    printReport('Analysis:', scan.analyze(sample));
    const { image, report } = scan.restore(sample, { mode });
    printReport('Restored (' + mode + '):', report);
    const out = flag(args, '--out', null);
    if (out) { writeImage(image, out); console.log('Wrote ' + out); }
    return 0;
  }
  if (command === 'analyze') {
    const img = scan.parseNetpbm(fs.readFileSync(args[0]));
    const report = scan.analyze(img);
    if (args.includes('--json')) console.log(JSON.stringify(report, null, 2));
    else printReport(args[0] + ':', report);
    return 0;
  }
  if (command === 'restore') {
    const [input, output] = args;
    if (!input || !output) throw new Error('usage: dk7 restore <in.ppm|in.pgm> <out.png|out.pgm>');
    const img = scan.parseNetpbm(fs.readFileSync(input));
    const { image, report } = scan.restore(img, {
      mode: flag(args, '--mode', 'bw'),
      deskew: !args.includes('--no-deskew'),
      crop: !args.includes('--no-crop'),
      offset: args.includes('--offset') ? Number(flag(args, '--offset')) : undefined,
    });
    writeImage(image, output);
    printReport('Restored ' + input + ' -> ' + output + ':', report);
    return 0;
  }
  if (command === 'serve') {
    require('./server.js').serve(Number(flag(args, '--port', '4183')));
    return 0;
  }
  if (command === 'mcp') {
    require('./mcp.js').run();
    return 0;
  }
  console.log('DK-7 — photo of a page in, clean scan out.\n' +
    '  dk7 demo [--mode bw|gray|soft] [--out file.png]\n' +
    '  dk7 analyze <in.ppm|in.pgm> [--json]\n' +
    '  dk7 restore <in.ppm|in.pgm> <out.png|out.pgm> [--mode bw|gray|soft] [--no-deskew] [--no-crop]\n' +
    '  dk7 serve [--port 4183]     local studio for PNG/JPEG photos\n' +
    '  dk7 mcp                     MCP stdio server');
  return command === undefined || command === '--help' ? 0 : 1;
}

if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (err) { console.error('dk7: ' + err.message); process.exitCode = 1; }
}

module.exports = { main };
