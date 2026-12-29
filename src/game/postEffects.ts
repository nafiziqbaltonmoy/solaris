import * as THREE from 'three';
import type { TimeOfDay } from './types';

export interface ColorGradePreset {
  shadowTint: [number, number, number];
  highlightTint: [number, number, number];
  lift: [number, number, number];
  gain: [number, number, number];
  contrast: number;
  vibrance: number;
  vignette: number;
}

export const COLOR_GRADE_PRESETS: Record<TimeOfDay, ColorGradePreset> = {
  sunset: {
    // Rich Golden-Hour Orange-Teal cinema LUT
    shadowTint: [0.06, 0.16, 0.28],
    highlightTint: [1.06, 0.94, 0.80],
    lift: [0.008, 0.005, 0.014],
    gain: [1.04, 1.0, 0.95],
    contrast: 1.08,
    vibrance: 0.18,
    vignette: 0.20,
  },
  day: {
    // Crisp Kodachrome daylight contrast
    shadowTint: [0.09, 0.14, 0.22],
    highlightTint: [1.02, 1.01, 0.98],
    lift: [0.004, 0.005, 0.008],
    gain: [1.02, 1.01, 1.0],
    contrast: 1.07,
    vibrance: 0.14,
    vignette: 0.13,
  },
  night: {
    // Midnight Neon Cobalt & Sodium Amber highlights
    shadowTint: [0.04, 0.11, 0.26],
    highlightTint: [1.05, 0.92, 0.88],
    lift: [0.004, 0.008, 0.02],
    gain: [1.05, 1.02, 1.06],
    contrast: 1.12,
    vibrance: 0.24,
    vignette: 0.26,
  },
  rain: {
    // Moody Stormy Steel & Cyber Teal reflections
    shadowTint: [0.06, 0.16, 0.23],
    highlightTint: [0.92, 0.98, 1.05],
    lift: [0.005, 0.01, 0.015],
    gain: [0.98, 1.01, 1.05],
    contrast: 1.14,
    vibrance: 0.06,
    vignette: 0.24,
  },
};

/**
 * Speed & Nitro-driven peripheral radial velocity blur in HDR linear space
 * (prior to ACES OutputPass so neon signs & brake lights streak authentically).
 */
export const SpeedMotionBlurShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uIntensity: { value: 0.0 },
    uSteerOffset: { value: 0.0 },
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
    uniform float uIntensity;
    uniform float uSteerOffset;
    varying vec2 vUv;

    float ign(vec2 p) {
      return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
    }

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      if (uIntensity <= 0.001) {
        gl_FragColor = base;
        return;
      }

      vec2 center = vec2(0.5 + uSteerOffset * 0.18, 0.44);
      vec2 toEdge = vUv - center;
      float dist = length(toEdge * vec2(1.1, 1.0));
      float mask = smoothstep(0.16, 0.92, dist);
      float strength = uIntensity * mask;

      if (strength <= 0.001) {
        gl_FragColor = base;
        return;
      }

      float jitter = ign(gl_FragCoord.xy) - 0.5;
      vec2 vel = toEdge * strength * 0.11;
      vec3 acc = base.rgb;
      float totalWeight = 1.0;

      for (int i = 1; i <= 7; i++) {
        float t = (float(i) + jitter) / 7.0;
        vec2 sampleUv = clamp(vUv - vel * t, vec2(0.001), vec2(0.999));
        float w = 1.0 - t * 0.45;
        acc += texture2D(tDiffuse, sampleUv).rgb * w;
        totalWeight += w;
      }

      gl_FragColor = vec4(acc / totalWeight, base.a);
    }
  `,
};

/**
 * Post-tone-map cinematic Color Grading Pass (Split-Toning, Lift/Gain,
 * Filmic S-Curve Contrast, Smart Vibrance, Lens Vignette & Anti-Banding Dither).
 */
export const ColorGradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uShadowTint: { value: new THREE.Vector3(0.06, 0.16, 0.28) },
    uHighlightTint: { value: new THREE.Vector3(1.06, 0.94, 0.80) },
    uLift: { value: new THREE.Vector3(0.008, 0.005, 0.014) },
    uGain: { value: new THREE.Vector3(1.04, 1.0, 0.95) },
    uContrast: { value: 1.08 },
    uVibrance: { value: 0.18 },
    uVignette: { value: 0.20 },
    uTime: { value: 0.0 },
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
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    uniform vec3 uLift;
    uniform vec3 uGain;
    uniform float uContrast;
    uniform float uVibrance;
    uniform float uVignette;
    uniform float uTime;
    varying vec2 vUv;

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = tex.rgb;

      // Lift & Gain (shadow offset + highlight balance)
      col = clamp(col * uGain + uLift * (1.0 - col), 0.0, 1.0);

      // Filmic S-curve contrast centered on perceptual mid-gray (0.45)
      vec3 scurve = col * col * (3.0 - 2.0 * col);
      col = mix(col, scurve, clamp((uContrast - 1.0) * 1.85, 0.0, 0.45));
      col = clamp((col - 0.5) * uContrast + 0.5, 0.0, 1.0);

      // Luminance-weighted Split Toning (Shadows -> Highlight warmth/coolness)
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float shadowMask = pow(1.0 - luma, 2.2) * 0.34;
      float highMask = pow(luma, 1.65) * 0.26;
      col = mix(col, col * (0.75 + uShadowTint * 1.4), shadowMask);
      col = mix(col, col * uHighlightTint, highMask);

      // Smart Vibrance: boosts muted hues while protecting already saturated reds/neons
      float maxC = max(col.r, max(col.g, col.b));
      float minC = min(col.r, min(col.g, col.b));
      float sat = maxC - minC;
      float vibAmt = uVibrance * (1.0 - clamp(sat * 1.15, 0.0, 0.85));
      col = mix(vec3(luma), col, 1.0 + vibAmt);

      // Subtle optical lens vignette
      vec2 centered = vUv - 0.5;
      float vDist = dot(centered, centered);
      float vig = clamp(1.0 - vDist * (uVignette * 2.1), 0.55, 1.0);
      col *= vig;

      // Subtle high-frequency temporal dither to eliminate 8-bit sky/road banding
      float dither = (fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 37.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
      col = clamp(col + dither, 0.0, 1.0);

      gl_FragColor = vec4(col, tex.a);
    }
  `,
};

/**
 * Zero-GC Horizontal Planar Reflection Pass rendering mirrored geometry
 * into a HalfFloat render target with Terathon oblique near-plane clipping.
 */
export class PlanarReflectionRig {
  public readonly renderTarget: THREE.WebGLRenderTarget;
  private readonly reflectionCamera = new THREE.PerspectiveCamera();
  private readonly planeY: number;

  private readonly reflectorPlane = new THREE.Plane();
  private readonly normal = new THREE.Vector3(0, 1, 0);
  private readonly reflectorPos = new THREE.Vector3();
  private readonly camWorldPos = new THREE.Vector3();
  private readonly view = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly lookAtPos = new THREE.Vector3();
  private readonly rotMat = new THREE.Matrix4();
  private readonly clipPlane = new THREE.Vector4();
  private readonly q = new THREE.Vector4();

  constructor(width: number, height: number, planeY = 1.30) {
    this.planeY = planeY;
    this.renderTarget = new THREE.WebGLRenderTarget(
      Math.max(256, Math.floor(width * 0.5)),
      Math.max(144, Math.floor(height * 0.5)),
      {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      },
    );
  }

  public setSize(width: number, height: number): void {
    this.renderTarget.setSize(
      Math.max(256, Math.floor(width * 0.5)),
      Math.max(144, Math.floor(height * 0.5)),
    );
  }

  public render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    mainCamera: THREE.PerspectiveCamera,
    planarUniforms: {
      uReflectionMap: { value: THREE.Texture | null };
      uReflectionMatrix: { value: THREE.Matrix4 };
      uReflectionStrength: { value: number };
      uWetness: { value: number };
    },
    hiddenObjects: THREE.Object3D[],
  ): void {
    mainCamera.updateMatrixWorld();

    this.reflectorPos.set(mainCamera.position.x, this.planeY, mainCamera.position.z);
    this.camWorldPos.setFromMatrixPosition(mainCamera.matrixWorld);
    this.normal.set(0, 1, 0);

    // Skip when camera is underneath water/road plane
    if (this.camWorldPos.y <= this.planeY + 0.05) {
      planarUniforms.uReflectionStrength.value = 0.0;
      return;
    }

    this.view.subVectors(this.reflectorPos, this.camWorldPos);
    this.view.reflect(this.normal).negate();
    this.view.add(this.reflectorPos);

    this.rotMat.extractRotation(mainCamera.matrixWorld);
    this.lookAtPos.set(0, 0, -1).applyMatrix4(this.rotMat).add(this.camWorldPos);

    this.target.subVectors(this.reflectorPos, this.lookAtPos);
    this.target.reflect(this.normal).negate();
    this.target.add(this.reflectorPos);

    const rc = this.reflectionCamera;
    rc.fov = mainCamera.fov;
    rc.aspect = mainCamera.aspect;
    rc.near = mainCamera.near;
    rc.far = mainCamera.far;
    rc.position.copy(this.view);
    rc.up.set(0, 1, 0).applyMatrix4(this.rotMat).reflect(this.normal);
    rc.lookAt(this.target);
    rc.updateMatrixWorld();
    rc.projectionMatrix.copy(mainCamera.projectionMatrix);

    // Update reflection clip matrix before oblique depth modification
    planarUniforms.uReflectionMatrix.value.multiplyMatrices(
      rc.projectionMatrix,
      rc.matrixWorldInverse,
    );
    planarUniforms.uReflectionMap.value = this.renderTarget.texture;

    // Apply Terathon oblique near-plane clipping at y = planeY
    this.reflectorPlane.setFromNormalAndCoplanarPoint(this.normal, this.reflectorPos);
    this.reflectorPlane.applyMatrix4(rc.matrixWorldInverse);
    this.clipPlane.set(
      this.reflectorPlane.normal.x,
      this.reflectorPlane.normal.y,
      this.reflectorPlane.normal.z,
      this.reflectorPlane.constant,
    );

    const proj = rc.projectionMatrix.elements;
    this.q.x = (Math.sign(this.clipPlane.x) + proj[8]) / proj[0];
    this.q.y = (Math.sign(this.clipPlane.y) + proj[9]) / proj[5];
    this.q.z = -1.0;
    this.q.w = (1.0 + proj[10]) / proj[14];
    this.clipPlane.multiplyScalar(2.0 / this.clipPlane.dot(this.q));
    proj[2] = this.clipPlane.x;
    proj[6] = this.clipPlane.y;
    proj[10] = this.clipPlane.z + 1.0 - 0.003;
    proj[14] = this.clipPlane.w;

    // Temporarily disable recursive sampling and hide overlays/contact-shadows
    const prevVisibility: boolean[] = [];
    for (let i = 0; i < hiddenObjects.length; i++) {
      prevVisibility.push(hiddenObjects[i].visible);
      hiddenObjects[i].visible = false;
    }
    const prevStrength = planarUniforms.uReflectionStrength.value;
    planarUniforms.uReflectionStrength.value = 0.0;

    const prevTarget = renderer.getRenderTarget();
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    const prevXr = renderer.xr.enabled;
    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;

    renderer.setRenderTarget(this.renderTarget);
    renderer.state.buffers.depth.setMask(true);
    if (!renderer.autoClear) renderer.clear();
    renderer.render(scene, rc);

    renderer.xr.enabled = prevXr;
    renderer.shadowMap.autoUpdate = prevShadowAuto;
    renderer.setRenderTarget(prevTarget);

    planarUniforms.uReflectionStrength.value = prevStrength > 0 ? prevStrength : 1.0;
    for (let i = 0; i < hiddenObjects.length; i++) {
      hiddenObjects[i].visible = prevVisibility[i];
    }
  }

  public dispose(): void {
    this.renderTarget.dispose();
  }
}
