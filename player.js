'use strict';
const playButton = document.getElementById('play');
const bootStatus = document.getElementById('boot-status');
const bootProgress = document.getElementById('boot-progress');
const logElement = document.getElementById('output');
const canvas = document.getElementById('canvas');
const welcome = document.getElementById('welcome');
const soundEnabled = document.getElementById('sound-enabled');
const baseURL = new URL('.', location.href).href;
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
  return new Promise((resolve, reject) => {
    const element = document.createElement('script');
    element.src = src;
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
async function loadRoot() {
  let archiveCache;
  const cacheKey = new URL('saved-wine11-v48.zip', baseURL).href;
  try {
    archiveCache = await caches.open('marbles-runtime-v48');
    const saved = await archiveCache.match(cacheKey);
    if (saved) {
      status('Loading saved emulator files…');
      log('Using saved emulator files.');
      return URL.createObjectURL(await saved.blob());
    }
  } catch (error) { log('Browser cache unavailable; downloading emulator files.'); }
  const response = await fetch(new URL('runtime.json', baseURL));
  if (!response.ok) throw new Error('Could not load runtime manifest');
  const manifest = await response.json();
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
      bootProgress.value = loaded;
      status('Loading the game… ' + Math.min(100, Math.round(loaded / manifest.bytes * 100)) + '%');
    }
    return new Blob(chunks);
  }));
  const archive = new Blob(buffers, {type: 'application/zip'});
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
    const response = await fetch('boxedwine-shell.js');
    if (!response.ok) throw new Error('Could not load the emulator launcher');
    const shell = await response.text();
    window.log = log;
    window.failBoot = failBoot;
    window.revealGame = revealGame;
    window.rootArchiveURL = rootURL;
    const params = new URLSearchParams({
      root: 'wine11.zip', rootBase: baseURL, app: 'marbles.zip', appBase: baseURL,
      p: 'MARBLES.EXE', registry: 'gdi,win95', resolution: '640x480', bpp: '8',
      audioFreq: '22050', extract: '1', auto: 'true', storage: 'indexeddb', rootfs: 'indexeddb'
    }).toString();
    const config = `\nConfig.urlParams=${JSON.stringify(params)};
Module.canvas=document.getElementById('canvas');
Module.print=window.log;Module.printErr=window.log;
Module.setStatus=function(text){if(text)window.log(text);};
Module.locateFile=function(path){return new URL(path,${JSON.stringify(baseURL)}).href;};
Module.onAbort=function(){window.failBoot('The game stopped loading. Please reload and try again.');};
var originalLoadFile=loadFile;
loadFile=function(prefix,name,callback){
 if(name==='wine11.zip')return fetch(window.rootArchiveURL).then(function(response){return response.arrayBuffer();}).then(function(buffer){var result=callback(new Uint8Array(buffer));URL.revokeObjectURL(window.rootArchiveURL);window.rootArchiveURL=null;return result;}).catch(failArchiveSetup);
 return originalLoadFile(prefix,name,callback);
};
['boxedwinePresentFrame','boxedwinePresentSoftwareFrame'].forEach(function(name){
 var present=Module[name];
 Module[name]=function(){var result=present.apply(this,arguments);window.revealGame();return result;};
});
window.Module=Module;window.boxedwineConfig=Config;`;
    const setup = document.createElement('script');
    setup.textContent = shell + config;
    document.head.appendChild(setup);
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
playButton.onclick = startGame;
setInterval(() => { document.title = 'Lose Your Marbles · Together again'; updateAudio(); }, 1000);
