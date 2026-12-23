// Makes the package with the page's code in Node, from a disc image, an extracted folder or the folder of a
// Games on Demand container.
// Usage: node test/package_node.mjs <game .iso | game folder> <output .zip>
import fs from 'node:fs';
import path from 'node:path';
import { listIsoFiles } from '../lib/iso.js';
import { listFolderGame } from '../lib/god.js';
import { createPackage } from '../lib/installer.js';

const [gamePath, output] = process.argv.slice(2);
if (!gamePath || !output || process.argv.length !== 4) {
  console.error('Usage: node test/package_node.mjs <game .iso | game folder> <output .zip>');
  process.exit(1);
}

const release = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'release');
const openFds = [];

function openSource(fullPath, relPath) {
  const fd = fs.openSync(fullPath, 'r');
  openFds.push(fd);
  return {
    path: relPath,
    size: fs.fstatSync(fd).size,
    read: async (offset, length) => {
      const b = Buffer.alloc(length);
      fs.readSync(fd, b, 0, length, offset);
      return new Uint8Array(b.buffer, b.byteOffset, length);
    },
  };
}

function walk(dir, prefix = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    return e.isDirectory() ? walk(path.join(dir, e.name), rel) : [openSource(path.join(dir, e.name), rel)];
  });
}

let gameFiles;
if (fs.statSync(gamePath).isDirectory()) {
  gameFiles = await listFolderGame(walk(gamePath));
} else {
  const image = openSource(gamePath, path.basename(gamePath));
  gameFiles = await listIsoFiles({
    size: image.size,
    slice: (start, end) => ({ arrayBuffer: async () => (await image.read(start, end - start)).slice().buffer }),
  });
}

const manifest = JSON.parse(fs.readFileSync(path.join(release, 'manifest.json'), 'utf8'));
const out = fs.openSync(output, 'w');
const sink = { write: async (bytes) => void fs.writeSync(out, bytes), close: async () => fs.closeSync(out) };
const started = Date.now();
const log = (t) => console.log(`${((Date.now() - started) / 1000).toFixed(0).padStart(5)} s  ${t}`);
let size = 0;

try {
  const result = await createPackage(gameFiles, manifest, sink, log, () => {}, (s) => (size = s));
  const written = fs.statSync(output).size;
  log(
    `${result.filename}: ${result.files} game files, ${written} bytes ` +
      `(announced ${size}, ${written === size ? 'same' : 'DIFFERENT'})`
  );
} finally {
  for (const fd of openFds) {
    try {
      fs.closeSync(fd);
    } catch {}
  }
}
