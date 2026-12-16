const clamp = (x, low, high) => Math.max(low, Math.min(high, x));

export function reset(view) {
  Object.assign(view, { eye: [0, 1.85, 10.5], yaw: 0, pitch: 0.11 });
}

function clear(x, z) {
  // Allow for the walker's radius, the deep end-wall trim and the pool lip.
  if (Math.abs(x) > 8.42 || Math.abs(z) > 15.15) return false;
  if (Math.abs(x) < 3.8 && Math.abs(z) < 6.8) return false;
  const bay = clamp(Math.round((z - 2.5) / 5) * 5 + 2.5, -12.5, 12.5);
  return Math.hypot(Math.abs(x) - 5.55, z - bay) > 1.12;
}

export function walk(view, side, forward, seconds) {
  const length = Math.hypot(side, forward);
  if (!length || seconds <= 0) return false;
  const [x, , z] = view.eye;
  const steps = Math.ceil((seconds * 3.6) / 0.08);
  const scale = (seconds * 3.6) / (steps * Math.max(1, length));
  const c = Math.cos(view.yaw),
    s = Math.sin(view.yaw);
  const dx = (side * c + forward * s) * scale,
    dz = (side * s - forward * c) * scale;
  // Slide along obstructions, including during slow frames.
  for (let i = 0; i < steps; i++) {
    if (clear(view.eye[0] + dx, view.eye[2])) view.eye[0] += dx;
    if (clear(view.eye[0], view.eye[2] + dz)) view.eye[2] += dz;
  }
  return view.eye[0] !== x || view.eye[2] !== z;
}

export function navigation(canvas, stick, view, wake, invalidate, enabled, restart) {
  const keys = new Set();
  let drag,
    finger,
    x = 0,
    y = 0;
  function release() {
    keys.clear();
    drag = finger = undefined;
    x = y = 0;
    stick.firstElementChild.style.transform = '';
  }
  function restore() {
    release();
    reset(view);
    restart();
  }
  function turn(yaw, pitch) {
    const nextPitch = clamp(view.pitch + pitch, -1.5, 1.5);
    if (!yaw && nextPitch === view.pitch) return;
    view.yaw += yaw;
    view.pitch = nextPitch;
    invalidate();
  }
  reset(view);
  document.querySelector('#reset').onclick = restore;
  window.addEventListener('blur', release);
  document.addEventListener('visibilitychange', release);
  window.addEventListener('keydown', (e) => {
    if (!e.repeat) canvas.classList.remove('pointer-navigation');
    if (!enabled() || e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input,select'))
      return;
    const key = e.key.toLowerCase();
    if (key === 'r') return restore();
    if (!['w', 'a', 's', 'd', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(key))
      return;
    e.preventDefault();
    keys.add(key);
    wake();
  });
  window.addEventListener('keyup', (e) => {
    // Opposing inputs can leave the camera idle until one is released.
    if (keys.delete(e.key.toLowerCase()) && (keys.size || x || y)) wake();
  });
  canvas.onpointerdown = (e) => {
    if (!enabled() || drag || e.button !== 0) return;
    // A focused canvas can keep matching :focus-visible throughout a drag.
    canvas.classList.add('pointer-navigation');
    canvas.setPointerCapture(e.pointerId);
    canvas.focus({ preventScroll: true });
    drag = e;
  };
  canvas.onpointermove = (e) => {
    if (drag?.pointerId !== e.pointerId || !enabled()) return;
    const speed = e.pointerType === 'touch' ? 0.007 : 0.004;
    turn((e.clientX - drag.clientX) * speed, (drag.clientY - e.clientY) * speed);
    drag = e;
  };
  canvas.onpointerup =
    canvas.onpointercancel =
    canvas.onlostpointercapture =
      (e) => {
        if (drag?.pointerId === e.pointerId) drag = undefined;
      };
  stick.onpointerdown = (e) => {
    if (!enabled() || finger !== undefined) return;
    canvas.classList.add('pointer-navigation');
    stick.setPointerCapture(e.pointerId);
    finger = e.pointerId;
    stick.onpointermove(e);
  };
  stick.onpointermove = (e) => {
    if (finger !== e.pointerId) return;
    const rect = stick.getBoundingClientRect();
    const dx = e.clientX - rect.x - rect.width / 2,
      dy = e.clientY - rect.y - rect.height / 2;
    const divisor = Math.max(32, Math.hypot(dx, dy));
    x = dx / divisor;
    y = -dy / divisor;
    stick.firstElementChild.style.transform = `translate(${x * 30}px,${-y * 30}px)`;
    wake();
  };
  stick.onpointerup =
    stick.onpointercancel =
    stick.onlostpointercapture =
      (e) => {
        if (finger !== e.pointerId) return;
        finger = undefined;
        x = y = 0;
        stick.firstElementChild.style.transform = '';
        if (keys.size) wake();
      };
  const axis = (a, b) => Number(keys.has(a)) - Number(keys.has(b));
  return {
    release,
    step(dt) {
      const yaw = axis('arrowright', 'arrowleft'),
        pitch = axis('arrowup', 'arrowdown');
      if (yaw || pitch) turn(yaw * dt * 1.65, pitch * dt * 1.35);
      if (walk(view, x + axis('d', 'a'), y + axis('w', 's'), dt)) invalidate();
    },
  };
}
