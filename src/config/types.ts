export type TrackId = 'solaris-bay' | 'alpine-ridge' | 'neon-docks';
export type RacerId = 'vortex-gt' | 'spectre-x' | 'drifter-rs' | 'titan-v8';
export type GameMode = 'title' | 'garage' | 'tracks' | 'countdown' | 'racing' | 'paused' | 'finished';

export const enum SimEventKind {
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

export const enum RacePhase {
  Garage = 0,
  Countdown = 1,
  Racing = 2,
  Finished = 3,
}

export interface AbilitySpec {
  id: 'overdrive' | 'phase-blink' | 'cryo-drift' | 'shock-slam';
  name: string;
  tagline: string;
  color: string;
  hex: number;
  durationSec: number;
}

export interface RacerConfig {
  id: RacerId;
  specId: number;
  name: string;
  archetype: string;
  modelUrl: string;
  modelScale: number;
  modelYawOffset: number; // align forward to +Z
  wheelRadius: number;
  primaryColor: string;
  accentColor: string;
  accentHex: number;
  stats: {
    speed: number;    // 0-100 display bar
    accel: number;    // 0-100
    handling: number; // 0-100
    drift: number;    // 0-100
    mass: number;     // 0-100
  };
  ability: AbilitySpec;
}

export interface TrackNode {
  x: number;
  y: number;
  z: number;
  halfWidth: number;
  bankAngle: number;
}

export interface TrackBiomePalette {
  skyTop: number;
  skyHorizon: number;
  skyBottom: number;
  sunColor: number;
  sunDir: [number, number, number];
  fogColor: number;
  fogNear: number;
  fogFar: number;
  ambientSky: number;
  ambientGround: number;
  ambientIntensity: number;
  dirColor: number;
  dirIntensity: number;
  roadBase: string;
  roadEdge: string;
  shoulderColor: string;
  kerbA: string;
  kerbB: string;
  groundBase: string;
  groundAccent: string;
  railColor: number;
  railAccent: number;
  waterLevel?: number;
  waterColor?: number;
  wetAsphalt?: boolean;
  nightLights?: boolean;
  weather: 'breeze' | 'snow' | 'mist';
}

export interface TrackConfig {
  id: TrackId;
  name: string;
  region: string;
  difficulty: 1 | 2 | 3;
  tagline: string;
  laps: number;
  accentColor: string;
  nodes: TrackNode[];
  boostPads: Array<{ s: number; lateral: number }>;
  energyOrbs: Array<{ s: number; lateral: number }>;
  palette: TrackBiomePalette;
  propTheme: 'coastal' | 'alpine' | 'urban';
}

export interface RacerSnapshot {
  id: number;
  specId: number;
  isPlayer: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  speed: number;
  steerVisual: number;
  driftDir: number;
  driftCharge: number;
  driftTier: number;
  boostTimer: number;
  abilityCharge: number;
  abilityActiveTimer: number;
  ghostTimer: number;
  slowTimer: number;
  trackS: number;
  lap: number;
  rank: number;
  driftScore: number;
  onOffroad: boolean;
  wrongWay: boolean;
  finished: boolean;
  finishTime: number;
  bestLapTime: number;
  wheelSpin: number;
}

export interface SimEventSnapshot {
  kind: SimEventKind;
  racerIdx: number;
  otherIdx: number;
  x: number;
  y: number;
  z: number;
  magnitude: number;
  tier: number;
}

export interface PlayerInputIntent {
  throttle: number;
  brake: number;
  steer: number;
  drift: boolean;
  ability: boolean;
}
