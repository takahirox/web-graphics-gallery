//! Object-local metres. Build the raster mesh and ray proxies together.
use std::f32::consts::TAU;
pub type V = [f32; 3];
pub type Finish = [f32; 4];
pub const OAK: Finish = [0.55, 0.335, 0.195, 1.];
pub const BRASS: Finish = [0.86, 0.64, 0.34, 3.];
pub const INK: Finish = [0.19, 0.16, 0.14, 4.];
pub const IVORY: Finish = [0.93, 0.865, 0.74, 6.];
pub fn unit(p: V) -> V {
    let length = p.iter().map(|v| v * v).sum::<f32>().sqrt().max(1e-8);
    p.map(|v| v / length)
}
#[repr(C)]
pub struct Vertex {
    p: V,
    n: V,
    finish: Finish,
}
#[derive(Clone, Copy, Default)]
#[repr(C)]
pub struct Node {
    pub lo: V,
    pub end: u32,
    pub hi: V,
    pub shape: u32,
    finish: Finish,
}
#[derive(Default)]
pub struct Mesh {
    pub vertices: Vec<Vertex>,
    pub indices: Vec<u32>,
    pub nodes: Vec<Node>,
    leaves: Vec<Node>,
}
impl Mesh {
    // Preorder, with absolute escape indices for fixed-memory stackless traversal.
    pub fn tree(&mut self) -> u32 {
        fn emit(nodes: &mut Vec<Node>, leaves: &mut [Node]) {
            let i = nodes.len();
            let mut root = leaves[0];
            nodes.push(root);
            if leaves.len() > 1 {
                root.shape = 0;
                for l in leaves.iter() {
                    for a in 0..3 {
                        root.lo[a] = root.lo[a].min(l.lo[a]);
                        root.hi[a] = root.hi[a].max(l.hi[a]);
                    }
                }
                let axis = (0..3)
                    .max_by(|&a, &b| {
                        (root.hi[a] - root.lo[a]).total_cmp(&(root.hi[b] - root.lo[b]))
                    })
                    .unwrap();
                let center = |l: &Node| l.hi[axis] + l.lo[axis];
                leaves.sort_by(|a, b| center(a).total_cmp(&center(b)));
                let (left, right) = leaves.split_at_mut(leaves.len() / 2);
                emit(nodes, left);
                emit(nodes, right);
            }
            root.end = nodes.len() as u32;
            nodes[i] = root;
        }
        let root = self.nodes.len() as u32;
        emit(&mut self.nodes, &mut self.leaves);
        self.leaves.clear();
        root
    }
    fn grid(&mut self, u: usize, v: usize, finish: Finish, f: impl Fn(usize, usize) -> (V, V)) {
        for y in 0..=v {
            for x in 0..=u {
                let i = self.vertices.len() as u32;
                let (p, n) = f(x, y);
                self.vertices.push(Vertex { p, n, finish });
                if x < u && y < v {
                    let j = i + u as u32 + 1;
                    self.indices.extend([i, i + 1, j, j, i + 1, j + 1]);
                }
            }
        }
    }
    pub fn block(&mut self, c: V, size: V, r: f32, m: Finish) {
        self.tilt(c, size, r, 0., m)
    }
    pub fn tilt(&mut self, c: V, size: V, r: f32, angle: f32, m: Finish) {
        let half = size.map(|x| x * 0.5);
        let r = half.iter().copied().fold(r, f32::min);
        let core = half.map(|x| x - r);
        let (s, t) = angle.sin_cos();
        let rotate = |[x, y, z]: V| [x, y * t - z * s, z * t + y * s];
        let h = [
            half[0],
            half[1] * t.abs() + half[2] * s.abs(),
            half[2] * t.abs() + half[1] * s.abs(),
        ];
        if r >= 0.005 {
            self.leaves.push(Node {
                lo: std::array::from_fn(|a| c[a] - h[a]),
                hi: std::array::from_fn(|a| c[a] + h[a]),
                shape: 1,
                finish: m,
                end: 0,
            });
        }
        let k = if r > 0.03 { 4 } else { 1 };
        let len = 2 * k + 1;
        for a in 0..3 {
            for sign in [-1., 1.] {
                self.grid(len, len, m, |i, j| {
                    let mut d = [0.; 3];
                    d[a] = half[a] * sign;
                    for (axis, x) in [((a + 1) % 3, i), ((a + 2) % 3, j)] {
                        d[axis] = if x <= k {
                            -half[axis] + r * x as f32 / k as f32
                        } else {
                            half[axis] - r * (len - x) as f32 / k as f32
                        };
                    }
                    let q: V = std::array::from_fn(|b| d[b].clamp(-core[b], core[b]));
                    let n = unit(std::array::from_fn(|b| d[b] - q[b]));
                    let offset = rotate(std::array::from_fn(|b| q[b] + r * n[b]));
                    (std::array::from_fn(|b| c[b] + offset[b]), rotate(n))
                });
            }
        }
    }
    pub fn rod(&mut self, a: V, b: V, r: f32, top: f32, m: Finish) {
        let axis: V = std::array::from_fn(|i| b[i] - a[i]);
        let length = axis.iter().map(|x| x * x).sum::<f32>().sqrt();
        let y = unit(axis);
        let x = if y[0].abs() > 0.99 {
            [0., 0., 1.]
        } else {
            unit([0., y[2], -y[1]])
        };
        let z = [
            x[1] * y[2] - x[2] * y[1],
            x[2] * y[0] - x[0] * y[2],
            x[0] * y[1] - x[1] * y[0],
        ];
        let bevel = r.min(top).min(length) * 0.12;
        self.surface(
            a,
            [x, y, z],
            &[
                (0., 0.),
                (r - bevel, 0.),
                (r, bevel),
                (top, length - bevel),
                (top - bevel, length),
                (0., length),
            ],
            16,
            m,
        );
        if r >= 0.012 {
            let h = r.max(top);
            self.leaves.push(Node {
                lo: std::array::from_fn(|i| a[i].min(b[i]) - h * (1. - y[i] * y[i]).max(0.).sqrt()),
                hi: std::array::from_fn(|i| a[i].max(b[i]) + h * (1. - y[i] * y[i]).max(0.).sqrt()),
                shape: 1,
                finish: m,
                end: 0,
            });
        }
    }
    pub fn turn(&mut self, c: V, profile: &[(f32, f32)], m: Finish) {
        self.surface(
            c,
            [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]],
            profile,
            64,
            m,
        );
        let radius = profile.iter().map(|p| p.0).fold(0., f32::max);
        let low = profile.iter().map(|p| p.1).fold(f32::INFINITY, f32::min);
        let high = profile
            .iter()
            .map(|p| p.1)
            .fold(f32::NEG_INFINITY, f32::max);
        if high - low > 0.01 {
            self.leaves.push(Node {
                lo: [c[0] - radius, c[1] + low, c[2] - radius],
                hi: [c[0] + radius, c[1] + high, c[2] + radius],
                shape: 2,
                finish: m,
                end: 0,
            });
        }
    }
    fn surface(
        &mut self,
        c: V,
        [x, y, z]: [V; 3],
        profile: &[(f32, f32)],
        sides: usize,
        m: Finish,
    ) {
        let end = profile.len() - 1;
        self.grid(sides, end, m, |i, j| {
            let (s, t) = (TAU * i as f32 / sides as f32).sin_cos();
            let radial: V = std::array::from_fn(|a| s * x[a] + t * z[a]);
            let (r, h) = profile[j];
            let slope = |a: usize, b: usize| {
                unit([profile[b].1 - profile[a].1, profile[a].0 - profile[b].0, 0.])
            };
            let l = slope(j.saturating_sub(1), j);
            let u = slope(j, (j + 1).min(end));
            (
                std::array::from_fn(|a| c[a] + r * radial[a] + h * y[a]),
                unit(std::array::from_fn(|a| {
                    (l[0] + u[0]) * radial[a] + (l[1] + u[1]) * y[a]
                })),
            )
        });
    }
}
