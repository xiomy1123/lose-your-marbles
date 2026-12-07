const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const code = fs.readFileSync(path.join(root, 'player.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const results = [];
function pass(name) { results.push(name); }
(async () => {
  const nodes = new Map();
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, {id, value:'', textContent:'', checked:true, hidden:false, style:{}, addEventListener(){}, appendChild(){}, focus(){}, removeAttribute(){}});
    return nodes.get(id);
  }
  let sandbox;
  const loadedScripts = [];
  const document = {
    getElementById: node, addEventListener(){}, createElement: tag => ({tag, style:{}}),
    head: {appendChild(element) {
      loadedScripts.push(element);
      if (element.src?.endsWith('boxedwine-shell.js')) {
        vm.runInContext('let Config = {}; var Module = {boxedwinePresentFrame(){}, boxedwinePresentSoftwareFrame(){}}; function loadFile(){}; function fetchServerJitCache() {throw new Error("Unpinned JIT archive requested");}; function failArchiveSetup(error){throw error;}', sandbox);
      }
      element.onload?.();
    }}
  };
  sandbox = vm.createContext({document, location:{href:'https://example.invalid/marbles/?p=EVIL.EXE&app=https://evil.invalid/a.zip&network=true&storage=hostfolder'}, window:null,
    URL, URLSearchParams, Blob, Response, Uint8Array, crypto:crypto.webcrypto, performance, crossOriginIsolated:true,
    setInterval(){}, setTimeout(){}, caches:{open:async()=>({match:async()=>undefined})},
    fetch: async () => {throw new Error('Unexpected test fetch');}});
  sandbox.window = sandbox;
  vm.runInContext(code, sandbox);
  const good = new Blob(['security test']);
  const hash = crypto.createHash('sha256').update('security test').digest('hex');
  sandbox.good = good; sandbox.hash = hash;
  await vm.runInContext('verifyBlob(good, good.size, hash)', sandbox);
  await assert.rejects(vm.runInContext('verifyBlob(good, good.size + 1, hash)', sandbox), /size check failed/);
  await assert.rejects(vm.runInContext('verifyBlob(good, good.size, "0".repeat(64))', sandbox), /integrity check failed/);
  pass('Integrity checks accept valid data and reject wrong sizes and hashes');
  await assert.rejects(vm.runInContext('script("https://evil.invalid/payload.js")', sandbox), /Unapproved/);
  await vm.runInContext('script("fsfs.js")', sandbox);
  assert.match(loadedScripts[0].integrity, /^sha384-/);
  assert.equal(loadedScripts[0].crossOrigin, 'anonymous');
  pass('Runtime script loader rejects unapproved paths and requires integrity metadata');
  let removed = false, downloaded = false;
  sandbox.caches = {open: async()=>({match:async()=>new Response('corrupt'), delete:async()=>{removed=true;}})};
  sandbox.fetch = async()=>{downloaded=true;throw new Error('Test stopped fresh download');};
  await assert.rejects(vm.runInContext('loadRoot()', sandbox), /Test stopped/);
  assert.ok(removed && downloaded);
  pass('Corrupted cached runtime is deleted and a fresh download is attempted');
  // Exercise launcher configuration with fake archive bytes; this tests URL handling
  // without starting a browser or executing the guest Windows program.
  vm.runInContext('loadRoot = async()=>"blob:test-root"; verifyBlob = async()=>new ArrayBuffer(8)', sandbox);
  sandbox.fetch = async url => {assert.equal(String(url),'https://example.invalid/marbles/boxedwine.wasm');return new Response('stub');};
  await vm.runInContext('startGame()', sandbox);
  const configured = vm.runInContext('Config.urlParams', sandbox);
  const params = new URLSearchParams(configured);
  assert.equal(params.get('p'), 'MARBLES.EXE');
  assert.equal(params.get('app'), 'marbles.zip');
  assert.equal(params.get('network'), 'off');
  assert.equal(params.get('storage'), 'indexeddb');
  assert.equal(params.get('rootBase'), 'https://example.invalid/marbles/');
  assert.ok(!configured.includes('evil.invalid') && !configured.includes('hostfolder'));
  assert.equal(vm.runInContext('(() => {let completed=false;fetchServerJitCache(()=>{completed=true;});return completed;})()', sandbox), true);
  pass('Optional unpinned server JIT archives are disabled without disabling runtime JIT');
  pass('Malicious shared-link parameters cannot change executable, archive, storage mode, or networking');
  const inline = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.ok(inline.length >= 3);
  for (const [, attrs, body] of inline) {
    assert.match(attrs,/\bsrc=/); assert.equal(body.trim(),'');
    const src = attrs.match(/src="([^"]+)"/)[1];
    const integrity = attrs.match(/integrity="([^"]+)"/)[1];
    const expected = 'sha384-'+crypto.createHash('sha384').update(fs.readFileSync(path.join(root,src))).digest('base64');
    assert.equal(integrity,expected,src);
  }
  pass('HTML has no inline scripts and every entry script integrity hash matches');
  assert.match(html, /http-equiv="Content-Security-Policy"/);
  assert.match(html, /connect-src 'self' blob:/);
  assert.match(html, /form-action 'none'/);
  assert.match(html, /object-src 'none'/);
  assert.ok(!html.includes("'unsafe-eval'"));
  assert.ok(!code.includes('setup.textContent') && !code.includes('createElement(\'script\').textContent'));
  pass('Page policy blocks external connections, forms and plug-ins, without general JavaScript eval');
  const sw = fs.readFileSync(path.join(root,'coi-serviceworker.js'),'utf8');
  for (const token of ['camera=()', 'microphone=()', 'geolocation=()', 'clipboard-read=()', 'frame-ancestors']) assert.ok(sw.includes(token));
  pass('Controlled responses deny sensitive device permissions and framing');
  const integrity = vm.runInContext('SCRIPT_INTEGRITY', sandbox);
  for (const [file, value] of Object.entries(integrity)) {
    assert.equal(value,'sha384-'+crypto.createHash('sha384').update(fs.readFileSync(path.join(root,file))).digest('base64'),file);
  }
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'runtime.json')));
  const archive=Buffer.concat(manifest.parts.map(f=>fs.readFileSync(path.join(root,f))));
  assert.equal(archive.length,manifest.bytes);
  assert.equal(crypto.createHash('sha256').update(archive).digest('hex'),manifest.sha256);
  for (const [file, prefix] of [['boxedwine.wasm','WASM'],['marbles.zip','GAME']]) {
    const data=fs.readFileSync(path.join(root,file));
    assert.equal(vm.runInContext(prefix+'_BYTES',sandbox),data.length);
    assert.equal(vm.runInContext(prefix+'_SHA256',sandbox),crypto.createHash('sha256').update(data).digest('hex'));
  }
  pass('Pinned script, WASM, game and assembled Wine archive hashes match the shipped assets');
  console.log(JSON.stringify({passed:results.length, checks:results},null,2));
})().catch(error => { console.error(error); process.exitCode=1; });
