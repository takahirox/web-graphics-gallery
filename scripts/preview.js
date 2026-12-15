import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const prefix = '/web-graphics-gallery/';
const types = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.wgsl': 'text/plain',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

export async function preview(port = 0) {
  const server = createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    const file = resolve(
      'dist',
      pathname.slice(prefix.length) + (pathname.endsWith('/') ? 'index.html' : ''),
    );
    if (pathname.startsWith(prefix) && file.startsWith(resolve('dist') + sep)) {
      try {
        const data = await readFile(file);
        res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' });
        return res.end(data);
      } catch {
        /* missing resource */
      }
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}${prefix}` };
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) console.log((await preview(8080)).url);
