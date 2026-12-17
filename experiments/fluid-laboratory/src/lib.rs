//! The browser owns GPU handles. One Lab lives for the lifetime of the WASM instance.
use std::cell::RefCell;
type V = [f32; 4];
const DT: f32 = 1.0 / 90.0;
const BALL: V = [0.23, 0.49, 0.0, 0.59];

#[repr(C, align(16))]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Particle {
    position: V,
    velocity: V,
}

#[repr(C, align(16))]
#[derive(Default)]
pub struct Params {
    grid: V, // side, spacing, particle spacing, dt
    ball: V,
    view: V, // pixels, world units per pixel, detail
    right: V,
    up: V,
    eye: V,
    drive: V, // jet, viscosity, vessel radius, ceiling
    brush: V, // screen coordinates in world units, strength, sideways impulse
}

#[derive(Default)]
struct Lab {
    params: Params,
    particles: Vec<Particle>,
    yaw: f32,
    pitch: f32,
    zoom: f32,
    debt: f64,
}

impl Lab {
    fn reset(&mut self, detail: bool, mut seed: u32) {
        let cells = if detail { 32 } else { 20 };
        // Keep the seeded lattice independent of the pressure grid. Both
        // grids need two guard nodes per side for the shifted stencils.
        let s = 2.0 / cells as f32;
        let nodes = if detail { 52 } else { 32 };
        self.params.grid = [(nodes + 4) as f32, 4.0 / nodes as f32, s, DT];
        self.params.ball = BALL;
        self.params.drive = [1.0, 0.14, 2.0, 3.25];
        self.params.view[3] = detail as u8 as f32;
        self.yaw = 0.32;
        self.pitch = 0.55;
        self.zoom = 1.0;
        self.debt = 0.0;
        self.particles.clear();
        // Cut a breaking bank and a shallow pool from a jittered volume.
        let mut jitter = || {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            ((seed >> 8) as f32 / 16777216.0 - 0.5) * 0.12
        };
        for j in 0..cells {
            for i in -cells..cells {
                for k in -cells..cells {
                    let x = (i as f32 + 0.5 + jitter()) * s;
                    let y = (j as f32 + 0.51 + jitter()) * s;
                    let z = (k as f32 + 0.5 + jitter()) * s;
                    let bank =
                        (1.0 - ((x + 1.12) * 1.55).powi(2) - ((z + 0.22) * 0.8).powi(2)).max(0.);
                    if x * x + z * z > (2. - s * 0.6).powi(2)
                        || y > 0.34 + bank * 1.2
                        || (x - BALL[0]).powi(2) + (y - BALL[1]).powi(2) + z * z
                            < (BALL[3] + 0.6 * s).powi(2)
                    {
                        continue;
                    }
                    self.particles.push(Particle {
                        position: [x, y, z, 1.],
                        velocity: [1.8 * bank, 1.2 * bank, 0., 0.8],
                    });
                }
            }
        }
    }

    fn camera(&mut self, w: f32, h: f32, dx: f32, dy: f32, zoom: f32) {
        self.yaw = (self.yaw - dx * 0.008) % std::f32::consts::TAU;
        self.pitch = (self.pitch + dy * 0.007).clamp(0.25, 1.45);
        self.zoom = (self.zoom * zoom).clamp(0.7, 2.4);
        let (a, b) = self.yaw.sin_cos();
        let (c, d) = self.pitch.sin_cos();
        let p = &mut self.params;
        p.view[..3].copy_from_slice(&[w, h, (4.85 / w).max(3.85 / h) / self.zoom]);
        p.right = [b, 0., -a, 0.];
        p.up = [-a * c, d, -b * c, 0.];
        p.eye = [a * d, c, b * d, 0.];
    }

    fn steps(&mut self, seconds: f64) -> u32 {
        if seconds <= 0. || !seconds.is_finite() {
            self.debt = 0.;
            return 0;
        }
        self.debt += (seconds * 90.).min(5.);
        let steps = self.debt.floor();
        self.debt -= steps;
        steps as u32
    }
}

thread_local! { static LAB: RefCell<Lab> = RefCell::new(Lab::default()); }

#[no_mangle]
pub extern "C" fn reset(detail: u32, seed: u32) -> usize {
    LAB.with_borrow_mut(|lab| {
        lab.reset(detail != 0, seed);
        lab.particles.len()
    })
}

#[no_mangle]
pub extern "C" fn particles() -> *const Particle {
    LAB.with_borrow(|lab| lab.particles.as_ptr())
}

#[no_mangle]
pub extern "C" fn frame(
    w: f32,
    h: f32,
    dx: f32,
    dy: f32,
    zoom: f32,
    jet: f32,
    x: f32,
    y: f32,
    push: f32,
    side: f32,
) -> *const Params {
    LAB.with_borrow_mut(|lab| {
        lab.camera(w, h, dx, dy, zoom);
        let p = &mut lab.params;
        p.drive[0] = jet.clamp(0., 1.5);
        p.brush = [
            (x - 0.5) * w * p.view[2],
            (0.5 - y) * h * p.view[2],
            push.clamp(0., 1.),
            side.clamp(-1., 1.),
        ];
        &*p as *const Params
    })
}

#[no_mangle]
pub extern "C" fn steps(seconds: f64) -> u32 {
    LAB.with_borrow_mut(|lab| lab.steps(seconds))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn layout() {
        assert_eq!(size_of::<Particle>(), 32);
        assert_eq!(size_of::<Params>(), 128);
        assert_eq!(std::mem::offset_of!(Params, brush), 112);
    }
    #[test]
    fn bounded_clock() {
        let mut lab = Lab::default();
        assert_eq!(lab.steps(10.), 5);
        assert_eq!((0..60).map(|_| lab.steps(1. / 60.)).sum::<u32>(), 90);
        assert_eq!(lab.steps(f64::NAN), 0);
    }
    #[test]
    fn pressure_stencils_fit() {
        let mut lab = Lab::default();
        for detail in [false, true] {
            lab.reset(detail, 13);
            let [side, h, s, dt] = lab.params.grid;
            assert!(6.5 * dt < h);
            let radius = 0.46 * s;
            for offset in [1.5, 2.0] {
                for position in [radius, lab.params.drive[3], 4.0 - radius] {
                    let base = (position / h + offset - 0.5).floor();
                    assert!(base >= 0.0 && base + 2.0 < side);
                }
            }
        }
    }
    #[test]
    fn release() {
        let mut lab = Lab::default();
        for detail in [false, true] {
            lab.reset(detail, 13);
            let initial = lab.particles.clone();
            assert!((if detail { 16000..30000 } else { 3500..8000 }).contains(&initial.len()));
            for p in &initial {
                let [x, y, z, m] = p.position;
                assert_eq!(m, 1.);
                assert!(x * x + z * z < 4. && y > 0. && y < 1.6);
                assert!((x - BALL[0]).hypot(y - BALL[1]).hypot(z) > BALL[3]);
            }
            lab.reset(detail, 13);
            assert_eq!(initial, lab.particles);
            lab.reset(detail, 14);
            assert_ne!(initial[0], lab.particles[0]);
            lab.camera(500., 700., 1., 1000., 10.);
            assert_eq!(lab.zoom, 2.4);
            assert!(lab.params.eye[1] < 1.);
        }
    }
}
