//! Closed Catmull-Rom spline track with arc-length parameterization, banking, and spatial queries.

use crate::types::{BoostPad, ControlPoint, EnergyOrb, Vec3};

pub const SHOULDER_EXTRA_WIDTH: f32 = 4.2;

#[derive(Clone, Copy, Debug)]
pub struct TrackSample {
    pub s: f32, // normalized arc length [0, 1)
    pub dist: f32,
    pub pos: Vec3,
    pub tangent: Vec3,
    pub right: Vec3,
    pub up: Vec3,
    pub half_width: f32,
    pub bank_angle: f32,
    pub curvature: f32, // signed yaw rate per meter (+ = curving right)
}

#[derive(Clone, Copy, Debug)]
pub struct Projection {
    pub s: f32,
    pub sample_idx: usize,
    pub pos: Vec3,
    pub tangent: Vec3,
    pub right: Vec3,
    pub half_width: f32,
    pub wall_half_width: f32,
    pub bank_angle: f32,
    pub lateral: f32,
    pub curvature: f32,
}

#[derive(Clone, Debug)]
pub struct Track {
    pub samples: Vec<TrackSample>,
    pub total_length: f32,
    pub boost_pads: Vec<BoostPad>,
    pub energy_orbs: Vec<EnergyOrb>,
}

fn catmull_rom(p0: f32, p1: f32, p2: f32, p3: f32, t: f32) -> f32 {
    let t2 = t * t;
    let t3 = t2 * t;
    0.5 * ((2.0 * p1)
        + (-p0 + p2) * t
        + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
        + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3)
}

fn catmull_rom_vec(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: f32) -> Vec3 {
    Vec3::new(
        catmull_rom(p0.x, p1.x, p2.x, p3.x, t),
        catmull_rom(p0.y, p1.y, p2.y, p3.y, t),
        catmull_rom(p0.z, p1.z, p2.z, p3.z, t),
    )
}

impl Track {
    pub fn from_control_points(
        cps: &[ControlPoint],
        raw_pads: &[(f32, f32)],
        raw_orbs: &[(f32, f32)],
    ) -> Self {
        let n = cps.len();
        let dense_per_seg = 24usize;
        let dense_count = n * dense_per_seg;

        let mut dense_pos = Vec::with_capacity(dense_count);
        let mut dense_hw = Vec::with_capacity(dense_count);
        let mut dense_bank = Vec::with_capacity(dense_count);
        let mut cum_len = Vec::with_capacity(dense_count + 1);
        cum_len.push(0.0f32);

        for i in 0..n {
            let p0 = cps[(i + n - 1) % n];
            let p1 = cps[i];
            let p2 = cps[(i + 1) % n];
            let p3 = cps[(i + 2) % n];
            for j in 0..dense_per_seg {
                let t = j as f32 / dense_per_seg as f32;
                let pos = catmull_rom_vec(p0.pos, p1.pos, p2.pos, p3.pos, t);
                let hw = catmull_rom(p0.half_width, p1.half_width, p2.half_width, p3.half_width, t)
                    .max(6.0);
                let bank = catmull_rom(p0.bank_angle, p1.bank_angle, p2.bank_angle, p3.bank_angle, t)
                    .clamp(-0.35, 0.35);
                if let Some(prev) = dense_pos.last().copied() {
                    let prev_len = *cum_len.last().unwrap();
                    cum_len.push(prev_len + pos.sub(prev).len());
                }
                dense_pos.push(pos);
                dense_hw.push(hw);
                dense_bank.push(bank);
            }
        }
        let close_seg = dense_pos[0].sub(*dense_pos.last().unwrap()).len();
        let total_length = *cum_len.last().unwrap() + close_seg;
        cum_len.push(total_length);

        let sample_count = 240usize;
        let mut samples = Vec::with_capacity(sample_count);
        let mut cursor = 0usize;

        for idx in 0..sample_count {
            let s = idx as f32 / sample_count as f32;
            let target_dist = s * total_length;
            while cursor + 1 < cum_len.len() - 1 && cum_len[cursor + 1] < target_dist {
                cursor += 1;
            }
            let d0 = cum_len[cursor];
            let d1 = cum_len[cursor + 1];
            let alpha = if (d1 - d0).abs() > 1e-5 {
                ((target_dist - d0) / (d1 - d0)).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let i0 = cursor % dense_count;
            let i1 = (cursor + 1) % dense_count;
            let pos = dense_pos[i0].add(dense_pos[i1].sub(dense_pos[i0]).scale(alpha));
            let half_width = dense_hw[i0] + (dense_hw[i1] - dense_hw[i0]) * alpha;
            let bank_angle = dense_bank[i0] + (dense_bank[i1] - dense_bank[i0]) * alpha;

            samples.push(TrackSample {
                s,
                dist: target_dist,
                pos,
                tangent: Vec3::new(0.0, 0.0, 1.0),
                right: Vec3::new(1.0, 0.0, 0.0),
                up: Vec3::new(0.0, 1.0, 0.0),
                half_width,
                bank_angle,
                curvature: 0.0,
            });
        }

        let world_up = Vec3::new(0.0, 1.0, 0.0);
        for i in 0..sample_count {
            let prev = samples[(i + sample_count - 1) % sample_count].pos;
            let next = samples[(i + 1) % sample_count].pos;
            let tangent = next.sub(prev).normalized();
            // Right vector in XZ plane: forward (0,0,1) x up (0,1,0) = (-1,0,0), so use tangent x world_up negated:
            // Actually with yaw=0 facing +Z, turning right rotates toward -X? Let's define right = world_up x tangent?
            // Check: world_up (0,1,0) x tangent (0,0,1) = (1,0,0) -> +X is LEFT when facing +Z in right-handed Y-up!
            // So right-hand screen right = tangent x world_up = (-1,0,0)!
            let right_flat = tangent.cross(world_up).normalized();
            let up_flat = right_flat.cross(tangent).normalized();
            let bank = samples[i].bank_angle;
            let cb = bank.cos();
            let sb = bank.sin();
            let right = right_flat.scale(cb).add(up_flat.scale(sb)).normalized();
            let up = up_flat.scale(cb).sub(right_flat.scale(sb)).normalized();
            samples[i].tangent = tangent;
            samples[i].right = right;
            samples[i].up = up;
        }

        let seg_len = total_length / sample_count as f32;
        for i in 0..sample_count {
            let t0 = samples[(i + sample_count - 3) % sample_count].tangent;
            let t1 = samples[(i + 3) % sample_count].tangent;
            let y0 = t0.x.atan2(t0.z);
            let y1 = t1.x.atan2(t1.z);
            let mut dy = y1 - y0;
            while dy > core::f32::consts::PI {
                dy -= core::f32::consts::TAU;
            }
            while dy < -core::f32::consts::PI {
                dy += core::f32::consts::TAU;
            }
            // In our coordinate system (yaw = atan2(x, z)), decreasing yaw turns toward right_flat = tangent x up.
            // So curvature > 0 means RIGHT turn, curvature < 0 means LEFT turn.
            samples[i].curvature = -dy / (6.0 * seg_len.max(0.1));
        }

        let mut track = Self {
            samples,
            total_length,
            boost_pads: Vec::with_capacity(raw_pads.len()),
            energy_orbs: Vec::with_capacity(raw_orbs.len()),
        };

        for &(s_raw, lat) in raw_pads {
            let s = s_raw.rem_euclid(1.0);
            let sp = track.sample_at_s(s);
            let pos = sp.pos.add(sp.right.scale(lat * sp.half_width));
            track.boost_pads.push(BoostPad {
                s,
                lateral: lat,
                radius: 3.1,
                pos,
            });
        }

        for &(s_raw, lat) in raw_orbs {
            let s = s_raw.rem_euclid(1.0);
            let sp = track.sample_at_s(s);
            let pos = sp.pos.add(sp.right.scale(lat * sp.half_width));
            track.energy_orbs.push(EnergyOrb {
                s,
                lateral: lat,
                pos,
                respawn_timer: 0.0,
            });
        }

        track
    }

    pub fn sample_at_s(&self, s_raw: f32) -> TrackSample {
        let s = s_raw.rem_euclid(1.0);
        let n = self.samples.len();
        let f = s * n as f32;
        let i0 = (f.floor() as usize) % n;
        let i1 = (i0 + 1) % n;
        let t = f - f.floor();
        let a = self.samples[i0];
        let b = self.samples[i1];
        TrackSample {
            s,
            dist: a.dist + (b.dist - a.dist) * t,
            pos: a.pos.add(b.pos.sub(a.pos).scale(t)),
            tangent: a.tangent.add(b.tangent.sub(a.tangent).scale(t)).normalized(),
            right: a.right.add(b.right.sub(a.right).scale(t)).normalized(),
            up: a.up.add(b.up.sub(a.up).scale(t)).normalized(),
            half_width: a.half_width + (b.half_width - a.half_width) * t,
            bank_angle: a.bank_angle + (b.bank_angle - a.bank_angle) * t,
            curvature: a.curvature + (b.curvature - a.curvature) * t,
        }
    }

    /// Projects an XZ world position onto the closest track sample within a window around `hint_idx`.
    /// Falls back to a global search if the car is far from the hinted segment (e.g. spawn/reset).
    pub fn project(&self, x: f32, z: f32, hint_idx: usize, search_window: usize) -> Projection {
        let n = self.samples.len();
        let mut best_idx = hint_idx % n;
        let mut best_d2 = f32::INFINITY;

        if search_window >= n / 2 {
            for i in 0..n {
                let p = self.samples[i].pos;
                let dx = x - p.x;
                let dz = z - p.z;
                let d2 = dx * dx + dz * dz;
                if d2 < best_d2 {
                    best_d2 = d2;
                    best_idx = i;
                }
            }
        } else {
            for offset in -(search_window as isize)..=(search_window as isize) {
                let idx = ((hint_idx as isize + offset).rem_euclid(n as isize)) as usize;
                let p = self.samples[idx].pos;
                let dx = x - p.x;
                let dz = z - p.z;
                let d2 = dx * dx + dz * dz;
                if d2 < best_d2 {
                    best_d2 = d2;
                    best_idx = idx;
                }
            }
        }

        let sp = self.samples[best_idx];
        let seg_len = self.total_length / n as f32;
        let dx = x - sp.pos.x;
        let dz = z - sp.pos.z;
        let tan_xz = Vec3::new(sp.tangent.x, 0.0, sp.tangent.z).normalized();
        let right_xz = Vec3::new(sp.right.x, 0.0, sp.right.z).normalized();
        let along = dx * tan_xz.x + dz * tan_xz.z;
        let ds = (along / self.total_length).clamp(-seg_len * 1.5 / self.total_length, seg_len * 1.5 / self.total_length);
        let refined_s = (sp.s + ds).rem_euclid(1.0);
        let rs = self.sample_at_s(refined_s);
        let r_dx = x - rs.pos.x;
        let r_dz = z - rs.pos.z;
        let lateral = r_dx * right_xz.x + r_dz * right_xz.z;

        Projection {
            s: refined_s,
            sample_idx: best_idx,
            pos: rs.pos.add(rs.right.scale(lateral)),
            tangent: rs.tangent,
            right: rs.right,
            half_width: rs.half_width,
            wall_half_width: rs.half_width + SHOULDER_EXTRA_WIDTH,
            bank_angle: rs.bank_angle,
            lateral,
            curvature: rs.curvature,
        }
    }
}
