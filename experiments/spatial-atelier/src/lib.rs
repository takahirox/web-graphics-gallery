mod catalog;
mod mesh;
use mesh::*;
use std::cell::RefCell;

const MAX: usize = 16;
#[derive(Clone, Copy)]
#[repr(C)]
struct Item {
    pos: V,
    yaw: f32,
    kind: f32,
    finish: f32,
    key: f32,
    root: f32,
}
#[derive(Clone, Default)]
struct Layout {
    items: Vec<Item>,
    selected: i32,
}
#[derive(Default)]
struct Scene {
    now: Layout,
    past: Vec<Layout>,
    future: Vec<Layout>,
    serial: u32,
}
impl Scene {
    fn save(&mut self) {
        self.future.clear();
        if self.past.len() >= 64 {
            self.past.remove(0);
        }
        self.past.push(self.now.clone());
    }
    fn edit(&mut self, op: u32, arg: i32, pos: V, roots: &[u32; 6]) -> bool {
        let i = self.now.selected as usize;
        match op {
            0 | 1 => {
                let (source, dest) = if op == 0 {
                    (&mut self.past, &mut self.future)
                } else {
                    (&mut self.future, &mut self.past)
                };
                let Some(previous) = source.pop() else {
                    return false;
                };
                dest.push(std::mem::replace(&mut self.now, previous));
            }
            2 => {
                self.save();
                self.now.items.clear();
                self.now.selected = -1;
            }
            3 if self.now.items.len() < MAX && (0..6).contains(&arg) => {
                self.save();
                self.serial += 1;
                self.now.selected = self.now.items.len() as i32;
                self.now.items.push(Item {
                    pos,
                    yaw: 0.,
                    kind: arg as f32,
                    finish: 0.,
                    key: self.serial as f32,
                    root: roots[arg as usize] as f32,
                });
            }
            4 if arg >= -1 && arg < self.now.items.len() as i32 => {
                self.now.selected = arg;
            }
            5..=8 if i < self.now.items.len() => {
                self.save();
                let item = &mut self.now.items[i];
                match op {
                    5 => {
                        self.serial += 1;
                        item.pos = pos;
                        item.key = self.serial as f32;
                    }
                    6 => item.yaw += arg as f32 * std::f32::consts::PI / 12.,
                    7 => item.finish = arg.clamp(0, 4) as f32,
                    _ => {
                        self.now.items.remove(i);
                        self.now.selected = -1;
                    }
                }
            }
            _ => return false,
        }
        true
    }
}
#[derive(Default)]
struct App {
    mesh: Mesh,
    roots: [u32; 6],
    ranges: [[u32; 2]; 6],
    scene: Scene,
}
thread_local! {static APP:RefCell<App>=RefCell::default();}
fn app<T>(f: impl FnOnce(&mut App) -> T) -> T {
    APP.with(|a| f(&mut a.borrow_mut()))
}
#[no_mangle]
pub extern "C" fn init() {
    app(|a| {
        *a = App::default();
        a.scene.now.selected = -1;
        for k in 0..6 {
            let first = a.mesh.indices.len() as u32;
            catalog::build(&mut a.mesh, k);
            a.ranges[k] = [first, a.mesh.indices.len() as u32 - first];
            a.roots[k] = a.mesh.tree();
        }
    })
}
#[no_mangle]
pub extern "C" fn edit(op: u32, arg: i32, x: f32, y: f32, z: f32) -> bool {
    let p = [x, y, z];
    p.iter().all(|v| v.is_finite()) && app(|a| a.scene.edit(op, arg, p, &a.roots))
}
#[no_mangle]
pub extern "C" fn anchor(key: u32, x: f32, y: f32, z: f32, delta_yaw: f32) {
    app(|a| {
        for layout in std::iter::once(&mut a.scene.now)
            .chain(&mut a.scene.past)
            .chain(&mut a.scene.future)
        {
            for item in &mut layout.items {
                if item.key == key as f32 {
                    item.pos = [x, y, z];
                    item.yaw += delta_yaw;
                }
            }
        }
    })
}
#[no_mangle]
pub extern "C" fn selected() -> i32 {
    app(|a| a.scene.now.selected)
}
#[no_mangle]
pub extern "C" fn history() -> u32 {
    app(|a| (!a.scene.past.is_empty() as u32) | ((!a.scene.future.is_empty() as u32) << 1))
}
#[no_mangle]
pub extern "C" fn clear_history() {
    app(|a| {
        a.scene.past.clear();
        a.scene.future.clear();
        a.scene.now.selected = -1;
    })
}

fn bytes<T>(s: &[T], len: bool) -> usize {
    if len {
        std::mem::size_of_val(s)
    } else {
        s.as_ptr() as usize
    }
}
#[no_mangle]
pub extern "C" fn buffer(id: u32, len: bool) -> usize {
    app(|a| match id {
        0 => bytes(&a.mesh.vertices, len),
        1 => bytes(&a.mesh.indices, len),
        2 => bytes(&a.mesh.nodes, len),
        3 => bytes(&a.ranges, len),
        _ => bytes(&a.scene.now.items, len),
    })
}

fn distance(n: &Node, p: V, d: V) -> Option<f32> {
    let (mut near, mut far) = (0f32, 100f32);
    for j in 0..3 {
        if d[j].abs() < 1e-7 {
            if p[j] < n.lo[j] || p[j] > n.hi[j] {
                return None;
            }
            continue;
        }
        let a = (n.lo[j] - p[j]) / d[j];
        let b = (n.hi[j] - p[j]) / d[j];
        near = near.max(a.min(b));
        far = far.min(a.max(b));
    }
    (far >= near).then_some(near)
}
#[no_mangle]
pub extern "C" fn pick(x: f32, y: f32, z: f32, dx: f32, dy: f32, dz: f32, skip: i32) -> i32 {
    app(|a| {
        let mut best = 100.;
        let mut index = -1;
        for (i, item) in a.scene.now.items.iter().enumerate() {
            if i as i32 == skip {
                continue;
            }
            let (s, c) = item.yaw.sin_cos();
            let local = |[x, y, z]: V| [c * x - s * z, y, s * x + c * z];
            let origin = local([x - item.pos[0], y - item.pos[1], z - item.pos[2]]);
            let ray = local([dx, dy, dz]);
            let mut j = item.root as usize;
            let end = a.mesh.nodes[j].end as usize;
            while j < end {
                let node = &a.mesh.nodes[j];
                if let Some(t) = distance(node, origin, ray).filter(|t| *t < best) {
                    if node.shape != 0 {
                        best = t;
                        index = i as i32;
                    }
                    j += 1;
                } else {
                    j = node.end as usize;
                }
            }
        }
        index
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn geometry() {
        init();
        app(|a| {
            assert_eq!(std::mem::size_of::<Node>(), 48);
            assert!(a
                .mesh
                .indices
                .iter()
                .all(|&i| (i as usize) < a.mesh.vertices.len()));
            for (i, n) in a.mesh.nodes.iter().enumerate() {
                assert!((i + 1..=a.mesh.nodes.len()).contains(&(n.end as usize)));
            }
            for (k, height) in [0.89, 0.89, 0.373, 1.65, 0.716, 0.74].iter().enumerate() {
                let root = &a.mesh.nodes[a.roots[k] as usize];
                assert!((root.hi[1] - height).abs() < 0.04);
                assert!(root.lo[1].abs() < 0.002);
            }
        });
    }
    #[test]
    fn editing() {
        init();
        assert!(edit(3, 0, 0., 0., -2.));
        assert_eq!(pick(0., 0.4, 0., 0., 0., -1., -1), 0);
        assert_eq!(pick(0., 0.4, 0., 0., 0., -1., 0), -1);
        edit(5, 0, 4., 0., -2.);
        assert_eq!(pick(0., 0.4, 0., 0., 0., -1., -1), -1);
        anchor(1, 2., 0., -2., 0.);
        edit(0, 0, 0., 0., 0.);
        assert_eq!(pick(2., 0.4, 0., 0., 0., -1., -1), 0);
        edit(1, 0, 0., 0., 0.);
        assert_eq!(pick(4., 0.4, 0., 0., 0., -1., -1), 0);
        for _ in 1..MAX {
            assert!(edit(3, 1, 0., 0., 0.));
        }
        assert!(!edit(3, 0, 0., 0., 0.));
    }
}
