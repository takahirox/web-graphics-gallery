import { laboratory } from './gpu.js';

const $ = (s) => document.querySelector(s);
const canvas = $('canvas');
let stopped = false;
function fail(message) {
  stopped = true;
  $('footer').hidden = $('#status').hidden = $('#meter').hidden = $('#stats').hidden = true;
  $('#failure').textContent = message + ' Try reloading in a WebGPU browser over HTTPS.';
  $('#failure').hidden = false;
  canvas.tabIndex = -1;
}

export let lab;
try {
  lab = await laboratory(canvas, fail);
  if (!stopped) run();
} catch (error) {
  fail(error.message);
}

function run() {
  const quality = $('#quality');
  const pointers = new Map();
  let gesture;
  let paused = false,
    dirty = true,
    pending = 0,
    last = 0,
    average = 0,
    scale = 1;
  let input = {};
  function schedule() {
    if (!pending && !document.hidden && !stopped) pending = requestAnimationFrame(update);
  }

  function request() {
    dirty = true;
    schedule();
  }

  function resize() {
    const limit = (lab.info.detail ? 1440 : 840) * scale;
    const ratio = Math.min(devicePixelRatio, limit / Math.max(innerWidth, innerHeight));
    lab.resize(
      Math.max(1, Math.round(innerWidth * ratio)),
      Math.max(1, Math.round(innerHeight * ratio)),
    );
    request();
  }

  function reset() {
    const detail =
      quality.value === 'Fine' ||
      (quality.value === 'Auto' &&
        !lab.info.fallback &&
        !matchMedia('(pointer: coarse)').matches &&
        innerWidth >= 760);
    lab.reset(detail);
    pointers.clear();
    input = {};
    last = average = 0;
    scale = quality.value === 'Auto' && lab.info.fallback ? 0.7 : 1;
    resize();
  }

  function update(now) {
    pending = 0;
    if (stopped || document.hidden) return;
    try {
      const delta = last ? now - last : 0;
      last = now;
      if (delta > 0) average = average ? average * 0.9 + delta * 0.1 : delta;
      const steps = lab.steps(paused ? 0 : delta / 1000);
      if (dirty || steps) {
        lab.frame(steps, { ...input, jet: Number($('#jet').value) });
        input.dx = input.dy = 0;
        input.zoom = 1;
        if (steps && pointers.size !== 1) input.push = 0;
        dirty = false;
        const { count, side, width, height, frames, steps: total } = lab.info;
        $('#stats').textContent =
          `${count} drops · ${side}³ · ${width}×${height} · ${total} steps · ${average.toFixed(1)} ms`;
        if (
          !paused &&
          quality.value === 'Auto' &&
          frames % 30 === 0 &&
          average > 25 &&
          scale > 0.6
        ) {
          scale *= 0.8;
          resize();
        }
      }
      if (!paused) schedule();
    } catch (error) {
      fail(error.message);
    }
  }

  $('#meter').onclick = (e) => {
    $('#stats').hidden = !$('#stats').hidden;
    e.currentTarget.setAttribute('aria-expanded', String(!$('#stats').hidden));
  };
  $('#pause').onclick = (e) => {
    paused = !paused;
    e.currentTarget.textContent = paused ? 'Resume' : 'Pause';
    input.push = 0;
    last = 0;
    request();
  };
  $('#reset').onclick = () => {
    $('#jet').value = '1';
    reset();
  };
  quality.onchange = reset;
  window.onresize = resize;
  document.onvisibilitychange = () => {
    cancelAnimationFrame(pending);
    last = pending = 0;
    pointers.clear();
    input.push = 0;
    lab.steps(0);
    request();
  };

  function orbit(dx, dy, zoom = 1) {
    input.dx = (input.dx || 0) + dx;
    input.dy = (input.dy || 0) + dy;
    input.zoom = (input.zoom || 1) * zoom;
    input.push = 0;
    request();
  }
  function stir(x, y, side) {
    if (paused) return;
    Object.assign(input, { x, y, side, push: 1 });
    request();
  }
  canvas.onpointerdown = (e) => {
    canvas.classList.remove('keys');
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, e);
    // Only a fresh first contact can return to stirring after a pinch.
    if (pointers.size > 1) gesture = 'camera';
    else gesture = e.pointerType === 'touch' ? 'pending' : 'stir';
    if (gesture !== 'stir' || e.shiftKey || e.button !== 0) input.push = 0;
    else stir(e.clientX / innerWidth, e.clientY / innerHeight, 0);
  };
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.onpointermove = (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.clientX,
      dy = e.clientY - prev.clientY;
    if (gesture === 'pending') {
      // Measure from touch-down so small jitters while starting a pinch don't stir.
      if (Math.hypot(dx, dy) < 5) return;
      gesture = 'stir';
    }
    pointers.set(e.pointerId, e);
    if (pointers.size > 1) {
      const other = [...pointers.values()].find((a) => a !== e);
      const distance = (a) =>
        Math.max(10, Math.hypot(other.clientX - a.clientX, other.clientY - a.clientY));
      orbit(dx / 2, dy / 2, distance(e) / distance(prev));
    } else if (gesture === 'camera' || e.shiftKey || e.buttons !== 1) orbit(dx, dy);
    else stir(e.clientX / innerWidth, e.clientY / innerHeight, dx / 16);
  };
  canvas.onpointerup =
    canvas.onpointercancel =
    canvas.onlostpointercapture =
      (e) => {
        pointers.delete(e.pointerId);
      };
  canvas.onwheel = (e) => {
    e.preventDefault();
    orbit(0, 0, Math.exp(-e.deltaY * 0.001));
  };
  document.addEventListener('keydown', () => canvas.classList.add('keys'));
  canvas.onkeydown = (e) => {
    const keys = {
      ArrowLeft: [-12, 0],
      ArrowRight: [12, 0],
      ArrowUp: [0, 10],
      ArrowDown: [0, -10],
      '+': [0, 0, 1.1],
      '=': [0, 0, 1.1],
      '-': [0, 0, 0.91],
    };
    if (e.key === ' ') stir(0.5, 0.5, 0.6);
    else if (Object.hasOwn(keys, e.key)) orbit(...keys[e.key]);
    else return;
    e.preventDefault();
  };
  reset();
  $('#status').hidden = true;
  $('footer').hidden = false;
}
