use crate::track::*;
use std::f32::consts::TAU;
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Vertex {
    p: V,
    n: V,
    color: V,
    kind: f32,
    uv: [f32; 2],
}
impl Vertex {
    fn new(p: V, n: V, color: V, kind: f32) -> Self {
        Self {
            p,
            n,
            color,
            kind,
            uv: [0.; 2],
        }
    }
}
#[derive(Default)]
pub struct Mesh {
    pub vertices: Vec<Vertex>,
    pub indices: Vec<u32>,
    pub chunks: Vec<[f32; 8]>,
}
const BLACK: V = [0.014, 0.019, 0.032];
const WHITE: V = [0.83, 0.82, 0.73];
const AMBER: V = [1., 0.24, 0.02];
const STEEL: V = [0.36, 0.38, 0.43];
const PAINT: V = [0.025, 0.42, 0.58];
fn random(seed: &mut u32) -> f32 {
    *seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
    (*seed >> 8) as f32 / 16777216.
}
impl Mesh {
    fn mark(&self) -> f32 {
        self.indices.len() as f32
    }
    // Conservative sphere per index range, including every tree tip.
    fn batch(&mut self, start: usize, detail: bool) {
        let first = self.chunks.last().map_or(0., |b| b[1]);
        let mut min = [f32::MAX; 3];
        let mut max = [f32::MIN; 3];
        for v in &self.vertices[start..] {
            for axis in 0..3 {
                min[axis] = min[axis].min(v.p[axis]);
                max[axis] = max[axis].max(v.p[axis]);
            }
        }
        let center = mix(min, max, 0.5);
        let radius = sub(max, center).iter().map(|x| x * x).sum::<f32>().sqrt() + 0.1;
        self.chunks.push([
            first,
            self.mark(),
            radius,
            center[0],
            center[1],
            center[2],
            detail as u8 as f32,
            0.,
        ]);
    }
    fn quad(&mut self, v: [Vertex; 4]) {
        let i = self.vertices.len() as u32;
        self.vertices.extend(v);
        self.indices.extend([i, i + 1, i + 2, i, i + 2, i + 3]);
    }
    fn face(&mut self, p: [V; 4], color: V, kind: f32) {
        let n = unit(cross(sub(p[1], p[0]), sub(p[3], p[0])));
        self.quad(p.map(|p| Vertex::new(p, n, color, kind)))
    }
    fn block(&mut self, f: Frame, [x, y, z]: V, [w, h, d]: V, c: V, m: f32) {
        let v: Vec<_> = (0..8)
            .map(|i| {
                f.at(
                    x + w * ((i & 1) as f32 - 0.5),
                    y + h * (((i >> 1) & 1) as f32 - 0.5),
                    z + d * (((i >> 2) & 1) as f32 - 0.5),
                )
            })
            .collect();
        for ids in [
            [0, 2, 3, 1],
            [4, 5, 7, 6],
            [0, 4, 6, 2],
            [1, 3, 7, 5],
            [2, 6, 7, 3],
            [0, 1, 5, 4],
        ] {
            self.face(ids.map(|i: usize| v[i]), c, m)
        }
    }
    fn cone(&mut self, p: V, r: f32, top: f32, h: f32, c: V, sides: usize) {
        let ring = |i: usize, r: f32, y: f32| {
            let a = TAU * i as f32 / sides as f32;
            add(p, [a.cos() * r, y, a.sin() * r])
        };
        for i in 0..sides {
            self.face(
                [
                    ring(i, r, 0.),
                    ring(i, top, h),
                    ring(i + 1, top, h),
                    ring(i + 1, r, 0.),
                ],
                scale(c, 0.92 + 0.08 * (i as f32 * 23.).sin()),
                0.,
            );
        }
    }
    fn pine(&mut self, p: V, h: f32, tint: f32) {
        self.cone(p, h * 0.024, h * 0.012, h * 0.56, [0.12, 0.063, 0.03], 5);
        for i in 0..4 {
            let l = i as f32;
            let c = scale([0.07, 0.18, 0.124], tint * (0.46 + l * 0.21));
            let point = |j: i32| {
                let a = j as f32 * TAU / 10. + l;
                let r = h * (0.21 - l * 0.028) * if j % 2 == 0 { 1. } else { 0.61 };
                add(
                    p,
                    [
                        a.sin() * r,
                        h * (0.22 + l * 0.147 + 0.06 * (j % 2) as f32),
                        a.cos() * r,
                    ],
                )
            };
            let tip = add(p, [0., h * (0.64 + l * 0.124), 0.]);
            for j in 0..10 {
                let a = point(j);
                let b = point(j + 1);
                let n = unit(cross(sub(b, a), sub(tip, a)));
                let k = self.vertices.len() as u32;
                for q in [a, b, tip] {
                    self.vertices.push(Vertex::new(
                        q,
                        n,
                        if q == tip { scale(c, 1.45) } else { c },
                        3.,
                    ))
                }
                self.indices.extend([k, k + 1, k + 2]);
            }
        }
    }
    fn arch(&mut self, f: Frame) {
        for s in [-1., 1.] {
            self.block(f, [s * 8.9, 3., 0.], [0.48, 6., 0.72], BLACK, 0.);
            self.block(f, [s * 8.9, 3.7, -0.38], [0.25, 3.4, 0.06], AMBER, 2.);
        }
        self.block(f, [0., 6.1, 0.], [18.3, 1., 0.78], BLACK, 0.);
        self.block(f, [0., 5.64, -0.4], [18.3, 0.09, 0.06], AMBER, 2.);
        for i in 0..40 {
            for j in 0..2 {
                if (i + j) % 2 == 0 {
                    self.block(
                        f,
                        [i as f32 * 0.39 - 7.605, 5.96 + j as f32 * 0.38, -0.403],
                        [0.39, 0.38, 0.02],
                        WHITE,
                        0.,
                    )
                }
            }
        }
    }
    pub fn build(track: &Track) -> Self {
        let mut mesh = Self::default();
        let mut seed = 17;
        let mut rng = || random(&mut seed);
        // Wider rings converge on the island summit. The first rings share
        // the road's outer vertices exactly, including the closed seam.
        let rings = [
            -150., -90., -55., -32., -19., -12., -9., 9., 12., 17., 25., 37., 55., 80., 115., 155.,
            210., 280., 360., 500.,
        ];
        let terrain = |i: usize, x: f32| {
            let f = track.nodes[i % N];
            let t = (i % N) as f32 * TAU / N as f32;
            let a = x.abs() - 9.;
            let rough = (t * 37. + x * 0.12).sin() * 0.45
                + (t * 79. - x * 0.26).cos() * 0.23
                + (t * 173. + x).sin() * 0.16;
            let mut p = f.at(x, 0., 0.);
            let radial = unit([f.p[0], 0., f.p[2]]);
            if x > 0. {
                let u = (a / 491.).powf(0.76);
                let ridge = 0.52
                    + 0.24 * (t * 5.).cos()
                    + 0.19 * (t * 13. + x * 0.035).sin()
                    + 0.11 * (t * 23.).cos();
                let h = f.p[1] + 9. * f.bank + a * (ridge + rough * 0.38) * 1.23;
                p = mix(p, scale(f.p, 1. - u), ((x - 20.) / 75.).clamp(0., 1.));
                p[1] = h * (1. - u) + 285. * u;
            } else {
                let cape = 0.5 + 0.5 * (t * 7.).cos();
                p = mix(
                    p,
                    add(f.p, scale(radial, -x)),
                    ((a - 14.) / 80.).clamp(0., 1.),
                );
                p[1] = f.p[1]
                    - 9. * f.bank
                    - a * (0.4 + 2.15 * (1. - cape) + 0.27 * rough)
                    - 0.007 * a * a;
            }
            p
        };
        for chunk in 0..64 {
            for band in [0..6, 7..13, 13..19] {
                let start = mesh.vertices.len();
                for i in chunk * 24..chunk * 24 + 24 {
                    for (j, r) in rings.windows(2).enumerate() {
                        let (x, y) = (r[0], r[1]);
                        if x == -9. || !band.contains(&j) {
                            continue;
                        }
                        let p = [
                            terrain(i, x),
                            terrain(i + 1, x),
                            terrain(i + 1, y),
                            terrain(i, y),
                        ];
                        let slope = unit(cross(sub(p[1], p[0]), sub(p[3], p[0])))[1].abs();
                        let rock = [0.26, 0.185, 0.158];
                        let c = if j < 6 || slope < 0.63 {
                            rock
                        } else if x >= 155. {
                            [0.24, 0.215, 0.24]
                        } else {
                            [0.22, 0.26, 0.105]
                        };
                        mesh.face(p, scale(c, 0.86 + 0.21 * rng()), -1.)
                    }
                }
                mesh.batch(start, false);
            }
            let start = mesh.vertices.len();

            for i in chunk * 24..chunk * 24 + 24 {
                let f = track.nodes[i];
                let g = track.nodes[(i + 1) % N];
                let edge = |f: Frame, x: f32, s: usize| Vertex {
                    uv: [x, s as f32 * track.step],
                    ..Vertex::new(f.at(x, 0., 0.), f.up(), WHITE, 1.)
                };
                mesh.quad([
                    edge(f, -9., i),
                    edge(g, -9., i + 1),
                    edge(g, 9., i + 1),
                    edge(f, 9., i),
                ]);
                for sign in [-1., 1.] {
                    let x = sign * WALL;
                    for (a, b) in [(0.19, 0.46), (0.52, 0.77)] {
                        mesh.face(
                            [
                                f.at(x, a, 0.),
                                f.at(x, b, 0.),
                                g.at(x, b, 0.),
                                g.at(x, a, 0.),
                            ],
                            if a > 0.5 { STEEL } else { [0.14, 0.15, 0.16] },
                            0.,
                        );
                    }
                    mesh.face(
                        [
                            f.at(x, 0.77, 0.),
                            g.at(x, 0.77, 0.),
                            g.at(x + sign * 0.17, 0.77, 0.),
                            f.at(x + sign * 0.17, 0.77, 0.),
                        ],
                        WHITE,
                        0.,
                    );
                    // Paired turquoise timing beacons mark each full-width gate.
                    if i > 0 && i % (N / crate::race::GATES) == 0 {
                        let side = sign * (WALL + 0.32);
                        mesh.block(f, [side, 1.62, 0.], [0.28, 3.24, 0.32], BLACK, 0.);
                        mesh.block(
                            f,
                            [side, 2.12, -0.17],
                            [0.16, 1.92, 0.025],
                            [0.14, 0.91, 1.],
                            2.,
                        );
                    }
                    if i % 8 == 0 {
                        mesh.block(f, [x + sign * 0.1, 0.49, 0.], [0.18, 1., 0.18], BLACK, 0.);
                        mesh.block(f, [x, 0.93, 0.], [0.16, 0.12, 0.2], AMBER, 2.);
                        if f.curve * sign < -0.005 {
                            let x = x + sign * 0.64;
                            mesh.block(f, [x, 1.6, 0.], [1.15, 1., 0.16], BLACK, 0.);
                            for d in [-1., 1.] {
                                mesh.face(
                                    [
                                        f.at(x + 0.4 * sign, 1.6 + d * 0.44, -0.09),
                                        f.at(x - 0.16 * sign, 1.6, -0.09),
                                        f.at(x - 0.48 * sign, 1.6, -0.09),
                                        f.at(x + 0.08 * sign, 1.6 + d * 0.44, -0.09),
                                    ],
                                    AMBER,
                                    2.,
                                );
                            }
                        }
                    }
                }
                if i % 2 == 0 {
                    let x = [12., 17., 25., 37., 55.][(5. * rng()) as usize];
                    mesh.pine(
                        add(terrain(i, x), [0., -1., 0.]),
                        5. + rng() * 10.,
                        0.6 + rng() * 0.9,
                    );
                }
                if i == 55 || i == 861 {
                    let base = terrain(i, -17.);
                    for (y, r, b, h, c) in [
                        (-6., 4.1, 3., 11., WHITE),
                        (5., 3., 2.7, 4., AMBER),
                        (9., 2.7, 2.2, 7., WHITE),
                        (16., 3., 3., 0.6, BLACK),
                        (16.6, 2., 2., 2.4, AMBER),
                        (19., 2.7, 0., 2., BLACK),
                    ] {
                        mesh.cone(add(base, [0., y, 0.]), r, b, h, c, 14);
                    }
                }
            }
            if chunk == 0 {
                mesh.arch(track.sample(9.))
            }
            mesh.batch(start, false);
            let detail = mesh.vertices.len();
            for i in chunk * 24..chunk * 24 + 24 {
                let f = track.nodes[i];
                for s in [-1., 1.] {
                    if i % 2 == 0 {
                        mesh.block(
                            f,
                            [s * (WALL + 0.12), 0.38, 0.],
                            [0.16, 0.76, 0.18],
                            STEEL,
                            0.,
                        )
                    }
                    let p = terrain(i, if s < 0. { -12. } else { 12. });
                    let h = 0.35 + rng() * 1.7;
                    mesh.cone(
                        add(p, [0., -0.7, 0.]),
                        h,
                        h * 0.48,
                        h * 1.2,
                        [0.29, 0.215, 0.17],
                        5,
                    );
                    for _ in 0..4 {
                        let x = s * (9.1 + rng() * 0.45);
                        let z = rng() * 2.;
                        let a = f.at(x, -0.21, z);
                        let tip = f.at(x + rng() * 0.5, 0.3 + rng() * 0.72, z + 0.14);
                        mesh.face(
                            [a, tip, add(tip, [0., -0.16, 0.065]), add(a, [0., 0., 0.33])],
                            [0.44, 0.39, 0.12],
                            3.,
                        )
                    }
                }
            }
            // Detail vertices carry a separate flag so the shader can
            // lower tufts, posts and stones into the ground before culling.
            for v in &mut mesh.vertices[detail..] {
                v.uv[0] = -100.;
            }
            mesh.batch(detail, true);
        }
        mesh
    }
}
impl Mesh {
    // Sweep a rounded cross section along the chassis. Each station gives
    // longitudinal position, half-width, sill height and crown height.
    fn shell(&mut self, stations: &[[f32; 4]], color: V, kind: f32) {
        let point = |[z, w, b, t]: [f32; 4], j: i32| {
            let a = j as f32 * TAU / 32.;
            let shape = |x: f32| x.signum() * x.abs().powf(0.53);
            let y = 0.5 + 0.5 * shape(a.sin());
            [
                w * shape(a.cos()) * (1. - if kind == 5. { 0.21 * y } else { 0.036 * y }),
                b + (t - b) * y,
                z,
            ]
        };
        let vertex = |i: usize, j: i32| {
            let a = stations[i];
            let dz = sub(
                point(stations[(i + 1).min(stations.len() - 1)], j),
                point(stations[i.saturating_sub(1)], j),
            );
            let da = sub(point(a, j + 1), point(a, j - 1));
            Vertex::new(point(a, j), unit(cross(da, dz)), color, kind)
        };
        for i in 1..stations.len() {
            for j in 0..32 {
                self.quad([
                    vertex(i - 1, j),
                    vertex(i - 1, j + 1),
                    vertex(i, j + 1),
                    vertex(i, j),
                ])
            }
        }
        for a in [stations[0], *stations.last().unwrap()] {
            for j in 0..16 {
                self.face(
                    [
                        point(a, j),
                        point(a, j + 1),
                        point(a, 31 - j),
                        point(a, 32 - j),
                    ],
                    color,
                    kind,
                )
            }
        }
    }
    pub fn coupe() -> Self {
        let mut m = Self::default();
        let f = Frame::default();
        m.shell(
            &[
                [-2.22, 0.83, 0.27, 0.83],
                [-2.13, 0.98, 0.19, 0.94],
                [-1.48, 1.02, 0.17, 0.97],
                [-0.75, 0.96, 0.16, 0.88],
                [0.53, 0.935, 0.16, 0.86],
                [1.38, 1., 0.17, 0.83],
                [2.03, 0.94, 0.18, 0.66],
                [2.24, 0.78, 0.22, 0.52],
            ],
            PAINT,
            4.,
        );
        m.shell(
            &[
                [-1.74, 0.74, 0.79, 0.944],
                [-1.28, 0.84, 0.79, 1.15],
                [-0.77, 0.85, 0.79, 1.355],
                [-0.22, 0.87, 0.79, 1.39],
                [0.24, 0.87, 0.79, 1.33],
                [1.15, 0.84, 0.77, 0.84],
            ],
            BLACK,
            5.,
        );
        m.shell(
            &[
                [-0.86, 0.6, 1.29, 1.33],
                [-0.58, 0.652, 1.305, 1.407],
                [-0.08, 0.64, 1.31, 1.412],
                [0.27, 0.59, 1.30, 1.34],
            ],
            PAINT,
            4.,
        );
        m.block(f, [0., 0.65, -2.216], [1.69, 0.244, 0.045], BLACK, 6.);
        m.block(
            f,
            [0., 0.685, -2.245],
            [1.61, 0.023, 0.021],
            [1., 0.015, 0.004],
            7.,
        );
        m.block(f, [0., 0.29, -2.214], [1.64, 0.274, 0.065], BLACK, 6.);
        m.block(f, [0., 0.465, -2.231], [0.43, 0.135, 0.032], BLACK, 6.);
        for i in -3..=3 {
            m.block(
                f,
                [i as f32 * 0.039, 0.47, -2.25],
                [0.018, 0.064, 0.012],
                WHITE,
                8.,
            );
            m.block(
                f,
                [i as f32 * 0.122, 0.209, -2.24],
                [0.026, 0.14, 0.135],
                STEEL,
                6.,
            );
        }
        m.block(f, [0., 0.958, -2.095], [1.826, 0.052, 0.153], BLACK, 5.);
        for s in [-1., 1.] {
            m.block(
                f,
                [s * 0.65, 0.62, -2.245],
                [0.37, 0.035, 0.02],
                [1., 0.012, 0.003],
                7.,
            );
            m.block(
                f,
                [s * 0.81, 0.663, -2.25],
                [0.052, 0.103, 0.021],
                [1., 0.02, 0.002],
                7.,
            );
            m.block(
                f,
                [s * 0.651, 0.295, -2.262],
                [0.247, 0.13, 0.08],
                STEEL,
                8.,
            );
            m.block(
                f,
                [s * 0.651, 0.295, -2.306],
                [0.207, 0.094, 0.01],
                BLACK,
                6.,
            );
            m.block(
                f,
                [s * 0.944, 0.732, -0.51],
                [0.034, 0.035, 0.18],
                BLACK,
                6.,
            );
            m.face(
                [
                    [s * 0.945, 0.31, -0.89],
                    [s * 0.974, 0.65, -0.94],
                    [s * 0.963, 0.67, -0.70],
                    [s * 0.949, 0.34, -0.77],
                ],
                BLACK,
                6.,
            );
            m.block(f, [s * 0.938, 0.201, 0.], [0.09, 0.106, 1.98], BLACK, 6.);
            m.block(f, [s * 0.94, 0.956, 0.48], [0.28, 0.043, 0.079], BLACK, 6.);
            m.block(f, [s * 1.057, 1.008, 0.53], [0.21, 0.112, 0.2], PAINT, 4.);
            m.block(
                f,
                [s * 0.65, 0.533, 2.161],
                [0.41, 0.072, 0.102],
                [0.8, 0.94, 1.],
                9.,
            );
            m.face(
                [
                    [s * 0.81, 0.9, -1.62],
                    [s * 0.64, 1.345, -0.77],
                    [s * 0.6, 1.33, -0.94],
                    [s * 0.66, 0.93, -1.78],
                ],
                PAINT,
                4.,
            );
            for z in [-1.38, 1.38] {
                let id = 10. + if s > 0. { 1. } else { 0. } + if z > 0. { 2. } else { 0. };
                let point = |x: f32, r: f32, i: usize| {
                    let a = TAU * i as f32 / 32.;
                    [s * x, 0.35 + r * a.cos(), z + r * a.sin()]
                };
                for i in 0..32 {
                    for (x, y, r, t, c) in [
                        (0.78, 1.023, 0.35, 0.35, BLACK),
                        (1.023, 1.045, 0.35, 0.32, BLACK),
                        (1.045, 1.045, 0.32, 0.265, BLACK),
                        (1.045, 1.051, 0.265, 0.245, STEEL),
                        (1.051, 1.051, 0.245, 0., BLACK),
                    ] {
                        m.face(
                            [
                                point(x, r, i),
                                point(x, r, i + 1),
                                point(y, t, i + 1),
                                point(y, t, i),
                            ],
                            c,
                            id,
                        );
                    }
                    if i % 4 == 0 {
                        m.face(
                            [
                                point(1.054, 0.25, i),
                                point(1.054, 0.25, i + 1),
                                point(1.054, 0.022, i + 3),
                                point(1.054, 0.022, i),
                            ],
                            STEEL,
                            id,
                        )
                    }
                }
            }
        }
        m
    }
}

#[test]
fn all_coupe_vertices_use_vehicle_materials() {
    // The scene vertex shader leaves world materials in place for both instances.
    assert!(Mesh::coupe().vertices.iter().all(|v| v.kind >= 4.));
}
