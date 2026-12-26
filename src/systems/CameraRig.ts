import * as THREE from 'three';
import type { RacerSnapshot } from '../config/types';

function pseudoNoise(t: number, seed: number): number {
  const x = Math.sin(t * 12.9898 + seed * 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

/**
 * Expressive motorsport camera rig with:
 * - Lagged dynamic chase follow + drift side-swing + speed/boost FOV punch
 * - Trauma^2 deterministic screenshake
 * - Smooth garage turntable orbit & title circuit flyby modes
 */
export class CameraRig {
  private readonly currentPos = new THREE.Vector3(0, 8, -14);
  private readonly currentLook = new THREE.Vector3(0, 2, 10);
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredLook = new THREE.Vector3();
  private trauma = 0;
  private shakeTime = 0;
  private baseFov = 58;
  private fovPunch = 0;
  private reducedMotion = false;

  setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    if (enabled) {
      this.trauma = 0;
      this.fovPunch = 0;
    }
  }

  addTrauma(amount: number): void {
    if (this.reducedMotion) return;
    this.trauma = Math.min(1, this.trauma + amount);
  }

  punchFov(degrees: number): void {
    if (this.reducedMotion) return;
    this.fovPunch = Math.min(14, this.fovPunch + degrees);
  }

  snapToRacer(camera: THREE.PerspectiveCamera, racer: RacerSnapshot): void {
    const fx = Math.sin(racer.yaw);
    const fz = Math.cos(racer.yaw);
    this.currentPos.set(racer.x - fx * 11.2, racer.y + 4.8, racer.z - fz * 11.2);
    this.currentLook.set(racer.x + fx * 12.0, racer.y + 1.6, racer.z + fz * 12.0);
    camera.position.copy(this.currentPos);
    camera.lookAt(this.currentLook);
  }

  updateRace(
    dt: number,
    camera: THREE.PerspectiveCamera,
    racer: RacerSnapshot,
  ): void {
    const fx = Math.sin(racer.yaw);
    const fz = Math.cos(racer.yaw);
    const rx = -fz;
    const rz = fx;

    const speedRatio = Math.min(1.2, Math.abs(racer.speed) / 46);
    const followDist = 9.4 + speedRatio * 2.8 + (racer.boostTimer > 0 ? 1.4 : 0);
    const height = 4.2 + speedRatio * 0.9;
    const driftShift = -racer.driftDir * 1.45;

    this.desiredPos.set(
      racer.x - fx * followDist + rx * driftShift,
      racer.y + height,
      racer.z - fz * followDist + rz * driftShift,
    );
    this.desiredLook.set(
      racer.x + fx * (11.5 + speedRatio * 5.0),
      racer.y + 1.5,
      racer.z + fz * (11.5 + speedRatio * 5.0),
    );

    const posAlpha = 1 - Math.exp(-dt * 9.5);
    const lookAlpha = 1 - Math.exp(-dt * 12.0);
    this.currentPos.lerp(this.desiredPos, posAlpha);
    this.currentLook.lerp(this.desiredLook, lookAlpha);

    camera.position.copy(this.currentPos);
    camera.lookAt(this.currentLook);

    // Dynamic speed + boost FOV punch.
    this.fovPunch *= Math.exp(-dt / 0.28);
    if (this.fovPunch < 0.01) this.fovPunch = 0;
    const targetFov = this.baseFov + speedRatio * 10.5 + this.fovPunch;
    camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-dt * 8.0));
    camera.updateProjectionMatrix();

    // Trauma^2 screenshake.
    this.shakeTime += dt;
    this.trauma = Math.max(0, this.trauma - 1.45 * dt);
    if (this.trauma > 0 && !this.reducedMotion) {
      const shake = this.trauma * this.trauma;
      const freq = this.shakeTime * 34;
      camera.position.x += 0.48 * shake * pseudoNoise(freq, 1);
      camera.position.y += 0.42 * shake * pseudoNoise(freq, 2);
      camera.rotation.z += 0.055 * shake * pseudoNoise(freq, 3);
    }
  }

  updateOrbit(
    camera: THREE.PerspectiveCamera,
    target: THREE.Vector3,
    elapsed: number,
    radius = 8.4,
    height = 3.2,
    fov = 44,
  ): void {
    const angle = elapsed * 0.42 + 0.5;
    camera.position.set(
      target.x + Math.sin(angle) * radius,
      target.y + height + Math.sin(elapsed * 0.5) * 0.25,
      target.z + Math.cos(angle) * radius,
    );
    camera.lookAt(target.x, target.y + 1.0, target.z);
    if (Math.abs(camera.fov - fov) > 0.1) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  updateShowcaseSweep(
    camera: THREE.PerspectiveCamera,
    racer: RacerSnapshot,
    elapsed: number,
  ): void {
    const fx = Math.sin(racer.yaw);
    const fz = Math.cos(racer.yaw);
    const sideAngle = elapsed * 0.28 + 0.6;
    const dist = 11.5;
    camera.position.set(
      racer.x + Math.sin(sideAngle) * dist,
      racer.y + 4.4 + Math.sin(elapsed * 0.35) * 0.6,
      racer.z + Math.cos(sideAngle) * dist,
    );
    camera.lookAt(racer.x + fx * 3.0, racer.y + 1.3, racer.z + fz * 3.0);
    if (Math.abs(camera.fov - 50) > 0.1) {
      camera.fov = 50;
      camera.updateProjectionMatrix();
    }
  }
}
