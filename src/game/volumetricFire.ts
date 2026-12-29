import * as THREE from 'three';
import { STUNT_RAMPS, baseTerrainHeight } from './worldData';

export type FireVariant = 'torch' | 'brazier' | 'nitro';

export interface VolumetricFireController {
  update: (elapsed: number) => void;
}

/**
 * Creates an additive, ray-marching-inspired 3D FBM Volumetric Fire ShaderMaterial.
 * Dissolves polygonal edges smoothly via view-space Fresnel falloff and renders
 * flickering turbulent flame tongues with physically inspired blackbody color ramps.
 */
export function createVolumetricFireMaterial(
  variant: FireVariant,
  sharedTimeUniform?: { value: number },
): THREE.ShaderMaterial {
  const timeUniform = sharedTimeUniform ?? { value: 0 };
  const isNitro = variant === 'nitro';
  const scrollSpeed = isNitro ? 8.5 : variant === 'torch' ? 2.4 : 2.9;

  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform,
      uSpeed: { value: scrollSpeed },
      uIntensity: { value: isNitro ? 1.75 : 1.45 },
      uMode: { value: isNitro ? 1.0 : 0.0 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vUv = uv;
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uSpeed;
      uniform float uIntensity;
      uniform float uMode;

      varying vec2 vUv;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      float noise3D(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);

        float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
        float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
        float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
        float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
        float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
        float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
        float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
        float n111 = hash31(i + vec3(1.0, 1.0, 1.0));

        float nx00 = mix(n000, n100, f.x);
        float nx10 = mix(n010, n110, f.x);
        float nx01 = mix(n001, n101, f.x);
        float nx11 = mix(n011, n111, f.x);
        float nxy0 = mix(nx00, nx10, f.y);
        float nxy1 = mix(nx01, nx11, f.y);
        return mix(nxy0, nxy1, f.z);
      }

      float fbmFire(vec3 p) {
        float sum = 0.0;
        float amp = 0.55;
        for (int i = 0; i < 4; i++) {
          sum += amp * noise3D(p);
          p = p * 2.05 + vec3(1.7, 3.1, 2.3);
          amp *= 0.48;
        }
        return sum;
      }

      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float rim = abs(dot(normalize(vWorldNormal), viewDir));
        float softVolume = pow(clamp(rim, 0.0, 1.0), 1.35);

        if (uMode > 0.5) {
          // Supersonic Nitro Plasma Jet along -Z
          float axial = clamp(-vLocalPos.z / 1.5, 0.0, 1.0);
          vec3 samplePos = vec3(vLocalPos.xy * 4.5, vLocalPos.z * 2.4 + uTime * uSpeed);
          float turb = fbmFire(samplePos);
          float shockDiamond = 0.65 + 0.35 * cos(axial * 22.0 - uTime * 28.0);
          float density = softVolume * (1.0 - smoothstep(0.35, 1.0, axial)) * (0.55 + turb * 0.65) * shockDiamond;

          vec3 colOuter = vec3(0.08, 0.38, 1.0);
          vec3 colMid = vec3(0.22, 0.84, 1.0);
          vec3 colCore = vec3(0.95, 0.99, 1.0);
          vec3 col = mix(colOuter, colMid, smoothstep(0.18, 0.58, density));
          col = mix(col, colCore, smoothstep(0.55, 0.95, density * (1.15 - axial)));
          gl_FragColor = vec4(col * uIntensity, clamp(density * 1.45, 0.0, 1.0));
        } else {
          // Buoyant Rising Fire Plume along +Y
          float h = clamp(vUv.y, 0.0, 1.0);
          vec3 samplePos = vec3(vWorldPos.x * 0.65, vWorldPos.y * 0.55 - uTime * uSpeed, vWorldPos.z * 0.65);
          float f1 = fbmFire(samplePos);
          float f2 = fbmFire(samplePos * 2.1 - vec3(0.0, uTime * uSpeed * 0.6, 0.0));
          float n = f1 * 0.68 + f2 * 0.32;

          float taper = (1.0 - smoothstep(0.15, 0.98, h)) * smoothstep(0.0, 0.12, h);
          float density = clamp(softVolume * taper * (n * 1.65 + 0.15), 0.0, 1.0);

          vec3 colSmoke = vec3(0.45, 0.08, 0.02);
          vec3 colOrange = vec3(1.0, 0.36, 0.04);
          vec3 colYellow = vec3(1.0, 0.84, 0.24);
          vec3 colWhite = vec3(1.0, 0.98, 0.88);

          vec3 col = mix(colSmoke, colOrange, smoothstep(0.05, 0.35, density));
          col = mix(col, colYellow, smoothstep(0.32, 0.68, density));
          col = mix(col, colWhite, smoothstep(0.68, 0.95, density));

          gl_FragColor = vec4(col * uIntensity, density);
        }
      }
    `,
  });
}

/**
 * Adds animated 3D Volumetric Fire plumes atop the Statue of Liberty torch and
 * pyro stunt-show braziers flanking major Manhattan & Bridge Stunt Ramps.
 */
export function addWorldVolumetricFires(root: THREE.Group): VolumetricFireController {
  const sharedTime = { value: 0 };
  const torchMat = createVolumetricFireMaterial('torch', sharedTime);
  const brazierFireMat = createVolumetricFireMaterial('brazier', sharedTime);
  const ironBowlMat = new THREE.MeshStandardMaterial({
    color: '#1e293b',
    metalness: 0.82,
    roughness: 0.36,
  });

  // 1. Towering Volumetric Flame on Statue of Liberty's Torch (X=-560, Z=3280)
  // Torch base tip sits at local (7.4, 110.2, 2.2) rotated by -0.35 around (-560, 1.4, 3280)
  const rotY = -0.35;
  const tx = -560 + Math.cos(rotY) * 7.4 + Math.sin(rotY) * 2.2;
  const tz = 3280 - Math.sin(rotY) * 7.4 + Math.cos(rotY) * 2.2;

  const torchPlumeGeo = new THREE.ConeGeometry(2.6, 8.2, 16, 8, true);
  torchPlumeGeo.translate(0, 4.1, 0);
  const torchInnerGeo = new THREE.ConeGeometry(1.5, 5.6, 12, 6, true);
  torchInnerGeo.translate(0, 2.8, 0);

  const torchOuter = new THREE.Mesh(torchPlumeGeo, torchMat);
  torchOuter.position.set(tx, 111.2, tz);
  const torchInner = new THREE.Mesh(torchInnerGeo, torchMat);
  torchInner.position.set(tx, 111.2, tz);
  root.add(torchOuter, torchInner);

  // 2. Pyro Stunt Brazier Volumetric Fire Columns flanking major Stunt Ramps
  const bowlGeo = new THREE.CylinderGeometry(0.95, 0.55, 0.85, 10);
  bowlGeo.translate(0, 0.425, 0);
  const flameOuterGeo = new THREE.ConeGeometry(1.15, 4.4, 14, 6, true);
  flameOuterGeo.translate(0, 2.2, 0);
  const flameCoreGeo = new THREE.ConeGeometry(0.68, 3.0, 10, 4, true);
  flameCoreGeo.translate(0, 1.5, 0);

  for (let i = 0; i < STUNT_RAMPS.length; i++) {
    const r = STUNT_RAMPS[i];
    const sinH = Math.sin(r.heading);
    const cosH = Math.cos(r.heading);
    // Flanking launch lip edges of each ramp
    const lipForward = r.length * 0.42;
    const lipSide = r.width * 0.58;

    for (const side of [-1, 1]) {
      const bx = r.x + sinH * lipForward + cosH * side * lipSide;
      const bz = r.z + cosH * lipForward - sinH * side * lipSide;
      const by = baseTerrainHeight(bx, bz, false);

      const bowl = new THREE.Mesh(bowlGeo, ironBowlMat);
      bowl.position.set(bx, by, bz);

      const outer = new THREE.Mesh(flameOuterGeo, brazierFireMat);
      outer.position.set(bx, by + 0.65, bz);
      outer.rotation.y = side * 0.8 + i;

      const core = new THREE.Mesh(flameCoreGeo, brazierFireMat);
      core.position.set(bx, by + 0.65, bz);
      core.rotation.y = -side * 0.6 + i;

      root.add(bowl, outer, core);
    }
  }

  return {
    update: (elapsed: number) => {
      sharedTime.value = elapsed;
    },
  };
}
