import * as THREE from 'three';
import type { TrackConfig } from '../config/types';
import { createSeededRandom } from '../utils/random';
import {
  buildTrackSpline,
  SHOULDER_EXTRA_WIDTH,
  type BuiltTrackSpline,
} from '../utils/trackSpline';
import type { AssetManager } from './AssetManager';
import {
  createBoostPadTexture,
  createGroundTexture,
  createKerbTexture,
  createRoadTextures,
  createStartLineTexture,
  createTurnSignTexture,
} from './ProceduralMaterials';

export interface BuiltTrackScene {
  group: THREE.Group;
  spline: BuiltTrackSpline;
  orbMeshes: THREE.Object3D[];
  boostMats: THREE.MeshBasicMaterial[];
  startLights: THREE.MeshBasicMaterial[];
  waterMaterial: THREE.ShaderMaterial | null;
  skyMaterial: THREE.ShaderMaterial;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
}

const SKY_VERT = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position + vec3(0.0, 1e-5, 0.0));
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uTopColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uBottomColor;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform float uTime;
  uniform float uNight;
  varying vec3 vWorldDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  void main() {
    vec3 dir = normalize(vWorldDir + vec3(1e-5));
    float h = dir.y;
    vec3 col = mix(uHorizonColor, uTopColor, pow(max(0.0001, clamp(h, 0.0, 1.0)), 0.58));
    col = mix(uBottomColor, col, smoothstep(-0.22, 0.04, h));

    // Sun / moon glow + Mie halo.
    vec3 sdir = normalize(uSunDir + vec3(1e-5));
    float sdot = max(0.0, dot(dir, sdir));
    float halo = pow(max(0.0001, sdot), 10.0) * 0.42;
    float disk = smoothstep(0.9965, 0.9985, sdot) * 1.45;
    col += uSunColor * (halo + disk);

    // Subtle wispy clouds above horizon.
    if (h > 0.03) {
      vec2 cuv = dir.xz / (h + 0.25) * 1.8 + vec2(uTime * 0.012, uTime * 0.006);
      float c = noise(cuv) * 0.6 + noise(cuv * 2.15 + 4.3) * 0.4;
      float mask = smoothstep(0.48, 0.82, c) * smoothstep(0.03, 0.26, h);
      vec3 cloudCol = mix(uHorizonColor, vec3(1.0, 0.97, 0.93), 0.55 - 0.3 * uNight);
      col = mix(col, cloudCol, mask * (0.42 - 0.2 * uNight));
    }

    // Crisp stars for Neon Docks night sky.
    if (uNight > 0.5 && h > 0.08) {
      vec2 suv = floor(dir.xz / (h + 0.1) * 180.0);
      float st = hash(suv);
      if (st > 0.994) {
        float twinkle = 0.7 + 0.3 * sin(uTime * 2.5 + st * 90.0);
        col += vec3(0.8, 0.92, 1.0) * smoothstep(0.08, 0.35, h) * twinkle * 0.85;
      }
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

const WATER_VERT = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec3 p = position;
    float w = sin(p.x * 0.06 + uTime * 1.2) * 0.25 + cos(p.y * 0.07 + uTime * 0.9) * 0.22;
    p.z += w;
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const WATER_FRAG = /* glsl */ `
  uniform vec3 uWaterColor;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vWorldPos;
  void main() {
    vec2 p = vWorldPos.xz * 0.09;
    float rip = sin(p.x * 2.3 + uTime * 1.5) * cos(p.y * 2.1 - uTime * 1.1)
              + sin((p.x + p.y) * 1.7 + uTime * 0.8) * 0.5;
    vec3 n = normalize(vec3(rip * 0.14, 1.0, rip * 0.12) + vec3(1e-5));
    vec3 v = normalize(cameraPosition - vWorldPos + vec3(1e-5));
    vec3 s = normalize(uSunDir + vec3(1e-5));
    float fres = pow(max(0.0001, 1.0 - max(0.0, dot(n, v))), 3.0);
    vec3 h = normalize(s + v + vec3(1e-5));
    float spec = pow(max(0.0001, dot(n, h)), 64.0) * 1.15;
    vec3 deep = uWaterColor * 0.65;
    vec3 shallow = uWaterColor * 1.35 + vec3(0.06, 0.14, 0.16);
    vec3 col = mix(deep, shallow, fres * 0.8 + 0.15) + uSunColor * spec;
    gl_FragColor = vec4(col, 0.92);
  }
`;

function buildRibbonGeometry(
  spline: BuiltTrackSpline,
  offsetFromCenter: (halfWidth: number) => [number, number],
  yOffset: number,
  vRepeat: number,
  wallHeight = 0,
): THREE.BufferGeometry {
  const n = spline.samples.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const sp = spline.samples[i % n];
    const [leftOff, rightOff] = offsetFromCenter(sp.halfWidth);
    const pl = sp.pos.clone().addScaledVector(sp.right, leftOff).addScaledVector(sp.up, yOffset);
    const pr = sp.pos.clone().addScaledVector(sp.right, rightOff).addScaledVector(sp.up, yOffset);

    if (wallHeight > 0) {
      // Vertical guardrail quad strip: bottom at yOffset, top at yOffset + wallHeight
      const top = pl.clone().addScaledVector(sp.up, wallHeight);
      positions.push(pl.x, pl.y, pl.z, top.x, top.y, top.z);
    } else {
      positions.push(pl.x, pl.y, pl.z, pr.x, pr.y, pr.z);
    }
    const v = (i / n) * vRepeat;
    uvs.push(0, v, 1, v);

    if (i < n) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export async function buildTrackScene(
  track: TrackConfig,
  assets: AssetManager,
  seed: number,
): Promise<BuiltTrackScene> {
  const rng = createSeededRandom(seed);
  const group = new THREE.Group();
  const spline = buildTrackSpline(track, 240);
  const pal = track.palette;

  // 1. Lighting tailored to the circuit biome.
  const hemiLight = new THREE.HemisphereLight(pal.ambientSky, pal.ambientGround, pal.ambientIntensity);
  group.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(pal.dirColor, pal.dirIntensity);
  sunLight.position.set(pal.sunDir[0] * 180 + 80, pal.sunDir[1] * 180 + 60, pal.sunDir[2] * 180 + 40);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 20;
  sunLight.shadow.camera.far = 480;
  sunLight.shadow.camera.left = -160;
  sunLight.shadow.camera.right = 160;
  sunLight.shadow.camera.top = 160;
  sunLight.shadow.camera.bottom = -160;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.04;
  group.add(sunLight);

  // Subtle cool rim fill light opposite sun for strong vehicle readability.
  const fillLight = new THREE.DirectionalLight(pal.nightLights ? 0x00d9ff : 0x8cc2ff, pal.nightLights ? 0.8 : 0.45);
  fillLight.position.set(-sunLight.position.x * 0.7, 70, -sunLight.position.z * 0.7);
  group.add(fillLight);

  // 2. Custom GLSL Sky Dome.
  const skyMaterial = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTopColor: { value: new THREE.Color(pal.skyTop) },
      uHorizonColor: { value: new THREE.Color(pal.skyHorizon) },
      uBottomColor: { value: new THREE.Color(pal.skyBottom) },
      uSunColor: { value: new THREE.Color(pal.sunColor) },
      uSunDir: { value: new THREE.Vector3(...pal.sunDir).normalize() },
      uTime: { value: 0 },
      uNight: { value: pal.nightLights ? 1.0 : 0.0 },
    },
  });
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(620, 32, 20), skyMaterial);
  skyDome.position.set(95, 0, 20);
  group.add(skyDome);

  // 3. Sculpted Terrain Skirt + Distant Mountain / Cliff Silhouette Ring.
  const groundTex = createGroundTexture(pal, seed);
  const groundMat = new THREE.MeshStandardMaterial({
    map: groundTex,
    roughness: track.propTheme === 'alpine' ? 0.82 : 0.94,
    metalness: 0.02,
  });
  const groundPlane = new THREE.Mesh(new THREE.PlaneGeometry(1100, 1100), groundMat);
  groundPlane.rotation.x = -Math.PI / 2;
  groundPlane.position.set(95, pal.waterLevel !== undefined ? pal.waterLevel - 1.2 : -1.5, 25);
  groundPlane.receiveShadow = true;
  group.add(groundPlane);

  // Sculpted elevation pad directly under the track footprint so track sits naturally on terrain.
  const skirtGeo = buildRibbonGeometry(
    spline,
    (hw) => [-(hw + SHOULDER_EXTRA_WIDTH + 18), hw + SHOULDER_EXTRA_WIDTH + 18],
    -1.6,
    12,
  );
  const skirtMat = new THREE.MeshStandardMaterial({
    color: pal.groundAccent,
    roughness: 0.95,
    metalness: 0.02,
  });
  const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
  skirtMesh.receiveShadow = true;
  group.add(skirtMesh);

  // Support embankment walls under elevated sections so roads never float in mid-air.
  for (const side of [-1, 1]) {
    const embGeo = buildRibbonGeometry(
      spline,
      (hw) => {
        const edge = side * (hw + SHOULDER_EXTRA_WIDTH + 0.5);
        return [edge, edge];
      },
      -12.0,
      16,
      12.4,
    );
    const emb = new THREE.Mesh(
      embGeo,
      new THREE.MeshStandardMaterial({
        color: track.propTheme === 'alpine' ? 0x5c6473 : track.propTheme === 'urban' ? 0x262d3d : 0xbfa37d,
        roughness: 0.9,
        side: THREE.DoubleSide,
      }),
    );
    emb.receiveShadow = true;
    group.add(emb);
  }

  // Animated water plane for Solaris Bay & Neon Docks.
  let waterMaterial: THREE.ShaderMaterial | null = null;
  if (pal.waterLevel !== undefined && pal.waterColor !== undefined) {
    waterMaterial = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      transparent: true,
      uniforms: {
        uWaterColor: { value: new THREE.Color(pal.waterColor) },
        uSunColor: { value: new THREE.Color(pal.sunColor) },
        uSunDir: { value: new THREE.Vector3(...pal.sunDir).normalize() },
        uTime: { value: 0 },
      },
    });
    const water = new THREE.Mesh(new THREE.PlaneGeometry(1050, 1050, 32, 32), waterMaterial);
    water.rotation.x = -Math.PI / 2;
    water.position.set(95, pal.waterLevel, 25);
    group.add(water);
  }

  // Distant horizon peaks / cliffs for rich depth layering.
  const peakCount = track.propTheme === 'urban' ? 28 : 26;
  const peakGeo = track.propTheme === 'urban' ? new THREE.BoxGeometry(1, 1, 1) : new THREE.ConeGeometry(1, 1, 6);
  const peakMat = new THREE.MeshStandardMaterial({
    color: track.propTheme === 'alpine' ? 0x626b82 : track.propTheme === 'urban' ? 0x151e36 : 0xb59c80,
    roughness: track.propTheme === 'urban' ? 0.45 : 0.92,
    metalness: track.propTheme === 'urban' ? 0.35 : 0.05,
  });
  const peaks = new THREE.InstancedMesh(peakGeo, peakMat, peakCount);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < peakCount; i++) {
    const a = (i / peakCount) * Math.PI * 2 + rng() * 0.14;
    const rad = 285 + rng() * 145;
    const h = track.propTheme === 'urban' ? 35 + rng() * 95 : 42 + rng() * 88;
    const w = track.propTheme === 'urban' ? 18 + rng() * 24 : 40 + rng() * 50;
    dummy.position.set(95 + Math.cos(a) * rad, h * 0.36 - 4, 25 + Math.sin(a) * rad);
    dummy.rotation.set(0, rng() * Math.PI, 0);
    dummy.scale.set(w, h, w);
    dummy.updateMatrix();
    peaks.setMatrixAt(i, dummy.matrix);
  }
  peaks.instanceMatrix.needsUpdate = true;
  group.add(peaks);

  // 4. Asphalt Road Ribbon + Off-Road Shoulders + Rumble Kerbs.
  const roadTex = createRoadTextures(pal, seed);
  const roadRepeat = Math.round(spline.totalLength / 26);
  roadTex.map.repeat.set(1, roadRepeat);
  roadTex.roughnessMap.repeat.set(1, roadRepeat);
  roadTex.bumpMap.repeat.set(1, roadRepeat);

  const roadGeo = buildRibbonGeometry(spline, (hw) => [-hw, hw], 0.0, 1);
  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTex.map,
    roughnessMap: roadTex.roughnessMap,
    bumpMap: roadTex.bumpMap,
    bumpScale: 0.08,
    roughness: pal.wetAsphalt ? 0.42 : 0.86,
    metalness: pal.wetAsphalt ? 0.25 : 0.05,
    side: THREE.DoubleSide,
  });
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  // Shoulder strips (gravel / snow / concrete dock apron).
  const shoulderMat = new THREE.MeshStandardMaterial({
    color: pal.shoulderColor,
    roughness: 0.92,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  for (const side of [-1, 1]) {
    const shGeo = buildRibbonGeometry(
      spline,
      (hw) => (side < 0 ? [-(hw + SHOULDER_EXTRA_WIDTH), -hw] : [hw, hw + SHOULDER_EXTRA_WIDTH]),
      -0.06,
      roadRepeat,
    );
    const sh = new THREE.Mesh(shGeo, shoulderMat);
    sh.receiveShadow = true;
    group.add(sh);
  }

  // Rumble kerbs along road edges.
  const kerbTex = createKerbTexture(pal.kerbA, pal.kerbB);
  const kerbMat = new THREE.MeshStandardMaterial({
    map: kerbTex,
    roughness: 0.72,
    metalness: 0.08,
    emissive: pal.nightLights ? new THREE.Color(pal.kerbB) : new THREE.Color(0x000000),
    emissiveIntensity: pal.nightLights ? 0.28 : 0,
    side: THREE.DoubleSide,
  });
  for (const side of [-1, 1]) {
    const kerbGeo = buildRibbonGeometry(
      spline,
      (hw) => (side < 0 ? [-hw - 0.95, -hw + 0.35] : [hw - 0.35, hw + 0.95]),
      0.06,
      Math.round(spline.totalLength / 10),
    );
    const kerb = new THREE.Mesh(kerbGeo, kerbMat);
    kerb.receiveShadow = true;
    group.add(kerb);
  }

  // 5. Continuous Guardrail Barriers + Instanced Posts.
  const railMat = new THREE.MeshStandardMaterial({
    color: pal.railColor,
    roughness: 0.38,
    metalness: 0.55,
    side: THREE.DoubleSide,
  });
  const railStripMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(pal.railAccent).multiplyScalar(pal.nightLights ? 1.85 : 1.0),
    toneMapped: !pal.nightLights,
    side: THREE.DoubleSide,
  });
  const postCount = Math.floor(spline.samples.length / 2) * 2;
  const postMesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.32, 1.55, 0.32),
    new THREE.MeshStandardMaterial({ color: 0x3b4352, roughness: 0.5, metalness: 0.65 }),
    postCount,
  );
  postMesh.castShadow = true;

  let postIdx = 0;
  for (const side of [-1, 1]) {
    const edgeFn = (hw: number): [number, number] => {
      const e = side * (hw + SHOULDER_EXTRA_WIDTH);
      return [e, e];
    };
    const railGeo = buildRibbonGeometry(spline, edgeFn, 0.15, 24, 1.12);
    const rail = new THREE.Mesh(railGeo, railMat);
    rail.castShadow = true;
    rail.receiveShadow = true;
    group.add(rail);

    const accentGeo = buildRibbonGeometry(spline, edgeFn, 1.12, 24, 0.24);
    group.add(new THREE.Mesh(accentGeo, railStripMat));

    for (let i = 0; i < spline.samples.length; i += 2) {
      if (postIdx >= postCount) break;
      const sp = spline.samples[i];
      const p = sp.pos.clone().addScaledVector(sp.right, side * (sp.halfWidth + SHOULDER_EXTRA_WIDTH));
      dummy.position.set(p.x, p.y + 0.65, p.z);
      dummy.rotation.set(0, Math.atan2(sp.tangent.x, sp.tangent.z), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      postMesh.setMatrixAt(postIdx++, dummy.matrix);
    }
  }
  postMesh.instanceMatrix.needsUpdate = true;
  group.add(postMesh);

  // 6. Start / Finish Line Strip + Custom Lit Gantry Arch + Countdown Lights.
  const startSp = spline.sampleAt(0);
  const startYaw = Math.atan2(startSp.tangent.x, startSp.tangent.z);

  const lineTex = createStartLineTexture();
  const lineMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(startSp.halfWidth * 1.92, 4.4),
    new THREE.MeshStandardMaterial({ map: lineTex, roughness: 0.72, metalness: 0.05 }),
  );
  lineMesh.position.copy(startSp.pos).add(new THREE.Vector3(0, 0.08, 0));
  lineMesh.rotation.order = 'YXZ';
  lineMesh.rotation.y = startYaw;
  lineMesh.rotation.x = -Math.PI / 2;
  lineMesh.receiveShadow = true;
  group.add(lineMesh);

  const gantry = new THREE.Group();
  gantry.position.copy(startSp.pos);
  gantry.rotation.order = 'YXZ';
  gantry.rotation.y = startYaw;
  const span = startSp.halfWidth * 2 + 4.4;
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x202634, roughness: 0.35, metalness: 0.7 });
  for (const side of [-1, 1]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.4, 9.2, 1.4), pillarMat);
    pillar.position.set(side * (span * 0.5), 4.6, 0);
    pillar.castShadow = true;
    gantry.add(pillar);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(span + 1.8, 1.8, 2.0), pillarMat);
  beam.position.set(0, 8.8, 0);
  beam.castShadow = true;
  gantry.add(beam);

  const bannerStrip = new THREE.Mesh(
    new THREE.BoxGeometry(span - 1.5, 0.32, 2.2),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(track.accentColor).multiplyScalar(1.9),
      toneMapped: false,
    }),
  );
  bannerStrip.position.set(0, 9.75, 0);
  gantry.add(bannerStrip);

  // Race start countdown pods (facing backwards toward the starting grid!).
  const startLights: THREE.MeshBasicMaterial[] = [];
  for (let i = 0; i < 3; i++) {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 0.22, 0.26), toneMapped: false });
    const bulb = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.72, 0.28), mat);
    bulb.position.set((i - 1) * 2.4, 8.8, -1.08);
    gantry.add(bulb);
    startLights.push(mat);
  }
  group.add(gantry);

  // 7. Recessed Glowing Chevron Boost Pads.
  const boostTex = createBoostPadTexture(track.accentColor);
  const boostMats: THREE.MeshBasicMaterial[] = [];
  const boostGeo = new THREE.PlaneGeometry(5.4, 8.8);
  for (const pad of track.boostPads) {
    const sp = spline.sampleAt(pad.s);
    const mat = new THREE.MeshBasicMaterial({
      map: boostTex,
      color: new THREE.Color(1.45, 1.45, 1.45),
      transparent: true,
      opacity: 0.94,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const mesh = new THREE.Mesh(boostGeo, mat);
    const pos = sp.pos.clone().addScaledVector(sp.right, pad.lateral * sp.halfWidth);
    mesh.position.copy(pos).addScaledVector(sp.up, 0.14);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.y = Math.atan2(sp.tangent.x, sp.tangent.z);
    mesh.rotation.x = -Math.PI / 2 - Math.asin(Math.max(-0.5, Math.min(0.5, sp.tangent.y)));
    mesh.rotation.z = sp.bankAngle;
    group.add(mesh);
    boostMats.push(mat);
  }

  // 8. Floating Energy Orbs (ability charge pickups).
  const orbMeshes: THREE.Object3D[] = [];
  const orbGeo = new THREE.OctahedronGeometry(0.95, 1);
  const orbRingGeo = new THREE.RingGeometry(1.18, 1.38, 6);
  const orbMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.35, 2.2, 2.6),
    toneMapped: false,
  });
  const orbRingMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.4, 1.6, 0.35),
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  for (const orb of track.energyOrbs) {
    const sp = spline.sampleAt(orb.s);
    const holder = new THREE.Group();
    const pos = sp.pos.clone().addScaledVector(sp.right, orb.lateral * sp.halfWidth);
    holder.position.copy(pos).addScaledVector(sp.up, 1.75);
    holder.userData.baseY = holder.position.y;
    const core = new THREE.Mesh(orbGeo, orbMat);
    const ring = new THREE.Mesh(orbRingGeo, orbRingMat);
    holder.add(core, ring);
    group.add(holder);
    orbMeshes.push(holder);
  }

  // 9. High-Curvature Directional Turn Chevron Boards (essential sightline readability!).
  const signRightTex = createTurnSignTexture(true, track.accentColor);
  const signLeftTex = createTurnSignTexture(false, track.accentColor);
  const signGeo = new THREE.PlaneGeometry(4.4, 2.2);
  const signRightMat = new THREE.MeshBasicMaterial({ map: signRightTex, side: THREE.DoubleSide });
  const signLeftMat = new THREE.MeshBasicMaterial({ map: signLeftTex, side: THREE.DoubleSide });
  for (let i = 0; i < spline.samples.length; i += 6) {
    const sp = spline.samples[i];
    if (Math.abs(sp.curvature) < 0.015) continue;
    const isRight = sp.curvature > 0;
    const outerSide = isRight ? -1 : 1; // outside of corner
    const p = sp.pos.clone().addScaledVector(sp.right, outerSide * (sp.halfWidth + SHOULDER_EXTRA_WIDTH + 1.1));
    const board = new THREE.Mesh(signGeo, isRight ? signRightMat : signLeftMat);
    board.position.set(p.x, p.y + 2.5, p.z);
    board.rotation.y = Math.atan2(sp.tangent.x, sp.tangent.z) + (isRight ? 0.35 : -0.35);
    group.add(board);
  }

  // 10. Neon Docks overhead luminous portal arches for exhilarating speed cues.
  if (pal.nightLights) {
    const archMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.2, 2.1, 2.6),
      toneMapped: false,
    });
    const archMagMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.6, 0.3, 1.8),
      toneMapped: false,
    });
    for (let i = 20; i < spline.samples.length; i += 28) {
      const sp = spline.samples[i];
      const arch = new THREE.Group();
      arch.position.copy(sp.pos);
      arch.rotation.y = Math.atan2(sp.tangent.x, sp.tangent.z);
      const w = sp.halfWidth * 2 + 8.5;
      const mat = i % 56 === 20 ? archMat : archMagMat;
      const topBar = new THREE.Mesh(new THREE.BoxGeometry(w, 0.45, 0.45), mat);
      topBar.position.y = 8.4;
      arch.add(topBar);
      for (const s of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.45, 8.6, 0.45), mat);
        leg.position.set(s * w * 0.5, 4.3, 0);
        arch.add(leg);
      }
      group.add(arch);
    }
  }

  // 11. Scatter CC0 Kenney Environment Props safely outside track bounds.
  const propList =
    track.propTheme === 'coastal'
      ? [
          { url: '/assets/environment/grass-trees.glb', scale: 4.5, count: 16, minOff: 8 },
          { url: '/assets/environment/decoration-tents.glb', scale: 3.6, count: 6, minOff: 9 },
          { url: '/assets/environment/building-garage.glb', scale: 5.5, count: 4, minOff: 14 },
          { url: '/assets/environment/track-tents.glb', scale: 3.8, count: 6, minOff: 10 },
          { url: '/assets/props/flag.glb', scale: 2.8, count: 12, minOff: 3.2 },
          { url: '/assets/props/cloud.glb', scale: 9.0, count: 8, sky: true },
        ]
      : track.propTheme === 'alpine'
        ? [
            { url: '/assets/environment/decoration-forest.glb', scale: 4.4, count: 18, minOff: 7 },
            { url: '/assets/environment/grass-trees-tall.glb', scale: 5.2, count: 16, minOff: 8 },
            { url: '/assets/environment/track-tents.glb', scale: 3.5, count: 6, minOff: 9 },
            { url: '/assets/props/flag.glb', scale: 2.8, count: 10, minOff: 3.2 },
            { url: '/assets/props/cloud.glb', scale: 10.5, count: 9, sky: true },
          ]
        : [
            { url: '/assets/environment/building-small-a.glb', scale: 7.5, count: 8, minOff: 12 },
            { url: '/assets/environment/building-small-b.glb', scale: 8.5, count: 8, minOff: 13 },
            { url: '/assets/environment/building-small-c.glb', scale: 9.5, count: 7, minOff: 14 },
            { url: '/assets/environment/building-garage.glb', scale: 6.5, count: 5, minOff: 11 },
            { url: '/assets/environment/road-straight-lightposts.glb', scale: 3.5, count: 8, minOff: 6 },
            { url: '/assets/props/cone.glb', scale: 1.4, count: 14, minOff: 1.8 },
          ];

  await Promise.all(
    propList.map(async (item) => {
      try {
        const template = await assets.loadModel(item.url);
        for (let k = 0; k < item.count; k++) {
          const clone = template.clone(true);
          clone.scale.setScalar(item.scale * (0.85 + rng() * 0.35));
          if (item.sky) {
            const a = rng() * Math.PI * 2;
            const r = 140 + rng() * 190;
            clone.position.set(95 + Math.cos(a) * r, 58 + rng() * 34, 25 + Math.sin(a) * r);
            clone.rotation.y = rng() * Math.PI * 2;
          } else {
            const idx = Math.floor(rng() * spline.samples.length);
            const sp = spline.samples[idx];
            const side = rng() > 0.5 ? 1 : -1;
            const off = sp.halfWidth + SHOULDER_EXTRA_WIDTH + (item.minOff ?? 8) + rng() * 16;
            const p = sp.pos.clone().addScaledVector(sp.right, side * off);
            // Keep props outside neighboring road segments by a quick distance check.
            let clear = true;
            for (let j = 0; j < spline.samples.length; j += 4) {
              const other = spline.samples[j];
              const dx = p.x - other.pos.x;
              const dz = p.z - other.pos.z;
              const minD = other.halfWidth + SHOULDER_EXTRA_WIDTH + 3.0;
              if (dx * dx + dz * dz < minD * minD) {
                clear = false;
                break;
              }
            }
            if (!clear) continue;
            clone.position.set(p.x, Math.max(pal.waterLevel ?? -1.5, p.y - 0.6), p.z);
            clone.rotation.y = Math.atan2(sp.tangent.x, sp.tangent.z) + (rng() - 0.5) * 0.8;
          }
          group.add(clone);
        }
      } catch {
        // Non-fatal: continue gracefully if an optional prop fails to load.
      }
    }),
  );

  return {
    group,
    spline,
    orbMeshes,
    boostMats,
    startLights,
    waterMaterial,
    skyMaterial,
    sunLight,
    hemiLight,
  };
}
