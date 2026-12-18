use super::*;

// Rings meet the shoulder exactly. Spread inland samples radially before
// tight curves can fold the strip over itself.
pub(super) const RINGS: [f32; 24] = [
    -142., -86., -49., -30., -19., -12., -9., 9., 10.5, 12., 14., 17., 21., 26., 32., 40., 51.,
    66., 85., 118., 165., 240., 350., 500.,
];

pub(super) fn terrain(track: &Track, i: usize, x: f32) -> V {
    let f = track.nodes[i % N];
    let t = (i % N) as f32 * TAU / N as f32;
    let a = x.abs() - 9.;
    let radial = unit([f.p[0], 0., f.p[2]]);
    let mut p = f.at(x, 0., 0.);
    let fold = t * 17. + (t * 8.).sin() + 0.018 * a;
    let gully = (fold * (46. / 17.) + 0.6 * (fold * 6.).sin()).sin().abs();
    let rubble = (t * 103. + x * 0.33).sin() * 0.36 + (t * 261. - x * 0.6).cos() * 0.23;
    if x > 0. {
        let u = a / 491.;
        let ridge = 0.52 + 0.23 * (t * 5.).cos() + 0.16 * fold.cos() + 0.22 * gully;
        let cut = 0.44 + 0.42 * (t * 9. + 0.7).cos();
        let blend = ((x - 12.) / 48.).clamp(0., 1.);
        p = mix(p, scale(f.p, 1. - u), blend * blend * (3. - 2. * blend));
        let toe = (a / 6.).min(1.);
        let h = f.p[1]
            + 9. * f.bank
            + a * ridge
            + cut * a.min(11.) * toe
            + toe * (rubble * (1. + a.sqrt()) + 1.5 * gully);
        p[1] = h * (1. - u) + 245. * u;
    } else {
        let cape = 0.5 + 0.5 * (t * 7.).cos();
        p = mix(
            p,
            add(f.p, scale(radial, -x)),
            ((a - 12.) / 64.).clamp(0., 1.),
        );
        p[1] = f.p[1]
            - 9. * f.bank
            - a * (0.32 + 1.75 * (1. - cape) + 0.23 * rubble + 0.22 * gully)
            - 0.007 * a * a;
    }
    p
}

impl Mesh {
    pub(super) fn island(&mut self, track: &Track, shade: &[[f32; RINGS.len()]]) {
        let positions: Vec<_> = (0..N)
            .map(|i| RINGS.map(|x| terrain(track, i, x)))
            .collect();
        for chunk in 0..64 {
            for (lo, hi) in [(0, 6), (7, 16), (16, 23)] {
                let start = self.vertices.len();
                self.grid(25, hi - lo + 1, |row, col| {
                    let i = (chunk * 24 + row) % N;
                    let j = lo + col;
                    let p = positions[i][j];
                    let along = sub(positions[(i + 1) % N][j], positions[(i + N - 1) % N][j]);
                    let across = sub(
                        positions[i][(j + 1).min(if j <= 6 { 6 } else { 23 })],
                        positions[i][j.saturating_sub(1).max(if j >= 7 { 7 } else { 0 })],
                    );
                    let n = if j == 23 {
                        [0., 1., 0.]
                    } else {
                        unit(cross(along, across))
                    };
                    let moss = ((n[1] - 0.46) * 3.1).clamp(0., 1.);
                    let c = mix([0.285, 0.195, 0.15], [0.107, 0.139, 0.055], moss);
                    Vertex::new(p, n, scale(c, shade[i][j]), -1.)
                });
                self.batch(start, false);
            }
        }
    }

    // Two mountain ranges, in world space so that the near headlands
    // move against the distant peaks. Warp successive spurs down to sea level.
    pub(super) fn ranges(&mut self) {
        for layer in 0..2 {
            let l = layer as f32;
            let point = |i: i32, j: usize| {
                let t = TAU * i.rem_euclid(1024) as f32 / 1024. + l * 1.7;
                let u = j as f32 / 5.;
                let a = t + 0.01 * (4. * t + 7. * u).sin();
                let peaks = 0.54 + 0.29 * (7. * a).cos() + 0.24 * (13. * a + 2.).sin();
                let spurs = 0.175 * (24. * a + 0.4 * (75. * a).cos()).sin().abs()
                    + 0.088 * (62. * a).sin().abs()
                    + 0.041 * (177. * a).cos()
                    + 0.024 * (329. * a).sin();
                let r = 1030. + l * 785. + u * 435. + 85. * (5. * a).sin() + 42. * (a * 21.).sin();
                let height = (peaks + spurs - 0.42 + l * 0.34) * (177. + l * 117.);
                [r * t.cos(), height.max(0.) * u.powf(1.22), r * t.sin()]
            };
            for chunk in 0..32 {
                let start = self.vertices.len();
                self.grid(33, 6, |i, j| {
                    let k = (chunk * 32 + i) as i32;
                    let p = point(k, j);
                    let dx = sub(point(k + 1, j), point(k - 1, j));
                    let dz = sub(point(k, (j + 1).min(5)), point(k, j.saturating_sub(1)));
                    Vertex::new(p, unit(cross(dx, dz)), [0.12, 0.142, 0.19], -2. - l)
                });
                self.batch(start, false);
            }
        }
    }

    // Wind-swept stone pines. Each fork terminates inside a flattened
    // asymmetric crown. Dark lower vertices approximate canopy occlusion.
    pub(super) fn pine(&mut self, p: V, h: f32, rng: &mut impl FnMut() -> f32) {
        let phase = rng() * TAU;
        let broad = rng();
        let color = scale(
            mix([0.03, 0.103, 0.074], [0.124, 0.178, 0.05], rng()),
            0.74 + 0.65 * rng(),
        );
        let mut limb = |base: V, tip: V, r: f32| {
            self.grid(2, 4, |i, j| {
                let a = TAU * j as f32 / 3.;
                let n = [a.cos(), 0., a.sin()];
                let pos = if i == 0 {
                    add(base, scale(n, r))
                } else {
                    add(tip, scale(n, r * 0.43))
                };
                Vertex::new(pos, n, [0.084, 0.042, 0.025], 0.)
            });
        };
        let fork = add(p, [-0.046 * h, h * 0.49, 0.]);
        limb(p, fork, 0.026 * h);
        let clusters = std::array::from_fn::<_, 3, _>(|i| {
            let a = phase + i as f32 * 2.26;
            let offset = if i == 2 { 0. } else { 0.09 + broad * 0.119 };
            let level = 0.55 + i as f32 * 0.14 + 0.046 * rng();
            let center = add(
                fork,
                scale(
                    [offset * a.cos() - 0.041, level - 0.49, offset * a.sin()],
                    h,
                ),
            );
            limb(fork, center, 0.014 * h);
            (center, a)
        });
        for (center, a) in clusters {
            let width = h * (0.15 + 0.068 * broad + 0.044 * rng());
            let height = h * (0.221 - 0.089 * broad);
            self.crown(center, width, height, a, color, rng);
        }
    }

    pub(super) fn crown(
        &mut self,
        center: V,
        width: f32,
        height: f32,
        a: f32,
        color: V,
        rng: &mut impl FnMut() -> f32,
    ) {
        // Two uneven rings with shared cap vertices. Vary height separately
        // from spread so adjoining crowns break up each other's silhouette.
        let base = self.vertices.len() as u32;
        let vert = |p, n, tint| Vertex::new(p, n, scale(color, tint), 3.);
        self.vertices.push(vert(
            add(center, [0., -height * 0.6, 0.]),
            [0., -1., 0.],
            0.22,
        ));
        self.vertices.push(vert(
            add(center, [-0.25 * width, height * 0.86, 0.]),
            [0., 1., 0.],
            1.32,
        ));
        for j in 0..7 {
            let angle = a + j as f32 * TAU / 7.;
            let r = 0.73 + 0.5 * rng();
            for (size, y, ao) in [(r, -0.34, 0.58), (r * 0.83, 0.45, 1.03)] {
                let n = [
                    size * angle.cos(),
                    y + rng() * 0.32 - 0.16,
                    size * angle.sin(),
                ];
                let pos = add(center, [n[0] * width, n[1] * height, n[2] * width]);
                self.vertices
                    .push(vert(pos, unit(n), ao * (0.71 + rng() * 0.51)));
            }
            let k = base + 2 + j * 2;
            let next = base + 2 + ((j + 1) % 7) * 2;
            self.indices.extend([
                base,
                k,
                next,
                k,
                next,
                next + 1,
                k,
                next + 1,
                k + 1,
                k + 1,
                next + 1,
                base + 1,
            ]);
        }
    }
}
