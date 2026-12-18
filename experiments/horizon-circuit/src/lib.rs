mod effects;
mod mesh;
mod race;
#[cfg(test)]
mod tests;
mod track;
use mesh::Mesh;
use race::*;
use std::cell::RefCell;
use track::*;

#[derive(Default)]
struct Scene {
    world: Mesh,
    car: Mesh,
    // Camera, two car transforms, telemetry and optional replay bytes.
    uniforms: [[f32; 4]; 16],
    hud: [f32; 24],
    scratch: Vec<u8>,
    instances: Vec<effects::Instance>,
    marks: usize,
}
fn vec4([x, y, z]: V, w: f32) -> [f32; 4] {
    [x, y, z, w]
}
fn pose(track: &Track, c: Car) -> [[f32; 4]; 4] {
    let f = track.sample(c.s);
    let up = f.up();
    let (s, b) = c.heading.sin_cos();
    let forward = unit(add(scale(f.forward(), b), scale(f.right(), s)));
    let right = unit(cross(up, forward));
    [
        vec4(f.at(c.x, 0.018, 0.), c.spin),
        vec4(right, c.steer - 0.85 * c.slip),
        vec4(up, c.roll),
        vec4(forward, c.pitch),
    ]
}
impl Scene {
    fn prepare(&mut self, r: &Race, aspect: f32, view: u32, input: u8) {
        let lap = &r.lap;
        let time = lap.ticks as f32;
        let t = if lap.finished { 1. } else { r.fraction as f32 };
        let car = lap.previous.interpolate(lap.car, t);
        let ghost = r.best.ghost((time - 1. + t).max(0.));
        let f = r.track.sample(car.s);
        let u = &mut self.uniforms;
        u[4..8].copy_from_slice(&pose(&r.track, car));
        if let Some(c) = ghost {
            u[8..12].copy_from_slice(&pose(&r.track, c))
        }
        let near = view & 1 != 0;
        let low = view & 2 != 0;
        self.marks = r.effects.pack(&mut self.instances, time / HZ as f32, low);
        u[13][0] = if low { 0.8 } else { 1.2 };
        u[14] = vec4(unit(f.right()), if low { 0. } else { 1. });
        u[15] = self.world.reflections(car.s, r.track.step);
        let look = (car.heading - car.slip * 0.82).sin();
        let distance = if near {
            4.95
        } else {
            7.65 + car.speed.abs() * 0.018
        };
        let height = if near { 1.65 } else { 2.76 };
        let offset = (car.x - look * distance * 0.47).clamp(-7.4, 7.4);
        let eye = r.track.sample(car.s - distance).at(offset, height, 0.);
        let aim = r.track.sample(car.s + 8.).at(
            car.x * 0.8 + look * 3.,
            if near { 0.98 } else { 0.64 },
            0.,
        );
        let dir = unit(sub(aim, eye));
        let right = unit(cross([0., 1., 0.], dir));
        let up = unit(cross(dir, right));
        let zoom = (1.69 - 0.003 * car.speed.abs()) * aspect.min(1.).sqrt();
        u[0] = vec4(eye, aspect);
        u[1] = vec4(right, zoom);
        u[2] = vec4(up, time / HZ as f32);
        u[3] = vec4(dir, r.track.length);
        u[12] = [
            if input & 2 != 0 { 1. } else { 0. },
            car.hit,
            car.x,
            car.speed,
        ];
        let c = lap.car;
        let k = angle(r.track.sample(c.s + 22.).yaw - r.track.sample(c.s).yaw) / 22.;
        let peak = (0..6)
            .map(|i| r.track.sample(c.s + i as f32 * 15.).curve.abs())
            .fold(0., f32::max);
        self.hud = [
            time,
            r.wait as f32,
            r.best.inputs.len() as f32,
            lap.gates as f32,
            c.s / r.track.length,
            c.speed,
            c.x,
            c.heading,
            c.side,
            c.yaw_rate,
            c.steer,
            k,
            peak,
            c.hit,
            lap.invalid as u8 as f32,
            lap.finished as u8 as f32,
            r.paused as u8 as f32,
            r.improved as u8 as f32,
            ghost.is_some() as u8 as f32,
            r.track.length,
            car.s,
            car.x,
            f.curve,
            input as f32,
        ];
    }
}
thread_local! {static GAME:RefCell<(Race,Scene)>=RefCell::new((Race::new(),Scene::default()));}
fn game<T>(f: impl FnOnce(&mut Race, &mut Scene) -> T) -> T {
    GAME.with(|cell| {
        let (r, s) = &mut *cell.borrow_mut();
        f(r, s)
    })
}
#[no_mangle]
pub extern "C" fn init() {
    game(|r, s| {
        s.world = Mesh::build(&r.track);
        s.car = Mesh::coupe();
        s.scratch = vec![0; LIMIT];
    })
}
// The browser copies static buffers once. Reacquire views after calls
// that may grow WASM memory (e.g. extending a lap recording).
#[no_mangle]
pub extern "C" fn buffer(id: u32) -> usize {
    game(|r, s| match id {
        0 => s.world.vertices.as_ptr() as usize,
        1 => s.world.vertices.len(),
        2 => s.world.indices.as_ptr() as usize,
        3 => s.world.indices.len(),
        4 => s.car.vertices.as_ptr() as usize,
        5 => s.car.vertices.len(),
        6 => s.car.indices.as_ptr() as usize,
        7 => s.car.indices.len(),
        8 => s.world.chunks.as_ptr() as usize,
        9 => s.world.chunks.len(),
        10 => s.uniforms.as_ptr() as usize,
        11 => s.hud.as_ptr() as usize,
        12 => r.best.inputs.as_ptr() as usize,
        13 => s.scratch.as_ptr() as usize,
        14 => s.instances.as_ptr() as usize,
        15 => s.marks,
        16 => s.instances.len() - s.marks,
        17 => (effects::MARKS + effects::PUFFS) * effects::STRIDE,
        _ => 0,
    })
}
#[no_mangle]
pub extern "C" fn restore(n: usize) -> bool {
    game(|r, s| n <= LIMIT && r.restore(&s.scratch[..n]))
}
#[no_mangle]
pub extern "C" fn action(id: u32) {
    game(|r, _| match id {
        1 => r.retry(),
        2 => r.paused = !r.paused,
        3 if !r.lap.finished && r.wait == 0 => {
            r.lap.recover(&r.track);
            r.effects = effects::Effects::default();
        }
        _ => (),
    })
}
#[no_mangle]
pub extern "C" fn frame(dt: f64, input: u8, aspect: f32, view: u32) {
    game(|r, s| {
        r.advance(dt, input);
        s.prepare(r, aspect, view, input)
    })
}
