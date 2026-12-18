// Local coordinates are metres along the closed centreline and metres to its right.
use std::f32::consts::TAU;
pub type V = [f32; 3];
pub fn add(a: V, b: V) -> V {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
pub fn scale(a: V, k: f32) -> V {
    a.map(|x| x * k)
}
pub fn sub(a: V, b: V) -> V {
    add(a, scale(b, -1.))
}
pub fn cross([x, y, z]: V, [a, b, c]: V) -> V {
    [y * c - z * b, z * a - x * c, x * b - y * a]
}
pub fn unit(a: V) -> V {
    scale(
        a,
        1. / a.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-7),
    )
}
pub fn mix(a: V, b: V, t: f32) -> V {
    add(a, scale(sub(b, a), t))
}
pub fn angle(a: f32) -> f32 {
    a.sin().atan2(a.cos())
}
pub const N: usize = 1536;
pub const WALL: f32 = 8.5;
pub const ROAD: f32 = 6.0;

#[derive(Clone, Copy, Default)]
pub struct Frame {
    pub p: V,
    pub yaw: f32,
    pub bank: f32,
    pub grade: f32,
    pub curve: f32,
}
impl Frame {
    pub fn right(self) -> V {
        [self.yaw.cos(), self.bank, -self.yaw.sin()]
    }
    pub fn forward(self) -> V {
        [self.yaw.sin(), self.grade, self.yaw.cos()]
    }
    pub fn at(self, x: f32, h: f32, z: f32) -> V {
        add(
            add(self.p, [0., h, 0.]),
            add(scale(self.right(), x), scale(self.forward(), z)),
        )
    }
    pub fn up(self) -> V {
        unit(cross(self.forward(), self.right()))
    }
}
pub struct Track {
    pub nodes: Vec<Frame>,
    pub length: f32,
    pub step: f32,
}
fn path(t: f32) -> V {
    let r = 470.
        + 66. * (3. * t).cos()
        + 39. * (5. * t + 0.22).cos()
        + 18. * (8. * t).cos()
        + 6. * (11. * t - 1.).sin();
    [
        -r * t.cos(),
        60. + 17. * (2. * t + 1.).sin() + 8. * (4. * t + 0.4).cos() + 2. * (9. * t).sin(),
        r * t.sin(),
    ]
}
impl Track {
    pub fn new() -> Self {
        // Resample by horizontal arc length for constant-time surface queries.
        let mut raw = vec![];
        let mut length = 0.;
        let mut last = path(0.30);
        for i in 0..=N * 4 {
            let p = path(0.30 + TAU * i as f32 / (N * 4) as f32);
            let d = sub(p, last);
            length += d[0].hypot(d[2]);
            raw.push((length, p));
            last = p;
        }
        let step = length / N as f32;
        let mut nodes = vec![Frame::default(); N];
        let mut j = 1;
        for (i, f) in nodes.iter_mut().enumerate() {
            let s = i as f32 * step;
            while raw[j].0 < s {
                j += 1
            }
            let (a, p) = raw[j - 1];
            let (b, q) = raw[j];
            f.p = mix(p, q, (s - a) / (b - a));
        }
        for i in 0..N {
            let d = sub(nodes[(i + 1) % N].p, nodes[(i + N - 1) % N].p);
            nodes[i].yaw = d[0].atan2(d[2]);
            nodes[i].grade = d[1] / (2. * step);
        }
        for i in 0..N {
            let k = angle(nodes[(i + 3) % N].yaw - nodes[(i + N - 3) % N].yaw) / (6. * step);
            nodes[i].curve = k;
            nodes[i].bank = (-7. * k).clamp(-0.085, 0.085);
        }
        Self {
            nodes,
            length,
            step,
        }
    }
    pub fn sample(&self, s: f32) -> Frame {
        let u = s / self.step;
        let i = (u.floor() as i32).rem_euclid(N as i32) as usize;
        let t = u - u.floor();
        let a = self.nodes[i];
        let b = self.nodes[(i + 1) % N];
        Frame {
            p: mix(a.p, b.p, t),
            yaw: a.yaw + t * angle(b.yaw - a.yaw),
            curve: a.curve + t * (b.curve - a.curve),
            bank: a.bank + t * (b.bank - a.bank),
            grade: a.grade + t * (b.grade - a.grade),
        }
    }
}
