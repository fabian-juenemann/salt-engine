// Run from the source tree or from node_modules/saltkit-webgl/examples/.
import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const names = ['quickstart', 'quickstart-clock'];
const canvasOnly = process.argv.includes('--canvas');
const output = canvasOnly ? 'salt-example-canvas' : 'salt-example';
const entry = name => fileURLToPath(new URL(name + '.js', import.meta.url));
// Three r187 publishes its ESM sources. In the Canvas-only variant, resolve
// bare Three imports consistently so the WebGL shader modules can fall away.
const canvasImports = {
  name: 'three-source',
  setup(builder) {
    const path = fileURLToPath(import.meta.resolve('three/src/Three.js'));
    builder.onResolve({ filter: /^three$/ }, () => ({ path }));
  }
};
const files = new Map();
for (const name of names) {
  files.set(name + '.html', await readFile(new URL(name + '.html', import.meta.url)));
}
files.set('NOTICE.txt', await readFile(new URL('../NOTICE.txt', import.meta.url)));
const bundle = await build({
  entryPoints: {
    quickstart: entry(canvasOnly ? 'quickstart-cpu' : 'quickstart'),
    'quickstart-clock': entry('quickstart-clock')
  },
  plugins: canvasOnly ? [canvasImports] : [],
  bundle: true, minify: true, treeShaking: true, target: 'es2022', format: 'esm',
  charset: 'utf8', write: false, outdir: output
});
for (const file of bundle.outputFiles) files.set(basename(file.path), file.contents);

if (process.argv.includes('--build')) {
  // Refuse to overwrite any existing folder, including an edited example.
  await mkdir(output);
  for (const [file, bytes] of files) await writeFile(join(output, file), bytes, { flag: 'wx' });
  console.log('Built ' + output + '/quickstart.html and ' + output + '/quickstart-clock.html');
} else {
  const server = createServer((request, response) => {
    const path = request.url.split('?')[0];
    const name = path === '/' ? 'quickstart.html' : path.slice(1);
    const bytes = files.get(name);
    if (!bytes || !['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(path === '/favicon.ico' ? 204 : 404).end();
      return;
    }
    const mime = name.endsWith('.html') ? 'text/html' : name.endsWith('.js') ? 'text/javascript' : 'text/plain';
    response.writeHead(200, {
      'Content-Type': mime + '; charset=utf-8', 'Content-Length': bytes.length,
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store'
    });
    response.end(request.method === 'HEAD' ? undefined : bytes);
  });
  server.listen(0, '127.0.0.1', () => {
    const base = 'http://127.0.0.1:' + server.address().port + '/';
    for (const name of names) console.log(base + name + '.html');
    console.log('Press Ctrl+C to stop.');
  });
}
