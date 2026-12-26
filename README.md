# APEX SURGE

A high-speed, modular **Rust/WASM + Three.js** arcade racing game featuring **3 biome-distinct Grand Prix circuits**, **4 selectable racers** with unique stats and active abilities, layered PBR graphics and VFX, hybrid Web Audio, and verified CC0 Kenney 3D/audio assets.

> Built following the `threejs-game-skills` director workflow (`threejs-gameplay-systems`, `threejs-aaa-graphics-builder`, `threejs-aaa-vfx-builder`, `threejs-game-ui-designer`, `threejs-audio-generator`, `threejs-debug-profiler`, `threejs-qa-release`).

## Features

- **Rust/WASM Physics & AI Simulation Kernel (`rust-sim/`)**: Zero-dependency Rust crate compiled to `public/wasm/apex_sim.wasm` with deterministic fixed `1/60s` stepping, Catmull-Rom closed track spline math, slip-angle drift charging (3 boost tiers), mass-weighted collisions, ability systems, and AI rivals.
- **3 Distinct Circuits**: Solaris Bay (golden-hour coastal GP), Alpine Ridge (high-altitude sunset pass), and Neon Docks (twilight wet-asphalt industrial port).
- **4 Selectable Racers & Built-In Abilities**:
  - **Vortex GT** (`OVERDRIVE` — top-speed surge & off-road immunity)
  - **Spectre X** (`PHASE BLINK` — forward warp & rival ghosting)
  - **Drifter RS** (`CRYO DRIFT` — 2× drift charge & rival frost slow pulse)
  - **Titan V8** (`SHOCK SLAM` — radial knockback wave & armored burst)
- **CC0 Kenney Assets + Custom Shaders & Audio**: Real Kenney GLB vehicles, environment props, and `.ogg` audio enhanced with procedural PBR surface maps, GLSL skies/ocean, bloom/speedlines, and Web Audio synthesis.

## Quick Start

```bash
npm install
npm run dev
```

Rebuild the Rust/WASM simulation kernel and run Rust unit tests:

```bash
npm run test:rust
npm run build:wasm
```

Full documentation in [docs/design-brief.md](docs/design-brief.md) and asset attribution in [public/assets/CREDITS.md](public/assets/CREDITS.md).
