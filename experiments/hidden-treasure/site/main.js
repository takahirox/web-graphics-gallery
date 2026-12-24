import { adapter, neutral } from './xr.js';
import { Renderer } from './gpu.js';
import { Game } from './game.js';
import { camera } from './camera.js';

const $ = (id) => document.getElementById(id);
const canvas = document.querySelector('canvas'),
  root = document.querySelector('main');
const show = (id, on, text) => {
  const el = $(id);
  el.hidden = !on;
  if (text != null && el.textContent !== text) el.textContent = text;
};
const on = (id, fn) => ($(id).onclick = fn);
export let app;
let context,
  format,
  view,
  previous,
  dirty = true;
function update() {
  const g = app,
    { mode, w, phase, unmapped, ready, count, goal } = g;
  const home = mode === 'home',
    ar = mode === 'ar';
  const hide = ready && phase === 'hide',
    seek = ready && phase === 'seek',
    pass = ready && phase === 'pass',
    done = ready && phase === 'done';
  show('home', home);
  show('play', !home);
  show('exit', !home);
  root.querySelector('a').hidden = !home;
  root.classList.toggle('covered', !!g.covered);
  canvas.hidden = ar;
  show('mode', !ar, 'Preview · simulated');
  root.classList.toggle('playing', ar && (hide || seek));
  if (home) {
    $('ar').disabled = !g.ar || g.lost;
    $('preview').disabled = !!g.lost;
    show(
      'error',
      true,
      g.error ||
        (!g.ar ? 'AR unavailable here. Requires WebGPU XR, hit tests and a touch overlay.' : ''),
    );
    return;
  }
  show(
    'progress',
    !pass && !done,
    !ready
      ? 'Paused'
      : hide
        ? 'Hide · ' + count + ' / ' + goal
        : 'Found · ' + w.status(5) + ' / ' + goal,
  );
  show('tools', !ar && (hide || seek));
  if (!hide) $('miss').hidden = true;
  show('cycle', count > 1, '#' + (g.index + 1));
  $('cycle').ariaLabel = 'Selected chest ' + (g.index + 1) + ', select next';
  $('undo').disabled = !w.status(7);
  show('undo', hide && !g.moving && !!w.status(7));
  $('edits').hidden = !hide || g.moving || (!count && !w.status(7));
  for (const id of ['move', 'remove']) show(id, count > 0);
  show('cancel', g.moving && hide);
  show('retry', ar && !ready);
  show('restart', ar && !ready);
  show('repair', ar && (seek || hide || pass));
  let label = '',
    tip = '',
    title = '',
    copy = '';
  if (!ready) {
    tip = unmapped
      ? 'Room position lost. Face a familiar area and retry, or start a new round.'
      : 'Face a well-lit, textured area.';
  } else if (hide) {
    if (!g.aiming) label = 'Finish hiding';
    if (g.pending) tip = 'Checking surface…';
    else if (g.moving) tip = 'Tap a clear spot to move #' + (g.index + 1);
    else if (!g.aiming) tip = 'Tap a chest to edit';
    else if (!ar) tip = 'Tap the floor · Drag to explore';
    else tip = 'Tap a floor or table' + (g.xr.depthMode === 'off' ? ' · No depth' : '');
  } else if (pass) {
    title = 'Pass the phone';
    copy = ar
      ? 'Keep the camera uncovered. Seeker, tap when ready.' +
        (g.xr.depthMode === 'off' ? ' No depth. Furniture won’t block collection.' : '')
      : 'Seeker, take the phone and start when ready.';
    label = 'Start hunt';
  } else if (seek) {
    tip = 'Tap a visible chest within 1.85 m';
  } else if (done) {
    title = 'All found';
    copy =
      goal +
      ' collected in ' +
      (w.status(6) / 1000).toFixed(1) +
      ' seconds. Trade places for another hunt.';
    label = 'Swap & replay';
  }
  show('tip', true, g.notice || tip);
  show('message', !!title);
  if (title) {
    root.querySelector('h2').textContent = title;
    $('message').querySelector('p').textContent = copy;
  }
  show('action', !!label, label);
  $('action').disabled = !!g.pending;
}
function resetView() {
  view = { az: 0, el: 0.43, r: 0.88, target: [0.08, 0, 0] };
  previous = null;
  dirty = true;
}
function shift(dx, dz) {
  const { target, az } = view;
  const clamp = (x) => Math.max(-1.45, Math.min(1.45, x));
  target[0] = clamp(target[0] + dx * Math.cos(az) + dz * Math.sin(az));
  target[2] = clamp(target[2] + dz * Math.cos(az) - dx * Math.sin(az));
}
function controls() {
  const g = app;
  root.addEventListener('beforexrselect', (e) => {
    if (e.target !== root || !root.classList.contains('playing') || g.covered) e.preventDefault();
  });
  on('ar', () => {
    $('ar').disabled = $('preview').disabled = true;
    g.goal = +$('count').value;
    g.xr.start(root);
  });
  on('preview', () => {
    g.mode = 'preview';
    $('count').disabled = false;
    g.start(+$('count').value);
  });
  on('exit', () => {
    if (g.mode === 'ar') g.xr.stop('AR ended.');
    else g.leave('');
  });
  on('action', () => g.action());
  on('restart', () => g.start(g.goal));
  on('repair', () => g.retry());
  on('retry', () => g.retry());
  for (const name of ['cycle', 'move', 'remove', 'undo', 'cancel']) on(name, () => g.edit(name));
  on('left', () => (view.az -= 0.24));
  on('right', () => (view.az += 0.24));
  on('closer', () => (view.r = Math.max(0.38, view.r - 0.18)));
  on('away', () => (view.r = Math.min(2.2, view.r + 0.18)));
  const pointers = new Set();
  let drag;
  const free = (el) => el === (g.mode === 'ar' ? root : canvas);
  function cancel() {
    if (drag?.touch && drag.touch === g.touch) g.cancelTouch();
    drag = null;
  }
  window.addEventListener(
    'pointerdown',
    (e) => {
      pointers.add(e.pointerId);
      if (pointers.size !== 1 || !e.isPrimary || e.button !== 0) return cancel();
      if (!free(e.target) || g.mode === 'home') return;
      const box = e.target.getBoundingClientRect();
      const uv = [(e.clientX - box.x) / box.width, (e.clientY - box.y) / box.height];
      const touch = g.beginTouch(uv);
      if (!touch) return;
      drag = { start: e, last: e, touch };
      if (e.isTrusted) e.target.setPointerCapture(e.pointerId);
    },
    true,
  );
  window.addEventListener('pointermove', (e) => {
    if (!drag || drag.start.pointerId !== e.pointerId) return;
    const { start, last } = drag;
    if (!drag.moved && Math.hypot(start.clientX - e.clientX, start.clientY - e.clientY) <= 9)
      return;
    if (drag.touch === g.touch) g.cancelTouch();
    drag.moved = true;
    if (g.mode === 'preview') {
      const k = (1.25 * view.r) / innerHeight;
      shift((last.clientX - e.clientX) * k, (last.clientY - e.clientY) * k * 1.7);
    }
    drag.last = e;
  });
  window.addEventListener(
    'pointerup',
    (e) => {
      pointers.delete(e.pointerId);
      if (!drag || drag.start.pointerId !== e.pointerId) return;
      const { start, moved, touch } = drag;
      if (
        moved ||
        Math.hypot(start.clientX - e.clientX, start.clientY - e.clientY) > 9 ||
        e.timeStamp - start.timeStamp > 500 ||
        !free(document.elementFromPoint(e.clientX, e.clientY))
      )
        return cancel();
      drag = null;
      g.releaseTouch(touch);
    },
    true,
  );
  window.addEventListener(
    'pointercancel',
    (e) => {
      pointers.delete(e.pointerId);
      cancel();
    },
    true,
  );
  window.addEventListener('lostpointercapture', cancel);
  function interruptInput() {
    cancel();
    if (g.pending || g.touch) g.invalidate({ keepObstructions: true });
    g.screen = null;
  }
  window.addEventListener('blur', () => {
    pointers.clear();
    interruptInput();
  });
  window.addEventListener('keydown', (e) => {
    if (g.mode !== 'preview' || !['hide', 'seek'].includes(g.phase)) return;
    if (e.target === canvas && ['Enter', ' '].includes(e.key)) {
      e.preventDefault();
      if (!e.repeat) g.releaseTouch(g.beginTouch([0.5, 0.5]));
      return;
    }
    const dir = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
      e.key
    ];
    if (dir) {
      e.preventDefault();
      shift(dir[0] * 0.1, dir[1] * 0.1);
    }
  });
  window.addEventListener('resize', () => {
    dirty = true;
    interruptInput();
  });
}
export function parlor(orbit, objects, rays = 8, profile = false) {
  const size = [canvas.width, canvas.height];
  const color = context.getCurrentTexture().createView();
  return {
    room: true,
    format,
    size,
    viewport: { x: 0, y: 0, width: size[0], height: size[1] },
    color,
    camera: camera(orbit, ...size),
    objects,
    rays,
    light: neutral(),
    profile,
  };
}
// Keep the preview eye outside the sofa and reject obscured floor hits.
// Raster depth handles the exact sofa silhouette when seeking.
function inSofa([x, y, z]) {
  return x < -0.07 && x > -1.89 && z > 0.18 && z < 1.02 && y < (z < 0.5 ? 0.84 : 0.61);
}
function sofaBetween(eye, target) {
  for (let i = 1; i <= 30; i++) {
    if (inSofa(eye.map((v, j) => v + ((target[j] - v) * i) / 30))) return true;
  }
  return false;
}
async function loop(time) {
  const g = app;
  if (g.lost) return;
  if (g.mode !== 'ar') {
    const scale = Math.min(devicePixelRatio, Math.sqrt(1050000 / (innerWidth * innerHeight)));
    const changed = dirty;
    if (dirty) {
      canvas.width = Math.floor(innerWidth * scale);
      canvas.height = Math.floor(innerHeight * scale);
      dirty = false;
    }
    if (g.mode === 'home') {
      if (!changed) {
        requestAnimationFrame(loop);
        return;
      }
      const wide = innerWidth >= 740;
      const orbit = {
        az: wide ? 0.46 : 0.27,
        el: 0.36,
        r: wide ? 0.59 : 0.72,
        target: wide ? [-0.095, 0.079, 0.06] : [0.045, -0.078, 0],
      };
      await g.renderer.draw(parlor(orbit, [[0.045, 0, 0, 0, 1, 1.3, 0, 0]]));
    } else {
      const seek = ['open', 'seek'].includes(g.phase);
      const target = [view.target[0], seek ? 0.075 : 0, view.target[2]];
      let r = view.r;
      while (r < 2.2 && inSofa(camera({ ...view, r, target }, canvas.width, canvas.height).eye))
        r += 0.12;
      const v = parlor({ ...view, r, target });
      let hit;
      if (g.aiming && g.touch) {
        const { ray } = g.touch;
        const p = ray.at(-ray.eye[1] / ray.dir[1]);
        const [x, , z] = p;
        if (
          ray.dir[1] < 0 &&
          Math.max(Math.abs(x), Math.abs(z)) < 1.6 &&
          !(x < 0.063 && z > 0.055 && z < 1.15) &&
          !sofaBetween(ray.eye, p)
        )
          hit = { p, yaw: Math.atan2(ray.eye[0] - x, ray.eye[2] - z) };
      }
      await g.render({
        views: [v],
        eye: v.camera.eye,
        time,
        hit,
        dt: previous ? Math.min(150, time - previous) : 16,
        light: v.light,
        rays: v.rays,
      });
      previous = time;
    }
  }
  requestAnimationFrame(loop);
}
async function init() {
  const [{ device, ar, info }, { instance }, code] = await Promise.all([
    adapter(),
    WebAssembly.instantiateStreaming(fetch('treasure.wasm')),
    fetch('treasure.wgsl').then((r) => r.text()),
  ]);
  const w = instance.exports;
  format = navigator.gpu.getPreferredCanvasFormat();
  context = canvas.getContext('webgpu');
  context.configure({ device, format, alphaMode: 'opaque' });
  const renderer = new Renderer(device, w, code);
  app = new Game(w, renderer, update);
  Object.assign(app, { info, ar, resetView });
  app.markMiss = ([u, v]) => {
    const miss = $('miss');
    miss.hidden = false;
    miss.style.left = 100 * u + '%';
    miss.style.top = 100 * v + '%';
    miss.animate([{ opacity: 1 }, { opacity: 0 }], 600);
  };
  device.lost.then(() => {
    app.lost = true;
    app.xr.stop('Graphics device lost. Reload to start a new round.');
  });
  device.onuncapturederror = (e) => {
    app.lost = true;
    app.xr.stop('WebGPU rendering failed. Reload to restart.');
    console.error(e.error.message);
  };
  controls();
  resetView();
  update();
  requestAnimationFrame(loop);
}
init().catch((e) => ($('error').textContent = e.message));
