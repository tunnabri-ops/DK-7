'use strict';
/*
 * MCP stdio server (JSON-RPC, newline-delimited). Three tools, all
 * inline-data only: nothing is read from or written to disk, and no
 * network is touched.
 */
const readline = require('node:readline');
const scan = require('./scan.js');

const TOOLS = [
  {
    name: 'dk7_analyze',
    description: 'Analyse a document photo (base64 PPM/PGM): lighting unevenness, ink coverage, skew angle, and plain-language issues.',
    inputSchema: { type: 'object', properties: { image_base64: { type: 'string' } }, required: ['image_base64'] },
  },
  {
    name: 'dk7_restore',
    description: 'Restore a document photo (base64 PPM/PGM): flatten lighting, deskew, threshold, auto-crop. Returns a report and the restored image as base64 PGM.',
    inputSchema: {
      type: 'object',
      properties: {
        image_base64: { type: 'string' },
        mode: { type: 'string', enum: ['bw', 'gray', 'soft'] },
        deskew: { type: 'boolean' },
        crop: { type: 'boolean' },
      },
      required: ['image_base64'],
    },
  },
  {
    name: 'dk7_skew',
    description: 'Estimate the skew angle (degrees) of a document photo given as base64 PPM/PGM.',
    inputSchema: { type: 'object', properties: { image_base64: { type: 'string' } }, required: ['image_base64'] },
  },
];

function decode(args) {
  if (!args || typeof args.image_base64 !== 'string') throw new Error('image_base64 is required');
  return scan.parseNetpbm(Buffer.from(args.image_base64, 'base64'));
}

function callTool(name, args) {
  if (name === 'dk7_analyze') return scan.analyze(decode(args));
  if (name === 'dk7_skew') {
    const img = decode(args);
    const binary = scan.adaptiveThreshold(scan.flattenIllumination(scan.toGray(img)));
    return scan.estimateSkew(binary);
  }
  if (name === 'dk7_restore') {
    const { image, report } = scan.restore(decode(args), {
      mode: args.mode, deskew: args.deskew, crop: args.crop,
    });
    return { report, image_pgm_base64: Buffer.from(scan.toPGM(scan.toGray(image))).toString('base64') };
  }
  throw new Error('unknown tool: ' + name);
}

function run() {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\n');
    const fail = (message) => process.stdout.write(JSON.stringify({
      jsonrpc: '2.0', id: msg.id, error: { code: -32000, message },
    }) + '\n');
    try {
      if (msg.method === 'initialize') {
        reply({
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'dk7', version: '1.0.0' },
        });
      } else if (msg.method === 'tools/list') {
        reply({ tools: TOOLS });
      } else if (msg.method === 'tools/call') {
        const result = callTool(msg.params.name, msg.params.arguments || {});
        reply({ content: [{ type: 'text', text: JSON.stringify(result) }] });
      } else if (msg.id !== undefined) {
        fail('unknown method: ' + msg.method);
      }
    } catch (err) {
      if (msg.id !== undefined) fail(err.message);
    }
  });
}

module.exports = { run, TOOLS, callTool };
