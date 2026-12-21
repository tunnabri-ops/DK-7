'use strict';
/* Local studio server. Binds 127.0.0.1 only; images never leave the machine. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

function serve(port) {
  const root = path.join(__dirname, '..');
  const files = {
    '/': ['studio/index.html', 'text/html; charset=utf-8'],
    '/index.html': ['studio/index.html', 'text/html; charset=utf-8'],
    '/scan.js': ['src/scan.js', 'text/javascript; charset=utf-8'],
  };
  const server = http.createServer((req, res) => {
    const entry = files[req.url.split('?')[0]];
    if (!entry) { res.writeHead(404); res.end('not found'); return; }
    fs.readFile(path.join(root, entry[0]), (err, body) => {
      if (err) { res.writeHead(500); res.end('read error'); return; }
      res.writeHead(200, { 'Content-Type': entry[1], 'Cache-Control': 'no-store' });
      res.end(body);
    });
  });
  server.listen(port || 4183, '127.0.0.1', () => {
    console.log('DK-7 studio at http://127.0.0.1:' + (port || 4183) + '/  (Ctrl+C to stop)');
  });
  return server;
}

module.exports = { serve };
