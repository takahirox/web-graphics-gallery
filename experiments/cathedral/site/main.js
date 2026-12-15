import { renderer } from './renderer.js';
import { Adaptive, resolution, photoSamples } from './quality.js';

const find = (selector) => document.querySelector(selector);
const canvas = find('canvas');
const footer = find('footer');
const tools = find('.tools');
const stats = find('#diagnostics');
const capture = find('.capture');
const download = find('.capture a');
const progress = find('.capture span');
const status = find('#status');
const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
const adaptive = new Adaptive();

let changed = true,
  stopped = false,
  photo = false,
  captureId = 0;
let azimuth, altitude, distance;
const view = { target: [0, 3.16, 0] };

function reset() {
  azimuth = 0;
  altitude = 2.65;
  distance = 11.5;
  changed = true;
}

function move(dx, dy, zoom = 1) {
  if (photo) return;
  distance = clamp(distance * zoom, 5.1, 12.8);
  // Keep the eye between the piers, above the pool and outside the gem.
  const limit = Math.asin(4 / distance);
  azimuth = clamp(azimuth + dx, -limit, limit);
  altitude = clamp(altitude + dy, 0.55, 6.6);
  changed = true;
}

function navigation() {
  reset();
  find('#reset').onclick = reset;
  const pointers = new Map();
  const span = () => {
    const [a, b] = pointers.values();
    return Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
  };
  canvas.onpointerdown = (event) => {
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, event);
  };
  canvas.onlostpointercapture = (event) => pointers.delete(event.pointerId);
  canvas.onpointermove = (event) => {
    const old = pointers.get(event.pointerId);
    if (!old) return;
    const before = pointers.size === 2 ? span() : 0;
    pointers.set(event.pointerId, event);
    if (before) move(0, 0, before / span());
    else move((old.clientX - event.clientX) * 0.003, (event.clientY - old.clientY) * 0.012);
  };
  canvas.addEventListener(
    'wheel',
    (event) => {
      if (event.ctrlKey) return;
      event.preventDefault();
      move(0, 0, Math.exp(clamp(event.deltaY, -120, 120) * 0.002));
    },
    { passive: false },
  );
  window.addEventListener('keydown', (event) => {
    if (
      photo ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.target.matches('input,select,button,a')
    )
      return;
    switch (event.key.toLowerCase()) {
      case 'arrowleft':
        move(-0.05, 0);
        break;
      case 'arrowright':
        move(0.05, 0);
        break;
      case 'arrowup':
        move(0, 0.28);
        break;
      case 'arrowdown':
        move(0, -0.28);
        break;
      case '=':
      case '+':
        move(0, 0, 0.92);
        break;
      case '-':
        move(0, 0, 1.08);
        break;
      case 'r':
        reset();
        break;
      default:
        return;
    }
    event.preventDefault();
  });
}

function controls() {
  for (const id of ['sun', 'dispersion']) {
    const input = find('#' + id);
    input.oninput = () => {
      view[id] = input.valueAsNumber / (id === 'sun' ? 1 : 100);
      const value = input.value + (id === 'sun' ? '°' : '%');
      input.previousElementSibling.value = value;
      input.setAttribute('aria-valuetext', value);
      changed = true;
    };
    input.oninput();
  }
  find('#stats').onclick = (event) => {
    stats.hidden = !stats.hidden;
    event.currentTarget.setAttribute('aria-expanded', String(!stats.hidden));
  };
  find('#photo').onclick = () => {
    photo = changed = true;
    capture.hidden = false;
    tools.hidden = footer.hidden = stats.hidden = true;
    find('#stats').setAttribute('aria-expanded', 'false');
    progress.textContent = 'Starting photo…';
    find('#cancel').textContent = 'Cancel';
    find('#cancel').focus();
  };
  find('#cancel').onclick = () => {
    captureId++;
    if (!download.hidden) URL.revokeObjectURL(download.href);
    capture.hidden = download.hidden = changed = true;
    photo = tools.hidden = footer.hidden = false;
    find('#photo').focus();
  };
}

function exportPhoto() {
  const id = ++captureId;
  canvas.toBlob((blob) => {
    if (id !== captureId || stopped) return;
    progress.textContent = blob ? 'Photo ready' : 'PNG export failed';
    if (blob) {
      download.href = URL.createObjectURL(blob);
      download.hidden = false;
    }
    find('#cancel').textContent = 'Done';
  });
}

function fail(error) {
  stopped = true;
  status.hidden = footer.hidden = tools.hidden = stats.hidden = capture.hidden = true;
  find('#failure p').textContent = error.message;
  find('#failure').hidden = false;
}

async function start() {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false });
  if (!gl)
    throw Error('WebGL 2 is unavailable. Use a browser with WebGL 2 and graphics acceleration enabled.');
  canvas.addEventListener('webglcontextlost', () =>
    fail(Error('WebGL context lost. Reload to try again.')),
  );
  const scene = await renderer(gl);
  navigation();
  controls();
  let previous,
    total = 0,
    count = 0,
    timing = 'Measuring…',
    exporting = false;
  function frame(now) {
    if (stopped) return;
    try {
      if (!photo) exporting = false;
      if (!exporting) {
        const mode = photo ? 'photo' : find('#quality').value;
        const mobile = matchMedia('(pointer:coarse)').matches || innerWidth < 700;
        const size = resolution(
          canvas.clientWidth,
          canvas.clientHeight,
          devicePixelRatio,
          mobile,
          mode,
          adaptive.scale,
        );
        const ms = now - previous;
        if (canvas.width !== size[0] || canvas.height !== size[1]) {
          total = count = 0;
          timing = 'Measuring…';
          adaptive.intervals = [];
        } else if (ms > 0 && !photo) {
          if (mode === 'auto') adaptive.update(ms);
          total += ms;
          if (++count >= 6 || total >= 500) {
            timing = `${((count * 1000) / total).toFixed(1)} FPS · ${(total / count).toFixed(1)} ms`;
            count = total = 0;
          }
        }
        previous = photo ? undefined : now;
        view.eye = [distance * Math.sin(azimuth), altitude, distance * Math.cos(azimuth)];
        const samples = scene.draw(size, view, changed);
        changed = false;
        if (!status.hidden) {
          status.hidden = true;
          tools.hidden = footer.hidden = false;
        }
        if (!stats.hidden) {
          const scale = gl.drawingBufferWidth / (canvas.clientWidth * devicePixelRatio);
          stats.textContent = [
            timing,
            `${gl.drawingBufferWidth} × ${gl.drawingBufferHeight} · ${Math.round(scale * 100)}%`,
            `History ${samples} · WebGL 2`,
            `WASM · ${scene.rows} BVH nodes`,
          ].join('\n');
        }
        if (photo) {
          progress.textContent = `Rendering ${samples} / ${photoSamples}`;
          if (samples === photoSamples) {
            exporting = true;
            exportPhoto();
          }
        }
      }
      requestAnimationFrame(frame);
    } catch (error) {
      fail(error);
    }
  }
  document.addEventListener('visibilitychange', () => {
    previous = undefined;
  });
  requestAnimationFrame(frame);
}
start().catch(fail);
