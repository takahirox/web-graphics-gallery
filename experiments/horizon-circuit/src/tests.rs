use super::{race::*, track::*};

fn pilot(r: &Race) -> u8 {
    let c = r.lap.car;
    let f = r.track.sample(c.s);
    let k = angle(r.track.sample(c.s + 22.).yaw - f.yaw) / 22.;
    let error =
        k * 15. - c.heading - c.x * 0.045 - c.side * 0.018 - c.yaw_rate * 0.12 - c.steer * 0.9;
    let curve = (0..6)
        .map(|i| r.track.sample(c.s + i as f32 * 15.).curve.abs())
        .fold(0., f32::max);
    let target = (10. / curve).sqrt().min(49.);
    (if error > 0.01 {
        8
    } else if error < -0.01 {
        4
    } else {
        0
    }) | if c.speed < target {
        1
    } else if c.speed > target + 2. {
        2
    } else {
        0
    }
}
#[test]
fn complete() {
    let mut r = Race::new();
    let mut max = 0f32;
    for _ in 0..8000 {
        let input = pilot(&r);
        r.advance(1. / 10., input);
        max = max.max(r.lap.car.x.abs());
        if r.lap.finished {
            break;
        }
    }
    println!(
        "length {} max {} time {} gates {} {:?}",
        r.track.length,
        max,
        r.lap.ticks / 120,
        r.lap.gates,
        r.lap.car
    );
    assert!(r.improved && max < ROAD);
}

#[test]
fn countdown_idle_pause_and_backlog() {
    let mut r = Race::new();
    r.advance(f64::NAN, 1);
    r.advance(-1., 1);
    assert_eq!(r.wait, WAIT);
    r.advance(50., 1);
    assert_eq!(r.wait, WAIT - 30);
    r.paused = true;
    r.advance(0.25, 1);
    assert_eq!(r.wait, WAIT - 30);
    r.paused = false;
    for _ in 0..15 {
        r.advance(0.25, 0)
    }
    assert_eq!(r.lap.ticks, 120);
    assert!(!r.lap.invalid);
    assert_eq!(r.lap.car.s, 0.);
    r.retry();
    assert_eq!(r.wait, WAIT);
    assert_eq!(r.lap.ticks, 0);
}

#[test]
fn identical_controls_at_different_render_rates() {
    let mut reference = None;
    for hz in [10, 24, 30, 60, 120, 144] {
        let mut r = Race::new();
        for input in [1, 1, 1, 1, 1, 1, 5, 2, 9, 25] {
            for _ in 0..hz {
                r.advance(1. / hz as f64, input)
            }
        }
        assert_eq!(r.lap.ticks, 7 * HZ);
        let c = r.lap.car;
        let point = (c.s, c.x, c.speed, c.heading);
        assert_eq!(*reference.get_or_insert(point), point);
    }
}

#[test]
fn traction_steering_braking_and_gravel() {
    let t = Track::new();
    let mut a = Lap::default();
    for _ in 0..HZ * 2 {
        a.step(&t, 1)
    }
    assert!((13.0..20.).contains(&a.car.speed));
    let mut b = Lap {
        car: a.car,
        ..Lap::default()
    };
    b.car.x = 6.4;
    let mut c = Lap {
        car: a.car,
        ..Lap::default()
    };
    for _ in 0..30 {
        a.step(&t, 9);
        b.step(&t, 9);
        c.step(&t, 2)
    }
    assert!(a.car.heading > 0.02 && a.car.yaw_rate > 0.);
    assert!(a.car.speed > b.car.speed && a.car.yaw_rate > b.car.yaw_rate);
    assert!(c.car.speed < a.car.speed - 2.);
}

#[test]
fn continuous_surface_and_seam() {
    let t = Track::new();
    assert!((3200.0..3300.).contains(&t.length));
    for i in 0..N {
        let s = i as f32 * t.step;
        let f = t.sample(s);
        let p = f.at(WALL, 0., 0.);
        let next = t.sample(s + t.step).at(WALL, 0., 0.);
        let delta = sub(p, next);
        assert!((1.5..2.7).contains(&delta[0].hypot(delta[2])));
        assert!(f.grade.abs() < 0.21 && f.bank.abs() <= 0.085 && f.curve.abs() < 0.02);
        for j in [-1., 1.] {
            let wrapped = t.sample(s + j * t.length);
            assert!(sub(wrapped.p, f.p).iter().all(|d| d.abs() < 0.002));
            assert!(angle(f.yaw - wrapped.yaw).abs() < 0.0001);
        }
    }
}

#[test]
fn barriers_at_speed_and_extreme_inputs() {
    let t = Track::new();
    let mut lap = Lap::default();
    for sign in [-1., 1.] {
        lap.car = Car {
            x: sign * 5.9,
            speed: 62.,
            heading: sign * 1.56,
            ..Car::default()
        };
        lap.step(&t, 1);
        assert!(lap.car.hit > 0. && lap.car.x.abs() < 6.1);
    }
    let mut seed = 47u32;
    for _ in 0..LIMIT / 30 {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        for _ in 0..30 {
            lap.step(&t, (seed >> 27) as u8);
            let c = lap.car;
            let extent = c.x.abs() + 1.12 * c.heading.cos().abs() + 2.35 * c.heading.sin().abs();
            assert!(extent < WALL && c.speed.abs() <= 62. && c.side.abs() <= 45.);
            assert!(c.s.is_finite() && c.spin.is_finite() && c.yaw_rate.is_finite());
            assert!((c.s - lap.previous.s).abs() < 1.);
        }
    }
    assert!(lap.invalid && lap.finished);
}

#[test]
fn ordered_crossings_reverse_shortcuts_and_recovery() {
    let t = Track::new();
    let gate = t.length / GATES as f32;
    for (a, b) in [
        (0., -0.1),
        (0., gate * 3.),
        (2. * gate - 0.2, 2. * gate),
        (gate, gate - 0.1),
    ] {
        let mut lap = Lap::default();
        lap.cross(&t, a, b);
        assert!(lap.invalid && !lap.finished);
    }
    let mut lap = Lap::default();
    lap.car.heading = std::f32::consts::PI;
    lap.cross(&t, gate - 0.2, gate + 0.2);
    assert!(lap.invalid);
    lap = Lap::default();
    lap.car.x = WALL + 1.;
    lap.car.s = 100.;
    lap.step(&t, 1);
    assert!(lap.invalid && lap.car.s == 97. && lap.car.x == 0.);
    let mut r = Race::new();
    r.wait = 0;
    r.lap.gates = GATES - 1;
    r.lap.car.s = t.length - 0.1;
    r.lap.car.speed = 50.;
    r.lap.invalid = true;
    r.advance(0.1, 1);
    assert!(r.lap.finished && r.best.inputs.is_empty());
}

#[test]
fn verified_record_and_interpolated_ghost() {
    let mut r = Race::new();
    for _ in 0..1200 {
        r.advance(0.1, pilot(&r));
        if r.lap.finished {
            break;
        }
    }
    let data = r.best.inputs.clone();
    assert!(data.len() > 7200);
    let mut other = Race::new();
    assert!(!other.restore(&[255]));
    assert!(!other.restore(&data[1..]));
    assert!(!other.restore(&data[..data.len() - 1]));
    assert!(other.restore(&data));
    other.retry();
    other.wait = 0;
    for (i, bit) in data.iter().enumerate() {
        let ghost = other.best.ghost(i as f32).unwrap();
        assert!(
            (ghost.s - other.lap.car.s).abs() < 0.02 && (ghost.x - other.lap.car.x).abs() < 0.02
        );
        other.advance(1. / 120., *bit);
    }
    assert!(other.lap.finished && !other.improved);
    assert!(other.best.ghost(data.len() as f32).is_none());
    assert_eq!(r.lap.car.s, other.lap.car.s);
}

#[test]
fn steering_authority_at_racing_speed_and_straight_return() {
    let t = Track::new();
    for (input, sign) in [(5, -1.), (9, 1.)] {
        let mut lap = Lap::default();
        lap.car.speed = 40.;
        for _ in 0..18 {
            lap.step(&t, input);
        }
        assert!(lap.car.yaw_rate * sign > 0.29);
        for _ in 18..60 {
            lap.step(&t, input);
        }
        assert!(lap.car.speed / lap.car.yaw_rate.abs() < 95.);
        assert!(lap.car.speed > 40.);
        for _ in 0..26 {
            lap.step(&t, 1);
        }
        assert!(lap.car.yaw_rate.abs() < 0.05 && lap.car.hit == 0.);
    }
    let mut lap = Lap::default();
    for _ in 0..HZ * 3 {
        lap.step(&t, 1);
        assert_eq!(
            (lap.car.yaw_rate, lap.car.side, lap.car.steer),
            (0., 0., 0.)
        );
    }
    // No steering assist follows the road on the driver's behalf.
    assert!(lap.car.x.abs() > 0.1);
}

#[test]
fn controlled_slide_changes_path_then_regrips() {
    let t = Track::new();
    let mut lap = Lap::default();
    for _ in 0..HZ {
        lap.step(&t, 24);
    }
    assert_eq!((lap.car.s, lap.car.slip, lap.car.yaw_rate), (0., 0., 0.));
    lap.car.speed = 19.;
    let mut grip = Lap {
        car: lap.car,
        ..Lap::default()
    };
    for i in 0..72 {
        lap.step(&t, 25);
        grip.step(&t, 9);
        let c = lap.car;
        assert!(c.slip <= 0.34 && c.yaw_rate.abs() < 0.8);
        if i > 42 {
            assert!(c.slip > 0.25 && c.side < -5.);
        }
    }
    assert!(lap.car.x > grip.car.x + 0.15 && lap.car.speed > 19.);
    for _ in 0..54 {
        lap.step(&t, 5);
    }
    assert!(lap.car.slip < 0.02 && lap.car.yaw_rate < 0. && lap.car.hit == 0.);
}

#[test]
fn glancing_contact_releases_the_car() {
    let t = Track::new();
    for sign in [-1., 1.] {
        let mut lap = Lap::default();
        lap.car.speed = 36.;
        lap.car.heading = sign * 0.23;
        lap.car.x = sign * 6.9;
        lap.step(&t, 1);
        assert!(lap.car.hit > 0. && lap.car.speed > 28.);
        for _ in 0..72 {
            lap.step(&t, 1);
        }
        assert!(lap.car.hit == 0. && lap.car.x.abs() < ROAD && lap.car.speed > 27.);
    }
}

#[test]
fn trail_budgets_surfaces_and_expiry() {
    use crate::effects::*;
    let mut effects = Effects::default();
    let mut packed = vec![];
    let mut lap = Lap::default();
    let track = Track::new();
    lap.car.speed = 30.;
    for i in 0..=240 {
        lap.ticks = i * 3;
        lap.car.s += 0.75;
        effects.step(&lap, &track);
    }
    effects.pack(&mut packed, 6., false);
    assert!(packed.is_empty());
    lap.car.side = 7.;
    for i in 241..=480 {
        lap.ticks = i * 3;
        lap.car.s += 0.75;
        effects.step(&lap, &track);
    }
    for low in [false, true] {
        let marks = effects.pack(&mut packed, 12., low);
        assert_eq!(marks, if low { MARKS / 2 } else { MARKS });
        let puffs = packed.len() - marks;
        assert!(puffs > 0 && puffs <= if low { 34 } else { PUFFS });
        assert!(packed[marks..].iter().all(|p| p[2][3] == 1.));
    }
    lap.car.x = 7.1;
    lap.car.side = 0.;
    lap.ticks += 3;
    effects.step(&lap, &track);
    effects.pack(&mut packed, 12.025, false);
    assert_eq!(packed.last().unwrap()[2][3], 2.);
    effects.pack(&mut packed, 17., false);
    assert!(packed.is_empty());
}
