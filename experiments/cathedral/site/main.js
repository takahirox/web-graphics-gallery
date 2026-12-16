import { navigation } from './walk.js';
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
const adaptive = new Adaptive();

let changed = true,
  stopped = false,
  photo = false,
  captureId = 0;
const debug = new URLSearchParams(location.search);
const view = { gi: { off: 1, indirect: 2 }[debug.get('gi')] || 0 };
const stick = find('#stick');
let pending = false,
  done = false,
  scene,
  movement,
  previous;
let timing = 'Measuring…';

function wake() {
  if (pending || stopped || document.hidden || !scene) return;
  pending = true;
  requestAnimationFrame(frame);
}
function invalidate() {
  changed = true;
  wake();
}

function restart() {
  scene.resetHistory();
  invalidate();
}

function setNavigationEnabled(enabled) {
  // The footer contains the canvas's keyboard focus indicator.
  canvas.inert = !enabled;
  stick.hidden = tools.hidden = footer.hidden = !enabled;
}

function controls() {
  for (const id of ['sun', 'dispersion']) {
    const input = find('#' + id);
    input.oninput = () => {
      view[id] = input.valueAsNumber / (id === 'sun' ? 1 : 100);
      const value = input.value + (id === 'sun' ? '°' : '%');
      input.previousElementSibling.value = value;
      input.setAttribute('aria-valuetext', value);
      invalidate();
    };
    input.oninput();
  }
  find('#quality').onchange = restart;
  find('#stats').onclick = (event) => {
    stats.hidden = !stats.hidden;
    event.currentTarget.setAttribute('aria-expanded', String(!stats.hidden));
  };
  find('#photo').onclick = () => {
    movement.release();
    photo = true;
    setNavigationEnabled(false);
    restart();
    capture.hidden = false;
    stats.hidden = true;
    find('#stats').setAttribute('aria-expanded', 'false');
    progress.textContent = 'Starting photo…';
    find('#cancel').textContent = 'Cancel';
    find('#cancel').focus();
  };
  find('#cancel').onclick = () => {
    captureId++;
    if (!download.hidden) URL.revokeObjectURL(download.href);
    capture.hidden = download.hidden = changed = true;
    photo = false;
    setNavigationEnabled(true);
    restart();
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
  setNavigationEnabled(false);
  canvas.hidden = true;
  status.hidden = stats.hidden = capture.hidden = true;
  find('#failure p').textContent = error.message;
  find('#failure').hidden = false;
}

let elapsed = 0,
  intervals = 0,
  idleFrames = 0;
function frame(now) {
  pending = false;
  if (stopped || document.hidden) return;
  try {
    const ms = previous === undefined ? 0 : now - previous;
    if (!photo && ms > 0) movement.step(Math.min(ms / 1000, 0.1));
    if (done && !changed) {
      // Start the input clock without replacing the settled film. If the next
      // step is blocked or the input was released, go straight back to idle.
      previous = ms === 0 ? now : undefined;
      if (ms === 0) wake();
      return;
    }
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
    if (canvas.width !== size[0] || canvas.height !== size[1]) {
      elapsed = intervals = 0;
      timing = 'Measuring…';
      adaptive.intervals = [];
    } else if (ms > 0 && !photo) {
      if (mode === 'auto' && idleFrames < 12) adaptive.update(ms);
      elapsed += ms;
      if (++intervals >= 6 || elapsed >= 500) {
        timing = `${((intervals * 1000) / elapsed).toFixed(1)} FPS · ${(elapsed / intervals).toFixed(1)} ms`;
        elapsed = intervals = 0;
      }
    }
    idleFrames = changed ? 0 : idleFrames + 1;
    view.bounces =
      Math.trunc(Number(debug.get('bounces'))) ||
      (mode === 'low' || (mobile && mode === 'auto') ? 2 : 4);
    const samples = scene.draw(size, view, changed, !stats.hidden);
    changed = false;
    if (!status.hidden) {
      status.hidden = true;
      setNavigationEnabled(true);
    }
    done = samples >= (photo ? photoSamples : 16);
    const gpu = scene.timer?.ms;
    stats.textContent = [
      done ? 'Converged · idle' : timing,
      `${canvas.width} × ${canvas.height} · ${Math.round((100 * canvas.width) / (canvas.clientWidth * devicePixelRatio))}%`,
      `History ${samples} · WebGPU`,
      `WASM · ${scene.triangles} triangles`,
      scene.motionFrames ? `Reprojection · frame ${scene.motionFrames}` : 'Stationary sampling',
      `GI ${view.gi === 1 ? 'off' : scene.gi.bounces + ' bounces · 64 rays'}`,
      `Last GI batch ${scene.timer?.giMs?.toFixed(2) ?? '—'} ms`,
      `Probe updates ${scene.builds}`,
      gpu
        ? `GPU passes ${gpu.reduce((a, b) => a + b).toFixed(2)} ms`
        : scene.timer
          ? 'GPU timing on next run'
          : 'GPU timing unavailable',
      `Eye ${view.eye.map((n) => n.toFixed(2)).join(' ')}`,
      `Yaw ${view.yaw.toFixed(2)} · Pitch ${view.pitch.toFixed(2)}`,
    ].join('\n');
    previous = done ? undefined : now;
    if (photo) {
      progress.textContent = `Rendering ${samples} / ${photoSamples}`;
      if (done) exportPhoto();
    }
    if (!done) wake();
  } catch (error) {
    fail(error);
  }
}

async function start() {
  scene = await renderer(canvas, fail);
  if (stopped) return;
  movement = navigation(canvas, stick, view, wake, invalidate, () => !photo && !stopped, restart);
  controls();
  window.addEventListener('resize', () => {
    if (!photo) restart();
  });
  document.addEventListener('visibilitychange', () => {
    previous = undefined;
    if (!document.hidden && (!photo || download.hidden)) restart();
  });
  invalidate();
}
start().catch(fail);
