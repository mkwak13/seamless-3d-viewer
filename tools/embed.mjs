// Embeds the sample files into dist-single/index.html, so the preview opens without a web server.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
const root = 'public/samples';
const type = { json: 'application/json', jpg: 'image/jpeg', png: 'image/png', bin: 'application/octet-stream' };
const files = {};
for (const f of readdirSync(root, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())) {
  const p = `${f.parentPath}/${f.name}`;
  files[p.slice(root.length + 1)] = `data:${type[p.split('.').pop()]};base64,${readFileSync(p, 'base64')}`;
}
const html = readFileSync('dist-single/index.html', 'utf8');
writeFileSync('dist-single/index.html', html.replace('<head>', () => `<head><script>window.__INLINE__=${JSON.stringify(files)}</script>`));
