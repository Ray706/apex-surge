import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const SPEEDLINE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uBoost: { value: 0.0 },
    uFlash: { value: 0.0 },
    uTime: { value: 0.0 },
    uTint: { value: new THREE.Color(0x00f0ff) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uBoost;
    uniform float uFlash;
    uniform float uTime;
    uniform vec3 uTint;
    varying vec2 vUv;

    void main() {
      vec2 centered = vUv - 0.5;
      float r = length(centered);
      vec2 dir = centered / max(0.0001, r);

      // Subtle radial chromatic offset only during boost/ability.
      float ca = uBoost * r * 0.0065;
      vec3 col;
      col.r = texture2D(tDiffuse, vUv + dir * ca).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv - dir * ca).b;

      // Crisp radial anime speedlines near screen edges on high speed / boost.
      if (uBoost > 0.02) {
        float ang = atan(centered.y, centered.x);
        float streak = sin(ang * 44.0 + floor(uTime * 18.0) * 1.7) * 0.5 + 0.5;
        streak = pow(max(0.0001, streak), 8.0);
        float edgeMask = smoothstep(0.28, 0.62, r);
        col += uTint * streak * edgeMask * uBoost * 0.42;
      }

      // Subtle cinema vignette.
      float vig = smoothstep(0.85, 0.34, r);
      col *= mix(0.82, 1.0, vig);

      // One-frame optical impact flash.
      col = mix(col, vec3(1.0), clamp(uFlash, 0.0, 0.65));

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export class Renderer {
  readonly instance: THREE.WebGLRenderer;
  readonly composer: EffectComposer;
  readonly bloomPass: UnrealBloomPass;
  readonly speedPass: ShaderPass;
  private readonly pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget;

  constructor(canvas: HTMLCanvasElement, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.instance = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.instance.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.instance.outputColorSpace = THREE.SRGBColorSpace;
    this.instance.toneMapping = THREE.ACESFilmicToneMapping;
    this.instance.toneMappingExposure = 1.08;
    this.instance.shadowMap.enabled = true;
    this.instance.shadowMap.type = THREE.PCFSoftShadowMap;

    this.pmrem = new THREE.PMREMGenerator(this.instance);
    this.envRT = this.pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = this.envRT.texture;

    const w = Math.max(1, canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, canvas.clientHeight || window.innerHeight);
    this.instance.setSize(w, h, false);

    // HalfFloatType render target for clean selective HDR bloom (threejs-aaa-vfx-builder law #1).
    const rt = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(this.instance, rt);
    this.composer.addPass(new RenderPass(scene, camera));

    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.32, 0.28, 1.08);
    this.composer.addPass(this.bloomPass);

    this.speedPass = new ShaderPass(SPEEDLINE_SHADER);
    this.composer.addPass(this.speedPass);

    this.composer.addPass(new OutputPass());
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.instance.setPixelRatio(dpr);
    this.instance.setSize(w, h, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
  }

  render(): void {
    this.composer.render();
  }

  setPostEffects(boostIntensity: number, flash: number, time: number, tintHex: number): void {
    this.speedPass.uniforms.uBoost.value = Math.max(0, Math.min(1, boostIntensity));
    this.speedPass.uniforms.uFlash.value = Math.max(0, Math.min(1, flash));
    this.speedPass.uniforms.uTime.value = time;
    (this.speedPass.uniforms.uTint.value as THREE.Color).setHex(tintHex);
  }

  dispose(): void {
    this.envRT.dispose();
    this.pmrem.dispose();
    this.composer.dispose();
    this.instance.dispose();
  }
}
