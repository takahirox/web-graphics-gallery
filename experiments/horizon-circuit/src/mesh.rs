mod coupe;
mod land;
use crate::track::*;
use land::{terrain, RINGS};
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
    skyline: Vec<f32>,
    pub chunks: Vec<[f32; 8]>,
}
const BLACK: V = [0.014, 0.019, 0.032];
const WHITE: V = [0.83, 0.82, 0.73];
const AMBER: V = [1., 0.24, 0.02];
const STEEL: V = [0.36, 0.38, 0.43];
const PAINT: V = [0.008, 0.21, 0.29];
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
    // Share vertices along both axes. Duplicate only material and normal seams.
    fn grid(&mut self, rows: usize, cols: usize, vertex: impl Fn(usize, usize) -> Vertex) {
        let stride = cols as u32;
        for i in 0..rows {
            for j in 0..cols {
                let k = self.vertices.len() as u32;
                self.vertices.push(vertex(i, j));
                if i > 0 && j > 0 {
                    self.indices
                        .extend([k - stride - 1, k - 1, k, k - stride - 1, k, k - stride]);
                }
            }
        }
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
    // Sample the inland skyline at four points along the road. Interpolate
    // continuously through the lap seam and soften isolated treetops.
    pub fn reflections(&self, distance: f32, step: f32) -> [f32; 4] {
        std::array::from_fn(|i| {
            let u = distance / step + (i as f32 - 1.5) * 5.;
            let j = (u.floor() as i32).rem_euclid(N as i32) as usize;
            let sample = |k: usize| {
                (self.skyline[(k + N - 1) % N]
                    + 2. * self.skyline[k % N]
                    + self.skyline[(k + 1) % N])
                    * 0.25
            };
            sample(j) + (sample(j + 1) - sample(j)) * (u - u.floor())
        })
    }

    pub fn build(track: &Track) -> Self {
        let mut mesh = Self::default();
        // Bake ground darkening at the actual vegetation roots. Shared ring
        // vertices interpolate the falloff without an extra texture sample.
        let mut shade = vec![[1.; RINGS.len()]; N];
        let mut seed = 17;
        let mut rng = || random(&mut seed);
        mesh.skyline = (0..N)
            .map(|i| {
                [21., 40., 85.]
                    .into_iter()
                    .map(|x| (terrain(track, i, x)[1] - track.nodes[i].p[1]) / x)
                    .fold(0., f32::max)
            })
            .collect();

        for chunk in 0..64 {
            let start = mesh.vertices.len();

            for (i, ground) in shade.iter_mut().enumerate().skip(chunk * 24).take(24) {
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
                    // Folded galvanized rail. The lip joins the backing posts.
                    let rail = [
                        [0.076, 0.26],
                        [0., 0.36],
                        [0.063, 0.493],
                        [0., 0.617],
                        [0.04, 0.73],
                        [0.19, 0.73],
                    ];
                    for pair in rail.windows(2) {
                        let [[a, b], [c, d]] = [pair[0], pair[1]];
                        mesh.face(
                            [
                                f.at(x + sign * a, b, 0.),
                                f.at(x + sign * c, d, 0.),
                                g.at(x + sign * c, d, 0.),
                                g.at(x + sign * a, b, 0.),
                            ],
                            STEEL,
                            0.5,
                        );
                    }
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
                            mesh.block(f, [x, 0.64, 0.], [0.108, 1.9, 0.108], STEEL, 0.);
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
                let density =
                    0.39 + 0.27 * (i as f32 * 0.079).sin() + 0.16 * (i as f32 * 0.37).cos();
                if rng() < density {
                    let j = 9 + (9. * rng()) as usize;
                    let x = RINGS[j];
                    ground[j] = 0.26;
                    let base = terrain(track, i, x);
                    let h = 5. + rng() * 7.;
                    mesh.skyline[i] = mesh.skyline[i].max((base[1] + h - f.p[1]) / x);
                    mesh.pine(add(base, [0., -0.78, 0.]), h, &mut rng);
                }
                if i == 55 || i == 861 {
                    let base = terrain(track, i, -19.);
                    for (y, r, b, h, c) in [
                        (-24., 5., 3., 29., WHITE),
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
            for (i, ground) in shade.iter_mut().enumerate().skip(chunk * 24).take(24) {
                let f = track.nodes[i];
                for s in [-1., 1.] {
                    if i % 2 == 0 && i % 8 != 0 {
                        mesh.block(
                            f,
                            [s * (WALL + 0.12), 0.38, 0.],
                            [0.16, 0.76, 0.18],
                            STEEL,
                            0.,
                        )
                    }
                    if rng() < 0.34 {
                        let j = if s < 0. { 5 } else { 8 + (3. * rng()) as usize };
                        let p = terrain(track, i, RINGS[j]);
                        ground[j] = 0.18;
                        let h = 0.42 + rng() * 0.72;
                        mesh.crown(p, h, 0.77 * h, rng() * TAU, [0.093, 0.133, 0.046], &mut rng);
                    }
                    for _ in 0..4 {
                        let x = s * (8.76 + rng() * 0.34);
                        let z = rng() * 2.;
                        let a = f.at(x, -0.21, z);
                        let tip = f.at(x + s * rng() * 0.5, 0.3 + rng() * 0.72, z + 0.14);
                        mesh.face(
                            [a, tip, add(tip, [0., -0.16, 0.065]), add(a, [0., 0., 0.33])],
                            [0.44, 0.39, 0.12],
                            3.,
                        )
                    }
                }
            }
            // Detail vertices carry a separate flag so the shader can
            // lower tufts, posts and shrubs into the ground before culling.
            for v in &mut mesh.vertices[detail..] {
                v.uv[0] = -100.;
            }
            mesh.batch(detail, true);
        }
        // Submit near geometry first for early depth rejection.
        mesh.island(track, &shade);
        mesh.ranges();
        mesh
    }
}
#[test]
fn all_coupe_vertices_use_vehicle_materials() {
    // The scene vertex shader leaves world materials in place for both instances.
    assert!(Mesh::coupe().vertices.iter().all(|v| v.kind >= 4.));
}

#[test]
fn scenery_joins_the_road_and_wraps_the_reflection_profile() {
    let track = Track::new();
    let world = Mesh::build(&track);
    for (i, f) in track.nodes.iter().enumerate() {
        for x in [-9., 9.] {
            assert_eq!(terrain(&track, i, x), f.at(x, 0., 0.));
        }
    }
    assert_eq!(
        world.reflections(0., track.step),
        world.reflections(track.length, track.step)
    );
    assert!(world
        .reflections(-0.1, track.step)
        .iter()
        .all(|h| h.is_finite()));
    assert_eq!(world.chunks.last().unwrap()[1], world.mark());
    for mesh in [&world, &Mesh::coupe()] {
        assert!(mesh
            .indices
            .iter()
            .all(|&i| (i as usize) < mesh.vertices.len()));
        assert!(mesh
            .vertices
            .iter()
            .all(|v| v.p.iter().chain(&v.n).all(|x| x.is_finite())));
    }
}
