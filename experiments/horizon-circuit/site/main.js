import { renderer } from './gpu.js';
const $ = (selector) => document.querySelector(selector);
const storageKey = 'horizon.inputs.v1';
const keys = {
  ArrowUp: 1,
  KeyW: 1,
  ArrowDown: 2,
  KeyS: 2,
  ArrowLeft: 4,
  KeyA: 4,
  ArrowRight: 8,
  KeyD: 8,
  Space: 16,
};
const pressed = new Map();
const canvas = $('canvas');
let wasm,
  gpu,
  failed = false,
  ready = false,
  started = false,
  near = false,
  saved = false,
  paused = false,
  autoScale = 1,
  last = 0;
let mean = 16,
  frames = 0,
  dirty = true;
export const race = {};
function release() {
  pressed.clear();
  document.querySelectorAll('.down').forEach((b) => b.classList.remove('down'));
}
function fail(message) {
  failed = true;
  release();
  $('main').hidden = $('#status').hidden = $('#options').hidden = true;
  $('#failure').textContent = message;
  $('#failure').hidden = false;
  document.querySelectorAll('header button').forEach((b) => (b.hidden = true));
}
function store(length) {
  try {
    const data = new Uint8Array(wasm.memory.buffer, wasm.buffer(12), length);
    let raw = '';
    for (const byte of data) raw += String.fromCharCode(byte);
    localStorage.setItem(storageKey, btoa(raw));
  } catch {
    race.sessionOnly = true;
  }
}
function load() {
  try {
    const text = localStorage.getItem(storageKey);
    if (!text || text.length > 96000) return;
    const bytes = Uint8Array.from(atob(text), (x) => x.charCodeAt(0));
    new Uint8Array(wasm.memory.buffer, wasm.buffer(13), bytes.length).set(bytes);
    wasm.restore(bytes.length);
  } catch {
    /* An unreadable record never blocks a fresh start. */
  }
}
const clock = (ticks) => {
  const ms = Math.round((ticks * 1000) / 120);
  return (
    Math.floor(ms / 60000) +
    ':' +
    String(Math.floor(ms / 1000) % 60).padStart(2, '0') +
    '.' +
    String(ms % 1000).padStart(3, '0')
  );
};
function feedback(s) {
  if (paused) return 'Paused · Resume to drive';
  if (!started) return 'Hold ↑, W or Gas to start';
  if (s.wait) return String(Math.ceil(s.wait / 120));
  if (s.finished) {
    const result = s.invalid
      ? 'Invalid lap'
      : (s.improved ? 'New best' : 'Lap complete') + ' · ' + clock(s.ticks);
    const warning = race.sessionOnly ? '\nSession only · Storage unavailable' : '';
    return result + warning + '\nRetry to race again';
  }
  if (s.invalid) return 'Lap void · Retry for a time';
  if (s.hit) return 'Barrier contact';
  if (Math.abs(s.offset) > 6) return 'Loose gravel';
  if (s.ticks < 90) return 'GO';
  return s.speed ** 2 * s.peak > 14 ? 'Brake' : '';
}
function hud(s) {
  $('#hint').hidden = started;
  $('#clock').textContent = clock(s.ticks);
  $('#best').textContent = s.best ? clock(s.best) + (race.sessionOnly ? ' *' : '') : '—';
  $('#km').textContent = Math.round(s.speed * 3.6);
  $('#gates').textContent = 'GATE ' + Math.min(24, s.gates + 1) + ' / 24';
  $('progress').value = Math.max(0, s.progress);
  const notice = feedback(s);
  if ($('#notice').textContent !== notice) $('#notice').textContent = notice;
  if (!$('#diagnostics').hidden)
    $('#diagnostics').textContent =
      canvas.width +
      '×' +
      canvas.height +
      ' · ' +
      mean.toFixed(1) +
      ' ms · ' +
      Math.round(gpu.info.triangles / 1000) +
      'k △';
}
function action(id) {
  if (!ready || failed) return;
  if (id === 1) {
    started = true;
    saved = false;
    paused = false;
  }
  if (id === 2) {
    if (race.telemetry?.finished) return;
    paused = !paused;
  }
  wasm.action(id);
  release();
  last = 0;
  dirty = true;
  $('#pause').textContent = paused ? 'Resume' : 'Pause';
  if (!paused && (id === 1 || id === 2)) canvas.focus({ preventScroll: true });
}
function settings(open) {
  $('#options').hidden = !open;
  $('#menu').setAttribute('aria-expanded', String(open));
  if (open && started && !paused) action(2);
}
$('#menu').onclick = () => settings($('#options').hidden);
$('#close').onclick = () => {
  settings(false);
  $('#menu').focus();
};
$('#pause').onclick = () => {
  settings(false);
  action(2);
};
$('#retry').onclick = () => {
  settings(false);
  action(1);
};
$('#recover').onclick = () => {
  settings(false);
  action(3);
};
$('#camera').onclick = () => {
  near = !near;
  dirty = true;
  $('#camera').textContent = 'Camera · ' + (near ? 'Near' : 'Chase');
};
$('#stats').onchange = () => {
  $('#diagnostics').hidden = !$('#stats').checked;
  dirty = true;
};
$('#quality').onchange = $('#ghost').onchange = () => {
  dirty = true;
  autoScale = 1;
  frames = 0;
};
window.addEventListener('resize', () => {
  dirty = true;
});
window.addEventListener('keydown', (e) => {
  if (
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.target.matches?.('input,select') ||
    (e.code === 'Space' && e.target.matches?.('button,a'))
  )
    return;
  if (keys[e.code]) {
    e.preventDefault();
    if (!e.repeat) pressed.set(e.code, keys[e.code]);
  } else if (!e.repeat) {
    if (e.code === 'KeyP') $('#pause').click();
    if (e.code === 'KeyR') $('#retry').click();
    if (e.code === 'KeyC') $('#camera').click();
    if (e.code === 'KeyX') $('#recover').click();
    if (e.code === 'Escape') settings(false);
  }
});
window.addEventListener('keyup', (e) => pressed.delete(e.code));
for (const button of document.querySelectorAll('[data-bit]')) {
  button.oncontextmenu = (e) => e.preventDefault();
  button.onpointerdown = (e) => {
    e.preventDefault();
    button.setPointerCapture(e.pointerId);
    pressed.set(e.pointerId, Number(button.dataset.bit));
    button.classList.add('down');
  };
  button.onpointerup =
    button.onpointercancel =
    button.onlostpointercapture =
      (e) => {
        pressed.delete(e.pointerId);
        if (![...pressed.values()].includes(Number(button.dataset.bit)))
          button.classList.remove('down');
      };
}
function suspend() {
  release();
  last = 0;
  if (started && !paused) action(2);
}
window.addEventListener('blur', suspend);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) suspend();
  last = 0;
  dirty = true;
});

function tick(now) {
  if (failed) return;
  requestAnimationFrame(tick);
  if (document.hidden || !innerWidth || !innerHeight) return;
  let input = 0;
  for (const bit of pressed.values()) input |= bit;
  if (!started && (input & 3) !== 0 && !paused && $('#options').hidden) {
    started = true;
    last = 0;
    canvas.focus({ preventScroll: true });
  }
  if (!dirty && (!started || paused || race.telemetry?.finished)) {
    last = 0;
    return;
  }
  const dt = last ? (now - last) / 1000 : 0;
  const stamp = performance.now();
  const interval = last ? stamp - race.stamp : 0;
  race.stamp = stamp;
  last = now;
  dirty = false;
  const quality = $('#quality').value;
  if (interval > 0 && interval < 500) {
    mean += 0.08 * (interval - mean);
    if (quality === 'Auto' && ++frames % 60 === 0) {
      if (mean > 22) autoScale = Math.max(0.55, autoScale - 0.1);
      if (mean < 17.5) autoScale = Math.min(1, autoScale + 0.05);
    }
  }
  const scale =
    Math.min(
      devicePixelRatio,
      Math.sqrt(
        { Auto: 1250000, Eco: 440000, Fine: 2304000 }[quality] / (innerWidth * innerHeight),
      ),
    ) * (quality === 'Auto' ? autoScale : 1);
  const samples = quality === 'Fine' || (quality === 'Auto' && autoScale > 0.84) ? 4 : 1;
  gpu.resize(
    Math.max(1, Math.round(innerWidth * scale)),
    Math.max(1, Math.round(innerHeight * scale)),
    samples,
  );
  const begin = performance.now();
  wasm.frame(started ? dt : 0, input, innerWidth / innerHeight, Number(near));
  // Scene::prepare packs one small telemetry block next to the GPU uniforms.
  const data = new Float32Array(wasm.memory.buffer, wasm.buffer(11), 24);
  race.state = data.slice();
  const [
    ticks,
    wait,
    best,
    gates,
    progress,
    speed,
    offset,
    ,
    ,
    ,
    ,
    ,
    peak,
    hit,
    invalid,
    finished,
    ,
    improved,
    recorded,
  ] = data;
  const s = (race.telemetry = {
    ticks,
    wait,
    best,
    gates,
    progress,
    speed,
    offset,
    peak,
    hit,
    invalid,
    finished,
    improved,
    recorded,
  });
  race.input = input;
  if (improved && !saved) {
    store(best);
    saved = true;
  }
  const encode = performance.now();
  race.ghost = Boolean(recorded && $('#ghost').checked);
  gpu.draw(race.ghost, race.all);
  race.cpu = [encode - begin, performance.now() - encode];
  hud(s);
}
async function init() {
  if (!navigator.gpu)
    throw Error('WebGPU is unavailable. Use a compatible browser on HTTPS or localhost.');
  try {
    const response = await fetch('./horizon.wasm');
    if (!response.ok) throw Error('download failed');
    wasm = (await WebAssembly.instantiate(await response.arrayBuffer())).instance.exports;
    wasm.init();
  } catch (e) {
    throw Error('WebAssembly could not start. ' + e.message);
  }
  load();
  gpu = await renderer(canvas, wasm, fail, new URLSearchParams(location.search).has('benchmark'));
  if (failed) return;
  race.info = gpu.info;
  race.wasmBytes = wasm.memory.buffer.byteLength;
  ready = true;
  $('main').hidden = false;
  $('#status').hidden = true;
  requestAnimationFrame(tick);
}
init().catch((e) => fail(e.message));
