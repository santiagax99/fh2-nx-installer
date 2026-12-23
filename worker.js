// Makes the package off the main thread and streams the zip to the download (sw.js) through a MessagePort.
import { listIsoFiles } from './lib/iso.js';
import { listFolderGame } from './lib/god.js';
import { createPackage } from './lib/installer.js';

const base = new URL('./', self.location.href).href;
const log = (text) => postMessage({ type: 'log', text });
const progress = (fraction) => postMessage({ type: 'progress', fraction });

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not download ${url} (HTTP ${response.status})`);
  }
  return response.json();
}

// Writes one chunk each time the download asks for more.
function portSink(port) {
  let credits = 0;
  let cancelled = false;
  let waiting = null;
  port.onmessage = ({ data }) => {
    if (data.type === 'pull') {
      credits++;
    } else if (data.type === 'cancel') {
      cancelled = true;
    }
    if (waiting) {
      const wake = waiting;
      waiting = null;
      wake();
    }
  };
  return {
    async write(bytes) {
      while (!credits && !cancelled) {
        await new Promise((resolve) => (waiting = resolve));
      }
      if (cancelled) {
        throw new Error('The download was cancelled');
      }
      credits--;
      const copy = bytes.slice();
      port.postMessage({ type: 'chunk', buffer: copy.buffer }, [copy.buffer]);
    },
    async close() {
      port.postMessage({ type: 'end' });
    },
    fail(message) {
      port.postMessage({ type: 'error', message });
    },
  };
}

function resolveGameFiles(game) {
  if (game.kind === 'iso') {
    return listIsoFiles(game.file);
  }
  return listFolderGame(
    game.entries.map(({ path, file }) => ({
      path,
      size: file.size,
      read: async (offset, length) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer()),
    }))
  );
}

self.onmessage = async ({ data }) => {
  const sink = portSink(data.port);
  try {
    log('Reading the game files');
    const [gameFiles, manifest] = await Promise.all([
      resolveGameFiles(data.game),
      fetchJson(`${base}release/manifest.json`),
    ]);
    const result = await createPackage(gameFiles, manifest, sink, log, progress, (size, filename) =>
      postMessage({ type: 'size', size, filename })
    );
    postMessage({ type: 'done', result });
  } catch (error) {
    const message = error.message || String(error);
    sink.fail(message);
    postMessage({ type: 'error', message });
  }
};
