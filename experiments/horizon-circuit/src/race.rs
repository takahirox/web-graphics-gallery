use crate::track::*;

pub const HZ: usize = 120;
pub const DT: f32 = 1. / HZ as f32;
pub const LIMIT: usize = HZ * 600;
pub const GATES: usize = 24;
pub const WAIT: usize = HZ * 3;
#[derive(Clone, Copy, Default, Debug)]
pub struct Car {
    pub s: f32,
    pub x: f32,
    pub heading: f32, // relative to road tangent
    pub speed: f32,
    pub side: f32,
    pub yaw_rate: f32,
    pub steer: f32,
    pub spin: f32,
    pub roll: f32,
    pub pitch: f32,
    pub hit: f32,
}
impl Car {
    pub fn interpolate(self, b: Self, t: f32) -> Self {
        let lerp = |x: f32, y: f32| x + (y - x) * t;
        Self {
            s: lerp(self.s, b.s),
            x: lerp(self.x, b.x),
            heading: self.heading + angle(b.heading - self.heading) * t,
            spin: lerp(self.spin, b.spin),
            steer: lerp(self.steer, b.steer),
            roll: lerp(self.roll, b.roll),
            pitch: lerp(self.pitch, b.pitch),
            ..b
        }
    }
    fn step(&mut self, track: &Track, input: u8) {
        let road = track.sample(self.s);
        let gravel = self.x.abs() > ROAD;
        let (u, v) = (self.speed, self.side);
        let (sn, cs) = self.heading.sin_cos();
        let steering = ((input >> 3) & 1) as f32 - ((input >> 2) & 1) as f32;
        self.steer += (steering * 0.51 / (1. + 0.006 * u * u) - self.steer) * DT * 10.;
        // Dynamic bicycle. Forces divided by mass, 2.7 m wheelbase, equal axle loads.
        // Static friction holds a stopped car on a bank. Tiny lateral creep
        // at the line must never count as a reverse gate crossing.
        if input & 3 == 0 && u.abs() < 0.02 && v.abs() < 0.04 && self.yaw_rate.abs() < 0.01 {
            self.speed = 0.;
            self.side = 0.;
            self.yaw_rate = 0.;
            self.roll *= 0.9;
            self.pitch *= 0.9;
            self.hit = (self.hit - DT).max(0.);
            return;
        }
        let brake = input & 2 != 0;
        let drift = input & 16 != 0;
        let drive = if brake {
            if u > 0.02 {
                -(u / DT).min(12.)
            } else if u > -8. {
                -4.
            } else {
                0.
            }
        } else if input & 1 != 0 {
            9.2 / (1. + 0.016 * u.abs())
        } else {
            0.
        };
        let grip = if gravel { 6.0 } else { 15.5 };
        let thrust =
            (drive - if drift { u.signum() * 3.0 } else { 0. }).clamp(-grip * 0.92, grip * 0.92);
        let lateral = (grip * grip - thrust * thrust).sqrt() * 0.5;
        let slip = |side: f32| side.atan2(u.abs().max(4.));
        let front = ((self.steer * (u / 4.).clamp(-1., 1.) - slip(v + 1.35 * self.yaw_rate)) * 84.)
            .clamp(-lateral, lateral);
        let rear_limit = if drift { lateral * 0.48 } else { lateral };
        let rear = (-96. * slip(v - 1.35 * self.yaw_rate)).clamp(-rear_limit, rear_limit);
        self.yaw_rate +=
            DT * ((front - rear) * 1.35 / 1.9 - self.yaw_rate * (1.1 + 0.09 * u.abs()));
        let drag = 0.00145 * u * u.abs() + if gravel { 0.31 * u } else { 0.012 * u };
        let ax =
            thrust - drag - front * self.steer.sin() - 9.81 * (cs * road.grade + sn * road.bank);
        let ay = rear + front * self.steer.cos() - 9.81 * (cs * road.bank - sn * road.grade);
        let du = u + ax * DT;
        let rolling = if input & 3 == 0 { 1.65 } else { 0.22 };
        let du = du.signum() * (du.abs() - DT * rolling).max(0.);
        let dv = v + ay * DT;
        // Rotate velocity into the new body frame without adding kinetic energy.
        let turn = self.yaw_rate * DT;
        let (sin, cos) = turn.sin_cos();
        self.speed = (du * cos + dv * sin).clamp(-12., 62.);
        self.side = (dv * cos - du * sin).clamp(-45., 45.);
        self.spin += DT * self.speed / 0.35;
        self.pitch += DT * 8. * (0.003 * ax - self.pitch);
        self.roll += DT * 9. * (0.004 * ay - self.roll);
        let along = du * cs - dv * sn;
        let across = du * sn + dv * cs;
        // Frenet metric compensates for the shorter inside line.
        self.s += DT * along / (1. - road.curve * self.x);
        self.x += DT * across;
        self.heading = angle(self.heading + turn + road.yaw - track.sample(self.s).yaw);
        self.hit = (self.hit - DT).max(0.);
        let clearance =
            |angle: f32| WALL - 1.12 * angle.cos().abs() - 2.35 * angle.sin().abs() - 0.09;
        let edge = clearance(self.heading);
        if self.x.abs() > edge {
            let sign = self.x.signum();

            // Resolve against continuous rails, lose tangential speed and straighten.
            self.hit = 0.5;
            self.heading *= 0.68;
            self.x = sign * edge.min(clearance(self.heading));
            self.yaw_rate *= 0.3;
            let bounce = -sign * (across * sign).max(0.) * 0.19;
            let tangent = along * 0.83;
            self.speed = tangent * self.heading.cos() + bounce * self.heading.sin();
            self.side = bounce * self.heading.cos() - tangent * self.heading.sin();
        }
    }
}
#[derive(Default)]
pub struct Lap {
    pub car: Car,
    pub previous: Car,
    pub ticks: usize,
    pub gates: usize,
    pub invalid: bool,
    pub finished: bool,
    pub inputs: Vec<u8>,
    pub poses: Vec<Car>,
}
impl Lap {
    pub fn recover(&mut self, track: &Track) {
        self.invalid = true;
        self.car = Car {
            s: (self.car.s.max(0.) - 3.).clamp(0., track.length - 1.),
            ..Car::default()
        };
        self.previous = self.car;
    }
    pub(super) fn cross(&mut self, track: &Track, from: f32, to: f32) {
        // Signed arc coordinates are unwrapped across the finish. Each gate is
        // the full cross section, including gravel. A tick can cross at most one.
        let sector = |s: f32| (s * GATES as f32 / track.length).floor() as i32;
        let (a, b) = (sector(from), sector(to));
        if a == b {
            return;
        }
        if a != self.gates as i32
            || b != a + 1
            || (to - from) > 1.
            || self.car.x.abs() > WALL
            || self.car.heading.cos() <= 0.
        {
            self.invalid = true;
        } else {
            self.gates += 1;
            if self.gates == GATES {
                self.finished = true
            }
        }
    }
    pub fn step(&mut self, track: &Track, input: u8) {
        if self.finished {
            return;
        }
        self.previous = self.car;
        if self.car.x.abs() > WALL || !self.car.s.is_finite() {
            self.recover(track);
            return;
        }
        if self.ticks % 6 == 0 && !self.invalid {
            self.poses.push(self.car)
        }
        if !self.invalid {
            self.inputs.push(input)
        }
        self.car.step(track, input);
        self.ticks += 1;
        self.cross(track, self.previous.s, self.car.s);
        if self.ticks >= LIMIT {
            self.invalid = true;
            self.finished = true
        }
        if self.finished && !self.invalid {
            self.poses.push(self.car)
        }
    }
}
#[derive(Default)]
pub struct Record {
    pub inputs: Vec<u8>,
    pub poses: Vec<Car>,
}
impl Record {
    pub fn ghost(&self, t: f32) -> Option<Car> {
        if t >= self.inputs.len() as f32 {
            return None;
        }
        let i = t as usize / 6;
        let dt = (self.inputs.len() - i * 6).min(6);
        Some(self.poses[i].interpolate(self.poses[i + 1], (t - 6.0 * i as f32) / dt as f32))
    }
}
pub struct Race {
    pub track: Track,
    pub lap: Lap,
    pub best: Record,
    pub wait: usize,
    pub paused: bool,
    pub fraction: f64,
    pub improved: bool,
}
impl Race {
    pub fn new() -> Self {
        Self {
            track: Track::new(),
            lap: Lap::default(),
            best: Record::default(),
            wait: WAIT,
            paused: false,
            fraction: 0.,
            improved: false,
        }
    }
    pub fn retry(&mut self) {
        self.lap = Lap::default();
        self.wait = WAIT;
        self.paused = false;
        self.improved = false;
        self.fraction = 0.;
    }
    pub fn advance(&mut self, elapsed: f64, input: u8) {
        if self.paused || self.lap.finished || !elapsed.is_finite() {
            return;
        }
        self.fraction += elapsed.clamp(0., 0.25) * HZ as f64;
        while self.fraction + 1e-10 >= 1. {
            self.fraction -= 1.;
            if self.wait > 0 {
                self.wait -= 1;
                continue;
            }
            self.lap.step(&self.track, input);
            if self.lap.finished {
                if !self.lap.invalid
                    && (self.best.inputs.is_empty() || self.lap.ticks < self.best.inputs.len())
                {
                    self.best = Record {
                        inputs: std::mem::take(&mut self.lap.inputs),
                        poses: std::mem::take(&mut self.lap.poses),
                    };
                    self.improved = true;
                }
                self.fraction = 0.;
                break;
            }
        }
    }
    // Never accept a stored score. Reconstruct the trajectory through physics.
    pub fn restore(&mut self, data: &[u8]) -> bool {
        if data.len() > LIMIT || data.is_empty() {
            return false;
        }
        let mut lap = Lap::default();
        for &input in data {
            if input > 31 || lap.finished || lap.invalid {
                return false;
            }
            lap.step(&self.track, input);
        }
        if lap.finished && !lap.invalid {
            self.best = Record {
                inputs: lap.inputs,
                poses: lap.poses,
            };
            true
        } else {
            false
        }
    }
}
