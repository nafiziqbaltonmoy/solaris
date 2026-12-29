import * as THREE from 'three';
import { fbm2D } from './noise';
import type { TimeOfDay } from './types';

interface HdriSkyPreset {
  topColor: [number, number, number];
  midColor: [number, number, number];
  horizonColor: [number, number, number];
  groundBounceColor: [number, number, number];
  sunColor: [number, number, number];
  sunIntensity: number;
  cloudLight: [number, number, number];
  cloudShadow: [number, number, number];
  sunDir: [number, number, number];
  cloudThreshold: number;
  cloudDensityScale: number;
  nightFactor: number;
}

const PRESETS: Record<TimeOfDay, HdriSkyPreset> = {
  sunset: {
    topColor: [0.07, 0.17, 0.39],
    midColor: [0.32, 0.48, 0.72],
    horizonColor: [1.35, 0.62, 0.31],
    groundBounceColor: [0.14, 0.1, 0.08],
    sunColor: [1.0, 0.85, 0.58],
    sunIntensity: 14.0,
    cloudLight: [1.45, 0.88, 0.54],
    cloudShadow: [0.24, 0.27, 0.39],
    sunDir: [0.62, 0.19, -0.76],
    cloudThreshold: 0.44,
    cloudDensityScale: 0.82,
    nightFactor: 0.0,
  },
  day: {
    topColor: [0.12, 0.42, 0.92],
    midColor: [0.42, 0.72, 0.98],
    horizonColor: [0.95, 1.08, 1.24],
    groundBounceColor: [0.18, 0.19, 0.2],
    sunColor: [1.0, 0.97, 0.91],
    sunIntensity: 18.0,
    cloudLight: [1.5, 1.5, 1.52],
    cloudShadow: [0.58, 0.69, 0.82],
    sunDir: [0.36, 0.82, -0.44],
    cloudThreshold: 0.48,
    cloudDensityScale: 0.78,
    nightFactor: 0.0,
  },
  night: {
    topColor: [0.015, 0.028, 0.068],
    midColor: [0.05, 0.095, 0.21],
    horizonColor: [0.15, 0.22, 0.38],
    groundBounceColor: [0.08, 0.07, 0.06],
    sunColor: [0.7, 0.82, 1.0],
    sunIntensity: 4.5,
    cloudLight: [0.18, 0.26, 0.42],
    cloudShadow: [0.03, 0.05, 0.09],
    sunDir: [-0.45, 0.36, -0.8],
    cloudThreshold: 0.5,
    cloudDensityScale: 0.45,
    nightFactor: 1.0,
  },
  rain: {
    topColor: [0.12, 0.16, 0.22],
    midColor: [0.24, 0.3, 0.39],
    horizonColor: [0.42, 0.49, 0.58],
    groundBounceColor: [0.1, 0.11, 0.13],
    sunColor: [0.85, 0.9, 0.96],
    sunIntensity: 2.2,
    cloudLight: [0.44, 0.5, 0.6],
    cloudShadow: [0.14, 0.18, 0.24],
    sunDir: [0.25, 0.65, -0.65],
    cloudThreshold: 0.24,
    cloudDensityScale: 0.94,
    nightFactor: 0.35,
  },
};

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Generates a Float32 Equirectangular HDRI Sky Texture and compiles it via PMREMGenerator
 * into prefiltered specular/irradiance environment maps for every TimeOfDay preset.
 */
export function buildHdriSkyEnvironmentSet(renderer: THREE.WebGLRenderer): {
  envs: Record<TimeOfDay, THREE.Texture>;
  dispose: () => void;
} {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const width = 384;
  const height = 192;
  const data = new Float32Array(width * height * 4);

  const buildPresetEnv = (tod: TimeOfDay): THREE.Texture => {
    const p = PRESETS[tod];
    const sLen = Math.hypot(p.sunDir[0], p.sunDir[1], p.sunDir[2]);
    const sx = p.sunDir[0] / sLen;
    const sy = p.sunDir[1] / sLen;
    const sz = p.sunDir[2] / sLen;

    for (let y = 0; y < height; y++) {
      const v = (y + 0.5) / height;
      // Equirectangular v=1 -> zenith (+Y), v=0 -> nadir (-Y)
      const phi = (0.5 - v) * Math.PI; // [-pi/2, pi/2], inverted so top row is +Y? Wait: DataTexture row 0 is bottom in WebGL!
      // Row y=0 is bottom (v=0 -> -Y), row y=height-1 is top (v=1 -> +Y)
      const elev = (v - 0.5) * Math.PI;
      const cosElev = Math.cos(elev);
      const dy = Math.sin(elev);

      for (let x = 0; x < width; x++) {
        const u = (x + 0.5) / width;
        const theta = (u - 0.5) * Math.PI * 2;
        const dx = Math.cos(theta) * cosElev;
        const dz = Math.sin(theta) * cosElev;
        void phi;

        let r: number;
        let g: number;
        let b: number;

        if (dy >= 0) {
          const h = Math.max(0, Math.min(1, dy));
          const tMid = smoothstep(0.0, 0.28, h);
          const tTop = smoothstep(0.22, 0.88, h);

          r = mix(mix(p.horizonColor[0], p.midColor[0], tMid), p.topColor[0], tTop);
          g = mix(mix(p.horizonColor[1], p.midColor[1], tMid), p.topColor[1], tTop);
          b = mix(mix(p.horizonColor[2], p.midColor[2], tMid), p.topColor[2], tTop);

          const sunDot = Math.max(0, dx * sx + dy * sy + dz * sz);
          const corona = Math.pow(sunDot, 8) * 0.35 + Math.pow(sunDot, 48) * 0.75;
          const disc = smoothstep(0.994, 0.9992, sunDot) * p.sunIntensity;
          r += p.sunColor[0] * (corona + disc);
          g += p.sunColor[1] * (corona + disc);
          b += p.sunColor[2] * (corona + disc);

          // Procedural FBM HDR clouds
          if (dy > 0.03) {
            const cu = (dx / (dy + 0.2)) * 1.35;
            const cv = (dz / (dy + 0.2)) * 1.35;
            const n = fbm2D(cu, cv, 4) * 0.5 + 0.5;
            const density = smoothstep(p.cloudThreshold, 0.78, n) * smoothstep(0.03, 0.22, dy) * p.cloudDensityScale;
            const lit = Math.max(0, Math.min(1, 0.35 + Math.pow(sunDot, 2.5) * 0.65));
            const cr = mix(p.cloudShadow[0], p.cloudLight[0], lit);
            const cg = mix(p.cloudShadow[1], p.cloudLight[1], lit);
            const cb = mix(p.cloudShadow[2], p.cloudLight[2], lit);
            r = mix(r, cr, density);
            g = mix(g, cg, density);
            b = mix(b, cb, density);
          }
        } else {
          // Lower hemisphere: city asphalt & harbor water bounce light
          const downT = smoothstep(0.0, 0.45, -dy);
          r = mix(p.horizonColor[0] * 0.42, p.groundBounceColor[0], downT);
          g = mix(p.horizonColor[1] * 0.42, p.groundBounceColor[1], downT);
          b = mix(p.horizonColor[2] * 0.42, p.groundBounceColor[2], downT);
        }

        const idx = (y * width + x) * 4;
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = 1.0;
      }
    }

    const eqTex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
    eqTex.mapping = THREE.EquirectangularReflectionMapping;
    eqTex.colorSpace = THREE.LinearSRGBColorSpace;
    eqTex.magFilter = THREE.LinearFilter;
    eqTex.minFilter = THREE.LinearFilter;
    eqTex.needsUpdate = true;

    const envTarget = pmrem.fromEquirectangular(eqTex);
    eqTex.dispose();
    return envTarget.texture;
  };

  const envs: Record<TimeOfDay, THREE.Texture> = {
    sunset: buildPresetEnv('sunset'),
    day: buildPresetEnv('day'),
    night: buildPresetEnv('night'),
    rain: buildPresetEnv('rain'),
  };

  pmrem.dispose();

  return {
    envs,
    dispose: () => {
      envs.sunset.dispose();
      envs.day.dispose();
      envs.night.dispose();
      envs.rain.dispose();
    },
  };
}
