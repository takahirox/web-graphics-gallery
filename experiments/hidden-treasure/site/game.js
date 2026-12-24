import { screenRay } from './camera.js';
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
    this.cancelTouch();
    this.screen = null;
    if (!keepObstructions) {
      this.obstructions = [];
      this.sequence = 0;
    }
    if (!keepObstructions || retireReads) this.depthReads = new Map();
    this.accepted = this.sequence;
    this.notice = '';
    this.frames = [];
  }
  discardAnchor() {
    this.provisional?.then((anchor) => anchor?.delete());
    this.provisional = null;
  }
  interrupt({ keepObstructions = true } = {}) {
    this.renderer.resetVisibility();
    this.w.pause();
    // Retire in-flight reads even when measured positions remain trustworthy.
    this.invalidate({ keepObstructions, retireReads: true });
    this.update();
  }
  start(count) {
    this.goal = count;
    this.xr.release();
    this.renderer.resetVisibility();
    this.w.start(count);
    if (this.mode === 'ar') {
      this.xr.subscribe();
      // Wait for the initial placement draw before accepting the first tap.
      this.covered = true;
    }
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
  cancelTouch() {
    clearTimeout(this.touch?.timeout);
    this.xr.cancelRay();
    this.touch = this.pending = this.aim = this.target = null;
    this.accepted = this.sequence;
    this.discardAnchor();
  }
  beginTouch(uv) {
    const screen = this.screen;
    if (
      !screen ||
      this.touch ||
      this.pending ||
      !this.ready ||
      this.covered ||
      !['hide', 'seek'].includes(this.phase) ||
      (this.mode === 'ar' && performance.now() - screen.seen > 220)
    )
      return;
    const touch = (this.touch = {
      uv,
      screen,
      ray: screenRay(screen.camera, uv),
      start: performance.now(),
    });
    if (this.count) touch.pick = this.renderer.pick(screen, uv).catch(() => ({ failed: true }));
    this.notice = '';
    if (this.mode === 'ar' && this.aiming) this.xr.requestRay(touch);
    return touch;
  }
  async releaseTouch(touch) {
    if (!touch || touch !== this.touch || touch.released) return;
    const tap = (touch.released = performance.now());
    if (this.mode === 'ar' && this.phase === 'hide') {
      touch.timeout = setTimeout(() => {
        if (this.touch === touch) {
          this.drop('expired');
          this.update();
        }
      }, 250);
    }
    const picked = await touch.pick;
    if (touch !== this.touch) return;
    if (
      picked?.failed ||
      (this.mode === 'ar' && (performance.now() - tap > 250 || tap - touch.start > 500))
    ) {
      this.drop('expired');
    } else if (this.phase === 'seek') {
      this.touch = null;
      if (picked) this.pending = { ...picked, tap, eyeKey: touch.screen.eyeKey };
      else this.notice = 'Tap a visible chest within 1.85 m.';
    } else if (picked) {
      // A chest consumes the gesture even in move mode.
      this.cancelTouch();
      if (this.moving) this.notice = 'Choose a clear spot to move the chest.';
      else {
        for (let i = 0; i < this.count; i++) if (this.w.item(i, 4) === picked.id) this.index = i;
        this.notice = 'Selected #' + (this.index + 1);
      }
    } else if (this.aiming) {
      // Fast taps may end before the first hit-test frame.
      this.pending = { ...this.aim, tap, time: this.aim?.time ?? this.xr.last };
    } else this.cancelTouch();
    this.update();
  }
  action() {
    const { w, phase } = this;
    if (!this.ready || this.pending) return;
    this.notice = '';
    if (phase === 'hide' && !this.aiming) {
      this.xr.unsubscribe();
      this.xr.finishProbe();
      w.pass();
      this.invalidate();
      this.xr.release(false);
      this.resetView?.();
    } else if (phase === 'pass') {
      if (w.seek(...this.eye)) {
        this.invalidate();
      }
    } else if (phase === 'done') this.start(this.goal);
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
        Number(phase === 'hide' && i === this.index),
      ]);
    }
    return list;
  }
  candidate({ hit, blocked, eye, current, time, dt }) {
    const { w, pending, aim } = this;
    const now = performance.now();
    let candidate;
    if (this.ready && this.aiming && this.touch && !blocked) {
      if (hit) {
        const gap = aim ? distance(hit.p, aim.p) : Infinity;
        const blend =
          gap < 0.1 && this.mode === 'ar' ? 1 - Math.exp(-dt / (55 * (1 - gap / 0.1))) : 1;
        const p =
          blend === 1 ? hit.p.slice() : hit.p.map((v, i) => aim.p[i] + blend * (v - aim.p[i]));
        candidate = {
          p,
          yaw: hit.yaw,
          time: hit.time ?? time,
          seen: hit.seen ?? now,
          eye,
          camera: current,
        };
        if (aim) this.metric('aim delta mm', Math.round(distance(p, aim.p) * 1000));
      } else if (
        this.mode === 'ar' &&
        aim &&
        time - aim.time <= 200 &&
        now - aim.seen <= 200 &&
        distance(eye, aim.eye) < 0.14
      )
        candidate = aim;
    }
    if (pending && !pending.p && candidate) {
      if (this.mode === 'ar' && time - pending.time > 220) return null;
      Object.assign(pending, candidate);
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
    this.obstructions = this.obstructions.filter((b) => b.sequence > sequence || !sameSpot(p, b.p));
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
    const allMeasured = views.every((v) => v.depth);
    const missing = views.some((v) => !v.room && !v.noDepth && !v.depth);
    let candidate = this.candidate(input);
    if (
      candidate &&
      missing &&
      !probing &&
      (!this.target || distance(this.target.p, candidate.p) > 0.18 || time - this.lastDepth > 200)
    ) {
      // The only hit may arrive while the finger is still down. releaseTouch
      // copies the pose, its original timestamp and this clearance requirement.
      if (pending?.submitted) candidate = null;
      else candidate.needsClearance = true;
    }
    const atBlocker = () =>
      candidate && this.obstructions.some(({ p, radius }) => distance(candidate.p, p) < radius);
    // Falling back to hit tests supplies no clearance for a measured veto.
    if (!allMeasured && atBlocker()) candidate = null;
    this.aim = candidate;
    // Keep an unverified held pose out of the placement preview.
    if (!pending && missing && candidate?.needsClearance) candidate = null;
    if (
      !candidate ||
      (this.target &&
        (distance(this.target.p, candidate.p) > 0.22 ||
          Math.abs(this.target.p[1] - candidate.p[1]) > 0.085 ||
          (this.mode === 'ar' && time - this.target.time > 200)))
    ) {
      this.target = null;
      this.accepted = sequence - 1;
      if (
        pending &&
        !candidate &&
        (pending.p ||
          input.blocked ||
          this.mode === 'preview' ||
          time - pending.time > 220 ||
          performance.now() - pending.tap > 250)
      )
        this.drop('surface changed');
      this.update();
    }
    // Any eye can veto a hit. Only a clear center in every eye can retire it.
    if (candidate && views.some((v) => v.depth)) depthReads.set(sequence, { time, p: candidate.p });
    // During negotiation a stalled first sample ages out with hit grace.
    const waiting =
      candidate &&
      !allMeasured &&
      (pending?.needsClearance || this.earlierDepth(candidate.p, sequence));
    const tap = pending && candidate && !pending.submitted && !waiting;
    if (tap) pending.submitted = sequence;
    // For unverified poses, let trackAnchors create the anchor after clearance.
    if (tap && create && !pending.needsClearance && !atBlocker())
      this.provisional = create(candidate);
    const objects = this.objects();
    const reads = views.map((v) => {
      return this.renderer.draw({
        ...v,
        noDepth: !v.depth,
        light,
        rays,
        placing: true,
        requireClearance: allMeasured && (candidate?.needsClearance || atBlocker()),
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
      const healthy = allMeasured && results.every((r) => r.healthy);
      const clear = healthy && results.every((r) => r.clearCenter);
      // An earlier read can also have found a blocker since this draw.
      const obstructed = atBlocker();
      const supported = results.every((r) => r.supported) && (!obstructed || clear);
      const current = sequence > this.accepted;
      if (depthReads.delete(sequence)) {
        // An unusable projection can withhold the ring for this draw.
        // Only a measured veto persists across depth gaps and fallback.
        if (supported && clear) {
          if (obstructed || depthReads.size) this.clearSpot(candidate.p, sequence);
        } else if (results.some((r) => r.veto)) {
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
      if (probing && healthy) this.xr.finishProbe(true);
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
      // A select can arrive during local readback. Let support() rank its
      // hits against the frozen pose before committing the placement.
      const native = this.touch?.native;
      if (
        intent?.validated &&
        (!native || native.ranked) &&
        !this.earlierDepth(intent.p, intent.submitted)
      ) {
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
    if (this.phase === 'hide' && this.touch?.uv) this.markMiss?.(this.touch.uv);
    this.cancelTouch();
    this.notice =
      this.phase === 'seek' ? 'Tap a visible chest again.' : 'Try tapping a clear spot again.';
  }
  render(input) {
    const { views, eye, dt, light, rays } = input;
    this.eye = eye;
    // The screen view is drawn last, leaving its owned attachment available
    // for synchronous copies between XR callbacks. Retain only plain data.
    const { camera, viewport, eyeKey } = views.at(-1);
    const { x, y, width, height } = viewport;
    this.screen = { camera, eyeKey, viewport: { x, y, width, height }, seen: performance.now() };
    if (this.phase === 'hide') {
      this.w.tick(dt);
      return this.hide(input);
    }
    if (this.touch && this.touch.screen.eyeKey !== eyeKey) this.drop('view changed');
    const { epoch, frames } = this;
    const intent = frames.some((f) => f.intent) ? null : this.pending;
    const frame = { dt, eye, intent };
    frames.push(frame);
    if (frames.reduce((ms, f) => ms + f.dt, 0) > 250) this.interrupt();
    const objects = this.objects();
    const privateView = this.phase === 'pass' || this.phase === 'done';
    // Track the contact from pointerdown, even before the CPU knows its ID.
    const contact = this.touch?.screen ?? this.pending;
    const reads = views.map((v) =>
      this.renderer.draw({
        ...v,
        objects,
        light,
        rays,
        confirm: !!contact && v.eyeKey === contact.eyeKey,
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
      frame.id = results.at(-1).id ?? 0;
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
    if (
      intent &&
      (id !== intent.id ||
        (this.mode === 'ar' && performance.now() - intent.tap > 250) ||
        this.frames.some((f) => f.id !== undefined && f.id !== intent.id))
    ) {
      this.pending = null;
      this.notice = 'Tap a visible chest within 1.85 m.';
      this.update();
      return;
    }
    w.tick(batch.reduce((ms, f) => ms + f.dt, 0));
    if (phase !== this.phase) {
      this.invalidate();
    } else if (intent) {
      this.pending = null;
      if (w.collect(intent.id, ...eye)) {
        this.invalidate();
        navigator.vibrate?.(24);
      }
    }
    this.update();
  }
}
