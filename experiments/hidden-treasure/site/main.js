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
    { mode, w, phase, manual, ready, count, goal } = g;
  const home = mode === 'home',
    ar = mode === 'ar';
  const surveying = g.surveying;
  const playing = ready && !surveying;
  const hide = playing && phase === 'hide',
    seek = playing && phase === 'seek',
    pass = playing && phase === 'pass',
    done = playing && phase === 'done';
  show('home', home);
  show('play', !home);
  show('exit', !home);
  root.querySelector('a').hidden = !home;
  root.classList.toggle('covered', !!g.coverHandoff);
  canvas.hidden = ar;
  show('mode', !ar, 'Preview · simulated');
  if (home) {
    show('ar', true, g.saved ? 'Recover AR' : 'Start AR');
    $('ar').disabled = !g.ar || g.lost;
    $('preview').disabled = !!g.lost;
    show('preview', true, g.saved ? 'Discard & preview' : 'Play preview');
    $('count').disabled = !!g.saved;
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
      : surveying
        ? 'Landmarks'
        : hide
          ? 'Hide · ' + count + ' / ' + goal
          : 'Found · ' + w.status(5) + ' / ' + goal,
  );
  show('tools', !ar && (hide || seek));
  show('aim', (hide && g.aiming) || seek || (ready && surveying));
  $('aim').classList.toggle('lit', !!(seek ? g.id : g.target));

  show('cycle', count > 1, '#' + (g.index + 1));
  $('undo').disabled = !w.status(7);
  show('undo', hide && !g.moving && !!w.status(7));
  $('edits').hidden = !hide || g.moving || (!count && !w.status(7));
  for (const id of ['move', 'remove']) show(id, count > 0);
  show('cancel', g.moving && hide);
  show('repair', ar && !manual && phase !== 'survey' && (!ready || hide || seek || pass));
  show('retry', ar && surveying && !!w.status(3));
  show('restart', ar && (manual || !ready));
  const letter = 'ABC'[w.status(3)];
  let label = '',
    tip = '',
    title = '',
    copy = '',
    enabled = true;
  if (!ready) {
    tip =
      g.xr.depthMode === 'probing'
        ? 'Checking room depth…'
        : 'Hold still. Face a familiar, well-lit textured area.';
  } else if (surveying) {
    label = (manual ? 'Match ' : 'Mark ') + letter;
    enabled = !!g.target;
    tip = manual
      ? 'Aim at the same fixed points in order · ' + letter
      : 'Both players remember A, B, C on a flat surface. Make a wide triangle with unequal sides, 0.6–4 m apart. Finish at your shared start.';
    if (g.xr.depthMode === 'off' && !w.status(3))
      tip = 'AR without depth. Furniture cannot hide chests or block collection. ' + tip;
  } else if (hide) {
    label = g.moving ? 'Place again' : g.aiming ? 'Place #' + (count + 1) : 'Finish hiding';
    enabled = !g.aiming || !!g.target;
    tip = ar
      ? g.aiming
        ? 'Aim at a clear, level surface.'
        : ''
      : 'Drag or use arrows to move · ↶ ↷ to orbit';
  } else if (pass) {
    title = 'Pass the phone';
    copy = ar
      ? 'Return to the shared start. Keep the camera uncovered. Seeker, tap when ready.'
      : 'Seeker, take the phone and start when ready.';
    label = 'Start hunt';
  } else if (seek) {
    label = 'Collect';
    enabled = !!g.id;
    tip = ar ? 'Center a nearby chest.' : 'Drag to explore · Center a nearby chest.';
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
  $('action').disabled = !enabled || !!g.pending;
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
  root.addEventListener('beforexrselect', (e) => e.preventDefault());
  on('ar', () => {
    $('ar').disabled = $('preview').disabled = true;
    if (!g.saved) g.goal = +$('count').value;
    g.xr.start(root, g.saved);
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
  on('repair', () => g.repair());
  on('retry', () => g.repair());
  for (const name of ['cycle', 'move', 'remove', 'undo', 'cancel']) on(name, () => g.edit(name));
  on('left', () => (view.az -= 0.24));
  on('right', () => (view.az += 0.24));
  on('closer', () => (view.r = Math.max(0.38, view.r - 0.18)));
  on('away', () => (view.r = Math.min(2.2, view.r + 0.18)));
  let drag;
  canvas.onpointerdown = (e) => {
    drag = e;
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onlostpointercapture = () => (drag = null);
  canvas.onpointermove = (e) => {
    if (!drag || g.mode !== 'preview' || !['hide', 'seek'].includes(g.phase)) return;
    const k = (1.25 * view.r) / innerHeight;
    shift((drag.clientX - e.clientX) * k, (drag.clientY - e.clientY) * k * 1.7);
    drag = e;
  };
  window.addEventListener('keydown', (e) => {
    if (g.mode !== 'preview' || !['hide', 'seek'].includes(g.phase)) return;
    const dir = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
      e.key
    ];
    if (dir) {
      e.preventDefault();
      shift(dir[0] * 0.1, dir[1] * 0.1);
    }
  });
  window.addEventListener('resize', () => (dirty = true));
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
      const [x, , z] = target;
      const blocked = (x < 0.063 && z > 0.055 && z < 1.15) || sofaBetween(v.camera.eye, target);
      const hit = g.aiming && !blocked ? { p: target, yaw: view.az, anchorYaw: view.az } : null;
      await g.render({
        views: [v],
        eye: v.camera.eye,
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
