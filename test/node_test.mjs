// Node tests for the installer: disc identification, packaging, the zip stream and the Games on Demand reader.
// Run: node test/node_test.mjs

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { godImage, listFolderGame } from '../lib/god.js';
import { createPackage, identifyGame } from '../lib/installer.js';
import { listIsoFiles } from '../lib/iso.js';
import { crc32Update, zipSize } from '../lib/zip.js';
import { buildGodPart, buildSyntheticIso, buildSyntheticXex, randomBytes } from './synthetic.mjs';

const releaseDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'release');
const manifest = JSON.parse(fs.readFileSync(path.join(releaseDir, 'manifest.json'), 'utf8'));

function memSource(bytes, relPath) {
  return { path: relPath, size: bytes.length, read: async (offset, length) => bytes.subarray(offset, offset + length) };
}

const identify = (options) => identifyGame([memSource(buildSyntheticXex(options), 'default.xex')], manifest);

async function testIdentifyGame() {
  for (const build of manifest.builds) {
    assert.ok(!build.xex_sha256 || /^[0-9a-f]{64}$/.test(build.xex_sha256), 'a pinned hash is lower case SHA-256');
  }
  const ours = await identify({});
  assert.match(ours.build?.edition || '', /0\.0\.0\.6/);
  assert.equal(ours.build.note, undefined);
  assert.equal(ours.xexInfo.versionText, '0.0.0.6');

  const usa = await identify({ mediaId: 0x7c7779d1, version: 12, baseVersion: 12 });
  assert.match(usa.build?.edition || '', /USA/);
  assert.match(usa.build.note, /not tested/);

  assert.equal((await identify({ mediaId: 0x12345678 })).build, null, 'an unknown media ID must not match');
  assert.equal((await identify({ version: 12, baseVersion: 6 })).build, null, 'a patch must not match a base disc');
  assert.equal((await identify({ titleId: 0x4d5309c9 })).build, null, 'a different title ID must not match');
  await assert.rejects(() => identifyGame([memSource(new Uint8Array(4), 'media/a.bin')], manifest), /default\.xex is missing/);
}

async function testCreatePackage() {
  const files = [
    memSource(randomBytes(70000, 1), 'media/b.zip'),
    memSource(buildSyntheticXex(), 'default.xex'),
    memSource(randomBytes(5000, 2), '$SystemUpdate/su20076000_00000000'),
    memSource(new Uint8Array(0), 'media/Empty.bin'),
  ];
  const chunks = [];
  let closed = false;
  const sink = { write: async (bytes) => void chunks.push(bytes.slice()), close: async () => (closed = true) };
  let announced = 0;
  const logs = [];
  const result = await createPackage(files, manifest, sink, (t) => logs.push(t), () => {}, (size) => (announced = size));
  assert.ok(closed);
  assert.equal(result.filename, 'fh2-game-files.zip');
  assert.equal(result.files, 3, '$SystemUpdate is left out');
  assert.ok(logs.some((t) => /^Disc: version 0\.0\.0\.6/.test(t)));

  const zip = Buffer.concat(chunks);
  assert.equal(zip.length, announced, 'the announced size is the written size');
  // Walk the local headers: stored entries, in sorted order, each followed by its 16 byte data descriptor.
  const expected = ['default.xex', 'media/b.zip', 'media/Empty.bin'].map((p) => files.find((f) => f.path === p));
  assert.equal(announced, zipSize(expected.map((f) => ({ path: `fh2/game_root/${f.path}`, size: f.size }))));
  let at = 0;
  for (const f of expected) {
    assert.equal(zip.readUInt32LE(at), 0x04034b50);
    const nameLength = zip.readUInt16LE(at + 26);
    assert.equal(zip.toString('utf8', at + 30, at + 30 + nameLength), `fh2/game_root/${f.path}`);
    at += 30 + nameLength;
    const data = await f.read(0, f.size);
    assert.deepEqual(new Uint8Array(zip.subarray(at, at + f.size)), data);
    at += f.size;
    assert.equal(zip.readUInt32LE(at + 4), crc32Update(0, data));
    at += 16;
  }
  assert.equal(zip.readUInt32LE(at), 0x02014b50, 'the central directory follows the last entry');

  const other = [memSource(buildSyntheticXex({ mediaId: 0x12345678 }), 'default.xex')];
  await assert.rejects(() => createPackage(other, manifest, sink), /not supported.*media ID 12345678/);
  await assert.rejects(() => createPackage([], manifest, sink), /Choose the game first/);
}

async function testGodImage() {
  const group = 0xcc * 0x1000;
  const image = randomBytes(group * 3 + 0x5000, 3);
  const cut = group * 2; // the first file holds two full groups, the second one group and five blocks
  const parts = [
    memSource(buildGodPart(image.subarray(cut)), 'Data0001'),
    memSource(buildGodPart(image.subarray(0, cut)), 'Data0000'),
    memSource(new Uint8Array(100), 'readme.txt'),
  ];
  const blob = godImage(parts);
  assert.equal(blob.size, image.length);
  const read = async (start, end) => new Uint8Array(await blob.slice(start, end).arrayBuffer());
  assert.deepEqual(await read(0, image.length), image);
  for (const [start, end] of [[0, 1], [group - 3, group + 3], [cut - 5000, cut + 5000], [image.length - 7, image.length]]) {
    assert.deepEqual(await read(start, end), image.subarray(start, end), `range ${start}-${end}`);
  }
  assert.equal((await read(image.length - 4, image.length + 100)).length, 4, 'a read stops at the end of the image');

  assert.equal(godImage([memSource(new Uint8Array(4), 'default.xex')]), null);
  assert.throws(() => godImage([parts[1], memSource(new Uint8Array(0x3000), 'Data0002')]), /Data0001 is missing/);
  assert.throws(
    () => godImage([memSource(new Uint8Array(0x3000), 'a.data/Data0000'), memSource(new Uint8Array(0x3000), 'b.data/Data0000')]),
    /more than one/
  );

  const extracted = [memSource(buildSyntheticXex(), 'default.xex'), parts[1]];
  assert.equal(await listFolderGame(extracted), extracted, 'a folder with default.xex is used as it is');
  await assert.rejects(() => listFolderGame(parts), /no Xbox 360 file system/, 'a container goes to the disc image reader');
}

// The same disc as an image and as a container must give the same files.
async function testDiscImageAndContainer() {
  const disc = [
    { path: 'default.xex', bytes: buildSyntheticXex() },
    { path: 'media/tracks/big.zip', bytes: randomBytes(1200000, 4) }, // crosses a hash table of the container
    { path: 'media/small.bin', bytes: randomBytes(3000, 5) },
    { path: '$SystemUpdate/su20076000_00000000', bytes: randomBytes(2048, 6) },
  ];
  const iso = buildSyntheticIso(disc);
  const blob = { size: iso.length, slice: (start, end) => ({ arrayBuffer: async () => iso.slice(start, end).buffer }) };
  const cut = 0xcc * 0x1000;
  assert.ok(iso.length > cut);
  const container = [
    memSource(buildGodPart(iso.subarray(0, cut)), 'ABCDEF.data/Data0000'),
    memSource(buildGodPart(iso.subarray(cut)), 'ABCDEF.data/Data0001'),
  ];
  for (const files of [await listIsoFiles(blob), await listFolderGame(container)]) {
    assert.deepEqual(files.map((f) => f.path).sort(), disc.map((f) => f.path).sort());
    for (const { path: name, bytes } of disc) {
      const file = files.find((f) => f.path === name);
      assert.deepEqual(await file.read(0, file.size), bytes, name);
    }
    const result = await createPackage(files, manifest, { write: async () => {}, close: async () => {} });
    assert.equal(result.files, 3);
  }
}

await testIdentifyGame();
await testCreatePackage();
await testGodImage();
await testDiscImageAndContainer();
console.log('node_test: ALL PASSED');
