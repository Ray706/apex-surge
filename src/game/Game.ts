import * as THREE from 'three';
import { getRacerBySpecId, getRacerConfig } from '../config/racers';
import { getTrackConfig } from '../config/tracks';
import {
  RacePhase,
  SimEventKind,
  type GameMode,
  type RacerId,
  type TrackId,
} from '../config/types';
import { InputController } from '../core/InputController';
import { Loop } from '../core/Loop';
import { Renderer } from '../core/Renderer';
import { RacerView } from '../entities/RacerView';
import { RustSimBridge } from '../sim/RustSimBridge';
import { AssetManager } from '../systems/AssetManager';
import { AudioSystem } from '../systems/AudioSystem';
import { CameraRig } from '../systems/CameraRig';
import { Hud } from '../systems/Hud';
import { buildTrackScene, type BuiltTrackScene } from '../systems/TrackBuilder';
import { VfxSystem } from '../systems/VfxSystem';
import { disposeObject3D } from '../utils/dispose';

const FIXED_DT = 1 / 60;

export class Game {
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: Renderer;
  private readonly input = new InputController();
  private readonly audio = new AudioSystem();
  private readonly cameraRig = new CameraRig();
  private readonly assets = new AssetManager();
  private readonly vfx: VfxSystem;
  private readonly hud: Hud;
  private readonly loop: Loop;

  private sim: RustSimBridge | null = null;
  private trackScene: BuiltTrackScene | null = null;
  private racerViews: RacerView[] = [];
  private garagePlatform: THREE.Group | null = null;
  private garageCar: RacerView | null = null;

  private mode: GameMode = 'title';
  private selectedRacer: RacerId = 'vortex-gt';
  private selectedTrack: TrackId = 'solaris-bay';
  private seed = 2026;
  private accumulator = 0;
  private elapsed = 0;
  private frameCount = 0;
  private hitstopRemaining = 0;
  private timeScale = 1;
  private screenFlash = 0;
  private boostVisual = 0;
  private reducedMotion = false;
  private screenshotPaused = false;
  private loadSeq = 0;
  private readonly resizeObserver: ResizeObserver;
  private readonly anchorVec = new THREE.Vector3();

  constructor(private readonly canvas: HTMLCanvasElement) {
    const w = Math.max(1, canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, canvas.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(58, w / h, 0.25, 1100);
    this.renderer = new Renderer(canvas, this.scene, this.camera);

    const smokeTex = this.assets.loadTexture('/assets/textures/smoke.png', true);
    this.vfx = new VfxSystem(smokeTex);
    this.scene.add(this.vfx.root);

    const uiRoot = document.querySelector<HTMLElement>('#ui-root');
    if (!uiRoot) throw new Error('Missing #ui-root element.');

    this.hud = new Hud(uiRoot, {
      onStartRace: () => {
        this.audio.unlock();
        this.audio.playUiClick();
        void this.startRace();
      },
      onOpenGarage: () => {
        this.audio.unlock();
        this.audio.playUiClick();
        void this.openGarage();
      },
      onOpenTracks: () => {
        this.audio.unlock();
        this.audio.playUiClick();
        this.setMode('tracks');
      },
      onBackTitle: () => {
        this.audio.playUiClick();
        void this.openTitle();
      },
      onSelectRacer: (id) => {
        this.audio.unlock();
        this.audio.playUiClick();
        this.selectedRacer = id;
        this.hud.syncSelections(this.selectedRacer, this.selectedTrack);
        if (this.mode === 'garage') void this.rebuildGarageCar();
      },
      onSelectTrack: (id) => {
        this.audio.unlock();
        this.audio.playUiClick();
        const changed = id !== this.selectedTrack;
        this.selectedTrack = id;
        this.hud.syncSelections(this.selectedRacer, this.selectedTrack);
        if (changed) void this.loadWorld(id, RacePhase.Garage);
      },
      onPauseToggle: () => this.togglePause(),
      onMuteToggle: () => this.toggleMute(),
      onRestart: () => {
        this.audio.unlock();
        this.audio.playUiClick();
        void this.startRace();
      },
      onTouchChange: (patch) => this.input.setTouchState(patch),
    });

    this.input.setCallbacks({
      onAnyGesture: () => this.audio.unlock(),
      onRestart: () => {
        if (this.mode === 'racing' || this.mode === 'countdown' || this.mode === 'finished' || this.mode === 'paused') {
          void this.startRace();
        }
      },
      onPauseToggle: () => this.togglePause(),
      onMuteToggle: () => this.toggleMute(),
    });

    this.hud.syncSelections(this.selectedRacer, this.selectedTrack);
    this.hud.setMode('title');

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(canvas);
    window.addEventListener('resize', this.handleResize);

    this.loop = new Loop(this.update, this.render);
    this.installTestHooks();
  }

  start(): void {
    this.loop.start();
    void this.initAsync();
  }

  private async initAsync(): Promise<void> {
    this.sim = await RustSimBridge.create(this.seed);
    await this.loadWorld(this.selectedTrack, RacePhase.Garage);
    this.setMode('title');
  }

  private setMode(mode: GameMode): void {
    this.mode = mode;
    this.hud.setMode(mode);
    if (this.garagePlatform) {
      this.garagePlatform.visible = mode === 'garage';
    }
    if (this.trackScene) {
      this.trackScene.group.visible = mode !== 'garage';
    }
    for (const rv of this.racerViews) {
      rv.root.visible = mode !== 'garage';
    }
    this.vfx.root.visible = mode !== 'garage';
  }

  private async loadWorld(trackId: TrackId, initialPhase: RacePhase): Promise<void> {
    if (!this.sim) return;
    const seq = ++this.loadSeq;
    const track = getTrackConfig(trackId);
    this.sim.reseed(this.seed);
    this.sim.loadTrack(track);
    this.sim.setupRace(getRacerConfig(this.selectedRacer).specId, initialPhase);

    if (this.trackScene) {
      this.scene.remove(this.trackScene.group);
      disposeObject3D(this.trackScene.group);
      this.trackScene = null;
    }
    for (const rv of this.racerViews) {
      this.scene.remove(rv.root);
      disposeObject3D(rv.root);
    }
    this.racerViews = [];
    this.vfx.clear();

    this.scene.fog = new THREE.Fog(track.palette.fogColor, track.palette.fogNear, track.palette.fogFar);
    this.scene.background = new THREE.Color(track.palette.skyHorizon);
    this.vfx.configureWeather(track.palette.weather);

    const built = await buildTrackScene(track, this.assets, this.seed);
    if (seq !== this.loadSeq) {
      disposeObject3D(built.group);
      return;
    }
    this.trackScene = built;
    this.scene.add(built.group);

    // Spawn all 4 Kenney vehicles from the Rust simulation roster.
    const views = await Promise.all(
      this.sim.getRacers().map((r) => RacerView.create(getRacerBySpecId(r.specId), this.assets)),
    );
    if (seq !== this.loadSeq) {
      for (const v of views) disposeObject3D(v.root);
      return;
    }
    this.racerViews = views;
    for (const v of views) {
      this.scene.add(v.root);
    }
    this.syncRacerViews();

    const player = this.sim.getPlayer();
    if (player) {
      this.cameraRig.snapToRacer(this.camera, player);
    }
    this.setMode(this.mode);
  }

  private async openTitle(): Promise<void> {
    this.input.clear();
    if (this.sim) {
      this.sim.setupRace(getRacerConfig(this.selectedRacer).specId, RacePhase.Garage);
    }
    this.setMode('title');
  }

  private async openGarage(): Promise<void> {
    this.setMode('garage');
    if (!this.garagePlatform) {
      const grp = new THREE.Group();
      const stageMat = new THREE.MeshStandardMaterial({
        color: 0x11192b,
        roughness: 0.25,
        metalness: 0.72,
      });
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 6.2, 0.5, 48), stageMat);
      disc.position.y = -0.25;
      disc.receiveShadow = true;
      grp.add(disc);

      const trim = new THREE.Mesh(
        new THREE.RingGeometry(5.2, 5.5, 64),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(0x00f0ff).multiplyScalar(1.9),
          side: THREE.DoubleSide,
          toneMapped: false,
        }),
      );
      trim.rotation.x = -Math.PI / 2;
      trim.position.y = 0.02;
      grp.add(trim);

      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(80, 80),
        new THREE.MeshStandardMaterial({ color: 0x090e1c, roughness: 0.45, metalness: 0.3 }),
      );
      floor.rotation.x = -Math.PI / 2;
      floor.position.y = -0.5;
      floor.receiveShadow = true;
      grp.add(floor);

      const key = new THREE.SpotLight(0xffffff, 90, 40, Math.PI * 0.28, 0.6);
      key.position.set(8, 12, 10);
      key.castShadow = true;
      grp.add(key);

      const rim = new THREE.DirectionalLight(0x00f0ff, 2.2);
      rim.position.set(-8, 5, -9);
      grp.add(rim);

      const warmRim = new THREE.DirectionalLight(0xffae2b, 1.4);
      warmRim.position.set(8, 4, -7);
      grp.add(warmRim);

      this.garagePlatform = grp;
      this.scene.add(grp);
    }
    this.garagePlatform.visible = true;
    this.scene.background = new THREE.Color(0x070c18);
    this.scene.fog = new THREE.Fog(0x070c18, 18, 55);
    await this.rebuildGarageCar();
  }

  private async rebuildGarageCar(): Promise<void> {
    if (!this.garagePlatform) return;
    if (this.garageCar) {
      this.garagePlatform.remove(this.garageCar.root);
      disposeObject3D(this.garageCar.root);
      this.garageCar = null;
    }
    const cfg = getRacerConfig(this.selectedRacer);
    this.garageCar = await RacerView.create(cfg, this.assets);
    this.garageCar.root.position.set(0, 0, 0);
    this.garagePlatform.add(this.garageCar.root);
  }

  private async startRace(): Promise<void> {
    this.input.clear();
    this.hitstopRemaining = 0;
    this.timeScale = 1;
    this.screenFlash = 0;
    this.boostVisual = 0;
    if (!this.sim || !this.trackScene || this.racerViews.length === 0) {
      await this.loadWorld(this.selectedTrack, RacePhase.Countdown);
    } else {
      const playerSpec = getRacerConfig(this.selectedRacer).specId;
      this.sim.reseed(this.seed);
      this.sim.loadTrack(getTrackConfig(this.selectedTrack));
      this.sim.setupRace(playerSpec, RacePhase.Countdown);
      // Rebuild racer views so player & AI match chosen racer selection cleanly.
      for (const rv of this.racerViews) {
        this.scene.remove(rv.root);
        disposeObject3D(rv.root);
      }
      this.racerViews = await Promise.all(
        this.sim.getRacers().map((r) => RacerView.create(getRacerBySpecId(r.specId), this.assets)),
      );
      for (const rv of this.racerViews) this.scene.add(rv.root);
    }
    this.vfx.clear();
    const track = getTrackConfig(this.selectedTrack);
    this.scene.fog = new THREE.Fog(track.palette.fogColor, track.palette.fogNear, track.palette.fogFar);
    this.scene.background = new THREE.Color(track.palette.skyHorizon);
    this.setMode('countdown');
    this.syncRacerViews();
    const player = this.sim?.getPlayer();
    if (player) this.cameraRig.snapToRacer(this.camera, player);
    this.hud.showBanner('GET READY', track.accentColor, 0.9);
  }

  private togglePause(): void {
    if (this.mode === 'racing' || this.mode === 'countdown') {
      this.setMode('paused');
    } else if (this.mode === 'paused') {
      this.setMode(this.sim?.getPhase() === RacePhase.Countdown ? 'countdown' : 'racing');
    }
  }

  private toggleMute(): void {
    this.audio.unlock();
    const next = !this.audio.isMuted();
    this.audio.setMuted(next);
    this.hud.setMuted(next);
  }

  private syncRacerViews(): void {
    if (!this.sim) return;
    const racers = this.sim.getRacers();
    const intent = this.input.getIntent();
    for (let i = 0; i < racers.length && i < this.racerViews.length; i++) {
      const r = racers[i];
      this.racerViews[i].sync(r, this.elapsed, r.isPlayer && intent.brake > 0);
    }
  }

  private handleEvents(events: readonly import('../config/types').SimEventSnapshot[]): void {
    if (!this.sim) return;
    const racers = this.sim.getRacers();
    const player = this.sim.getPlayer();

    for (const ev of events) {
      const isPlayerEv = player && ev.racerIdx === player.id;
      const actor = racers[ev.racerIdx];
      const specColor = actor ? getRacerBySpecId(actor.specId).accentHex : 0x00f0ff;

      switch (ev.kind) {
        case SimEventKind.CountdownTick: {
          if (ev.tier > 0) {
            this.audio.playCountdown(ev.tier);
            this.hud.showBanner(String(ev.tier), ev.tier === 1 ? '#48ffcb' : '#ffae2b', 0.85);
            if (this.trackScene) {
              this.trackScene.startLights.forEach((m, idx) => {
                m.color.setHex(idx < 4 - ev.tier ? 0xff2b3c : 0x202634).multiplyScalar(idx < 4 - ev.tier ? 2.4 : 1);
              });
            }
          } else {
            this.audio.playCountdown(0);
            this.hud.showBanner('GO!', '#48ffcb', 0.9);
            this.setMode('racing');
            if (this.trackScene) {
              for (const m of this.trackScene.startLights) m.color.setHex(0x28ff88).multiplyScalar(2.6);
            }
            this.cameraRig.punchFov(5);
          }
          break;
        }
        case SimEventKind.BoostPad: {
          this.vfx.spawnShockwave(ev.x, ev.y, ev.z, 0x00f0ff, 9, 0.35);
          if (isPlayerEv) {
            this.audio.playBoost(2);
            this.cameraRig.punchFov(7);
            this.cameraRig.addTrauma(0.2);
            this.boostVisual = 1.0;
          }
          break;
        }
        case SimEventKind.DriftTierUp: {
          if (isPlayerEv) this.audio.playDriftTierUp(ev.tier);
          break;
        }
        case SimEventKind.DriftRelease: {
          const col = ev.tier === 3 ? 0xd966ff : ev.tier === 2 ? 0xffae2b : 0x00f0ff;
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, 12 + ev.tier * 6, col, 12, 2.6);
          if (isPlayerEv) {
            this.audio.playBoost(ev.tier);
            this.cameraRig.punchFov(4 + ev.tier * 2.2);
            this.cameraRig.addTrauma(0.14 + ev.tier * 0.05);
            this.boostVisual = Math.min(1, 0.45 + ev.tier * 0.22);
          }
          break;
        }
        case SimEventKind.AbilityFire: {
          this.vfx.spawnShockwave(ev.x, ev.y, ev.z, specColor, ev.tier === 3 ? 24 : 18, 0.55);
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, 26, specColor, 16, 2.8);
          if (isPlayerEv) {
            const cfg = getRacerBySpecId(ev.tier);
            this.audio.playAbility(ev.tier);
            this.hud.showBanner(`${cfg.ability.name}!`, cfg.ability.color, 1.15);
            this.cameraRig.punchFov(ev.tier === 1 ? 12 : 9);
            this.cameraRig.addTrauma(ev.tier === 3 ? 0.65 : 0.35);
            this.screenFlash = ev.tier === 3 || ev.tier === 1 ? 0.36 : 0.16;
            this.boostVisual = 1.0;
            if (ev.tier === 3) {
              this.hitstopRemaining = 0.065;
              this.timeScale = 0.06;
              this.audio.setDuck(0.55);
            }
          }
          break;
        }
        case SimEventKind.ShockHit:
        case SimEventKind.CryoHit: {
          const col = ev.kind === SimEventKind.CryoHit ? 0x48ffcb : 0xff8a3d;
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, 20, col, 14, 2.7);
          break;
        }
        case SimEventKind.WallHit: {
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, 10, 0xffd166, 9, 2.4);
          if (isPlayerEv) {
            this.audio.playImpact(ev.magnitude * 0.7);
            this.cameraRig.addTrauma(0.24 * ev.magnitude);
          }
          break;
        }
        case SimEventKind.CarHit: {
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, 14, 0xffaa33, 12, 2.5);
          if (player && (ev.racerIdx === player.id || ev.otherIdx === player.id)) {
            this.audio.playImpact(ev.magnitude);
            this.cameraRig.addTrauma(0.32 * ev.magnitude);
            if (ev.magnitude > 0.72) {
              this.hitstopRemaining = 0.045;
              this.timeScale = 0.08;
            }
          }
          break;
        }
        case SimEventKind.Pickup: {
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, 14, 0x00f0ff, 10, 2.6);
          if (isPlayerEv) {
            this.audio.playPickup();
            this.cameraRig.addTrauma(0.1);
            this.cameraRig.punchFov(3);
          }
          break;
        }
        case SimEventKind.LapComplete: {
          if (isPlayerEv) {
            const finalLap = ev.tier >= getTrackConfig(this.selectedTrack).laps;
            this.audio.playLapComplete(finalLap);
            this.hud.showBanner(finalLap ? 'FINAL LAP!' : `LAP ${ev.tier}`, finalLap ? '#ffae2b' : '#00f0ff', 1.4);
          }
          break;
        }
        case SimEventKind.RaceFinish: {
          if (isPlayerEv && player) {
            this.audio.playFinish(ev.tier);
            this.hud.showResults(player, getTrackConfig(this.selectedTrack).name);
            this.setMode('finished');
          }
          break;
        }
      }
    }
  }

  private readonly update = (deltaSeconds: number, _elapsedSeconds: number) => {
    this.frameCount++;
    const dt = this.screenshotPaused ? 0 : Math.min(deltaSeconds, 0.05);
    this.elapsed += dt;

    // Hitstop runs in real delta so visual freeze stays crisp.
    if (this.hitstopRemaining > 0 && !this.screenshotPaused) {
      this.hitstopRemaining -= dt;
      if (this.hitstopRemaining <= 0) {
        this.timeScale = 1;
        this.audio.setDuck(1.0);
      }
    }

    const simDt = dt * this.timeScale;

    if (this.trackScene) {
      this.trackScene.skyMaterial.uniforms.uTime.value = this.elapsed;
      if (this.trackScene.waterMaterial) {
        this.trackScene.waterMaterial.uniforms.uTime.value = this.elapsed;
      }
      // Animate floating energy orbs & hide respawning orbs.
      const timers = this.sim?.getOrbRespawnTimers();
      this.trackScene.orbMeshes.forEach((orb, idx) => {
        const active = !timers || (timers[idx] ?? 0) <= 0.01;
        orb.visible = active;
        if (active) {
          orb.position.y = (orb.userData.baseY as number) + Math.sin(this.elapsed * 3.0 + idx) * 0.35;
          orb.rotation.y = this.elapsed * 2.2 + idx * 0.6;
        }
      });
    }

    if (this.mode === 'garage') {
      if (this.garageCar) {
        this.garageCar.root.rotation.y = this.elapsed * 0.35 + 0.55;
        this.garageCar.idleTurntable(this.elapsed);
      }
      this.cameraRig.updateOrbit(this.camera, new THREE.Vector3(0, 0.5, 0), 0.15, 7.6, 2.8, 42);
      this.renderer.setPostEffects(0, 0, this.elapsed, 0x00f0ff);
      this.audio.updateContinuous(0, false, false, false);
      this.updateDiagnostics();
      return;
    }

    if (!this.sim) return;

    const player = this.sim.getPlayer();

    if ((this.mode === 'countdown' || this.mode === 'racing') && !this.screenshotPaused) {
      this.sim.setInput(this.input.getIntent());
      this.accumulator += simDt;
      while (this.accumulator >= FIXED_DT) {
        const events = this.sim.step(FIXED_DT);
        if (events.length > 0) this.handleEvents(events);
        this.accumulator -= FIXED_DT;
      }
      this.syncRacerViews();
      const racers = this.sim.getRacers();
      for (const r of racers) {
        if (this.mode === 'racing') this.vfx.emitDriftTrail(r);
      }
      const pNow = this.sim.getPlayer();
      if (pNow) {
        this.anchorVec.set(pNow.x, pNow.y, pNow.z);
        this.vfx.update(dt, this.anchorVec);
        this.cameraRig.updateRace(dt, this.camera, pNow);
        const boosting = pNow.boostTimer > 0 || pNow.abilityActiveTimer > 0;
        this.boostVisual *= Math.exp(-dt * 2.4);
        if (boosting) this.boostVisual = Math.max(this.boostVisual, 0.65);
        this.audio.updateContinuous(pNow.speed, pNow.driftDir !== 0, boosting, this.mode === 'racing');
      }
      this.hud.updateRace(dt, racers, this.sim.getRaceTime(), getTrackConfig(this.selectedTrack).laps);
    } else if (this.mode === 'title' || this.mode === 'tracks') {
      if (player) {
        this.cameraRig.updateShowcaseSweep(this.camera, player, this.elapsed);
      }
      this.audio.updateContinuous(0, false, false, false);
      this.vfx.update(dt);
    } else if (this.mode === 'finished') {
      if (player) {
        this.cameraRig.updateShowcaseSweep(this.camera, player, this.elapsed);
      }
      this.audio.updateContinuous(0, false, false, false);
      this.vfx.update(dt);
    }

    this.screenFlash *= Math.exp(-dt * 8.5);
    const pCol = player ? getRacerBySpecId(player.specId).accentHex : 0x00f0ff;
    this.renderer.setPostEffects(
      this.reducedMotion ? 0 : this.boostVisual,
      this.reducedMotion ? 0 : this.screenFlash,
      this.elapsed,
      pCol,
    );
    this.updateDiagnostics();
  };

  private readonly render = () => {
    this.renderer.render();
  };

  private readonly handleResize = () => {
    const w = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.resize(w, h);
  };

  private updateDiagnostics(): void {
    const player = this.sim?.getPlayer();
    const info = this.renderer.instance.info;
    window.__THREE_GAME_DIAGNOSTICS__ = {
      frame: this.frameCount,
      elapsed: this.elapsed,
      score: player ? Math.floor(player.driftScore) : 0,
      targetScore: 3000,
      complete: this.mode === 'finished',
      player: {
        position: player
          ? { x: Number(player.x.toFixed(2)), y: Number(player.y.toFixed(2)), z: Number(player.z.toFixed(2)) }
          : { x: 0, y: 0, z: 0 },
        speed: player ? Number(player.speed.toFixed(2)) : 0,
      },
      renderer: {
        calls: info.render.calls,
        triangles: info.render.triangles,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
      },
      canvas: {
        clientWidth: this.canvas.clientWidth,
        clientHeight: this.canvas.clientHeight,
        width: this.canvas.width,
        height: this.canvas.height,
        dpr: this.renderer.instance.getPixelRatio(),
      },
    };
  }

  private installTestHooks(): void {
    window.__THREE_GAME_TEST_HOOKS__ = {
      seed: (value: number) => {
        this.seed = value >>> 0;
        this.sim?.reseed(this.seed);
      },
      setState: async (name: string) => {
        // Wait for initial async WASM load if invoked immediately on boot.
        for (let i = 0; i < 60 && !this.sim; i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
        if (name === 'title') {
          await this.openTitle();
          return { state: name };
        }
        if (name === 'garage') {
          await this.openGarage();
          return { state: name };
        }
        if (name === 'tracks') {
          this.setMode('tracks');
          return { state: name };
        }
        if (name === 'race-solaris' || name === 'race-alpine' || name === 'race-neon') {
          const trackMap: Record<string, TrackId> = {
            'race-solaris': 'solaris-bay',
            'race-alpine': 'alpine-ridge',
            'race-neon': 'neon-docks',
          };
          this.selectedTrack = trackMap[name];
          this.hud.syncSelections(this.selectedRacer, this.selectedTrack);
          await this.loadWorld(this.selectedTrack, RacePhase.Racing);
          this.setMode('racing');
          if (this.sim) {
            // Put racers mid-action approaching a scenic apex with active speed & drift charge!
            this.sim.placeRacerAtS(0, 0.24, -0.25, 36);
            this.sim.placeRacerAtS(1, 0.23, 0.25, 35);
            this.sim.placeRacerAtS(2, 0.215, -0.15, 37);
            this.sim.placeRacerAtS(3, 0.2, 0.1, 39);
            this.sim.forcePlayerAbilityCharge(1.0);
            this.sim.setInput({ throttle: 1, brake: 0, steer: 0, drift: false, ability: false });
            for (let i = 0; i < 12; i++) this.sim.step(FIXED_DT);
            this.syncRacerViews();
            const p = this.sim.getPlayer();
            if (p) {
              this.cameraRig.snapToRacer(this.camera, p);
              this.hud.updateRace(0.016, this.sim.getRacers(), 18.42, 3);
            }
          }
          return { state: name };
        }
        if (name === 'results') {
          if (!this.trackScene) await this.loadWorld(this.selectedTrack, RacePhase.Racing);
          this.setMode('finished');
          const p = this.sim?.getPlayer();
          if (p) {
            this.hud.showResults(
              { ...p, rank: 1, finishTime: 84.37, bestLapTime: 26.82, driftScore: 4250 },
              getTrackConfig(this.selectedTrack).name,
            );
          }
          return { state: name };
        }
        throw new Error(`Unknown test hook state: ${name}`);
      },
      setPausedForScreenshot: (paused: boolean) => {
        this.screenshotPaused = paused;
      },
      setReducedMotion: (enabled: boolean) => {
        this.reducedMotion = enabled;
        this.vfx.setReducedMotion(enabled);
        this.cameraRig.setReducedMotion(enabled);
      },
      hideDebugUi: (_hidden: boolean) => {
        // No persistent debug GUI visible in production UI.
      },
    };
  }

  dispose(): void {
    this.loop.stop();
    this.resizeObserver.disconnect();
    window.removeEventListener('resize', this.handleResize);
    this.input.dispose();
    this.audio.dispose();
    this.assets.dispose();
    this.renderer.dispose();
  }
}
