// Compile against either revision's unmodified physics modules (see the notebook).
#![allow(dead_code)]
mod race;
mod track;
use race::*;
use track::*;

fn main() {
    let track = Track::new();
    let (index, bend) = track
        .nodes
        .iter()
        .enumerate()
        .max_by(|a, b| a.1.curve.abs().total_cmp(&b.1.curve.abs()))
        .unwrap();
    println!(
        "peak curvature {} at {}",
        bend.curve,
        index as f32 * track.step
    );
    for speed in [15., 30., 40., 50.] {
        for input in [9, 25] {
            let mut lap = Lap::default();
            lap.car.speed = speed;
            let mut response = 0.;
            for i in 1..=60 {
                lap.step(&track, input);
                if i == 18 {
                    response = lap.car.yaw_rate
                }
            }
            let c = lap.car;
            let mut recovery = 0;
            while recovery < HZ
                && (lap.car.side.abs() > 0.5 || lap.car.yaw_rate.abs() > 0.05)
                && lap.car.hit == 0.
            {
                lap.step(&track, 1);
                recovery += 1;
            }
            println!("v {speed} mask {input} yaw150 {response:.3} v500 {:.2} steer {:.3} yaw {:.3} radius {:.1} side {:.2} recovery {} ms hit {}", c.speed, c.steer, c.yaw_rate, c.speed / c.yaw_rate, c.side, recovery*1000/HZ,lap.car.hit>0.);
        }
    }
    // A coarse full-throttle driver can only adjust steering every 200 ms.
    let mut lap = Lap::default();
    let mut contacts = 0;
    let mut gravel = 0;
    let mut input = 1;
    let mut sectors = [(0f32, 0f32, 0usize); 3];
    while !lap.finished {
        let c = lap.car;
        if lap.ticks % 24 == 0 {
            let heading = c.heading + c.side.atan2(c.speed);
            let look = angle(track.sample(c.s + 20.).yaw - track.sample(c.s).yaw);
            let error = look * 0.65 - heading - c.x * 0.04 - c.yaw_rate * 0.09;
            input = 1 | if error.abs() < 0.038 {
                0
            } else if error > 0. {
                8
            } else {
                4
            };
        }
        lap.step(&track, input);
        let impact = (c.hit == 0. && lap.car.hit > 0.) as usize;
        contacts += impact;
        for (stats, at) in sectors.iter_mut().zip([450., 1420., 2279.]) {
            if (at - c.s).abs() < 65. {
                stats.0 = stats.0.max(c.x.abs());
                stats.1 = stats.1.max(c.speed);
                stats.2 += impact;
            }
        }
        gravel += (c.x.abs() > ROAD) as usize;
    }
    println!("450/1420/2279 m ±65 m (max offset, peak speed, contacts) {sectors:?}");
    println!(
        "gates {} invalid {} seconds {:.2} contacts {contacts} gravel {:.2}s",
        lap.gates,
        lap.invalid,
        lap.ticks as f32 / 120.,
        gravel as f32 / 120.
    );
}
