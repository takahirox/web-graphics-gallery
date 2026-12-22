import { depthFrame, Budget } from './gpu.js';

export const neutral = () => ({ sun: [-0.53, 0.77, 0.35], energy: [3.4, 2.88, 2.32, 0.93] });
const safe = (fn) => {
  try {
    return fn();
  } catch {
    return null;
  }
};
const requestAnchor = (create) => Promise.resolve(safe(create)).catch(() => null);
const retryDelays = [100, 200, 400];
const probeWindowMs = 3000;
const hitTolerance = 0.1;
export const placementRadius = 0.139;
const xyz = (p) => [p.x, p.y, p.z];
const yaw = (m) => Math.atan2(m[8], m[10]);
export const distance = (a, b) => Math.hypot(...a.slice(0, 3).map((v, i) => v - b[i]));
const matrix = (m) => m?.length === 16 && m.every(Number.isFinite);
function rigid(m) {
  if (!matrix(m)) return false;
  const dot = (a, b) => m[a] * m[b] + m[a + 1] * m[b + 1] + m[a + 2] * m[b + 2];
  return (
    [0, 4, 8].every((i) => Math.abs(dot(i, i) - 1) < 0.002 && Math.abs(m[i + 3]) < 0.002) &&
    Math.abs(dot(0, 4)) + Math.abs(dot(0, 8)) + Math.abs(dot(4, 8)) < 0.004 &&
    Math.abs(m[15] - 1) < 0.002 &&
    m[0] * (m[5] * m[10] - m[6] * m[9]) -
      m[4] * (m[1] * m[10] - m[2] * m[9]) +
      m[8] * (m[1] * m[6] - m[2] * m[5]) >
      0.997
  );
}
function pose(p, level = false) {
  const m = p?.transform?.matrix;
  return !p?.emulatedPosition && rigid(m) && (!level || m[5] > 0.995) ? p.transform : null;
}
function withinMotion(first, current, meters, minCosine) {
  if (distance(first.eye, current.eye) > meters) return false;
  // trace(R0ᵀ R) = 1 + 2 cos(angle), including rotation about the view axis.
  let trace = 0;
  for (let column = 0; column < 12; column += 4)
    for (let i = column; i < column + 3; i++) trace += first.matrix[i] * current.matrix[i];
  return trace >= 1 + 2 * minCosine;
}
function smooth(light, probe, frame, space, dt) {
  let goal = neutral();
  const sample = probe && safe(() => frame.getLightEstimate(probe));
  const m = sample && safe(() => pose(frame.getPose(probe.probeSpace, space))?.matrix);
  if (m) {
    const [x, y, z] = xyz(sample.primaryLightDirection);
    const sun = [0, 1, 2].map((i) => m[i] * x + m[i + 4] * y + m[i + 8] * z);
    sun[1] = Math.max(0.4, sun[1]);
    const sh = sample.sphericalHarmonicsCoefficients;
    const energy = [...xyz(sample.primaryLightIntensity), 0.23 * (sh[0] + sh[1] + sh[2])];
    if ([...sun, ...energy].every(Number.isFinite))
      goal = {
        sun: sun.map((v) => v / Math.hypot(...sun)),
        energy: energy.map((v) => Math.min(8, Math.max(0.24, v))),
      };
  }
  for (const k of ['sun', 'energy'])
    light[k] = light[k].map((v, i) => v + (goal[k][i] - v) * (1 - Math.exp(-dt / 330)));
}
export async function adapter() {
  if (!navigator.gpu) throw Error('WebGPU is unavailable. Use a compatible browser over HTTPS.');
  const request = async (ar) => {
    const gpu = await navigator.gpu.requestAdapter(ar ? { xrCompatible: true } : {});
    if (!gpu) throw Error('No compatible WebGPU adapter.');
    const device = await gpu.requestDevice({
      requiredFeatures: gpu.features.has('timestamp-query') ? ['timestamp-query'] : [],
    });
    return { device, ar, info: gpu.info };
  };
  try {
    if (window.XRGPUBinding && (await navigator.xr?.isSessionSupported('immersive-ar')))
      return await request(true);
  } catch {
    /* The parlor can use a standard adapter. */
  }
  return request(false);
}

export class Immersion {
  constructor(game) {
    this.game = game;
    this.anchors = new Map();
  }
  async start(root) {
    if (this.session || this.starting) return;
    this.starting = true;
    const { game: g } = this;
    const { signal } = (this.abort = new AbortController());
    const listen = (target, name, cb) => target.addEventListener(name, cb, { signal });
    try {
      const requiredFeatures = ['webgpu', 'hit-test', 'dom-overlay'];
      const gpuDepth = !!XRGPUBinding.prototype.getDepthInformation;
      const s = await navigator.xr.requestSession('immersive-ar', {
        requiredFeatures,
        optionalFeatures: ['depth-sensing', 'anchors', 'light-estimation'],
        domOverlay: { root },
        depthSensing: {
          usagePreference: gpuDepth ? ['gpu-optimized', 'cpu-optimized'] : ['cpu-optimized'],
          dataFormatPreference: ['float32', 'unsigned-short', 'luminance-alpha'],
          matchDepthView: true,
        },
      });
      if (signal.aborted) {
        await s.end();
        return;
      }
      this.session = s;
      listen(s, 'end', () => this.cleanup('AR ended.'));
      if (s.environmentBlendMode !== 'alpha-blend' || !s.domOverlayState)
        throw Error('Camera passthrough and touch overlay required.');
      if (s.enabledFeatures && requiredFeatures.some((f) => !s.enabledFeatures.includes(f)))
        throw Error('AR requires WebGPU, hit tests and a touch overlay.');
      this.useAnchors = s.enabledFeatures?.includes('anchors');
      // Some implementations throw on depth getters when the optional
      // feature wasn't granted. Only query metadata during negotiation.
      const granted = !s.enabledFeatures || s.enabledFeatures.includes('depth-sensing');
      this.usage = granted && safe(() => s.depthUsage);
      this.sensorFormat = granted && safe(() => s.depthDataFormat);
      const cpu = this.usage === 'cpu-optimized';
      const gpu =
        this.usage === 'gpu-optimized' && gpuDepth && this.sensorFormat !== 'luminance-alpha';
      this.depthMode =
        (cpu || gpu) && ['float32', 'unsigned-short', 'luminance-alpha'].includes(this.sensorFormat)
          ? 'probing'
          : 'off';
      this.probeMs = 0;
      const b = (this.binding = new XRGPUBinding(s, g.device));
      this.format = b.getPreferredColorFormat();
      this.layer = b.createProjectionLayer({
        colorFormat: this.format,
        depthStencilFormat: 'depth24plus',
        scaleFactor: 0.85,
      });
      this.layer.blendTextureSourceAlpha = true;
      s.updateRenderState({ layers: [this.layer], depthNear: 0.035, depthFar: 20 });
      const [space, viewer] = await Promise.all(
        ['local', 'viewer'].map((name) => s.requestReferenceSpace(name)),
      );
      if (signal.aborted) return;
      this.space = space;
      let source;
      try {
        source = await s.requestHitTestSource({ space: viewer, entityTypes: ['plane', 'point'] });
      } catch (error) {
        if (signal.aborted || (error.name !== 'NotSupportedError' && !(error instanceof TypeError)))
          throw error;
        source = await s.requestHitTestSource({ space: viewer });
      }
      if (signal.aborted) {
        source?.cancel();
        return;
      }
      if (!source) throw Error('Surface detection unavailable.');
      this.source = source;
      this.last = null;
      this.previous = null;
      this.light = neutral();
      this.budget = new Budget();
      listen(space, 'reset', (e) => {
        const m = e.transform?.matrix;
        const valid = rigid(m) && m[5] > 0.9999;
        const delta = valid ? [m[12], m[13], m[14], yaw(m)] : [0, 0, 0, 0];
        g.interrupt({ keepObstructions: valid });
        g.w.reset_space(valid, ...delta);
        // Like Round::reset_space, apply the inverse gravity-aligned delta.
        // Blockers are local points, so the world map won't move them for us.
        if (valid) {
          const [x, y, z, angle] = delta;
          const c = Math.cos(angle),
            s = Math.sin(angle);
          for (const blocker of g.obstructions) {
            const [px, py, pz] = blocker.p;
            const dx = px - x,
              dz = pz - z;
            blocker.p = [c * dx - s * dz, py - y, s * dx + c * dz];
          }
        }
        // Previously tracked anchors may outlive a reset with no transform.
        // Never manufacture a replacement from the now-unknown mapping.
        for (const [key, entry] of this.anchors) {
          entry.sample = null;
          if (!valid && !entry.verified && !entry.referenceOnly) {
            safe(() => entry.anchor?.delete());
            this.anchors.delete(key);
          }
        }
        this.previous = null;
        g.update();
      });
      listen(s, 'visibilitychange', () => {
        this.previous = null;
        g.interrupt();
      });
      if (s.requestLightProbe)
        Promise.resolve(safe(() => s.requestLightProbe()))
          .then((p) => {
            if (!signal.aborted) this.probe = p;
          })
          .catch(() => {});
      g.renderer.clear();
      g.enter();
      const loop = (time, frame) => {
        if (signal.aborted) return;
        try {
          const work = this.frame(time, frame);
          work?.catch((e) => {
            if (!signal.aborted) this.stop(e.message);
          });
          s.requestAnimationFrame(loop);
          return work;
        } catch (error) {
          this.stop('AR rendering stopped. ' + error.message);
        }
      };
      s.requestAnimationFrame(loop);
    } catch (e) {
      if (signal.aborted) return;
      await this.stop(
        e.name === 'NotAllowedError'
          ? 'AR permission denied. Allow access to try again.'
          : e.name === 'NotSupportedError'
            ? 'AR requires WebGPU, hit tests and a touch overlay.'
            : e.message,
      );
    } finally {
      this.starting = false;
    }
  }
  release(all = true) {
    for (const [key, entry] of this.anchors)
      if (all || !this.game.w.retained(key)) {
        safe(() => entry.anchor?.delete());
        this.anchors.delete(key);
      }
  }
  cleanup(message) {
    this.abort?.abort();
    this.release();
    safe(() => this.source?.cancel());
    safe(() => this.layer?.destroy());
    this.layer = this.source = this.space = this.binding = this.session = this.probe = null;
    this.game.leave(message);
  }
  async stop(message) {
    const s = this.session;
    this.cleanup(message);
    if (s) await safe(() => s.end())?.catch(() => {});
  }
  attach(key, promise, previous) {
    // Only a settled failure schedules a retry. The entry also identifies
    // this request if alignment or replay reuses the same chest key.
    const entry = {
      attempt: previous ? previous.attempt + 1 : 0,
      deadline: previous?.deadline ?? this.last + 3000,
      retryAt: Infinity,
    };
    this.anchors.set(key, entry);
    promise.then((a) => {
      if (this.anchors.get(key) !== entry) {
        safe(() => a?.delete());
        return;
      }
      if (a) entry.anchor = a;
      else if (entry.attempt < retryDelays.length)
        entry.retryAt = this.last + retryDelays[entry.attempt];
      else this.anchors.set(key, { referenceOnly: true });
    });
  }
  finishProbe(enabled = false) {
    if (this.depthMode === 'probing') this.depthMode = enabled ? 'enabled' : 'off';
  }
  create(frame, p, a) {
    const [x, y, z] = p;
    return requestAnchor(() =>
      frame.createAnchor(
        new XRRigidTransform({ x, y, z }, { x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) }),
        this.space,
      ),
    );
  }
  trackAnchors(frame) {
    const { game: g, space } = this;
    const observe = (anchor) =>
      (!frame.trackedAnchors || frame.trackedAnchors.has(anchor)) &&
      safe(() => pose(frame.getPose(anchor.anchorSpace, space), true));
    if (g.unmapped) {
      for (const [key, entry] of this.anchors) {
        const t = entry.verified && observe(entry.anchor);
        if (!t) continue;
        // Select a source after two stable observations, but finish sampling
        // the frame so the order of the anchors doesn't affect validation.
        const p = xyz(t.position),
          a = yaw(t.matrix);
        const last = entry.sample;
        entry.sample = { p, a, time: this.last };
        if (
          g.unmapped &&
          last &&
          this.last - last.time <= 100 &&
          distance(last.p, p) < 0.03 &&
          Math.cos(last.a - a) > 0.999
        )
          g.w.relocalize(key, ...p, a);
      }
      if (g.unmapped) return false;
      // A witness may disappear before the source's second observation.
      // Check every acquisition sample against the proposed map so track()
      // remembers both sides of each conflict across retries. Still require
      // live observations below before counting this frame toward settling.
      let consistent = true;
      for (const [key, entry] of this.anchors) {
        const sample = entry.sample;
        entry.sample = null;
        if (sample && !g.w.track(key, ...sample.p, sample.a)) consistent = false;
      }
      if (!consistent) return false;
    }
    // During settling, even collected and undo-only chests can contradict
    // the proposed map. A missing witness cannot resolve a previous conflict.
    const source = g.w.status(3);
    if (source) {
      for (const [key, entry] of this.anchors) {
        if (!entry.verified || g.active(key)) continue;
        const t = observe(entry.anchor);
        if (!t) {
          if (g.w.required_anchor(key)) return false;
          continue;
        }
        if (!g.w.track(key, ...xyz(t.position), yaw(t.matrix))) return false;
      }
    }
    for (let i = 0; i < g.count; i++) {
      const key = g.w.item(i, 4);
      if (!g.active(key)) continue;
      const entry = this.anchors.get(key);
      // Never create a replacement from a provisional mapping. A later
      // correction would leave it pinned to the rejected coordinates.
      if (entry?.referenceOnly || (source && !entry)) continue;
      if (entry?.anchor) {
        const t = observe(entry.anchor);
        if (t) {
          if (!g.w.track(key, ...xyz(t.position), yaw(t.matrix))) return false;
          entry.verified = true;
          continue;
        }
        if (entry.verified) return false;
        if (this.last < entry.deadline) continue;
        safe(() => entry.anchor.delete());
      }
      // A pending optional anchor supplies no measurements. Keep the
      // trusted local mapping until creation and the first pose succeed.
      if (
        (entry && this.last >= entry.deadline) ||
        !frame.createAnchor ||
        !window.XRRigidTransform
      ) {
        this.anchors.set(key, { referenceOnly: true });
      } else if (!entry || this.last >= entry.retryAt) {
        const p = [0, 1, 2].map((j) => g.w.item(i, j));
        this.attach(key, this.create(frame, p, g.w.item(i, 6)), entry);
      }
    }
    return true;
  }
  support(frame, current, time) {
    const { game: g, source, space } = this;
    const { eye } = current;
    const prior = g.aim;
    // Ignore rejected background hits beyond the retained surface's tolerance.
    const priorRange = prior ? distance(prior.p, eye) : Infinity;
    const candidates = [];
    let nearest = Infinity;
    let blocked = false;
    for (const result of safe(() => frame.getHitTestResults(source)) ?? []) {
      const t = safe(() => pose(result.getPose(space)));
      if (!t) {
        g.metric('rejected', 'pose');
        continue;
      }
      const p = xyz(t.position);
      const range = distance(p, eye);
      nearest = Math.min(nearest, range);
      const foreground = range <= priorRange + hitTolerance;
      const gap = prior ? distance(p, prior.p) : Infinity;
      const associated = gap < 0.18 && Math.abs(p[1] - prior.p[1]) < 0.085;
      const up = t.matrix[5];
      if (
        up < (associated ? 0.9 : 0.94) ||
        range < (associated ? 0.16 : 0.2) ||
        range > (associated ? 3.9 : 3.6)
      ) {
        blocked ||= foreground && (up < 0.8 || range < 0.16 || range > 3.9);
        g.metric('rejected', 'normal or range');
        continue;
      }
      if (!g.w.clear_spot(...p, g.slot)) {
        g.metric('rejected', 'clearance');
        blocked ||= foreground;
        continue;
      }
      const score = range + (1 - up) + Math.min(gap, 0.12);
      candidates.push({ p, range, score, yaw: Math.atan2(eye[0] - p[0], eye[2] - p[2]) });
    }
    // A reliable intersection also vetoes a retained hit behind it, even
    // when the nearer surface is too steep to support the chest.
    const limit = nearest + hitTolerance;
    const hit = candidates
      .filter((c) => c.range <= limit)
      .sort((a, b) => a.score - b.score)[0];
    if (hit) {
      const tap = g.pending;
      if (!tap) return { hit };
      if (!withinMotion(tap.camera, current, 0.18, Math.cos(0.26))) return { hit, blocked: true };
      if (distance(tap.p, eye) <= limit) return { hit };
      // Pitching down shortens the ray to the same floor. Test both hits
      // against the predicted floor intersection regardless of which wins
      // the ranking. A nearer wall is never a supporting candidate.
      const down = current.matrix[9];
      if (down <= 0) return { hit, blocked: true };
      const floorRange = (eye[1] - tap.p[1]) / down;
      const floor = eye.map((v, i) => v - floorRange * current.matrix[8 + i]);
      const sameFloor =
        distance(hit.p, floor) <= 0.1 &&
        candidates.some((c) => c.range === nearest && distance(c.p, floor) <= 0.1);
      return { hit, blocked: !sameFloor };
    }
    if (
      prior &&
      (priorRange > limit ||
        time - prior.time > 200 ||
        !withinMotion(prior.camera, current, 0.14, Math.cos(0.16)))
    )
      blocked = true;
    return { blocked: blocked || candidates.length > 0 };
  }
  frame(time, frame) {
    const { session: s, game: g, space, binding } = this;
    this.useAnchors ??= !!frame.createAnchor;
    if (
      this.depthMode === 'probing' &&
      this.probeMs === 0 &&
      this.usage === 'cpu-optimized' &&
      !frame.getDepthInformation
    )
      this.depthMode = 'off';
    const previousTime = this.last;
    const dt = previousTime === null ? 16 : time - previousTime;
    this.last = time;
    const viewer = s.visibilityState === 'visible' && safe(() => frame.getViewerPose(space));
    const devicePose = pose(viewer);
    if (!viewer?.views?.length) {
      this.previous = null;
      g.interrupt();
      return;
    }
    const eye = devicePose && xyz(devicePose.position);
    let good = !!eye && dt > 0 && dt <= 250;
    const current = eye ? { eye, matrix: devicePose.matrix } : null;
    if (good && this.previous) good = withinMotion(this.previous, current, 0.28, 0.82);
    this.previous = current;
    // Compare the whole recovery window to one pose. A new interruption
    // retires both that pose and all outstanding observations via the epoch.
    if (g.ready) this.settling = null;
    else if (good) {
      if (this.settling?.epoch !== g.epoch) this.settling = { epoch: g.epoch, pose: current };
      else good = withinMotion(this.settling.pose, current, 0.05, Math.cos(Math.PI / 30));
    }
    const views = viewer.views.map((v, index) => {
      const sub = binding.getViewSubImage(this.layer, v),
        descriptor = sub.getViewDescriptor();
      const camera = {
        eye: xyz(v.transform.position),
        view: v.transform.inverse.matrix,
        projection: v.projectionMatrix,
      };
      const privateView = g.phase === 'pass' || g.phase === 'done';
      const noDepth = privateView || this.depthMode === 'off';
      const depth = noDepth
        ? null
        : safe(() => {
            if (s.depthActive === false) return null;
            const info =
              this.usage === 'gpu-optimized'
                ? binding.getDepthInformation(v)
                : frame.getDepthInformation(v);
            const sample = depthFrame(info, this.sensorFormat, time, camera);
            return sample && rigid(sample.view) ? sample : null;
          });
      if (
        !rigid(camera.view) ||
        !matrix(camera.projection) ||
        (!noDepth && !depth && this.depthMode === 'enabled' && g.phase !== 'hide')
      )
        good = false;
      return {
        camera,
        eyeKey: v.eye ?? index,
        time,
        previousTime,
        noDepth,
        depth,
        format: this.format,
        size: [sub.colorTexture.width, sub.colorTexture.height],
        viewport: sub.viewport,
        color: sub.colorTexture.createView(descriptor),
        z: sub.depthStencilTexture.createView(descriptor),
      };
    });
    if (good && this.useAnchors) good = this.trackAnchors(frame);
    if (g.unmapped) good = false;
    if (!good) {
      g.interrupt();
      for (const v of views) g.renderer.draw({ ...v, noDepth: false, depth: null });
      return;
    }
    g.w.observe(...eye);
    if (this.depthMode === 'probing') {
      this.probeMs += dt;
      if (this.probeMs >= probeWindowMs) this.finishProbe();
    }
    this.budget.sample(dt);
    smooth(this.light, this.probe, frame, space, dt);
    const support = g.ready && g.aiming ? this.support(frame, current, time) : {};
    // Anchor creation must occur inside the live XR callback, at the
    // displayed filtered position, even if this frame has no hit result.
    const create =
      this.useAnchors &&
      frame.createAnchor &&
      window.XRRigidTransform &&
      (({ p, yaw }) => this.create(frame, p, yaw));
    return g.render({
      views,
      eye,
      dt,
      time,
      ...support,
      current,
      create,
      light: this.light,
      rays: this.budget.rays,
    });
  }
}
