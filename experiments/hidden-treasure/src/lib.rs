mod mesh;
use std::cell::RefCell;

// Gravity-aligned WebXR local space. Positive yaw turns +Z toward +X.
#[derive(Clone, Copy, Default, Debug)]
struct Pose {
    x: f32,
    y: f32,
    z: f32,
    a: f32,
}
impl Pose {
    fn then(self, b: Self) -> Self {
        let (s, c) = self.a.sin_cos();
        pose(
            self.x + c * b.x + s * b.z,
            self.y + b.y,
            self.z - s * b.x + c * b.z,
            self.a + b.a,
        )
    }
    fn inverse(self) -> Self {
        pose(0., 0., 0., -self.a).then(pose(-self.x, -self.y, -self.z, 0.))
    }
    fn distance(self, b: Self) -> f32 {
        (self.x - b.x).hypot(self.z - b.z).hypot(self.y - b.y)
    }
    fn flat(self, b: Self) -> f32 {
        (self.x - b.x).hypot(self.z - b.z)
    }
    fn valid(self) -> bool {
        [self.x, self.y, self.z, self.a]
            .iter()
            .all(|v| v.is_finite())
    }
}
fn pose(x: f32, y: f32, z: f32, a: f32) -> Pose {
    Pose { x, y, z, a }
}

fn triangle(p: &[Pose]) -> bool {
    let [a, b, c] = p[..] else { return false };
    let sides = [a.flat(b), b.flat(c), c.flat(a)];
    let area2 = ((b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z)).abs();
    sides.iter().enumerate().all(|(i, d)| {
        (0.55..=4.).contains(d) && (d - sides[(i + 1) % 3]).abs() > 0.12 && area2 / d > 0.4
    })
}
fn center(p: &[Pose]) -> Pose {
    let mean = |f: fn(&Pose) -> f32| p.iter().map(f).sum::<f32>() / 3.;
    pose(mean(|v| v.x), mean(|v| v.y), mean(|v| v.z), 0.)
}
// Least squares rigid registration with measured gravity fixing two axes.
fn register(world: &[Pose], local: &[Pose]) -> Option<Pose> {
    if !triangle(world) || !triangle(local) {
        return None;
    }
    let (a, b) = (center(world), center(local));
    let (mut dot, mut cross) = (0., 0.);
    for (&p, &q) in world.iter().zip(local) {
        let u = a.inverse().then(p);
        let v = b.inverse().then(q);
        dot += u.x * v.x + u.z * v.z;
        cross += u.z * v.x - u.x * v.z;
    }
    let fit = b.then(pose(0., 0., 0., cross.atan2(dot))).then(a.inverse());
    world
        .iter()
        .zip(local)
        .all(|(&p, &q)| fit.then(p).distance(q) <= 0.035)
        .then_some(fit)
}

#[derive(Clone, Copy, PartialEq, Debug, Default)]
#[repr(u32)]
enum Phase {
    #[default]
    Survey,
    Hide,
    Pass,
    Seek,
    Open,
    Done,
}
#[derive(Clone, Copy, Default)]
struct Chest {
    key: u32,
    world: Pose,
    offset: Pose,
    tracked: Option<Pose>,
    found: bool,
}
#[derive(Default)]
struct Round {
    phase: Phase,
    goal: usize,
    map: Pose,
    marks: Vec<Pose>,
    observations: Vec<Pose>,
    home: Pose,
    items: Vec<Chest>,
    undo: Option<Vec<Chest>>,
    serial: u32,
    manual: bool,
    stable: u32,
    settle: f32,
    elapsed: f32,
    opening: f32,
    opened: u32,
}
impl Round {
    fn pause(&mut self) {
        self.stable = 0;
        self.settle = 0.;
        for c in self.items.iter_mut().chain(self.undo.iter_mut().flatten()) {
            c.tracked = None
        }
    }
    fn ready(&self) -> bool {
        self.stable >= 5 && self.settle >= 120.
    }
    fn tick(&mut self, dt: f32) {
        if !dt.is_finite() || !(0.0..=250.).contains(&dt) {
            self.pause();
            return;
        }
        if !self.ready() {
            // The first observation starts the window. Its dt precedes it.
            if self.stable > 0 {
                self.settle += dt;
            }
            self.stable = self.stable.saturating_add(1);
            return;
        }
        if self.manual {
            return;
        }
        match self.phase {
            Phase::Seek => self.elapsed += dt,
            Phase::Open => {
                self.opening += dt;
                if self.opening >= 1900. {
                    self.phase = if self.items.iter().all(|c| c.found) {
                        Phase::Done
                    } else {
                        Phase::Seek
                    }
                }
            }
            _ => {}
        }
    }
    fn reset_space(&mut self, delta: Option<Pose>) {
        self.pause();
        self.observations.clear();
        if let Some(d) = delta.filter(|d| d.valid()) {
            self.map = d.inverse().then(self.map)
        } else if self.phase == Phase::Survey {
            self.map = Pose::default();
            self.marks.clear()
        } else {
            self.manual = true
        }
    }
    fn mark(&mut self, p: Pose, eye: Pose) -> bool {
        if !self.ready()
            || !p.valid()
            || !eye.valid()
            || (!self.manual && self.phase != Phase::Survey)
        {
            return false;
        }
        self.observations.push(p);
        if self.observations.len() < 3 {
            return true;
        }
        let group = std::mem::take(&mut self.observations);
        if self.manual {
            let Some(fit) = register(&self.marks, &group) else {
                return false;
            };
            self.map = fit;
            // Repaired anchors are created at the reconstructed coffer pose.
            for c in self.items.iter_mut().chain(self.undo.iter_mut().flatten()) {
                c.offset = Pose::default();
            }
            self.manual = false;
            self.pause()
        } else {
            if !triangle(&group) {
                return false;
            }
            self.map = Pose::default();
            self.marks = group;
            self.home = eye;
            self.phase = Phase::Hide;
        }
        true
    }
    fn hiding(&self) -> bool {
        self.phase == Phase::Hide && self.ready() && !self.manual
    }
    fn place(&mut self, p: Pose, anchor: Pose, index: usize) -> u32 {
        if !self.hiding()
            || !p.valid()
            || !anchor.valid()
            || index > self.items.len()
            || index >= self.goal
        {
            return 0;
        }
        let world = self.map.inverse().then(p);
        if world.flat(self.home) > 4.
            || self
                .items
                .iter()
                .enumerate()
                .any(|(i, c)| i != index && c.world.distance(world) < 0.32)
        {
            return 0;
        }
        self.undo = Some(self.items.clone());
        self.serial += 1;
        let c = Chest {
            key: self.serial,
            world,
            offset: anchor.inverse().then(p),
            ..Default::default()
        };
        if index == self.items.len() {
            self.items.push(c)
        } else {
            self.items[index] = c
        }
        self.serial
    }
    fn anchor(&mut self, key: u32, a: Pose) -> bool {
        let ready = self.ready();
        let Some(c) = self.items.iter_mut().find(|c| c.key == key) else {
            return false;
        };
        let expected = self.map.then(c.world);
        let actual = a.then(c.offset);
        if !actual.valid()
            || actual.distance(expected) > 0.055
            || (actual.a - expected.a).cos() < 0.99
        {
            return false;
        }
        // During recovery compare with the first observation of the streak,
        // so several small steps cannot accumulate into a large jump.
        if let Some(previous) = c.tracked {
            if actual.distance(previous) > 0.02 || (actual.a - previous.a).cos() < 0.999 {
                return false;
            }
        }
        if ready || c.tracked.is_none() {
            c.tracked = Some(actual);
        }
        true
    }
    fn collect(&mut self, key: u32, eye: Pose) -> bool {
        if self.phase != Phase::Seek || self.manual || !self.ready() || !eye.valid() {
            return false;
        }
        let Some(c) = self.items.iter_mut().find(|c| c.key == key && !c.found) else {
            return false;
        };
        if c.tracked.unwrap_or(self.map.then(c.world)).distance(eye) > 1.85 {
            return false;
        }
        c.found = true;
        self.phase = Phase::Open;
        self.opening = 0.;
        self.opened = key;
        true
    }
}
thread_local! {static GAME:RefCell<Round>=RefCell::default();}
fn game<T>(f: impl FnOnce(&mut Round) -> T) -> T {
    GAME.with(|g| f(&mut g.borrow_mut()))
}
#[no_mangle]
pub fn start(count: u32) {
    game(|g| {
        *g = Round {
            goal: count.clamp(1, 5) as usize,
            ..Default::default()
        }
    })
}
#[no_mangle]
pub fn tick(dt: f32) {
    game(|g| g.tick(dt))
}
#[no_mangle]
pub fn pause() {
    game(Round::pause)
}
#[no_mangle]
pub fn reset_space(known: bool, x: f32, y: f32, z: f32, a: f32) {
    game(|g| g.reset_space(known.then_some(pose(x, y, z, a))))
}
#[no_mangle]
pub fn mark(x: f32, y: f32, z: f32, ex: f32, ey: f32, ez: f32) -> bool {
    game(|g| g.mark(pose(x, y, z, 0.), pose(ex, ey, ez, 0.)))
}
#[no_mangle]
pub fn place(x: f32, y: f32, z: f32, a: f32, anchor_yaw: f32, index: usize) -> u32 {
    game(|g| g.place(pose(x, y, z, a), pose(x, y, z, anchor_yaw), index))
}
#[no_mangle]
pub fn track(key: u32, x: f32, y: f32, z: f32, a: f32) -> bool {
    game(|g| g.anchor(key, pose(x, y, z, a)))
}
#[no_mangle]
pub fn remove(index: usize) {
    game(|g| {
        if g.hiding() && index < g.items.len() {
            g.undo = Some(g.items.clone());
            g.items.remove(index);
        }
    })
}
#[no_mangle]
pub fn undo() {
    game(|g| {
        if g.hiding() {
            if let Some(v) = g.undo.take() {
                g.items = v
            }
        }
    })
}
#[no_mangle]
pub fn pass() {
    game(|g| {
        if g.hiding() && g.items.len() == g.goal {
            g.phase = Phase::Pass;
            g.undo = None;
        }
    })
}
#[no_mangle]
pub fn seek(x: f32, y: f32, z: f32) -> bool {
    game(|g| {
        let eye = pose(x, y, z, 0.);
        if g.phase != Phase::Pass
            || g.manual
            || !g.ready()
            || !eye.valid()
            || g.map.then(g.home).flat(eye) > 0.8
        {
            return false;
        }
        g.phase = Phase::Seek;
        true
    })
}
#[no_mangle]
pub fn collect(key: u32, x: f32, y: f32, z: f32) -> bool {
    game(|g| g.collect(key, pose(x, y, z, 0.)))
}
#[no_mangle]
pub fn status(i: u32) -> u32 {
    game(|g| match i {
        0 => g.phase as u32,
        1 => g.ready() as u32,
        2 => g.manual as u32,
        3 => g.observations.len() as u32,
        4 => g.items.len() as u32,
        5 => g.items.iter().filter(|c| c.found).count() as u32,
        6 => g.elapsed as u32,
        7 => g.undo.is_some() as u32,
        8 => g.opened,
        9 => g.opening as u32,
        _ => g.goal as u32,
    })
}
#[no_mangle]
pub fn item(i: usize, j: u32) -> f32 {
    game(|g| {
        let Some(c) = g.items.get(i) else { return 0. };
        let p = c.tracked.unwrap_or(g.map.then(c.world));
        match j {
            0 => p.x,
            1 => p.y,
            2 => p.z,
            3 => p.a,
            4 => c.key as f32,
            // A rejected hit anchor is rebuilt at the same position with
            // its original relative yaw. Tracking applies the offset once.
            6 => p.a - c.offset.a,
            _ => c.found as u8 as f32,
        }
    })
}
#[no_mangle]
pub fn retained(key: u32) -> bool {
    game(|g| {
        g.items
            .iter()
            .chain(g.undo.iter().flatten())
            .any(|c| c.key == key)
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    fn points() -> [Pose; 3] {
        [
            pose(0., 0., 0., 0.),
            pose(1.8, 0., 0., 0.),
            pose(0.65, 0.1, 1., 0.),
        ]
    }
    #[test]
    fn full_round_and_neutral_start() {
        start(5);
        for _ in 0..6 {
            tick(25.);
        }
        for p in points() {
            assert!(mark(p.x, p.y, p.z, 0., 1., 0.));
        }
        for i in 0..5 {
            pass();
            assert_eq!(status(0), Phase::Hide as u32);
            assert_eq!(place(4.2, 0., 0., 0., 0., i), 0);
            assert_eq!(place(i as f32 * 0.45, 0., 0., 0., 0., i), i as u32 + 1);
        }
        assert_eq!(place(0.1, 0., 0., 0., 0., 1), 0);
        assert_eq!(place(2.3, 0., 0., 0., 0., 5), 0);
        pass();
        assert!(!seek(f32::NAN, 1., 0.));
        assert!(!seek(1., 1., 0.));
        assert!(seek(0., 1., 0.));
        for i in 0..5 {
            let x = i as f32 * 0.45;
            tick(100.);
            assert!(!collect(i + 1, x, 2., 0.));
            assert!(collect(i + 1, x, 1., 0.));
            for _ in 0..19 {
                tick(100.);
            }
            assert!(!collect(i + 1, x, 1., 0.));
        }
        assert_eq!(status(0), Phase::Done as u32);
        assert_eq!(status(6), 500);
        start(1);
        assert_eq!(status(4), 0);
        assert_eq!(status(6), 0);
    }
    #[test]
    fn rigid_fit() {
        let p = points();
        let d = pose(3., 0.5, 1., 1.4);
        let mut q = p.map(|v| d.then(v));
        q[0].x += 0.01;
        let m = register(&p, &q).unwrap();
        let chest = pose(-0.5, 0.2, 1.3, 0.7);
        assert!(m.then(chest).distance(d.then(chest)) < 0.015 && (m.a - d.a).abs() < 0.01);
        assert!((m.then(p[1]).distance(m.then(p[2])) - p[1].distance(p[2])).abs() < 1e-5);
        q.swap(0, 1);
        assert!(register(&p, &q).is_none());
        q.swap(0, 1);
        q[1].y += 0.1;
        assert!(register(&p, &q).is_none());
        q[1] = q[2];
        assert!(!triangle(&q));
        assert!(!triangle(&[p[0], p[1], pose(0.7, 0., 0., 0.)]));
        assert!(!triangle(&[p[0], p[1], pose(0., 0., 1.8, 0.)]));
    }
    #[test]
    fn recovery_requires_both_time_and_samples() {
        let mut g = Round::default();
        for dt in [200., 11., 11., 11., 11., 75.] {
            g.tick(dt);
            assert!(!g.ready());
        }
        g.tick(1.);
        assert!(g.ready());
        g.pause();
        for _ in 0..4 {
            g.tick(50.);
            assert!(!g.ready());
        }
        g.tick(10.);
        assert!(g.ready());
    }
    #[test]
    fn anchor_stability_window() {
        let mut g = Round::default();
        g.items.push(Chest::default());
        for x in [0., 0.009, 0.018] {
            assert!(g.anchor(0, pose(x, 0., 0., 0.)));
            g.tick(30.);
        }
        assert!(!g.anchor(0, pose(0.027, 0., 0., 0.)));
        g.pause();
        assert!(g.anchor(0, pose(0., 0., 0., -0.06)));
        assert!(!g.anchor(0, pose(0., 0., 0., 0.06)));
        g.pause();
        for _ in 0..5 {
            assert!(g.anchor(0, pose(0.03, 0., 0., 0.)));
            g.tick(30.);
        }
        assert!(g.ready());
    }
    #[test]
    fn offset_and_reset() {
        let mut g = Round {
            goal: 1,
            ..Default::default()
        };
        for _ in 0..6 {
            g.tick(25.)
        }
        for p in points() {
            assert!(g.mark(p, Pose::default()))
        }
        let a = pose(1., 0., 1., 1.);
        let c = a.then(pose(0.02, 0., 0., -0.4));
        let k = g.place(c, a, 0);
        let d = pose(-2., 0.2, 1., 0.65);
        g.reset_space(Some(d));
        assert!(!g.ready());
        assert!(!g.anchor(k, a));
        assert!(g.anchor(k, d.inverse().then(a)));
        let t = g.items[0].tracked.unwrap();
        assert!(d.then(t).distance(c) < 1e-5 && (d.then(t).a - c.a).abs() < 1e-5);
    }
}
