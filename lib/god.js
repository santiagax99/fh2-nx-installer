// Reads a Games on Demand container (the folder of Data0000, Data0001, ... files) as one disc image for
// lib/iso.js, without loading it into memory. Each data file starts with a master hash table block. After it,
// every hash table block is followed by up to 0xCC data blocks. The data blocks of all files, in order, are
// the disc image.
// shortcut: the SHA-1 hash tables are not checked, only default.xex is (by the manifest). Check them here
// if damaged containers become a real problem.

import { listIsoFiles } from './iso.js';

const BLOCK = 0x1000;
const GROUP_DATA = 0xcc * BLOCK; // the data blocks after one hash table
const GROUP = BLOCK + GROUP_DATA;

function dataSize(fileSize) {
  const body = Math.max(0, fileSize - BLOCK);
  return Math.floor(body / GROUP) * GROUP_DATA + Math.max(0, (body % GROUP) - BLOCK);
}

// files: [{ path, size, read(offset, length) }]. Returns a Blob-like { size, slice(start, end) } over the disc
// image, or null when the files hold no DataNNNN file.
export function godImage(files) {
  const parts = files.filter((f) => /(^|\/)Data\d{4}$/i.test(f.path));
  if (!parts.length) {
    return null;
  }
  const folderOf = (f) => f.path.slice(0, f.path.lastIndexOf('/') + 1);
  if (parts.some((f) => folderOf(f) !== folderOf(parts[0]))) {
    throw new Error('This folder holds more than one Games on Demand container: choose the .data folder of the game');
  }
  parts.sort((a, b) => a.path.toLowerCase().localeCompare(b.path.toLowerCase()));
  parts.forEach((f, i) => {
    if (Number(f.path.slice(-4)) !== i) {
      throw new Error(`The Games on Demand container is not complete: Data${String(i).padStart(4, '0')} is missing`);
    }
  });
  const starts = [0];
  for (const f of parts) {
    starts.push(starts[starts.length - 1] + dataSize(f.size));
  }
  const size = starts[parts.length];

  const read = async (offset, length) => {
    const out = new Uint8Array(length);
    let done = 0;
    let i = 0;
    while (done < length) {
      const position = offset + done;
      while (starts[i + 1] <= position) {
        i++;
      }
      const inPart = position - starts[i];
      const inGroup = inPart % GROUP_DATA;
      const n = Math.min(length - done, GROUP_DATA - inGroup, starts[i + 1] - position);
      const physical = 2 * BLOCK + Math.floor(inPart / GROUP_DATA) * GROUP + inGroup;
      out.set(await parts[i].read(physical, n), done);
      done += n;
    }
    return out;
  };

  return {
    size,
    slice: (start, end) => ({
      arrayBuffer: async () => (await read(start, Math.max(0, Math.min(end, size) - start))).buffer,
    }),
  };
}

// The game files of a chosen folder: the folder's own files, or the files of the disc image inside a
// Games on Demand container.
export async function listFolderGame(files) {
  if (files.some((f) => f.path.toLowerCase() === 'default.xex')) {
    return files;
  }
  const image = godImage(files);
  return image ? listIsoFiles(image) : files;
}
