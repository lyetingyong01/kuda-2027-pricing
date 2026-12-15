// 本地开发用的独立文件存储。生产函数不导入此文件。
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { handle } from './http.js';

const directory = new URL('../.local/', import.meta.url);
mkdirSync(directory, { recursive: true, mode: 0o700 });
const file = new URL('test-state.json', directory);
const db = {
  read() {
    try { return JSON.parse(readFileSync(file, 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  },
  write(state, etag) {
    if (this.read()?.etag !== etag) throw Object.assign(new Error(), { code: 'CONFLICT' });
    const tmp = new URL('state.tmp', directory);
    writeFileSync(tmp, JSON.stringify({ etag: randomUUID(), state }), { mode: 0o600 });
    renameSync(tmp, file);
  }
};
const port = Number(process.env.PORT || 3100);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
createServer(async (req, res) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname;
  for (const h of config.headers[0].headers) res.setHeader(h.key, h.value);
  if (path === '/api/admin' || path === '/api/prices') return handle(req, res, path.slice(5), () => db, false);
  const asset = path === '/' ? '/index.html' : path === '/admin' ? '/admin.html' : path;
  if (/^\/[\w-]+\.(?:html|js|svg|css)$/.test(asset)) {
    try {
      const data = readFileSync(new URL('../public' + asset, import.meta.url));
      res.setHeader('Content-Type', types[extname(asset)] + '; charset=utf-8');
      res.end(data);
      return;
    } catch {}
  }
  res.writeHead(404).end();
}).listen(port, '127.0.0.1', () => console.log('本机测试服务已就绪', port));
