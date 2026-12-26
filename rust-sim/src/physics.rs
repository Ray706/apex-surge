//! Arcade motorsport physics, 3-tier drift boosting, collisions, pickups, and abilities.

use crate::track::Track;
use crate::types::{
    racer_spec, AbilityKind, InputState, RacePhase, RacerState, SimEvent, SimEventKind,
    NUM_CHECKPOINTS, TOTAL_LAPS,
};

const DRIFT_TIER_1: f32 = 0.65;
const DRIFT_TIER_2: f32 = 1.45;
const DRIFT_TIER_3: f32 = 2.35;

pub fn forward_from_yaw(yaw: f32) -> (f32, f32) {
    (yaw.sin(), yaw.cos())
}

pub fn right_from_yaw(yaw: f32) -> (f32, f32) {
    // Matches Track::right_flat = tangent x world_up for right-handed Y-up.
    (-yaw.cos(), yaw.sin())
}

pub fn wrap_angle(mut a: f32) -> f32 {
    while a > core::f32::consts::PI {
        a -= core::f32::consts::TAU;
    }
    while a < -core::f32::consts::PI {
        a += core::f32::consts::TAU;
    }
    a
}

pub fn step_racer(
    r: &mut RacerState,
    input: InputState,
    track: &Track,
    dt: f32,
    race_time: f32,
    phase: RacePhase,
    events: &mut Vec<SimEvent>,
) {
    let spec = racer_spec(r.spec_id);

    r.boost_timer = (r.boost_timer - dt).max(0.0);
    r.ability_active_timer = (r.ability_active_timer - dt).max(0.0);
    r.ghost_timer = (r.ghost_timer - dt).max(0.0);
    r.slow_timer = (r.slow_timer - dt).max(0.0);
    r.impact_cooldown = (r.impact_cooldown - dt).max(0.0);

    // Subtle passive ability charge during active race.
    if phase == RacePhase::Racing && !r.finished {
        r.ability_charge = (r.ability_charge + dt * 0.045).min(1.0);
    }

    let proj_before = track.project(r.x, r.z, r.sample_hint, 20);
    r.sample_hint = proj_before.sample_idx;

    if phase != RacePhase::Racing && !r.finished {
        // Keep cars planted neatly on the starting grid during countdown/garage.
        r.y = proj_before.pos.y;
        r.pitch = proj_before.tangent.y.asin().clamp(-0.35, 0.35);
        r.roll = proj_before.bank_angle;
        r.steer_visual += (input.steer - r.steer_visual) * (dt * 8.0).min(1.0);
        return;
    }

    // Smooth visual wheel steer angle.
    r.steer_visual += (input.steer - r.steer_visual) * (dt * 12.0).min(1.0);

    let is_overdrive = spec.ability == AbilityKind::Overdrive && r.ability_active_timer > 0.0;
    let is_cryo = spec.ability == AbilityKind::CryoDrift && r.ability_active_timer > 0.0;
    let is_shock_armored = spec.ability == AbilityKind::ShockSlam && r.ability_active_timer > 0.0;

    // Ability activation (edge-triggered or held when full).
    let trigger_ability = input.ability && !r.prev_ability_btn && r.ability_charge >= 1.0 && !r.finished;
    r.prev_ability_btn = input.ability;
    if trigger_ability {
        r.ability_charge = 0.0;
        r.ability_active_timer = spec.ability_duration;
        events.push(SimEvent {
            kind: SimEventKind::AbilityFire,
            racer_idx: r.id,
            other_idx: 255,
            x: r.x,
            y: r.y + 0.8,
            z: r.z,
            magnitude: 1.0,
            tier: spec.ability as u8,
        });

        match spec.ability {
            AbilityKind::Overdrive => {
                r.boost_timer = r.boost_timer.max(spec.ability_duration);
                r.boost_strength = r.boost_strength.max(spec.top_speed * 0.42);
            }
            AbilityKind::PhaseBlink => {
                let blink_dist = 20.0;
                let target_s = (proj_before.s + blink_dist / track.total_length).rem_euclid(1.0);
                let target_sp = track.sample_at_s(target_s);
                let clamped_lat = proj_before
                    .lateral
                    .clamp(-target_sp.half_width * 0.78, target_sp.half_width * 0.78);
                let dest = target_sp.pos.add(target_sp.right.scale(clamped_lat));
                r.x = dest.x;
                r.y = dest.y;
                r.z = dest.z;
                r.yaw = target_sp.tangent.x.atan2(target_sp.tangent.z);
                let (fx, fz) = forward_from_yaw(r.yaw);
                let warp_speed = (r.speed + 14.0).max(spec.top_speed * 1.18);
                r.vx = fx * warp_speed;
                r.vz = fz * warp_speed;
                r.ghost_timer = spec.ability_duration;
                r.boost_timer = r.boost_timer.max(1.2);
                r.boost_strength = r.boost_strength.max(12.0);
                let p_after = track.project(r.x, r.z, r.sample_hint, 45);
                r.sample_hint = p_after.sample_idx;
            }
            AbilityKind::CryoDrift => {
                // Radial frost burst handled in Sim::step where rival states are accessible.
                r.boost_timer = r.boost_timer.max(1.4);
                r.boost_strength = r.boost_strength.max(9.0);
            }
            AbilityKind::ShockSlam => {
                // Radial shock knockback handled in Sim::step where rival states are accessible.
                r.boost_timer = r.boost_timer.max(spec.ability_duration);
                r.boost_strength = r.boost_strength.max(13.5);
            }
        }
    }

    // Current forward speed decomposition.
    let (fx, fz) = forward_from_yaw(r.yaw);
    let (rx, rz) = right_from_yaw(r.yaw);
    let mut forward_speed = r.vx * fx + r.vz * fz;
    let mut lateral_speed = r.vx * rx + r.vz * rz;

    // Off-road determination.
    let offroad_raw = proj_before.lateral.abs() > proj_before.half_width + 0.6;
    r.on_offroad = offroad_raw && !is_overdrive;

    // Drift initiation / maintenance / release (with speed hysteresis so hairpins feel forgiving).
    let min_drift_init = 12.5;
    let min_drift_hold = 8.0;
    let can_drift = if r.drift_dir != 0.0 {
        forward_speed > min_drift_hold
    } else {
        forward_speed > min_drift_init
    };
    if input.drift && can_drift && !r.finished {
        if r.drift_dir == 0.0 && input.steer.abs() > 0.14 {
            r.drift_dir = if input.steer > 0.0 { 1.0 } else { -1.0 };
        }
        if r.drift_dir != 0.0 {
            let cryo_mult = if is_cryo { 2.0 } else { 1.0 };
            let steer_bonus = 0.75 + 0.55 * (input.steer * r.drift_dir).max(0.0);
            let prev_tier = r.drift_tier;
            r.drift_charge =
                (r.drift_charge + dt * spec.drift_charge_rate * cryo_mult * steer_bonus).min(3.0);
            r.drift_tier = if r.drift_charge >= DRIFT_TIER_3 {
                3
            } else if r.drift_charge >= DRIFT_TIER_2 {
                2
            } else if r.drift_charge >= DRIFT_TIER_1 {
                1
            } else {
                0
            };
            r.ability_charge = (r.ability_charge + dt * 0.07 * cryo_mult).min(1.0);
            r.drift_score = r.drift_score.saturating_add((dt * 120.0 * (1.0 + r.drift_tier as f32)) as u32);

            if r.drift_tier > prev_tier {
                events.push(SimEvent {
                    kind: SimEventKind::DriftTierUp,
                    racer_idx: r.id,
                    other_idx: 255,
                    x: r.x,
                    y: r.y + 0.4,
                    z: r.z,
                    magnitude: 1.0,
                    tier: r.drift_tier,
                });
            }
        }
    } else if r.drift_dir != 0.0 || r.drift_tier > 0 {
        if r.drift_tier > 0 && !r.finished {
            let tier = r.drift_tier;
            let (dur, mult) = match tier {
                1 => (0.85, 0.72),
                2 => (1.35, 1.0),
                _ => (2.0, 1.32),
            };
            r.boost_timer = r.boost_timer.max(dur);
            r.boost_strength = r.boost_strength.max(spec.boost_power * mult);
            r.ability_charge = (r.ability_charge + 0.09 * tier as f32).min(1.0);
            r.drift_score = r.drift_score.saturating_add(250 * tier as u32);
            events.push(SimEvent {
                kind: SimEventKind::DriftRelease,
                racer_idx: r.id,
                other_idx: 255,
                x: r.x,
                y: r.y + 0.5,
                z: r.z,
                magnitude: mult,
                tier,
            });
        }
        r.drift_dir = 0.0;
        r.drift_charge = 0.0;
        r.drift_tier = 0;
    }

    // Dynamic top speed calculation.
    let mut max_speed = spec.top_speed;
    if r.boost_timer > 0.0 {
        max_speed += r.boost_strength;
    }
    if is_overdrive {
        max_speed = spec.top_speed * 1.42;
    }
    if r.on_offroad {
        max_speed *= spec.offroad_grip;
    }
    if r.slow_timer > 0.0 && !is_shock_armored && !is_overdrive {
        max_speed *= 0.68;
    }
    if r.finished {
        max_speed *= 0.45;
    }

    // Steering angular velocity (remember positive steer = RIGHT turn = decreasing yaw in our basis).
    let speed_factor = (forward_speed.abs() / 12.0).clamp(0.0, 1.0);
    let reverse_sign = if forward_speed < -0.5 { -1.0 } else { 1.0 };
    let cryo_turn = if is_cryo { 1.25 } else { 1.0 };
    let steer_rate = if r.drift_dir != 0.0 {
        // Drift locks into the chosen turn direction while letting counter-steer widen the arc.
        let drift_cmd = r.drift_dir * 0.72 + input.steer * 0.62;
        drift_cmd * spec.handling * 1.18 * cryo_turn
    } else {
        let high_speed_damping = 1.0 - 0.16 * (forward_speed.abs() / 55.0).clamp(0.0, 1.0);
        input.steer * spec.handling * high_speed_damping * cryo_turn
    };
    r.yaw = wrap_angle(r.yaw - steer_rate * speed_factor * reverse_sign * dt);

    // Longitudinal acceleration / braking / drag.
    let boost_accel_bonus = if r.boost_timer > 0.0 || is_overdrive { 22.0 } else { 0.0 };
    if input.throttle > 0.0 && !r.finished {
        let speed_ratio = (forward_speed / max_speed.max(1.0)).clamp(0.0, 1.3);
        let torque_curve = (1.08 - 0.55 * speed_ratio).max(0.28);
        forward_speed += (spec.accel * torque_curve + boost_accel_bonus) * input.throttle * dt;
    } else if r.boost_timer > 0.0 {
        forward_speed += boost_accel_bonus * 0.85 * dt;
    }

    if input.brake > 0.0 {
        if forward_speed > 1.2 {
            forward_speed -= 36.0 * input.brake * dt;
        } else {
            forward_speed -= 14.0 * input.brake * dt;
        }
    } else if input.throttle <= 0.0 && r.boost_timer <= 0.0 {
        // Natural rolling drag.
        forward_speed *= (1.0 - 1.35 * dt).max(0.0);
    }

    // Softly cap forward speed toward max_speed so boosts decay organically.
    if forward_speed > max_speed {
        let excess = forward_speed - max_speed;
        forward_speed -= excess * (dt * 3.8).min(1.0);
    }
    forward_speed = forward_speed.clamp(-14.0, 74.0);

    // Lateral grip (slippery & expressive while drifting, crisp when gripping).
    let lateral_grip = if r.drift_dir != 0.0 {
        2.35
    } else if r.on_offroad {
        4.2
    } else {
        8.6
    };
    lateral_speed *= (-lateral_grip * dt).exp();
    if r.drift_dir != 0.0 {
        // Slight outward slide proportional to forward speed for visible tail-out drift.
        lateral_speed += -r.drift_dir * (forward_speed * 0.055) * dt * 2.2;
    }
    lateral_speed = lateral_speed.clamp(-18.0, 18.0);

    let (nfx, nfz) = forward_from_yaw(r.yaw);
    let (nrx, nrz) = right_from_yaw(r.yaw);
    r.vx = nfx * forward_speed + nrx * lateral_speed;
    r.vz = nfz * forward_speed + nrz * lateral_speed;
    r.speed = forward_speed;

    // Integrate world XZ position.
    r.x += r.vx * dt;
    r.z += r.vz * dt;
    r.wheel_spin += forward_speed * dt * 2.6;

    // Project back onto track for elevation, banking, guardrail collision, and checkpoints.
    let proj = track.project(r.x, r.z, r.sample_hint, 20);
    r.sample_hint = proj.sample_idx;

    let wall_limit = proj.wall_half_width - spec.radius * 0.72;
    if proj.lateral.abs() > wall_limit {
        let sign = if proj.lateral > 0.0 { 1.0 } else { -1.0 };
        let penetration = proj.lateral.abs() - wall_limit;
        let rx_xz = proj.right.x;
        let rz_xz = proj.right.z;
        let r_len = (rx_xz * rx_xz + rz_xz * rz_xz).sqrt().max(1e-5);
        let nx = rx_xz / r_len;
        let nz = rz_xz / r_len;
        r.x -= nx * sign * penetration;
        r.z -= nz * sign * penetration;

        let vn = r.vx * nx + r.vz * nz;
        if vn * sign > 0.0 {
            let bounce = vn.abs().min(8.5);
            r.vx -= nx * sign * (vn.abs() + bounce * 0.28);
            r.vz -= nz * sign * (vn.abs() + bounce * 0.28);
            // Smooth dt-scaled guardrail scrape drag so players slide instead of stalling.
            let scrape_keep = (1.0 - 1.15 * dt).max(0.85);
            r.vx *= scrape_keep;
            r.vz *= scrape_keep;
            if bounce > 2.4 && r.impact_cooldown <= 0.0 {
                r.impact_cooldown = 0.25;
                events.push(SimEvent {
                    kind: SimEventKind::WallHit,
                    racer_idx: r.id,
                    other_idx: 255,
                    x: r.x + nx * sign * spec.radius * 0.6,
                    y: proj.pos.y + 0.6,
                    z: r.z + nz * sign * spec.radius * 0.6,
                    magnitude: (bounce / 10.0).clamp(0.2, 1.0),
                    tier: 0,
                });
            }
        }
        // Gently align yaw away from wall so players never get pinned head-on.
        let wall_yaw = proj.tangent.x.atan2(proj.tangent.z);
        let diff = wrap_angle(wall_yaw - r.yaw);
        r.yaw = wrap_angle(r.yaw + diff * (dt * 4.5).min(0.28));
    }

    r.y = proj.pos.y;
    r.lateral_offset = proj.lateral.clamp(-proj.wall_half_width, proj.wall_half_width);

    // Smooth visual pitch & suspension/drift/bank roll.
    let target_pitch = (proj.tangent.y.asin() - input.throttle * 0.035 + input.brake * 0.05)
        .clamp(-0.35, 0.35);
    let drift_lean = -r.drift_dir * 0.14;
    let steer_lean = input.steer * (forward_speed.abs() / 42.0).clamp(0.0, 1.0) * 0.09;
    let target_roll = (proj.bank_angle + drift_lean + steer_lean).clamp(-0.42, 0.42);
    r.pitch += (target_pitch - r.pitch) * (dt * 9.0).min(1.0);
    r.roll += (target_roll - r.roll) * (dt * 10.0).min(1.0);

    // Wrong-way detection.
    let tan_len = (proj.tangent.x * proj.tangent.x + proj.tangent.z * proj.tangent.z)
        .sqrt()
        .max(1e-5);
    let heading_dot = (nfx * proj.tangent.x + nfz * proj.tangent.z) / tan_len;
    r.wrong_way = !r.finished && forward_speed > 3.0 && heading_dot < -0.35;

    // Anti-cheat sector checkpoint & lap counting.
    let prev_s = r.track_s;
    let new_s = proj.s;
    r.track_s = new_s;

    let sector = ((new_s * NUM_CHECKPOINTS as f32).floor() as u32).min(NUM_CHECKPOINTS - 1);
    if sector == r.checkpoint + 1 {
        r.checkpoint = sector;
    }

    // Cross finish line going forward (prev_s > 0.8 -> new_s < 0.2) after hitting final sector.
    if !r.finished && prev_s > 0.8 && new_s < 0.2 && r.checkpoint >= NUM_CHECKPOINTS - 1 {
        let lap_time = (race_time - r.current_lap_start).max(1.0);
        if lap_time < r.best_lap_time || r.best_lap_time <= 0.0 {
            r.best_lap_time = lap_time;
        }
        r.current_lap_start = race_time;
        r.checkpoint = 0;

        if r.lap >= TOTAL_LAPS {
            r.finished = true;
            r.finish_time = race_time;
            events.push(SimEvent {
                kind: SimEventKind::RaceFinish,
                racer_idx: r.id,
                other_idx: 255,
                x: r.x,
                y: r.y + 1.0,
                z: r.z,
                magnitude: 1.0,
                tier: r.rank as u8,
            });
        } else {
            r.lap += 1;
            events.push(SimEvent {
                kind: SimEventKind::LapComplete,
                racer_idx: r.id,
                other_idx: 255,
                x: r.x,
                y: r.y + 1.0,
                z: r.z,
                magnitude: lap_time,
                tier: r.lap as u8,
            });
        }
    }

    // Progress metric: clamp early start-line overhang (s > 0.9 on lap 1 before crossing sector 1).
    let effective_s = if r.lap == 1 && r.checkpoint == 0 && new_s > 0.85 {
        new_s - 1.0
    } else {
        new_s
    };
    r.total_progress = if r.finished {
        TOTAL_LAPS as f32 + 10.0 + (1000.0 - r.finish_time).max(0.0) * 0.001
    } else {
        (r.lap.saturating_sub(1)) as f32 + effective_s
    };
}

/// Checks boost pads and floating energy orbs for one racer.
pub fn check_track_sensors(
    r: &mut RacerState,
    track: &mut Track,
    events: &mut Vec<SimEvent>,
) {
    if r.finished {
        return;
    }
    let spec = racer_spec(r.spec_id);
    for pad in &track.boost_pads {
        let dx = r.x - pad.pos.x;
        let dz = r.z - pad.pos.z;
        let rad = pad.radius + spec.radius * 0.6;
        if dx * dx + dz * dz <= rad * rad {
            if r.boost_timer < 0.75 {
                events.push(SimEvent {
                    kind: SimEventKind::BoostPad,
                    racer_idx: r.id,
                    other_idx: 255,
                    x: pad.pos.x,
                    y: pad.pos.y + 0.3,
                    z: pad.pos.z,
                    magnitude: 1.0,
                    tier: 2,
                });
            }
            r.boost_timer = r.boost_timer.max(1.15);
            r.boost_strength = r.boost_strength.max(spec.boost_power * 1.15);
            r.ability_charge = (r.ability_charge + 0.06).min(1.0);
        }
    }

    for orb in &mut track.energy_orbs {
        if orb.respawn_timer > 0.0 {
            continue;
        }
        let dx = r.x - orb.pos.x;
        let dz = r.z - orb.pos.z;
        let rad = 2.6 + spec.radius * 0.6;
        if dx * dx + dz * dz <= rad * rad {
            orb.respawn_timer = 10.0;
            r.ability_charge = (r.ability_charge + 0.28).min(1.0);
            r.boost_timer = r.boost_timer.max(0.45);
            r.boost_strength = r.boost_strength.max(8.5);
            r.drift_score = r.drift_score.saturating_add(150);
            events.push(SimEvent {
                kind: SimEventKind::Pickup,
                racer_idx: r.id,
                other_idx: 255,
                x: orb.pos.x,
                y: orb.pos.y + 1.0,
                z: orb.pos.z,
                magnitude: 1.0,
                tier: 0,
            });
        }
    }
}

/// Mass-weighted elastic separation between active racers (ghosted racers phase cleanly).
pub fn resolve_car_collisions(racers: &mut [RacerState], events: &mut Vec<SimEvent>) {
    let count = racers.len();
    for i in 0..count {
        for j in (i + 1)..count {
            if racers[i].ghost_timer > 0.0 || racers[j].ghost_timer > 0.0 {
                continue;
            }
            let sa = racer_spec(racers[i].spec_id);
            let sb = racer_spec(racers[j].spec_id);
            let min_dist = sa.radius + sb.radius;
            let dx = racers[j].x - racers[i].x;
            let dz = racers[j].z - racers[i].z;
            let d2 = dx * dx + dz * dz;
            if d2 >= min_dist * min_dist || d2 < 1e-6 {
                continue;
            }
            let dist = d2.sqrt();
            let nx = dx / dist;
            let nz = dz / dist;
            let overlap = min_dist - dist;

            let total_mass = sa.mass + sb.mass;
            let share_i = sb.mass / total_mass;
            let share_j = sa.mass / total_mass;

            racers[i].x -= nx * overlap * share_i;
            racers[i].z -= nz * overlap * share_i;
            racers[j].x += nx * overlap * share_j;
            racers[j].z += nz * overlap * share_j;

            let rvx = racers[j].vx - racers[i].vx;
            let rvz = racers[j].vz - racers[i].vz;
            let vel_along_normal = rvx * nx + rvz * nz;
            if vel_along_normal < 0.0 {
                let restitution = 0.55;
                let impulse = -(1.0 + restitution) * vel_along_normal;
                racers[i].vx -= nx * impulse * share_i;
                racers[i].vz -= nz * impulse * share_i;
                racers[j].vx += nx * impulse * share_j;
                racers[j].vz += nz * impulse * share_j;

                let mag = (-vel_along_normal / 16.0).clamp(0.2, 1.0);
                if mag > 0.25 && (racers[i].impact_cooldown <= 0.0 || racers[j].impact_cooldown <= 0.0)
                {
                    racers[i].impact_cooldown = 0.22;
                    racers[j].impact_cooldown = 0.22;
                    events.push(SimEvent {
                        kind: SimEventKind::CarHit,
                        racer_idx: racers[i].id,
                        other_idx: racers[j].id,
                        x: (racers[i].x + racers[j].x) * 0.5,
                        y: (racers[i].y + racers[j].y) * 0.5 + 0.7,
                        z: (racers[i].z + racers[j].z) * 0.5,
                        magnitude: mag,
                        tier: 0,
                    });
                }
            }
        }
    }
}
