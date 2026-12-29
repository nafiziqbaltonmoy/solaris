import * as THREE from 'three';
import { MISSIONS } from './catalog';
import { addHardSurfaceStreetProps } from './hardSurfaceProps';
import { fbm2D } from './noise';
import { addProceduralNYCSkyline } from './proceduralArchitecture';
import type { ProceduralTexturePack } from './textures';
import type { TimeOfDay } from './types';
import { addWorldVolumetricFires } from './volumetricFire';
import {
  baseTerrainHeight,
  BRIDGE_END_X,
  BRIDGE_START_X,
  BROOKLYN_BRIDGE_Z,
  CENTRAL_PARK_BOUNDS,
  getBridgeDeckHeight,
  getWorldLayout,
  MANHATTAN_AVENUES_X,
  MANHATTAN_BRIDGE_Z,
  MANHATTAN_STREETS_Z,
  STUNT_RAMPS,
} from './worldData';

export interface BuiltWorld {
  root: THREE.Group;
  skyMesh: THREE.Mesh;
  skyUniforms: {
    uTopColor: { value: THREE.Color };
    uMidColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uSunColor: { value: THREE.Color };
    uCloudLightColor: { value: THREE.Color };
    uCloudShadowColor: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uNightFactor: { value: number };
    uRainFactor: { value: number };
    uTime: { value: number };
  };
  planarUniforms: {
    uReflectionMap: { value: THREE.Texture | null };
    uReflectionMatrix: { value: THREE.Matrix4 };
    uReflectionStrength: { value: number };
    uWetness: { value: number };
  };
  waterTimeUniform: { value: number };
  missionBeacons: Map<string, THREE.Group>;
  streetLampMat: THREE.MeshStandardMaterial;
  buildingMat: THREE.MeshStandardMaterial;
  timesSquareMat: THREE.MeshStandardMaterial;
  roadMat: THREE.MeshStandardMaterial;
  intersectionMat: THREE.MeshStandardMaterial;
  setTimeOfDay: (
    tod: TimeOfDay,
    sunLight: THREE.DirectionalLight,
    hemiLight: THREE.HemisphereLight,
    scene: THREE.Scene,
  ) => void;
  updateDynamicWorld: (dt: number, elapsed: number, playerX: number, playerZ: number) => void;
}

const ROAD_Y = 1.28;

function seededRand(seedInit: number): () => number {
  let seed = seedInit;
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

interface SssUniforms {
  uSssSunDir: { value: THREE.Vector3 };
  uSssColor: { value: THREE.Color };
  uSssStrength: { value: number };
}

interface PlanarUniforms {
  uReflectionMap: { value: THREE.Texture | null };
  uReflectionMatrix: { value: THREE.Matrix4 };
  uReflectionStrength: { value: number };
  uWetness: { value: number };
}

function injectSubsurfaceScattering(
  material: THREE.MeshStandardMaterial,
  sssUniforms: SssUniforms,
  tintHex: string,
  wrapAmount: number,
  transPower: number,
  transScale: number,
  cacheTag: string,
): void {
  const localTint = new THREE.Color(tintHex);
  material.customProgramCacheKey = () => `sss_${cacheTag}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSssSunDir = sssUniforms.uSssSunDir;
    shader.uniforms.uSssColor = sssUniforms.uSssColor;
    shader.uniforms.uSssStrength = sssUniforms.uSssStrength;
    shader.uniforms.uSssLocalTint = { value: localTint };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vSssWorldPos;
         varying vec3 vSssWorldNormal;`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
         vec4 sssWp = vec4(transformed, 1.0);
         vec3 sssWn = objectNormal;
         #ifdef USE_INSTANCING
           sssWp = instanceMatrix * sssWp;
           sssWn = mat3(instanceMatrix) * sssWn;
         #endif
         sssWp = modelMatrix * sssWp;
         vSssWorldPos = sssWp.xyz;
         vSssWorldNormal = normalize(mat3(modelMatrix) * sssWn);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform vec3 uSssSunDir;
         uniform vec3 uSssColor;
         uniform float uSssStrength;
         uniform vec3 uSssLocalTint;
         varying vec3 vSssWorldPos;
         varying vec3 vSssWorldNormal;`,
      )
      .replace(
        '#include <opaque_fragment>',
        `vec3 sssL = normalize(uSssSunDir);
         vec3 sssV = normalize(cameraPosition - vSssWorldPos);
         vec3 sssN = normalize(vSssWorldNormal);
         vec3 sssH = normalize(sssL + sssN * 0.45);
         float sssTrans = pow(clamp(dot(sssV, -sssH), 0.0, 1.0), ${transPower.toFixed(2)}) * ${transScale.toFixed(3)};
         float sssWrap = clamp((dot(sssN, sssL) + ${wrapAmount.toFixed(2)}) / ${(1 + wrapAmount).toFixed(2)}, 0.0, 1.0) * 0.22;
         outgoingLight += diffuseColor.rgb * uSssLocalTint * uSssColor * uSssStrength * (sssTrans + sssWrap);
         #include <opaque_fragment>`,
      );
  };
}

function injectPlanarReflections(
  material: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
  planarUniforms: PlanarUniforms,
  isWater: boolean,
  cacheTag: string,
  waterTimeUniform: { value: number },
): void {
  material.customProgramCacheKey = () => `planar_wet_${cacheTag}_${isWater ? 'w' : 'r'}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uReflectionMap = planarUniforms.uReflectionMap;
    shader.uniforms.uReflectionMatrix = planarUniforms.uReflectionMatrix;
    shader.uniforms.uReflectionStrength = planarUniforms.uReflectionStrength;
    shader.uniforms.uWetness = planarUniforms.uWetness;
    shader.uniforms.uWaterTime = waterTimeUniform;

    if (isWater) {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uWaterTime;
           uniform mat4 uReflectionMatrix;
           varying float vWaveCrest;
           varying vec4 vReflClip;
           varying vec3 vPlanarWorldPos;
           float waterHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
           float waterNoise(vec2 p) {
             vec2 i = floor(p); vec2 f = fract(p);
             vec2 u = f * f * (3.0 - 2.0 * f);
             return mix(mix(waterHash(i), waterHash(i + vec2(1.0, 0.0)), u.x),
                        mix(waterHash(i + vec2(0.0, 1.0)), waterHash(i + vec2(1.0, 1.0)), u.x), u.y);
           }`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           float chop = waterNoise(position.xz * 0.032 + vec2(uWaterTime * 0.45, -uWaterTime * 0.32)) * 0.34;
           float chop2 = waterNoise(position.xz * 0.075 - vec2(uWaterTime * 0.62, uWaterTime * 0.48)) * 0.18;
           float swell = sin(position.x * 0.038 + uWaterTime * 1.3) * 0.22
                       + cos(position.z * 0.034 + uWaterTime * 1.02) * 0.18;
           float disp = swell + chop + chop2 - 0.22;
           transformed.y += disp;
           vWaveCrest = smoothstep(0.18, 0.56, disp);`,
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
           vec4 planarWp = modelMatrix * vec4(transformed, 1.0);
           vPlanarWorldPos = planarWp.xyz;
           vReflClip = uReflectionMatrix * planarWp;`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform sampler2D uReflectionMap;
           uniform float uReflectionStrength;
           uniform float uWetness;
           varying float vWaveCrest;
           varying vec4 vReflClip;
           varying vec3 vPlanarWorldPos;`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.22, 0.54, 0.66), vWaveCrest * 0.42);`,
        )
        .replace(
          '#include <opaque_fragment>',
          `if (uReflectionStrength > 0.001 && vReflClip.w > 0.001) {
             vec2 projUv = (vReflClip.xy / vReflClip.w) * 0.5 + 0.5;
             projUv += vec2(normal.x, normal.z) * 0.055;
             if (projUv.x > 0.002 && projUv.x < 0.998 && projUv.y > 0.002 && projUv.y < 0.998) {
               vec3 reflSample = texture2D(uReflectionMap, projUv).rgb;
               vec3 viewV = normalize(cameraPosition - vPlanarWorldPos);
               float fresnel = clamp(0.16 + 0.84 * pow(1.0 - max(dot(normalize(normal), viewV), 0.0), 3.4), 0.0, 1.0);
               outgoingLight = mix(outgoingLight, reflSample, fresnel * uReflectionStrength * 0.68);
             }
           }
           #include <opaque_fragment>`,
        );
    } else {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform mat4 uReflectionMatrix;
           varying vec4 vReflClip;
           varying vec3 vPlanarWorldPos;`,
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
           vec4 planarWp = modelMatrix * vec4(transformed, 1.0);
           vPlanarWorldPos = planarWp.xyz;
           vReflClip = uReflectionMatrix * planarWp;`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform sampler2D uReflectionMap;
           uniform float uReflectionStrength;
           uniform float uWetness;
           uniform float uWaterTime;
           varying vec4 vReflClip;
           varying vec3 vPlanarWorldPos;
           float roadReflHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
           float roadReflNoise(vec2 p) {
             vec2 i = floor(p); vec2 f = fract(p);
             vec2 u = f * f * (3.0 - 2.0 * f);
             return mix(mix(roadReflHash(i), roadReflHash(i + vec2(1.0, 0.0)), u.x),
                        mix(roadReflHash(i + vec2(0.0, 1.0)), roadReflHash(i + vec2(1.0, 1.0)), u.x), u.y);
           }
           float sampleWetPuddleMask(vec2 xz) {
             float p1 = roadReflNoise(xz * 0.065);
             float p2 = roadReflNoise(xz * 0.17 + vec2(4.1, 7.3));
             float pNoise = p1 * 0.68 + p2 * 0.32;
             return smoothstep(mix(0.68, 0.28, uWetness), mix(0.90, 0.58, uWetness), pNoise);
           }
           float sampleRainRippleRing(vec2 xz, float time) {
             vec2 cell = floor(xz * 1.45);
             vec2 local = fract(xz * 1.45) - 0.5;
             float h = roadReflHash(cell);
             float t = fract(time * 1.35 + h * 6.2831);
             float dist = length(local - vec2(roadReflHash(cell + 3.1) - 0.5, roadReflHash(cell + 9.7) - 0.5) * 0.4);
             float wave = sin((dist - t * 0.46) * 42.0) * smoothstep(0.45, 0.0, dist) * (1.0 - t);
             return wave;
           }`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           float wetPuddleAlbedo = sampleWetPuddleMask(vPlanarWorldPos.xz);
           float porosityDarken = mix(1.0, mix(0.68, 0.44, wetPuddleAlbedo), uWetness);
           diffuseColor.rgb *= porosityDarken;`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
           float wetPuddleRough = sampleWetPuddleMask(vPlanarWorldPos.xz);
           float wetTargetRough = mix(0.44, 0.055, wetPuddleRough);
           roughnessFactor = mix(roughnessFactor, wetTargetRough, clamp(uWetness * 1.15, 0.0, 1.0));`,
        )
        .replace(
          '#include <opaque_fragment>',
          `if (uWetness > 0.02 && vPlanarWorldPos.y < 1.85) {
             float puddle = sampleWetPuddleMask(vPlanarWorldPos.xz);
             float ripple = uWetness > 0.45 ? sampleRainRippleRing(vPlanarWorldPos.xz, uWaterTime) * puddle * (uWetness - 0.45) * 0.22 : 0.0;
             if (uReflectionStrength > 0.001 && vReflClip.w > 0.001) {
               vec2 projUv = (vReflClip.xy / vReflClip.w) * 0.5 + 0.5;
               projUv += vec2(normal.x, normal.z) * mix(0.022, 0.004, puddle) + vec2(ripple * 0.015);
               if (projUv.x > 0.002 && projUv.x < 0.998 && projUv.y > 0.002 && projUv.y < 0.998) {
                 vec3 reflSample = texture2D(uReflectionMap, projUv).rgb;
                 vec3 viewV = normalize(cameraPosition - vPlanarWorldPos);
                 float fresnel = clamp(0.10 + 0.90 * pow(1.0 - max(viewV.y, 0.0), 3.0), 0.0, 1.0);
                 float mirrorAmt = clamp((puddle * 0.72 + uWetness * 0.24) * fresnel * uReflectionStrength, 0.0, 0.82);
                 outgoingLight = mix(outgoingLight, reflSample, mirrorAmt);
               }
             } else {
               outgoingLight += vec3(0.45, 0.55, 0.68) * max(0.0, ripple) * 0.4;
             }
           }
           #include <opaque_fragment>`,
        );
    }
  };
}

export function buildOpenWorld(
  textures: ProceduralTexturePack,
  isSoftwareGl: boolean,
): BuiltWorld {
  const layout = getWorldLayout();
  layout.colliders = [];
  layout.boxColliders = [];
  const root = new THREE.Group();

  // Explicit channel 0 so baked AO maps sample standard UVs cleanly
  textures.asphaltAoMap.channel = 0;
  textures.concreteAoMap.channel = 0;
  textures.buildingAoMap.channel = 0;

  const planarUniforms: PlanarUniforms = {
    uReflectionMap: { value: null },
    uReflectionMatrix: { value: new THREE.Matrix4() },
    uReflectionStrength: { value: isSoftwareGl ? 0.0 : 1.0 },
    uWetness: { value: 0.16 },
  };

  const sssUniforms: SssUniforms = {
    uSssSunDir: { value: new THREE.Vector3(0.6, 0.2, -0.77).normalize() },
    uSssColor: { value: new THREE.Color('#ffd39e') },
    uSssStrength: { value: 1.0 },
  };

  // =========================================================================
  // 1. 10x10KM ATMOSPHERIC SKY DOME WITH CLOUDS, STARS & STORM STATE
  // =========================================================================
  const skyUniforms = {
    uTopColor: { value: new THREE.Color('#193664') },
    uMidColor: { value: new THREE.Color('#5a7da8') },
    uHorizonColor: { value: new THREE.Color('#f4a26c') },
    uSunColor: { value: new THREE.Color('#fff1cc') },
    uCloudLightColor: { value: new THREE.Color('#ffd3a8') },
    uCloudShadowColor: { value: new THREE.Color('#525b78') },
    uSunDir: { value: new THREE.Vector3(0.6, 0.2, -0.77).normalize() },
    uNightFactor: { value: 0.0 },
    uRainFactor: { value: 0.0 },
    uTime: { value: 0.0 },
  };
  const skyGeo = new THREE.SphereGeometry(5600, 36, 24);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunColor;
      uniform vec3 uCloudLightColor;
      uniform vec3 uCloudShadowColor;
      uniform vec3 uSunDir;
      uniform float uNightFactor;
      uniform float uRainFactor;
      uniform float uTime;
      varying vec3 vWorldDir;

      vec2 hashGrad(vec2 p) {
        p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
        return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
      }

      // Smooth 2D Simplex-style gradient noise in GLSL
      float snoise2(vec2 p) {
        const float K1 = 0.366025404; // (sqrt(3)-1)/2
        const float K2 = 0.211324865; // (3-sqrt(3))/6
        vec2 i = floor(p + (p.x + p.y) * K1);
        vec2 a = p - i + (i.x + i.y) * K2;
        float m = step(a.y, a.x);
        vec2 o = vec2(m, 1.0 - m);
        vec2 b = a - o + K2;
        vec2 c = a - 1.0 + 2.0 * K2;
        vec3 h = max(0.5 - vec3(dot(a, a), dot(b, b), dot(c, c)), 0.0);
        vec3 n = h * h * h * h * vec3(dot(a, hashGrad(i)), dot(b, hashGrad(i + o)), dot(c, hashGrad(i + 1.0)));
        return dot(n, vec3(70.0)) * 0.5 + 0.5;
      }

      float fbmCloud(vec2 p) {
        float v = 0.0;
        float a = 0.52;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 4; i++) {
          v += a * snoise2(p);
          p = rot * p * 2.04 + vec2(1.7, 9.2);
          a *= 0.48;
        }
        return v;
      }

      float hash3(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);

        vec3 sky = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));
        sky = mix(sky, uTopColor, smoothstep(0.22, 0.88, h));

        vec3 sDir = normalize(uSunDir);
        float sunDot = max(dot(dir, sDir), 0.0);
        float sunClear = (1.0 - uNightFactor * 0.72) * (1.0 - uRainFactor * 0.85);
        sky += uSunColor * pow(sunDot, 7.0) * 0.32 * sunClear;
        sky += uSunColor * pow(sunDot, 48.0) * 0.55 * sunClear;
        sky += uSunColor * smoothstep(0.9975, 0.9994, sunDot) * 1.85 * sunClear;
        sky = mix(sky, uHorizonColor * 1.05, pow(1.0 - h, 4.5) * 0.35);

        if (dir.y > 0.03) {
          vec2 cloudUv = dir.xz / (dir.y + 0.18) * 1.4;
          vec2 warp = vec2(
            fbmCloud(cloudUv * 0.65 + vec2(uTime * 0.004, 0.0)),
            fbmCloud(cloudUv * 0.65 + vec2(5.2, 1.3 - uTime * 0.003))
          );
          cloudUv += warp * 0.42 + vec2(uTime * (0.009 + uRainFactor * 0.018), uTime * 0.0035);
          float c1 = fbmCloud(cloudUv);
          float c2 = fbmCloud(cloudUv * 2.25 - vec2(uTime * 0.0055, 0.0));
          float threshold = mix(0.45, 0.24, uRainFactor);
          float density = smoothstep(threshold, 0.77, c1 * 0.7 + c2 * 0.3);
          float horizonFade = smoothstep(0.03, 0.22, dir.y);
          density *= horizonFade * (1.0 - uNightFactor * 0.45);

          float lit = clamp(0.32 + pow(sunDot, 2.5) * 0.68 * (1.0 - uRainFactor * 0.8) + (c2 - 0.42) * 0.55, 0.0, 1.0);
          vec3 cloudCol = mix(uCloudShadowColor, uCloudLightColor, lit);
          sky = mix(sky, cloudCol, density * mix(0.84, 0.96, uRainFactor));
        }

        if (uNightFactor > 0.15 && uRainFactor < 0.2 && dir.y > 0.08) {
          vec3 grid = floor(dir * 290.0);
          float s = hash3(grid);
          if (s > 0.9968) {
            float twinkle = 0.7 + 0.3 * sin(uTime * 2.0 + s * 90.0);
            sky += vec3(0.88, 0.94, 1.0) * uNightFactor * twinkle * smoothstep(0.08, 0.35, dir.y);
          }
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  root.add(skyMesh);

  // =========================================================================
  // 2. HUDSON RIVER, EAST RIVER & NEW YORK HARBOR WATER (PLANAR REFLECTIVE)
  // =========================================================================
  const waterTimeUniform = { value: 0 };
  textures.waterNormal.repeat.set(95, 95);
  const waterGeo = new THREE.PlaneGeometry(11500, 11500, 84, 84);
  waterGeo.rotateX(-Math.PI / 2);

  const oceanMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#0a465c'),
    normalMap: textures.waterNormal,
    normalScale: new THREE.Vector2(1.3, 1.3),
    roughness: 0.1,
    metalness: 0.2,
    clearcoat: 1.0,
    clearcoatRoughness: 0.07,
    envMapIntensity: 1.9,
  });
  if (!isSoftwareGl) {
    injectPlanarReflections(oceanMat, planarUniforms, true, 'ocean', waterTimeUniform);
  }
  const oceanMesh = new THREE.Mesh(waterGeo, oceanMat);
  oceanMesh.position.set(0, -1.6, 0);
  oceanMesh.receiveShadow = true;
  root.add(oceanMesh);

  // =========================================================================
  // 3. MANHATTAN ISLAND, BROOKLYN, LIBERTY ISLAND, NJ PALISADES & CENTRAL PARK
  // =========================================================================
  const concreteMat = new THREE.MeshStandardMaterial({
    map: textures.concreteMap,
    normalMap: textures.concreteNormal,
    normalScale: new THREE.Vector2(0.75, 0.75),
    aoMap: textures.concreteAoMap,
    aoMapIntensity: 0.65,
    color: '#9aa3ad',
    roughness: 0.84,
    metalness: 0.06,
  });
  const urbanGroundMat = new THREE.MeshStandardMaterial({
    map: textures.concreteMap,
    normalMap: textures.concreteNormal,
    aoMap: textures.concreteAoMap,
    aoMapIntensity: 0.62,
    color: '#474e59',
    roughness: 0.88,
    metalness: 0.05,
  });
  injectPlanarReflections(urbanGroundMat, planarUniforms, false, 'sidewalk', waterTimeUniform);

  // Manhattan Island Extruded Seawall Deck (top at y = 1.14, cleanly 0.14m below ROAD_Y)
  const manhattanShape = new THREE.Shape();
  manhattanShape.moveTo(-745, -2650);
  manhattanShape.lineTo(745, -2650);
  manhattanShape.lineTo(745, 1950);
  manhattanShape.quadraticCurveTo(690, 2240, 360, 2320);
  manhattanShape.lineTo(-360, 2320);
  manhattanShape.quadraticCurveTo(-690, 2240, -745, 1950);
  manhattanShape.closePath();

  const manhattanGeo = new THREE.ExtrudeGeometry(manhattanShape, {
    depth: 3.6,
    bevelEnabled: false,
    curveSegments: 16,
  });
  manhattanGeo.rotateX(Math.PI / 2);
  const manhattanDeck = new THREE.Mesh(manhattanGeo, urbanGroundMat);
  manhattanDeck.position.y = 1.14;
  manhattanDeck.receiveShadow = true;
  root.add(manhattanDeck);

  // Brooklyn / Queens Eastern Landmass (X: 1455..4850, Z: -2400..3900, top = 1.14)
  const brooklynDeck = new THREE.Mesh(new THREE.BoxGeometry(3395, 3.6, 6300), urbanGroundMat);
  brooklynDeck.position.set(1455 + 3395 * 0.5, -0.66, 750);
  brooklynDeck.receiveShadow = true;
  root.add(brooklynDeck);

  // Liberty Island & Ellis Island Landmass Platforms
  const libertyDeck = new THREE.Mesh(new THREE.CylinderGeometry(148, 156, 3.8, 24), concreteMat);
  libertyDeck.position.set(-560, -0.5, 3280);
  libertyDeck.receiveShadow = true;
  const ellisDeck = new THREE.Mesh(new THREE.CylinderGeometry(114, 122, 3.8, 20), concreteMat);
  ellisDeck.position.set(-740, -0.5, 2820);
  ellisDeck.receiveShadow = true;
  root.add(libertyDeck, ellisDeck);

  // New Jersey Palisades Cliffs across the Hudson River (X: -4850..-1780, Z: -4500..4500)
  const njGeo = new THREE.PlaneGeometry(3070, 9000, 48, 72);
  njGeo.rotateX(-Math.PI / 2);
  const njPos = njGeo.attributes.position as THREE.BufferAttribute;
  const njColors = new Float32Array(njPos.count * 3);
  const colGrass = new THREE.Color('#445c39');
  const colBasalt = new THREE.Color('#5a534c');
  const colTmp = new THREE.Color();
  for (let i = 0; i < njPos.count; i++) {
    const wx = njPos.getX(i) - 3315;
    const wz = njPos.getZ(i);
    const h = baseTerrainHeight(wx, wz, false);
    njPos.setY(i, h);
    const nShade = fbm2D(wx * 0.004, wz * 0.004, 3) * 0.5 + 0.5;
    const rockMix = h > 6 && h < 34 ? 0.65 : 0.15;
    colTmp.copy(colGrass).lerp(colBasalt, rockMix).multiplyScalar(0.84 + nShade * 0.32);
    njColors[i * 3] = colTmp.r;
    njColors[i * 3 + 1] = colTmp.g;
    njColors[i * 3 + 2] = colTmp.b;
  }
  njGeo.setAttribute('color', new THREE.BufferAttribute(njColors, 3));
  njGeo.computeVertexNormals();
  const njMat = new THREE.MeshStandardMaterial({
    map: textures.terrainDetail,
    normalMap: textures.terrainNormal,
    vertexColors: true,
    roughness: 0.94,
  });
  injectSubsurfaceScattering(njMat, sssUniforms, '#9ec96b', 0.45, 4.0, 0.42, 'njturf');
  const njMesh = new THREE.Mesh(njGeo, njMat);
  njMesh.position.set(-3315, 0, 0);
  njMesh.receiveShadow = true;
  root.add(njMesh);

  // Central Park Sculpted Rolling Meadow + Reservoir Lake (FBM elevation + SSS grass backlight)
  const cpWidth = CENTRAL_PARK_BOUNDS.maxX - CENTRAL_PARK_BOUNDS.minX - 28;
  const cpLen = CENTRAL_PARK_BOUNDS.maxZ - CENTRAL_PARK_BOUNDS.minZ - 28;
  const cpCx = (CENTRAL_PARK_BOUNDS.minX + CENTRAL_PARK_BOUNDS.maxX) * 0.5;
  const cpCz = (CENTRAL_PARK_BOUNDS.minZ + CENTRAL_PARK_BOUNDS.maxZ) * 0.5;

  const cpGeo = new THREE.PlaneGeometry(cpWidth, cpLen, 48, 84);
  cpGeo.rotateX(-Math.PI / 2);
  const cpPos = cpGeo.attributes.position as THREE.BufferAttribute;
  const cpColors = new Float32Array(cpPos.count * 3);
  for (let i = 0; i < cpPos.count; i++) {
    const wx = cpPos.getX(i) + cpCx;
    const wz = cpPos.getZ(i) + cpCz;
    const h = baseTerrainHeight(wx, wz, false);
    cpPos.setY(i, h + 0.06);
    const nGrass = fbm2D(wx * 0.015, wz * 0.015, 3) * 0.5 + 0.5;
    const rockTint = h > 4.2 ? 0.35 : 0;
    colTmp.setRGB(0.88 + nGrass * 0.18, 0.92 + nGrass * 0.16, 0.85 + nGrass * 0.12);
    if (rockTint > 0) colTmp.lerp(colBasalt, rockTint);
    cpColors[i * 3] = colTmp.r;
    cpColors[i * 3 + 1] = colTmp.g;
    cpColors[i * 3 + 2] = colTmp.b;
  }
  cpGeo.setAttribute('color', new THREE.BufferAttribute(cpColors, 3));
  cpGeo.computeVertexNormals();
  const cpMat = new THREE.MeshStandardMaterial({
    map: textures.parkGrassMap,
    normalMap: textures.terrainNormal,
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
  });
  injectSubsurfaceScattering(cpMat, sssUniforms, '#aee86b', 0.45, 3.8, 0.48, 'cpturf');
  const cpMesh = new THREE.Mesh(cpGeo, cpMat);
  cpMesh.position.set(cpCx, 0, cpCz);
  cpMesh.receiveShadow = true;
  root.add(cpMesh);

  // Central Park Jacqueline Kennedy Onassis Reservoir Lake
  const reservoir = new THREE.Mesh(
    new THREE.CircleGeometry(132, 32),
    new THREE.MeshPhysicalMaterial({
      color: '#0c5c75',
      normalMap: textures.waterNormal,
      roughness: 0.08,
      clearcoat: 1.0,
    }),
  );
  reservoir.rotation.x = -Math.PI / 2;
  reservoir.position.set(10, 0.85, -780);
  root.add(reservoir);

  // =========================================================================
  // 4. NON-OVERLAPPING NYC ROAD NETWORK, INTERSECTION PADS & BRIDGES
  // =========================================================================
  const roadMat = new THREE.MeshStandardMaterial({
    map: textures.asphaltMap,
    normalMap: textures.asphaltNormal,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: textures.asphaltRoughness,
    aoMap: textures.asphaltAoMap,
    aoMapIntensity: 0.72,
    roughness: 0.74,
    metalness: 0.08,
    envMapIntensity: 1.15,
  });
  const intersectionMat = new THREE.MeshStandardMaterial({
    map: textures.intersectionMap,
    normalMap: textures.asphaltNormal,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: textures.asphaltRoughness,
    aoMap: textures.asphaltAoMap,
    aoMapIntensity: 0.72,
    roughness: 0.74,
    metalness: 0.08,
    envMapIntensity: 1.15,
  });
  injectPlanarReflections(roadMat, planarUniforms, false, 'road', waterTimeUniform);
  injectPlanarReflections(intersectionMat, planarUniforms, false, 'intersection', waterTimeUniform);

  // Build exact non-overlapping Z cuts for Manhattan Avenues (split around Crosstown Streets)
  const avenueCrossZ: Array<{ center: number; halfWidth: number }> = MANHATTAN_STREETS_Z.map((z) => ({
    center: z,
    halfWidth: 12,
  }));
  const centerAveCrossZ = [
    ...avenueCrossZ,
    { center: CENTRAL_PARK_BOUNDS.minZ, halfWidth: 10 },
    { center: CENTRAL_PARK_BOUNDS.maxZ, halfWidth: 10 },
  ].sort((a, b) => a.center - b.center);

  for (const ax of MANHATTAN_AVENUES_X) {
    const startZ = -1960;
    const endZ = Math.abs(ax) > 500 ? 2020 : Math.abs(ax) > 200 ? 2232 : 2245;
    const cuts = ax === 0 ? centerAveCrossZ : avenueCrossZ;
    addSplitAxisRoad(root, 'z', ax, startZ, endZ, 26, cuts, roadMat);
  }

  // Build exact non-overlapping X cuts for Manhattan Crosstown Streets (split around Avenues + CP Loop)
  const streetCrossX: Array<{ center: number; halfWidth: number }> = MANHATTAN_AVENUES_X.map((x) => ({
    center: x,
    halfWidth: 13,
  }));
  const transverseCrossX = [
    ...streetCrossX,
    { center: CENTRAL_PARK_BOUNDS.minX, halfWidth: 10 },
    { center: CENTRAL_PARK_BOUNDS.maxX, halfWidth: 10 },
  ].sort((a, b) => a.center - b.center);

  for (const sz of MANHATTAN_STREETS_Z) {
    const halfSpan = sz > 2050 ? 480 : 695;
    const cuts = sz === -820 ? transverseCrossX : streetCrossX;
    addSplitAxisRoad(root, 'x', sz, -halfSpan, halfSpan, 24, cuts, roadMat);
  }

  // Clean NYC Crosswalk Intersection Pads where Avenues & Streets meet
  for (const ax of MANHATTAN_AVENUES_X) {
    const endZ = Math.abs(ax) > 500 ? 2020 : Math.abs(ax) > 200 ? 2232 : 2245;
    for (const sz of MANHATTAN_STREETS_Z) {
      const halfSpan = sz > 2050 ? 480 : 695;
      if (Math.abs(ax) <= halfSpan + 1 && sz <= endZ + 1) {
        addIntersectionPad(root, ax, sz, 26, 24, intersectionMat);
      }
    }
  }

  // Central Park Perimeter Drive Loop (non-overlapping segments + clean corner/transverse pads)
  const cpCrossZ = [
    { center: CENTRAL_PARK_BOUNDS.minZ, halfWidth: 10 },
    { center: -820, halfWidth: 12 },
    { center: CENTRAL_PARK_BOUNDS.maxZ, halfWidth: 10 },
  ];
  const cpCrossX = [
    { center: CENTRAL_PARK_BOUNDS.minX, halfWidth: 10 },
    { center: 0, halfWidth: 13 },
    { center: CENTRAL_PARK_BOUNDS.maxX, halfWidth: 10 },
  ];
  addSplitAxisRoad(root, 'z', CENTRAL_PARK_BOUNDS.minX, CENTRAL_PARK_BOUNDS.minZ, CENTRAL_PARK_BOUNDS.maxZ, 20, cpCrossZ, roadMat);
  addSplitAxisRoad(root, 'z', CENTRAL_PARK_BOUNDS.maxX, CENTRAL_PARK_BOUNDS.minZ, CENTRAL_PARK_BOUNDS.maxZ, 20, cpCrossZ, roadMat);
  addSplitAxisRoad(root, 'x', CENTRAL_PARK_BOUNDS.minZ, CENTRAL_PARK_BOUNDS.minX, CENTRAL_PARK_BOUNDS.maxX, 20, cpCrossX, roadMat);
  addSplitAxisRoad(root, 'x', CENTRAL_PARK_BOUNDS.maxZ, CENTRAL_PARK_BOUNDS.minX, CENTRAL_PARK_BOUNDS.maxX, 20, cpCrossX, roadMat);

  addIntersectionPad(root, CENTRAL_PARK_BOUNDS.minX, CENTRAL_PARK_BOUNDS.minZ, 20, 20, intersectionMat);
  addIntersectionPad(root, CENTRAL_PARK_BOUNDS.maxX, CENTRAL_PARK_BOUNDS.minZ, 20, 20, intersectionMat);
  addIntersectionPad(root, CENTRAL_PARK_BOUNDS.minX, CENTRAL_PARK_BOUNDS.maxZ, 20, 20, intersectionMat);
  addIntersectionPad(root, CENTRAL_PARK_BOUNDS.maxX, CENTRAL_PARK_BOUNDS.maxZ, 20, 20, intersectionMat);
  addIntersectionPad(root, CENTRAL_PARK_BOUNDS.minX, -820, 20, 24, intersectionMat);
  addIntersectionPad(root, CENTRAL_PARK_BOUNDS.maxX, -820, 20, 24, intersectionMat);
  addIntersectionPad(root, 0, CENTRAL_PARK_BOUNDS.minZ, 26, 20, intersectionMat);
  addIntersectionPad(root, 0, CENTRAL_PARK_BOUNDS.maxZ, 26, 20, intersectionMat);

  // Brooklyn / DUMBO Waterfront Roads (split strictly around bridge landings & intersections)
  const brkBridgeZs = [MANHATTAN_BRIDGE_Z, BROOKLYN_BRIDGE_Z, 2120];
  const brkCutsZ = brkBridgeZs.map((z) => ({ center: z, halfWidth: 12 }));
  addSplitAxisRoad(root, 'z', 1540, -800, 2400, 26, brkCutsZ, roadMat);
  addSplitAxisRoad(root, 'z', 1880, 600, 2300, 22, brkCutsZ, roadMat);

  const brkCutsX = [
    { center: 1540, halfWidth: 13 },
    { center: 1880, halfWidth: 11 },
  ];
  for (const bz of brkBridgeZs) {
    addSplitAxisRoad(root, 'x', bz, 1553, 2320, 24, brkCutsX, roadMat);
    addIntersectionPad(root, 1540, bz, 26, 24, intersectionMat);
    addIntersectionPad(root, 1880, bz, 22, 24, intersectionMat);
  }

  // 3 Arched Elevated East River Bridge Decks (flush at x = 693..1527 with zero overlap!)
  for (const bz of brkBridgeZs) {
    const bridgeDeck = buildBridgeRoadDeck(bz, 24, roadMat);
    bridgeDeck.receiveShadow = true;
    root.add(bridgeDeck);
  }

  // Overhead NYC Expressway Sign Gantries
  const fdrSign = buildHighwaySignGantry(textures.highwaySignMap);
  fdrSign.position.set(680, 1.2, 820);
  root.add(fdrSign);

  const westSign = buildHighwaySignGantry(textures.highwaySignMap);
  westSign.position.set(-680, 1.2, 540);
  root.add(westSign);

  // =========================================================================
  // 5. SHARED ARCHITECTURAL MATERIALS + ICONIC COMPOSITE NYC LANDMARKS
  // =========================================================================
  const buildingMat = new THREE.MeshStandardMaterial({
    map: textures.buildingFacade,
    normalMap: textures.buildingNormal,
    normalScale: new THREE.Vector2(0.8, 0.8),
    aoMap: textures.buildingAoMap,
    aoMapIntensity: 0.72,
    emissiveMap: textures.buildingEmissive,
    emissive: new THREE.Color('#ffffff'),
    emissiveIntensity: 0.36,
    roughness: 0.22,
    metalness: 0.62,
    envMapIntensity: 1.5,
  });

  const limestoneMat = new THREE.MeshStandardMaterial({
    map: textures.masonryMap,
    normalMap: textures.masonryNormal,
    normalScale: new THREE.Vector2(1.1, 1.1),
    aoMap: textures.buildingAoMap,
    aoMapIntensity: 0.65,
    roughness: 0.72,
    metalness: 0.12,
  });
  injectSubsurfaceScattering(limestoneMat, sssUniforms, '#ffe2bf', 0.5, 5.2, 0.28, 'limestone');

  const graniteMat = new THREE.MeshStandardMaterial({
    map: textures.masonryMap,
    normalMap: textures.masonryNormal,
    aoMap: textures.concreteAoMap,
    aoMapIntensity: 0.6,
    color: '#9b9184',
    roughness: 0.78,
    metalness: 0.1,
  });

  const steelMat = new THREE.MeshStandardMaterial({
    color: '#b8c4d4',
    metalness: 0.88,
    roughness: 0.26,
  });

  const timesSquareMat = new THREE.MeshStandardMaterial({
    map: textures.timesSquareMap,
    emissiveMap: textures.timesSquareEmissive,
    emissive: new THREE.Color('#ffffff'),
    emissiveIntensity: 1.15,
    roughness: 0.2,
    metalness: 0.1,
  });

  const crownBeaconMat = new THREE.MeshStandardMaterial({
    color: '#fef3c7',
    emissive: '#f59e0b',
    emissiveIntensity: 1.8,
    roughness: 0.2,
  });

  // 5A. Empire State Building (Block: X in [25, 295], Z in [285, 515])
  const empireState = buildEmpireStateBuilding(limestoneMat, buildingMat, steelMat, crownBeaconMat);
  empireState.position.set(160, 1.14, 400);
  root.add(empireState);
  layout.boxColliders.push({ minX: 105, maxX: 215, minZ: 345, maxZ: 455, kind: 'building' });

  // 5B. One World Trade Center (Block: X in [-295, -25], Z in [1565, 1955])
  const oneWtc = buildOneWTC(concreteMat, steelMat, crownBeaconMat);
  oneWtc.position.set(-160, 1.14, 1760);
  root.add(oneWtc);
  layout.boxColliders.push({ minX: -210, maxX: -110, minZ: 1710, maxZ: 1810, kind: 'building' });

  // 5C. Chrysler Building (Block: X in [345, 655], Z in [-85, 235])
  const chrysler = buildChryslerBuilding(limestoneMat, buildingMat, steelMat, crownBeaconMat);
  chrysler.position.set(500, 1.14, 80);
  root.add(chrysler);
  layout.boxColliders.push({ minX: 455, maxX: 545, minZ: 35, maxZ: 125, kind: 'building' });

  // 5D. Flatiron Building (Block: X in [25, 295], Z in [565, 995])
  const flatiron = buildFlatironBuilding(limestoneMat, concreteMat);
  flatiron.position.set(140, 1.14, 790);
  root.add(flatiron);
  layout.boxColliders.push({ minX: 105, maxX: 175, minZ: 745, maxZ: 835, kind: 'building' });

  // 5E. Times Square Illuminated Digital Billboard Towers (around 7th Ave -320 & 42nd St 260)
  const tsSpots: Array<[number, number, number]> = [
    [-265, 210, 0],
    [-375, 210, Math.PI * 0.5],
    [-265, 315, -Math.PI * 0.5],
    [-375, 315, Math.PI],
  ];
  for (const [tx, tz, rot] of tsSpots) {
    const tsTower = buildTimesSquareTower(buildingMat, timesSquareMat, concreteMat);
    tsTower.position.set(tx, 1.14, tz);
    tsTower.rotation.y = rot;
    root.add(tsTower);
    layout.boxColliders.push({
      minX: tx - 24,
      maxX: tx + 24,
      minZ: tz - 24,
      maxZ: tz + 24,
      kind: 'building',
    });
  }

  // 5F. Brooklyn Bridge Gothic Masonry Towers & Suspension Cables (Z = 1660)
  const brooklynBridge = buildBrooklynBridgeStructure(graniteMat, steelMat, crownBeaconMat);
  root.add(brooklynBridge);

  // 5G. Manhattan Bridge Blue Steel Arch Towers & Cables (Z = 1020)
  const manhattanBridge = buildManhattanBridgeStructure(concreteMat);
  root.add(manhattanBridge);

  // 5H. George Washington Bridge Northern Horizon Silhouette (Z = -2650, West Hudson)
  const gwBridge = buildGeorgeWashingtonBridge(steelMat, roadMat);
  root.add(gwBridge);

  // 5I. Statue of Liberty on Liberty Island (X = -560, Z = 3280)
  const statue = buildStatueOfLiberty(graniteMat, crownBeaconMat);
  statue.position.set(-560, 1.4, 3280);
  statue.rotation.y = -0.35;
  root.add(statue);
  layout.colliders.push({ x: -560, z: 3280, radius: 24, kind: 'building' });

  // =========================================================================
  // 6. PROCEDURAL MULTI-TIER NYC SKYLINE + HARD-SURFACE PROPS + TREES + LAMPS + VOLUMETRIC FIRE
  // =========================================================================
  addProceduralNYCSkyline(
    root,
    layout.boxColliders,
    buildingMat,
    limestoneMat,
    concreteMat,
    steelMat,
    crownBeaconMat,
  );
  addCentralParkTrees(root, textures, sssUniforms);

  const streetLampMat = new THREE.MeshStandardMaterial({
    color: '#fffbeb',
    emissive: '#fbbf24',
    emissiveIntensity: 0.9,
    roughness: 0.15,
  });
  addNYCStreetlamps(root, streetLampMat);
  const hardSurfaceProps = addHardSurfaceStreetProps(root);
  const volumetricFires = addWorldVolumetricFires(root);

  // =========================================================================
  // 7. STUNT RAMPS & 6 WORLD MISSION BEACONS
  // =========================================================================
  const rampDeckMat = new THREE.MeshStandardMaterial({
    map: textures.rampDeck,
    normalMap: textures.concreteNormal,
    normalScale: new THREE.Vector2(0.4, 0.4),
    roughness: 0.44,
    metalness: 0.42,
  });
  const rampFrameMat = new THREE.MeshStandardMaterial({
    color: '#2e3748',
    roughness: 0.48,
    metalness: 0.74,
  });
  const rampGlowMat = new THREE.MeshStandardMaterial({
    color: '#38bdf8',
    emissive: '#0ea5e9',
    emissiveIntensity: 1.25,
    roughness: 0.2,
    metalness: 0.2,
  });
  for (const r of STUNT_RAMPS) {
    const rampObj = buildStuntRamp(r.width, r.length, r.height, rampDeckMat, rampFrameMat, rampGlowMat);
    rampObj.position.set(r.x, baseTerrainHeight(r.x, r.z, false), r.z);
    rampObj.rotation.y = r.heading;
    root.add(rampObj);
  }

  const missionBeacons = new Map<string, THREE.Group>();
  for (const m of MISSIONS) {
    const beacon = buildMissionBeacon(m.color);
    const by = baseTerrainHeight(m.beaconPos.x, m.beaconPos.z, false);
    beacon.position.set(m.beaconPos.x, by + 0.15, m.beaconPos.z);
    root.add(beacon);
    missionBeacons.set(m.id, beacon);
  }

  // =========================================================================
  // 8. ATMOSPHERE & WEATHER PRESETS (Sunset, Day, Night, Stormy Rain)
  // =========================================================================
  const setTimeOfDay = (
    tod: TimeOfDay,
    sunLight: THREE.DirectionalLight,
    hemiLight: THREE.HemisphereLight,
    scene: THREE.Scene,
  ) => {
    if (tod === 'sunset') {
      skyUniforms.uTopColor.value.set('#16315e');
      skyUniforms.uMidColor.value.set('#5a7ba6');
      skyUniforms.uHorizonColor.value.set('#f29e65');
      skyUniforms.uSunColor.value.set('#fff1c4');
      skyUniforms.uCloudLightColor.value.set('#ffd4a6');
      skyUniforms.uCloudShadowColor.value.set('#4c5875');
      skyUniforms.uSunDir.value.set(0.62, 0.19, -0.76).normalize();
      skyUniforms.uNightFactor.value = 0.0;
      skyUniforms.uRainFactor.value = 0.0;

      sunLight.color.set('#ffd096');
      sunLight.intensity = 2.85;
      hemiLight.color.set('#84b4e3');
      hemiLight.groundColor.set('#5c412e');
      hemiLight.intensity = 0.9;

      oceanMat.color.set('#0b4c63');
      roadMat.roughness = 0.66;
      intersectionMat.roughness = 0.66;
      planarUniforms.uWetness.value = 0.16;
      sssUniforms.uSssColor.value.set('#ffd29c');
      sssUniforms.uSssStrength.value = 1.05;

      scene.background = new THREE.Color('#de966d');
      scene.fog = new THREE.FogExp2('#da936c', 0.00038);
      streetLampMat.emissiveIntensity = 0.9;
      buildingMat.emissiveIntensity = 0.42;
      timesSquareMat.emissiveIntensity = 1.25;
    } else if (tod === 'day') {
      skyUniforms.uTopColor.value.set('#155cc4');
      skyUniforms.uMidColor.value.set('#5ea8e8');
      skyUniforms.uHorizonColor.value.set('#cbe7fa');
      skyUniforms.uSunColor.value.set('#ffffff');
      skyUniforms.uCloudLightColor.value.set('#ffffff');
      skyUniforms.uCloudShadowColor.value.set('#9ab4cf');
      skyUniforms.uSunDir.value.set(0.36, 0.82, -0.44).normalize();
      skyUniforms.uNightFactor.value = 0.0;
      skyUniforms.uRainFactor.value = 0.0;

      sunLight.color.set('#fffaf0');
      sunLight.intensity = 3.05;
      hemiLight.color.set('#b7e0ff');
      hemiLight.groundColor.set('#6e685c');
      hemiLight.intensity = 1.05;

      oceanMat.color.set('#0a5f7a');
      roadMat.roughness = 0.82;
      intersectionMat.roughness = 0.82;
      planarUniforms.uWetness.value = 0.06;
      sssUniforms.uSssColor.value.set('#fff7df');
      sssUniforms.uSssStrength.value = 0.95;

      scene.background = new THREE.Color('#c2e3fa');
      scene.fog = new THREE.FogExp2('#c0e0f7', 0.00032);
      streetLampMat.emissiveIntensity = 0.08;
      buildingMat.emissiveIntensity = 0.08;
      timesSquareMat.emissiveIntensity = 0.75;
    } else if (tod === 'night') {
      skyUniforms.uTopColor.value.set('#050914');
      skyUniforms.uMidColor.value.set('#101d38');
      skyUniforms.uHorizonColor.value.set('#1e3154');
      skyUniforms.uSunColor.value.set('#b4d2ff');
      skyUniforms.uCloudLightColor.value.set('#334d75');
      skyUniforms.uCloudShadowColor.value.set('#0c1424');
      skyUniforms.uSunDir.value.set(-0.45, 0.36, -0.8).normalize();
      skyUniforms.uNightFactor.value = 1.0;
      skyUniforms.uRainFactor.value = 0.0;

      sunLight.color.set('#a8ccff');
      sunLight.intensity = 1.25;
      hemiLight.color.set('#3a588c');
      hemiLight.groundColor.set('#131b2c');
      hemiLight.intensity = 0.72;

      oceanMat.color.set('#072638');
      roadMat.roughness = 0.48;
      intersectionMat.roughness = 0.48;
      planarUniforms.uWetness.value = 0.36;
      sssUniforms.uSssColor.value.set('#6ca4f2');
      sssUniforms.uSssStrength.value = 0.35;

      scene.background = new THREE.Color('#162440');
      scene.fog = new THREE.FogExp2('#15223b', 0.00048);
      streetLampMat.emissiveIntensity = 2.8;
      buildingMat.emissiveIntensity = 1.35;
      timesSquareMat.emissiveIntensity = 2.1;
    } else {
      // Stormy NYC Rain — overcast slate sky, wet glossy mirror asphalt, vibrant Times Square glow
      skyUniforms.uTopColor.value.set('#1e2633');
      skyUniforms.uMidColor.value.set('#384457');
      skyUniforms.uHorizonColor.value.set('#536175');
      skyUniforms.uSunColor.value.set('#cbd5e1');
      skyUniforms.uCloudLightColor.value.set('#5b687d');
      skyUniforms.uCloudShadowColor.value.set('#202836');
      skyUniforms.uSunDir.value.set(0.25, 0.65, -0.65).normalize();
      skyUniforms.uNightFactor.value = 0.35;
      skyUniforms.uRainFactor.value = 1.0;

      sunLight.color.set('#cbd5e1');
      sunLight.intensity = 1.35;
      hemiLight.color.set('#64748b');
      hemiLight.groundColor.set('#1e293b');
      hemiLight.intensity = 0.85;

      oceanMat.color.set('#0a2e3f');
      roadMat.roughness = 0.24;
      intersectionMat.roughness = 0.24;
      planarUniforms.uWetness.value = 0.92;
      sssUniforms.uSssColor.value.set('#9ab8d4');
      sssUniforms.uSssStrength.value = 0.45;

      scene.background = new THREE.Color('#475569');
      scene.fog = new THREE.FogExp2('#475569', 0.00075);
      streetLampMat.emissiveIntensity = 2.2;
      buildingMat.emissiveIntensity = 0.95;
      timesSquareMat.emissiveIntensity = 1.8;
    }
    sssUniforms.uSssSunDir.value.copy(skyUniforms.uSunDir.value);
  };

  const updateDynamicWorld = (dt: number, elapsed: number, playerX: number, playerZ: number) => {
    waterTimeUniform.value = elapsed;
    skyUniforms.uTime.value = elapsed;
    skyMesh.position.set(playerX, 0, playerZ);
    hardSurfaceProps.updateSignals(elapsed);
    volumetricFires.update(elapsed);

    textures.waterNormal.offset.x = (elapsed * 0.018) % 1;
    textures.waterNormal.offset.y = (elapsed * 0.012) % 1;

    missionBeacons.forEach((beacon) => {
      const ring = beacon.children[1];
      if (ring) {
        ring.rotation.y += dt * 1.4;
        ring.position.y = 2.8 + Math.sin(elapsed * 2.4) * 0.45;
      }
    });
  };

  return {
    root,
    skyMesh,
    skyUniforms,
    planarUniforms,
    waterTimeUniform,
    missionBeacons,
    streetLampMat,
    buildingMat,
    timesSquareMat,
    roadMat,
    intersectionMat,
    setTimeOfDay,
    updateDynamicWorld,
  };
}

// ============================================================================
// NON-OVERLAPPING ROAD SEGMENTS, INTERSECTION PADS & PARABOLIC BRIDGES
// ============================================================================

function addSplitAxisRoad(
  root: THREE.Group,
  axis: 'x' | 'z',
  fixedCoord: number,
  start: number,
  end: number,
  width: number,
  cuts: Array<{ center: number; halfWidth: number }>,
  material: THREE.Material,
): void {
  let cursor = start;
  for (let i = 0; i < cuts.length; i++) {
    const cut = cuts[i];
    const segEnd = Math.min(end, cut.center - cut.halfWidth);
    if (segEnd - cursor > 0.5) {
      if (axis === 'z') {
        addStraightRoad(root, fixedCoord, cursor, fixedCoord, segEnd, width, material);
      } else {
        addStraightRoad(root, cursor, fixedCoord, segEnd, fixedCoord, width, material);
      }
    }
    cursor = Math.max(cursor, cut.center + cut.halfWidth);
  }
  if (end - cursor > 0.5) {
    if (axis === 'z') {
      addStraightRoad(root, fixedCoord, cursor, fixedCoord, end, width, material);
    } else {
      addStraightRoad(root, cursor, fixedCoord, end, fixedCoord, width, material);
    }
  }
}

function addStraightRoad(
  root: THREE.Group,
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  width: number,
  material: THREE.Material,
): void {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const len = Math.hypot(dx, dz);
  if (len < 0.5) return;

  const geo = new THREE.PlaneGeometry(width, len);
  geo.rotateX(-Math.PI / 2);

  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const vRepeat = len / 26;
  for (let i = 0; i < uv.count; i++) {
    uv.setY(i, uv.getY(i) * vRepeat);
  }

  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set((x1 + x2) * 0.5, ROAD_Y, (z1 + z2) * 0.5);
  mesh.rotation.y = Math.atan2(dx, dz);
  mesh.receiveShadow = true;
  root.add(mesh);
}

function addIntersectionPad(
  root: THREE.Group,
  x: number,
  z: number,
  widthX: number,
  widthZ: number,
  material: THREE.Material,
): void {
  const geo = new THREE.PlaneGeometry(widthX, widthZ);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(x, ROAD_Y, z);
  mesh.receiveShadow = true;
  root.add(mesh);
}

function buildBridgeRoadDeck(zCenter: number, width: number, material: THREE.Material): THREE.Mesh {
  const segs = 44;
  const halfW = width * 0.5;
  const spanStart = BRIDGE_START_X + 13;
  const spanEnd = BRIDGE_END_X - 13;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = THREE.MathUtils.lerp(spanStart, spanEnd, t);
    const y = (getBridgeDeckHeight(x, zCenter) ?? 1.2) + 0.08;
    positions.push(x, y, zCenter - halfW);
    positions.push(x, y, zCenter + halfW);
    normals.push(0, 1, 0, 0, 1, 0);
    const uCoord = (t * (spanEnd - spanStart)) / 24;
    uvs.push(0, uCoord, 1, uCoord);
    if (i < segs) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, material);
}

// ============================================================================
// COMPOSITE MULTI-PART NEW YORK CITY LANDMARKS
// ============================================================================

function buildEmpireStateBuilding(
  limestoneMat: THREE.Material,
  glassMat: THREE.Material,
  steelMat: THREE.Material,
  beaconMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();

  const base = new THREE.Mesh(new THREE.BoxGeometry(92, 26, 76), limestoneMat);
  base.position.y = 13;
  base.castShadow = true;
  base.receiveShadow = true;

  const mid1 = new THREE.Mesh(new THREE.BoxGeometry(74, 58, 62), limestoneMat);
  mid1.position.y = 26 + 29;
  mid1.castShadow = true;

  const shaft = new THREE.Mesh(new THREE.BoxGeometry(52, 165, 44), limestoneMat);
  shaft.position.y = 84 + 82.5;
  shaft.castShadow = true;

  // Vertical recessed window strips
  const glassInlay = new THREE.Mesh(new THREE.BoxGeometry(53.2, 160, 32), glassMat);
  glassInlay.position.y = 84 + 82.5;
  const glassInlay2 = new THREE.Mesh(new THREE.BoxGeometry(38, 160, 45.2), glassMat);
  glassInlay2.position.y = 84 + 82.5;

  const setback = new THREE.Mesh(new THREE.BoxGeometry(36, 48, 32), limestoneMat);
  setback.position.y = 249 + 24;

  const obsDeck = new THREE.Mesh(new THREE.BoxGeometry(24, 16, 24), steelMat);
  obsDeck.position.y = 297 + 8;

  const lightRing = new THREE.Mesh(new THREE.BoxGeometry(25, 4.5, 25), beaconMat);
  lightRing.position.y = 313;

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 8.2, 42, 14), steelMat);
  mast.position.y = 315 + 21;

  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 1.8, 36, 8), steelMat);
  spire.position.y = 357 + 18;

  g.add(base, mid1, shaft, glassInlay, glassInlay2, setback, obsDeck, lightRing, mast, spire);
  return g;
}

function buildOneWTC(
  concreteMat: THREE.Material,
  steelMat: THREE.Material,
  beaconMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const wtcGlassMat = new THREE.MeshPhysicalMaterial({
    color: '#6fb4db',
    roughness: 0.08,
    metalness: 0.82,
    clearcoat: 1.0,
    envMapIntensity: 2.0,
  });

  const podium = new THREE.Mesh(new THREE.BoxGeometry(68, 42, 68), concreteMat);
  podium.position.y = 21;
  podium.castShadow = true;

  // Tapered octagonal/chamfered crystalline glass shaft
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(24, 44, 290, 8), wtcGlassMat);
  shaft.rotation.y = Math.PI / 8;
  shaft.position.y = 42 + 145;
  shaft.castShadow = true;

  const parapet = new THREE.Mesh(new THREE.CylinderGeometry(24.8, 24.8, 6, 8), steelMat);
  parapet.rotation.y = Math.PI / 8;
  parapet.position.y = 335;

  const commRing = new THREE.Mesh(new THREE.TorusGeometry(15, 1.6, 8, 24), beaconMat);
  commRing.rotation.x = Math.PI / 2;
  commRing.position.y = 344;

  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 2.6, 86, 10), steelMat);
  spire.position.y = 340 + 43;

  g.add(podium, shaft, parapet, commRing, spire);
  return g;
}

function buildChryslerBuilding(
  limestoneMat: THREE.Material,
  glassMat: THREE.Material,
  steelMat: THREE.Material,
  beaconMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();

  const base = new THREE.Mesh(new THREE.BoxGeometry(72, 24, 72), limestoneMat);
  base.position.y = 12;
  base.castShadow = true;

  const shaft = new THREE.Mesh(new THREE.BoxGeometry(42, 162, 42), glassMat);
  shaft.position.y = 24 + 81;
  shaft.castShadow = true;

  // Terraced iconic stainless-steel Art Deco sunburst crown tiers
  for (let i = 0; i < 6; i++) {
    const r = 20 - i * 2.6;
    const h = 11 - i * 0.9;
    const tier = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.78, r, h, 8), steelMat);
    tier.position.y = 186 + i * 8.5 + h * 0.5;
    g.add(tier);

    const glow = new THREE.Mesh(new THREE.TorusGeometry(r * 0.88, 0.45, 6, 12), beaconMat);
    glow.rotation.x = Math.PI / 2;
    glow.position.y = 186 + i * 8.5 + h * 0.6;
    g.add(glow);
  }

  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 1.8, 52, 8), steelMat);
  spire.position.y = 240 + 26;

  g.add(base, shaft, spire);
  return g;
}

function buildFlatironBuilding(
  limestoneMat: THREE.Material,
  concreteMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const wedgeGeo = new THREE.CylinderGeometry(24, 25, 86, 3);
  const wedge = new THREE.Mesh(wedgeGeo, limestoneMat);
  wedge.scale.set(0.7, 1, 1.45);
  wedge.position.y = 43;
  wedge.castShadow = true;

  const cornice = new THREE.Mesh(new THREE.CylinderGeometry(25.5, 24.5, 4, 3), concreteMat);
  cornice.scale.set(0.7, 1, 1.45);
  cornice.position.y = 87;

  g.add(wedge, cornice);
  return g;
}

function buildTimesSquareTower(
  buildingMat: THREE.Material,
  billboardMat: THREE.Material,
  concreteMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const tower = new THREE.Mesh(new THREE.BoxGeometry(44, 118, 44), buildingMat);
  tower.position.y = 59;
  tower.castShadow = true;

  const screenFront = new THREE.Mesh(new THREE.PlaneGeometry(38, 48), billboardMat);
  screenFront.position.set(0, 34, 22.3);
  const screenSide = new THREE.Mesh(new THREE.PlaneGeometry(38, 48), billboardMat);
  screenSide.rotation.y = Math.PI * 0.5;
  screenSide.position.set(22.3, 34, 0);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(36, 6, 36), concreteMat);
  roof.position.y = 121;

  g.add(tower, screenFront, screenSide, roof);
  return g;
}

function buildBrooklynBridgeStructure(
  graniteMat: THREE.Material,
  steelMat: THREE.Material,
  beaconMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const z = BROOKLYN_BRIDGE_Z;

  // Support deck truss girder matching parabolic road curve
  const deckSegs = 28;
  for (let i = 0; i < deckSegs; i++) {
    const t = (i + 0.5) / deckSegs;
    const x = THREE.MathUtils.lerp(BRIDGE_START_X, BRIDGE_END_X, t);
    const y = getBridgeDeckHeight(x, z) ?? 12;
    const segLen = (BRIDGE_END_X - BRIDGE_START_X) / deckSegs + 1;
    const girder = new THREE.Mesh(new THREE.BoxGeometry(segLen, 3.2, 26), steelMat);
    girder.position.set(x, y - 1.65, z);
    g.add(girder);
  }

  // Twin Gothic Granite Towers at X = 890 and X = 1330
  const towerXs = [890, 1330];
  const towerTopY = 86;
  for (const tx of towerXs) {
    for (const pz of [z - 13.5, z, z + 13.5]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(11, towerTopY, 6.2), graniteMat);
      pier.position.set(tx, towerTopY * 0.5 - 4, pz);
      pier.castShadow = true;
      g.add(pier);
    }
    // Bridge tower top arch beam + beacon
    const cap = new THREE.Mesh(new THREE.BoxGeometry(13.5, 16, 35), graniteMat);
    cap.position.set(tx, towerTopY - 8, z);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.5, 8, 8), beaconMat);
    beacon.position.set(tx, towerTopY + 2, z);
    g.add(cap, beacon);

    // Iconic diagonal harp cable stays radiating from tower top down to deck
    for (const side of [-1, 1]) {
      for (const dz of [-12.5, 12.5]) {
        for (let k = 1; k <= 5; k++) {
          const targetX = tx + side * k * 46;
          const targetY = getBridgeDeckHeight(targetX, z) ?? 12;
          addBridgeCable(g, new THREE.Vector3(tx, towerTopY - 4, z + dz), new THREE.Vector3(targetX, targetY, z + dz), steelMat, 0.22);
        }
      }
    }
  }

  // Main Parabolic Suspension Cables spanning Manhattan -> Tower 1 -> Tower 2 -> Brooklyn
  for (const dz of [-12.5, 12.5]) {
    const cablePts = [
      new THREE.Vector3(BRIDGE_START_X, 6, z + dz),
      new THREE.Vector3(785, 36, z + dz),
      new THREE.Vector3(890, towerTopY - 2, z + dz),
      new THREE.Vector3(1110, 32, z + dz),
      new THREE.Vector3(1330, towerTopY - 2, z + dz),
      new THREE.Vector3(1435, 36, z + dz),
      new THREE.Vector3(BRIDGE_END_X, 6, z + dz),
    ];
    const curve = new THREE.CatmullRomCurve3(cablePts);
    const tubeGeo = new THREE.TubeGeometry(curve, 40, 0.48, 6, false);
    g.add(new THREE.Mesh(tubeGeo, steelMat));
  }

  return g;
}

function buildManhattanBridgeStructure(concreteMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const z = MANHATTAN_BRIDGE_Z;
  const blueSteelMat = new THREE.MeshStandardMaterial({
    color: '#3b6d96',
    metalness: 0.72,
    roughness: 0.36,
  });

  // Twin steel arch towers
  const towerXs = [900, 1320];
  const topY = 78;
  for (const tx of towerXs) {
    const base = new THREE.Mesh(new THREE.BoxGeometry(12, 18, 34), concreteMat);
    base.position.set(tx, 6, z);
    g.add(base);

    for (const dz of [-13, 13]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(6.5, topY, 4.8), blueSteelMat);
      leg.position.set(tx, topY * 0.5, z + dz);
      g.add(leg);
    }
    const cross = new THREE.Mesh(new THREE.BoxGeometry(7, 10, 32), blueSteelMat);
    cross.position.set(tx, topY - 6, z);
    g.add(cross);
  }

  // Suspension cables
  for (const dz of [-13, 13]) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(BRIDGE_START_X, 5, z + dz),
      new THREE.Vector3(900, topY - 2, z + dz),
      new THREE.Vector3(1110, 30, z + dz),
      new THREE.Vector3(1320, topY - 2, z + dz),
      new THREE.Vector3(BRIDGE_END_X, 5, z + dz),
    ]);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 32, 0.42, 6, false), blueSteelMat));
  }

  return g;
}

function buildGeorgeWashingtonBridge(
  steelMat: THREE.Material,
  roadMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const z = -2650;
  const xStart = -1840;
  const xEnd = -680;
  const topY = 148;

  const deck = new THREE.Mesh(new THREE.BoxGeometry(xEnd - xStart, 6, 32), roadMat);
  deck.position.set((xStart + xEnd) * 0.5, 42, z);
  g.add(deck);

  for (const tx of [-1520, -960]) {
    for (const dz of [-15, 15]) {
      const tower = new THREE.Mesh(new THREE.BoxGeometry(14, topY, 8), steelMat);
      tower.position.set(tx, topY * 0.5, z + dz);
      g.add(tower);
    }
    const brace = new THREE.Mesh(new THREE.BoxGeometry(12, 14, 36), steelMat);
    brace.position.set(tx, topY - 10, z);
    g.add(brace);
  }

  for (const dz of [-15, 15]) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(xStart, 42, z + dz),
      new THREE.Vector3(-1520, topY - 4, z + dz),
      new THREE.Vector3(-1240, 62, z + dz),
      new THREE.Vector3(-960, topY - 4, z + dz),
      new THREE.Vector3(xEnd, 42, z + dz),
    ]);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 32, 0.85, 6, false), steelMat));
  }

  return g;
}

function buildStatueOfLiberty(
  graniteMat: THREE.Material,
  flameMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const copperMat = new THREE.MeshStandardMaterial({
    color: '#5ba38d',
    roughness: 0.56,
    metalness: 0.34,
  });
  const goldMat = new THREE.MeshStandardMaterial({
    color: '#fbbf24',
    emissive: '#f59e0b',
    emissiveIntensity: 1.6,
    roughness: 0.2,
    metalness: 0.8,
  });

  // Fort Wood star pedestal
  const fort = new THREE.Mesh(new THREE.CylinderGeometry(24, 28, 10, 11), graniteMat);
  fort.position.y = 5;
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(20, 32, 20), graniteMat);
  plinth.position.y = 10 + 16;
  const subPedestal = new THREE.Mesh(new THREE.BoxGeometry(14, 8, 14), graniteMat);
  subPedestal.position.y = 42 + 4;

  // Patinated Copper Figure
  const robe = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 7.6, 32, 14), copperMat);
  robe.position.y = 50 + 16;
  robe.castShadow = true;

  const torso = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.6, 12, 12), copperMat);
  torso.position.y = 82 + 6;

  const head = new THREE.Mesh(new THREE.SphereGeometry(3.2, 14, 12), copperMat);
  head.position.y = 97;

  // 7-ray spiked crown
  for (let i = -3; i <= 3; i++) {
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.35, 3.2, 5), copperMat);
    spike.position.set(Math.sin(i * 0.32) * 3.8, 100.2, 1.5);
    spike.rotation.z = -i * 0.3;
    g.add(spike);
  }

  // Raised right arm + glowing golden Torch
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.4, 18, 10), copperMat);
  arm.position.set(5.2, 98, 2.2);
  arm.rotation.z = -0.22;

  const torchCone = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 0.8, 4.5, 10), goldMat);
  torchCone.position.set(7.4, 108, 2.2);

  // Tablet in left arm
  const tablet = new THREE.Mesh(new THREE.BoxGeometry(2.2, 6.2, 4.2), copperMat);
  tablet.position.set(-4.8, 86, 2.6);
  tablet.rotation.z = 0.25;

  g.add(fort, plinth, subPedestal, robe, torso, head, arm, torchCone, tablet);
  return g;
}

function addBridgeCable(
  parent: THREE.Group,
  a: THREE.Vector3,
  b: THREE.Vector3,
  mat: THREE.Material,
  radius: number,
): void {
  const dist = a.distanceTo(b);
  const geo = new THREE.CylinderGeometry(radius, radius, dist, 5);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(a).lerp(b, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  parent.add(mesh);
}

function addCentralParkTrees(
  root: THREE.Group,
  textures: ProceduralTexturePack,
  sssUniforms: SssUniforms,
): void {
  const rand = seededRand(4207);
  const spots: Array<{ x: number; y: number; z: number; s: number }> = [];

  for (let i = 0; i < 850 && spots.length < 440; i++) {
    const x = CENTRAL_PARK_BOUNDS.minX + 26 + rand() * (CENTRAL_PARK_BOUNDS.maxX - CENTRAL_PARK_BOUNDS.minX - 52);
    const z = CENTRAL_PARK_BOUNDS.minZ + 26 + rand() * (CENTRAL_PARK_BOUNDS.maxZ - CENTRAL_PARK_BOUNDS.minZ - 52);
    if (Math.hypot(x - 10, z - -780) < 146) continue; // Keep clear of Reservoir lake
    if (Math.abs(z - -820) < 22) continue; // Keep clear of 86th St Transverse
    spots.push({ x, y: baseTerrainHeight(x, z, false), z, s: 0.78 + rand() * 0.55 });
  }

  const count = spots.length;
  const trunkGeo = new THREE.CylinderGeometry(0.32, 0.48, 3.8, 7);
  trunkGeo.translate(0, 1.9, 0);
  const canopyGeo = new THREE.DodecahedronGeometry(3.1, 1);
  canopyGeo.translate(0, 5.6, 0);

  const trunkMat = new THREE.MeshStandardMaterial({ color: '#4c3828', roughness: 0.94 });
  const canopyMat = new THREE.MeshStandardMaterial({
    map: textures.pineFoliageMap,
    roughness: 0.86,
  });
  injectSubsurfaceScattering(canopyMat, sssUniforms, '#b9f264', 0.58, 3.0, 0.85, 'canopy');

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
  const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, count);
  const dummy = new THREE.Object3D();
  const c = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const sp = spots[i];
    dummy.position.set(sp.x, sp.y, sp.z);
    dummy.rotation.y = rand() * Math.PI * 2;
    dummy.scale.setScalar(sp.s);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
    canopies.setMatrixAt(i, dummy.matrix);

    c.setHSL(0.28 + (rand() - 0.5) * 0.08, 0.46, 0.34 + rand() * 0.16);
    canopies.setColorAt(i, c);
  }
  trunks.instanceMatrix.needsUpdate = true;
  canopies.instanceMatrix.needsUpdate = true;
  if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
  trunks.computeBoundingSphere();
  canopies.computeBoundingSphere();
  trunks.frustumCulled = false;
  canopies.frustumCulled = false;
  root.add(trunks, canopies);
}

function addNYCStreetlamps(root: THREE.Group, lampMat: THREE.MeshStandardMaterial): void {
  const spots: Array<{ x: number; y: number; z: number; rotY: number }> = [];

  // Line Midtown & Downtown avenues plus Brooklyn Bridge deck
  for (const ax of [-680, -320, 0, 320, 680]) {
    for (let z = -1800; z <= 2100; z += 140) {
      if (Math.abs(z - 260) < 35 || Math.abs(z - 540) < 35) continue;
      spots.push({ x: ax + 14.5, y: 1.2, z, rotY: Math.PI * 0.5 });
    }
  }
  for (let x = BRIDGE_START_X + 60; x <= BRIDGE_END_X - 60; x += 95) {
    const y = getBridgeDeckHeight(x, BROOKLYN_BRIDGE_Z) ?? 12;
    spots.push({ x, y, z: BROOKLYN_BRIDGE_Z - 12.2, rotY: 0 });
    spots.push({ x, y, z: BROOKLYN_BRIDGE_Z + 12.2, rotY: Math.PI });
  }

  const poleMat = new THREE.MeshStandardMaterial({
    color: '#1e293b',
    metalness: 0.78,
    roughness: 0.35,
  });
  const poleGeo = new THREE.CylinderGeometry(0.14, 0.22, 8.2, 6);
  poleGeo.translate(0, 4.1, 0);
  const bulbGeo = new THREE.BoxGeometry(0.45, 0.24, 1.1);
  bulbGeo.translate(0, 8.1, -0.5);

  const poles = new THREE.InstancedMesh(poleGeo, poleMat, spots.length);
  const bulbs = new THREE.InstancedMesh(bulbGeo, lampMat, spots.length);
  const dummy = new THREE.Object3D();

  for (let i = 0; i < spots.length; i++) {
    const sp = spots[i];
    dummy.position.set(sp.x, sp.y, sp.z);
    dummy.rotation.set(0, sp.rotY, 0);
    dummy.updateMatrix();
    poles.setMatrixAt(i, dummy.matrix);
    bulbs.setMatrixAt(i, dummy.matrix);
  }
  poles.instanceMatrix.needsUpdate = true;
  bulbs.instanceMatrix.needsUpdate = true;
  poles.computeBoundingSphere();
  bulbs.computeBoundingSphere();
  poles.frustumCulled = false;
  bulbs.frustumCulled = false;
  root.add(poles, bulbs);
}

function buildHighwaySignGantry(signMap: THREE.Texture): THREE.Group {
  const g = new THREE.Group();
  const galvMat = new THREE.MeshStandardMaterial({
    color: '#b8c4d0',
    roughness: 0.38,
    metalness: 0.8,
  });
  const signMat = new THREE.MeshStandardMaterial({
    map: signMap,
    roughness: 0.35,
    metalness: 0.15,
  });

  const postGeo = new THREE.CylinderGeometry(0.42, 0.52, 11.5, 10);
  const leftPost = new THREE.Mesh(postGeo, galvMat);
  leftPost.position.set(-14.2, 5.75, 0);
  const rightPost = new THREE.Mesh(postGeo, galvMat);
  rightPost.position.set(14.2, 5.75, 0);

  const trussTop = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 29.2, 8), galvMat);
  trussTop.rotation.z = Math.PI / 2;
  trussTop.position.set(0, 10.8, 0);

  const trussBot = trussTop.clone();
  trussBot.position.y = 9.2;

  const signBoard = new THREE.Mesh(new THREE.BoxGeometry(15.5, 3.6, 0.26), signMat);
  signBoard.position.set(0, 10.0, 0.38);

  g.add(leftPost, rightPost, trussTop, trussBot, signBoard);
  return g;
}

function buildStuntRamp(
  width: number,
  length: number,
  height: number,
  deckMat: THREE.Material,
  frameMat: THREE.Material,
  glowMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();

  const shape = new THREE.Shape();
  shape.moveTo(-length * 0.5, 0);
  shape.lineTo(length * 0.5, 0);
  shape.lineTo(length * 0.5, height);
  shape.quadraticCurveTo(0, height * 0.38, -length * 0.5, 0.12);
  shape.closePath();

  const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: false,
    curveSegments: 10,
  });
  extrudeGeo.translate(0, 0, -width * 0.5);
  extrudeGeo.rotateY(-Math.PI / 2);

  const wedge = new THREE.Mesh(extrudeGeo, frameMat);
  wedge.castShadow = true;
  wedge.receiveShadow = true;
  g.add(wedge);

  const hyp = Math.hypot(length, height);
  const angle = Math.atan2(height, length);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(width * 0.96, 0.22, hyp), deckMat);
  deck.position.set(0, height * 0.5 + 0.06, 0);
  deck.rotation.x = -angle;
  g.add(deck);

  const railGeo = new THREE.BoxGeometry(0.42, 0.52, hyp);
  const leftRail = new THREE.Mesh(railGeo, glowMat);
  leftRail.position.set(-width * 0.48, height * 0.5 + 0.24, 0);
  leftRail.rotation.x = -angle;
  const rightRail = leftRail.clone();
  rightRail.position.x = width * 0.48;
  g.add(leftRail, rightRail);

  return g;
}

function buildMissionBeacon(hexColor: string): THREE.Group {
  const g = new THREE.Group();
  const color = new THREE.Color(hexColor);

  const pillarGeo = new THREE.CylinderGeometry(4.2, 4.6, 26, 20, 1, true);
  pillarGeo.translate(0, 13, 0);
  const pillarMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.2,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const pillar = new THREE.Mesh(pillarGeo, pillarMat);

  const ringGeo = new THREE.TorusGeometry(4.6, 0.32, 10, 28);
  ringGeo.rotateX(Math.PI / 2);
  const ringMat = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 1.4,
    roughness: 0.2,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 2.8;

  const groundRingGeo = new THREE.RingGeometry(4.2, 5.4, 28);
  groundRingGeo.rotateX(-Math.PI / 2);
  const groundRingMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const groundRing = new THREE.Mesh(groundRingGeo, groundRingMat);
  groundRing.position.y = 0.25;

  g.add(pillar, ring, groundRing);
  return g;
}
