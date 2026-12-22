mod mesh;
use std::cell::RefCell;
use std::collections::BTreeSet;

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

#[derive(Clone, Copy, PartialEq, Debug, Default)]
#[repr(u32)]
enum Phase {
    #[default]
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
    home: Option<Pose>,
    items: Vec<Chest>,
    undo: Option<Vec<Chest>>,
    serial: u32,
    unmapped: bool,
    recovery_source: Option<u32>,
    conflicting_anchors: BTreeSet<u32>,
    stable: u32,
    settle: f32,
    elapsed: f32,
    opening: f32,
    opened: u32,
}
impl Round {
    fn pause(&mut self) {
        // An interrupted recovery must acquire a new correspondence. The
        // tentative map is not a trusted basis for future anchor checks.
        if self.recovery_source.take().is_some() {
            self.unmapped = true;
        }
        self.stable = 0;
        self.settle = 0.;
        for c in self.items.iter_mut().chain(self.undo.iter_mut().flatten()) {
            c.tracked = None
        }
    }
    fn ready(&self) -> bool {
        !self.unmapped && self.stable >= 5 && self.settle >= 120.
    }
    fn tick(&mut self, dt: f32) {
        if !dt.is_finite() || !(0.0..=250.).contains(&dt) {
            self.pause();
            return;
        }
        if self.unmapped {
            return;
        }
        if !self.ready() {
            // The first observation starts the window. Its dt precedes it.
            if self.stable > 0 {
                self.settle += dt;
            }
            self.stable = self.stable.saturating_add(1);
            if self.ready() {
                self.recovery_source = None;
                self.conflicting_anchors.clear();
            }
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
        if let Some(d) = delta.filter(|d| d.valid()) {
            self.map = d.inverse().then(self.map);
        } else if self.items.is_empty() && self.undo.as_ref().is_none_or(Vec::is_empty) {
            self.map = Pose::default();
            self.home = None;
        } else {
            self.unmapped = true;
        }
    }
    // The first valid viewer observation defines home. Later interruptions
    // must settle, even if they occur before the first placement.
    fn observe(&mut self, eye: Pose) {
        if self.home.is_none() && eye.valid() && !self.unmapped {
            self.home = Some(self.map.inverse().then(eye));
            self.stable = 5;
            self.settle = 120.;
        }
    }
    // A surviving, previously tracked rigid anchor supplies translation and
    // yaw. Keep checking that source and all active anchors until settled.
    fn relocalize(&mut self, key: u32, anchor: Pose) -> bool {
        if !self.unmapped || !anchor.valid() {
            return false;
        }
        let Some(c) = self
            .items
            .iter()
            .chain(self.undo.iter().flatten())
            .find(|c| c.key == key)
        else {
            return false;
        };
        self.map = anchor.then(c.offset).then(c.world.inverse());
        self.unmapped = false;
        self.pause();
        self.recovery_source = Some(key);
        true
    }
    fn hiding(&self) -> bool {
        self.phase == Phase::Hide && self.ready() && !self.unmapped
    }
    fn clear(&self, p: Pose, index: usize) -> bool {
        let world = self.map.inverse().then(p);
        self.hiding()
            && p.valid()
            && index <= self.items.len()
            && index < self.goal
            && self.home.is_some_and(|home| world.flat(home) <= 6.)
            && self.items.iter().enumerate().all(|(i, c)| {
                i == index || c.tracked.unwrap_or(self.map.then(c.world)).distance(p) >= 0.32
            })
    }
    fn place(&mut self, p: Pose, anchor: Pose, index: usize) -> u32 {
        if !anchor.valid() || !self.clear(p, index) {
            return 0;
        }
        let world = self.map.inverse().then(p);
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
        let Some(c) = self
            .items
            .iter_mut()
            .chain(self.undo.iter_mut().flatten())
            .find(|c| c.key == key)
        else {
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
            if actual.distance(previous) > 0.035 || (actual.a - previous.a).cos() < 0.999 {
                return false;
            }
        }
        if ready || c.tracked.is_none() {
            c.tracked = Some(actual);
        }
        true
    }
    fn collect(&mut self, key: u32, eye: Pose) -> bool {
        if self.phase != Phase::Seek || self.unmapped || !self.ready() || !eye.valid() {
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
pub fn observe(x: f32, y: f32, z: f32) {
    game(|g| g.observe(pose(x, y, z, 0.)))
}
#[no_mangle]
pub fn relocalize(key: u32, x: f32, y: f32, z: f32, a: f32) -> bool {
    game(|g| g.relocalize(key, pose(x, y, z, a)))
}
#[no_mangle]
pub fn clear_spot(x: f32, y: f32, z: f32, index: usize) -> bool {
    game(|g| g.clear(pose(x, y, z, 0.), index))
}
#[no_mangle]
pub fn place(x: f32, y: f32, z: f32, a: f32, anchor_yaw: f32, index: usize) -> u32 {
    game(|g| g.place(pose(x, y, z, a), pose(x, y, z, anchor_yaw), index))
}
#[no_mangle]
pub fn track(key: u32, x: f32, y: f32, z: f32, a: f32) -> bool {
    game(|g| {
        let valid = g.anchor(key, pose(x, y, z, a));
        if !valid {
            if let Some(source) = g.recovery_source {
                // Either side could be displaced. Require both throughout
                // settling, even if a retry chooses a different source.
                g.conflicting_anchors.extend([source, key]);
            }
        }
        valid
    })
}
#[no_mangle]
pub fn required_anchor(key: u32) -> bool {
    game(|g| g.recovery_source == Some(key) || g.conflicting_anchors.contains(&key))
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
        if g.phase != Phase::Pass || g.unmapped || !g.ready() || !eye.valid() {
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
        2 => g.unmapped as u32,
        3 => g.recovery_source.unwrap_or(0),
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
    #[test]
    fn full_round_and_neutral_start() {
        start(5);
        assert_eq!(place(0., 0., 0., 0., 0., 0), 0);
        observe(0., 1., 0.);
        for i in 0..5 {
            pass();
            assert_eq!(status(0), Phase::Hide as u32);
            assert_eq!(place(6.2, 0., 0., 0., 0., i), 0);
            assert_eq!(place(i as f32 * 0.45, 0., 0., 0., 0., i), i as u32 + 1);
        }
        assert_eq!(place(0.1, 0., 0., 0., 0., 1), 0);
        assert_eq!(place(2.3, 0., 0., 0., 0., 5), 0);
        pass();
        assert!(!seek(f32::NAN, 1., 0.));
        assert!(seek(2., 1., 0.));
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
    fn unknown_origin_needs_a_correspondence() {
        let mut g = Round {
            goal: 1,
            ..Default::default()
        };
        g.observe(pose(9., 1., 0., 0.));
        let k = g.place(pose(9., 0., 1., 1.), pose(9., 0., 1., 0.), 0);
        assert_ne!(k, 0);
        g.reset_space(None);
        g.observe(Pose::default());
        for _ in 0..10 {
            g.tick(30.);
        }
        assert!(!g.ready());
        assert!(!g.relocalize(k + 1, Pose::default()));
        let a = pose(-1., 0.3, 2., -0.4);
        assert!(g.relocalize(k, a));
        assert!(!g.ready());
        for _ in 0..5 {
            assert!(g.anchor(k, a));
            g.tick(30.);
        }
        assert!(g.ready());
        assert!(!g.relocalize(k, a));
        let c = g.map.then(g.items[0].world);
        assert!(c.distance(a) < 1e-5 && (c.a - 0.6).abs() < 1e-5);
    }
    #[test]
    fn anchor_conflict_survives_a_change_of_source_until_settled() {
        start(2);
        observe(0., 1., 0.);
        let a = place(0., 0., 0., 0., 0., 0);
        let b = place(1., 0., 0., 0., 0., 1);
        reset_space(false, 0., 0., 0., 0.);
        assert!(relocalize(a, 1.15, 0., 0., 0.));
        assert!(!track(b, 2., 0., 0., 0.));
        pause();
        assert!(relocalize(b, 2., 0., 0., 0.));
        for _ in 0..5 {
            assert!(required_anchor(a) && required_anchor(b));
            assert!(track(a, 1., 0., 0., 0.));
            assert!(track(b, 2., 0., 0., 0.));
            tick(30.);
        }
        assert!(!required_anchor(a) && !required_anchor(b));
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
        for x in [0., 0.014, 0.028] {
            assert!(g.anchor(0, pose(x, 0., 0., 0.)));
            g.tick(30.);
        }
        assert!(!g.anchor(0, pose(0.042, 0., 0., 0.)));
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
        g.observe(Pose::default());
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
