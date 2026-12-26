//! Pure-pursuit AI driver with curvature look-ahead, drifting, pickups, and tactical abilities.

use crate::physics::wrap_angle;
use crate::rng::Rng;
use crate::track::Track;
use crate::types::{InputState, RacerState};

pub fn compute_ai_input(
    r: &RacerState,
    racers: &[RacerState],
    track: &Track,
    player_progress: f32,
    rng: &mut Rng,
) -> InputState {
    if r.finished {
        return InputState {
            throttle: 0.0,
            brake: 0.4,
            steer: 0.0,
            drift: false,
            ability: false,
        };
    }

    let lookahead_dist = (16.0 + r.speed.abs() * 0.55).clamp(16.0, 34.0);
    let target_s = (r.track_s + lookahead_dist / track.total_length).rem_euclid(1.0);
    let sample = track.sample_at_s(target_s);

    // Subtle apex bias + personal racing lane.
    let apex_shift = (sample.curvature * 120.0).clamp(-0.55, 0.55);
    let mut desired_lat = (r.ai_lane_offset + apex_shift).clamp(-0.7, 0.7) * sample.half_width;

    // Seek nearby active boost pads if within reach.
    for pad in &track.boost_pads {
        let ds = (pad.s - r.track_s).rem_euclid(1.0);
        if ds > 0.005 && ds < 0.055 {
            desired_lat = pad.lateral * sample.half_width;
            break;
        }
    }

    // Mild separation from close rivals directly ahead.
    for other in racers {
        if other.id == r.id {
            continue;
        }
        let ds = (other.track_s - r.track_s).rem_euclid(1.0);
        if ds > 0.002 && ds < 0.025 {
            let lat_diff = other.lateral_offset - r.lateral_offset;
            if lat_diff.abs() < 3.6 {
                let dodge = if other.lateral_offset > 0.0 { -4.2 } else { 4.2 };
                desired_lat = (desired_lat + dodge)
                    .clamp(-sample.half_width * 0.78, sample.half_width * 0.78);
            }
        }
    }

    let target = sample.pos.add(sample.right.scale(desired_lat));
    let dx = target.x - r.x;
    let dz = target.z - r.z;
    let desired_yaw = dx.atan2(dz);
    let yaw_err = wrap_angle(desired_yaw - r.yaw);

    // Remember: positive steer turns RIGHT (decreasing yaw).
    let steer = (-yaw_err * 2.1).clamp(-1.0, 1.0);

    // Drift into sharper bends at speed.
    let drift = sample.curvature.abs() > 0.014 && r.speed > 23.0 && yaw_err.abs() > 0.22;

    // Fair rubber-banding: keep pack competitive without unfair teleporting.
    let gap = r.total_progress - player_progress;
    let rubber = if gap > 0.14 {
        0.87
    } else if gap < -0.14 {
        1.06
    } else {
        1.0
    };
    let corner_slow = if sample.curvature.abs() > 0.026 && r.speed > 34.0 {
        0.82
    } else {
        1.0
    };
    let throttle = (r.ai_skill * rubber * corner_slow).clamp(0.65, 1.0);

    // Trigger ability when ready and on a good straight or near a rival.
    let mut use_ability = false;
    if r.ability_charge >= 1.0 {
        let mut rival_near = false;
        for other in racers {
            if other.id == r.id {
                continue;
            }
            let d2 = (other.x - r.x) * (other.x - r.x) + (other.z - r.z) * (other.z - r.z);
            if d2 < 24.0 * 24.0 {
                rival_near = true;
                break;
            }
        }
        if (rival_near && rng.next_f32() < 0.04)
            || (sample.curvature.abs() < 0.01 && rng.next_f32() < 0.02)
        {
            use_ability = true;
        }
    }

    InputState {
        throttle,
        brake: 0.0,
        steer,
        drift,
        ability: use_ability,
    }
}
