//! WebAssembly entrypoints and simulation coordinator for APEX SURGE.

pub mod ai;
pub mod physics;
pub mod rng;
pub mod track;
pub mod types;

use crate::ai::compute_ai_input;
use crate::physics::{check_track_sensors, resolve_car_collisions, step_racer};
use crate::rng::Rng;
use crate::track::Track;
use crate::types::{
    racer_spec, AbilityKind, ControlPoint, InputState, RacePhase, RacerState, SimEvent,
    SimEventKind, Vec3, EVENT_STRIDE, FIXED_DT, MAX_EVENTS, MAX_RACERS, RACER_STRIDE,
};

pub struct Sim {
    pub rng: Rng,
    pub track: Option<Track>,
    pub racers: Vec<RacerState>,
    pub events: Vec<SimEvent>,
    pub phase: RacePhase,
    pub countdown_timer: f32,
    pub last_countdown_int: i32,
    pub race_time: f32,
    pub tick: u32,
    pub player_input: InputState,
    pub racer_buf: [f32; MAX_RACERS * RACER_STRIDE],
    pub event_buf: [f32; MAX_EVENTS * EVENT_STRIDE],
    pub event_count: usize,
    pub selected_player_spec: u8,
}

impl Sim {
    pub fn new(seed: u64) -> Self {
        Self {
            rng: Rng::new(seed),
            track: None,
            racers: Vec::with_capacity(MAX_RACERS),
            events: Vec::with_capacity(32),
            phase: RacePhase::Garage,
            countdown_timer: 0.0,
            last_countdown_int: 4,
            race_time: 0.0,
            tick: 0,
            player_input: InputState::default(),
            racer_buf: [0.0; MAX_RACERS * RACER_STRIDE],
            event_buf: [0.0; MAX_EVENTS * EVENT_STRIDE],
            event_count: 0,
            selected_player_spec: 0,
        }
    }

    pub fn load_track(&mut self, cps: Vec<ControlPoint>, pads: Vec<(f32, f32)>, orbs: Vec<(f32, f32)>) {
        self.track = Some(Track::from_control_points(&cps, &pads, &orbs));
    }

    pub fn setup_race(&mut self, player_spec_id: u8, start_phase: RacePhase) {
        self.selected_player_spec = player_spec_id % 4;
        self.events.clear();
        self.event_count = 0;
        self.race_time = 0.0;
        self.tick = 0;
        self.phase = start_phase;
        self.countdown_timer = if start_phase == RacePhase::Countdown { 3.2 } else { 0.0 };
        self.last_countdown_int = 4;

        let Some(track) = self.track.as_mut() else { return };
        for orb in &mut track.energy_orbs {
            orb.respawn_timer = 0.0;
        }

        // Order grid: player starts P4 on staggered F1-style grid for instant overtake drama!
        let mut rival_specs = Vec::with_capacity(3);
        for s in 0u8..4 {
            if s != self.selected_player_spec {
                rival_specs.push(s);
            }
        }

        self.racers.clear();
        let grid_order = [
            (false, rival_specs[0], 0.96f32, -0.35f32),
            (false, rival_specs[1], 0.91f32, 0.35f32),
            (false, rival_specs[2], 0.87f32, -0.35f32),
            (true, self.selected_player_spec, 1.0f32, 0.35f32),
        ];

        for (i, &(is_player, spec_id, ai_skill, lane_frac)) in grid_order.iter().enumerate() {
            let row_back = 12.0 + (i as f32) * 5.8;
            let s = (1.0 - row_back / track.total_length).rem_euclid(1.0);
            let sp = track.sample_at_s(s);
            let lateral = lane_frac * sp.half_width * 0.52;
            let pos = sp.pos.add(sp.right.scale(lateral));
            let yaw = sp.tangent.x.atan2(sp.tangent.z);

            self.racers.push(RacerState {
                id: i as u8,
                spec_id,
                is_player,
                x: pos.x,
                y: pos.y,
                z: pos.z,
                vx: 0.0,
                vz: 0.0,
                yaw,
                pitch: 0.0,
                roll: sp.bank_angle,
                speed: 0.0,
                steer_visual: 0.0,
                drift_dir: 0.0,
                drift_charge: 0.0,
                drift_tier: 0,
                boost_timer: 0.0,
                boost_strength: 0.0,
                ability_charge: 0.72, // Ready quickly inside the first 6 seconds!
                ability_active_timer: 0.0,
                ghost_timer: 0.0,
                slow_timer: 0.0,
                impact_cooldown: 0.0,
                track_s: s,
                sample_hint: (s * track.samples.len() as f32) as usize,
                lateral_offset: lateral,
                on_offroad: false,
                wrong_way: false,
                lap: 1,
                checkpoint: 0,
                total_progress: s - 1.0,
                finished: false,
                finish_time: 0.0,
                current_lap_start: 0.0,
                best_lap_time: 0.0,
                drift_score: 0,
                rank: (i + 1) as u32,
                ai_lane_offset: lane_frac * 0.55,
                ai_skill,
                prev_ability_btn: false,
                wheel_spin: 0.0,
            });
        }
        self.pack_racers();
    }

    pub fn set_player_input(&mut self, throttle: f32, brake: f32, steer: f32, drift: bool, ability: bool) {
        self.player_input = InputState {
            throttle: throttle.clamp(0.0, 1.0),
            brake: brake.clamp(0.0, 1.0),
            steer: steer.clamp(-1.0, 1.0),
            drift,
            ability,
        };
    }

    pub fn step(&mut self, dt: f32) {
        let step_dt = dt.clamp(0.0, 0.05);
        if self.track.is_none() || self.racers.is_empty() {
            return;
        }
        self.events.clear();
        self.tick = self.tick.wrapping_add(1);

        if self.phase == RacePhase::Countdown {
            self.countdown_timer -= step_dt;
            let ceil_val = self.countdown_timer.ceil() as i32;
            if ceil_val < self.last_countdown_int && ceil_val >= 1 && ceil_val <= 3 {
                self.last_countdown_int = ceil_val;
                self.events.push(SimEvent {
                    kind: SimEventKind::CountdownTick,
                    racer_idx: 0,
                    other_idx: 255,
                    x: 0.0,
                    y: 0.0,
                    z: 0.0,
                    magnitude: ceil_val as f32,
                    tier: ceil_val as u8,
                });
            }
            if self.countdown_timer <= 0.0 {
                self.phase = RacePhase::Racing;
                self.events.push(SimEvent {
                    kind: SimEventKind::CountdownTick,
                    racer_idx: 0,
                    other_idx: 255,
                    x: 0.0,
                    y: 0.0,
                    z: 0.0,
                    magnitude: 0.0,
                    tier: 0,
                });
            }
        } else if self.phase == RacePhase::Racing {
            self.race_time += step_dt;
        }

        // Update orb respawn timers.
        if let Some(track) = self.track.as_mut() {
            for orb in &mut track.energy_orbs {
                if orb.respawn_timer > 0.0 {
                    orb.respawn_timer = (orb.respawn_timer - step_dt).max(0.0);
                }
            }
        }

        let player_progress = self
            .racers
            .iter()
            .find(|r| r.is_player)
            .map(|r| r.total_progress)
            .unwrap_or(0.0);

        // Compute inputs for each racer.
        let mut inputs = [InputState::default(); MAX_RACERS];
        let track_ref = self.track.as_ref().unwrap();
        for (i, r) in self.racers.iter().enumerate() {
            inputs[i] = if r.is_player {
                self.player_input
            } else {
                compute_ai_input(r, &self.racers, track_ref, player_progress, &mut self.rng)
            };
        }

        // Step physics.
        let track_mut = self.track.as_mut().unwrap();
        for i in 0..self.racers.len() {
            let ev_start = self.events.len();
            step_racer(
                &mut self.racers[i],
                inputs[i],
                track_mut,
                step_dt,
                self.race_time,
                self.phase,
                &mut self.events,
            );
            // Check radial ability effects triggered this tick.
            for k in ev_start..self.events.len() {
                if self.events[k].kind == SimEventKind::AbilityFire {
                    let kind = AbilityKind::from_u8(self.events[k].tier);
                    let src_id = self.racers[i].id;
                    let sx = self.racers[i].x;
                    let sz = self.racers[i].z;
                    if kind == AbilityKind::CryoDrift {
                        let radius_sq = 26.0 * 26.0;
                        for j in 0..self.racers.len() {
                            if j == i {
                                continue;
                            }
                            let dx = self.racers[j].x - sx;
                            let dz = self.racers[j].z - sz;
                            if dx * dx + dz * dz <= radius_sq && self.racers[j].ghost_timer <= 0.0 {
                                self.racers[j].slow_timer = 3.2;
                                self.events.push(SimEvent {
                                    kind: SimEventKind::CryoHit,
                                    racer_idx: self.racers[j].id,
                                    other_idx: src_id,
                                    x: self.racers[j].x,
                                    y: self.racers[j].y + 0.8,
                                    z: self.racers[j].z,
                                    magnitude: 1.0,
                                    tier: 2,
                                });
                            }
                        }
                    } else if kind == AbilityKind::ShockSlam {
                        let radius_sq = 22.0 * 22.0;
                        for j in 0..self.racers.len() {
                            if j == i {
                                continue;
                            }
                            let dx = self.racers[j].x - sx;
                            let dz = self.racers[j].z - sz;
                            let d2 = dx * dx + dz * dz;
                            if d2 <= radius_sq && self.racers[j].ghost_timer <= 0.0 {
                                let d = d2.sqrt().max(0.5);
                                let nx = dx / d;
                                let nz = dz / d;
                                let blast = 19.0 / racer_spec(self.racers[j].spec_id).mass.max(0.8);
                                self.racers[j].vx += nx * blast;
                                self.racers[j].vz += nz * blast;
                                self.racers[j].slow_timer = 1.6;
                                self.events.push(SimEvent {
                                    kind: SimEventKind::ShockHit,
                                    racer_idx: self.racers[j].id,
                                    other_idx: src_id,
                                    x: self.racers[j].x,
                                    y: self.racers[j].y + 0.8,
                                    z: self.racers[j].z,
                                    magnitude: 1.0,
                                    tier: 3,
                                });
                            }
                        }
                    }
                    break;
                }
            }
            check_track_sensors(&mut self.racers[i], track_mut, &mut self.events);
        }

        // Car-to-car collision response.
        resolve_car_collisions(&mut self.racers, &mut self.events);

        // Rank update.
        let mut order: Vec<usize> = (0..self.racers.len()).collect();
        order.sort_by(|&a, &b| {
            self.racers[b]
                .total_progress
                .partial_cmp(&self.racers[a].total_progress)
                .unwrap_or(core::cmp::Ordering::Equal)
        });
        for (pos, idx) in order.into_iter().enumerate() {
            self.racers[idx].rank = (pos + 1) as u32;
        }

        if let Some(player) = self.racers.iter().find(|r| r.is_player) {
            if player.finished && self.phase == RacePhase::Racing {
                self.phase = RacePhase::Finished;
            }
        }

        self.pack_racers();
        self.pack_events();
    }

    pub fn pack_racers(&mut self) {
        self.racer_buf.fill(0.0);
        for (i, r) in self.racers.iter().take(MAX_RACERS).enumerate() {
            let b = i * RACER_STRIDE;
            self.racer_buf[b] = r.x;
            self.racer_buf[b + 1] = r.y;
            self.racer_buf[b + 2] = r.z;
            self.racer_buf[b + 3] = r.yaw;
            self.racer_buf[b + 4] = r.pitch;
            self.racer_buf[b + 5] = r.roll;
            self.racer_buf[b + 6] = r.speed;
            self.racer_buf[b + 7] = r.steer_visual;
            self.racer_buf[b + 8] = r.drift_dir;
            self.racer_buf[b + 9] = r.drift_charge;
            self.racer_buf[b + 10] = r.drift_tier as f32;
            self.racer_buf[b + 11] = r.boost_timer;
            self.racer_buf[b + 12] = r.ability_charge;
            self.racer_buf[b + 13] = r.ability_active_timer;
            self.racer_buf[b + 14] = r.ghost_timer;
            self.racer_buf[b + 15] = r.slow_timer;
            self.racer_buf[b + 16] = r.track_s;
            self.racer_buf[b + 17] = r.lap as f32;
            self.racer_buf[b + 18] = r.rank as f32;
            self.racer_buf[b + 19] = r.drift_score as f32;
            self.racer_buf[b + 20] = if r.on_offroad { 1.0 } else { 0.0 };
            self.racer_buf[b + 21] = if r.wrong_way { 1.0 } else { 0.0 };
            self.racer_buf[b + 22] = if r.finished { 1.0 } else { 0.0 };
            self.racer_buf[b + 23] = r.finish_time;
            self.racer_buf[b + 24] = r.best_lap_time;
            self.racer_buf[b + 25] = r.wheel_spin;
            self.racer_buf[b + 26] = r.spec_id as f32;
            self.racer_buf[b + 27] = if r.is_player { 1.0 } else { 0.0 };
        }
    }

    pub fn pack_events(&mut self) {
        self.event_count = self.events.len().min(MAX_EVENTS);
        for (i, ev) in self.events.iter().take(self.event_count).enumerate() {
            let b = i * EVENT_STRIDE;
            self.event_buf[b] = ev.kind as u32 as f32;
            self.event_buf[b + 1] = ev.racer_idx as f32;
            self.event_buf[b + 2] = ev.other_idx as f32;
            self.event_buf[b + 3] = ev.x;
            self.event_buf[b + 4] = ev.y;
            self.event_buf[b + 5] = ev.z;
            self.event_buf[b + 6] = ev.magnitude;
            self.event_buf[b + 7] = ev.tier as f32;
        }
    }

    pub fn step_fixed_ticks(&mut self, n: u32) {
        for _ in 0..n {
            self.step(FIXED_DT);
        }
    }
}

// =========================================================================
// WebAssembly C ABI (zero-dep, typed-array friendly)
// =========================================================================

static mut GLOBAL_SIM: Option<Sim> = None;
static mut PENDING_CPS: Vec<ControlPoint> = Vec::new();
static mut PENDING_PADS: Vec<(f32, f32)> = Vec::new();
static mut PENDING_ORBS: Vec<(f32, f32)> = Vec::new();
static mut ORB_RESPAWN_BUF: [f32; 32] = [0.0; 32];

#[allow(static_mut_refs)]
fn sim_mut() -> &'static mut Sim {
    unsafe {
        if GLOBAL_SIM.is_none() {
            GLOBAL_SIM = Some(Sim::new(42));
        }
        GLOBAL_SIM.as_mut().unwrap()
    }
}

#[no_mangle]
pub extern "C" fn sim_init(seed: u32) {
    unsafe {
        GLOBAL_SIM = Some(Sim::new(seed as u64));
    }
}

#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn track_begin() {
    unsafe {
        PENDING_CPS.clear();
        PENDING_PADS.clear();
        PENDING_ORBS.clear();
    }
}

#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn track_add_node(x: f32, y: f32, z: f32, half_width: f32, bank_angle: f32) {
    unsafe {
        PENDING_CPS.push(ControlPoint {
            pos: Vec3::new(x, y, z),
            half_width,
            bank_angle,
        });
    }
}

#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn track_add_boost_pad(s: f32, lateral: f32) {
    unsafe {
        PENDING_PADS.push((s, lateral));
    }
}

#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn track_add_orb(s: f32, lateral: f32) {
    unsafe {
        PENDING_ORBS.push((s, lateral));
    }
}

#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn track_build() -> f32 {
    unsafe {
        let cps = core::mem::take(&mut PENDING_CPS);
        let pads = core::mem::take(&mut PENDING_PADS);
        let orbs = core::mem::take(&mut PENDING_ORBS);
        let s = sim_mut();
        s.load_track(cps, pads, orbs);
        s.track.as_ref().map(|t| t.total_length).unwrap_or(0.0)
    }
}

#[no_mangle]
pub extern "C" fn race_setup(player_spec_id: u32, start_phase: u32) {
    let phase = match start_phase {
        0 => RacePhase::Garage,
        1 => RacePhase::Countdown,
        2 => RacePhase::Racing,
        _ => RacePhase::Finished,
    };
    sim_mut().setup_race(player_spec_id as u8, phase);
}

#[no_mangle]
pub extern "C" fn race_set_input(throttle: f32, brake: f32, steer: f32, drift: u32, ability: u32) {
    sim_mut().set_player_input(throttle, brake, steer, drift != 0, ability != 0);
}

#[no_mangle]
pub extern "C" fn race_step(dt: f32) {
    sim_mut().step(dt);
}

#[no_mangle]
pub extern "C" fn race_set_phase(phase: u32) {
    sim_mut().phase = match phase {
        0 => RacePhase::Garage,
        1 => RacePhase::Countdown,
        2 => RacePhase::Racing,
        _ => RacePhase::Finished,
    };
}

#[no_mangle]
pub extern "C" fn get_phase() -> u32 {
    sim_mut().phase as u32
}

#[no_mangle]
pub extern "C" fn get_race_time() -> f32 {
    sim_mut().race_time
}

#[no_mangle]
pub extern "C" fn get_countdown() -> f32 {
    sim_mut().countdown_timer
}

#[no_mangle]
pub extern "C" fn get_racer_count() -> u32 {
    sim_mut().racers.len() as u32
}

#[no_mangle]
pub extern "C" fn get_racer_stride() -> u32 {
    RACER_STRIDE as u32
}

#[no_mangle]
pub extern "C" fn get_racer_ptr() -> *const f32 {
    sim_mut().racer_buf.as_ptr()
}

#[no_mangle]
pub extern "C" fn get_event_count() -> u32 {
    sim_mut().event_count as u32
}

#[no_mangle]
pub extern "C" fn get_event_stride() -> u32 {
    EVENT_STRIDE as u32
}

#[no_mangle]
pub extern "C" fn get_event_ptr() -> *const f32 {
    sim_mut().event_buf.as_ptr()
}

#[no_mangle]
#[allow(static_mut_refs)]
pub extern "C" fn get_orb_timers_ptr() -> *const f32 {
    unsafe {
        ORB_RESPAWN_BUF.fill(0.0);
        if let Some(track) = sim_mut().track.as_ref() {
            for (i, orb) in track.energy_orbs.iter().take(32).enumerate() {
                ORB_RESPAWN_BUF[i] = orb.respawn_timer;
            }
        }
        ORB_RESPAWN_BUF.as_ptr()
    }
}

#[no_mangle]
pub extern "C" fn get_orb_count() -> u32 {
    sim_mut()
        .track
        .as_ref()
        .map(|t| t.energy_orbs.len().min(32) as u32)
        .unwrap_or(0)
}

#[no_mangle]
pub extern "C" fn sim_force_player_ability_charge(val: f32) {
    if let Some(p) = sim_mut().racers.iter_mut().find(|r| r.is_player) {
        p.ability_charge = val.clamp(0.0, 1.0);
    }
}

#[no_mangle]
pub extern "C" fn sim_place_racer_at_s(racer_idx: u32, s_raw: f32, lateral_frac: f32, speed: f32) {
    let sim = sim_mut();
    let Some(track) = sim.track.as_ref() else { return };
    if let Some(r) = sim.racers.get_mut(racer_idx as usize) {
        let s = s_raw.rem_euclid(1.0);
        let sp = track.sample_at_s(s);
        let lat = lateral_frac * sp.half_width;
        let pos = sp.pos.add(sp.right.scale(lat));
        r.x = pos.x;
        r.y = pos.y;
        r.z = pos.z;
        r.yaw = sp.tangent.x.atan2(sp.tangent.z);
        r.vx = r.yaw.sin() * speed;
        r.vz = r.yaw.cos() * speed;
        r.speed = speed;
        r.track_s = s;
        r.sample_hint = (s * track.samples.len() as f32) as usize;
        r.lateral_offset = lat;
    }
    sim.pack_racers();
}

// =========================================================================
// Unit Tests (`cargo test`)
// =========================================================================

#[cfg(test)]
mod tests {
    use super::*;

    fn oval_nodes() -> Vec<ControlPoint> {
        vec![
            ControlPoint { pos: Vec3::new(0.0, 0.0, 0.0), half_width: 10.0, bank_angle: 0.0 },
            ControlPoint { pos: Vec3::new(0.0, 0.0, 90.0), half_width: 10.0, bank_angle: 0.0 },
            ControlPoint { pos: Vec3::new(50.0, 3.0, 140.0), half_width: 10.0, bank_angle: 0.12 },
            ControlPoint { pos: Vec3::new(110.0, 0.0, 90.0), half_width: 10.0, bank_angle: 0.0 },
            ControlPoint { pos: Vec3::new(110.0, 0.0, 0.0), half_width: 10.0, bank_angle: 0.0 },
            ControlPoint { pos: Vec3::new(55.0, 0.0, -50.0), half_width: 10.0, bank_angle: 0.08 },
        ]
    }

    #[test]
    fn track_spline_is_closed_and_continuous() {
        let track = Track::from_control_points(&oval_nodes(), &[(0.15, 0.0)], &[(0.25, 0.2)]);
        assert!(track.total_length > 350.0);
        let a = track.sample_at_s(0.0);
        let b = track.sample_at_s(0.9999);
        assert!(a.pos.sub(b.pos).len() < 1.0);
    }

    #[test]
    fn player_accelerates_drifts_and_triggers_boost_tier() {
        let mut sim = Sim::new(1337);
        sim.load_track(oval_nodes(), vec![], vec![]);
        sim.setup_race(2, RacePhase::Racing); // Drifter RS

        sim.set_player_input(1.0, 0.0, 0.0, false, false);
        sim.step_fixed_ticks(90);
        let p_speed = sim.racers[3].speed;
        assert!(p_speed > 20.0, "expected speed > 20, got {}", p_speed);

        sim.set_player_input(1.0, 0.0, -0.5, true, false);
        sim.step_fixed_ticks(48);
        assert!(
            sim.racers[3].drift_tier >= 1,
            "expected drift tier >= 1, got tier={} charge={} speed={}",
            sim.racers[3].drift_tier,
            sim.racers[3].drift_charge,
            sim.racers[3].speed
        );

        sim.set_player_input(1.0, 0.0, 0.0, false, false);
        sim.step_fixed_ticks(2);
        assert!(sim.racers[3].boost_timer > 0.5, "expected drift release boost");
    }

    #[test]
    fn cryo_drift_slows_nearby_rival() {
        let mut sim = Sim::new(42);
        sim.load_track(oval_nodes(), vec![], vec![]);
        sim.setup_race(2, RacePhase::Racing); // Drifter RS
        sim.racers[3].ability_charge = 1.0;
        sim.racers[2].x = sim.racers[3].x + 8.0;
        sim.racers[2].z = sim.racers[3].z;

        sim.set_player_input(1.0, 0.0, 0.0, false, true);
        sim.step(FIXED_DT);
        assert!(sim.racers[2].slow_timer > 2.0, "expected rival slowed by Cryo Drift");
        assert!(sim.racers[3].ability_active_timer > 3.5, "expected Cryo Drift active timer");
    }

    #[test]
    fn phase_blink_warps_forward_and_ghosts() {
        let mut sim = Sim::new(7);
        sim.load_track(oval_nodes(), vec![], vec![]);
        sim.setup_race(1, RacePhase::Racing); // Spectre X
        sim.racers[3].ability_charge = 1.0;
        let x0 = sim.racers[3].x;
        let z0 = sim.racers[3].z;

        sim.set_player_input(1.0, 0.0, 0.0, false, true);
        sim.step(FIXED_DT);
        let dist = ((sim.racers[3].x - x0).powi(2) + (sim.racers[3].z - z0).powi(2)).sqrt();
        assert!(dist > 15.0, "expected Phase Blink warp > 15m, got {}", dist);
        assert!(sim.racers[3].ghost_timer > 1.5, "expected active ghost phase");
    }

    #[test]
    fn shock_slam_pushes_and_slows_nearby_rival() {
        let mut sim = Sim::new(99);
        sim.load_track(oval_nodes(), vec![], vec![]);
        sim.setup_race(3, RacePhase::Racing); // Titan V8
        sim.racers[3].ability_charge = 1.0;
        sim.racers[2].x = sim.racers[3].x + 5.0;
        sim.racers[2].z = sim.racers[3].z;

        sim.set_player_input(1.0, 0.0, 0.0, false, true);
        sim.step(FIXED_DT);
        assert!(sim.racers[2].slow_timer > 0.5, "expected rival slowed by Shock Slam");
        assert!(sim.racers[2].vx > 5.0, "expected rival blasted sideways");
    }

    #[test]
    fn checkpoint_anti_cheat_prevents_reverse_lap() {
        let mut sim = Sim::new(5);
        sim.load_track(oval_nodes(), vec![], vec![]);
        sim.setup_race(0, RacePhase::Racing);
        // Move across finish line without passing checkpoints.
        sim.racers[3].track_s = 0.95;
        sim.racers[3].checkpoint = 0;
        sim.set_player_input(1.0, 0.0, 0.0, false, false);
        sim.step_fixed_ticks(5);
        assert_eq!(sim.racers[3].lap, 1, "must not advance lap without checkpoints");
    }

    #[test]
    fn seeded_simulation_is_deterministic() {
        let run = |seed: u64| {
            let mut s = Sim::new(seed);
            s.load_track(oval_nodes(), vec![(0.2, 0.0)], vec![(0.3, 0.0)]);
            s.setup_race(0, RacePhase::Racing);
            s.set_player_input(1.0, 0.0, 0.25, false, false);
            s.step_fixed_ticks(180);
            (s.racers[0].x, s.racers[0].z, s.racers[3].x, s.racers[3].z)
        };
        assert_eq!(run(2026), run(2026));
    }
}
