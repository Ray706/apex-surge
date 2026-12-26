import * as THREE from 'three';
import type { TrackConfig } from '../config/types';

export interface SplineSample {
  s: number;
  dist: number;
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  halfWidth: number;
  bankAngle: number;
  curvature: number;
}

export interface BuiltTrackSpline {
  samples: SplineSample[];
  totalLength: number;
  sampleAt(s: number): SplineSample;
}

export const SHOULDER_EXTRA_WIDTH = 4.2;

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Exact JS mirror of `rust-sim/src/track.rs` so rendered track geometry,
 * props, boost pads, orbs, and minimap match WASM physics sub-centimeter.
 */
export function buildTrackSpline(track: TrackConfig, sampleCount = 240): BuiltTrackSpline {
  const cps = track.nodes;
  const n = cps.length;
  const densePerSeg = 24;
  const denseCount = n * densePerSeg;

  const densePos: THREE.Vector3[] = [];
  const denseHw: number[] = [];
  const denseBank: number[] = [];
  const cumLen: number[] = [0];

  for (let i = 0; i < n; i++) {
    const p0 = cps[(i + n - 1) % n];
    const p1 = cps[i];
    const p2 = cps[(i + 1) % n];
    const p3 = cps[(i + 2) % n];
    for (let j = 0; j < densePerSeg; j++) {
      const t = j / densePerSeg;
      const pos = new THREE.Vector3(
        catmullRom(p0.x, p1.x, p2.x, p3.x, t),
        catmullRom(p0.y, p1.y, p2.y, p3.y, t),
        catmullRom(p0.z, p1.z, p2.z, p3.z, t),
      );
      const hw = Math.max(6, catmullRom(p0.halfWidth, p1.halfWidth, p2.halfWidth, p3.halfWidth, t));
      const bank = Math.max(
        -0.35,
        Math.min(0.35, catmullRom(p0.bankAngle, p1.bankAngle, p2.bankAngle, p3.bankAngle, t)),
      );
      if (densePos.length > 0) {
        cumLen.push(cumLen[cumLen.length - 1] + pos.distanceTo(densePos[densePos.length - 1]));
      }
      densePos.push(pos);
      denseHw.push(hw);
      denseBank.push(bank);
    }
  }

  const totalLength = cumLen[cumLen.length - 1] + densePos[0].distanceTo(densePos[densePos.length - 1]);
  cumLen.push(totalLength);

  const samples: SplineSample[] = [];
  let cursor = 0;

  for (let idx = 0; idx < sampleCount; idx++) {
    const s = idx / sampleCount;
    const targetDist = s * totalLength;
    while (cursor + 1 < cumLen.length - 1 && cumLen[cursor + 1] < targetDist) {
      cursor++;
    }
    const d0 = cumLen[cursor];
    const d1 = cumLen[cursor + 1];
    const alpha = Math.abs(d1 - d0) > 1e-5 ? Math.min(1, Math.max(0, (targetDist - d0) / (d1 - d0))) : 0;
    const i0 = cursor % denseCount;
    const i1 = (cursor + 1) % denseCount;
    const pos = densePos[i0].clone().lerp(densePos[i1], alpha);
    const halfWidth = denseHw[i0] + (denseHw[i1] - denseHw[i0]) * alpha;
    const bankAngle = denseBank[i0] + (denseBank[i1] - denseBank[i0]) * alpha;
    samples.push({
      s,
      dist: targetDist,
      pos,
      tangent: new THREE.Vector3(0, 0, 1),
      right: new THREE.Vector3(-1, 0, 0),
      up: new THREE.Vector3(0, 1, 0),
      halfWidth,
      bankAngle,
      curvature: 0,
    });
  }

  const worldUp = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < sampleCount; i++) {
    const prev = samples[(i + sampleCount - 1) % sampleCount].pos;
    const next = samples[(i + 1) % sampleCount].pos;
    const tangent = next.clone().sub(prev).normalize();
    const rightFlat = tangent.clone().cross(worldUp).normalize();
    const upFlat = rightFlat.clone().cross(tangent).normalize();
    const cb = Math.cos(samples[i].bankAngle);
    const sb = Math.sin(samples[i].bankAngle);
    samples[i].tangent.copy(tangent);
    samples[i].right.copy(rightFlat).multiplyScalar(cb).addScaledVector(upFlat, sb).normalize();
    samples[i].up.copy(upFlat).multiplyScalar(cb).addScaledVector(rightFlat, -sb).normalize();
  }

  const segLen = totalLength / sampleCount;
  for (let i = 0; i < sampleCount; i++) {
    const t0 = samples[(i + sampleCount - 3) % sampleCount].tangent;
    const t1 = samples[(i + 3) % sampleCount].tangent;
    let dy = Math.atan2(t1.x, t1.z) - Math.atan2(t0.x, t0.z);
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    samples[i].curvature = -dy / Math.max(0.1, 6 * segLen);
  }

  function sampleAt(sRaw: number): SplineSample {
    const s = ((sRaw % 1) + 1) % 1;
    const f = s * sampleCount;
    const i0 = Math.floor(f) % sampleCount;
    const i1 = (i0 + 1) % sampleCount;
    const t = f - Math.floor(f);
    const a = samples[i0];
    const b = samples[i1];
    return {
      s,
      dist: a.dist + (b.dist - a.dist) * t,
      pos: a.pos.clone().lerp(b.pos, t),
      tangent: a.tangent.clone().lerp(b.tangent, t).normalize(),
      right: a.right.clone().lerp(b.right, t).normalize(),
      up: a.up.clone().lerp(b.up, t).normalize(),
      halfWidth: a.halfWidth + (b.halfWidth - a.halfWidth) * t,
      bankAngle: a.bankAngle + (b.bankAngle - a.bankAngle) * t,
      curvature: a.curvature + (b.curvature - a.curvature) * t,
    };
  }

  return { samples, totalLength, sampleAt };
}
