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
    pub speed: f32,   // signed ground speed
    pub slip: f32,    // body heading minus travel direction
    pub side: f32,
    pub yaw_rate: f32, // rate of turn of the velocity vector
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
            slip: lerp(self.slip, b.slip),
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
        let u = self.speed;
        let speed = u.abs();
        let travel = self.heading - self.slip;
        let (sn, cs) = travel.sin_cos();
        let steering = ((input >> 3) & 1) as f32 - ((input >> 2) & 1) as f32;
        // Shape digital steering before applying the tyre acceleration limit.
        // Release and reversals should settle faster than turn-in.
        let lock = 0.44 / (1. + 0.058 * speed);
        let rate = if self.steer * steering <= 0. {
            21.
        } else {
            10.
        };
        self.steer += (steering * lock - self.steer) * DT * rate;
        let wheel = (self.steer / lock).clamp(-1., 1.);
        let slide = if input & 16 != 0 && !gravel {
            ((u - 7.) / 7.).clamp(0., 1.)
        } else {
            0.
        };
        // Arcade bicycle: limit curvature at parking speed, yaw in the
        // midrange and lateral acceleration at racing speed. No course following.
        let grip = if gravel { 12. } else { 24. };
        let yaw = (speed / 12.)
            .min(0.66 - speed * 0.004)
            .min(grip / speed.max(1.));
        let target = wheel * u.signum() * yaw * (1. + slide * 0.24);
        self.yaw_rate += DT * 16. * (target - self.yaw_rate);
        let turn = self.yaw_rate * DT;
        // The chassis rotates into a slide while the rear axle steps out.
        // Countersteering unwinds it before the next change of direction.
        let slip = wheel * slide * 0.34;
        self.slip += DT * ((slip - self.slip) * 8.).clamp(-1.35, 1.35);
        let drive = if input & 2 != 0 {
            if u > 0.02 {
                -(u / DT).min(15.)
            } else if u > -8. {
                -4.
            } else {
                0.
            }
        } else if input & 1 != 0 {
            10. / (1. + 0.016 * speed)
        } else {
            0.
        };
        let ay = u * self.yaw_rate;
        let drag = 0.00155 * speed + if gravel { 0.22 } else { 0.012 };
        let ax = drive - drag * u - 9.81 * (cs * road.grade + sn * road.bank);
        let rolling = if input & 3 == 0 { 1.65 } else { 0.22 };
        let scrub = ay.abs() * (0.055 + self.slip.abs() * 0.27);
        let du = u + ax * DT;
        self.speed = du.signum() * (du.abs() - DT * (rolling + scrub)).clamp(0., 62.);
        if speed < 0.02 && input & 3 == 0 {
            self.speed = 0.;
        }
        self.spin += DT * self.speed / 0.35;
        self.pitch += DT * 8. * (0.003 * ax - self.pitch);
        self.roll += DT * 9. * (0.003 * ay - self.roll);
        let along = self.speed * cs;
        let across = self.speed * sn;
        // Frenet metric compensates for the shorter inside line.
        self.s += DT * along / (1. - road.curve * self.x);
        self.x += DT * across;
        self.heading = angle(travel + turn + self.slip + road.yaw - track.sample(self.s).yaw);
        self.hit = (self.hit - DT).max(0.);
        let clearance =
            |angle: f32| WALL - 1.12 * angle.cos().abs() - 2.35 * angle.sin().abs() - 0.09;
        let edge = clearance(self.heading);
        if self.x.abs() > edge {
            let sign = self.x.signum();

            // Reflect the outward component once. Leave space to steer
            // clear and charge for impact strength, not each tick at the rail.
            let impact = (across * sign).max(0.);
            let rebound = -sign * (0.24 * impact + 0.045 * along.abs());
            let tangent = along * (1. - 0.18 * (impact / 20.).min(1.));
            self.hit = 0.5;
            self.slip = 0.;
            self.yaw_rate = 0.;
            self.steer *= 0.25;
            let direction = self.speed.signum();
            self.speed = direction * tangent.hypot(rebound).min(self.speed.abs());
            self.heading = (rebound * direction).atan2(tangent * direction);
            self.x = sign * (edge.min(clearance(self.heading)) - 0.18);
        }
        self.side = -self.speed * self.slip.sin();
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
        if self.ticks.is_multiple_of(6) && !self.invalid {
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
    pub effects: crate::effects::Effects,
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
            effects: Default::default(),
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
        self.effects = Default::default();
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
            self.effects.step(&self.lap, &self.track);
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
