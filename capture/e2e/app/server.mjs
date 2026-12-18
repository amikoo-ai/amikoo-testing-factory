// The app the capture is tested on: one static page, no dependencies.
//   node server.mjs [port]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const page = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'index.html'));
const port = Number(process.argv[2] || process.env.PORT || 5199);
http
  .createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page);
  })
  .listen(port, '127.0.0.1', () => console.log(`demo gym app on http://127.0.0.1:${port}`));
