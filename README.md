# Lose Your Marbles

Browser game page hosted with GitHub Pages.

Open the published GitHub Pages site and click **Play**. Use an up-to-date desktop Chrome or Edge browser and a keyboard. The first load downloads about 110 MB. The page may reload once to enable the browser's dedicated audio output.

## Running locally

Run `python3 -m http.server 8767` in this folder, then open http://localhost:8767/. HTTPS or localhost is required for the audio service worker. All website files are flat so they can be uploaded directly to the repository root; `.nojekyll` disables Jekyll processing.

## Runtime

This uses Boxedwine's official single-threaded WebAssembly JIT, master build 150, with Wine 11 v48, the GDI renderer, Windows 95 compatibility, and a 22050 Hz audio input limit. The JIT replaces the older interpreted CPU runtime. The AudioWorklet output runs independently from game rendering; `coi-serviceworker` enables its isolation headers on GitHub Pages. If a browser cannot enable isolation, the engine can fall back to SDL audio.

The Wine filesystem is split into `wine11-0.bin` through `wine11-7.bin` to keep individual assets below GitHub's browser-upload limit. `runtime.json` records their order and the original archive's checksum. The page combines them in memory; no external proxy is used.

The frame limiter's Sleep(0) call is changed to Sleep(1) in the browser copy only; the original executable remains in the source workspace. The Windows setup and changed game files are saved in browser storage. Reloading still restarts the emulator. Network multiplayer is not configured. Performance still depends on the visitor's hardware and browser.

## Credits

Original game copyright SegaSoft, 1997; game assets are separate from the emulator's licenses. Boxedwine is GPL-2.0-or-later, Wine is LGPL, and coi-serviceworker is MIT. See [licenses.html](licenses.html) for exact build, source, archive, and license links. Third-party software licenses do not grant rights to the original game assets.

## Security

The page uses fixed launch parameters, disables guest networking, checks emulator downloads against pinned hashes, and restricts resource loading with a Content Security Policy. It does not request access to real folders, the camera, microphone, or location. Browser storage contains game and emulator data. The GitHub account name and commit authors remain public. These measures are not a guarantee that the emulator or browser has no vulnerabilities.

Run the regression checks with `node tests/security.cjs`. These checks use only Node built-in modules.
