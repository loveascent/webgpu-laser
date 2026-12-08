// Statischer Server ohne Pakete (nur 127.0.0.1, nur Dateien aus diesem Ordner). Chrome lädt ES-Module und Shader nicht von file://.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const WURZEL = normalize(fileURLToPath(new URL('.', import.meta.url)));
const PORT = Number(process.env.PORT ?? 5330);
const ART = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wgsl': 'text/plain', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.md': 'text/plain' };
createServer(async (req, res) => {
  try {
    let pfad = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (pfad.endsWith('/')) pfad += 'index.html';
    const datei = normalize(join(WURZEL, pfad));
    if (!datei.startsWith(WURZEL) || datei.split(sep).includes('.git')) throw new Error('verboten');
    const inhalt = await readFile(datei);
    res.writeHead(200, { 'content-type': (ART[extname(datei)] ?? 'application/octet-stream') + '; charset=utf-8', 'cache-control': 'no-store' });
    res.end(inhalt);
  } catch { res.writeHead(404); res.end('nicht gefunden'); }
}).listen(PORT, '127.0.0.1', () => console.log(`Laser: http://127.0.0.1:${PORT}/`));
