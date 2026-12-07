'use strict';
const playButton = document.getElementById('play');
const bootStatus = document.getElementById('boot-status');
const bootProgress = document.getElementById('boot-progress');
const logElement = document.getElementById('output');
const canvas = document.getElementById('canvas');
const welcome = document.getElementById('welcome');
const soundEnabled = document.getElementById('sound-enabled');
const baseURL = new URL('.', location.href).href;
const SCRIPT_INTEGRITY = Object.freeze({"fsfs.js": "sha384-ya6GAW6pIiOo4xV3arzRLfYvBIlUmaxY1i9CzJJabmtor+9sFHheLyY3g8HsoIe2", "boxedwine-shell.js": "sha384-uWdVauAfA3FhN5bjUMY2pQ7urNgh0+8WPPusmUFEJIyAUee/uY4s/q9uhPtT1dGy", "boxedwine.js": "sha384-YqBPtzmVtNBbEVeTH6O1AFU/q5QsvjUZ+7aFpIwY0/QzrisrDkO5+xFp2wxBSO6/"});
const GAME_BYTES = 8661171;
const GAME_SHA256 = '1aa674a70a815e33cdee74a5ceb2db9866783eef85fc840f52dae5ae854cda7b';
const WASM_BYTES = 4423674;
const WASM_SHA256 = 'c4cc41f1248adaee5bf631bb461bf27a7cda4430a00af335c2c17007ef4bff15';
const ROOT_ARCHIVE = Object.freeze({"parts": ["wine11-0.bin", "wine11-1.bin", "wine11-2.bin", "wine11-3.bin", "wine11-4.bin", "wine11-5.bin", "wine11-6.bin", "wine11-7.bin"], "bytes": 96629131, "sha256": "be55b078d6937d4ad5d0fb45d152307121b193a6e51c43d7cab3ae26e001d64e"});
let booting = false, gameReady = false, startedAt = 0;
window.gameLog = [];
function log(text) {
  window.gameLog.push(String(text));
  if (window.gameLog.length > 500) window.gameLog.shift();
  logElement.value = window.gameLog.join('\n');
  logElement.scrollTop = logElement.scrollHeight;
}
function status(text) { bootStatus.textContent = text; }
function script(src) {
  if (!Object.hasOwn(SCRIPT_INTEGRITY, src)) return Promise.reject(new Error('Unapproved runtime script'));
  return new Promise((resolve, reject) => {
    const element = document.createElement('script');
    element.src = new URL(src, baseURL).href;
    element.integrity = SCRIPT_INTEGRITY[src];
    element.crossOrigin = 'anonymous';
    element.onload = resolve;
    element.onerror = () => reject(new Error('Could not load ' + src));
    document.head.appendChild(element);
  });
}
function stubShell() {
  const specs = [
    ['status', 'div'], ['progress', 'progress'], ['spinner', 'div'],
    ['dropzone', 'div'], ['startbtn', 'button'], ['downloadbtn', 'button'],
    ['savejitbtn', 'button'], ['cdromdisc', 'select'], ['cdromejectbtn', 'button'],
    ['pointerLock', 'input'], ['showConsole', 'input'], ['message', 'div'],
    ['modalLink', 'a'], ['modalLinkExe', 'a'], ['openModalExeClick', 'a'],
    ['tree', 'div'], ['items', 'div'], ['selectedItem', 'input'], ['loadStatus', 'div']
  ];
  for (const [id, tag] of specs) {
    if (document.getElementById(id)) continue;
    const element = document.createElement(tag);
    element.id = id;
    if (tag === 'input') element.type = 'checkbox';
    document.getElementById('shell-stubs').appendChild(element);
  }
}
async function verifyBlob(blob, expectedBytes, expectedHash) {
  if (blob.size !== expectedBytes) throw new Error('Runtime size check failed');
  const buffer = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const actual = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  if (actual !== expectedHash) throw new Error('Runtime integrity check failed');
  return buffer;
}
async function loadRoot() {
  let archiveCache;
  const cacheKey = new URL('saved-wine11-v48.zip', baseURL).href;
  try {
    archiveCache = await caches.open('marbles-runtime-v48');
    const saved = await archiveCache.match(cacheKey);
    if (saved) {
      status('Checking saved emulator files…');
      const savedBlob = await saved.blob();
      try {
        await verifyBlob(savedBlob, ROOT_ARCHIVE.bytes, ROOT_ARCHIVE.sha256);
        log('Using verified saved emulator files.');
        return URL.createObjectURL(savedBlob);
      } catch (error) {
        await archiveCache.delete(cacheKey);
        log('Saved emulator files failed integrity checks; downloading a fresh copy.');
      }
    }
  } catch (error) { log('Browser cache unavailable; downloading emulator files.'); }
  const manifest = ROOT_ARCHIVE;
  let loaded = 0;
  bootProgress.max = manifest.bytes;
  bootProgress.value = 0;
  bootProgress.hidden = false;
  const buffers = await Promise.all(manifest.parts.map(async name => {
    const response = await fetch(new URL(name, baseURL));
    if (!response.ok) throw new Error('Could not download ' + name);
    const reader = response.body.getReader(), chunks = [];
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.length;
      if (loaded > manifest.bytes) { await reader.cancel(); throw new Error('Runtime download is larger than expected'); }
      bootProgress.value = loaded;
      status('Loading the game… ' + Math.min(100, Math.round(loaded / manifest.bytes * 100)) + '%');
    }
    return new Blob(chunks);
  }));
  const archive = new Blob(buffers, {type: 'application/zip'});
  status('Verifying emulator files…');
  await verifyBlob(archive, ROOT_ARCHIVE.bytes, ROOT_ARCHIVE.sha256);
  if (archiveCache) {
    try { await archiveCache.put(cacheKey, new Response(archive)); }
    catch (error) { log('Could not save emulator download in this browser.'); }
  }
  return URL.createObjectURL(archive);
}
// Mute the output nodes rather than pausing the emulator's audio clock.
const outputGains = new Map();
const routedNodes = new WeakSet();
function routeAudio(context, node) {
  if (!context || !node) return;
  let gain = outputGains.get(context);
  if (!gain) {
    gain = context.createGain();
    gain.connect(context.destination);
    outputGains.set(context, gain);
  }
  gain.gain.value = soundEnabled.checked ? 1 : 0;
  if (!routedNodes.has(node)) {
    node.disconnect();
    node.connect(gain);
    routedNodes.add(node);
  }
  if (soundEnabled.checked && context.state === 'suspended') context.resume().catch(() => {});
}
function updateAudio() {
  const worklet = window.Module?.boxedwineAudio;
  if (worklet?.devices) for (const device of worklet.devices.values()) routeAudio(worklet.context, device.node);
  const sdl = window.Module?.SDL2;
  routeAudio(sdl?.audioContext, sdl?.audio?.scriptProcessorNode);
  for (const gain of outputGains.values()) gain.gain.value = soundEnabled.checked ? 1 : 0;
}
soundEnabled.addEventListener('change', updateAudio);
document.addEventListener('pointerdown', updateAudio);
document.addEventListener('keydown', updateAudio);
canvas.addEventListener('click', () => { canvas.focus(); updateAudio(); });
document.getElementById('fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.getElementById('game-frame').requestFullscreen();
    canvas.focus();
    updateAudio();
  } catch (error) { log(error.message); }
};
document.getElementById('restart').onclick = () => location.reload();
function revealGame() {
  if (gameReady) return;
  gameReady = true;
  log('Game display ready in ' + Math.round((performance.now() - startedAt) / 1000) + ' seconds.');
  welcome.hidden = true;
  welcome.style.display = 'none';
  canvas.focus();
  updateAudio();
}
function failBoot(message) {
  status(message);
  playButton.disabled = false;
  playButton.textContent = 'Reload and try again';
  playButton.onclick = () => location.reload();
  bootProgress.hidden = true;
}
async function startGame() {
  if (booting) return;
  booting = true;
  startedAt = performance.now();
  playButton.disabled = true;
  playButton.textContent = 'Loading…';
  status('Preparing your game…');
  try {
    if (!crossOriginIsolated) log('Cross-origin isolation unavailable; browser audio will use the fallback output.');
    stubShell();
    const rootURL = await loadRoot();
    await script('fsfs.js');
    await script('boxedwine-shell.js');
    // These fixed parameters replace the page URL completely. Shared-link query
    // parameters cannot select programs, host folders, or networking gateways.
    Config.urlParams = new URLSearchParams({
      root: 'wine11.zip', rootBase: baseURL, app: 'marbles.zip', appBase: baseURL,
      p: 'MARBLES.EXE', registry: 'gdi,win95', resolution: '640x480', bpp: '8',
      audioFreq: '22050', extract: '1', auto: 'true', storage: 'indexeddb',
      rootfs: 'indexeddb', network: 'off', desktop: 'false'
    }).toString();
    // This site ships no precompiled guest-code archive. Do not load an
    // optional, unpinned JIT archive from the server. Runtime JIT stays enabled.
    fetchServerJitCache = callback => callback();
    Module.canvas = canvas;
    Module.print = log;
    Module.printErr = log;
    Module.setStatus = text => { if (text) log(text); };
    Module.locateFile = path => new URL(path, baseURL).href;
    Module.onAbort = () => failBoot('The game stopped loading. Please reload and try again.');
    const wasmResponse = await fetch(new URL('boxedwine.wasm', baseURL));
    if (!wasmResponse.ok) throw new Error('Could not download the emulator engine');
    Module.wasmBinary = new Uint8Array(await verifyBlob(await wasmResponse.blob(), WASM_BYTES, WASM_SHA256));
    const originalLoadFile = loadFile;
    let rootArchiveURL = rootURL;
    loadFile = function(prefix, name, callback) {
      if (name === 'marbles.zip') {
        return originalLoadFile(prefix, name, async bytes => {
          await verifyBlob(new Blob([bytes]), GAME_BYTES, GAME_SHA256);
          return callback(bytes);
        }).catch(failArchiveSetup);
      }
      if (name !== 'wine11.zip') return originalLoadFile(prefix, name, callback);
      return fetch(rootArchiveURL).then(response => response.arrayBuffer()).then(buffer => {
        const result = callback(new Uint8Array(buffer));
        URL.revokeObjectURL(rootArchiveURL);
        rootArchiveURL = null;
        return result;
      }).catch(failArchiveSetup);
    };
    for (const name of ['boxedwinePresentFrame', 'boxedwinePresentSoftwareFrame']) {
      const present = Module[name];
      Module[name] = function(...args) {
        const result = present.apply(this, args);
        revealGame();
        return result;
      };
    }
    window.Module = Module;
    status('Starting the game… This may take a minute.');
    bootProgress.removeAttribute('value');
    await script('boxedwine.js');
    setTimeout(() => {
      if (!gameReady) status('Still starting… The first launch can take a little longer.');
    }, 60000);
  } catch (error) {
    log(error.stack || error);
    failBoot('Could not load the game. Check your connection and try again.');
  }
}
document.addEventListener('securitypolicyviolation', event => log('Blocked by page security policy: ' + event.violatedDirective));
playButton.onclick = startGame;
setInterval(() => { document.title = 'Lose Your Marbles · Together again'; updateAudio(); }, 1000);
