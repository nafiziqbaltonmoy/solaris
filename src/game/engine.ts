import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { RacingAudioEngine } from './audio';
import { MISSIONS, PAINT_FINISHES, VEHICLES } from './catalog';
import { buildHdriSkyEnvironmentSet } from './hdriSky';
import { PooledParticleSystem } from './particles';
import {
  COLOR_GRADE_PRESETS,
  ColorGradeShader,
  PlanarReflectionRig,
  SpeedMotionBlurShader,
} from './postEffects';
import { createProceduralTextures, type ProceduralTexturePack } from './textures';
import type {
  ActiveMissionHUD,
  CameraMode,
  GamePhase,
  HUDTelemetry,
  InputState,
  MinimapEntity,
  MissionDef,
  MissionResultData,
  PaintFinish,
  TimeOfDay,
  VehicleSpec,
} from './types';
import { buildVehicleRig, type VehicleRig } from './vehicleBuilder';
import { NYCCrowdSystem } from './crowd';
import { FracturePhysicsSystem } from './fracturePhysics';
import { NYCTrafficSystem } from './traffic';
import { buildOpenWorld, type BuiltWorld } from './worldBuilder';
import {
  baseTerrainHeight,
  getBridgeDeckHeight,
  getDistrictName,
  getWorldLayout,
  isLandmass,
  MANHATTAN_AVENUES_X,
  MANHATTAN_STREETS_Z,
  sampleDriveSurface,
  STUNT_RAMPS,
} from './worldData';

interface EngineCallbacks {
  onTelemetry: (telemetry: HUDTelemetry) => void;
  onMissionResult: (result: MissionResultData) => void;
  onDistanceDelta: (km: number, bestDrift: number, longestJump: number) => void;
  onShortcut: (action: 'pause' | 'missions' | 'camera' | 'reset') => void;
}

interface RivalAgent {
  rig: VehicleRig;
  t: number;
  lapProgress: number;
  laneOffset: number;
  baseSpeedMs: number;
  x: number;
  y: number;
  z: number;
  heading: number;
}

interface ActiveMissionRuntime {
  def: MissionDef;
  timeRemaining: number;
  waypointIndex: number;
  completedWaypoints: Set<number>;
  driftScore: number;
  stuntMeters: number;
  damageIntegrity: number;
  playerSplineT: number;
  playerRaceProgress: number;
}

// Reusable scratch math objects (zero GC in animation loop)
const _v3A = new THREE.Vector3();
const _v3B = new THREE.Vector3();
const _v3C = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class OpenWorldRacingEngine {
  private readonly container: HTMLElement;
  private readonly callbacks: EngineCallbacks;
  private readonly isSoftwareGl: boolean;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly headSpotLight: THREE.SpotLight;
  private readonly tailPointLight: THREE.PointLight;
  private readonly nitroPointLight: THREE.PointLight;
  private readonly nypdStrobeLight: THREE.PointLight;
  private readonly streetNeonLight: THREE.PointLight;

  private readonly textures: ProceduralTexturePack;
  private readonly hdriSkySet: ReturnType<typeof buildHdriSkyEnvironmentSet>;
  private readonly world: BuiltWorld;
  private readonly particles: PooledParticleSystem;
  public readonly audio: RacingAudioEngine;

  // Post-processing & Planar Reflections (GPU mode)
  private readonly composer: EffectComposer | null = null;
  private readonly gtaoPass: GTAOPass | null = null;
  private readonly motionBlurPass: ShaderPass | null = null;
  private readonly colorGradePass: ShaderPass | null = null;
  private readonly planarReflectionRig: PlanarReflectionRig | null = null;
  private motionBlurStrength = 0;
  private motionBlurSteer = 0;
  private ambientMoteTimer = 0;

  // Player vehicle state
  private currentSpec: VehicleSpec;
  private currentPaint: PaintFinish;
  private playerRig: VehicleRig;

  private px = 0;
  private py = 1.3;
  private pz = 540;
  private heading = Math.PI; // Facing North up 5th Ave toward Empire State & Times Square
  private vx = 0;
  private vy = 0;
  private vz = 0;
  private steerVisual = 0;
  private nitro = 100;
  private isGrounded = true;
  private takeoffX = 0;
  private takeoffZ = 0;
  private currentAirtimeM = 0;
  private onRampLastFrame = false;

  // Drift scoring state
  private isDrifting = false;
  private driftChainPoints = 0;
  private driftComboTime = 0;
  private driftMultiplier = 1;
  private driftGraceTimer = 0;

  // Game feel juice
  private hitstopTimer = 0;
  private shakeIntensity = 0;
  private eventBanner: { text: string; subtext?: string; accent: string; ttl: number } | null = null;

  // World agents & weather
  private readonly trafficSystem: NYCTrafficSystem;
  private readonly crowdSystem: NYCCrowdSystem;
  private readonly fractureSystem: FracturePhysicsSystem;
  private readonly rivals: RivalAgent[] = [];
  private raceCurve: THREE.CatmullRomCurve3 | null = null;
  private readonly waypointMarker: THREE.Group;
  private readonly navArrow: THREE.Group;
  private readonly rainLines: THREE.LineSegments;
  private readonly rainPositions: Float32Array;

  // Modes & input
  private phase: GamePhase = 'title';
  private cameraMode: CameraMode = 'chase';
  private timeOfDay: TimeOfDay = 'sunset';
  private activeMission: ActiveMissionRuntime | null = null;

  private readonly keysHeld = new Set<string>();
  private readonly touchInput: InputState = {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: false,
    nitro: false,
  };

  // Loop & camera tracking
  private frameId = 0;
  private disposed = false;
  private lastNow = performance.now();
  private elapsed = 0;
  private telemetryTimer = 0;
  private camPos = new THREE.Vector3(-8, 5, 550);
  private camLook = new THREE.Vector3(0, 2.4, 530);
  private orbitAngle = 0.55;
  private sessionDistanceAcc = 0;
  private sessionBestDrift = 0;
  private sessionLongestJump = 0;

  constructor(
    container: HTMLElement,
    initialVehicleId: string,
    initialPaintId: string,
    callbacks: EngineCallbacks,
  ) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();

    const viewW = container.clientWidth || window.innerWidth;
    const viewH = container.clientHeight || window.innerHeight;

    // Renderer configured strictly with Three.js skill standards + PCF Vogel-Disk Soft Shadows
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2),
    );
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setSize(viewW, viewH);

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    // Scene + Dynamic Float32 Equirectangular HDRI Sky Environment Maps
    this.scene = new THREE.Scene();
    this.hdriSkySet = buildHdriSkyEnvironmentSet(this.renderer);
    this.scene.environment = this.hdriSkySet.envs.sunset;
    this.scene.environmentIntensity = 1.18;

    // Perspective Camera (tighter near plane 0.55 prevents Z-fighting on 7200m far depth range)
    const aspect = viewW / viewH;
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.55, 7200);

    // Balanced 3-Point Warm Sun + Cool Hemisphere Fill Lighting
    this.hemiLight = new THREE.HemisphereLight('#84b4e3', '#5c412e', 0.88);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#ffd096', 2.85);
    this.sunLight.position.set(165, 68, -195);
    this.sunLight.castShadow = !this.isSoftwareGl;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    const d = 82;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 380;
    this.sunLight.shadow.radius = 4.2;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.025;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Subtle rim backlight for metallic bevel separation
    const rimLight = new THREE.DirectionalLight('#7cc0ff', 0.55);
    rimLight.position.set(-140, 65, 160);
    this.scene.add(rimLight);

    // Dynamic Vehicle Headlight SpotLight + Pooled Dynamic Point Lights (Zero Shadows)
    this.headSpotLight = new THREE.SpotLight('#eef8ff', 0, 75, Math.PI * 0.24, 0.55, 1.4);
    this.scene.add(this.headSpotLight);
    this.scene.add(this.headSpotLight.target);

    this.tailPointLight = new THREE.PointLight('#ff2e2e', 0, 14, 1.6);
    this.nitroPointLight = new THREE.PointLight('#38bdf8', 0, 20, 1.5);
    this.nypdStrobeLight = new THREE.PointLight('#3b82f6', 0, 28, 1.5);
    this.streetNeonLight = new THREE.PointLight('#fbbf24', 0, 48, 1.4);
    this.scene.add(
      this.tailPointLight,
      this.nitroPointLight,
      this.nypdStrobeLight,
      this.streetNeonLight,
    );

    // Procedural Textures + World + Audio + Particles
    this.textures = createProceduralTextures(this.renderer.capabilities.getMaxAnisotropy());
    this.world = buildOpenWorld(this.textures, this.isSoftwareGl);
    this.scene.add(this.world.root);

    // Pooled Stormy Rain Streak System
    const rainCount = 1100;
    this.rainPositions = new Float32Array(rainCount * 6);
    for (let i = 0; i < rainCount; i++) {
      const rx = (Math.random() - 0.5) * 70;
      const ry = Math.random() * 34;
      const rz = (Math.random() - 0.5) * 70;
      const idx = i * 6;
      this.rainPositions[idx] = rx;
      this.rainPositions[idx + 1] = ry;
      this.rainPositions[idx + 2] = rz;
      this.rainPositions[idx + 3] = rx - 0.14;
      this.rainPositions[idx + 4] = ry - 1.45;
      this.rainPositions[idx + 5] = rz - 0.1;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    this.rainLines = new THREE.LineSegments(
      rainGeo,
      new THREE.LineBasicMaterial({ color: '#cbd5e1', transparent: true, opacity: 0.42 }),
    );
    this.rainLines.visible = false;
    this.rainLines.frustumCulled = false;
    this.scene.add(this.rainLines);

    this.particles = new PooledParticleSystem(520);
    this.scene.add(this.particles.mesh);
    this.audio = new RacingAudioEngine();

    // Player 1969 Mustang Fastback Restomod
    this.currentSpec = VEHICLES.find((v) => v.id === initialVehicleId) ?? VEHICLES[0];
    this.currentPaint = PAINT_FINISHES.find((p) => p.id === initialPaintId) ?? PAINT_FINISHES[0];
    this.playerRig = buildVehicleRig(this.currentSpec, this.currentPaint, this.textures);
    this.scene.add(this.playerRig.root);
    this.placePlayerAt(0, 540, Math.PI);

    // Active Mission 3D Waypoint Gate + Sky Beam + Floating Navigation Arrow
    this.waypointMarker = this.createWaypointMarker();
    this.waypointMarker.visible = false;
    this.scene.add(this.waypointMarker);

    this.navArrow = this.createNavArrow();
    this.navArrow.visible = false;
    this.scene.add(this.navArrow);

    // Spawn Multi-Class NYC Traffic, IK Sidewalk Crowd & Destructible Street Fracture Props
    this.trafficSystem = new NYCTrafficSystem(this.textures);
    this.scene.add(this.trafficSystem.group);
    this.crowdSystem = new NYCCrowdSystem(560);
    this.scene.add(this.crowdSystem.group);
    this.fractureSystem = new FracturePhysicsSystem();
    this.scene.add(this.fractureSystem.group);

    // GPU Post-Processing Pipeline: Planar Reflection -> RenderPass -> GTAO -> Motion Blur -> ACES Output -> Cinematic Color Grade
    if (!this.isSoftwareGl) {
      this.planarReflectionRig = new PlanarReflectionRig(viewW, viewH, 1.3);

      const rt = new THREE.WebGLRenderTarget(viewW, viewH, {
        type: THREE.HalfFloatType,
        samples: 4,
      });
      this.composer = new EffectComposer(this.renderer, rt);
      this.composer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      this.composer.setSize(viewW, viewH);

      this.composer.addPass(new RenderPass(this.scene, this.camera));

      this.gtaoPass = new GTAOPass(this.scene, this.camera, viewW, viewH);
      this.gtaoPass.output = GTAOPass.OUTPUT.Default;
      this.gtaoPass.blendIntensity = 0.72;
      this.gtaoPass.updateGtaoMaterial({
        radius: 2.6,
        distanceExponent: 1.5,
        thickness: 2.4,
        distanceFallOff: 0.9,
        scale: 1.0,
        samples: 10,
      });
      this.gtaoPass.updatePdMaterial({
        lumaPhi: 10,
        depthPhi: 2,
        normalPhi: 3,
        radius: 4,
        rings: 2,
        samples: 8,
      });
      this.composer.addPass(this.gtaoPass);

      this.motionBlurPass = new ShaderPass(SpeedMotionBlurShader);
      this.composer.addPass(this.motionBlurPass);

      this.composer.addPass(new OutputPass());

      this.colorGradePass = new ShaderPass(ColorGradeShader);
      this.composer.addPass(this.colorGradePass);
    }

    this.setTimeOfDay('sunset');

    // Pre-warm shaders on GPU
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Event Listeners
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);

    // Start frame loop
    this.lastNow = performance.now();
    this.tick();
  }

  private createWaypointMarker(): THREE.Group {
    const g = new THREE.Group();
    const gateColor = new THREE.Color('#38bdf8');

    const pillarMat = new THREE.MeshBasicMaterial({
      color: gateColor,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(6.5, 8.2, 65, 24, 1, true),
      pillarMat,
    );
    beam.position.y = 32.5;

    const ringMat = new THREE.MeshStandardMaterial({
      color: gateColor,
      emissive: gateColor,
      emissiveIntensity: 1.8,
      roughness: 0.15,
    });
    const arch = new THREE.Mesh(new THREE.TorusGeometry(8.5, 0.5, 10, 28, Math.PI), ringMat);
    arch.position.y = 0.5;

    const baseRing = new THREE.Mesh(
      new THREE.RingGeometry(7.2, 9.2, 32),
      new THREE.MeshBasicMaterial({
        color: gateColor,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    baseRing.rotation.x = -Math.PI / 2;
    baseRing.position.y = 0.3;

    g.add(beam, arch, baseRing);
    return g;
  }

  private createNavArrow(): THREE.Group {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({
      color: '#f59e0b',
      emissive: '#f59e0b',
      emissiveIntensity: 1.25,
      roughness: 0.2,
    });
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.35, 4), mat);
    tip.rotation.x = Math.PI / 2;
    tip.position.z = 0.55;
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.18, 0.9), mat);
    shaft.position.z = -0.35;
    g.add(tip, shaft);
    return g;
  }

  private spawnRivalsForRace(def: MissionDef): void {
    this.clearRivals();
    const pts = [
      new THREE.Vector3(def.startPos.x, baseTerrainHeight(def.startPos.x, def.startPos.z, true), def.startPos.z),
      ...def.waypoints.map((w) => new THREE.Vector3(w.x, baseTerrainHeight(w.x, w.z, true), w.z)),
    ];
    this.raceCurve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.25);

    const rivalSpecs = [VEHICLES[1], VEHICLES[3], VEHICLES[2]];
    const rivalPaints = [PAINT_FINISHES[2], PAINT_FINISHES[4], PAINT_FINISHES[5]];
    const laneOffsets = [-5.2, 5.2, -2.5];
    const startTs = [0.006, 0.011, 0.015];
    const speeds = [56, 62, 59];

    for (let i = 0; i < 3; i++) {
      const rig = buildVehicleRig(rivalSpecs[i], rivalPaints[i], this.textures);
      this.scene.add(rig.root);
      this.rivals.push({
        rig,
        t: startTs[i],
        lapProgress: startTs[i],
        laneOffset: laneOffsets[i],
        baseSpeedMs: speeds[i],
        x: def.startPos.x,
        y: 1.3,
        z: def.startPos.z,
        heading: def.startPos.heading,
      });
    }
  }

  private clearRivals(): void {
    for (const r of this.rivals) {
      this.scene.remove(r.rig.root);
    }
    this.rivals.length = 0;
    this.raceCurve = null;
  }

  // ---------------- Public Control API ----------------

  public setPhase(next: GamePhase): void {
    this.phase = next;
    if (next === 'playing') {
      this.audio.unlock();
    }
    if (next !== 'playing') {
      this.keysHeld.clear();
      this.audio.updateDriving(false, 0, 0, 0, false);
    }
  }

  public setTouchInput(partial: Partial<InputState>): void {
    if (partial.throttle !== undefined) this.touchInput.throttle = partial.throttle;
    if (partial.brake !== undefined) this.touchInput.brake = partial.brake;
    if (partial.steer !== undefined) this.touchInput.steer = partial.steer;
    if (partial.handbrake !== undefined) this.touchInput.handbrake = partial.handbrake;
    if (partial.nitro !== undefined) this.touchInput.nitro = partial.nitro;
    this.audio.unlock();
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
  }

  public cycleCameraMode(): CameraMode {
    const order: CameraMode[] = ['chase', 'close', 'hood', 'heli'];
    const idx = order.indexOf(this.cameraMode);
    this.cameraMode = order[(idx + 1) % order.length];
    return this.cameraMode;
  }

  public setTimeOfDay(tod: TimeOfDay): void {
    this.timeOfDay = tod;
    this.world.setTimeOfDay(tod, this.sunLight, this.hemiLight, this.scene);
    this.scene.environment = this.hdriSkySet.envs[tod];
    this.scene.environmentIntensity = tod === 'night' ? 0.85 : tod === 'rain' ? 0.95 : 1.18;
    this.renderer.toneMappingExposure =
      tod === 'night' ? 1.2 : tod === 'rain' ? 1.05 : tod === 'day' ? 1.04 : 1.08;
    this.headSpotLight.intensity =
      tod === 'night' ? 58 : tod === 'rain' ? 38 : tod === 'sunset' ? 16 : 0;
    this.rainLines.visible = tod === 'rain';
    this.trafficSystem.setTimeMode(tod === 'night' || tod === 'rain', tod === 'rain');

    if (this.colorGradePass) {
      const lut = COLOR_GRADE_PRESETS[tod];
      const u = this.colorGradePass.uniforms;
      u.uShadowTint.value.set(lut.shadowTint[0], lut.shadowTint[1], lut.shadowTint[2]);
      u.uHighlightTint.value.set(lut.highlightTint[0], lut.highlightTint[1], lut.highlightTint[2]);
      u.uLift.value.set(lut.lift[0], lut.lift[1], lut.lift[2]);
      u.uGain.value.set(lut.gain[0], lut.gain[1], lut.gain[2]);
      u.uContrast.value = lut.contrast;
      u.uVibrance.value = lut.vibrance;
      u.uVignette.value = lut.vignette;
    }
  }

  public cycleTimeOfDay(): TimeOfDay {
    const order: TimeOfDay[] = ['sunset', 'day', 'night', 'rain'];
    const idx = order.indexOf(this.timeOfDay);
    const next = order[(idx + 1) % order.length];
    this.setTimeOfDay(next);
    return next;
  }

  public setVehicleAndPaint(vehicleId: string, paintId: string): void {
    const spec = VEHICLES.find((v) => v.id === vehicleId) ?? this.currentSpec;
    const paint = PAINT_FINISHES.find((p) => p.id === paintId) ?? this.currentPaint;
    const specChanged = spec.id !== this.currentSpec.id;
    this.currentSpec = spec;
    this.currentPaint = paint;

    if (specChanged) {
      this.scene.remove(this.playerRig.root);
      this.playerRig = buildVehicleRig(spec, paint, this.textures);
      this.scene.add(this.playerRig.root);
      this.playerRig.root.position.set(this.px, this.py, this.pz);
      this.playerRig.root.rotation.set(0, this.heading, 0);
    } else {
      this.playerRig.applyPaint(paint);
    }
  }

  public startMission(missionId: string): void {
    const def = MISSIONS.find((m) => m.id === missionId);
    if (!def) return;

    this.audio.unlock();
    this.audio.playMissionStart();
    this.placePlayerAt(def.startPos.x, def.startPos.z, def.startPos.heading);
    this.nitro = 100;
    this.driftChainPoints = 0;
    this.driftMultiplier = 1;
    this.driftComboTime = 0;

    this.activeMission = {
      def,
      timeRemaining: def.timeLimitSec,
      waypointIndex: 0,
      completedWaypoints: new Set<number>(),
      driftScore: 0,
      stuntMeters: 0,
      damageIntegrity: 100,
      playerSplineT: 0,
      playerRaceProgress: 0,
    };

    if (def.type === 'race') {
      this.spawnRivalsForRace(def);
    } else {
      this.clearRivals();
    }

    this.updateWaypointMarkerColor(def.color);
    this.showBanner(def.title, def.subtitle, def.color, 2.8);
    this.setPhase('playing');
  }

  public abortMissionToFreeRoam(): void {
    this.activeMission = null;
    this.clearRivals();
    this.waypointMarker.visible = false;
    this.navArrow.visible = false;
    this.showBanner('Free Roam', 'Drive into glowing world beacons to launch missions', '#0ea5e9', 2.4);
  }

  public resetCarToRoad(): void {
    const layout = getWorldLayout();
    let bestIdx = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < layout.highwaySamples.length; i++) {
      const s = layout.highwaySamples[i];
      const dSq = (s.x - this.px) ** 2 + (s.z - this.pz) ** 2;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
    const target = layout.highwaySamples[bestIdx];
    const tan = layout.highwayTangents[bestIdx];
    const h = Math.atan2(tan.x, tan.z);
    this.placePlayerAt(target.x, target.z, h);
    this.showBanner('Vehicle Reset', 'Returned to highway lane', '#38bdf8', 1.6);
  }

  public placePlayerAt(x: number, z: number, headingRad: number): void {
    this.px = x;
    this.pz = z;
    this.py = sampleDriveSurface(x, z).height + 0.04;
    this.heading = headingRad;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.isGrounded = true;
    this.currentAirtimeM = 0;
    this.playerRig.root.position.set(this.px, this.py, this.pz);
    this.playerRig.root.rotation.set(0, this.heading, 0);

    // Snap camera cleanly behind car when teleporting
    const sinH = Math.sin(this.heading);
    const cosH = Math.cos(this.heading);
    this.camPos.set(this.px - sinH * 10.5, this.py + 4.4, this.pz - cosH * 10.5);
    this.camLook.set(this.px + sinH * 8, this.py + 1.4, this.pz + cosH * 8);
  }

  private updateWaypointMarkerColor(hex: string): void {
    const col = new THREE.Color(hex);
    this.waypointMarker.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mat = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial;
        mat.color.copy(col);
        if (mat.emissive) mat.emissive.copy(col);
      }
    });
  }

  private showBanner(text: string, subtext: string | undefined, accent: string, ttl = 2.0): void {
    this.eventBanner = { text, subtext, accent, ttl };
  }

  // ---------------- Input Handlers ----------------

  private handleResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer) {
      this.composer.setSize(w, h);
    }
    if (this.gtaoPass) {
      this.gtaoPass.setSize(w, h);
    }
    if (this.planarReflectionRig) {
      this.planarReflectionRig.setSize(w, h);
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }
    if (e.repeat) return;

    this.keysHeld.add(e.code);
    this.audio.unlock();

    if (e.code === 'Escape') {
      this.callbacks.onShortcut('pause');
    } else if (e.code === 'KeyM' && this.phase === 'playing') {
      this.callbacks.onShortcut('missions');
    } else if (e.code === 'KeyC' && this.phase === 'playing') {
      this.callbacks.onShortcut('camera');
    } else if (e.code === 'KeyR' && this.phase === 'playing') {
      this.callbacks.onShortcut('reset');
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keysHeld.delete(e.code);
  };

  private handleBlur = (): void => {
    this.keysHeld.clear();
    this.touchInput.throttle = 0;
    this.touchInput.brake = 0;
    this.touchInput.steer = 0;
    this.touchInput.handbrake = false;
    this.touchInput.nitro = false;
  };

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
  };

  private gatherInput(): InputState {
    const kGas = this.keysHeld.has('KeyW') || this.keysHeld.has('ArrowUp') ? 1 : 0;
    const kBrake = this.keysHeld.has('KeyS') || this.keysHeld.has('ArrowDown') ? 1 : 0;
    const kLeft = this.keysHeld.has('KeyA') || this.keysHeld.has('ArrowLeft') ? 1 : 0;
    const kRight = this.keysHeld.has('KeyD') || this.keysHeld.has('ArrowRight') ? 1 : 0;
    const kHandbrake = this.keysHeld.has('Space');
    const kNitro = this.keysHeld.has('ShiftLeft') || this.keysHeld.has('ShiftRight') || this.keysHeld.has('KeyN');

    const kSteer = kRight - kLeft;
    const steer = Math.abs(this.touchInput.steer) > 0.04 ? this.touchInput.steer : kSteer;

    return {
      throttle: Math.max(kGas, this.touchInput.throttle),
      brake: Math.max(kBrake, this.touchInput.brake),
      steer: THREE.MathUtils.clamp(steer, -1, 1),
      handbrake: kHandbrake || this.touchInput.handbrake,
      nitro: kNitro || this.touchInput.nitro,
    };
  }

  // ---------------- Core Simulation Loop ----------------

  private tick = (): void => {
    if (this.disposed) return;

    const now = performance.now();
    const rawDt = (now - this.lastNow) / 1000;
    this.lastNow = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    this.elapsed += dt;

    if (this.eventBanner) {
      this.eventBanner.ttl -= dt;
      if (this.eventBanner.ttl <= 0) this.eventBanner = null;
    }

    if (this.phase === 'playing') {
      if (this.hitstopTimer > 0) {
        this.hitstopTimer -= dt;
      } else {
        this.stepGameplay(dt);
      }
    } else if (this.phase === 'title' || this.phase === 'garage') {
      this.stepShowcaseCamera(dt);
      this.world.updateDynamicWorld(dt, this.elapsed, this.px, this.pz);
      this.trafficSystem.update(dt, this.elapsed, this.px, this.pz, 0, 0, false);
      this.crowdSystem.update(dt, this.elapsed, this.px, this.pz, 0);
      this.fractureSystem.update(dt, this.px, this.py, this.pz, 0, 0, false);
      this.motionBlurStrength = THREE.MathUtils.damp(this.motionBlurStrength, 0, 8, dt);
      this.motionBlurSteer = THREE.MathUtils.damp(this.motionBlurSteer, 0, 8, dt);
    } else {
      this.motionBlurStrength = THREE.MathUtils.damp(this.motionBlurStrength, 0, 8, dt);
    }

    // Periodic ambient atmospheric dust motes / street rain mist
    this.ambientMoteTimer += dt;
    if (this.ambientMoteTimer >= 0.085) {
      this.ambientMoteTimer = 0;
      this.particles.spawnAmbientMote(this.px, this.py, this.pz, this.timeOfDay === 'rain');
    }
    this.particles.update(dt);

    if (this.timeOfDay === 'rain') {
      this.updateRain(dt);
    }

    // Texel-snapped directional shadow frustum eliminates edge shimmer while moving
    const texelStep = (82 * 2) / 2048;
    const snapX = Math.round(this.px / texelStep) * texelStep;
    const snapZ = Math.round(this.pz / texelStep) * texelStep;
    this.sunLight.target.position.set(snapX, this.py, snapZ);
    const sunDir = this.world.skyUniforms.uSunDir.value;
    this.sunLight.position.set(
      snapX + sunDir.x * 165,
      this.py + Math.max(45, sunDir.y * 165),
      snapZ + sunDir.z * 165,
    );

    // Position dynamic forward vehicle headlight SpotLight + Pooled Dynamic Point Lights
    const sinH = Math.sin(this.heading);
    const cosH = Math.cos(this.heading);
    if (this.headSpotLight.intensity > 0.1) {
      this.headSpotLight.position.set(
        this.px + sinH * 2.1,
        this.py + 0.95,
        this.pz + cosH * 2.1,
      );
      this.headSpotLight.target.position.set(
        this.px + sinH * 28,
        this.py - 0.5,
        this.pz + cosH * 28,
      );
    }

    const inputNow = this.phase === 'playing' ? this.gatherInput() : null;
    const isBrakingNow = Boolean(inputNow && (inputNow.brake > 0.1 || inputNow.handbrake));
    const isNitroNow = Boolean(inputNow && inputNow.nitro && this.nitro > 1.5 && inputNow.throttle > 0.1);
    const isLowLight = this.timeOfDay === 'night' || this.timeOfDay === 'rain' || this.timeOfDay === 'sunset';

    // Tail/Brake bounce point light behind car
    this.tailPointLight.position.set(this.px - sinH * 2.6, this.py + 0.72, this.pz - cosH * 2.6);
    const targetTailIntensity = isBrakingNow ? 7.5 : isLowLight ? 2.4 : 0;
    this.tailPointLight.intensity = THREE.MathUtils.damp(this.tailPointLight.intensity, targetTailIntensity, 14, dt);

    // Nitro cyan plasma exhaust light
    this.nitroPointLight.position.set(this.px - sinH * 2.9, this.py + 0.55, this.pz - cosH * 2.9);
    const targetNitroIntensity = isNitroNow ? 12 + Math.sin(this.elapsed * 38) * 3.5 : 0;
    this.nitroPointLight.intensity = THREE.MathUtils.damp(this.nitroPointLight.intensity, targetNitroIntensity, 16, dt);

    // Nearest NYPD Cruiser alternating red/blue strobe light
    if (this.trafficSystem.getNearestNypdPosition(this.px, this.pz, _v3A)) {
      this.nypdStrobeLight.position.copy(_v3A);
      const isBlue = Math.sin(this.elapsed * 11) > 0;
      this.nypdStrobeLight.color.set(isBlue ? '#3b82f6' : '#ef4444');
      this.nypdStrobeLight.intensity = isLowLight ? 11 : 4.5;
    } else {
      this.nypdStrobeLight.intensity = 0;
    }

    // Nearest Manhattan Intersection Sodium Lamp OR Times Square Animated Neon Wash
    if (isLowLight && Math.abs(this.px) < 760) {
      let nearAx = MANHATTAN_AVENUES_X[0];
      let bestAxDist = Infinity;
      for (let i = 0; i < MANHATTAN_AVENUES_X.length; i++) {
        const d = Math.abs(MANHATTAN_AVENUES_X[i] - this.px);
        if (d < bestAxDist) {
          bestAxDist = d;
          nearAx = MANHATTAN_AVENUES_X[i];
        }
      }
      let nearSz = MANHATTAN_STREETS_Z[0];
      let bestSzDist = Infinity;
      for (let i = 0; i < MANHATTAN_STREETS_Z.length; i++) {
        const d = Math.abs(MANHATTAN_STREETS_Z[i] - this.pz);
        if (d < bestSzDist) {
          bestSzDist = d;
          nearSz = MANHATTAN_STREETS_Z[i];
        }
      }
      const inTimesSq = Math.hypot(this.px - -320, this.pz - 260) < 165;
      this.streetNeonLight.position.set(nearAx, 9.5, nearSz);
      if (inTimesSq) {
        this.streetNeonLight.color.setHSL((this.elapsed * 0.14) % 1, 0.85, 0.6);
        this.streetNeonLight.intensity = this.timeOfDay === 'night' ? 24 : 14;
      } else {
        this.streetNeonLight.color.set('#fbbf24');
        this.streetNeonLight.intensity = this.timeOfDay === 'night' ? 16 : 8;
      }
    } else {
      this.streetNeonLight.intensity = 0;
    }

    if (!this.isSoftwareGl && this.composer) {
      if (this.planarReflectionRig) {
        this.planarReflectionRig.render(
          this.renderer,
          this.scene,
          this.camera,
          this.world.planarUniforms,
          [this.rainLines, this.playerRig.contactShadow, this.navArrow],
        );
      }
      if (this.motionBlurPass) {
        this.motionBlurPass.uniforms.uIntensity.value = this.motionBlurStrength;
        this.motionBlurPass.uniforms.uSteerOffset.value = this.motionBlurSteer;
      }
      if (this.colorGradePass) {
        this.colorGradePass.uniforms.uTime.value = this.elapsed;
      }
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    // Emit HUD telemetry at ~20Hz so React stays ultra-snappy
    this.telemetryTimer += dt;
    if (this.telemetryTimer >= 0.05) {
      this.telemetryTimer = 0;
      this.emitTelemetry();
    }

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private stepShowcaseCamera(dt: number): void {
    this.orbitAngle += dt * (this.phase === 'garage' ? 0.34 : 0.22);
    const dist = this.phase === 'garage' ? 7.6 : 9.4;
    const height = this.phase === 'garage' ? 2.4 : 3.2;
    const targetX = this.px + Math.sin(this.orbitAngle) * dist;
    const targetZ = this.pz + Math.cos(this.orbitAngle) * dist;
    const targetY = this.py + height;

    this.camPos.x = THREE.MathUtils.damp(this.camPos.x, targetX, 4.5, dt);
    this.camPos.y = THREE.MathUtils.damp(this.camPos.y, targetY, 4.5, dt);
    this.camPos.z = THREE.MathUtils.damp(this.camPos.z, targetZ, 4.5, dt);

    this.camera.position.copy(this.camPos);
    const lookOffsetY = this.phase === 'garage' ? 1.05 : 1.55;
    this.camera.lookAt(this.px, this.py + lookOffsetY, this.pz);
    this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 54, 4, dt);
    this.camera.updateProjectionMatrix();

    this.playerRig.updateVisuals({
      dt,
      speedMs: 0,
      steerAngle: 0.22,
      isBraking: false,
      isNitro: false,
      pitchRad: 0,
      rollRad: 0,
      isNight: this.timeOfDay === 'night' || this.timeOfDay === 'rain',
      heightAboveGround: 0,
    });
  }

  private updateRain(dt: number): void {
    this.rainLines.position.set(this.px, this.py, this.pz);
    const pos = this.rainLines.geometry.attributes.position as THREE.BufferAttribute;
    const arr = this.rainPositions;
    const fallY = dt * 36;
    const windX = dt * 3.5;
    for (let i = 0; i < arr.length; i += 6) {
      arr[i] -= windX;
      arr[i + 1] -= fallY;
      arr[i + 3] -= windX;
      arr[i + 4] -= fallY;
      if (arr[i + 1] < -2) {
        const nx = (Math.random() - 0.5) * 70;
        const ny = 28 + Math.random() * 8;
        const nz = (Math.random() - 0.5) * 70;
        arr[i] = nx;
        arr[i + 1] = ny;
        arr[i + 2] = nz;
        arr[i + 3] = nx - 0.14;
        arr[i + 4] = ny - 1.45;
        arr[i + 5] = nz - 0.1;
      }
    }
    pos.needsUpdate = true;
  }

  private stepGameplay(dt: number): void {
    const input = this.gatherInput();
    const spec = this.currentSpec;

    // Forward & Right unit vectors in XZ plane (+Z local is forward)
    const sinH = Math.sin(this.heading);
    const cosH = Math.cos(this.heading);
    const fwdSpeed = this.vx * sinH + this.vz * cosH;
    const latSpeed = this.vx * cosH - this.vz * sinH;
    const horizSpeed = Math.hypot(this.vx, this.vz);

    // Surface & ramp sample
    const surf = sampleDriveSurface(this.px, this.pz);
    const offRoadPenalty = surf.isAsphalt ? 1.0 : spec.silhouette === 'baja' ? 0.96 : 0.84;

    // Nitro boost logic
    const canNitro = input.nitro && this.nitro > 1.5 && input.throttle > 0.1;
    const isNitroActive = canNitro;
    if (isNitroActive) {
      this.nitro = Math.max(0, this.nitro - dt * 26);
    } else {
      // Gentle passive recharge
      this.nitro = Math.min(100, this.nitro + dt * 3.5);
    }

    const maxSpeedMs = (spec.maxSpeedKmh / 3.6) * offRoadPenalty * (isNitroActive ? spec.nitroPower : 1.0);
    const accelForce = spec.accel * (isNitroActive ? spec.nitroPower * 1.18 : 1.0) * offRoadPenalty;

    let nextFwd = fwdSpeed;
    let nextLat = latSpeed;

    if (this.isGrounded) {
      // Throttle / Brake / Reverse
      if (input.throttle > 0) {
        const speedRatio = Math.max(0, nextFwd / maxSpeedMs);
        const torqueCurve = Math.max(0.18, 1 - speedRatio * 0.72);
        nextFwd += input.throttle * accelForce * torqueCurve * dt;
      }
      if (input.brake > 0) {
        if (nextFwd > 1.8) {
          nextFwd = Math.max(0, nextFwd - input.brake * 48 * dt);
        } else {
          nextFwd = Math.max(-22, nextFwd - input.brake * 24 * dt);
        }
      }
      if (input.handbrake) {
        nextFwd *= Math.max(0, 1 - 1.15 * dt);
      }

      // Aerodynamic & rolling drag
      const drag = input.throttle > 0.05 ? 0.22 : 0.72;
      nextFwd *= Math.max(0, 1 - drag * dt);
      nextFwd = THREE.MathUtils.clamp(nextFwd, -24, maxSpeedMs);

      // Steering with responsive arcade speed scaling
      const speedFactor = THREE.MathUtils.clamp(Math.abs(nextFwd) / 14, 0, 1);
      const highSpeedDamp = THREE.MathUtils.lerp(1.0, 0.54, THREE.MathUtils.clamp(Math.abs(nextFwd) / 72, 0, 1));
      const driftTurnBoost = input.handbrake ? 1.38 : 1.0;
      const reverseSign = nextFwd >= -0.5 ? 1 : -1;

      const yawRate = -input.steer * spec.handling * speedFactor * highSpeedDamp * driftTurnBoost * reverseSign;
      this.heading += yawRate * dt;

      // Lateral tire grip (reduced during handbrake or sharp high-speed cornering for exhilarating drifts!)
      const lateralGrip = input.handbrake
        ? 1.55 / spec.driftFactor
        : Math.abs(input.steer) > 0.65 && Math.abs(nextFwd) > 30
          ? 4.4 / spec.driftFactor
          : 8.6;
      nextLat *= Math.exp(-lateralGrip * dt);

      // Induce subtle tail slide when kicking handbrake while turning
      if (input.handbrake && Math.abs(input.steer) > 0.2 && nextFwd > 14) {
        nextLat += input.steer * 14 * dt * spec.driftFactor;
      }
    } else {
      // Airborne slight aero drag + gentle midair yaw trim
      nextFwd *= Math.max(0, 1 - 0.08 * dt);
      nextLat *= Math.max(0, 1 - 0.15 * dt);
    }

    // Reconstruct world velocity
    const newSin = Math.sin(this.heading);
    const newCos = Math.cos(this.heading);
    this.vx = nextFwd * newSin + nextLat * newCos;
    this.vz = nextFwd * newCos - nextLat * newSin;

    // Integrate horizontal position
    const prevX = this.px;
    const prevZ = this.pz;
    this.px += this.vx * dt;
    this.pz += this.vz * dt;

    // Accumulate distance driven
    const stepDist = Math.hypot(this.px - prevX, this.pz - prevZ);
    this.sessionDistanceAcc += stepDist / 1000;

    // Sample surface height at new position & handle Stunt Ramp launch / Gravity
    const nextSurf = sampleDriveSurface(this.px, this.pz);
    const groundY = nextSurf.height;

    if (this.isGrounded) {
      if (nextSurf.onRamp) {
        this.py = groundY;
        this.vy = Math.max(0, nextFwd * Math.sin(nextSurf.rampSlopeAngle) * 1.18 * spec.jumpBoost);
        this.onRampLastFrame = true;
      } else {
        if (this.onRampLastFrame && this.vy > 4.5) {
          // Launched off stunt ramp lip!
          this.isGrounded = false;
          this.takeoffX = this.px;
          this.takeoffZ = this.pz;
          this.currentAirtimeM = 0;
          this.onRampLastFrame = false;
        } else {
          this.onRampLastFrame = false;
          if (this.py > groundY + 0.65) {
            this.isGrounded = false;
            this.takeoffX = this.px;
            this.takeoffZ = this.pz;
          } else {
            this.py = groundY;
            this.vy = 0;
          }
        }
      }
    } else {
      this.vy -= 26.5 * dt; // Arcade gravity
      this.py += this.vy * dt;
      this.currentAirtimeM = Math.hypot(this.px - this.takeoffX, this.pz - this.takeoffZ);

      if (this.py <= groundY) {
        this.py = groundY;
        const impactVy = Math.abs(this.vy);
        this.vy = 0;
        this.isGrounded = true;

        // Register completed stunt jump!
        if (this.currentAirtimeM >= 14) {
          const jumpM = Math.round(this.currentAirtimeM);
          this.nitro = Math.min(100, this.nitro + Math.min(35, jumpM * 0.45));
          this.sessionLongestJump = Math.max(this.sessionLongestJump, jumpM);
          this.audio.playImpact(0.45);
          this.shakeIntensity = Math.max(this.shakeIntensity, Math.min(0.65, impactVy * 0.03));

          // Dust landing burst
          for (let i = 0; i < 10; i++) {
            const ang = (i / 10) * Math.PI * 2;
            this.particles.spawn(
              this.px + Math.cos(ang) * 1.2,
              this.py + 0.25,
              this.pz + Math.sin(ang) * 1.2,
              Math.cos(ang) * 4.5,
              1.4,
              Math.sin(ang) * 4.5,
              0.55,
              0.7,
              2.2,
              0.84,
              0.78,
              0.7,
            );
          }

          if (this.activeMission?.def.type === 'stunt') {
            this.activeMission.stuntMeters += jumpM;
            this.audio.playCheckpoint();
            this.showBanner(`BIG AIR +${jumpM}m`, 'Stunt Distance Added', '#a855f7', 2.0);
          } else {
            this.showBanner(`STUNT JUMP ${jumpM}m`, '+Nitro Boost', '#38bdf8', 1.8);
          }
        }
        this.currentAirtimeM = 0;
      }
    }

    // Collisions with World Obstacles & Perimeter Rim
    this.resolveWorldCollisions(dt);

    // Drift detection & combo scoring
    const slipSpeed = Math.abs(nextLat);
    const isActivelyDrifting = this.isGrounded && slipSpeed > 5.2 && horizSpeed > 14;
    this.isDrifting = isActivelyDrifting;

    if (isActivelyDrifting) {
      this.driftComboTime += dt;
      this.driftGraceTimer = 1.25;
      this.driftMultiplier = Math.min(5, 1 + Math.floor(this.driftComboTime / 1.4));
      const gain = slipSpeed * horizSpeed * 0.95 * this.driftMultiplier * spec.driftFactor * dt;
      this.driftChainPoints += gain;
      this.nitro = Math.min(100, this.nitro + dt * 11.5);

      if (this.activeMission?.def.type === 'drift') {
        this.activeMission.driftScore += gain;
      }

      // Emit rear tire drift smoke
      const rearX = this.px - newSin * 1.6;
      const rearZ = this.pz - newCos * 1.6;
      this.particles.spawn(
        rearX - newCos * 0.9,
        this.py + 0.22,
        rearZ + newSin * 0.9,
        -this.vx * 0.1 + (Math.random() - 0.5) * 1.5,
        1.1 + Math.random() * 0.7,
        -this.vz * 0.1 + (Math.random() - 0.5) * 1.5,
        0.55,
        0.55,
        2.1,
        surf.isAsphalt ? 0.88 : 0.8,
        surf.isAsphalt ? 0.9 : 0.56,
        surf.isAsphalt ? 0.94 : 0.38,
      );
      this.particles.spawn(
        rearX + newCos * 0.9,
        this.py + 0.22,
        rearZ - newSin * 0.9,
        -this.vx * 0.1 + (Math.random() - 0.5) * 1.5,
        1.1 + Math.random() * 0.7,
        -this.vz * 0.1 + (Math.random() - 0.5) * 1.5,
        0.55,
        0.55,
        2.1,
        surf.isAsphalt ? 0.88 : 0.8,
        surf.isAsphalt ? 0.9 : 0.56,
        surf.isAsphalt ? 0.94 : 0.38,
      );
    } else if (this.driftGraceTimer > 0) {
      this.driftGraceTimer -= dt;
      if (this.driftGraceTimer <= 0) {
        if (this.driftChainPoints >= 800) {
          const banked = Math.round(this.driftChainPoints);
          this.sessionBestDrift = Math.max(this.sessionBestDrift, banked);
          this.showBanner(`DRIFT ${banked.toLocaleString()} PTS`, `x${this.driftMultiplier} Chain`, '#f59e0b', 1.7);
        }
        this.driftChainPoints = 0;
        this.driftComboTime = 0;
        this.driftMultiplier = 1;
      }
    }

    // Off-road canyon dust / nitro exhaust embers
    if (this.isGrounded && !surf.isAsphalt && horizSpeed > 15 && Math.random() < 0.55) {
      this.particles.spawn(
        this.px - newSin * 2.0,
        this.py + 0.25,
        this.pz - newCos * 2.0,
        (Math.random() - 0.5) * 2,
        1.2,
        (Math.random() - 0.5) * 2,
        0.48,
        0.5,
        1.9,
        0.78,
        0.54,
        0.38,
      );
    }
    if (isNitroActive) {
      this.particles.spawn(
        this.px - newSin * 2.5,
        this.py + 0.45,
        this.pz - newCos * 2.5,
        -newSin * 10 + (Math.random() - 0.5) * 1.5,
        0.4,
        -newCos * 10 + (Math.random() - 0.5) * 1.5,
        0.22,
        0.38,
        0.1,
        0.22,
        0.78,
        1.0,
      );
    }

    if (this.timeOfDay === 'rain' && this.isGrounded && horizSpeed > 14) {
      const rearX = this.px - newSin * 1.55;
      const rearZ = this.pz - newCos * 1.55;
      this.particles.spawnRainSpray(rearX - newCos * 0.9, this.py, rearZ + newSin * 0.9, this.vx, this.vz);
      if (horizSpeed > 26) {
        this.particles.spawnRainSpray(rearX + newCos * 0.9, this.py, rearZ - newSin * 0.9, this.vx, this.vz);
      }
    }

    const speedBlur = THREE.MathUtils.clamp((horizSpeed * 3.6 - 90) / 210, 0, 1) * 0.34;
    const nitroBlur = isNitroActive ? 0.24 : 0;
    const targetBlur = THREE.MathUtils.clamp(speedBlur + nitroBlur, 0, 0.56);
    this.motionBlurStrength = THREE.MathUtils.damp(this.motionBlurStrength, targetBlur, 7.5, dt);
    this.motionBlurSteer = THREE.MathUtils.damp(this.motionBlurSteer, input.steer, 8, dt);

    // Update Player Visual Rig (pitch, roll, steering wheels, brake lights)
    this.steerVisual = THREE.MathUtils.damp(this.steerVisual, -input.steer * 0.45, 12, dt);
    const pitchTarget = this.isGrounded
      ? nextSurf.onRamp
        ? -nextSurf.rampSlopeAngle
        : (input.brake * 0.045 - input.throttle * 0.032 - (isNitroActive ? 0.03 : 0))
      : THREE.MathUtils.clamp(-this.vy * 0.02, -0.28, 0.28);
    const rollTarget = THREE.MathUtils.clamp(nextLat * 0.012 + input.steer * 0.055 * (horizSpeed / 40), -0.14, 0.14);

    this.playerRig.root.position.set(this.px, this.py, this.pz);
    this.playerRig.root.rotation.set(0, this.heading, 0);
    this.playerRig.updateVisuals({
      dt,
      speedMs: nextFwd,
      steerAngle: this.steerVisual,
      isBraking: input.brake > 0.1 || input.handbrake,
      isNitro: isNitroActive,
      pitchRad: pitchTarget,
      rollRad: rollTarget,
      isNight: this.timeOfDay === 'night' || this.timeOfDay === 'rain',
      heightAboveGround: Math.max(0, this.py - groundY),
    });

    // Update Traffic, Crowd, Rivals, Missions, World & Audio
    const trafficRes = this.trafficSystem.update(
      dt,
      this.elapsed,
      this.px,
      this.pz,
      this.vx,
      this.vz,
      true,
    );
    if (trafficRes.collided) {
      this.px += trafficRes.pushX;
      this.pz += trafficRes.pushZ;
      this.vx = trafficRes.bounceVx;
      this.vz = trafficRes.bounceVz;
      this.onVehicleImpact(trafficRes.impactSpeed);
    } else if (trafficRes.nearMiss) {
      this.nitro = Math.min(100, this.nitro + 9);
      this.showBanner('NEAR MISS', '+9% Nitro Boost', '#06b6d4', 1.2);
    }
    this.crowdSystem.update(dt, this.elapsed, this.px, this.pz, horizSpeed);
    const fractureHit = this.fractureSystem.update(
      dt,
      this.px,
      this.py,
      this.pz,
      this.vx,
      this.vz,
      true,
    );
    if (fractureHit.fractured) {
      this.particles.spawnSparkBurst(fractureHit.hitX, fractureHit.hitY, fractureHit.hitZ, 12);
      this.audio.playImpact(THREE.MathUtils.clamp(fractureHit.impactSpeed / 55, 0.18, 0.55));
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.24);
    }
    this.updateRivals(dt);
    this.updateActiveMission(dt, horizSpeed * 3.6);
    this.world.updateDynamicWorld(dt, this.elapsed, this.px, this.pz);

    // Update Chase / Action / Hood Camera
    this.updateDrivingCamera(dt, horizSpeed, isNitroActive, input.steer);

    // Update Procedural Engine + Road/Wind/Rain Noise Audio
    const speedKmh = horizSpeed * 3.6;
    const { rpmRatio } = this.computeGearAndRpm(speedKmh);
    const driftAudio = isActivelyDrifting ? THREE.MathUtils.clamp(slipSpeed / 18, 0, 1) : 0;
    const speedRatio = THREE.MathUtils.clamp(speedKmh / spec.maxSpeedKmh, 0, 1);
    this.audio.updateDriving(
      true,
      rpmRatio,
      input.throttle,
      driftAudio,
      isNitroActive,
      speedRatio,
      !surf.isAsphalt,
      this.timeOfDay === 'rain',
    );

    // Flush distance & record updates periodically
    if (this.sessionDistanceAcc >= 0.08 || this.sessionBestDrift > 0 || this.sessionLongestJump > 0) {
      this.callbacks.onDistanceDelta(
        this.sessionDistanceAcc,
        this.sessionBestDrift,
        this.sessionLongestJump,
      );
      this.sessionDistanceAcc = 0;
      this.sessionBestDrift = 0;
      this.sessionLongestJump = 0;
    }
  }

  private resolveWorldCollisions(_dt: number): void {
    const layout = getWorldLayout();
    const carRadius = 2.05;

    // 1. Cylindrical landmark colliders (Statue of Liberty, props)
    for (let i = 0; i < layout.colliders.length; i++) {
      const c = layout.colliders[i];
      const dx = this.px - c.x;
      const dz = this.pz - c.z;
      const minDist = carRadius + c.radius;
      const dSq = dx * dx + dz * dz;
      if (dSq < minDist * minDist && dSq > 0.0001) {
        const dist = Math.sqrt(dSq);
        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = minDist - dist;
        this.px += nx * overlap;
        this.pz += nz * overlap;

        const vn = this.vx * nx + this.vz * nz;
        if (vn < 0) {
          const impactSpeed = -vn;
          this.vx -= 1.45 * vn * nx;
          this.vz -= 1.45 * vn * nz;
          this.vx *= 0.72;
          this.vz *= 0.72;
          this.onVehicleImpact(impactSpeed);
        }
      }
    }

    // 2. Rectangular NYC Skyscraper & City Block Box Colliders
    for (let i = 0; i < layout.boxColliders.length; i++) {
      const b = layout.boxColliders[i];
      if (
        this.px + carRadius < b.minX ||
        this.px - carRadius > b.maxX ||
        this.pz + carRadius < b.minZ ||
        this.pz - carRadius > b.maxZ
      ) {
        continue;
      }

      const penLeft = this.px + carRadius - b.minX;
      const penRight = b.maxX - (this.px - carRadius);
      const penTop = this.pz + carRadius - b.minZ;
      const penBottom = b.maxZ - (this.pz - carRadius);
      const minPen = Math.min(penLeft, penRight, penTop, penBottom);

      let nx = 0;
      let nz = 0;
      if (minPen === penLeft) {
        this.px = b.minX - carRadius;
        nx = -1;
      } else if (minPen === penRight) {
        this.px = b.maxX + carRadius;
        nx = 1;
      } else if (minPen === penTop) {
        this.pz = b.minZ - carRadius;
        nz = -1;
      } else {
        this.pz = b.maxZ + carRadius;
        nz = 1;
      }

      const vn = this.vx * nx + this.vz * nz;
      if (vn < 0) {
        const impactSpeed = -vn;
        this.vx -= 1.4 * vn * nx;
        this.vz -= 1.4 * vn * nz;
        this.vx *= 0.74;
        this.vz *= 0.74;
        this.onVehicleImpact(impactSpeed);
      }
    }

    // 3. Hudson / East River / NY Harbor Water Recovery
    if (!isLandmass(this.px, this.pz) && getBridgeDeckHeight(this.px, this.pz) === null && this.py < -0.5) {
      this.resetCarToRoad();
      this.showBanner('Harbor Recovery', 'Returned to Manhattan roadway', '#0ea5e9', 1.6);
      return;
    }

    // 4. Outer 10x10km City Perimeter
    const maxBound = layout.worldHalfSize - 150;
    if (Math.abs(this.px) > maxBound) {
      this.px = Math.sign(this.px) * maxBound;
      this.vx *= -0.4;
    }
    if (Math.abs(this.pz) > maxBound) {
      this.pz = Math.sign(this.pz) * maxBound;
      this.vz *= -0.4;
    }
  }

  private onVehicleImpact(impactSpeedMs: number): void {
    if (impactSpeedMs < 6) return;
    const strength = THREE.MathUtils.clamp(impactSpeedMs / 36, 0.2, 1.0);
    this.shakeIntensity = Math.max(this.shakeIntensity, strength * 0.95);
    this.audio.playImpact(strength);
    this.particles.spawnSparkBurst(this.px, this.py + 0.4, this.pz, Math.round(8 + strength * 12));

    // Brief 45ms hitstop on heavy impacts
    if (impactSpeedMs > 22) {
      this.hitstopTimer = 0.045;
    }

    // Break active drift chain on hard crash
    if (impactSpeedMs > 18) {
      this.driftChainPoints = 0;
      this.driftComboTime = 0;
      this.driftMultiplier = 1;
    }

    // Delivery mission chassis integrity loss
    if (this.activeMission?.def.type === 'delivery') {
      const dmg = Math.round(strength * 24);
      this.activeMission.damageIntegrity = Math.max(0, this.activeMission.damageIntegrity - dmg);
      if (this.activeMission.damageIntegrity < 40) {
        this.finishMission(false, 'Chassis damaged below 40% integrity!');
      }
    }
  }

  private updateRivals(dt: number): void {
    if (this.rivals.length === 0) return;
    const curve = this.raceCurve ?? getWorldLayout().highwayCurve;
    const totalLen = curve.getLength();

    const playerProgress = this.activeMission?.playerRaceProgress ?? 0;

    for (let i = 0; i < this.rivals.length; i++) {
      const r = this.rivals[i];
      // Subtle rubber-banding keeps races thrilling right to the finish line
      const diff = playerProgress - r.lapProgress;
      const rubberMult = THREE.MathUtils.clamp(1 + diff * 1.4, 0.84, 1.18);
      const speedMs = r.baseSpeedMs * rubberMult;
      const deltaT = (speedMs / totalLen) * dt;
      r.t = Math.min(0.999, r.t + deltaT);
      r.lapProgress += deltaT;

      curve.getPointAt(r.t, _v3A);
      curve.getTangentAt(r.t, _v3B).normalize();
      _v3C.crossVectors(_v3B, _up).normalize();

      r.x = _v3A.x + _v3C.x * r.laneOffset;
      r.z = _v3A.z + _v3C.z * r.laneOffset;
      r.y = baseTerrainHeight(r.x, r.z, false) + 0.14;
      r.heading = Math.atan2(_v3B.x, _v3B.z);

      r.rig.root.position.set(r.x, r.y, r.z);
      r.rig.root.rotation.set(0, r.heading, 0);
      r.rig.updateVisuals({
        dt,
        speedMs,
        steerAngle: 0,
        isBraking: false,
        isNitro: rubberMult > 1.08,
        pitchRad: -0.02,
        rollRad: 0,
        isNight: this.timeOfDay === 'night' || this.timeOfDay === 'rain',
        heightAboveGround: 0,
      });

      // Rival-to-player collision bump
      const dx = this.px - r.x;
      const dz = this.pz - r.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < 11.2 && dSq > 0.01) {
        const dist = Math.sqrt(dSq);
        const nx = dx / dist;
        const nz = dz / dist;
        this.px += nx * (3.35 - dist);
        this.pz += nz * (3.35 - dist);
        this.vx += nx * 8;
        this.vz += nz * 8;
        this.onVehicleImpact(14);
      }
    }
  }

  private updateActiveMission(dt: number, speedKmh: number): void {
    const am = this.activeMission;
    if (!am) {
      this.waypointMarker.visible = false;
      this.navArrow.visible = false;
      return;
    }

    am.timeRemaining -= dt;
    if (am.timeRemaining <= 0) {
      this.finishMission(false, 'Time expired before completing objective.');
      return;
    }

    const def = am.def;
    const waypoints = def.waypoints;

    if (def.type === 'drift') {
      this.waypointMarker.visible = false;
      this.navArrow.visible = false;
      const target = def.targetScore ?? 10000;
      if (am.driftScore >= target) {
        this.finishMission(true, `Drift Master! ${Math.round(am.driftScore).toLocaleString()} pts`);
      }
      return;
    }

    if (def.type === 'stunt') {
      // Point marker to nearest un-jumped ramp or loop around ramps
      let closestRamp = STUNT_RAMPS[0];
      let minDist = Infinity;
      for (const wp of waypoints) {
        const d = Math.hypot(wp.x - this.px, wp.z - this.pz);
        if (d < minDist && d > 25) {
          minDist = d;
          closestRamp = { ...STUNT_RAMPS[0], x: wp.x, z: wp.z };
        }
      }
      this.positionWaypointAndArrow(closestRamp.x, closestRamp.z);
      const targetM = def.targetScore ?? 180;
      if (am.stuntMeters >= targetM) {
        this.finishMission(true, `Airtime Champion! ${Math.round(am.stuntMeters)}m total flight`);
      }
      return;
    }

    // Sequential waypoint missions (checkpoint, race, speedtrap, delivery)
    const wp = waypoints[am.waypointIndex];
    if (!wp) return;

    this.positionWaypointAndArrow(wp.x, wp.z);

    // Update race progress smoothly for AI rival position calculation
    if (def.type === 'race') {
      const distToWp = Math.hypot(wp.x - this.px, wp.z - this.pz);
      const frac = THREE.MathUtils.clamp(1 - distToWp / 480, 0, 0.99);
      am.playerRaceProgress = (am.waypointIndex + frac) / waypoints.length;
    }

    const hitRadius = wp.radius ?? 20;
    const dist = Math.hypot(this.px - wp.x, this.pz - wp.z);

    if (dist <= hitRadius) {
      if (def.type === 'speedtrap') {
        const reqSpeed = wp.targetSpeedKmh ?? 180;
        if (speedKmh >= reqSpeed) {
          am.waypointIndex++;
          this.nitro = Math.min(100, this.nitro + 35);
          this.audio.playSpeedTrap();
          this.showBanner(
            `RADAR ${Math.round(speedKmh)} KM/H`,
            `Trap ${am.waypointIndex}/${waypoints.length} Cleared!`,
            '#06b6d4',
            1.9,
          );
          if (am.waypointIndex >= waypoints.length) {
            this.finishMission(true, 'All 4 Hyper-Speed Radars triggered!');
          }
        } else {
          this.showBanner(
            `TOO SLOW (${Math.round(speedKmh)} KM/H)`,
            `Need ${reqSpeed}+ km/h — hit Nitro!`,
            '#ef4444',
            1.5,
          );
        }
      } else {
        // Checkpoint, Race, or Delivery gate cleared
        am.waypointIndex++;
        this.nitro = Math.min(100, this.nitro + 18);
        this.audio.playCheckpoint();

        if (def.type === 'checkpoint') {
          am.timeRemaining = Math.min(def.timeLimitSec, am.timeRemaining + 4);
        }

        if (am.waypointIndex >= waypoints.length) {
          if (def.type === 'race') {
            const pos = this.computeRacePosition();
            if (pos === 1) {
              this.finishMission(true, '1st Place Victory on the Manhattan & Brooklyn GP!');
            } else {
              this.finishMission(
                pos <= 2,
                pos <= 2
                  ? `Finished 2nd! Podium secured.`
                  : `Finished ${pos}th — rivals beat you to the line.`,
              );
            }
          } else if (def.type === 'delivery') {
            this.finishMission(
              true,
              `Prototype delivered with ${am.damageIntegrity}% chassis integrity!`,
            );
          } else {
            this.finishMission(
              true,
              `Course completed with ${am.timeRemaining.toFixed(1)}s left!`,
            );
          }
        } else {
          this.showBanner(
            `GATE ${am.waypointIndex} / ${waypoints.length}`,
            def.type === 'checkpoint' ? '+4.0s Bonus Time' : 'Keep Pushing!',
            def.color,
            1.3,
          );
        }
      }
    }
  }

  private positionWaypointAndArrow(wx: number, wz: number): void {
    const wy = baseTerrainHeight(wx, wz, false);
    this.waypointMarker.position.set(wx, wy + 0.1, wz);
    this.waypointMarker.rotation.y = this.elapsed * 0.9;
    this.waypointMarker.visible = true;

    // Floating directional arrow above player car pointing to target waypoint
    this.navArrow.visible = this.cameraMode !== 'hood';
    this.navArrow.position.set(this.px, this.py + 3.15 + Math.sin(this.elapsed * 4) * 0.14, this.pz);
    const angle = Math.atan2(wx - this.px, wz - this.pz);
    this.navArrow.rotation.set(0, angle, 0);
  }

  private computeRacePosition(): number {
    if (!this.activeMission) return 1;
    let pos = 1;
    for (const r of this.rivals) {
      if (r.lapProgress > this.activeMission.playerRaceProgress) pos++;
    }
    return pos;
  }

  private finishMission(success: boolean, reason: string): void {
    const am = this.activeMission;
    if (!am) return;
    const def = am.def;

    let stars = 0;
    if (success) {
      const timeRatio = am.timeRemaining / def.timeLimitSec;
      stars = timeRatio > 0.34 ? 3 : timeRatio > 0.16 ? 2 : 1;
      if (def.type === 'delivery') {
        stars = am.damageIntegrity >= 90 ? 3 : am.damageIntegrity >= 70 ? 2 : 1;
      }
      if (def.type === 'race') {
        const pos = this.computeRacePosition();
        stars = pos === 1 ? 3 : 2;
      }
      this.audio.playMissionComplete();
    } else {
      this.audio.playMissionFailed();
    }

    const creditsEarned = success ? Math.round(def.rewardCredits * (0.7 + stars * 0.15)) : Math.round(def.rewardCredits * 0.15);

    let summaryMetricLabel = 'Time Remaining';
    let summaryMetricValue = `${Math.max(0, am.timeRemaining).toFixed(1)}s`;
    if (def.type === 'drift') {
      summaryMetricLabel = 'Drift Score';
      summaryMetricValue = `${Math.round(am.driftScore).toLocaleString()} pts`;
    } else if (def.type === 'stunt') {
      summaryMetricLabel = 'Total Jump Distance';
      summaryMetricValue = `${Math.round(am.stuntMeters)}m`;
    } else if (def.type === 'delivery') {
      summaryMetricLabel = 'Chassis Integrity';
      summaryMetricValue = `${am.damageIntegrity}%`;
    } else if (def.type === 'race') {
      const pos = this.computeRacePosition();
      summaryMetricLabel = 'Finish Position';
      summaryMetricValue = `${pos}${pos === 1 ? 'st' : pos === 2 ? 'nd' : pos === 3 ? 'rd' : 'th'} / 4`;
    }

    this.activeMission = null;
    this.clearRivals();
    this.waypointMarker.visible = false;
    this.navArrow.visible = false;
    this.setPhase('mission_result');

    this.callbacks.onMissionResult({
      missionId: def.id,
      title: def.title,
      success,
      stars,
      creditsEarned,
      summaryMetricLabel,
      summaryMetricValue,
      reason,
    });
  }

  private updateDrivingCamera(dt: number, speedMs: number, isNitro: boolean, steerInput: number): void {
    const sinH = Math.sin(this.heading);
    const cosH = Math.cos(this.heading);

    // Decay camera shake smoothly
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 2.4);
    const shakeX = (Math.random() - 0.5) * this.shakeIntensity * 0.8;
    const shakeY = (Math.random() - 0.5) * this.shakeIntensity * 0.6;

    if (this.cameraMode === 'hood') {
      this.camera.position.set(
        this.px + sinH * 0.85 + shakeX * 0.35,
        this.py + 1.48 + shakeY * 0.35,
        this.pz + cosH * 0.85,
      );
      this.camera.lookAt(
        this.px + sinH * 36,
        this.py + 1.25,
        this.pz + cosH * 36,
      );
      const targetFov = 70 + Math.min(14, speedMs * 0.16) + (isNitro ? 7 : 0);
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 6, dt);
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.cameraMode === 'heli') {
      const desiredX = this.px - sinH * 36 + cosH * 14;
      const desiredZ = this.pz - cosH * 36 - sinH * 14;
      const desiredY = this.py + 22;

      this.camPos.x = THREE.MathUtils.damp(this.camPos.x, desiredX, 5.5, dt);
      this.camPos.y = THREE.MathUtils.damp(this.camPos.y, desiredY, 5.5, dt);
      this.camPos.z = THREE.MathUtils.damp(this.camPos.z, desiredZ, 5.5, dt);

      this.camLook.x = THREE.MathUtils.damp(this.camLook.x, this.px + sinH * 28, 7, dt);
      this.camLook.y = THREE.MathUtils.damp(this.camLook.y, this.py + 3.5, 7, dt);
      this.camLook.z = THREE.MathUtils.damp(this.camLook.z, this.pz + cosH * 28, 7, dt);

      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 58, 4.5, dt);
      this.camera.updateProjectionMatrix();
      return;
    }

    const dist = this.cameraMode === 'close' ? 6.6 : 9.4;
    const height = this.cameraMode === 'close' ? 2.55 : 3.75;
    const speedPullback = Math.min(2.4, speedMs * 0.03) + (isNitro ? 1.15 : 0);
    const sideSwing = steerInput * 1.15;

    const desiredX = this.px - sinH * (dist + speedPullback) + cosH * sideSwing;
    const desiredZ = this.pz - cosH * (dist + speedPullback) - sinH * sideSwing;
    const groundAtCam = baseTerrainHeight(desiredX, desiredZ, false);
    const desiredY = Math.max(groundAtCam + 1.4, this.py + height);

    this.camPos.x = THREE.MathUtils.damp(this.camPos.x, desiredX, 8.5, dt);
    this.camPos.y = THREE.MathUtils.damp(this.camPos.y, desiredY, 7.5, dt);
    this.camPos.z = THREE.MathUtils.damp(this.camPos.z, desiredZ, 8.5, dt);

    const lookX = this.px + sinH * 11;
    const lookY = this.py + 1.45;
    const lookZ = this.pz + cosH * 11;
    this.camLook.x = THREE.MathUtils.damp(this.camLook.x, lookX, 12, dt);
    this.camLook.y = THREE.MathUtils.damp(this.camLook.y, lookY, 12, dt);
    this.camLook.z = THREE.MathUtils.damp(this.camLook.z, lookZ, 12, dt);

    this.camera.position.set(
      this.camPos.x + shakeX,
      this.camPos.y + shakeY,
      this.camPos.z,
    );
    this.camera.lookAt(this.camLook);

    const baseFov = this.cameraMode === 'close' ? 66 : 61;
    const targetFov = baseFov + Math.min(13, speedMs * 0.16) + (isNitro ? 7.5 : 0);
    this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 5.5, dt);
    this.camera.updateProjectionMatrix();
  }

  private computeGearAndRpm(speedKmh: number): { gear: number; rpmRatio: number } {
    const thresholds = [0, 52, 98, 146, 198, 250, 340];
    let gear = 1;
    for (let g = 1; g <= 6; g++) {
      if (speedKmh >= thresholds[g - 1]) gear = g;
    }
    const low = thresholds[gear - 1];
    const high = thresholds[gear];
    const ratio = THREE.MathUtils.clamp((speedKmh - low) / Math.max(1, high - low), 0.15, 0.98);
    return { gear, rpmRatio: ratio };
  }

  private emitTelemetry(): void {
    const speedKmh = Math.round(Math.hypot(this.vx, this.vz) * 3.6);
    const { gear, rpmRatio } = this.computeGearAndRpm(speedKmh);

    // Detect nearby World Mission Beacon in Free Roam
    let nearbyBeaconMissionId: string | null = null;
    let nearbyBeaconTitle: string | null = null;
    if (!this.activeMission && this.phase === 'playing') {
      for (const m of MISSIONS) {
        const d = Math.hypot(this.px - m.beaconPos.x, this.pz - m.beaconPos.z);
        if (d < 17) {
          nearbyBeaconMissionId = m.id;
          nearbyBeaconTitle = m.title;
          break;
        }
      }
    }

    // Build active mission HUD readout
    let activeMissionHUD: ActiveMissionHUD | null = null;
    if (this.activeMission) {
      const am = this.activeMission;
      const def = am.def;
      if (def.type === 'drift') {
        activeMissionHUD = {
          missionId: def.id,
          title: def.title,
          type: def.type,
          timeRemaining: am.timeRemaining,
          progressCurrent: Math.round(am.driftScore),
          progressTarget: def.targetScore ?? 10000,
          progressUnit: 'PTS',
          objectiveHint: 'Slide corners to build x5 drift combos',
        };
      } else if (def.type === 'stunt') {
        activeMissionHUD = {
          missionId: def.id,
          title: def.title,
          type: def.type,
          timeRemaining: am.timeRemaining,
          progressCurrent: Math.round(am.stuntMeters),
          progressTarget: def.targetScore ?? 180,
          progressUnit: 'm',
          objectiveHint: 'Hit glowing launch ramps at high speed',
        };
      } else {
        const wp = def.waypoints[am.waypointIndex];
        activeMissionHUD = {
          missionId: def.id,
          title: def.title,
          type: def.type,
          timeRemaining: am.timeRemaining,
          progressCurrent: am.waypointIndex,
          progressTarget: def.waypoints.length,
          progressUnit: def.type === 'speedtrap' ? 'TRAPS' : 'GATES',
          objectiveHint:
            def.type === 'speedtrap' && wp?.targetSpeedKmh
              ? `Target: ${wp.targetSpeedKmh}+ km/h through ${wp.label ?? 'Radar'}`
              : def.type === 'delivery'
                ? 'Keep chassis integrity above 40%'
                : 'Follow the glowing sky beacon & arrow',
          racePosition: def.type === 'race' ? this.computeRacePosition() : undefined,
          raceTotal: def.type === 'race' ? 4 : undefined,
          damageIntegrity: def.type === 'delivery' ? am.damageIntegrity : undefined,
        };
      }
    }

    // Minimap entities
    const minimapEntities: MinimapEntity[] = [];
    if (!this.activeMission) {
      for (const m of MISSIONS) {
        minimapEntities.push({
          x: m.beaconPos.x,
          z: m.beaconPos.z,
          kind: 'beacon',
          color: m.color,
        });
      }
    } else if (this.waypointMarker.visible) {
      minimapEntities.push({
        x: this.waypointMarker.position.x,
        z: this.waypointMarker.position.z,
        kind: 'waypoint',
        color: this.activeMission.def.color,
      });
    }
    for (const r of this.rivals) {
      minimapEntities.push({ x: r.x, z: r.z, kind: 'rival', color: '#ef4444' });
    }
    for (const ramp of STUNT_RAMPS) {
      minimapEntities.push({ x: ramp.x, z: ramp.z, kind: 'ramp', color: '#a855f7' });
    }

    this.callbacks.onTelemetry({
      speedKmh,
      rpmRatio,
      gear,
      nitro: Math.round(this.nitro),
      isNitroActive: this.gatherInput().nitro && this.nitro > 2 && this.phase === 'playing',
      isDrifting: this.isDrifting,
      currentDriftPoints: Math.round(this.driftChainPoints),
      driftMultiplier: this.driftMultiplier,
      airtimeMeters: Math.round(this.currentAirtimeM),
      district: getDistrictName(this.px, this.pz),
      playerX: this.px,
      playerZ: this.pz,
      playerHeading: this.heading,
      activeMission: activeMissionHUD,
      nearbyBeaconMissionId,
      nearbyBeaconTitle,
      eventBanner: this.eventBanner
        ? {
            text: this.eventBanner.text,
            subtext: this.eventBanner.subtext,
            accent: this.eventBanner.accent,
          }
        : null,
      minimapEntities,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);

    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);

    this.audio.dispose();
    this.particles.dispose();
    this.crowdSystem.dispose();
    this.trafficSystem.dispose();
    this.fractureSystem.dispose();
    this.textures.dispose();
    this.hdriSkySet.dispose();
    this.planarReflectionRig?.dispose();
    this.gtaoPass?.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
