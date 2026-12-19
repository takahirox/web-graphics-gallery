import { catalog, scene, camera, lighting, Budget } from './scene.js';
import { Renderer } from './gpu.js';
import { adapter, Immersion } from './xr.js';

const $ = (selector) => document.querySelector(selector);
const canvas = $('canvas'),
  root = $('main');
const error = (message) => {
  if (app.lost) message = 'Graphics device lost. Reload to reconnect.';
  $('#error').textContent = message;
  $('#error').hidden = !message;
};
function home() {
  return { az: 0.23, el: 0.31, r: 5.12, target: [0, 0.48, -0.33] };
}
export const app = { orbit: home(), budget: new Budget(), dusk: false, pending: null };

function ui() {
  if (app.lost) return;
  const { scene: s, pending } = app;
  const editing = pending == null && s.selected >= 0;
  const kind = pending >= 0 && pending != null ? pending : s.current[4];
  $('#selection').hidden = !editing && pending == null;
  $('#editing').hidden = !editing;
  $('#place').hidden = pending == null;
  $('#cancel').hidden = editing;
  if (app.ar) app.xr.clearTarget();
  $('#place').disabled = !!app.ar;
  if (kind != null) {
    const [name, size, color] = catalog[kind];
    $('#info').replaceChildren();
    const title = document.createElement('strong');
    title.textContent = name;
    $('#info').append(title, size);
    $('#colors button').style.setProperty('--color', color);
    const last = $('#colors button:last-child');
    last.title = kind === 5 ? 'Sea glass' : 'Graphite';
    last.setAttribute('aria-label', last.title);
    last.style.setProperty('--color', kind === 5 ? '#729990' : '#383740');
  }
  for (const [i, b] of [...$('#colors').children].entries())
    b.setAttribute('aria-pressed', editing && s.current[5] === i);
  for (const [i, b] of [...$('nav').children].entries())
    b.setAttribute('aria-pressed', pending === i);
  $('#undo').disabled = !(s.w.history() & 1);
  $('#redo').disabled = !(s.w.history() & 2);
  $('#reset').disabled = s.items.length === 0;
  canvas.style.cursor = pending == null ? 'grab' : 'crosshair';
  invalidate();
}
function act(op, arg, p) {
  if (app.lost) return false;
  app.pending = null;
  const ok = app.scene.edit(op, arg, p);
  error(ok ? '' : 'The room holds up to 16 pieces.');
  ui();
  return ok;
}
function choose(i) {
  if (app.lost) return;
  error('');
  app.pending = app.pending === i ? null : i;
  ui();
}
function commit(p) {
  if (app.pending == null) return false;
  return app.pending === -1 ? act('move', 0, p) : act('add', app.pending, p);
}
function supportsVase([x, , z], [cx, , cz, yaw, kind]) {
  // Keep the entire foot on the flat inset or inside the cabinet bevel (catalog.rs).
  const foot = 0.072;
  const dx = x - cx,
    dz = z - cz;
  if (kind === 2) return Math.hypot(dx, dz) + foot <= 0.438;
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  return Math.abs(c * dx - s * dz) + foot <= 0.719 && Math.abs(s * dx + c * dz) + foot <= 0.219;
}
function tap(u = 0.5, v = 0.5) {
  const { scene: s, orbit } = app;
  const { eye, ray } = camera(orbit, canvas.width, canvas.height);
  const d = ray(u, v);
  const index = s.w.pick(...eye, ...d, app.pending === -1 ? s.selected : -1);
  if (app.pending == null) {
    act('select', index);
    return;
  }
  const k = app.pending === -1 ? s.current[4] : app.pending;
  const support = k === 5 && index >= 0 ? s.items.subarray(index * 8, index * 8 + 8) : null;
  const elevated = support && (support[4] === 2 || support[4] === 4);
  const height = elevated ? support[1] + (support[4] === 2 ? 0.373 : 0.716) : 0;
  const t = (height - eye[1]) / d[1];
  const p = eye.map((x, i) => x + d[i] * t);
  if (elevated && (d[1] >= 0 || !supportsVase(p, support))) {
    error('Tap a flat spot on top of the table or cabinet.');
    return;
  }
  if (t <= 0 || !Number.isFinite(t) || Math.abs(p[0]) > 3.35 || p[2] < -2.17 || p[2] > 3.35) {
    error('Tap inside the studio floor.');
    return;
  }
  commit(p);
}
function setAR(value) {
  app.ar = value;
  app.pending = null;
  root.classList.toggle('xr', value);
  $('aside').hidden = true;
  $('#ar').textContent = value ? 'Exit AR' : 'Enter AR';
  app.scene = app.renderer.scene = value ? app.room : app.studio;
  if (!value) {
    $('#place').textContent = 'Place';
    app.room.edit('reset');
    app.room.w.clear_history();
  }
  error('');
  ui();
}
const controls = {
  enter: () => setAR(true),
  leave: () => setAR(false),
  error,
  pending: () => app.pending,
  commit,
  select: (i) => act('select', i),
  cycle: () => choose(((app.pending ?? app.scene.current[4] ?? -1) + 1) % catalog.length),
  tracked(hit, tracking) {
    if (app.lost) return;
    $('#place').disabled = !hit;
    const text = hit ? 'Place' : tracking ? 'Aim at a surface' : 'Tracking lost';
    if ($('#place').textContent !== text) $('#place').textContent = text;
  },
};
export function draw(options = {}) {
  const { orbit, budget, renderer, context, format } = app;
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  const scale = Math.min(devicePixelRatio, Math.sqrt(budget.pixels / (w * h)));
  const width = Math.max(1, Math.round(w * scale)),
    height = Math.max(1, Math.round(h * scale));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  renderer.studio(context, format, {
    camera: camera(orbit, width, height),
    light: lighting(app.dusk),
    rays: budget.rays,
    samples: budget.tier ? 4 : 1,
    ...options,
  });
}
let dirty = false,
  queued = false,
  last;
function invalidate() {
  if (app.ar || app.lost) return;
  dirty = true;
  if (queued) return;
  queued = true;
  requestAnimationFrame(render);
}
function render(time) {
  // One idle callback ends the run, regardless of how long a busy frame took.
  if (!dirty || app.ar || app.lost) {
    queued = false;
    last = undefined;
    return;
  }
  dirty = false;
  if (last != null) app.budget.sample(time - last);
  last = time;
  draw();
  requestAnimationFrame(render);
}
function inputs() {
  const on = (name, fn) => ($('#' + name).onclick = fn);
  const button = (parent, name, action) => {
    const b = document.createElement('button');
    b.title = name;
    b.setAttribute('aria-label', name);
    b.onclick = action;
    $(parent).append(b);
    return b;
  };
  catalog.forEach(([name], i) => {
    const b = button('nav', 'Add ' + name, () => choose(i));
    const img = new Image();
    img.alt = '';
    img.src = './piece-' + i + '.jpg';
    b.append(img, name.split(' ')[1]);
  });
  ['Original', 'Terracotta', 'Lagoon', 'Sand', 'Graphite'].forEach((name, i) => {
    const b = button('#colors', name, () => act('finish', i));
    b.style.setProperty('--color', ['', '#d15e38', '#295e5c', '#e8c99e', '#383740'][i]);
  });
  for (const op of ['reset', 'undo', 'redo', 'delete']) on(op, () => act(op));
  on('move', () => choose(-1));
  on('left', () => act('rotate', -1));
  on('right', () => act('rotate', 1));
  on('cancel', () => {
    app.pending = null;
    ui();
  });
  on('place', () => {
    if (app.ar) app.xr.confirm();
    else tap();
  });
  on('home', () => {
    app.orbit = home();
    invalidate();
  });
  on('light', () => {
    app.dusk = !app.dusk;
    $('#light').textContent = app.dusk ? '☾  Dusk' : '☼  Daylight';
    invalidate();
  });
  on('ar', async () => {
    $('#ar').disabled = true;
    if (app.ar) await app.xr.stop();
    else await app.xr.start(root);
    $('#ar').disabled = !!app.lost;
  });
  on('help', () => {
    $('aside').hidden = !$('aside').hidden;
  });
  on('close', () => {
    $('aside').hidden = true;
    $('#help').focus();
  });
  root.addEventListener('beforexrselect', (e) => {
    if (e.target.closest('button,aside,nav')) e.preventDefault();
  });
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const pointers = new Map();
  let start, dragged;
  function zoom(factor) {
    app.orbit.r = clamp(app.orbit.r * factor, 0.65, 9);
    invalidate();
  }
  function orbit(dx, dy) {
    app.orbit.az -= dx * 0.006;
    app.orbit.el = clamp(app.orbit.el + dy * 0.005, 0.03, 1.48);
    invalidate();
  }
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    start = [e.clientX, e.clientY];
    pointers.set(e.pointerId, start);
    dragged = pointers.size > 1;
  };
  canvas.onpointermove = (e) => {
    if (app.lost || !pointers.has(e.pointerId)) return;
    const [x, y] = pointers.get(e.pointerId);
    const dx = e.clientX - x,
      dy = e.clientY - y;
    if (Math.hypot(start[0] - e.clientX, start[1] - e.clientY) > 5) dragged = true;
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (!dragged) return;
    if (pointers.size === 2 || e.shiftKey) {
      const { az, target, r } = app.orbit;
      const scale = r / (canvas.clientHeight * pointers.size);
      target[0] = clamp(target[0] - dx * Math.cos(az) * scale, -3, 3);
      target[2] = clamp(target[2] + dx * Math.sin(az) * scale, -2, 3);
      target[1] = clamp(target[1] + dy * scale, 0, 2);
      if (pointers.size === 2) {
        const [a, b] = [...pointers].find(([id]) => id !== e.pointerId)[1];
        zoom(Math.hypot(x - a, y - b) / Math.max(1, Math.hypot(e.clientX - a, e.clientY - b)));
      }
      invalidate();
    } else orbit(dx, dy);
  };
  canvas.onpointerup = (e) => {
    pointers.delete(e.pointerId);
    if (!app.lost && !app.ar && !dragged)
      tap(e.clientX / canvas.clientWidth, e.clientY / canvas.clientHeight);
  };
  canvas.onpointercancel = (e) => {
    pointers.delete(e.pointerId);
    dragged = true;
  };
  canvas.onwheel = (e) => {
    e.preventDefault();
    zoom(Math.exp(e.deltaY * 0.001));
  };
  window.addEventListener('keydown', (e) => {
    if (app.lost) return;
    if (e.key === 'Escape') {
      $('aside').hidden = true;
      app.pending = null;
      ui();
    }
    if (app.ar || e.target !== canvas) return;
    const keys = {
      ArrowLeft: () => orbit(-18, 0),
      ArrowRight: () => orbit(18, 0),
      ArrowUp: () => orbit(0, 18),
      ArrowDown: () => orbit(0, -18),
      '+': () => zoom(0.89),
      '-': () => zoom(1.12),
      Enter: () => tap(),
      h: () => $('#help').click(),
      n: () => {
        if (app.scene.items.length)
          act('select', (app.scene.selected + 1) % (app.scene.items.length / 8));
      },
    };
    if (Object.hasOwn(keys, e.key)) {
      e.preventDefault();
      keys[e.key]();
    }
  });
  window.addEventListener('resize', invalidate);
  document.addEventListener('visibilitychange', () => (last = undefined));
}
async function init() {
  const { device, canEnter, info } = await adapter();
  const context = canvas.getContext('webgpu');
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: 'opaque' });
  const [studio, room, code] = await Promise.all([
    scene(),
    scene(),
    fetch('./atelier.wgsl').then((r) => r.text()),
  ]);
  studio.furnish();
  const renderer = new Renderer(device, studio, code);
  Object.assign(app, {
    renderer,
    device,
    format,
    info,
    context,
    studio,
    room,
    scene: studio,
    xr: new Immersion(renderer, controls),
  });
  device.lost.then(() => {
    app.lost = true;
    canvas.inert = true;
    for (const button of root.querySelectorAll('button:not(#help, #close)')) button.disabled = true;
    error();
    app.xr.stop();
  });
  device.onuncapturederror = (e) => {
    error('Graphics error. ' + e.error.message);
    app.xr.stop();
  };
  if (canEnter) {
    $('#ar').textContent = 'Enter AR';
    $('#ar').disabled = false;
    $('#support').textContent =
      'Enter AR and allow access. AR needs WebGPU composition, hit testing and a DOM overlay for editing.';
  }
  inputs();
  ui();
}
init().catch((e) => error(e.message));
