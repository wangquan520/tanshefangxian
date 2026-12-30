import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.V2_BROWSER_PORT ?? 8767);

const mime = new Map([
    ['.html', 'text/html; charset=utf-8'],
    ['.js', 'text/javascript; charset=utf-8'],
    ['.mjs', 'text/javascript; charset=utf-8'],
    ['.json', 'application/json; charset=utf-8'],
    ['.png', 'image/png'],
    ['.jpg', 'image/jpeg'],
    ['.jpeg', 'image/jpeg'],
    ['.gif', 'image/gif'],
    ['.svg', 'image/svg+xml'],
    ['.css', 'text/css; charset=utf-8'],
]);

function safePath(urlPath) {
    const decoded = decodeURIComponent(urlPath.split('?')[0]);
    const normalized = path.normalize(decoded).replace(/^([/\\])+/, '');
    const full = path.resolve(root, normalized);
    if (full !== root && !full.startsWith(root + path.sep)) return null;
    return full;
}

const server = http.createServer((req, res) => {
    const urlPath = req.url ?? '/';
    let filePath = safePath(urlPath);
    if (!filePath) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
    }

    if (urlPath === '/' || urlPath === '/browser-prototype' || urlPath === '/browser-prototype/') {
        filePath = path.join(root, 'browser-prototype', 'index.html');
    }

    fs.stat(filePath, (error, stat) => {
        if (error || !stat.isFile()) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Not found');
            return;
        }
        res.writeHead(200, {
            'Content-Type': mime.get(path.extname(filePath).toLowerCase()) ?? 'application/octet-stream',
            'Cache-Control': 'no-cache',
        });
        fs.createReadStream(filePath).pipe(res);
    });
});

server.on('error', (error) => {
    if (error && error.code === 'EADDRINUSE') {
        console.error(`Port ${port} is already in use. Set V2_BROWSER_PORT to another port, e.g. V2_BROWSER_PORT=8768 npm run serve:v2-browser`);
    } else {
        console.error(error);
    }
    process.exit(1);
});

server.listen(port, '127.0.0.1', () => {
    console.log(`V2 browser prototype: http://127.0.0.1:${port}/browser-prototype/`);
});
