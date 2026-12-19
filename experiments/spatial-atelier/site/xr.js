import { Budget, unit } from './scene.js';

async function createDevice(gpu, canEnter) {
  if (!gpu)
    throw Error('No WebGPU adapter available. Check hardware acceleration and browser support.');
  const features = gpu.features.has('timestamp-query') ? ['timestamp-query'] : [];
  return {
    device: await gpu.requestDevice({ requiredFeatures: features }),
    canEnter,
    info: gpu.info,
  };
}
export async function adapter() {
  if (!navigator.gpu)
    throw Error('WebGPU is required. Use HTTPS and a browser with WebGPU enabled.');
  try {
    if (window.XRGPUBinding && (await navigator.xr?.isSessionSupported('immersive-ar'))) {
      const xr = await navigator.gpu.requestAdapter({ xrCompatible: true });
      if (xr) return await createDevice(xr, true);
    }
  } catch {
    // XR support queries and device creation can fail independently of studio WebGPU.
  }
  return createDevice(await navigator.gpu.requestAdapter(), false);
}
const xyz = (p) => [p.x, p.y, p.z];
const vector = (m, v) => v.map((_, i) => m[i] * v[0] + m[i + 4] * v[1] + m[i + 8] * v[2]);
const neutral = () => ({
  sun: [-0.45, 0.82, 0.35, 0.96],
  energy: [2.5, 2.38, 2.23],
  sh: [1.42, 1.42, 1.46, ...Array(24).fill(0)],
});
export function updateLight(light, estimate, dt, pose) {
  const goal = neutral();
  if (estimate) {
    let dir = xyz(estimate.primaryLightDirection);
    if (pose) dir = vector(pose.matrix, dir);
    goal.energy = xyz(estimate.primaryLightIntensity).map((x) => Math.max(0, Math.min(24, x)));
    goal.sh = Array.from(estimate.sphericalHarmonicsCoefficients, (x) =>
      Math.min(12, Math.max(-12, x)),
    );
    if (![...dir, ...goal.energy, ...goal.sh].every(Number.isFinite) || goal.sh.length !== 27)
      return;
    const brightness = 0.2 * Math.max(...goal.energy) + 0.32 * Math.max(...goal.sh.slice(0, 3));
    goal.sun = [
      ...unit([dir[0], Math.max(0.2, dir[1]), dir[2]]),
      Math.min(1.55, Math.max(0.38, 1 / Math.sqrt(0.18 + brightness))),
    ];
  }
  const gain = 1 - Math.exp(-Math.min(100, Math.max(dt, 0)) / 360);
  for (const k of ['sun', 'energy', 'sh'])
    light[k] = light[k].map((x, i) => x + (goal[k][i] - x) * gain);
  light.probe = pose?.inverse.matrix;
}

// Allow tracking jitter within half the ring radius, never a different destination.
const nearby = (a, b) => Math.hypot(...a.map((v, i) => v - b[i])) <= 0.04;
const yaw = (m) => Math.atan2(m[8], m[10]);
function optional(fn) {
  try {
    return fn();
  } catch {
    return null;
  }
}
export class Immersion {
  constructor(renderer, controls, api = navigator.xr, Binding = window.XRGPUBinding) {
    Object.assign(this, { renderer, controls, api, Binding });
  }
  async start(root) {
    if (this.session || this.starting) return;
    this.starting = true;
    const { signal } = (this.abort = new AbortController());
    try {
      const session = await this.api.requestSession('immersive-ar', {
        requiredFeatures: ['webgpu', 'hit-test', 'dom-overlay'],
        optionalFeatures: ['anchors', 'light-estimation', 'depth-sensing'],
        domOverlay: { root },
        depthSensing: {
          usagePreference: this.Binding.prototype.getDepthInformation
            ? ['gpu-optimized', 'cpu-optimized']
            : ['cpu-optimized'],
          dataFormatPreference: ['float32', 'unsigned-short', 'luminance-alpha'],
          matchDepthView: true,
        },
      });
      // A device loss can stop startup while the browser is asking for access.
      if (signal.aborted) {
        await session.end();
        return;
      }
      this.session = session;
      const listen = (target, event, fn) => target.addEventListener(event, fn, { signal });
      listen(session, 'end', () => this.cleanup());
      this.anchors = new Map();
      this.light = neutral();
      this.budget = new Budget(true);
      this.last = 0;
      if (session.environmentBlendMode !== 'alpha-blend')
        throw Error('AR requires alpha-blended passthrough.');
      if (!session.domOverlayState) throw Error('AR requires a DOM overlay for editing.');
      const binding = (this.binding = new this.Binding(session, this.renderer.device));
      const colorFormat = (this.format = binding.getPreferredColorFormat());
      this.layer = binding.createProjectionLayer({
        colorFormat,
        depthStencilFormat: 'depth24plus',
        scaleFactor: 0.8,
      });
      this.layer.blendTextureSourceAlpha = true;
      session.updateRenderState({ layers: [this.layer], depthNear: 0.035, depthFar: 40 });
      const [space, viewer] = await Promise.all(
        ['local', 'viewer'].map((x) => session.requestReferenceSpace(x)),
      );
      if (signal.aborted) return;
      this.space = space;
      const source = await session.requestHitTestSource({ space: viewer });
      if (signal.aborted) {
        source?.cancel();
        return;
      }
      if (!source) throw Error('Hit testing unavailable.');
      this.source = source;
      this.renderer.prepare(colorFormat, 1, 'float', true);
      if (session.requestLightProbe) {
        optional(() =>
          session
            .requestLightProbe()
            .then((probe) => {
              if (session === this.session) this.probe = probe;
            })
            .catch(() => {}),
        );
      }
      listen(space, 'reset', () => this.stop('Tracking origin changed. Start AR again.'));
      listen(session, 'visibilitychange', () => {
        this.clearTarget();
        this.tracking = false;
        this.controls.tracked(false, false);
      });
      listen(session, 'select', (event) => {
        if (!this.tracking || session.visibilityState !== 'visible') return;
        if (this.controls.pending() != null) {
          this.confirm();
          return;
        }
        const m = event.frame.getPose(event.inputSource.targetRaySpace, space)?.transform.matrix;
        if (!m) return;
        const scene = this.renderer.scene;
        const index = scene.w.pick(m[12], m[13], m[14], -m[8], -m[9], -m[10], -1);
        this.controls.select(index);
      });
      listen(session, 'squeeze', () => this.controls.cycle());
      this.controls.enter();
      this.active = true;
      const loop = (time, frame) => {
        if (session !== this.session || this.ending) return;
        try {
          this.frame(time, frame);
          session.requestAnimationFrame(loop);
        } catch (error) {
          this.stop('AR rendering stopped. ' + error.message);
        }
      };
      session.requestAnimationFrame(loop);
    } catch (e) {
      if (signal.aborted) return;
      const message =
        e.name === 'NotAllowedError'
          ? 'AR access denied. Allow immersive sessions and try again.'
          : e.name === 'NotSupportedError'
            ? 'AR requires WebGPU composition, hit testing and a DOM overlay for editing.'
            : 'Cannot start WebGPU AR. ' + e.message;
      await this.stop(message);
    } finally {
      this.starting = false;
    }
  }
  async stop(message) {
    this.abort?.abort();
    this.clearTarget();
    const session = this.session;
    if (session && !this.ending) {
      this.ending = true;
      try {
        await session.end();
      } catch {
        /* already ended */
      }
      if (session === this.session) this.cleanup();
    }
    if (message) this.controls.error(message);
  }
  cleanup() {
    this.abort.abort();
    optional(() => this.source?.cancel());
    for (const { anchor } of this.anchors.values()) optional(() => anchor.delete());
    this.anchors.clear();
    this.renderer.clear();
    optional(() => this.layer?.destroy());
    this.source = this.probe = this.layer = this.session = this.binding = this.space = null;
    this.clearTarget();
    this.ending = this.tracking = false;
    if (this.active) this.controls.leave();
    this.active = false;
  }
  clearTarget() {
    this.target = this.confirmed = this.candidate = null;
  }
  confirm() {
    if (this.target && this.session.visibilityState === 'visible') this.confirmed = this.target;
  }
  anchor(promise, angle) {
    const session = this.session;
    const key = this.renderer.scene.current[6];
    promise.then((anchor) => {
      if (!anchor) return;
      if (session !== this.session) {
        anchor.delete();
        return;
      }
      this.anchors.set(key, { anchor, angle });
      // Retain anchors for undo, bounded by history plus live objects.
      if (this.anchors.size > 80) {
        const items = this.renderer.scene.items;
        for (const [id, old] of this.anchors) {
          if (items.some((v, i) => i % 8 === 6 && v === id)) continue;
          this.anchors.delete(id);
          old.anchor.delete();
          break;
        }
      }
    });
  }
  async checkTarget(candidate, reads, anchor) {
    const placing = candidate === this.confirmed;
    const visible = await Promise.all(reads).then(
      (eyes) => eyes.some(Boolean),
      () => false,
    );
    this.checking = null;
    // A new edit, tracking loss or a jump can invalidate an in-flight GPU result.
    if (this.candidate !== candidate || !visible) {
      anchor?.then((a) => a?.delete());
      if (this.candidate !== candidate) return;
      this.clearTarget();
    } else if (placing) {
      const { position, transform } = candidate;
      const angle = yaw(transform.matrix);
      const adding = this.controls.pending() >= 0;
      this.clearTarget();
      if (this.controls.commit(position)) {
        const { scene } = this.renderer;
        if (adding) scene.w.anchor(scene.current[6], ...position, angle);
        this.anchor(anchor, angle);
      } else anchor.then((a) => a?.delete());
    } else {
      this.target = candidate;
    }
    this.controls.tracked(!!this.target && !this.confirmed, this.tracking);
  }
  frame(time, frame) {
    const { session, space, source, binding, renderer } = this;
    const dt = this.last ? time - this.last : 16;
    this.last = time;
    const visible = session.visibilityState === 'visible';
    const pose = visible && frame.getViewerPose(space);
    this.tracking = !!pose && !pose.emulatedPosition;
    if (!pose) {
      this.clearTarget();
      this.controls.tracked(false, false);
      return;
    }
    if (dt <= 1500) this.budget.sample(dt);
    const estimate = this.probe && optional(() => frame.getLightEstimate(this.probe));
    const probePose =
      estimate && optional(() => frame.getPose(this.probe.probeSpace, space)?.transform);
    updateLight(this.light, estimate, dt, probePose);
    const pending = this.controls.pending();
    let hit, result;
    if (this.tracking) {
      for (const [key, record] of this.anchors) {
        const { anchor } = record;
        if (!frame.trackedAnchors?.has(anchor)) continue;
        const transform = frame.getPose(anchor.anchorSpace, space)?.transform;
        if (!transform) continue;
        const angle = yaw(transform.matrix);
        renderer.scene.w.anchor(key, ...xyz(transform.position), angle - record.angle);
        record.angle = angle;
      }
      if (pending != null) {
        result = frame.getHitTestResults(source)[0];
        const surface = result?.getPose(space);
        // Keep a horizontal, gravity-aligned footprint. Reject walls and slopes.
        if (surface && !surface.emulatedPosition && surface.transform.matrix[5] > 0.995) {
          hit = { position: xyz(surface.transform.position), transform: surface.transform };
        }
      }
    }
    if (
      !hit ||
      (this.candidate && !nearby(hit.position, this.candidate.position)) ||
      (this.confirmed && !nearby(hit.position, this.confirmed.position))
    ) this.clearTarget();
    const candidate = this.confirmed ?? hit;
    const checkMarker = !!candidate && !this.checking;
    const reads = [];
    this.controls.tracked(!!this.target && !this.confirmed, this.tracking);
    for (const view of pose.views) {
      const sub = binding.getViewSubImage(this.layer, view);
      const descriptor = sub.getViewDescriptor();
      const depth = optional(() => {
        if (session.depthActive === false) return null;
        return session.depthUsage === 'gpu-optimized'
          ? binding.getDepthInformation(view)
          : frame.getDepthInformation(view);
      });
      const read = renderer.draw({
        format: this.format,
        viewport: sub.viewport,
        color: sub.colorTexture.createView(descriptor),
        z: sub.depthStencilTexture.createView(descriptor),
        light: this.light,
        mode: 1,
        camera: {
          eye: xyz(view.transform.position),
          projection: view.projectionMatrix,
          view: view.transform.inverse.matrix,
        },
        rays: this.budget.rays,
        moving: pending === -1,
        hit: candidate?.position,
        checkMarker,
        depth,
        blank: !this.tracking,
      });
      if (checkMarker) reads.push(read);
    }
    if (checkMarker) {
      this.candidate = candidate;
      // Anchors must be requested inside the active XR frame. Release a provisional
      // anchor if the confirmed ring fails its second visibility check.
      let anchor;
      if (this.confirmed) {
        this.target = null;
        anchor = Promise.resolve(
          optional(() =>
            frame.createAnchor
              ? frame.createAnchor(candidate.transform, space)
              : result.createAnchor?.(),
          ),
        ).catch(() => null);
      }
      this.checking = this.checkTarget(candidate, reads, anchor);
    }
  }
}
