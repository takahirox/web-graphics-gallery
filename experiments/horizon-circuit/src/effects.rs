use crate::{race::*, track::*};
use std::collections::VecDeque;

// Three vec4s per instance. A mark joins two contacts, a puff carries wind.
pub type Instance = [[f32; 4]; 3];
pub const MARKS: usize = 384;
pub const PUFFS: usize = 96;
pub const STRIDE: usize = std::mem::size_of::<Instance>();
#[derive(Default)]
pub struct Effects {
    marks: VecDeque<Instance>,
    puffs: VecDeque<Instance>,
    previous: [Option<V>; 2],
}
fn append(queue: &mut VecDeque<Instance>, cap: usize, item: Instance) {
    if queue.len() == cap {
        queue.pop_front();
    }
    queue.push_back(item);
}
impl Effects {
    pub fn step(&mut self, lap: &Lap, track: &Track) {
        if !lap.ticks.is_multiple_of(3) {
            return;
        }
        let c = lap.car;
        let time = lap.ticks as f32 / HZ as f32;
        let (sin, cos) = c.heading.sin_cos();
        let rear_slip = (c.side - 1.38 * c.yaw_rate).abs();
        let smoke = ((rear_slip - 1.6) / 5.).clamp(0., 1.);
        for (i, wheel) in [-0.91, 0.91].into_iter().enumerate() {
            let x = c.x + wheel * cos - 1.38 * sin;
            let road = track.sample(c.s - 1.38 * cos - wheel * sin);
            let dust = x.abs() > ROAD;
            let power = if dust {
                ((c.speed.abs() - 3.) / 16.).clamp(0., 1.)
            } else {
                smoke
            };
            if power == 0. {
                self.previous[i] = None;
                continue;
            }
            let p = road.at(x, 0.019, 0.);
            let facing = road.right();
            let vec = |[a, b, c]: V, d| [a, b, c, d];
            if dust {
                self.previous[i] = None;
            } else if let Some(start) = self.previous[i].replace(p) {
                append(
                    &mut self.marks,
                    MARKS,
                    [vec(start, time), vec(p, power), vec(facing, 0.)],
                );
            }
            let wind = add(
                scale(facing, wheel * 1.65 + c.side * 0.12),
                scale(road.forward(), c.speed * 0.13),
            );
            append(
                &mut self.puffs,
                PUFFS,
                [
                    vec(p, time),
                    vec(wind, power),
                    [wheel, 0., 0., if dust { 2. } else { 1. }],
                ],
            );
        }
    }

    // Keep ribbons connected even on small budgets. Only decimate smoke.
    pub fn pack(&self, out: &mut Vec<Instance>, time: f32, low: bool) -> usize {
        out.clear();
        let start = if low {
            self.marks.len().saturating_sub(MARKS / 2)
        } else {
            0
        };
        out.extend(
            self.marks
                .iter()
                .skip(start)
                .filter(|m| time - m[0][3] < 4.8),
        );
        let count = out.len();
        out.extend(
            self.puffs
                .iter()
                .filter(|p| !low || ((p[0][3] * 40.).round() as usize).is_multiple_of(2))
                .filter(|p| time - p[0][3] < if low { 0.8 } else { 1.2 }),
        );
        count
    }
}
