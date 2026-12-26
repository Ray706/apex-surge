import type { RacerConfig, RacerId } from './types';

/**
 * Canonical racer roster — stat indices match `rust-sim/src/types.rs::racer_spec`.
 * Kenney Car Kit and Starter-Kit-Racing GLBs face -Z in their native export, so
 * modelYawOffset = Math.PI flips them cleanly to +Z (simulation forward axis).
 * We auto-measure and override orientation cleanly if a GLB differs during load.
 */
export const RACERS: readonly RacerConfig[] = [
  {
    id: 'vortex-gt',
    specId: 0,
    name: 'VORTEX GT',
    archetype: 'FORMULA AERO',
    modelUrl: '/assets/vehicles/race.glb',
    modelScale: 1.48,
    modelYawOffset: 0,
    wheelRadius: 0.42,
    primaryColor: '#00d8ff',
    accentColor: '#00f0ff',
    accentHex: 0x00f0ff,
    stats: {
      speed: 88,
      accel: 84,
      handling: 90,
      drift: 82,
      mass: 60,
    },
    ability: {
      id: 'overdrive',
      name: 'OVERDRIVE',
      tagline: '+42% top speed surge & off-road immunity for 4.0s',
      color: '#00f0ff',
      hex: 0x00f0ff,
      durationSec: 4.0,
    },
  },
  {
    id: 'spectre-x',
    specId: 1,
    name: 'SPECTRE X',
    archetype: 'CYBER HYPERCAR',
    modelUrl: '/assets/vehicles/race-future.glb',
    modelScale: 1.52,
    modelYawOffset: 0,
    wheelRadius: 0.42,
    primaryColor: '#c04dff',
    accentColor: '#d966ff',
    accentHex: 0xd966ff,
    stats: {
      speed: 96,
      accel: 78,
      handling: 80,
      drift: 76,
      mass: 56,
    },
    ability: {
      id: 'phase-blink',
      name: 'PHASE BLINK',
      tagline: 'Warp 20m forward & phase through rivals for 2.5s',
      color: '#d966ff',
      hex: 0xd966ff,
      durationSec: 2.5,
    },
  },
  {
    id: 'drifter-rs',
    specId: 2,
    name: 'DRIFTER RS',
    archetype: 'RALLY HOT-HATCH',
    modelUrl: '/assets/vehicles/hatchback-sports.glb',
    modelScale: 1.46,
    modelYawOffset: 0,
    wheelRadius: 0.44,
    primaryColor: '#36f2b4',
    accentColor: '#48ffcb',
    accentHex: 0x48ffcb,
    stats: {
      speed: 80,
      accel: 95,
      handling: 92,
      drift: 98,
      mass: 66,
    },
    ability: {
      id: 'cryo-drift',
      name: 'CRYO DRIFT',
      tagline: '2× drift charge + frost wave slowing nearby rivals',
      color: '#48ffcb',
      hex: 0x48ffcb,
      durationSec: 4.5,
    },
  },
  {
    id: 'titan-v8',
    specId: 3,
    name: 'TITAN V8',
    archetype: 'HEAVY BRAWLER',
    modelUrl: '/assets/vehicles/vehicle-truck-red.glb',
    modelScale: 1.42,
    modelYawOffset: 0,
    wheelRadius: 0.48,
    primaryColor: '#ff6a2b',
    accentColor: '#ff8a3d',
    accentHex: 0xff8a3d,
    stats: {
      speed: 83,
      accel: 80,
      handling: 72,
      drift: 74,
      mass: 98,
    },
    ability: {
      id: 'shock-slam',
      name: 'SHOCK SLAM',
      tagline: 'Radial knockback wave + armored speed burst',
      color: '#ff8a3d',
      hex: 0xff8a3d,
      durationSec: 2.2,
    },
  },
];

export function getRacerConfig(id: RacerId): RacerConfig {
  return RACERS.find((r) => r.id === id) ?? RACERS[0];
}

export function getRacerBySpecId(specId: number): RacerConfig {
  return RACERS[Math.abs(Math.floor(specId)) % RACERS.length];
}
