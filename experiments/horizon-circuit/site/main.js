import { renderer } from './gpu.js';
const $ = (selector) => document.querySelector(selector);
const storageKey = 'horizon.inputs.v2';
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
const contacts = new Map();
const buttons = [...document.querySelectorAll('[data-bit]')];
function inputFlags() {
  let input = 0;
  for (const bit of pressed.values()) input |= bit;
  for (const contact of contacts.values()) input |= contact.bit;
  return input;
}
function highlight() {
  const flags = inputFlags();
  for (const button of buttons) {
    const bit = Number(button.dataset.bit);
    button.classList.toggle('down', (flags & bit) === bit);
  }
}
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
  contacts.clear();
  highlight();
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
  if (paused) return 'Paused';
  if (!started)
    return matchMedia('(any-pointer: coarse)').matches ? 'Hold Gas to start' : 'Hold W or ↑ to start';
  if (s.wait) return String(Math.ceil(s.wait / 120));
  if (!s.finished) return '';
  if (s.invalid) return 'Invalid lap · Retry';
  if (!s.improved) return 'Lap complete';
  const warning = race.sessionOnly ? '\nBest saved in this tab only' : '';
  return 'New best · ' + clock(s.ticks) + warning;
}
// Keep driving cues available to screen readers without covering the road.
function eventText(s) {
  if (!started || paused || s.finished || s.wait) return '';
  if (s.invalid) return 'Invalid lap. Retry to set a time.';
  if (s.hit) return 'Barrier contact';
  if (Math.abs(s.offset) > 6) return 'Loose gravel';
  if (Math.abs(s.side) > 1.6) return 'Drifting';
  if (s.speed ** 2 * s.peak > 22) return 'Brake';
  return s.ticks < 90 ? 'Go' : '';
}
function hud(s) {
  $('#times').hidden = s.finished && s.improved;
  $('#speed').hidden = s.finished;
  $('#clock').textContent = clock(s.ticks);
  $('#invalid').hidden = !s.invalid;
  $('#record').hidden = !s.best;
  if (s.best) $('#best').textContent = clock(s.best) + (race.sessionOnly ? ' *' : '');
  $('#km').textContent = Math.round(s.speed * 3.6);
  $('progress').value = Math.max(0, s.progress);
  $('#notice').classList.toggle('count', started && !paused && !!s.wait);
  const event = eventText(s);
  if ($('#events').textContent !== event) $('#events').textContent = event;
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
  const label = paused ? 'Resume' : 'Pause';
  $('#pause').setAttribute('aria-label', label);
  $('#pause').title = label + ' (P)';
  if (!paused && (id === 1 || id === 2)) canvas.focus({ preventScroll: true });
}
function settings(open) {
  $('#options').hidden = !open;
  $('#touch').inert = open;
  $('#menu').setAttribute('aria-expanded', String(open));
  if (open) {
    if (started && !paused) action(2);
    else release();
    $('#quality').focus({ preventScroll: true });
  }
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
  if (e.code === 'Escape' && !$('#options').hidden) {
    $('#close').click();
    return;
  }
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
    if (!e.repeat && driving()) {
      pressed.set(e.code, keys[e.code]);
      highlight();
    }
  } else if (!e.repeat) {
    if (e.code === 'KeyP') $('#pause').click();
    if (e.code === 'KeyR') $('#retry').click();
    if (e.code === 'KeyC') $('#camera').click();
    if (e.code === 'KeyX') $('#recover').click();
  }
});
window.addEventListener('keyup', (e) => {
  if (pressed.delete(e.code)) highlight();
});
function driving() {
  return ready && !failed && !paused && !race.telemetry?.finished && $('#options').hidden;
}
// A contact owns a zone until its own terminal event. Only the steering
// zone has a neutral band. A wandering Gas thumb never becomes Brake.
function move(contact, e) {
  if (contact.zone === 'steering') {
    const rect = $('#steering').getBoundingClientRect();
    const dx = e.clientX - rect.left - rect.width / 2;
    contact.bit = Math.abs(dx) < 10 ? 0 : dx < 0 ? 4 : 8;
  } else if (contact.zone === 'throttle') {
    const split = $('[data-bit="1"]').getBoundingClientRect().top - 2;
    // Small hysteresis at the seam prevents flicker.
    const margin = contact.bit === 17 ? 4 : -4;
    contact.bit = e.clientY < split + margin ? 17 : 1;
  }
  highlight();
}
const touch = $('#touch');
touch.oncontextmenu = (e) => e.preventDefault();
touch.onpointerdown = (e) => {
  if (e.button !== 0 || !driving()) return;
  e.preventDefault();
  const button = e.target.closest('button');
  const zone = e.target.closest('#steering,#throttle')?.id;
  const contact = { zone, bit: Number(button?.dataset.bit || 0), owner: e.target };
  contacts.set(e.pointerId, contact);
  // Window listeners also handle a pointer ending outside the pad when
  // capture is unavailable or the active pointer has already gone away.
  try {
    e.target.setPointerCapture(e.pointerId);
  } catch {
    // Leave the matching up/cancel listener in charge.
  }
  move(contact, e);
};
window.addEventListener('pointermove', (e) => {
  const contact = contacts.get(e.pointerId);
  if (contact) move(contact, e);
});
function end(e) {
  const contact = contacts.get(e.pointerId);
  if (!contact) return;
  if (
    e.type === 'lostpointercapture' &&
    (e.target !== contact.owner || contact.owner.hasPointerCapture(e.pointerId))
  )
    return;
  contacts.delete(e.pointerId);
  highlight();
}
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
  window.addEventListener(type, end, true);
function suspend() {
  release();
  last = 0;
  if (started && !paused) action(2);
}
window.addEventListener('blur', suspend);
window.addEventListener('pagehide', suspend);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) suspend();
  last = 0;
  dirty = true;
});

function tick(now) {
  if (failed) return;
  requestAnimationFrame(tick);
  if (document.hidden || !innerWidth || !innerHeight) return;
  const input = inputFlags();
  if (!started && (input & 3) !== 0 && !paused && $('#options').hidden) {
    started = true;
    last = 0;
    if (!contacts.size) canvas.focus({ preventScroll: true });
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
  wasm.frame(
    started ? dt : 0,
    input,
    innerWidth / innerHeight,
    Number(near) | (samples === 1 ? 2 : 0),
  );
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
    side,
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
    side,
    peak,
    hit,
    invalid,
    finished,
    improved,
    recorded,
  });
  race.input = data[23];
  if (finished) release();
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
