import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as THREE from 'three';

/**
 * Shared GLB loader cache with PBR material upgrades and safe deep cloning.
 */
export class AssetManager {
  private readonly loader = new GLTFLoader();
  private readonly cache = new Map<string, Promise<THREE.Group>>();
  private readonly textureCache = new Map<string, THREE.Texture>();
  private readonly textureLoader = new THREE.TextureLoader();

  loadModel(url: string): Promise<THREE.Group> {
    let entry = this.cache.get(url);
    if (!entry) {
      entry = this.loader.loadAsync(url).then((gltf) => {
        const root = gltf.scene;
        root.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
          }
        });
        return root;
      });
      this.cache.set(url, entry);
    }
    return entry;
  }

  async instantiateModel(url: string, upgradeCarPbr = false): Promise<THREE.Group> {
    const template = await this.loadModel(url);
    const clone = template.clone(true);
    if (upgradeCarPbr) {
      clone.traverse((obj) => {
        if (!(obj as THREE.Mesh).isMesh) return;
        const mesh = obj as THREE.Mesh;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const upgraded = mats.map((m) => {
          if (!(m instanceof THREE.MeshStandardMaterial)) return m;
          const phys = new THREE.MeshPhysicalMaterial({
            color: m.color,
            map: m.map,
            roughness: 0.28,
            metalness: 0.42,
            clearcoat: 0.78,
            clearcoatRoughness: 0.16,
            envMapIntensity: 1.35,
          });
          return phys;
        });
        mesh.material = upgraded.length === 1 ? upgraded[0] : upgraded;
      });
    }
    return clone;
  }

  loadTexture(url: string, isColor = true): THREE.Texture {
    let tex = this.textureCache.get(url);
    if (!tex) {
      tex = this.textureLoader.load(url);
      if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
      this.textureCache.set(url, tex);
    }
    return tex;
  }

  dispose(): void {
    for (const tex of this.textureCache.values()) {
      tex.dispose();
    }
    this.textureCache.clear();
  }
}
