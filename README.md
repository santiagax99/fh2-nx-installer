# FH2 Recompiled NX installer

This is the installer page for the Nintendo Switch port of Forza Horizon 2 (Xbox 360). It is not the port. The port is
at https://github.com/santiagax99/fh2-recompiled-nx.

**Open it here: https://santiagax99.github.io/fh2-nx-installer/**

You give the page your own copy of the game. The page builds `fh2-game-files.zip`, which you extract into
`sdmc:/switch/`. All the work runs in your browser. The page uploads nothing, and it hosts nothing of the game.

The zip holds only your game files. The program comes from the releases page of the port. You make the shader library
and the optional PCM sound banks from your game files with the tools of the port. Its documentation says how.

## What it does

1. It reads the game from one of these sources:
   - a disc image (`.iso`)
   - a folder with the extracted files (`default.xex`, `media`, ...)
   - the `.data` folder of a Games on Demand container (`Data0000`, `Data0001`, ...)
2. It checks `default.xex` against `release/manifest.json`. A known SHA-256 or a known XEX media ID identifies the
   edition.
3. It copies each file except `$SystemUpdate/` into `fh2/game_root/`.
4. It streams the zip to disk through the service worker. A zip of many gigabytes does not have to fit in memory.

Supported editions (title ID `4D530AA4`):

| Edition | Media ID | State |
|---|---|---|
| version 0.0.0.6 | `15E4FA3D` | tested on a Switch |
| USA disc, version 0.0.0.12 | `7C7779D1` | should work, not tested on a Switch |

The zip:

```text
fh2/
  game_root/     the files of the disc (2838 files, about 7.3 GB)
```

## What it does not do

- It does not convert the sound banks from XMA to PCM. That conversion needs an XMA decoder, and the page ships no
  decoder. Use the preparation tool of the port.
- It does not make the shader library. That step needs a Linux PC and the tools of the port.
- It does not check the SHA-1 hash tables of a Games on Demand container. It checks only `default.xex`.

## Layout

- `index.html`, `app.js`: the page
- `worker.js`: builds the package off the main thread
- `sw.js`: streams the download and keeps the page for offline use
- `lib/`: disc image reader (`iso.js`), Games on Demand reader (`god.js`), streaming ZIP writer (`zip.js`), packager
  (`installer.js`)
- `release/manifest.json`: the supported editions
- `test/`: the Node packager and the tests

## Building and testing

```sh
python3 serve.py 8193                              # then open http://127.0.0.1:8193/
node test/node_test.mjs                            # the tests
node test/package_node.mjs <game .iso or folder> out/fh2-game-files.zip
node test/list_iso.mjs <game .iso>                 # the top folders of a disc image
```

GitHub Pages serves the page from the `main` branch.

## License

GPL-3.0 (see LICENSE). This project is a fork of [fh1-nx-installer](https://github.com/KazekiKitten/fh1-nx-installer)
by KazekiKitten. NOTICES.md lists the third-party parts.

Forza Horizon is a trademark of Microsoft. This project is not affiliated with Microsoft, Playground Games, Turn 10 or
Nintendo. The game files come from your own copy, and your browser reads them. The page hosts nothing of the game.
