import { distance, Immersion, placementRadius } from './xr.js';
export const phases = ['hide', 'pass', 'seek', 'open', 'done'];
const blockerRadius = 0.18;
const sameSpot = (a, b) => distance(a, b) < 0.02;
export class Game {
  constructor(w, renderer, update) {
    Object.assign(this, { w, renderer, device: renderer.device, update, mode: 'home', epoch: 0 });
    this.debug = new URLSearchParams(location.search).has('treasureDebug');
    this.xr = new Immersion(this);
    this.invalidate();
    this.covered = false;
  }
  get phase() {
    return phases[this.w.status(0)];
  }
  get unmapped() {
    return !!this.w.status(2);
  }
  get ready() {
    return !!this.w.status(1);
  }
  get count() {
    return this.w.status(4);
  }
  get aiming() {
    return this.phase === 'hide' && (this.moving || this.count < this.goal);
  }
  get slot() {
    return this.moving ? this.index : this.count;
  }
  metric(event, value) {
    if (this.debug) console.debug('[treasure]', event, value);
  }
  active(key) {
    for (let i = 0; i < this.count; i++)
      if (this.w.item(i, 4) === key)
        return !this.w.item(i, 5) || (this.phase === 'open' && this.w.status(8) === key);
    return false;
  }
  invalidate({ keepObstructions = false, retireReads = false } = {}) {
    this.epoch++;
    // A paused XR session can retain its last projection indefinitely, and
    // the preview canvas can still show a hiding draw during handoff.
    // Keep the cover across further invalidations, including an immediate seek.
    if (this.phase === 'pass' || !this.ready) this.covered = true;
    if (this.pending) this.metric('input dropped', 'state changed');
    this.discardAnchor();
    this.pending = this.aim = this.target = null;
    if (!keepObstructions) {
      this.obstructions = [];
      this.sequence = 0;
    }
    if (!keepObstructions || retireReads) this.depthReads = new Map();
    this.accepted = this.sequence;
    this.id = this.lastID = 0;
    this.notice = '';
    this.frames = [];
  }
  discardAnchor() {
    this.provisional?.then((anchor) => anchor?.delete());
    this.provisional = null;
  }
  interrupt({ spaceChanged = false } = {}) {
    this.renderer.resetVisibility();
    this.w.pause();
    // Pausing retires in-flight reads, but a missing pose supplies no
    // clearance for measurements in the same reference space.
    this.invalidate({ keepObstructions: !spaceChanged, retireReads: true });
    this.update();
  }
  start(count) {
    this.goal = count;
    this.xr.release();
    this.renderer.resetVisibility();
    this.w.start(count);
    this.invalidate();
    this.moving = false;
    this.index = 0;
    this.started = performance.now();
    this.firstTarget = false;
    this.resetView?.();
    if (this.mode === 'preview') this.w.observe(0, 0, 0);
    this.update();
  }
  enter() {
    this.mode = 'ar';
    this.start(this.goal);
  }
  leave(message) {
    this.invalidate();
    this.mode = 'home';
    this.covered = false;
    this.error = message;
    this.renderer.clear();
    this.resetView?.();
    this.update();
  }
  retry() {
    this.xr.previous = null;
    this.interrupt();
  }
  edit(name) {
    if (!this.ready || this.phase !== 'hide') return;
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
    this.invalidate({ keepObstructions: true });
    this.xr.release(false);
    this.update();
  }
  action() {
    const { w, phase } = this;
    if (!this.ready || this.pending) return;
    this.notice = '';
    if (this.aiming) {
      const now = performance.now();
      // The last validated hit enables the action, but the renderer has
      // already drawn the latest filtered aim while its read is in flight.
      // The simulated room has no aging sensor data. Its next draw still
      // checks the frozen pose, camera motion, clearance and visibility.
      if (this.target && this.aim && (this.mode === 'preview' || now - this.target.seen <= 220)) {
        this.pending = { ...this.aim, tap: now };
      } else {
        this.metric('input dropped', 'expired');
        this.target = null;
      }
    } else if (phase === 'hide') {
      this.xr.finishProbe();
      w.pass();
      this.invalidate();
      this.xr.release(false);
      this.resetView?.();
    } else if (phase === 'pass') {
      if (w.seek(...this.eye)) {
        this.invalidate();
      }
    } else if (phase === 'seek' && this.id) this.pending = { id: this.id };
    else if (phase === 'done') this.start(this.goal);
    this.update();
  }

  objects() {
    const { w, phase } = this;
    if (!this.ready || !['hide', 'seek', 'open'].includes(phase)) return [];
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
  candidate({ hit, blocked, eye, current, time, dt }) {
    const { w, pending, aim } = this;
    const now = performance.now();
    let candidate;
    if (this.ready && this.aiming && !blocked) {
      if (hit) {
        const gap = aim ? distance(hit.p, aim.p) : Infinity;
        const blend =
          gap < 0.1 && this.mode === 'ar' ? 1 - Math.exp(-dt / (55 * (1 - gap / 0.1))) : 1;
        const p =
          blend === 1 ? hit.p.slice() : hit.p.map((v, i) => aim.p[i] + blend * (v - aim.p[i]));
        candidate = { p, yaw: hit.yaw, time, seen: now, eye, camera: current };
        if (aim) this.metric('aim delta mm', Math.round(distance(p, aim.p) * 1000));
      } else if (
        this.mode === 'ar' &&
        aim &&
        time - aim.time <= 200 &&
        distance(eye, aim.eye) < 0.14
      )
        candidate = aim;
    }
    if (pending && candidate) {
      const changed =
        distance(candidate.p, pending.p) > 0.22 ||
        Math.abs(candidate.p[1] - pending.p[1]) > 0.085 ||
        distance(eye, pending.eye) > 0.18 ||
        (this.mode === 'ar' && (time - pending.time > 300 || now - pending.tap > 250));
      candidate = changed ? null : pending;
    }
    if (candidate && !w.clear_spot(...candidate.p, this.slot)) {
      this.metric('rejected', 'clearance');
      candidate = null;
    }
    return candidate;
  }
  rememberBlocker(p, sequence) {
    // Coalesce jitter without truncating the 18 cm neighborhood of any
    // measured point. Keep the center fixed so the radius stays bounded.
    const entry = this.obstructions.find((b) => sameSpot(p, b.p));
    if (entry) {
      entry.radius = Math.max(entry.radius, blockerRadius + distance(p, entry.p));
      entry.sequence = Math.max(entry.sequence, sequence);
    } else this.obstructions.push({ p, radius: blockerRadius, sequence });
  }
  clearSpot(p, sequence) {
    // A clear center only supersedes measurements at that spot, even
    // when it lies inside another obstruction's wider safety radius.
    this.obstructions = this.obstructions.filter(
      (b) => b.sequence > sequence || !sameSpot(p, b.p),
    );
    for (const [id, read] of this.depthReads) {
      if (id < sequence && sameSpot(p, read.p)) this.depthReads.delete(id);
    }
  }
  earlierDepth(p, before) {
    for (const [id, read] of this.depthReads) {
      if (id >= before || distance(p, read.p) >= blockerRadius) continue;
      if (this.xr.depthMode === 'enabled' || this.xr.last - read.time <= 200) return true;
    }
    return false;
  }
  rejectPlacement() {
    this.metric('rejected', 'obstructed');
    this.aim = this.target = null;
    if (this.pending) this.drop('obstructed');
  }
  // Freeze the displayed pose for validation. Later observations may
  // disprove it but never extend the placement deadline.
  hide(input) {
    const { views, light, rays, create, time } = input;
    const { w, epoch, pending, depthReads } = this;
    const sequence = ++this.sequence;
    const probing = this.mode === 'ar' && this.xr.depthMode === 'probing';
    const measured = views.every((v) => v.depth);
    const missing = views.some((v) => !v.room && !v.noDepth && !v.depth);
    let candidate = this.candidate(input);
    if (
      candidate &&
      missing &&
      !probing &&
      (!this.target || distance(this.target.p, candidate.p) > 0.18 || time - this.lastDepth > 200)
    )
      candidate = null;
    const atBlocker = () =>
      candidate && this.obstructions.some(({ p, radius }) => distance(candidate.p, p) < radius);
    // Falling back to hit tests supplies no clearance for a measured veto.
    if (!measured && atBlocker()) candidate = null;
    this.aim = candidate;
    if (
      !candidate ||
      (this.target &&
        (distance(this.target.p, candidate.p) > 0.22 ||
          Math.abs(this.target.p[1] - candidate.p[1]) > 0.085 ||
          (this.mode === 'ar' && time - this.target.time > 200)))
    ) {
      this.target = null;
      this.accepted = sequence - 1;
      if (pending && !candidate) this.drop('surface changed');
      this.update();
    }
    // Missing or inconclusive depth must not outrank a pending veto.
    // During negotiation a stalled first sample ages out with hit grace.
    if (candidate && measured) depthReads.set(sequence, { time, p: candidate.p });
    const waiting = candidate && !measured && this.earlierDepth(candidate.p, sequence);
    const tap = pending && candidate && !pending.submitted && !waiting;
    if (tap) pending.submitted = sequence;
    if (tap && create) this.provisional = create(candidate);
    const objects = this.objects();
    const reads = views.map((v) => {
      return this.renderer.draw({
        ...v,
        noDepth: !v.depth,
        light,
        rays,
        placing: true,
        requireClearance: measured && atBlocker(),
        probing,
        objects: missing && !probing ? [] : objects,
        hit: candidate && [...candidate.p, placementRadius],
        read: !!(
          v.room ||
          this.covered ||
          tap ||
          (candidate && (objects.length || v.depth)) ||
          (v.depth && probing)
        ),
      });
    });
    return Promise.all(reads).then((results) => {
      // Edits and lost candidates retire the UI result. Interruptions
      // also retire unfinished measurements by replacing the read map.
      if (this.depthReads !== depthReads) return;
      const healthy = measured && results.every((r) => r.healthy);
      const clear = healthy && results.every((r) => r.clearCenter);
      // An earlier read can also have found a blocker since this draw.
      const obstructed = atBlocker();
      const supported = results.every((r) => r.supported) && (!obstructed || clear);
      const current = sequence > this.accepted;
      if (depthReads.delete(sequence)) {
        // Only a measured veto can extend a known blocker or outlive
        // the draw. Withholding the ring for missing clearance cannot.
        if (supported && clear) {
          if (obstructed || depthReads.size) this.clearSpot(candidate.p, sequence);
        } else if (results.some((r) => r.veto) || (current && !supported && !obstructed)) {
          this.rememberBlocker(candidate.p, sequence);
          if (
            !current &&
            this.aim &&
            !this.target?.clear &&
            distance(this.aim.p, candidate.p) < blockerRadius
          ) {
            this.rejectPlacement();
            this.update();
          }
        }
      }
      if (this.epoch !== epoch) return;
      this.covered = false;
      if (probing && healthy && results.every((r) => r.pickingCovered)) this.xr.finishProbe(true);
      if (candidate && current && (!missing || probing || !supported)) {
        this.accepted = sequence;
        if (!supported) {
          this.rejectPlacement();
        } else if (
          this.aim &&
          (this.mode === 'preview' ||
            (candidate.time + 200 >= this.xr.last && performance.now() - candidate.seen <= 220))
        ) {
          if (!missing) this.lastDepth = time;
          this.notice = '';
          this.target = { ...candidate, clear };
          if (!this.firstTarget) {
            this.firstTarget = true;
            this.metric('ready ms', performance.now() - this.started);
          }
        }
      }
      if (tap && this.pending === pending) {
        if (!supported) this.drop('blocked');
        else pending.validated = true;
      }
      // Keep the frozen pose and its live-frame anchor while earlier reads
      // settle. A hole at the center cannot retire a possible foreground veto.
      const intent = this.pending;
      if (intent?.validated && !this.earlierDepth(intent.p, intent.submitted)) {
        if (this.mode === 'ar' && performance.now() - intent.tap > 250) this.drop('late');
        else {
          this.pending = null;
          const key = w.place(...intent.p, intent.yaw, intent.yaw, this.slot);
          if (key) {
            this.metric('placed ms', performance.now() - intent.tap);
            this.index = this.moving ? this.index : this.count - 1;
            this.moving = false;
            const anchor = this.provisional;
            this.provisional = null;
            this.invalidate({ keepObstructions: true });
            this.xr.release(false);
            if (anchor) this.xr.attach(key, anchor);
          } else {
            this.drop('clearance');
          }
        }
      }
      this.update();
    });
  }
  drop(reason) {
    this.metric('input dropped', reason);
    this.discardAnchor();
    this.pending = this.target = null;
    this.notice = 'Aim again at a clear spot.';
  }
  render(input) {
    const { views, eye, dt, light, rays } = input;
    this.eye = eye;
    if (this.phase === 'hide') {
      this.w.tick(dt);
      return this.hide(input);
    }
    const { epoch, frames } = this;
    const intent = frames.some((f) => f.intent) ? null : this.pending;
    const frame = { dt, eye, intent };
    frames.push(frame);
    if (frames.reduce((ms, f) => ms + f.dt, 0) > 250) this.interrupt();
    const objects = this.objects();
    const privateView = this.phase === 'pass' || this.phase === 'done';
    const reads = views.map((v) =>
      this.renderer.draw({
        ...v,
        objects,
        light,
        rays,
        blank: !this.ready,
        read: !privateView || this.covered || !!v.room,
      }),
    );
    return Promise.all(reads).then((results) => {
      if (this.epoch !== epoch) return;
      if (results.some((r) => !r.healthy)) {
        this.interrupt();
        this.renderer.resetHealth();
        return;
      }
      frame.id = results.every((r) => r.id === results[0].id) ? (results[0].id ?? 0) : 0;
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
    const { intent } = batch[0];
    const id = batch.every((f) => f.id === batch[0].id) ? batch[0].id : 0;
    this.id = id && id === this.lastID ? id : 0;
    this.lastID = id;
    // Reads beyond the frozen batch never extend the wait, but a completed
    // one can already rule out the pick while an older read is in flight.
    if (
      intent?.id &&
      (this.id !== intent.id || this.frames.some((f) => f.id !== undefined && f.id !== intent.id))
    ) {
      this.id = this.lastID = 0;
      this.pending = null;
      this.update();
      return;
    }
    w.tick(batch.reduce((ms, f) => ms + f.dt, 0));
    if (phase !== this.phase) {
      this.invalidate();
    } else if (intent) {
      this.pending = null;
      if (this.id === intent.id && w.collect(intent.id, ...eye)) {
        this.invalidate();
        navigator.vibrate?.(24);
      }
    }
    this.update();
  }
}
