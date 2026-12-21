// Coordinates here are centimeters. Materials 0..5 belong to the coffer,
// 6..9 to the parlor. Parts 1, 2 and 3+ move around the hinge, rise and sparkle.
use std::{cell::RefCell, f32::consts::TAU};
type V = [f32; 3];
type Vertex = [f32; 8];
fn sub(a: V, b: V) -> V {
    std::array::from_fn(|i| a[i] - b[i])
}
fn unit(v: V) -> V {
    let l = v.iter().map(|a| a * a).sum::<f32>().sqrt();
    v.map(|x| x / l)
}
fn normal(a: V, b: V, c: V) -> V {
    let [x, y, z] = sub(b, a);
    let [u, v, w] = sub(c, a);
    unit([y * w - z * v, z * u - x * w, x * v - y * u])
}
#[derive(Default)]
struct Mesh {
    vertices: Vec<Vertex>,
    part: u32,
    room: usize,
}
impl Mesh {
    fn quad(&mut self, m: u32, f: impl Fn(usize) -> (V, V)) {
        let corners = [0, 1, 2, 3].map(f);
        for i in [0, 1, 2, 0, 2, 3] {
            let ([x, y, z], [a, b, c]) = corners[i];
            self.vertices.push([
                x / 100.,
                y / 100.,
                z / 100.,
                a,
                b,
                c,
                m as f32,
                self.part as f32,
            ]);
        }
    }
    fn flat(&mut self, m: u32, v: [V; 4]) {
        let n = normal(v[0], v[1], v[2]);
        self.quad(m, |i| (v[i], n))
    }
    // Bevel using a cuboid inset and rounded edge normals.
    fn block(&mut self, m: u32, p: V, size: V, r: f32) {
        let h = size.map(|v| v * 0.5);
        let inset = h.map(|v| v - r);
        for axis in 0..3 {
            let u = (axis + 1) % 3;
            let v = (axis + 2) % 3;
            let cuts = |i: usize| [-h[i], -inset[i], inset[i], h[i]];
            for side in [-1., 1.] {
                for x in 0..3 {
                    for y in 0..3 {
                        if r == 0. && (x != 1 || y != 1) {
                            continue;
                        }
                        self.quad(m, |j| {
                            let mut q = [0.; 3];
                            q[axis] = h[axis] * side;
                            q[u] = cuts(u)[x + usize::from(j == 1 || j == 2)];
                            q[v] = cuts(v)[y + usize::from(j >= 2)];
                            let b: V = std::array::from_fn(|k| q[k].clamp(-inset[k], inset[k]));
                            let mut n = [0.; 3];
                            n[axis] = side;
                            if r > 0. {
                                n = unit(sub(q, b))
                            }
                            (std::array::from_fn(|k| b[k] + r * n[k] + p[k]), n)
                        })
                    }
                }
            }
        }
    }
    // Octagonal stepped crown, girdle and pavilion. Front stones face +Z.
    fn jewel(&mut self, m: u32, [x, y, z]: V, r: f32, front: bool) {
        let point = |i: usize, s: f32, t: f32| {
            let (a, b) = (TAU * (i as f32 + 0.5) / 10.).sin_cos();
            if front {
                [x + a * s * r, y + b * s * r, z + t * r]
            } else {
                [x + a * s * r, y + t * r, z + b * s * r]
            }
        };
        let rings = if m == 0 {
            [
                (0.93, -0.12),
                (1., -0.06),
                (1., 0.06),
                (0.93, 0.12),
                (0., 0.12),
            ]
        } else {
            [
                (0.08, -0.7),
                (1., 0.),
                (0.95, 0.11),
                (0.52, 0.52),
                (0., 0.52),
            ]
        };
        for i in 0..10 {
            for w in rings.windows(2) {
                let [(s, t), (u, v)] = [w[0], w[1]];
                self.flat(
                    m,
                    [
                        point(i, s, t),
                        point(i + 1, s, t),
                        point(i + 1, u, v),
                        point(i, u, v),
                    ],
                )
            }
        }
    }
    fn arch(&mut self, m: u32, x: f32, w: f32, r: f32) {
        let p = |side: f32, j: usize| {
            let (s, c) = (j as f32 * TAU / 40.).sin_cos();
            (
                [x + side * w, 9.7 + s * (4.6 + r), c * (7. + r)],
                unit([0., s / 4.6, c / 7.]),
            )
        };
        for j in 0..20 {
            self.quad(m, |k| {
                p(
                    if k == 1 || k == 2 { 1. } else { -1. },
                    j + usize::from(k >= 2),
                )
            });
            for d in [-1., 1.] {
                let (a, _) = p(d, j);
                let (b, _) = p(d, j + 1);
                let center = [a[0], 9.7, 0.];
                self.flat(m, [a, b, center, center])
            }
        }
    }
    fn coffer(&mut self) {
        self.block(1, [0., 1., 0.], [22., 1.4, 14.], 0.42);
        self.block(5, [0., 6., 0.], [21., 0.4, 13.], 0.);
        for s in [-1., 1.] {
            self.block(1, [0., 5.1, 6.55 * s], [22., 8.3, 0.95], 0.31);
            self.block(1, [10.5 * s, 5.1, 0.], [1., 8., 13.], 0.3);
            for y in [1.2, 8.85] {
                self.block(0, [0., y, 7. * s], [22.5, 0.95, 0.65], 0.18);
                self.block(0, [11. * s, y, 0.], [0.6, 0.95, 14.3], 0.16);
                self.block(0, [0., y + (5. - y) * 0.21, 7.03 * s], [21., 0.16, 0.2], 0.);
            }
            for d in [-1., 1.] {
                for x in [7.8, 10.5] {
                    self.block(
                        0,
                        [x * d, 5., 6.9 * s],
                        [if x > 10. { 1.35 } else { 1. }, 8., 0.98],
                        0.23,
                    );
                    for y in [2.7, 5., 7.35] {
                        self.jewel(0, [x * d, y, 7.42 * s], 0.27, true)
                    }
                }
                self.block(0, [9.9 * d, 0.45, 6. * s], [2., 0.9, 2.], 0.24);
                self.jewel(0, [4.8 * d, 5., 7.12 * s], 1.1, true);
                self.jewel(2, [4.8 * d, 5., 7.21 * s], 0.82, true)
            }
            self.jewel(0, [0., 5.1, s * 7.39], 2.75, true);
            self.jewel(2, [0., 5.1, s * 7.81], 2.14, true)
        }
        self.part = 1;
        self.arch(1, 0., 11., 0.);
        self.block(1, [0., 9.31, 0.], [21., 0.18, 13.2], 0.);
        for x in [-8., 8.] {
            self.block(0, [x, 9.15, 0.], [0.28, 0.26, 13.], 0.);
        }
        self.block(0, [0., 9.76, 0.], [22.7, 0.8, 14.8], 0.24);
        for s in [-1., 1.] {
            for (x, w) in [(10.62, 0.61), (7.8, 0.55), (6.74, 0.09), (1., 0.12)] {
                self.arch(0, x * s, w, 0.27)
            }
        }
        self.jewel(0, [0., 14.48, 0.], 2.4, false);
        self.jewel(2, [0., 14.78, 0.], 1.85, false);
        self.part = 0;
        for j in 0..3 {
            for i in 0..6 {
                let x = i as f32 * 3. - 7.5;
                let z = j as f32 * 3.5 - 3.5;
                self.jewel(
                    if (i + j) % 4 == 0 { 3 } else { 0 },
                    [x, 8.1 + 0.55 * x.sin(), z],
                    1.65,
                    false,
                )
            }
        }
        self.part = 2;
        self.jewel(2, [0., 7., 0.], 3.25, false);
        for i in 0..32 {
            self.part = 3 + i;
            self.jewel(
                if i % 3 == 0 { 2 } else { 4 },
                [0., 0., 0.],
                0.13 + (i % 4) as f32 * 0.055,
                false,
            )
        }
    }
    fn parlor(&mut self) {
        self.room = self.vertices.len();
        self.part = 0;
        self.block(6, [0., -2., 0.], [800., 4., 800.], 0.);
        for d in [-1., 1.] {
            self.block(8, [0., 120., 305. * d], [610., 250., 10.], 0.);
            self.block(8, [305. * d, 120., 0.], [10., 250., 610.], 0.);
            self.block(9, [0., 7., 299. * d], [600., 14., 3.], 0.);
            for i in -6..=6 {
                self.block(9, [45. * i as f32, 120., 299. * d], [2., 220., 2.], 0.)
            }
        }
        // The sofa edge at x = -8 cm conceals the chest as the viewer moves left.
        for x in [-172., -22.] {
            for z in [31., 91.] {
                self.block(9, [x, 7., z], [6., 14., 6.], 1.)
            }
        }
        self.block(7, [-98., 19., 60.], [180., 18., 78.], 5.);
        self.block(7, [-98., 49., 29.], [180., 66., 20.], 7.);
        for x in [-137., -59.] {
            self.block(7, [x, 35., 67.], [77., 17., 59.], 5.);
            self.block(7, [x, 61., 43.], [76., 42., 18.], 7.);
        }
        for x in [-180., -16.] {
            self.block(7, [x, 39., 62.], [16., 40., 76.], 5.);
            self.block(9, [x, 22., 99.8], [10., 1.2, 1.], 0.)
        }
    }
}
thread_local! {static MESH:RefCell<Mesh>=RefCell::default();}
#[no_mangle]
pub fn geometry(i: usize) -> usize {
    MESH.with(|v| {
        let mut m = v.borrow_mut();
        if m.vertices.is_empty() {
            m.coffer();
            m.parlor()
        }
        match i {
            0 => m.vertices.as_ptr() as usize,
            1 => m.room,
            _ => m.vertices.len(),
        }
    })
}
