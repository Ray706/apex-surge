//! Shared simulation types, ABI constants, racer specs, and event records.

pub const MAX_RACERS: usize = 4;
pub const MAX_EVENTS: usize = 64;
pub const TOTAL_LAPS: u32 = 3;
pub const NUM_CHECKPOINTS: u32 = 4;
pub const FIXED_DT: f32 = 1.0 / 60.0;

/// Float stride for packed racer state exposed to TypeScript.
pub const RACER_STRIDE: usize = 28;
/// Float stride for packed simulation event buffer exposed to TypeScript.
pub const EVENT_STRIDE: usize = 8;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum AbilityKind {
    Overdrive = 0,
    PhaseBlink = 1,
    CryoDrift = 2,
    ShockSlam = 3,
}

impl AbilityKind {
    pub fn from_u8(v: u8) -> Self {
        match v {
            0 => Self::Overdrive,
            1 => Self::PhaseBlink,
            2 => Self::CryoDrift,
            _ => Self::ShockSlam,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum SimEventKind {
    BoostPad = 1,
    DriftRelease = 2,
    AbilityFire = 3,
    WallHit = 4,
    CarHit = 5,
    Pickup = 6,
    LapComplete = 7,
    ShockHit = 8,
    CryoHit = 9,
    RaceFinish = 10,
    CountdownTick = 11,
    DriftTierUp = 12,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Vec3 {
    pub x: f32,
    pub y: f32,
    pub z: f32,
}

impl Vec3 {
    #[inline]
    pub const fn new(x: f32, y: f32, z: f32) -> Self {
        Self { x, y, z }
    }

    #[inline]
    pub fn add(self, o: Self) -> Self {
        Self::new(self.x + o.x, self.y + o.y, self.z + o.z)
    }

    #[inline]
    pub fn sub(self, o: Self) -> Self {
        Self::new(self.x - o.x, self.y - o.y, self.z - o.z)
    }

    #[inline]
    pub fn scale(self, s: f32) -> Self {
        Self::new(self.x * s, self.y * s, self.z * s)
    }

    #[inline]
    pub fn dot(self, o: Self) -> f32 {
        self.x * o.x + self.y * o.y + self.z * o.z
    }

    #[inline]
    pub fn cross(self, o: Self) -> Self {
        Self::new(
            self.y * o.z - self.z * o.y,
            self.z * o.x - self.x * o.z,
            self.x * o.y - self.y * o.x,
        )
    }

    #[inline]
    pub fn len_sq(self) -> f32 {
        self.dot(self)
    }

    #[inline]
    pub fn len(self) -> f32 {
        self.len_sq().sqrt()
    }

    #[inline]
    pub fn normalized(self) -> Self {
        let l = self.len();
        if l > 1e-5 {
            self.scale(1.0 / l)
        } else {
            Self::new(0.0, 0.0, 1.0)
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct ControlPoint {
    pub pos: Vec3,
    pub half_width: f32,
    pub bank_angle: f32,
}

#[derive(Clone, Copy, Debug)]
pub struct BoostPad {
    pub s: f32,
    pub lateral: f32,
    pub radius: f32,
    pub pos: Vec3,
}

#[derive(Clone, Copy, Debug)]
pub struct EnergyOrb {
    pub s: f32,
    pub lateral: f32,
    pub pos: Vec3,
    pub respawn_timer: f32,
}

#[derive(Clone, Copy, Debug)]
pub struct RacerSpec {
    pub ability: AbilityKind,
    pub top_speed: f32,          // m/s base max
    pub accel: f32,              // m/s^2
    pub handling: f32,           // rad/s base turn rate scale
    pub drift_charge_rate: f32,  // charge units per sec while drifting
    pub mass: f32,               // collision weight
    pub boost_power: f32,        // extra m/s on turbo release
    pub offroad_grip: f32,       // speed multiplier while off-road (0.5..0.8)
    pub ability_duration: f32,   // seconds
    pub radius: f32,             // collision sphere radius in XZ
}

#[derive(Clone, Copy, Debug, Default)]
pub struct InputState {
    pub throttle: f32, // 0..1
    pub brake: f32,    // 0..1
    pub steer: f32,    // -1..1 (positive = right turn)
    pub drift: bool,
    pub ability: bool,
}

#[derive(Clone, Copy, Debug)]
pub struct RacerState {
    pub id: u8,
    pub spec_id: u8,
    pub is_player: bool,
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub vx: f32,
    pub vz: f32,
    pub yaw: f32,          // radians; 0 points along +Z, positive rotates toward +X
    pub pitch: f32,        // terrain/accel pitch visual
    pub roll: f32,         // suspension/bank/drift roll visual
    pub speed: f32,        // signed forward speed
    pub steer_visual: f32, // smoothed wheel steer angle (-1..1)
    pub drift_dir: f32,    // -1 left, 0 none, +1 right
    pub drift_charge: f32, // 0..3.0
    pub drift_tier: u8,    // 0, 1, 2, 3
    pub boost_timer: f32,
    pub boost_strength: f32,
    pub ability_charge: f32, // 0..1 (starts full or high on race start)
    pub ability_active_timer: f32,
    pub ghost_timer: f32,
    pub slow_timer: f32,
    pub impact_cooldown: f32,
    pub track_s: f32,
    pub sample_hint: usize,
    pub lateral_offset: f32,
    pub on_offroad: bool,
    pub wrong_way: bool,
    pub lap: u32,            // 1..=TOTAL_LAPS
    pub checkpoint: u32,     // 0..NUM_CHECKPOINTS-1
    pub total_progress: f32, // lap-1 + track_s
    pub finished: bool,
    pub finish_time: f32,
    pub current_lap_start: f32,
    pub best_lap_time: f32,
    pub drift_score: u32,
    pub rank: u32, // 1..=MAX_RACERS
    pub ai_lane_offset: f32,
    pub ai_skill: f32,
    pub prev_ability_btn: bool,
    pub wheel_spin: f32,
}

#[derive(Clone, Copy, Debug)]
pub struct SimEvent {
    pub kind: SimEventKind,
    pub racer_idx: u8,
    pub other_idx: u8,
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub magnitude: f32,
    pub tier: u8,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum RacePhase {
    Garage = 0,
    Countdown = 1,
    Racing = 2,
    Finished = 3,
}

/// Canonical racer specs — synchronized with `src/config/racers.ts`.
pub fn racer_spec(spec_id: u8) -> RacerSpec {
    match spec_id % 4 {
        // 0: Vortex GT (Formula Aero — balanced high speed & precision)
        0 => RacerSpec {
            ability: AbilityKind::Overdrive,
            top_speed: 44.0,
            accel: 25.0,
            handling: 2.38,
            drift_charge_rate: 1.05,
            mass: 1.0,
            boost_power: 16.5,
            offroad_grip: 0.56,
            ability_duration: 4.0,
            radius: 1.55,
        },
        // 1: Spectre X (Cyber Hypercar — highest top speed, aggressive slip)
        1 => RacerSpec {
            ability: AbilityKind::PhaseBlink,
            top_speed: 47.0,
            accel: 22.8,
            handling: 2.18,
            drift_charge_rate: 0.98,
            mass: 0.92,
            boost_power: 18.0,
            offroad_grip: 0.54,
            ability_duration: 2.5,
            radius: 1.55,
        },
        // 2: Drifter RS (Rally Hot-Hatch — fastest accel, drift & cornering king)
        2 => RacerSpec {
            ability: AbilityKind::CryoDrift,
            top_speed: 41.8,
            accel: 28.4,
            handling: 2.6,
            drift_charge_rate: 1.38,
            mass: 1.08,
            boost_power: 15.8,
            offroad_grip: 0.68,
            ability_duration: 4.5,
            radius: 1.55,
        },
        // 3: Titan V8 (Heavy Brawler — unstoppable mass, brutal boost exit)
        _ => RacerSpec {
            ability: AbilityKind::ShockSlam,
            top_speed: 42.8,
            accel: 24.0,
            handling: 2.02,
            drift_charge_rate: 1.0,
            mass: 1.75,
            boost_power: 19.2,
            offroad_grip: 0.65,
            ability_duration: 2.2,
            radius: 1.85,
        },
    }
}
