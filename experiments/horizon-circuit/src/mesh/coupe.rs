use super::*;

const TRIM: V = [0.007, 0.01, 0.016];
const RED: V = [1., 0.009, 0.002];

impl Mesh {
    // A continuous highlight follows each panel. Normalise the two chords
    // separately so a long panel doesn't flatten the adjacent short bevel.
    fn panel(
        &mut self,
        rows: usize,
        cols: usize,
        point: impl Fn(usize, usize) -> V,
        color: V,
        kind: f32,
    ) {
        self.grid(rows, cols, |i, j| {
            let p = point(i, j);
            let tangent = |a, b| add(unit(sub(p, a)), unit(sub(b, p)));
            let u = tangent(
                point(i.saturating_sub(1), j),
                point((i + 1).min(rows - 1), j),
            );
            let v = tangent(
                point(i, j.saturating_sub(1)),
                point(i, (j + 1).min(cols - 1)),
            );
            Vertex::new(p, unit(cross(u, v)), color, kind)
        });
    }

    fn body(&mut self, side: f32) {
        // z, fender extent and shoulder. Stations cluster around the arches.
        let profile: [[f32; 3]; 32] = [
            [-2.22, 0.80, 0.83],
            [-2.195, 0.89, 0.88],
            [-2.09, 0.99, 0.926],
            [-1.9, 1.036, 0.936],
            [-1.79, 1.05, 0.938],
            [-1.77, 1.055, 0.939],
            [-1.74, 1.06, 0.94],
            [-1.65, 1.065, 0.943],
            [-1.53, 1.069, 0.944],
            [-1.38, 1.07, 0.942],
            [-1.23, 1.064, 0.935],
            [-1.11, 1.05, 0.925],
            [-1.02, 1.03, 0.915],
            [-0.99, 1.023, 0.91],
            [-0.97, 1.018, 0.907],
            [-0.75, 0.976, 0.88],
            [0.15, 0.944, 0.834],
            [0.97, 1.012, 0.843],
            [0.99, 1.015, 0.844],
            [1.02, 1.018, 0.845],
            [1.11, 1.024, 0.846],
            [1.23, 1.03, 0.845],
            [1.38, 1.032, 0.838],
            [1.53, 1.027, 0.819],
            [1.65, 1.022, 0.795],
            [1.74, 1.01, 0.773],
            [1.77, 1.006, 0.766],
            [1.79, 1., 0.76],
            [1.94, 0.97, 0.7],
            [2.14, 0.91, 0.594],
            [2.22, 0.8, 0.51],
            [2.24, 0.69, 0.47],
        ];
        let section = |i: usize, j: usize| {
            let [z, w, h] = profile[i];
            let gap = (z.abs() - 1.38).abs();
            let b = if gap > 0.391 {
                0.174
            } else {
                0.35 + (0.39_f32.powi(2) - gap * gap).max(0.).sqrt()
            };
            let y = h - 0.089;
            let [x, t] = [
                [w - 0.12, b + 0.005],
                [w - 0.028, b],
                [w - 0.009, b + 0.018],
                [w - 0.019, b + (y - b) * 0.48],
                [w - 0.002, y - 0.023],
                [w, y],
                [w - 0.017, h - 0.042],
                [w - 0.054, h - 0.011],
                [w - 0.119, h],
                [w * 0.73, h - 0.016],
                [w * 0.53, h - 0.035],
                [0., h - 0.022],
            ][j];
            [side * x, t, z]
        };
        self.panel(profile.len(), 12, section, PAINT, 4.);
        for i in [0, profile.len() - 1] {
            for j in 5..11 {
                let a = section(i, j);
                let b = section(i, j + 1);
                self.face([a, b, [b[0], 0.167, b[2]], [a[0], 0.167, a[2]]], PAINT, 4.);
            }
        }
        for start in [5, 18] {
            self.panel(
                9,
                2,
                |i, j| {
                    let [x, y, z] = section(start + i, 1);
                    [x + side * 0.004, y - 0.016 + j as f32 * 0.022, z]
                },
                TRIM,
                6.,
            );
        }
        let f = Frame::default();

        self.block(f, [side * 0.947, 0.17, 0.], [0.126, 0.083, 1.98], TRIM, 6.);
        // Shut lines follow the same section as the sheet metal.
        for (a, t) in [(15, 0.05), (16, 0.76)] {
            self.panel(
                7,
                2,
                |i, j| {
                    let p = mix(
                        section(a, i + 1),
                        section(a + 1, i + 1),
                        t + j as f32 * 0.012,
                    );
                    add(p, [0.005 * side, 0.002, 0.])
                },
                TRIM,
                6.,
            );
        }
        self.block(
            f,
            [side * 0.966, 0.714, -0.51],
            [0.022, 0.028, 0.175],
            TRIM,
            6.,
        );
        self.face(
            [
                [side * 1.001, 0.26, -0.9],
                [side * 1.003, 0.669, -0.899],
                [side * 0.976, 0.615, -0.64],
                [side * 0.971, 0.33, -0.71],
            ],
            TRIM,
            6.,
        );
    }

    fn cabin(&mut self, side: f32) {
        // A single curved envelope for the screens, pillars and roof.
        let roof = [
            [-1.78, 0.805, 0.927],
            [-1.6, 0.78, 0.982],
            [-1., 0.707, 1.264],
            [-0.8, 0.683, 1.34],
            [-0.69, 0.67, 1.374],
            [-0.45, 0.652, 1.399],
            [-0.33, 0.65, 1.403],
            [0.09, 0.645, 1.389],
            [0.21, 0.652, 1.361],
            [0.3, 0.663, 1.32],
            [0.89, 0.766, 0.963],
            [1.18, 0.804, 0.807],
        ];
        let glass = |i: usize, j: usize| {
            let [z, w, h] = roof[i];
            let [x, y] = [
                [0., h],
                [0.53 * w, h - 0.012],
                [0.87 * w, h - 0.044],
                [w, h - 0.073],
                [w + 0.043, h - 0.098],
                [0.862, 0.834 - 0.026 * z],
                [0.895, 0.766],
            ][j];
            [side * x, y, z]
        };
        // Use the full envelope for normals even at the paint/glass boundaries.
        for (a, b, c, d, paint) in [
            (0, 4, 0, 2, false),
            (4, 8, 0, 2, true),
            (8, 11, 0, 2, false),
            (0, 11, 2, 4, true),
            (0, 3, 4, 6, true),
            (3, 5, 4, 6, false),
            (5, 6, 4, 6, true),
            (6, 9, 4, 6, false),
            (9, 11, 4, 6, true),
        ] {
            self.grid(b - a + 1, d - c + 1, |i, j| {
                let (u, v) = (a + i, c + j);
                let dz = sub(glass((u + 1).min(11), v), glass(u.saturating_sub(1), v));
                let dx = sub(glass(u, (v + 1).min(6)), glass(u, v.saturating_sub(1)));
                let n = if v == 0 {
                    unit([0., dz[2], -dz[1]])
                } else {
                    scale(unit(cross(dz, dx)), side)
                };
                Vertex::new(
                    glass(u, v),
                    n,
                    if paint { PAINT } else { TRIM },
                    if paint { 4. } else { 5. },
                )
            });
        }
        let f = Frame::default();
        self.block(
            f,
            [side * 0.948, 0.931, 0.48],
            [0.224, 0.036, 0.075],
            TRIM,
            6.,
        );
        self.panel(
            6,
            17,
            |i, j| {
                let a = TAU * j as f32 / 16.;
                let [z, r] = [
                    [-0.087, 0.82],
                    [-0.07, 1.],
                    [-0.024, 1.],
                    [0.041, 0.92],
                    [0.088, 0.61],
                    [0.105, 0.05],
                ][i];
                [
                    side * (1.067 + r * 0.131 * a.cos()),
                    0.982 + 0.064 * r * a.sin(),
                    0.48 + z,
                ]
            },
            PAINT,
            4.,
        );
        self.panel(
            2,
            17,
            |i, j| {
                let a = TAU * j as f32 / 16.;
                [
                    side * (1.067 + i as f32 * 0.107 * a.cos()),
                    0.982 + i as f32 * 0.052 * a.sin(),
                    0.391,
                ]
            },
            STEEL,
            8.,
        );
    }

    fn tail(&mut self, side: f32) {
        // Wrap the rear fascia around the haunches, including the light guides.
        let mut strip = |path: &[[f32; 3]], color, kind| {
            self.panel(
                path.len(),
                2,
                |i, j| {
                    let [x, y, h] = path[i];
                    let z = -2.247 + 1.39 * (x - 0.703).max(0.).powi(2)
                        - if kind == 7. { 0.011 } else { 0. };
                    [side * x, y + h * j as f32, z]
                },
                color,
                kind,
            );
        };
        strip(
            &[
                [0., 0.572, 0.169],
                [0.54, 0.563, 0.196],
                [0.788, 0.53, 0.24],
                [0.91, 0.562, 0.205],
                [0.98, 0.652, 0.077],
            ],
            TRIM,
            5.,
        );
        strip(
            &[
                [0., 0.682, 0.016],
                [0.46, 0.686, 0.019],
                [0.83, 0.699, 0.035],
                [0.94, 0.695, 0.029],
            ],
            RED,
            7.,
        );
        strip(
            &[
                [0.45, 0.634, 0.023],
                [0.78, 0.59, 0.035],
                [0.865, 0.626, 0.032],
                [0.94, 0.695, 0.029],
            ],
            RED,
            7.,
        );
        strip(
            &[
                [0., 0.15, 0.284],
                [0.48, 0.148, 0.267],
                [0.8, 0.176, 0.295],
                [0.932, 0.225, 0.176],
            ],
            TRIM,
            6.,
        );
        strip(
            &[
                [0., 0.397, 0.017],
                [0.41, 0.373, 0.018],
                [0.59, 0.427, 0.018],
                [0.81, 0.447, 0.016],
            ],
            STEEL,
            8.,
        );
        strip(&[[0., 0.483, 0.046], [0.076, 0.51, 0.018]], STEEL, 8.);
        self.panel(
            7,
            5,
            |i, j| {
                let t = i as f32 / 6.;
                let [y, z] = [
                    [0.86, -2.227],
                    [0.895, -2.24],
                    [0.916, -2.23],
                    [0.923, -2.18],
                    [0.901, -2.03],
                ][j];
                [side * t * 0.952, y + t * t * 0.041, z + t * t * 0.095]
            },
            TRIM,
            6.,
        );
        for k in 0..3 {
            self.block(
                Frame::default(),
                [side * (0.095 + k as f32 * 0.153), 0.218, -2.263],
                [0.024, 0.139, 0.133],
                BLACK,
                6.,
            );
        }
        self.panel(
            4,
            21,
            |i, j| {
                let a = TAU * j as f32 / 20.;
                let [z, r] = [[-2.214, 1.], [-2.301, 1.], [-2.309, 0.82], [-2.252, 0.81]][i];
                [
                    side * (0.671 + 0.137 * r * a.cos()),
                    0.298 + 0.084 * r * a.sin(),
                    z,
                ]
            },
            STEEL,
            8.,
        );
    }

    fn wheel(&mut self, side: f32, z: f32) {
        let id = 10. + if side > 0. { 1. } else { 0. } + if z > 0. { 2. } else { 0. };
        let point = |x, r: f32, i: usize| {
            let a = TAU * i as f32 / 40.;
            [side * x, 0.35 + r * a.cos(), z + r * a.sin()]
        };
        let tire = [
            [0.776, 0.299],
            [0.786, 0.336],
            [0.81, 0.35],
            [1.011, 0.35],
            [1.036, 0.343],
            [1.049, 0.321],
            [1.052, 0.303],
            [1.046, 0.268],
        ];
        self.panel(
            tire.len(),
            41,
            |i, j| point(tire[i][0], tire[i][1], j),
            BLACK,
            id,
        );
        for (x, y, r, t, c) in [
            (1.046, 1.059, 0.268, 0.25, STEEL),
            (1.059, 1.028, 0.25, 0.236, BLACK),
            (1.028, 1.028, 0.236, 0.206, TRIM),
            (1.028, 1.028, 0.206, 0.057, [0.11, 0.098, 0.094]),
            (1.028, 1.062, 0.057, 0.053, STEEL),
            (1.062, 1.062, 0.053, 0., TRIM),
        ] {
            self.panel(
                2,
                41,
                |i, j| {
                    if i == 0 {
                        point(x, r, j)
                    } else {
                        point(y, t, j)
                    }
                },
                c,
                id,
            );
        }
        for i in (0..40).step_by(5) {
            for j in [i, i + 2] {
                self.face(
                    [
                        point(1.054, 0.255, j),
                        point(1.054, 0.255, j + 1),
                        point(1.059, 0.05, i + 4),
                        point(1.059, 0.05, i + 1),
                    ],
                    STEEL,
                    id,
                );
            }
        }
    }

    pub fn coupe() -> Self {
        let mut m = Self::default();
        m.block(
            Frame::default(),
            [0., 0.34, 0.],
            [1.72, 0.36, 4.36],
            TRIM,
            6.,
        );
        for s in [-1., 1.] {
            m.body(s);
            m.cabin(s);
            m.tail(s);
            m.wheel(s, -1.38);
            m.wheel(s, 1.38);
            m.block(
                Frame::default(),
                [s * 0.658, 0.493, 2.188],
                [0.39, 0.049, 0.112],
                [0.8, 0.94, 1.],
                9.,
            );
        }
        m
    }
}
