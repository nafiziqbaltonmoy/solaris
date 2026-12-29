/**
 * Seeded Procedural Noise Engine (2D Simplex, Gradient Perlin, FBM,
 * Ridged Multifractal, Domain Warping, Tileable Cellular/Worley, and
 * Voss-McCartney Pink / Brownian Audio Noise).
 */

// 256-entry permutation table seeded deterministically for zero-allocation queries
const PERM = new Uint8Array(512);
const GRAD2: ReadonlyArray<readonly [number, number]> = [
  [1, 1], [-1, 1], [1, -1], [-1, -1],
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071],
];

(() => {
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  let seed = 19690417;
  for (let i = 255; i > 0; i--) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const j = seed % (i + 1);
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  for (let i = 0; i < 512; i++) {
    PERM[i] = p[i & 255];
  }
})();

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Deterministic 2D integer hash returning [0, 1).
 */
export function hash2D(ix: number, iy: number): number {
  const h = PERM[(PERM[ix & 255] + (iy & 255)) & 255];
  const h2 = PERM[(h + ((ix >> 8) ^ (iy >> 4))) & 255];
  return (h * 256 + h2) / 65536;
}

/**
 * Classic 2D Gradient (Perlin) Noise in range [-1, 1].
 */
export function perlin2D(x: number, y: number): number {
  const X = Math.floor(x) & 255;
  const Y = Math.floor(y) & 255;
  const xf = x - Math.floor(x);
  const yf = y - Math.floor(y);
  const u = fade(xf);
  const v = fade(yf);

  const g00 = GRAD2[PERM[(PERM[X] + Y) & 255] % 12];
  const g10 = GRAD2[PERM[(PERM[X + 1] + Y) & 255] % 12];
  const g01 = GRAD2[PERM[(PERM[X] + Y + 1) & 255] % 12];
  const g11 = GRAD2[PERM[(PERM[X + 1] + Y + 1) & 255] % 12];

  const n00 = g00[0] * xf + g00[1] * yf;
  const n10 = g10[0] * (xf - 1) + g10[1] * yf;
  const n01 = g01[0] * xf + g01[1] * (yf - 1);
  const n11 = g11[0] * (xf - 1) + g11[1] * (yf - 1);

  return lerp(lerp(n00, n10, u), lerp(n01, n11, u), v);
}

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;

/**
 * Fast 2D Simplex Noise in range [-1, 1] with isotropic triangle lattice.
 */
export function simplex2D(xin: number, yin: number): number {
  const s = (xin + yin) * F2;
  const i = Math.floor(xin + s);
  const j = Math.floor(yin + s);
  const t = (i + j) * G2;
  const x0 = xin - (i - t);
  const y0 = yin - (j - t);

  const i1 = x0 > y0 ? 1 : 0;
  const j1 = x0 > y0 ? 0 : 1;

  const x1 = x0 - i1 + G2;
  const y1 = y0 - j1 + G2;
  const x2 = x0 - 1 + 2 * G2;
  const y2 = y0 - 1 + 2 * G2;

  const ii = i & 255;
  const jj = j & 255;

  let n0 = 0;
  let n1 = 0;
  let n2 = 0;

  let t0 = 0.5 - x0 * x0 - y0 * y0;
  if (t0 > 0) {
    t0 *= t0;
    const g = GRAD2[PERM[ii + PERM[jj]] % 12];
    n0 = t0 * t0 * (g[0] * x0 + g[1] * y0);
  }

  let t1 = 0.5 - x1 * x1 - y1 * y1;
  if (t1 > 0) {
    t1 *= t1;
    const g = GRAD2[PERM[ii + i1 + PERM[jj + j1]] % 12];
    n1 = t1 * t1 * (g[0] * x1 + g[1] * y1);
  }

  let t2 = 0.5 - x2 * x2 - y2 * y2;
  if (t2 > 0) {
    t2 *= t2;
    const g = GRAD2[PERM[ii + 1 + PERM[jj + 1]] % 256 % 12];
    n2 = t2 * t2 * (g[0] * x2 + g[1] * y2);
  }

  return 45.2 * (n0 + n1 + n2);
}

/**
 * Multi-octave Fractal Brownian Motion (Simplex-based) returning [-1, 1].
 */
export function fbm2D(
  x: number,
  y: number,
  octaves = 4,
  lacunarity = 2.04,
  gain = 0.5,
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += simplex2D(x * freq, y * freq) * amp;
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return sum / norm;
}

/**
 * Ridged Multifractal Noise in [0, 1] ideal for craggy cliffs & rock ridges.
 */
export function ridged2D(
  x: number,
  y: number,
  octaves = 4,
  lacunarity = 2.1,
  gain = 0.52,
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let weight = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    let signal = 1 - Math.abs(simplex2D(x * freq, y * freq));
    signal = signal * signal * weight;
    weight = Math.max(0, Math.min(1, signal * 1.8));
    sum += signal * amp;
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return sum / norm;
}

/**
 * Domain-warped FBM returning [-1, 1] for organic terrain & geological strata.
 */
export function warpedFbm2D(x: number, y: number, warpStrength = 0.65, octaves = 4): number {
  const wx = fbm2D(x + 1.7, y + 9.2, 3);
  const wy = fbm2D(x + 8.3, y + 2.8, 3);
  return fbm2D(x + wx * warpStrength, y + wy * warpStrength, octaves);
}

/**
 * Seamlessly tileable 2D Gradient (Perlin) Noise with periodic lattice of `period`, returning [0, 1].
 */
export function tilePerlin2D(u: number, v: number, period: number): number {
  const x = (((u * period) % period) + period) % period;
  const y = (((v * period) % period) + period) % period;
  const ix0 = Math.floor(x);
  const iy0 = Math.floor(y);
  const ix1 = (ix0 + 1) % period;
  const iy1 = (iy0 + 1) % period;

  const xf = x - ix0;
  const yf = y - iy0;
  const sx = fade(xf);
  const sy = fade(yf);

  const g00 = GRAD2[PERM[(PERM[ix0 & 255] + (iy0 & 255)) & 255] % 12];
  const g10 = GRAD2[PERM[(PERM[ix1 & 255] + (iy0 & 255)) & 255] % 12];
  const g01 = GRAD2[PERM[(PERM[ix0 & 255] + (iy1 & 255)) & 255] % 12];
  const g11 = GRAD2[PERM[(PERM[ix1 & 255] + (iy1 & 255)) & 255] % 12];

  const n00 = g00[0] * xf + g00[1] * yf;
  const n10 = g10[0] * (xf - 1) + g10[1] * yf;
  const n01 = g01[0] * xf + g01[1] * (yf - 1);
  const n11 = g11[0] * (xf - 1) + g11[1] * (yf - 1);

  const val = lerp(lerp(n00, n10, sx), lerp(n01, n11, sx), sy);
  return Math.max(0, Math.min(1, val * 0.68 + 0.5));
}

/**
 * Seamlessly tileable multi-octave Gradient FBM in [0, 1].
 */
export function tileFbm2D(u: number, v: number, basePeriod: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let period = basePeriod;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += tilePerlin2D(u, v, period) * amp;
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

/**
 * Seamlessly tileable 2D Worley / Voronoi Cellular Noise returning { f1, edge } in [0, 1].
 * Ideal for asphalt mineral aggregate, cracked stone, and cellular water foam/caustics.
 */
export function tileWorley2D(u: number, v: number, cells: number): { f1: number; edge: number } {
  const px = (((u * cells) % cells) + cells) % cells;
  const py = (((v * cells) % cells) + cells) % cells;
  const ix = Math.floor(px);
  const iy = Math.floor(py);

  let min1 = 9;
  let min2 = 9;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = (ix + dx + cells) % cells;
      const cy = (iy + dy + cells) % cells;
      const jx = hash2D(cx * 17 + 3, cy * 31 + 7);
      const jy = hash2D(cx * 43 + 11, cy * 19 + 5);
      const fx = ix + dx + jx - px;
      const fy = iy + dy + jy - py;
      const d = Math.hypot(fx, fy);
      if (d < min1) {
        min2 = min1;
        min1 = d;
      } else if (d < min2) {
        min2 = d;
      }
    }
  }

  return {
    f1: Math.min(1, min1),
    edge: Math.min(1, min2 - min1),
  };
}

/**
 * Fills an audio buffer with Paul Kellet's high-precision Voss-McCartney Pink Noise (-3dB/octave).
 * Sounds dramatically warmer and more organic than digital white noise for tire/wind/rain audio.
 */
export function fillPinkNoiseBuffer(channelData: Float32Array): void {
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < channelData.length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    const sample = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
    b6 = white * 0.115926;
    channelData[i] = Math.max(-1, Math.min(1, sample));
  }
}

/**
 * Fills an audio buffer with smooth Brownian (-6dB/octave) low-frequency noise for road rumble & wind buffeting.
 */
export function fillBrownNoiseBuffer(channelData: Float32Array): void {
  let last = 0;
  for (let i = 0; i < channelData.length; i++) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.028 * white) / 1.028;
    channelData[i] = Math.max(-1, Math.min(1, last * 3.2));
  }
}
