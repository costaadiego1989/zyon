import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { brotliCompressSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const port = Number(process.argv[2] || 43829);
const types = { '.mjs': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.xml': 'application/xml', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.mp4': 'video/mp4' };

createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://127.0.0.1:${port}`), route = decodeURIComponent(url.pathname);
    if (route.endsWith('.html') || route !== '/' && route.endsWith('/')) {
      const target = route.endsWith('/index.html') ? route.slice(0, -10).replace(/\/$/, '') || '/' : route.replace(/\.html$|\/$/g, '');
      response.writeHead(308, { Location: target + url.search }); response.end(); return;
    }
    let file = path.resolve(root, '.' + route);
    if (path.relative(root, file).startsWith('..')) throw new Error('outside output');
    if ((await stat(file).catch(() => null))?.isDirectory()) file = path.join(file, 'index.html');
    else if (!path.extname(file)) file += '.html';
    let bytes = await readFile(file);
    const type = types[path.extname(file)] || 'application/octet-stream';
    const headers = { 'Content-Type': type, 'Cache-Control': /\.[a-f0-9]{12}\./.test(file) ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate' };
    if (route === '/pricing.md') headers.Link = '<https://www.zyon-payments.com.br/planos>; rel="canonical"';
    if (/text|javascript|json|xml|svg/.test(type) && request.headers['accept-encoding']?.includes('br')) { bytes = brotliCompressSync(bytes); headers['Content-Encoding'] = 'br'; }
    headers['Content-Length'] = bytes.length;
    response.writeHead(200, headers); response.end(request.method === 'HEAD' ? undefined : bytes);
  } catch { response.writeHead(404, { 'Content-Type': 'text/plain' }); response.end('Not found'); }
}).listen(port, '127.0.0.1', () => console.log(`Web preview: http://127.0.0.1:${port}`));
