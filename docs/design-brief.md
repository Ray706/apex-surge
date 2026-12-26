# APEX SURGE — Design Brief & Engineering Contract

## 1. Design Brief

- **Player promise**: Master high-speed drift chains and signature racer abilities across three dramatic, biome-distinct Grand Prix circuits to outpace a pack of aggressive rival machines.
- **Target feeling**: Snappy, razor-responsive arcade motorsport — heavy suspension lean through hairpins, crackling three-tier drift-boost releases, explosive ability turnarounds, and unmistakable biome identity.
- **Primary verb**: **Steer & Drift** — carve tight apexes at speed to charge multi-tier turbo drift boosts (`Space` / `Shift` or touch Drift).
- **Secondary verbs**: **Throttle / Brake**, **Active Signature Ability** (`E` or `F` / touch Ability), **Boost Pad Routing**, **Quick Restart** (`R`).
- **What the player repeats every 5–30 seconds**: Spot the upcoming turn sign & kerb apex -> initiate drift -> hold angle to step drift tier from Cyan (T1) to Amber (T2) to Violet (T3) -> release drift for an FOV-punching surge onto the straight -> thread glowing boost pads & energy orbs -> fire racer ability when rival pack or hazard creates an opportunity.
- **What changes across 1–5 minutes**: Three-lap escalation with evolving pack tension, ability charge economy, lap-split chasing against personal best, and choosing different racer/track synergies (e.g., Drifter RS dominating Alpine Ridge hairpins, Spectre X blitzing Solaris Bay straights, Titan V8 bullying Neon Docks chicanes).
- **How they lose, learn, and restart**: Finishing 2nd–4th teaches racing-line, drift-tier, and ability timing; off-road slowdown and guardrail scrapes communicate apex limits immediately; wrong-way warning keeps orientation clear; `R` restarts cleanly in <150ms without reloading assets.
- **What is rewarded vs. what creates risk**: Tight inner apexes + long held drifts + boost pads + energy orbs fill the ability gauge and trigger T1/T2/T3 turbo bursts; drifting too wide hits off-road gravel/snow or guardrails, killing momentum and losing pack position.
- **What a better player does differently**: Chains consecutive drifts into boost pads, saves `OVERDRIVE` for off-road corner cuts, times `PHASE BLINK` straight through a traffic wall, triggers `CRYO DRIFT` entering hairpins to slow the pack, and unleashes `SHOCK SLAM` mid-pack before a straight.
- **How the next decision is communicated**: High-contrast red/white or neon apex kerbs, animated directional chevron turn boards, color-coded speed lines/ground arrows, glowing boost pads, elevated floating energy orbs, a rotated track minimap with rival icons, and distinct audio cues per drift tier & ability state.
- **Non-goals for this slice**: Online multiplayer networking, destructible soft-body car deformation, full open-world free roam, account persistence, and paid external AI asset generation.

## 2. Core Loop Contract

> Player **steers, drifts, and triggers their racer's unique ability** to **finish 3 laps in 1st place** while **3 distinct AI rivals, tight hairpins, off-road shoulders, and boost economy** create risk; success gives **speed bursts, ability charge, faster lap splits, and P1 podium victory**, failure causes **momentum loss, dropped position, or podium miss with instant one-key retry**.

Code proof checklist:
- Real keyboard/touch input maps to throttle, brake/reverse, steer, drift, ability, pause, and restart.
- Objective (Lap `X/3`, Position `P1–P4`, ability readiness, next apex) is visible in both the 3D world and motorsport HUD.
- Pack pressure exists from second 0 (`3-2-1-GO!` standing grid with 3 AI rivals racing for the first apex).
- Rewards change simulation state inside Rust/WASM (top speed multiplier, velocity impulse, shield/ghost flags, rival slow/knockback, lap/score tracking).
- Wrong-way, off-road, collision, and finish states clearly communicate what happened.
- Restart resets all Rust/WASM bodies, lap timers, pickups, VFX, and camera rigs cleanly.

## 3. Level Plan — 3 Distinct Circuits

| Track ID | Name | Biome & Lighting | Signature Shape & Challenge | Key Landmarks |
| --- | --- | --- | --- | --- |
| `solaris-bay` | **Solaris Bay** | Golden-hour coastal harbor; turquoise animated ocean, warm sandstone cliffs, sunlit sky dome | Wide flowing Grand Prix (~1080 m): fast coastal S-curves, harbor straight with triple boost pads, hairpin lighthouse bend | Start/finish gantry, harbor garages, striped racing tents, coastal pines, lighthouse beacon tower |
| `alpine-ridge` | **Alpine Ridge** | High-altitude sunset pass; crisp slate tarmac, snow-dusted peaks, amber-violet sky, drifting snow flakes | Technical elevation circuit (~1180 m): climbing switchbacks, banked canyon sweepers, downhill double-apex drift hairpin | Mountain ridge bridge pillars, snow pine forests, chalet tents, illuminated hairpin chevrons, summit crest |
| `neon-docks` | **Neon Docks** | Twilight cyber-industrial port; wet reflective asphalt, sodium/cyan/magenta streetlamps, drifting mist | High-speed technical circuit (~1120 m): dockside 90° hairpins, fast overpass chicane, dual boost-strip sprint | City skyscrapers/garages, glowing neon portal arches, streetlamp gantries, waterfront container blocks, fountain plaza |

Shared spatial rules:
- Closed Catmull-Rom spline with continuous banking (`bankAngle`), elevation (`y`), and half-width (`trackHalfWidth`).
- Camera sits elevated and trailing behind the car (clear sightline 3–5 s ahead down-track).
- Every track has a wide starting grid (`14–16 m` road width), readable first turn within 3 seconds, recovery shoulder before guardrail barriers, 5–7 boost pads on strategic exits, and 10–12 floating energy orbs rewarding apex/risk lines.

## 4. Selectable Racers & Built-In Abilities

| Racer ID | Name | Archetype | Kenney Model | Top Speed | Accel | Handling | Drift | Mass | Built-In Ability |
| --- | --- | --- | --- | :---: | :---: | :---: | :---: | :---: | --- |
| `vortex-gt` | **VORTEX GT** | Formula Aero | `race.glb` | 88 | 84 | 90 | 82 | 60 | **OVERDRIVE** (4.0s surge +42% max speed, off-road immunity, cyan jetstream) |
| `spectre-x` | **SPECTRE X** | Cyber Hypercar | `race-future.glb` | 96 | 78 | 80 | 76 | 56 | **PHASE BLINK** (instant forward warp + 2.5s ghost phase through rivals & shockwave ring) |
| `drifter-rs` | **DRIFTER RS** | Rally Hot-Hatch | `hatchback-sports.glb` | 80 | 95 | 92 | 98 | 66 | **CRYO DRIFT** (2× drift charge + 4.5s frost aura slowing nearby rivals by 32%) |
| `titan-v8` | **TITAN V8** | Heavy Brawler | `vehicle-truck-red.glb` | 83 | 80 | 72 | 74 | 98 | **SHOCK SLAM** (kinetic radial blast knocking nearby rivals sideways + armored 2.2s burst) |

Each AI rival drives one of the other 3 racers (plus `sedan-sports.glb` / truck liveries visually available) so the grid always shows distinct silhouettes and uses abilities dynamically during races.

## 5. Modular Architecture (Rust/WASM + TypeScript/Three.js)

```
apex-surge/
├── rust-sim/                  # Zero-dep Rust crate compiled to WebAssembly + unit tests
│   ├── Cargo.toml
│   └── src/
│       ├── lib.rs             # extern "C" WASM ABI + shared memory buffers
│       ├── rng.rs             # Deterministic xorshift64* PRNG
│       ├── types.rs           # Vec3, RacerSpec, TrackPoint, RacerState, SimEvent
│       ├── track.rs           # Closed spline evaluation, projection, surface queries
│       ├── physics.rs         # Fixed-dt arcade drift/boost/collision/ability solver
│       └── ai.rs              # Pure-pursuit racing line, overtake, drift & ability AI
├── public/
│   ├── wasm/apex_sim.wasm     # Compiled release WASM simulation kernel
│   └── assets/                # CC0 Kenney GLBs, audio (.ogg), textures, CREDITS.md
├── src/
│   ├── config/                # Racer specs, track control points, biomes, shared types
│   ├── sim/                   # RustSimBridge.ts (loads WASM, typed-array state views)
│   ├── core/                  # Renderer, Loop, InputController, AssetLoader
│   ├── systems/               # TrackBuilder, EnvironmentBuilder, ProceduralMaterials,
│   │                          # VfxSystem, CameraRig, AudioSystem, Hud, DebugTools
│   ├── entities/              # RacerView.ts (GLB rigging, wheel spin, tilt, lighting)
│   ├── game/                  # Game.ts (orchestrator, state machine, test hooks)
│   └── utils/                 # dispose, random, easing
└── tests/                     # Playwright active-play & visual capture specs
```

## 6. Physics & Timing Contract

- **Engine**: Custom Rust/WASM arcade vehicle physics engine (`rust-sim`, `cdylib` -> `wasm32-unknown-unknown`, zero external runtime deps).
- **Timestep**: Fixed `1/60 s` (`FIXED_DT`), frame delta clamped to `<= 0.1 s` to prevent spiral-of-death.
- **Colliders**: Analytic capsule/circle car-to-car separation with mass-weighted impulse + signed lateral track boundary guardrails with restitution & spark events + spherical pickup/boost sensors. Detailed GLB meshes are never used for physics collision.
- **Determinism**: All gameplay randomness flows through Rust's seeded `Rng` and TS `createSeededRandom`.
- **Events**: Rust writes typed events per tick (`BOOST_PAD`, `DRIFT_RELEASE`, `ABILITY_FIRE`, `WALL_HIT`, `CAR_HIT`, `PICKUP`, `LAP_COMPLETE`, `SHOCK_HIT`, `RACE_FINISH`) consumed by `VfxSystem`, `AudioSystem`, `CameraRig`, and `Hud`.
