import * as THREE from 'three';
import type { TrackBiomePalette } from '../config/types';
import { createSeededRandom } from '../utils/random';

export interface RoadTextureKit {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [c, ctx];
}

export function createRoadTextures(palette: TrackBiomePalette, seed: number): RoadTextureKit {
  const rng = createSeededRandom(seed);
  const w = 512;
  const h = 512;
  const [cCol, ctx] = makeCanvas(w, h);
  const [cRough, rctx] = makeCanvas(w, h);
  const [cBump, bctx] = makeCanvas(w, h);

  // Base asphalt tone.
  ctx.fillStyle = palette.roadBase;
  ctx.fillRect(0, 0, w, h);

  rctx.fillStyle = palette.wetAsphalt ? '#585858' : '#b8b8b8';
  rctx.fillRect(0, 0, w, h);

  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, w, h);

  // Fine mineral grain / aggregate speckle.
  for (let i = 0; i < 14000; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const v = rng();
    const s = 1 + rng() * 2.2;
    ctx.fillStyle = v > 0.5 ? `rgba(255,255,255,${0.025 + rng() * 0.04})` : `rgba(0,0,0,${0.05 + rng() * 0.07})`;
    ctx.fillRect(x, y, s, s);
    const bv = Math.floor(110 + (v - 0.5) * 44);
    bctx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bctx.fillRect(x, y, s, s);
  }

  // Rubbered racing-line grooves (darkened twin tracks).
  const lanePositions = [w * 0.28, w * 0.72];
  for (const lx of lanePositions) {
    const g = ctx.createLinearGradient(lx - 48, 0, lx + 48, 0);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.5, 'rgba(0,0,0,0.22)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(lx - 48, 0, 96, h);

    // Subtle sheen polish along racing line.
    const rg = rctx.createLinearGradient(lx - 42, 0, lx + 42, 0);
    rg.addColorStop(0, 'rgba(0,0,0,0)');
    rg.addColorStop(0.5, palette.wetAsphalt ? 'rgba(20,20,20,0.75)' : 'rgba(90,90,90,0.55)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    rctx.fillStyle = rg;
    rctx.fillRect(lx - 42, 0, 84, h);
  }

  // Wet puddles on Neon Docks for specular reflections.
  if (palette.wetAsphalt) {
    for (let i = 0; i < 16; i++) {
      const px = w * (0.14 + rng() * 0.72);
      const py = rng() * h;
      const rx = 24 + rng() * 44;
      const ry = 36 + rng() * 88;
      const pg = rctx.createRadialGradient(px, py, 4, px, py, ry);
      pg.addColorStop(0, 'rgba(18,18,18,0.92)');
      pg.addColorStop(1, 'rgba(18,18,18,0)');
      rctx.save();
      rctx.translate(px, py);
      rctx.scale(rx / ry, 1);
      rctx.translate(-px, -py);
      rctx.fillStyle = pg;
      rctx.beginPath();
      rctx.arc(px, py, ry, 0, Math.PI * 2);
      rctx.fill();
      rctx.restore();
    }
  }

  // Crisp edge lines.
  ctx.fillStyle = palette.roadEdge;
  ctx.fillRect(14, 0, 14, h);
  ctx.fillRect(w - 28, 0, 14, h);

  // Subtle dashed center racing guide line.
  ctx.fillStyle = palette.nightLights ? 'rgba(0, 234, 255, 0.55)' : 'rgba(255, 255, 255, 0.34)';
  for (let y = 0; y < h; y += 128) {
    ctx.fillRect(w * 0.5 - 5, y + 18, 10, 62);
  }

  const configure = (c: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };

  return {
    map: configure(cCol, true),
    roughnessMap: configure(cRough, false),
    bumpMap: configure(cBump, false),
  };
}

export function createGroundTexture(palette: TrackBiomePalette, seed: number): THREE.CanvasTexture {
  const rng = createSeededRandom(seed + 77);
  const [c, ctx] = makeCanvas(512, 512);
  ctx.fillStyle = palette.groundBase;
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 6500; i++) {
    const x = rng() * 512;
    const y = rng() * 512;
    const r = 3 + rng() * 14;
    ctx.fillStyle = i % 3 === 0 ? palette.groundAccent : rng() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.07)';
    ctx.globalAlpha = i % 3 === 0 ? 0.16 : 0.45;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(28, 28);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createKerbTexture(colorA: string, colorB: string): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 256);
  for (let y = 0; y < 256; y += 64) {
    ctx.fillStyle = (y / 64) % 2 === 0 ? colorA : colorB;
    ctx.fillRect(0, y, 128, 64);
  }
  // Subtle wear scuffs.
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.fillRect(0, 0, 22, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createBoostPadTexture(accent = '#00f0ff'): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#0c1322';
  ctx.fillRect(0, 0, 256, 256);

  // Side trim rails.
  ctx.fillStyle = accent;
  ctx.fillRect(8, 0, 12, 256);
  ctx.fillRect(236, 0, 12, 256);

  // Triple glowing forward chevrons.
  const drawChevron = (y: number, col: string) => {
    ctx.beginPath();
    ctx.moveTo(40, y + 48);
    ctx.lineTo(128, y);
    ctx.lineTo(216, y + 48);
    ctx.lineTo(216, y + 76);
    ctx.lineTo(128, y + 28);
    ctx.lineTo(40, y + 76);
    ctx.closePath();
    ctx.fillStyle = col;
    ctx.fill();
  };
  drawChevron(16, '#ffffff');
  drawChevron(92, accent);
  drawChevron(168, '#ff9f1c');

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createStartLineTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 128);
  const cell = 32;
  for (let y = 0; y < 128; y += cell) {
    for (let x = 0; x < 512; x += cell) {
      ctx.fillStyle = ((x / cell + y / cell) & 1) === 0 ? '#f6f7f9' : '#15181f';
      ctx.fillRect(x, y, cell, cell);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createTurnSignTexture(isRight: boolean, accent: string): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 128);
  ctx.fillStyle = '#151a24';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 248, 120);

  ctx.fillStyle = accent;
  for (let i = 0; i < 3; i++) {
    const cx = 56 + i * 72;
    ctx.beginPath();
    if (isRight) {
      ctx.moveTo(cx - 24, 22);
      ctx.lineTo(cx + 16, 64);
      ctx.lineTo(cx - 24, 106);
      ctx.lineTo(cx - 4, 106);
      ctx.lineTo(cx + 36, 64);
      ctx.lineTo(cx - 4, 22);
    } else {
      ctx.moveTo(cx + 24, 22);
      ctx.lineTo(cx - 16, 64);
      ctx.lineTo(cx + 24, 106);
      ctx.lineTo(cx + 4, 106);
      ctx.lineTo(cx - 36, 64);
      ctx.lineTo(cx + 4, 22);
    }
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createContactShadowTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 256);
  const g = ctx.createRadialGradient(64, 128, 12, 64, 128, 110);
  g.addColorStop(0, 'rgba(0,0,0,0.68)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.28)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.save();
  ctx.translate(64, 128);
  ctx.scale(0.62, 1.0);
  ctx.translate(-64, -128);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 256);
  ctx.restore();
  const tex = new THREE.CanvasTexture(c);
  return tex;
}
