import * as THREE from 'three';
import { createSeededRandom } from '../utils/random';
import type { RacerSnapshot } from '../config/types';

interface SparkParticle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  scale: number;
  color: THREE.Color;
}

interface ShockwaveRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  life: number;
  maxLife: number;
  maxScale: number;
}

interface SmokePuff {
  sprite: THREE.Sprite;
  active: boolean;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  baseScale: number;
}

/**
 * Zero-allocation layered AAA VFX engine following `threejs-aaa-vfx-builder`:
 * - Instanced spark pool (drift tiers Cyan/Amber/Violet, wall scrapes, car collisions)
 * - Kenney `smoke.png` tire drift smoke pool
 * - Distinct expanding shockwave ground rings & crystalline shard bursts
 * - Biome atmospheric weather motes (breeze / snow / mist)
 * - Single pooled dynamic PointLight for impact flashes (intensity 0 at rest)
 */
export class VfxSystem {
  readonly root = new THREE.Group();

  private readonly rng = createSeededRandom(9001);
  private readonly sparks: SparkParticle[] = [];
  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();
  private readonly zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

  private readonly shockwaves: ShockwaveRing[] = [];
  private readonly smokes: SmokePuff[] = [];
  private readonly smokeTex: THREE.Texture;

  private readonly weatherPoints: THREE.Points;
  private readonly weatherVel = new Float32Array(220);

  private readonly flashLight: THREE.PointLight;
  private flashLife = 0;

  private reducedMotion = false;
  private readonly MAX_SPARKS = 180;
  private readonly MAX_SMOKE = 48;

  constructor(smokeTex: THREE.Texture) {
    this.smokeTex = smokeTex;

    // 1. Instanced Sparks (elongated diamonds, HDR bloom-ready).
    const sparkGeo = new THREE.BoxGeometry(0.16, 0.16, 0.92);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, this.MAX_SPARKS);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.MAX_SPARKS; i++) {
      this.sparks.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.4,
        scale: 1,
        color: new THREE.Color(1, 1, 1),
      });
      this.sparkMesh.setMatrixAt(i, this.zeroMat);
      this.sparkMesh.setColorAt(i, new THREE.Color(1, 1, 1));
    }
    this.root.add(this.sparkMesh);

    // 2. Pooled Tire Smoke Sprites using Kenney `smoke.png`.
    for (let i = 0; i < this.MAX_SMOKE; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.smokeTex,
        color: 0xdfe6f2,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.root.add(sprite);
      this.smokes.push({
        sprite,
        active: false,
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.65,
        baseScale: 1.5,
      });
    }

    // 3. Expanding Geometric Shockwave Rings (faceted octagons for crisp non-blobby silhouettes).
    const ringGeo = new THREE.RingGeometry(0.72, 1.0, 12);
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(0x00f0ff).multiplyScalar(2.2),
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      this.root.add(mesh);
      this.shockwaves.push({
        mesh,
        mat,
        active: false,
        life: 0,
        maxLife: 0.6,
        maxScale: 18,
      });
    }

    // 4. Atmospheric Weather Motes (snow / breeze / mist).
    const count = 220;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (this.rng() - 0.5) * 90;
      positions[i * 3 + 1] = this.rng() * 28;
      positions[i * 3 + 2] = (this.rng() - 0.5) * 90;
      this.weatherVel[i] = 2.0 + this.rng() * 4.5;
    }
    const wGeo = new THREE.BufferGeometry();
    wGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.weatherPoints = new THREE.Points(
      wGeo,
      new THREE.PointsMaterial({
        color: 0xffffff,
        size: 0.55,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      }),
    );
    this.weatherPoints.frustumCulled = false;
    this.root.add(this.weatherPoints);

    // 5. Single pooled dynamic PointLight for impacts/abilities.
    this.flashLight = new THREE.PointLight(0x00f0ff, 0, 26, 2);
    this.root.add(this.flashLight);
  }

  setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    this.weatherPoints.visible = !enabled;
  }

  configureWeather(mode: 'breeze' | 'snow' | 'mist'): void {
    const mat = this.weatherPoints.material as THREE.PointsMaterial;
    if (mode === 'snow') {
      mat.color.setHex(0xeef6ff);
      mat.size = 0.72;
      mat.opacity = 0.68;
    } else if (mode === 'mist') {
      mat.color.setHex(0x6bdcff);
      mat.size = 0.58;
      mat.opacity = 0.36;
    } else {
      mat.color.setHex(0xffe7bd);
      mat.size = 0.42;
      mat.opacity = 0.34;
    }
  }

  spawnSparks(
    x: number,
    y: number,
    z: number,
    count: number,
    colorHex: number,
    speed = 11,
    hdrBoost = 2.2,
  ): void {
    const col = new THREE.Color(colorHex).multiplyScalar(hdrBoost);
    let spawned = 0;
    for (let i = 0; i < this.MAX_SPARKS && spawned < count; i++) {
      const p = this.sparks[i];
      if (p.active) continue;
      p.active = true;
      p.pos.set(x, y, z);
      const ang = this.rng() * Math.PI * 2;
      const spd = speed * (0.45 + this.rng() * 0.8);
      p.vel.set(Math.cos(ang) * spd, 2.2 + this.rng() * speed * 0.65, Math.sin(ang) * spd);
      p.life = 0;
      p.maxLife = 0.25 + this.rng() * 0.32;
      p.scale = 0.7 + this.rng() * 0.9;
      p.color.copy(col);
      this.sparkMesh.setColorAt(i, p.color);
      spawned++;
    }
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
  }

  spawnSmoke(x: number, y: number, z: number, colorHex = 0xdde5ef, scale = 1.65): void {
    for (let i = 0; i < this.MAX_SMOKE; i++) {
      const s = this.smokes[i];
      if (s.active) continue;
      s.active = true;
      s.sprite.visible = true;
      s.sprite.position.set(x + (this.rng() - 0.5) * 0.6, y + 0.35, z + (this.rng() - 0.5) * 0.6);
      s.vel.set((this.rng() - 0.5) * 1.4, 1.3 + this.rng() * 1.2, (this.rng() - 0.5) * 1.4);
      s.life = 0;
      s.maxLife = 0.45 + this.rng() * 0.35;
      s.baseScale = scale * (0.8 + this.rng() * 0.45);
      const mat = s.sprite.material as THREE.SpriteMaterial;
      mat.color.setHex(colorHex);
      mat.opacity = 0.42;
      return;
    }
  }

  spawnShockwave(x: number, y: number, z: number, colorHex: number, maxScale = 22, duration = 0.55): void {
    for (const sw of this.shockwaves) {
      if (sw.active) continue;
      sw.active = true;
      sw.life = 0;
      sw.maxLife = duration;
      sw.maxScale = maxScale;
      sw.mesh.position.set(x, y + 0.35, z);
      sw.mesh.scale.setScalar(1.2);
      sw.mesh.visible = true;
      sw.mat.color.setHex(colorHex).multiplyScalar(2.6);
      sw.mat.opacity = 0.92;
      this.flashLight.color.setHex(colorHex);
      this.flashLight.position.set(x, y + 2.2, z);
      this.flashLight.intensity = 18;
      this.flashLife = 0.35;
      return;
    }
  }

  emitDriftTrail(racer: RacerSnapshot): void {
    if (racer.driftDir === 0 && !racer.onOffroad) return;
    const sinY = Math.sin(racer.yaw);
    const cosY = Math.cos(racer.yaw);
    const rx = -cosY;
    const rz = sinY;
    for (const side of [-1, 1]) {
      const wx = racer.x - sinY * 1.5 + rx * side * 0.95;
      const wz = racer.z - cosY * 1.5 + rz * side * 0.95;
      if (this.rng() < 0.55) {
        const smokeCol = racer.onOffroad ? 0xd9c29c : racer.abilityActiveTimer > 0 && racer.specId === 2 ? 0x8ef7ff : 0xdfe6f2;
        this.spawnSmoke(wx, racer.y, wz, smokeCol, racer.onOffroad ? 1.9 : 1.45);
      }
      if (racer.driftTier > 0 && this.rng() < 0.7) {
        const sparkCol = racer.driftTier === 3 ? 0xd84dff : racer.driftTier === 2 ? 0xffa62b : 0x00f0ff;
        this.spawnSparks(wx, racer.y + 0.2, wz, 1, sparkCol, 6.5, 2.5);
      }
    }
  }

  update(dt: number, anchor?: THREE.Vector3): void {
    // Update sparks.
    let sparkDirty = false;
    for (let i = 0; i < this.MAX_SPARKS; i++) {
      const p = this.sparks[i];
      if (!p.active) continue;
      sparkDirty = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.sparkMesh.setMatrixAt(i, this.zeroMat);
        continue;
      }
      p.vel.y -= 18 * dt;
      p.pos.addScaledVector(p.vel, dt);
      const t = 1 - p.life / p.maxLife;
      this.dummy.position.copy(p.pos);
      this.dummy.lookAt(p.pos.x + p.vel.x, p.pos.y + p.vel.y, p.pos.z + p.vel.z);
      this.dummy.scale.set(p.scale * t, p.scale * t, p.scale * (0.6 + t * 1.4));
      this.dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (sparkDirty) this.sparkMesh.instanceMatrix.needsUpdate = true;

    // Update smoke puffs.
    for (const s of this.smokes) {
      if (!s.active) continue;
      s.life += dt;
      if (s.life >= s.maxLife) {
        s.active = false;
        s.sprite.visible = false;
        continue;
      }
      const k = s.life / s.maxLife;
      s.sprite.position.addScaledVector(s.vel, dt);
      s.sprite.scale.setScalar(s.baseScale * (0.85 + k * 1.55));
      (s.sprite.material as THREE.SpriteMaterial).opacity = 0.42 * (1 - k);
    }

    // Update shockwaves.
    for (const sw of this.shockwaves) {
      if (!sw.active) continue;
      sw.life += dt;
      if (sw.life >= sw.maxLife) {
        sw.active = false;
        sw.mesh.visible = false;
        continue;
      }
      const k = sw.life / sw.maxLife;
      const ease = 1 - Math.pow(1 - k, 3);
      sw.mesh.scale.setScalar(1.2 + ease * sw.maxScale);
      sw.mat.opacity = 0.92 * (1 - k);
    }

    // Update pooled flash PointLight.
    if (this.flashLife > 0) {
      this.flashLife -= dt;
      this.flashLight.intensity = Math.max(0, (this.flashLife / 0.35) * 18);
    } else {
      this.flashLight.intensity = 0;
    }

    // Weather motes anchored around the active player car.
    if (!this.reducedMotion && anchor) {
      const attr = this.weatherPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < this.weatherVel.length; i++) {
        arr[i * 3 + 1] -= this.weatherVel[i] * dt;
        if (arr[i * 3 + 1] < -2) {
          arr[i * 3 + 1] = 24;
          arr[i * 3] = (this.rng() - 0.5) * 90;
          arr[i * 3 + 2] = (this.rng() - 0.5) * 90;
        }
      }
      attr.needsUpdate = true;
      this.weatherPoints.position.set(anchor.x, anchor.y, anchor.z);
    }
  }

  clear(): void {
    for (let i = 0; i < this.MAX_SPARKS; i++) {
      this.sparks[i].active = false;
      this.sparkMesh.setMatrixAt(i, this.zeroMat);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    for (const s of this.smokes) {
      s.active = false;
      s.sprite.visible = false;
    }
    for (const sw of this.shockwaves) {
      sw.active = false;
      sw.mesh.visible = false;
    }
    this.flashLife = 0;
    this.flashLight.intensity = 0;
  }
}
