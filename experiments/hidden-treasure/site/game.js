import { distance, Immersion, placementRadius } from './xr.js';
export const phases = ['survey', 'hide', 'pass', 'seek', 'open', 'done'];
export class Game {
  constructor(w, renderer, update) {
    Object.assign(this, { w, renderer, device: renderer.device, update, mode: 'home', epoch: 0 });
    this.xr = new Immersion(this);
    this.invalidate();
  }
  get phase() {
    return phases[this.w.status(0)];
  }
  get manual() {
    return !!this.w.status(2);
  }
  get ready() {
    return !!this.w.status(1);
  }
  get count() {
    return this.w.status(4);
  }
  get surveying() {
    return this.manual || this.phase === 'survey';
  }
  get aiming() {
    return this.surveying || (this.phase === 'hide' && (this.moving || this.count < this.goal));
  }
  active(key) {
    for (let i = 0; i < this.count; i++)
      if (this.w.item(i, 4) === key)
        return !this.w.item(i, 5) || (this.phase === 'open' && this.w.status(8) === key);
    return false;
  }
  invalidate() {
    this.epoch++;
    // A paused XR session can retain its last projection indefinitely, and
    // the preview canvas can still show a hiding draw during handoff.
    // Keep the cover across further invalidations, including an immediate seek.
    if (this.phase === 'pass' || (!this.ready && this.phase !== 'survey')) this.covered = true;
    this.pending = this.lastHit = this.target = null;
    this.id = this.lastID = 0;
    this.notice = '';
    for (const frame of this.frames ?? []) frame.provisional?.then((a) => a?.delete());
    this.frames = [];
  }
  interrupt() {
    this.renderer.resetVisibility();
    this.w.pause();
    this.invalidate();
    this.update();
  }
  start(count) {
    this.goal = count;
    this.xr.release();
    this.w.start(count);
    this.invalidate();
    this.moving = false;
    this.index = 0;
    this.saved = false;
    this.resetView?.();
    if (this.mode === 'preview') {
      // Fixed public landmarks in the simulated room. No sensor calibration.
      for (let i = 0; i < 8; i++) this.w.tick(20);
      for (const p of [
        [0, 0, 0],
        [1.8, 0, 0],
        [0.65, 0, 1],
      ])
        this.w.mark(...p, 0, 0, 0);
    }
    this.update();
  }
  enter(resume) {
    this.mode = 'ar';
    if (resume) {
      this.invalidate();
      this.w.reset_space(false, 0, 0, 0, 0);
      this.update();
    } else this.start(this.goal);
  }
  leave(message) {
    if (this.mode === 'ar') {
      this.saved = !['survey', 'done'].includes(this.phase);
      this.interrupt();
    }
    this.invalidate();
    this.mode = 'home';
    this.covered = false;
    this.error = message;
    this.renderer.clear();
    this.resetView?.();
    this.update();
  }
  repair() {
    this.renderer.resetVisibility();
    this.xr.release();
    this.w.reset_space(false, 0, 0, 0, 0);
    this.invalidate();
    this.update();
  }
  edit(name) {
    if (!this.ready || this.manual || this.phase !== 'hide') return;
    const { w } = this;
    if (name === 'cycle') this.index = (this.index + 1) % this.count;
    if (name === 'move') this.moving = true;
    if (name === 'cancel') this.moving = false;
    if (name === 'remove') w.remove(this.index);
    if (name === 'undo') {
      w.undo();
      // A restored snapshot may predate the current anchor mappings.
      if (this.mode === 'ar' && this.xr.useAnchors && this.count) w.pause();
    }
    this.index = Math.min(this.index, Math.max(0, this.count - 1));
    this.invalidate();
    this.xr.release(false);
    this.update();
  }
  action() {
    const { w, phase } = this;
    if (!this.ready || this.pending) return;
    this.notice = '';
    if (this.aiming) {
      if (this.target) this.pending = { p: this.target.p };
    } else if (phase === 'hide') {
      w.pass();
      this.invalidate();
      this.xr.release(false);
      this.resetView?.();
    } else if (phase === 'pass') {
      if (!w.seek(...(this.mode === 'preview' ? [0, 0, 0] : this.eye)))
        this.notice = 'Return closer to the shared starting point.';
      else this.invalidate();
    } else if (phase === 'seek' && this.id) this.pending = { id: this.id };
    else if (phase === 'done') this.start(this.goal);
    this.update();
  }

  objects() {
    const { w, phase } = this;
    if (!this.ready || this.manual || !['hide', 'seek', 'open'].includes(phase)) return [];
    const list = [];
    for (let i = 0; i < this.count; i++) {
      const key = w.item(i, 4);
      if (!this.active(key)) continue;
      const opening = phase === 'open' && w.status(8) === key;
      list.push([
        ...[0, 1, 2, 3].map((j) => w.item(i, j)),
        key,
        opening ? w.status(9) / 1000 : -1,
        i * 0.23,
        0,
      ]);
    }
    return list;
  }
  // Snapshot the intent before submission. A tap during mapAsync must wait for
  // the next frame. Epoch changes retire all outstanding reads and anchors.
  render({ views, eye, hit, dt, light, rays }) {
    const { epoch, frames } = this;
    this.eye = eye;
    const intent = frames.some((f) => f.intent) ? null : this.pending;
    const testing = intent?.p && hit && distance(intent.p, hit.p) < 0.035;
    // Keep only coordinates across frames, never an XRHitTestResult.
    const frame = {
      dt,
      eye,
      intent,
      testing,
      hit: hit && { p: hit.p, yaw: hit.yaw, anchorYaw: hit.anchorYaw },
      provisional: testing && !this.surveying ? hit.create?.() : null,
    };
    frames.push(frame);
    if (frames.reduce((ms, f) => ms + f.dt, 0) > 250) this.interrupt();
    const objects = this.objects();
    const marker = this.ready && hit && [...hit.p, this.surveying ? 0.042 : placementRadius];
    const reads = views.map((v) =>
      this.renderer.draw({ ...v, objects, light, rays, hit: marker, blank: !this.ready }),
    );
    return Promise.all(reads).then((results) => {
      if (this.epoch !== epoch) return;
      if (results.some((r) => !r.healthy)) {
        this.interrupt();
        this.renderer.resetHealth();
        return;
      }
      frame.id = results.every((r) => r.id === results[0].id) ? results[0].id : 0;
      frame.supported = results.every((r) => r.supported);
      // Once the tap reaches the head with a result, freeze the set of
      // overlapping submissions. Later frames must not extend its wait.
      while (this.epoch === epoch && frames[0]?.id !== undefined) {
        const head = frames[0];
        head.batchSize ??= head.intent ? frames.length : 1;
        if (head.intent && frames.slice(0, head.batchSize).some((f) => f.id === undefined)) return;
        this.accept(frames.splice(0, head.batchSize));
      }
    });
  }
  accept(batch) {
    // Only a healthy readback from the current epoch can retire the cover.
    this.covered = false;
    const { w, phase } = this;
    const { eye } = batch.at(-1);
    const { intent, hit, testing, provisional } = batch[0];
    const release = () => provisional?.then((a) => a?.delete());
    const id = batch.every((f) => f.id === batch[0].id) ? batch[0].id : 0;
    this.id = id && id === this.lastID ? id : 0;
    this.lastID = id;
    // Reads beyond the frozen batch never extend the wait, but a completed
    // one can already rule out the pick while an older read is in flight.
    if (
      intent?.id &&
      (this.id !== intent.id ||
        this.frames.some((f) => f.id !== undefined && f.id !== intent.id))
    ) {
      this.id = this.lastID = 0;
      this.pending = null;
      this.update();
      return;
    }
    w.tick(batch.reduce((ms, f) => ms + f.dt, 0));
    if (phase !== this.phase) {
      release();
      this.invalidate();
      this.update();
      return;
    }
    const sameSurface = (f) => f.supported && f.hit && distance(hit.p, f.hit.p) < 0.035;
    // A newer completed observation can also veto a landmark or placement.
    // Do not wait for unfinished reads beyond the tap's validation window.
    const next =
      hit &&
      batch.every(sameSurface) &&
      (!intent?.p || this.frames.every((f) => f.id === undefined || sameSurface(f)))
        ? { p: hit.p }
        : null;
    this.target = next && this.lastHit && distance(next.p, this.lastHit.p) < 0.035 ? next : null;
    this.lastHit = next;
    if (intent) {
      this.pending = null;
      if (intent.p && testing && this.target) {
        if (this.surveying) {
          const repair = this.manual;
          if (!w.mark(...hit.p, ...eye))
            this.notice = 'Marks did not fit. Retry A, B, C with unequal spacing.';
          if (repair && !this.manual) {
            // Later submissions still describe the old landmark frame.
            this.renderer.resetVisibility();
            this.invalidate();
          }
          this.target = this.lastHit = null;
        } else {
          const key = w.place(
            ...hit.p,
            hit.yaw,
            hit.anchorYaw,
            this.moving ? this.index : this.count,
          );
          if (key) {
            this.index = this.moving ? this.index : this.count - 1;
            this.moving = false;
            this.target = this.lastHit = null;
            this.xr.release(false);
            if (provisional) {
              this.xr.attach(key, provisional);
              // Only observations made with the new anchor can establish
              // stability. Retire overlapping pre-placement reads.
              this.interrupt();
              return;
            }
          } else {
            release();
            this.notice = 'Choose a clear spot closer to home, away from other chests.';
          }
        }
      } else {
        release();
        if (intent.id && this.id === intent.id && w.collect(intent.id, ...eye)) {
          this.invalidate();
          navigator.vibrate?.(24);
        }
      }
    }
    this.update();
  }
}
