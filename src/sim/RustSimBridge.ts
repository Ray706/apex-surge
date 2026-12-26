import {
  RacePhase,
  type PlayerInputIntent,
  type RacerSnapshot,
  type SimEventSnapshot,
  type TrackConfig,
} from '../config/types';

interface ApexSimExports {
  memory: WebAssembly.Memory;
  sim_init(seed: number): void;
  track_begin(): void;
  track_add_node(x: number, y: number, z: number, halfWidth: number, bankAngle: number): void;
  track_add_boost_pad(s: number, lateral: number): void;
  track_add_orb(s: number, lateral: number): void;
  track_build(): number;
  race_setup(playerSpecId: number, startPhase: number): void;
  race_set_input(throttle: number, brake: number, steer: number, drift: number, ability: number): void;
  race_step(dt: number): void;
  race_set_phase(phase: number): void;
  get_phase(): number;
  get_race_time(): number;
  get_countdown(): number;
  get_racer_count(): number;
  get_racer_stride(): number;
  get_racer_ptr(): number;
  get_event_count(): number;
  get_event_stride(): number;
  get_event_ptr(): number;
  get_orb_timers_ptr(): number;
  get_orb_count(): number;
  sim_force_player_ability_charge(val: number): void;
  sim_place_racer_at_s(racerIdx: number, s: number, lateralFrac: number, speed: number): void;
}

/**
 * Thin zero-allocation TypeScript bridge around the compiled Rust/WASM simulation kernel.
 */
export class RustSimBridge {
  private readonly api: ApexSimExports;
  private readonly racers: RacerSnapshot[] = [];
  private readonly events: SimEventSnapshot[] = [];
  private trackLength = 1;

  private constructor(api: ApexSimExports) {
    this.api = api;
  }

  static async create(seed = 2026): Promise<RustSimBridge> {
    const response = await fetch('/wasm/apex_sim.wasm');
    if (!response.ok) {
      throw new Error(`Failed to fetch /wasm/apex_sim.wasm: ${response.status}`);
    }
    const bytes = await response.arrayBuffer();
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const api = instance.exports as unknown as ApexSimExports;
    api.sim_init(seed >>> 0);
    return new RustSimBridge(api);
  }

  reseed(seed: number): void {
    this.api.sim_init(seed >>> 0);
  }

  loadTrack(track: TrackConfig): number {
    this.api.track_begin();
    for (const node of track.nodes) {
      this.api.track_add_node(node.x, node.y, node.z, node.halfWidth, node.bankAngle);
    }
    for (const pad of track.boostPads) {
      this.api.track_add_boost_pad(pad.s, pad.lateral);
    }
    for (const orb of track.energyOrbs) {
      this.api.track_add_orb(orb.s, orb.lateral);
    }
    this.trackLength = this.api.track_build();
    this.syncRacers();
    return this.trackLength;
  }

  setupRace(playerSpecId: number, startPhase: RacePhase): void {
    this.api.race_setup(playerSpecId, startPhase);
    this.syncRacers();
    this.events.length = 0;
  }

  setPhase(phase: RacePhase): void {
    this.api.race_set_phase(phase);
  }

  setInput(intent: PlayerInputIntent): void {
    this.api.race_set_input(
      intent.throttle,
      intent.brake,
      intent.steer,
      intent.drift ? 1 : 0,
      intent.ability ? 1 : 0,
    );
  }

  step(dt: number): readonly SimEventSnapshot[] {
    this.api.race_step(dt);
    this.syncRacers();
    this.syncEvents();
    return this.events;
  }

  forcePlayerAbilityCharge(val: number): void {
    this.api.sim_force_player_ability_charge(val);
    this.syncRacers();
  }

  placeRacerAtS(racerIdx: number, s: number, lateralFrac: number, speed: number): void {
    this.api.sim_place_racer_at_s(racerIdx, s, lateralFrac, speed);
    this.syncRacers();
  }

  getTrackLength(): number {
    return this.trackLength;
  }

  getPhase(): RacePhase {
    return this.api.get_phase() as RacePhase;
  }

  getRaceTime(): number {
    return this.api.get_race_time();
  }

  getCountdown(): number {
    return this.api.get_countdown();
  }

  getRacers(): readonly RacerSnapshot[] {
    return this.racers;
  }

  getPlayer(): RacerSnapshot | undefined {
    return this.racers.find((r) => r.isPlayer);
  }

  getOrbRespawnTimers(): Float32Array {
    const count = this.api.get_orb_count();
    const ptr = this.api.get_orb_timers_ptr();
    return new Float32Array(this.api.memory.buffer, ptr, count);
  }

  private syncRacers(): void {
    const count = this.api.get_racer_count();
    const stride = this.api.get_racer_stride();
    const ptr = this.api.get_racer_ptr();
    const view = new Float32Array(this.api.memory.buffer, ptr, count * stride);

    while (this.racers.length < count) {
      this.racers.push({
        id: this.racers.length,
        specId: 0,
        isPlayer: false,
        x: 0,
        y: 0,
        z: 0,
        yaw: 0,
        pitch: 0,
        roll: 0,
        speed: 0,
        steerVisual: 0,
        driftDir: 0,
        driftCharge: 0,
        driftTier: 0,
        boostTimer: 0,
        abilityCharge: 0,
        abilityActiveTimer: 0,
        ghostTimer: 0,
        slowTimer: 0,
        trackS: 0,
        lap: 1,
        rank: 1,
        driftScore: 0,
        onOffroad: false,
        wrongWay: false,
        finished: false,
        finishTime: 0,
        bestLapTime: 0,
        wheelSpin: 0,
      });
    }
    this.racers.length = count;

    for (let i = 0; i < count; i++) {
      const b = i * stride;
      const r = this.racers[i];
      r.id = i;
      r.x = view[b];
      r.y = view[b + 1];
      r.z = view[b + 2];
      r.yaw = view[b + 3];
      r.pitch = view[b + 4];
      r.roll = view[b + 5];
      r.speed = view[b + 6];
      r.steerVisual = view[b + 7];
      r.driftDir = view[b + 8];
      r.driftCharge = view[b + 9];
      r.driftTier = view[b + 10];
      r.boostTimer = view[b + 11];
      r.abilityCharge = view[b + 12];
      r.abilityActiveTimer = view[b + 13];
      r.ghostTimer = view[b + 14];
      r.slowTimer = view[b + 15];
      r.trackS = view[b + 16];
      r.lap = view[b + 17];
      r.rank = view[b + 18];
      r.driftScore = view[b + 19];
      r.onOffroad = view[b + 20] > 0.5;
      r.wrongWay = view[b + 21] > 0.5;
      r.finished = view[b + 22] > 0.5;
      r.finishTime = view[b + 23];
      r.bestLapTime = view[b + 24];
      r.wheelSpin = view[b + 25];
      r.specId = view[b + 26];
      r.isPlayer = view[b + 27] > 0.5;
    }
  }

  private syncEvents(): void {
    const count = this.api.get_event_count();
    const stride = this.api.get_event_stride();
    const ptr = this.api.get_event_ptr();
    const view = new Float32Array(this.api.memory.buffer, ptr, count * stride);
    this.events.length = 0;
    for (let i = 0; i < count; i++) {
      const b = i * stride;
      this.events.push({
        kind: view[b],
        racerIdx: view[b + 1],
        otherIdx: view[b + 2],
        x: view[b + 3],
        y: view[b + 4],
        z: view[b + 5],
        magnitude: view[b + 6],
        tier: view[b + 7],
      });
    }
  }
}
