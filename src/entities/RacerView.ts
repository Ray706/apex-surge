import * as THREE from 'three';
import type { RacerConfig, RacerSnapshot } from '../config/types';
import type { AssetManager } from '../systems/AssetManager';
import { createContactShadowTexture } from '../systems/ProceduralMaterials';

let sharedShadowTex: THREE.CanvasTexture | null = null;

function getShadowTex(): THREE.CanvasTexture {
  if (!sharedShadowTex) {
    sharedShadowTex = createContactShadowTexture();
  }
  return sharedShadowTex;
}

/**
 * 3D visual rig wrapping a Kenney CC0 vehicle GLB with spinning/steering wheels,
 * chassis suspension tilt, exhaust boost cones, brake lights, underglow, and ability auras.
 */
export class RacerView {
  readonly root = new THREE.Group();
  readonly chassisGroup = new THREE.Group();
  readonly config: RacerConfig;

  private readonly frontWheels: THREE.Object3D[] = [];
  private readonly backWheels: THREE.Object3D[] = [];
  private readonly wheelPivots: THREE.Group[] = [];
  private readonly exhaustFlames: THREE.Mesh[] = [];
  private readonly brakeLights: THREE.Mesh[] = [];
  private readonly underglowMat: THREE.MeshBasicMaterial;
  private readonly flameMat: THREE.MeshBasicMaterial;
  private readonly auraMesh: THREE.Mesh;
  private readonly auraMat: THREE.MeshBasicMaterial;
  private readonly cryoRing: THREE.Mesh;
  private readonly bodyMaterials: THREE.MeshPhysicalMaterial[] = [];

  private lastSpin = 0;

  private constructor(config: RacerConfig, model: THREE.Group) {
    this.config = config;
    this.root.add(this.chassisGroup);

    model.scale.setScalar(config.modelScale);
    model.rotation.y = config.modelYawOffset;

    // Ground the model cleanly at y = 0.
    model.updateMatrixWorld(true);
    const bbox = new THREE.Box3().setFromObject(model);
    model.position.y -= bbox.min.y;
    const size = new THREE.Vector3();
    bbox.getSize(size);

    model.traverse((obj) => {
      const lower = obj.name.toLowerCase();
      if (lower.includes('wheel-front') && !this.frontWheels.includes(obj)) {
        this.frontWheels.push(obj);
      } else if (lower.includes('wheel-back') && !this.backWheels.includes(obj)) {
        this.backWheels.push(obj);
      }
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshPhysicalMaterial) {
            this.bodyMaterials.push(m);
          }
        }
      }
    });

    // Reparent front wheels into steering pivots so spin & yaw never gimbal-lock.
    for (const fw of this.frontWheels) {
      const parent = fw.parent;
      if (!parent) continue;
      const pivot = new THREE.Group();
      pivot.position.copy(fw.position);
      pivot.rotation.order = 'YXZ';
      parent.add(pivot);
      parent.remove(fw);
      fw.position.set(0, 0, 0);
      pivot.add(fw);
      this.wheelPivots.push(pivot);
    }

    this.chassisGroup.add(model);

    // Grounded contact shadow card.
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(size.x * 1.18, size.z * 1.24),
      new THREE.MeshBasicMaterial({
        map: getShadowTex(),
        transparent: true,
        depthWrite: false,
        opacity: 0.72,
      }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.04;
    this.root.add(shadow);

    // Accent underglow strip beneath chassis.
    this.underglowMat = new THREE.MeshBasicMaterial({
      color: config.accentHex,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const underglow = new THREE.Mesh(
      new THREE.PlaneGeometry(size.x * 0.85, size.z * 0.88),
      this.underglowMat,
    );
    underglow.rotation.x = -Math.PI / 2;
    underglow.position.y = 0.09;
    this.chassisGroup.add(underglow);

    // Twin HDR brake lights at rear.
    const brakeMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.4, 0.16, 0.16),
      toneMapped: false,
    });
    const tailZ = -size.z * 0.46;
    const tailY = Math.max(0.62, size.y * 0.42);
    for (const side of [-1, 1]) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.1), brakeMat);
      lamp.position.set(side * size.x * 0.28, tailY, tailZ);
      this.chassisGroup.add(lamp);
      this.brakeLights.push(lamp);
    }

    // Twin conical exhaust boost flames.
    this.flameMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(config.accentHex).multiplyScalar(2.6),
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const coneGeo = new THREE.ConeGeometry(0.24, 1.55, 8);
    coneGeo.rotateX(-Math.PI / 2);
    coneGeo.translate(0, 0, -0.78);
    for (const side of [-1, 1]) {
      const flame = new THREE.Mesh(coneGeo, this.flameMat);
      flame.position.set(side * size.x * 0.19, 0.44, tailZ - 0.04);
      this.chassisGroup.add(flame);
      this.exhaustFlames.push(flame);
    }

    // Slipstream / ability shell (distinct longitudinal tapered hull, NOT a torus).
    this.auraMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(config.accentHex).multiplyScalar(2.0),
      transparent: true,
      opacity: 0.0,
      wireframe: false,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const auraGeo = new THREE.ConeGeometry(size.x * 0.88, size.z * 1.45, 6, 1, true);
    auraGeo.rotateX(Math.PI / 2);
    this.auraMesh = new THREE.Mesh(auraGeo, this.auraMat);
    this.auraMesh.position.set(0, size.y * 0.48, -0.15);
    this.auraMesh.visible = false;
    this.chassisGroup.add(this.auraMesh);

    // Cryo / frost indicator ground hex ring (shown when Cryo Drift active or slowed).
    this.cryoRing = new THREE.Mesh(
      new THREE.RingGeometry(size.x * 0.78, size.x * 1.05, 6),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(0.45, 2.2, 2.0),
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.cryoRing.rotation.x = -Math.PI / 2;
    this.cryoRing.position.y = 0.12;
    this.cryoRing.visible = false;
    this.root.add(this.cryoRing);
  }

  static async create(config: RacerConfig, assets: AssetManager): Promise<RacerView> {
    const model = await assets.instantiateModel(config.modelUrl, true);
    return new RacerView(config, model);
  }

  sync(state: RacerSnapshot, elapsed: number, isBraking = false): void {
    this.root.position.set(state.x, state.y, state.z);
    this.root.rotation.order = 'YXZ';
    this.root.rotation.y = state.yaw;

    this.chassisGroup.rotation.order = 'YXZ';
    this.chassisGroup.rotation.x = state.pitch;
    this.chassisGroup.rotation.z = state.roll;

    // Spin wheels smoothly by delta.
    const dSpin = state.wheelSpin - this.lastSpin;
    this.lastSpin = state.wheelSpin;
    for (const w of this.backWheels) {
      w.rotation.x += dSpin;
    }
    for (const w of this.frontWheels) {
      w.rotation.x += dSpin;
    }
    for (const pivot of this.wheelPivots) {
      pivot.rotation.y = -state.steerVisual * 0.44;
    }

    // Brake light pulse when decelerating.
    for (const lamp of this.brakeLights) {
      const m = lamp.material as THREE.MeshBasicMaterial;
      const intensity = isBraking || state.driftDir !== 0 ? 3.2 : 0.7;
      m.color.setRGB(intensity, 0.08 * intensity, 0.08 * intensity);
    }

    // Exhaust flames scale dynamically with boost / overdrive / drift tier.
    const boosting = state.boostTimer > 0 || state.abilityActiveTimer > 0;
    const flameLevel = boosting ? 1.0 : Math.min(0.42, Math.abs(state.speed) / 48 * 0.25);
    this.flameMat.opacity = boosting ? 0.88 : flameLevel * 0.4;
    if (state.driftTier === 3) {
      this.flameMat.color.setRGB(2.6, 0.65, 3.2);
    } else if (state.driftTier === 2) {
      this.flameMat.color.setRGB(3.1, 1.5, 0.3);
    } else if (boosting) {
      const c = new THREE.Color(this.config.accentHex).multiplyScalar(2.6);
      this.flameMat.color.copy(c);
    }
    const flicker = 0.82 + Math.sin(elapsed * 48 + state.id * 7) * 0.22;
    for (const flame of this.exhaustFlames) {
      flame.visible = boosting || Math.abs(state.speed) > 10;
      flame.scale.set(
        boosting ? 1.25 : 0.7,
        boosting ? 1.25 : 0.7,
        (boosting ? 1.65 : 0.55) * flicker,
      );
    }

    // Underglow pulse during drift or ability.
    this.underglowMat.opacity = state.abilityActiveTimer > 0 ? 0.75 : state.driftTier > 0 ? 0.55 : 0.24;

    // Ability shell & cryo frost indicator.
    const abilityActive = state.abilityActiveTimer > 0;
    this.auraMesh.visible = abilityActive && (this.config.specId === 0 || this.config.specId === 3);
    if (this.auraMesh.visible) {
      this.auraMat.opacity = 0.24 + Math.sin(elapsed * 20) * 0.08;
      this.auraMesh.rotation.z = elapsed * 2.5;
    }

    this.cryoRing.visible =
      (abilityActive && this.config.specId === 2) || state.slowTimer > 0;
    if (this.cryoRing.visible) {
      const s = state.slowTimer > 0 ? 1.0 : 2.1 + Math.sin(elapsed * 8) * 0.2;
      this.cryoRing.scale.setScalar(s);
      this.cryoRing.rotation.z = elapsed * 1.4;
    }

    // Ghost phase opacity during Spectre X Phase Blink + frost tint if slowed.
    const isGhost = state.ghostTimer > 0;
    const isSlowed = state.slowTimer > 0;
    for (const mat of this.bodyMaterials) {
      if (isGhost) {
        mat.transparent = true;
        mat.opacity = 0.38 + Math.sin(elapsed * 24) * 0.1;
        mat.emissive.setHex(0x8833ff);
        mat.emissiveIntensity = 0.85;
      } else if (isSlowed) {
        mat.transparent = false;
        mat.opacity = 1.0;
        mat.emissive.setHex(0x28c7ff);
        mat.emissiveIntensity = 0.45;
      } else {
        mat.transparent = false;
        mat.opacity = 1.0;
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
    }
  }

  /**
   * Used on the 3D garage turntable so the showcase vehicle gleams with gentle engine idle.
   */
  idleTurntable(elapsed: number): void {
    this.chassisGroup.position.y = Math.sin(elapsed * 3.5) * 0.025;
    this.underglowMat.opacity = 0.46 + Math.sin(elapsed * 2.4) * 0.14;
    this.flameMat.opacity = 0.3;
    for (const f of this.exhaustFlames) {
      f.visible = true;
      f.scale.set(0.65, 0.65, 0.45 + Math.sin(elapsed * 20) * 0.1);
    }
  }
}
