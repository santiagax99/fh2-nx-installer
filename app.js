// The page: picks the game (disc image, extracted folder or Games on Demand container), runs worker.js and
// hands its zip stream to sw.js.

const $ = (id) => document.getElementById(id);
const startButton = $('start');
const logBox = $('log');
const ZIP_NAME = 'fh2-game-files.zip';
let downloadFrame = null;
let busy = false;
let dropNote = null; // key of a drop warning

const STRINGS = {
  chooseFile: 'Choose a file',
  chooseFolder: 'Choose a folder',
  orDrop: 'or drag and drop here',
  files: '{n} file(s) selected · {size}',
  badgeCheck: 'Check',
  badgeReady: 'Ready',
  warnFolderDrop: 'That is a folder. Switch this card to folder mode, then drop it on the box.',
  warnIso: 'This file is not an .iso. Check that you picked the disc image.',
  warnXex:
    'No default.xex and no Data0000 at the top of this folder. Pick the folder that contains default.xex and ' +
    'media, or the .data folder of the Games on Demand container.',
  hintPick: 'Add the game to continue.',
  createZip: `Create ${ZIP_NAME}`,
  building: 'Building…',
  working: 'Working…',
  done: 'Done. Extract the release zip and {name} into sdmc:/switch/.',
  failed: 'Something went wrong. See the log below.',
  downloadStarted: 'Download started: {name} ({size})',
  noHelper: 'The download helper is not running. Reload the page (F5) and try again.',
  helperSilent: 'The download helper did not answer. Reload the page (F5) and try again.',
  copyLog: 'Copy log',
  copied: 'Copied!',
};
const tr = (key, vars = {}) => STRINGS[key].replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '');

function setStatus(key, vars, error = false) {
  $('status').textContent = key ? tr(key, vars) : '';
  $('status').className = error ? 'error' : 'muted';
  const line = $('status').parentElement;
  if (error) line.dataset.state = 'bad';
  else if (key === 'done') line.dataset.state = 'ok';
  else delete line.dataset.state;
}

function log(text, error = false) {
  const line = document.createElement('div');
  line.textContent = text;
  if (error) {
    line.className = 'error';
  }
  logBox.appendChild(line);
  logBox.scrollTop = logBox.scrollHeight;
}

function formatSize(bytes) {
  if (bytes >= 1 << 30) return `${(bytes / (1 << 30)).toFixed(2)} GB`;
  if (bytes >= 1 << 20) return `${(bytes / (1 << 20)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

const isFolderMode = () => document.querySelector('input[name="kind"]:checked').value === 'folder';

function folderEntries(inputEl) {
  const all = [...inputEl.files];
  if (!all.length) return [];
  // Strip common top folder so paths start cleanly at the folder's root.
  const first = (all[0].webkitRelativePath || all[0].name).split('/');
  const strip = first.length > 1 ? `${first[0]}/` : '';
  return all.map((file) => {
    const relative = file.webkitRelativePath || file.name;
    return { path: strip && relative.startsWith(strip) ? relative.slice(strip.length) : relative, file };
  });
}

function gameSource() {
  if (!isFolderMode()) {
    const file = $('iso').files[0];
    return file ? { kind: 'iso', file } : null;
  }
  const entries = folderEntries($('folder'));
  return entries.length ? { kind: 'folder', entries } : null;
}

function gameWarning(game) {
  if (game?.kind === 'iso' && !/\.iso$/i.test(game.file.name)) return 'warnIso';
  if (game?.kind === 'folder' && !game.entries.some((e) => /^default\.xex$|(^|\/)Data0000$/i.test(e.path))) {
    return 'warnXex';
  }
  return null;
}

function refresh() {
  const folder = isFolderMode();
  $('iso').hidden = folder;
  $('folder').hidden = !folder;

  const game = gameSource();
  const files = !game ? [] : game.kind === 'iso' ? [game.file] : game.entries.map((e) => e.file);
  $('clear-game').hidden = !game;

  // The picker box: what is selected, or how to select it.
  const size = formatSize(files.reduce((sum, f) => sum + f.size, 0));
  const folderName = folder && $('folder').files[0]?.webkitRelativePath.split('/')[0];
  $('game-pick').textContent = folderName || files[0]?.name || tr(folder ? 'chooseFolder' : 'chooseFile');
  $('game-sub').textContent = !files.length ? tr('orDrop') : folder ? tr('files', { n: files.length, size }) : size;

  const warning = dropNote || gameWarning(game);
  const card = document.querySelector('fieldset.card[data-step="game"]');
  const row = document.querySelector('.manifest-row[data-target="game"]');
  card.classList.toggle('has-selection', Boolean(game));
  card.classList.toggle('has-warning', Boolean(warning));
  row.classList.toggle('is-ready', Boolean(game) && !warning);
  row.classList.toggle('has-warning', Boolean(warning));
  row.querySelector('.manifest-state').textContent = warning ? tr('badgeCheck') : game ? tr('badgeReady') : '—';
  $('game-note').textContent = warning ? tr(warning) : '';
  $('game-note').hidden = !warning;

  startButton.textContent = tr(busy ? 'building' : 'createZip');
  startButton.disabled = busy || !game;
  $('action-hint').textContent = game ? '' : tr('hintPick');
  for (const el of document.querySelectorAll('input, button.secondary:not(#open-guide)')) {
    el.disabled = busy;
  }
}

for (const input of document.querySelectorAll('input')) {
  input.addEventListener('change', () => {
    dropNote = null;
    if (!busy) setStatus(null);
    $('open-guide').hidden = true;
    refresh();
  });
}

$('clear-game').addEventListener('click', () => {
  dropNote = null;
  $('iso').value = '';
  $('folder').value = '';
  refresh();
});

// Dropping on the card selects the file; dropping elsewhere must not navigate away from the page.
const hasFiles = (event) => event.dataTransfer?.types.includes('Files');

for (const type of ['dragover', 'drop']) {
  document.addEventListener(type, (event) => {
    if (!hasFiles(event)) return;
    const isFolder = [...(event.dataTransfer.items ?? [])].some((item) => item.webkitGetAsEntry?.()?.isDirectory);
    // A folder input reads a dropped folder itself (keeping the relative paths).
    if (event.target.matches?.('input[webkitdirectory]:enabled') && (type === 'dragover' || isFolder)) return;
    event.preventDefault();
    const onCard = Boolean(event.target.closest?.('fieldset.card'));
    if (type === 'dragover') {
      event.dataTransfer.dropEffect = onCard && !busy ? 'copy' : 'none';
      return;
    }
    if (!onCard || busy) return;
    if (isFolder) {
      dropNote = 'warnFolderDrop';
      refresh();
      return;
    }
    const picked = new DataTransfer();
    const file = event.dataTransfer.files[0];
    if (!file) return;
    picked.items.add(file);
    document.querySelector('input[name="kind"][value="iso"]').checked = true;
    $('iso').files = picked.files;
    $('iso').dispatchEvent(new Event('change', { bubbles: true }));
  });
}

window.addEventListener('beforeunload', (event) => {
  if (busy) event.preventDefault();
});

$('copy-log').addEventListener('click', async () => {
  const text = [...logBox.children].map((line) => line.textContent).join('\n');
  try {
    await navigator.clipboard.writeText(text);
    $('copy-log').textContent = tr('copied');
    setTimeout(() => ($('copy-log').textContent = tr('copyLog')), 1600);
  } catch {
    getSelection().selectAllChildren(logBox); // clipboard blocked: leave it selected for Ctrl+C
  }
});

// sw.js serves the zip as a normal download, streamed while it is made.
async function downloadHelper() {
  if (!('serviceWorker' in navigator)) {
    throw new Error('This browser cannot stream downloads (no service workers). Try Chrome, Edge or Firefox.');
  }
  await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
  const registration = await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    const claimed = new Promise((resolve) =>
      navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true })
    );
    registration.active.postMessage({ type: 'claim' });
    await claimed;
  }
  return navigator.serviceWorker.controller;
}
const helper = downloadHelper();
helper.catch((error) => log(error.message, true));

startButton.addEventListener('click', async () => {
  const game = gameSource();
  if (busy || !game) {
    return;
  }
  busy = true;
  refresh();
  try {
    await helper;
  } catch {
    busy = false;
    refresh();
    return;
  }
  const current = () => navigator.serviceWorker.controller;
  logBox.textContent = '';
  $('open-guide').hidden = true;
  $('copy-log').hidden = true;
  $('progress').hidden = false;
  $('progress').value = 0;
  $('percent').textContent = '0%';
  setStatus('working');
  // On narrow screens the progress is below the cards, so bring it into view.
  if (matchMedia('(max-width: 900px)').matches) $('status').scrollIntoView({ block: 'center' });

  const worker = new Worker('./worker.js', { type: 'module' });
  const channel = new MessageChannel();
  const keepAlive = setInterval(() => current()?.postMessage({ type: 'ping' }), 10000);
  let activeFilename = ZIP_NAME;

  const finish = (key, vars, error = false) => {
    clearInterval(keepAlive);
    worker.terminate();
    busy = false;
    if (error) {
      $('progress').hidden = true;
      $('percent').textContent = '';
    } else {
      $('progress').value = 1;
      $('percent').textContent = '100%';
      $('open-guide').hidden = false;
    }
    setStatus(key, vars, error);
    $('copy-log').hidden = !logBox.childElementCount;
    refresh();
  };

  worker.onmessage = async ({ data }) => {
    if (data.type === 'log') {
      log(data.text);
    } else if (data.type === 'progress') {
      $('progress').value = data.fraction;
      $('percent').textContent = `${Math.floor(data.fraction * 100)}%`;
    } else if (data.type === 'size') {
      const id = crypto.randomUUID();
      activeFilename = data.filename || activeFilename;
      const ack = new MessageChannel();
      const registered = new Promise((resolve) => (ack.port1.onmessage = resolve));
      const controller = current();
      if (!controller) {
        log(tr('noHelper'), true);
        finish('failed', {}, true);
        return;
      }
      controller.postMessage({ type: 'download', id, filename: activeFilename, size: data.size }, [
        channel.port2,
        ack.port2,
      ]);
      const answered = await Promise.race([
        registered.then(() => true),
        new Promise((resolve) => setTimeout(() => resolve(false), 10000)),
      ]);
      if (!answered) {
        log(tr('helperSilent'), true);
        finish('failed', {}, true);
        return;
      }
      downloadFrame?.remove();
      downloadFrame = document.createElement('iframe');
      downloadFrame.hidden = true;
      downloadFrame.src = `./download/${id}/${activeFilename}`;
      document.body.appendChild(downloadFrame);
      log(tr('downloadStarted', { name: activeFilename, size: formatSize(data.size) }));
    } else if (data.type === 'done') {
      finish('done', { name: data.result?.filename || activeFilename });
    } else if (data.type === 'error') {
      log(data.message, true);
      finish('failed', {}, true);
    }
  };
  worker.onerror = (event) => {
    log(event.message || 'The worker stopped', true);
    finish('failed', {}, true);
  };
  worker.postMessage({ game, port: channel.port1 }, [channel.port1]);
});

refresh();
