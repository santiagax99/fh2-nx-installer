// Identifies the disc and streams a ready-to-extract SD card zip for the Forza Horizon 2 Switch port:
//   fh2/game_root/...   (every file of the disc but the console's system update)

import { ZipWriter, zipSize } from './zip.js';

export const ROOT = 'fh2';
export const TITLE_ID = '4D530AA4';
export const ZIP_NAME = 'fh2-game-files.zip';

export async function sha256(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function* chunksOf(file, size = 4 * 1024 * 1024) {
  for (let offset = 0; offset < file.size; offset += size) {
    yield await file.read(offset, Math.min(size, file.size - offset));
  }
}

// Every disc file but the console's system update.
function isGameFile(path) {
  return !path.startsWith('$SystemUpdate/');
}

// Reads the XEX2 execution info (media ID, version, base version, title ID). The editions share the same
// code but have different media IDs, so this identifies editions that have no pinned SHA-256 in the manifest.
export function parseXexExecutionInfo(bytes) {
  if (!bytes || bytes.length < 0x18) return null;
  if (String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'XEX2') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(0x14, false);
  if (!count || count > 256 || 0x18 + count * 8 > bytes.length) return null;
  let execOffset = null;
  for (let i = 0; i < count; i++) {
    const off = 0x18 + i * 8;
    const key = view.getUint32(off, false);
    const value = view.getUint32(off + 4, false);
    if (key === 0x00040006) execOffset = value;
  }
  if (execOffset === null || execOffset + 24 > bytes.length) return null;
  const mediaId = view.getUint32(execOffset, false);
  const version = view.getUint32(execOffset + 4, false);
  const baseVersion = view.getUint32(execOffset + 8, false);
  const titleId = view.getUint32(execOffset + 12, false);
  const hex = (n) => n.toString(16).toUpperCase().padStart(8, '0');
  return {
    titleId,
    mediaId,
    version,
    baseVersion,
    titleIdHex: hex(titleId),
    mediaIdHex: hex(mediaId),
    versionText: `${(version >>> 24) & 0xff}.${(version >>> 16) & 0xff}.${(version >>> 8) & 0xff}.${version & 0xff}`,
  };
}

// The build for this disc: { build, xexHash, xexInfo } (build null when the disc is not supported).
export async function identifyGame(files, manifest) {
  const entry = files.find((f) => f.path.toLowerCase() === 'default.xex');
  if (!entry) {
    throw new Error(
      'default.xex is missing: choose the Forza Horizon 2 disc image, its extracted folder or its Games on Demand container'
    );
  }
  const xex = await entry.read(0, entry.size);
  const xexHash = await sha256(xex);
  const xexInfo = parseXexExecutionInfo(xex);
  const titleId = String(manifest.title_id || TITLE_ID).toUpperCase();
  const build =
    manifest.builds.find((b) => {
      if (b.xex_sha256 && String(b.xex_sha256).toLowerCase() === xexHash) {
        return true;
      }
      if (!xexInfo || !Array.isArray(b.media_ids) || xexInfo.titleIdHex !== titleId) {
        return false;
      }
      if (!b.media_ids.some((id) => String(id).toUpperCase() === xexInfo.mediaIdHex)) {
        return false;
      }
      // Base discs are not patches: base version equals version.
      return xexInfo.baseVersion === xexInfo.version;
    }) || null;
  return { xexHash, xexInfo, build };
}

// gameFiles: [{ path, size, read(offset, length) }]. sink: { write(Uint8Array), close() }.
export async function createPackage(gameFiles, manifest, sink, log = () => {}, progress = () => {}, onSize = () => {}) {
  if (!Array.isArray(gameFiles) || gameFiles.length === 0) {
    throw new Error('Choose the game first: a disc image, an extracted folder or a Games on Demand container.');
  }
  const { xexHash, xexInfo, build } = await identifyGame(gameFiles, manifest);
  if (!build) {
    const details = xexInfo
      ? `SHA-256 ${xexHash}, title ID ${xexInfo.titleIdHex}, media ID ${xexInfo.mediaIdHex}, version ${xexInfo.versionText}`
      : `SHA-256 ${xexHash}`;
    throw new Error(
      `This copy of the game is not supported (default.xex ${details}). The port needs Forza Horizon 2 for ` +
        `Xbox 360, one of: ${manifest.builds.map((b) => b.edition).join('; ')}.`
    );
  }
  log(`Disc: ${build.edition}`);
  if (build.note) {
    log(`Note: ${build.note}`);
  }

  const plan = gameFiles
    .filter((f) => isGameFile(f.path))
    .sort((a, b) => a.path.toLowerCase().localeCompare(b.path.toLowerCase()))
    .map((f) => ({ zipPath: `${ROOT}/game_root/${f.path}`, size: f.size, source: f }));
  onSize(zipSize(plan.map((e) => ({ path: e.zipPath, size: e.size }))), ZIP_NAME);

  const zip = new ZipWriter(sink);
  const totalBytes = plan.reduce((sum, e) => sum + e.size, 0) || 1;
  let doneBytes = 0;
  for (const item of plan) {
    await zip.addFile(item.zipPath, item.size, chunksOf(item.source), (chunk) => {
      doneBytes += chunk.length;
      progress(Math.min(1, doneBytes / totalBytes));
    });
    if (item.size > 64 * 1024 * 1024) {
      log(`Copied ${item.source.path}`);
    }
  }
  log(`Copied ${plan.length} game files`);
  await zip.finish();
  progress(1);
  log('Done');

  return { filename: ZIP_NAME, edition: build.edition, files: plan.length };
}
