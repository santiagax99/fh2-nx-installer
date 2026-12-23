// Small made-up inputs for the tests: a default.xex header, a disc image and a Games on Demand data file.
// No game data. The file runs in Node and in a browser.

export function randomBytes(length, seed) {
  const out = new Uint8Array(length);
  let x = seed;
  for (let i = 0; i < length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    out[i] = x >>> 16;
  }
  return out;
}

function concat(pieces) {
  const out = new Uint8Array(pieces.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const p of pieces) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// The start of an XEX2 file with only the execution info.
export function buildSyntheticXex({ mediaId = 0x15e4fa3d, titleId = 0x4d530aa4, version = 6, baseVersion = 6 } = {}) {
  const buf = new Uint8Array(0x100);
  buf.set(new TextEncoder().encode('XEX2'), 0);
  const dv = new DataView(buf.buffer);
  dv.setUint32(0x14, 1, false); // optional header count
  dv.setUint32(0x18, 0x00040006, false); // execution info key
  dv.setUint32(0x1c, 0x60, false); // execution info offset
  dv.setUint32(0x60, mediaId, false);
  dv.setUint32(0x64, version, false);
  dv.setUint32(0x68, baseVersion, false);
  dv.setUint32(0x6c, titleId, false);
  return buf;
}

// An XDVDFS image (file system at offset 0) with these files: [{ path, bytes }].
export function buildSyntheticIso(files) {
  const SECTOR = 2048;
  const pieces = [];
  let next = 33;
  const place = (bytes) => {
    const sector = next;
    const padded = new Uint8Array(Math.max(1, Math.ceil(bytes.length / SECTOR)) * SECTOR);
    padded.set(bytes);
    pieces.push(padded);
    next += padded.length / SECTOR;
    return sector;
  };
  const tree = new Map();
  for (const { path, bytes } of files) {
    const names = path.split('/');
    let dir = tree;
    for (const name of names.slice(0, -1)) {
      if (!dir.has(name)) dir.set(name, new Map());
      dir = dir.get(name);
    }
    dir.set(names[names.length - 1], bytes);
  }
  const entryLength = (name) => (14 + name.length + 3) & ~3;
  const writeDir = (dir) => {
    const entries = [...dir].map(([name, node]) =>
      node instanceof Map
        ? { name, ...writeDir(node), attributes: 0x10 }
        : { name, sector: place(node), size: node.length, attributes: 0x20 }
    );
    const table = new Uint8Array(entries.reduce((sum, e) => sum + entryLength(e.name), 0));
    const view = new DataView(table.buffer);
    let at = 0;
    entries.forEach((e, i) => {
      // The entries make a chain through the "right" link, in units of 4 bytes.
      view.setUint16(at + 2, i + 1 < entries.length ? (at + entryLength(e.name)) / 4 : 0, true);
      view.setUint32(at + 4, e.sector, true);
      view.setUint32(at + 8, e.size, true);
      table[at + 12] = e.attributes;
      table[at + 13] = e.name.length;
      table.set(new TextEncoder().encode(e.name), at + 14);
      at += entryLength(e.name);
    });
    return { sector: place(table), size: table.length };
  };
  const root = writeDir(tree);
  const head = new Uint8Array(33 * SECTOR);
  head.set(new TextEncoder().encode('MICROSOFT*XBOX*MEDIA'), 32 * SECTOR);
  const view = new DataView(head.buffer);
  view.setUint32(32 * SECTOR + 0x14, root.sector, true);
  view.setUint32(32 * SECTOR + 0x18, root.size, true);
  return concat([head, ...pieces]);
}

// One data file of a container the way the console stores it: a master hash table block, then for every
// 0xCC data blocks one hash table block before them. (The hash tables stay empty: the reader does not check them.)
export function buildGodPart(data) {
  const BLOCK = 0x1000;
  const pieces = [new Uint8Array(BLOCK)];
  for (let at = 0; at < data.length; at += 0xcc * BLOCK) {
    pieces.push(new Uint8Array(BLOCK), data.subarray(at, at + 0xcc * BLOCK));
  }
  return concat(pieces);
}
