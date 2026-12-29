import * as THREE from 'three';
import { getGridSignalPhase } from './hardSurfaceProps';
import type { ProceduralTexturePack } from './textures';
import {
  BROOKLYN_BRIDGE_Z,
  CENTRAL_PARK_BOUNDS,
  MANHATTAN_AVENUES_X,
  MANHATTAN_BRIDGE_Z,
  MANHATTAN_STREETS_Z,
  baseTerrainHeight,
  getWorldLayout,
} from './worldData';

type VehicleRole = 'sedan' | 'taxi' | 'nypd' | 'suv' | 'truck' | 'bus';

interface RoadLaneTrack {
  id: number;
  kind: 'highway' | 'axis';
  axis?: 'x' | 'z';
  fixedCoord?: number;
  start?: number;
  end?: number;
  dir?: 1 | -1;
}

interface TrafficUnit {
  role: VehicleRole;
  track: RoadLaneTrack;
  progress: number;
  baseSpeed: number;
  currentSpeed: number;
  wheelAngle: number;
  laneOffset: number;
  dir: 1 | -1;
  halfLen: number;
  halfWidth: number;
  x: number;
  y: number;
  z: number;
  heading: number;
  isBraking: boolean;
  nearMissCooldown: number;
  slotIndex: number;
}

export interface TrafficInteractionResult {
  collided: boolean;
  pushX: number;
  pushZ: number;
  bounceVx: number;
  bounceVz: number;
  impactSpeed: number;
  nearMiss: boolean;
}

const SEDAN_PAINTS = [
  '#e2e8f0',
  '#334155',
  '#1d4ed8',
  '#94a3b8',
  '#047857',
  '#1e293b',
  '#b91c1c',
  '#d97706',
];

const _v3A = new THREE.Vector3();
const _v3B = new THREE.Vector3();
const _v3C = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _cBrake = new THREE.Color('#ff2222');
const _cTail = new THREE.Color('#a31616');

function seededRand(seedInit: number): () => number {
  let s = seedInit;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/**
 * Intelligent Driver Model (IDM) + Signal-Aware Multi-Class NYC Traffic Simulation:
 * 68 vehicles across Manhattan Grid + Grand Expressway + Bridges with synced
 * Midtown traffic signal stops, headway car-following, spinning wheels, glowing
 * brake lights, and dynamic player collision / near-miss physics.
 */
export class NYCTrafficSystem {
  public readonly group = new THREE.Group();
  private readonly units: TrafficUnit[] = [];
  private readonly dummy = new THREE.Object3D();

  private readonly lightCount: number;
  private readonly lightBodyInst: THREE.InstancedMesh;
  private readonly lightCabinInst: THREE.InstancedMesh;
  private readonly lightWheelInst: THREE.InstancedMesh;
  private readonly taxiSignInst: THREE.InstancedMesh;
  private readonly nypdBarInst: THREE.InstancedMesh;

  private readonly heavyCount: number;
  private readonly heavyCabInst: THREE.InstancedMesh;
  private readonly heavyBoxInst: THREE.InstancedMesh;
  private readonly heavyWheelInst: THREE.InstancedMesh;

  private readonly headLightInst: THREE.InstancedMesh;
  private readonly tailLightInst: THREE.InstancedMesh;

  private readonly headMat: THREE.MeshStandardMaterial;
  private readonly tailMat: THREE.MeshStandardMaterial;
  private readonly taxiSignMat: THREE.MeshStandardMaterial;
  private readonly nypdBarMat: THREE.MeshStandardMaterial;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly taxiUnitIndices: number[] = [];
  private readonly nypdUnitIndices: number[] = [];

  constructor(textures: ProceduralTexturePack) {
    const rand = seededRand(196901);

    const tracks: RoadLaneTrack[] = [];
    let nextId = 0;

    // Grand NYC Expressway + East River Bridges + Harbor Loop
    tracks.push({ id: nextId++, kind: 'highway', dir: 1 });
    tracks.push({ id: nextId++, kind: 'highway', dir: -1 });

    // Manhattan N-S Avenues
    for (const ax of MANHATTAN_AVENUES_X) {
      const minZ = -1880;
      const maxZ = Math.abs(ax) > 500 ? 1960 : 2160;
      tracks.push({ id: nextId++, kind: 'axis', axis: 'z', fixedCoord: ax - 5.6, start: minZ, end: maxZ, dir: 1 });
      tracks.push({ id: nextId++, kind: 'axis', axis: 'z', fixedCoord: ax + 5.6, start: minZ, end: maxZ, dir: -1 });
    }

    // Manhattan E-W Crosstown Streets
    const activeStreets = MANHATTAN_STREETS_Z.filter((z) => z >= -1420 && z <= 1980);
    for (const sz of activeStreets) {
      tracks.push({ id: nextId++, kind: 'axis', axis: 'x', fixedCoord: sz + 5.2, start: -660, end: 660, dir: 1 });
      tracks.push({ id: nextId++, kind: 'axis', axis: 'x', fixedCoord: sz - 5.2, start: -660, end: 660, dir: -1 });
    }

    // Central Park Perimeter Loop
    tracks.push(
      { id: nextId++, kind: 'axis', axis: 'z', fixedCoord: CENTRAL_PARK_BOUNDS.minX + 4.4, start: CENTRAL_PARK_BOUNDS.minZ + 20, end: CENTRAL_PARK_BOUNDS.maxZ - 20, dir: 1 },
      { id: nextId++, kind: 'axis', axis: 'z', fixedCoord: CENTRAL_PARK_BOUNDS.maxX - 4.4, start: CENTRAL_PARK_BOUNDS.minZ + 20, end: CENTRAL_PARK_BOUNDS.maxZ - 20, dir: -1 },
    );

    const totalCount = 68;
    const lightRoles: VehicleRole[] = [];
    const heavyRoles: VehicleRole[] = [];

    for (let i = 0; i < totalCount; i++) {
      let role: VehicleRole;
      if (i % 9 === 0) role = 'bus';
      else if (i % 7 === 0) role = 'truck';
      else if (i % 10 === 4) role = 'nypd';
      else if (i % 3 === 0) role = 'taxi';
      else if (i % 5 === 2) role = 'suv';
      else role = 'sedan';

      let track: RoadLaneTrack;
      if (i < 24) {
        track = i % 3 === 0 ? tracks[1] : tracks[0];
      } else {
        const gridTracks = tracks.slice(2);
        track = gridTracks[Math.floor(rand() * gridTracks.length)];
      }

      const isHeavy = role === 'truck' || role === 'bus';
      const slotIndex = isHeavy ? heavyRoles.length : lightRoles.length;
      if (isHeavy) heavyRoles.push(role);
      else lightRoles.push(role);

      const dir: 1 | -1 = track.dir ?? 1;
      const laneOffset = track.kind === 'highway' ? (dir === 1 ? 6.2 : -6.2) : 0;
      const progress =
        track.kind === 'highway'
          ? (i / 24 + rand() * 0.03) % 1
          : THREE.MathUtils.lerp(track.start!, track.end!, rand());

      const baseSpeed =
        role === 'bus'
          ? 13.0 + rand() * 3.0
          : role === 'truck'
            ? 14.5 + rand() * 4.0
            : role === 'nypd'
              ? 21.5 + rand() * 4.5
              : 17.0 + rand() * 5.5;

      const halfLen = role === 'bus' ? 4.8 : role === 'truck' ? 3.5 : 2.2;
      const halfWidth = isHeavy ? 1.2 : 0.98;

      this.units.push({
        role,
        track,
        progress,
        baseSpeed,
        currentSpeed: baseSpeed * 0.65,
        wheelAngle: rand() * Math.PI * 2,
        laneOffset,
        dir,
        halfLen,
        halfWidth,
        x: 0,
        y: 1.3,
        z: 0,
        heading: 0,
        isBraking: false,
        nearMissCooldown: 0,
        slotIndex,
      });
    }

    this.lightCount = lightRoles.length;
    this.heavyCount = heavyRoles.length;

    const bodyGeo = new THREE.BoxGeometry(1.94, 0.58, 4.32);
    const cabinGeo = new THREE.BoxGeometry(1.64, 0.52, 2.18);
    const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.25, 12);
    wheelGeo.rotateZ(Math.PI / 2);

    const heavyCabGeo = new THREE.BoxGeometry(2.35, 1.85, 2.1);
    const heavyBoxGeo = new THREE.BoxGeometry(2.44, 2.45, 6.8);
    const heavyWheelGeo = new THREE.CylinderGeometry(0.48, 0.48, 0.32, 12);
    heavyWheelGeo.rotateZ(Math.PI / 2);

    const taxiSignGeo = new THREE.BoxGeometry(0.58, 0.20, 0.26);
    const nypdBarGeo = new THREE.BoxGeometry(1.12, 0.14, 0.28);
    const lampStripGeo = new THREE.BoxGeometry(1.56, 0.14, 0.09);

    this.geometries.push(
      bodyGeo,
      cabinGeo,
      wheelGeo,
      heavyCabGeo,
      heavyBoxGeo,
      heavyWheelGeo,
      taxiSignGeo,
      nypdBarGeo,
      lampStripGeo,
    );

    const paintMat = new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      metalness: 0.56,
      roughness: 0.24,
      clearcoat: 0.9,
      clearcoatRoughness: 0.1,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#0e1726',
      roughness: 0.06,
      metalness: 0.2,
      clearcoat: 1.0,
    });
    const tireMat = new THREE.MeshStandardMaterial({
      color: '#171a21',
      normalMap: textures.tireNormal,
      roughness: 0.88,
    });
    const heavyCabMat = new THREE.MeshStandardMaterial({
      color: '#f1f5f9',
      roughness: 0.42,
      metalness: 0.32,
    });
    const heavyBoxMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.5,
      metalness: 0.22,
    });

    this.taxiSignMat = new THREE.MeshStandardMaterial({
      color: '#fef08a',
      emissive: '#facc15',
      emissiveIntensity: 1.8,
      roughness: 0.2,
    });
    this.nypdBarMat = new THREE.MeshStandardMaterial({
      color: '#ef4444',
      emissive: '#3b82f6',
      emissiveIntensity: 2.2,
      roughness: 0.15,
    });
    this.headMat = new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      emissive: '#fff7d6',
      emissiveIntensity: 1.8,
      roughness: 0.1,
    });
    this.tailMat = new THREE.MeshStandardMaterial({
      color: '#991b1b',
      emissive: '#ef4444',
      emissiveIntensity: 1.5,
      roughness: 0.15,
    });

    this.materials.push(
      paintMat,
      glassMat,
      tireMat,
      heavyCabMat,
      heavyBoxMat,
      this.taxiSignMat,
      this.nypdBarMat,
      this.headMat,
      this.tailMat,
    );

    this.lightBodyInst = new THREE.InstancedMesh(bodyGeo, paintMat, Math.max(1, this.lightCount));
    this.lightCabinInst = new THREE.InstancedMesh(cabinGeo, glassMat, Math.max(1, this.lightCount));
    this.lightWheelInst = new THREE.InstancedMesh(wheelGeo, tireMat, Math.max(1, this.lightCount * 4));

    this.heavyCabInst = new THREE.InstancedMesh(heavyCabGeo, heavyCabMat, Math.max(1, this.heavyCount));
    this.heavyBoxInst = new THREE.InstancedMesh(heavyBoxGeo, heavyBoxMat, Math.max(1, this.heavyCount));
    this.heavyWheelInst = new THREE.InstancedMesh(heavyWheelGeo, tireMat, Math.max(1, this.heavyCount * 4));

    for (let i = 0; i < this.units.length; i++) {
      if (this.units[i].role === 'taxi') this.taxiUnitIndices.push(i);
      if (this.units[i].role === 'nypd') this.nypdUnitIndices.push(i);
    }
    this.taxiSignInst = new THREE.InstancedMesh(
      taxiSignGeo,
      this.taxiSignMat,
      Math.max(1, this.taxiUnitIndices.length),
    );
    this.nypdBarInst = new THREE.InstancedMesh(
      nypdBarGeo,
      this.nypdBarMat,
      Math.max(1, this.nypdUnitIndices.length),
    );

    this.headLightInst = new THREE.InstancedMesh(lampStripGeo, this.headMat, totalCount);
    this.tailLightInst = new THREE.InstancedMesh(lampStripGeo, this.tailMat, totalCount);

    const allInstanced = [
      this.lightBodyInst,
      this.lightCabinInst,
      this.lightWheelInst,
      this.heavyCabInst,
      this.heavyBoxInst,
      this.heavyWheelInst,
      this.taxiSignInst,
      this.nypdBarInst,
      this.headLightInst,
      this.tailLightInst,
    ];

    for (const im of allInstanced) {
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      this.group.add(im);
    }
    this.lightBodyInst.castShadow = true;
    this.heavyBoxInst.castShadow = true;

    const cTmp = new THREE.Color();
    let pSeed = 0;
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (u.role === 'truck' || u.role === 'bus') {
        cTmp.set(u.role === 'bus' ? '#1d4ed8' : pSeed % 2 === 0 ? '#e2e8f0' : '#0284c7');
        this.heavyBoxInst.setColorAt(u.slotIndex, cTmp);
        cTmp.set(u.role === 'bus' ? '#f8fafc' : '#cbd5e1');
        this.heavyCabInst.setColorAt(u.slotIndex, cTmp);
      } else {
        const hex =
          u.role === 'taxi'
            ? '#facc15'
            : u.role === 'nypd'
              ? '#0f172a'
              : SEDAN_PAINTS[pSeed % SEDAN_PAINTS.length];
        cTmp.set(hex);
        this.lightBodyInst.setColorAt(u.slotIndex, cTmp);
      }
      cTmp.set('#ef4444');
      this.tailLightInst.setColorAt(i, cTmp);
      pSeed++;
    }
    if (this.lightBodyInst.instanceColor) this.lightBodyInst.instanceColor.needsUpdate = true;
    if (this.heavyBoxInst.instanceColor) this.heavyBoxInst.instanceColor.needsUpdate = true;
    if (this.heavyCabInst.instanceColor) this.heavyCabInst.instanceColor.needsUpdate = true;
    if (this.tailLightInst.instanceColor) this.tailLightInst.instanceColor.needsUpdate = true;

    this.syncUnitPositions();
    this.writeAllMatrices(0);
  }

  /**
   * Finds distance along track ahead to the nearest red/amber Manhattan intersection stop line.
   */
  private getSignalStopGap(u: TrafficUnit, nsStopped: boolean, ewStopped: boolean): number {
    if (u.track.kind !== 'axis') return 999;

    const coord = u.progress;
    if (u.track.axis === 'z') {
      if (!nsStopped) return 999;
      let best = 999;
      for (let i = 0; i < MANHATTAN_STREETS_Z.length; i++) {
        const sz = MANHATTAN_STREETS_Z[i];
        const stopLine = sz - u.dir * 16.5;
        const distToLine = (stopLine - coord) * u.dir;
        if (distToLine > -1.0 && distToLine < best) {
          best = distToLine;
        }
      }
      return best;
    }

    // Crosstown street (axis === 'x')
    if (!ewStopped) return 999;
    let best = 999;
    for (let i = 0; i < MANHATTAN_AVENUES_X.length; i++) {
      const ax = MANHATTAN_AVENUES_X[i];
      const stopLine = ax - u.dir * 16.8;
      const distToLine = (stopLine - coord) * u.dir;
      if (distToLine > -1.0 && distToLine < best) {
        best = distToLine;
      }
    }
    return best;
  }

  private syncUnitPositions(): void {
    const curve = getWorldLayout().highwayCurve;
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (u.track.kind === 'highway') {
        curve.getPointAt(u.progress, _v3A);
        curve.getTangentAt(u.progress, _v3B).normalize();
        _v3C.crossVectors(_v3B, _up).normalize();
        u.x = _v3A.x + _v3C.x * u.laneOffset;
        u.z = _v3A.z + _v3C.z * u.laneOffset;
        u.heading = Math.atan2(_v3B.x * u.dir, _v3B.z * u.dir);
      } else if (u.track.axis === 'z') {
        u.x = u.track.fixedCoord!;
        u.z = u.progress;
        u.heading = u.dir === 1 ? 0 : Math.PI;
      } else {
        u.x = u.progress;
        u.z = u.track.fixedCoord!;
        u.heading = u.dir === 1 ? Math.PI * 0.5 : -Math.PI * 0.5;
      }
      u.y = baseTerrainHeight(u.x, u.z, false) + 0.08;
    }
  }

  private writeAllMatrices(elapsed: number): void {
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      const sinH = Math.sin(u.heading);
      const cosH = Math.cos(u.heading);

      if (u.role === 'truck' || u.role === 'bus') {
        const isBus = u.role === 'bus';
        const lenScale = isBus ? 1.38 : 0.94;
        const boxHeightScale = isBus ? 1.05 : 1.0;

        const boxZ = isBus ? -0.45 : -1.1;
        this.dummy.position.set(u.x + sinH * boxZ, u.y + 1.66, u.z + cosH * boxZ);
        this.dummy.rotation.set(0, u.heading, 0);
        this.dummy.scale.set(1, boxHeightScale, lenScale);
        this.dummy.updateMatrix();
        this.heavyBoxInst.setMatrixAt(u.slotIndex, this.dummy.matrix);

        const cabZ = isBus ? 3.5 : 2.9;
        this.dummy.position.set(u.x + sinH * cabZ, u.y + 1.34, u.z + cosH * cabZ);
        this.dummy.rotation.set(0, u.heading, 0);
        this.dummy.scale.set(1, isBus ? 1.15 : 1.0, 1);
        this.dummy.updateMatrix();
        this.heavyCabInst.setMatrixAt(u.slotIndex, this.dummy.matrix);

        const axZ = isBus ? 3.1 : 2.45;
        const rearZ = isBus ? -2.9 : -2.6;
        const wheelCoords: [number, number][] = [
          [-1.12, axZ],
          [1.12, axZ],
          [-1.12, rearZ],
          [1.12, rearZ],
        ];
        for (let w = 0; w < 4; w++) {
          const [lx, lz] = wheelCoords[w];
          this.dummy.position.set(
            u.x + sinH * lz + cosH * lx,
            u.y + 0.48,
            u.z + cosH * lz - sinH * lx,
          );
          this.dummy.rotation.set(u.wheelAngle, u.heading, 0, 'YXZ');
          this.dummy.scale.setScalar(1);
          this.dummy.updateMatrix();
          this.heavyWheelInst.setMatrixAt(u.slotIndex * 4 + w, this.dummy.matrix);
        }

        const headZ = isBus ? 4.55 : 3.96;
        const tailZ = isBus ? -5.15 : -4.32;
        this.dummy.position.set(u.x + sinH * headZ, u.y + 0.85, u.z + cosH * headZ);
        this.dummy.rotation.set(0, u.heading, 0);
        this.dummy.scale.set(1.25, 1.1, 1);
        this.dummy.updateMatrix();
        this.headLightInst.setMatrixAt(i, this.dummy.matrix);

        this.dummy.position.set(u.x + sinH * tailZ, u.y + 0.92, u.z + cosH * tailZ);
        this.dummy.scale.set(1.3, 1.1, 1);
        this.dummy.updateMatrix();
        this.tailLightInst.setMatrixAt(i, this.dummy.matrix);
      } else {
        const isSuv = u.role === 'suv' || u.role === 'nypd';
        const bodySy = isSuv ? 1.14 : 1.0;
        const cabSz = u.role === 'suv' ? 1.32 : 1.0;
        const cabZ = u.role === 'suv' ? -0.32 : -0.15;

        this.dummy.position.set(u.x, u.y + 0.62 * bodySy, u.z);
        this.dummy.rotation.set(0, u.heading, 0);
        this.dummy.scale.set(1, bodySy, 1);
        this.dummy.updateMatrix();
        this.lightBodyInst.setMatrixAt(u.slotIndex, this.dummy.matrix);

        this.dummy.position.set(u.x + sinH * cabZ, u.y + (isSuv ? 1.24 : 1.14), u.z + cosH * cabZ);
        this.dummy.rotation.set(0, u.heading, 0);
        this.dummy.scale.set(1, isSuv ? 1.12 : 1.0, cabSz);
        this.dummy.updateMatrix();
        this.lightCabinInst.setMatrixAt(u.slotIndex, this.dummy.matrix);

        const wheelCoords: [number, number][] = [
          [-0.96, 1.34],
          [0.96, 1.34],
          [-0.96, -1.34],
          [0.96, -1.34],
        ];
        for (let w = 0; w < 4; w++) {
          const [lx, lz] = wheelCoords[w];
          this.dummy.position.set(
            u.x + sinH * lz + cosH * lx,
            u.y + 0.36,
            u.z + cosH * lz - sinH * lx,
          );
          this.dummy.rotation.set(u.wheelAngle, u.heading, 0, 'YXZ');
          this.dummy.scale.setScalar(1);
          this.dummy.updateMatrix();
          this.lightWheelInst.setMatrixAt(u.slotIndex * 4 + w, this.dummy.matrix);
        }

        this.dummy.position.set(u.x + sinH * 2.18, u.y + 0.68, u.z + cosH * 2.18);
        this.dummy.rotation.set(0, u.heading, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.headLightInst.setMatrixAt(i, this.dummy.matrix);

        this.dummy.position.set(u.x - sinH * 2.18, u.y + 0.7, u.z - cosH * 2.18);
        this.dummy.updateMatrix();
        this.tailLightInst.setMatrixAt(i, this.dummy.matrix);
      }

      this.tailLightInst.setColorAt(i, u.isBraking ? _cBrake : _cTail);
    }

    for (let t = 0; t < this.taxiUnitIndices.length; t++) {
      const u = this.units[this.taxiUnitIndices[t]];
      const sinH = Math.sin(u.heading);
      const cosH = Math.cos(u.heading);
      this.dummy.position.set(u.x - sinH * 0.1, u.y + 1.5, u.z - cosH * 0.1);
      this.dummy.rotation.set(0, u.heading, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      this.taxiSignInst.setMatrixAt(t, this.dummy.matrix);
    }

    const nypdPulse = Math.sin(elapsed * 11) > 0;
    this.nypdBarMat.emissive.set(nypdPulse ? '#3b82f6' : '#ef4444');
    for (let p = 0; p < this.nypdUnitIndices.length; p++) {
      const u = this.units[this.nypdUnitIndices[p]];
      const sinH = Math.sin(u.heading);
      const cosH = Math.cos(u.heading);
      this.dummy.position.set(u.x - sinH * 0.12, u.y + 1.58, u.z - cosH * 0.12);
      this.dummy.rotation.set(0, u.heading, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      this.nypdBarInst.setMatrixAt(p, this.dummy.matrix);
    }

    this.lightBodyInst.instanceMatrix.needsUpdate = true;
    this.lightCabinInst.instanceMatrix.needsUpdate = true;
    this.lightWheelInst.instanceMatrix.needsUpdate = true;
    this.heavyCabInst.instanceMatrix.needsUpdate = true;
    this.heavyBoxInst.instanceMatrix.needsUpdate = true;
    this.heavyWheelInst.instanceMatrix.needsUpdate = true;
    this.taxiSignInst.instanceMatrix.needsUpdate = true;
    this.nypdBarInst.instanceMatrix.needsUpdate = true;
    this.headLightInst.instanceMatrix.needsUpdate = true;
    this.tailLightInst.instanceMatrix.needsUpdate = true;
    if (this.tailLightInst.instanceColor) this.tailLightInst.instanceColor.needsUpdate = true;
  }

  public setTimeMode(isNightOrRain: boolean, isRain: boolean): void {
    this.headMat.emissiveIntensity = isNightOrRain ? 2.6 : 1.05;
    this.tailMat.emissiveIntensity = isNightOrRain ? 2.2 : 1.3;
    this.taxiSignMat.emissiveIntensity = isNightOrRain ? 2.4 : 1.1;
    this.nypdBarMat.emissiveIntensity = isRain || isNightOrRain ? 3.2 : 1.8;
  }

  public getNearestNypdPosition(
    px: number,
    pz: number,
    out: THREE.Vector3,
    maxDistSq = 95 * 95,
  ): boolean {
    let bestDistSq = maxDistSq;
    let found = false;
    for (let i = 0; i < this.nypdUnitIndices.length; i++) {
      const u = this.units[this.nypdUnitIndices[i]];
      const dx = u.x - px;
      const dz = u.z - pz;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        out.set(u.x, u.y + 1.85, u.z);
        found = true;
      }
    }
    return found;
  }

  public update(
    dt: number,
    elapsed: number,
    playerX: number,
    playerZ: number,
    playerVx: number,
    playerVz: number,
    checkPlayerInteraction: boolean,
  ): TrafficInteractionResult {
    const highwayLen = getWorldLayout().highwayCurve.getLength();
    const { nsState, ewState } = getGridSignalPhase(elapsed);
    const nsStopped = nsState !== 'green';
    const ewStopped = ewState !== 'green';

    const result: TrafficInteractionResult = {
      collided: false,
      pushX: 0,
      pushZ: 0,
      bounceVx: 0,
      bounceVz: 0,
      impactSpeed: 0,
      nearMiss: false,
    };
    const playerSpeed = Math.hypot(playerVx, playerVz);

    // Intelligent Driver Model (IDM) longitudinal parameters
    const idmMaxAccel = 4.6;
    const idmComfortDecel = 5.4;
    const idmMinGap = 3.2;
    const idmHeadwayT = 1.15;
    const twoSqrtAb = 2 * Math.sqrt(idmMaxAccel * idmComfortDecel);

    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (u.nearMissCooldown > 0) u.nearMissCooldown -= dt;

      const sinH = Math.sin(u.heading);
      const cosH = Math.cos(u.heading);

      // Find nearest net bumper gap (s) and closing speed (deltaV) ahead
      let nearestGap = 48.0;
      let leadSpeed = u.baseSpeed;

      // 1. Check Red/Amber Traffic Signal Stop Line
      const sigGap = this.getSignalStopGap(u, nsStopped, ewStopped);
      if (sigGap < nearestGap) {
        nearestGap = Math.max(0.15, sigGap - u.halfLen);
        leadSpeed = 0;
      }

      // 2. Check Player Car ahead in lane or crossing path
      const pdx = playerX - u.x;
      const pdz = playerZ - u.z;
      const pFwd = pdx * sinH + pdz * cosH;
      const pLat = Math.abs(pdx * cosH - pdz * sinH);
      if (pFwd > 0.5 && pFwd < 30 && pLat < u.halfWidth + 1.5) {
        const netGap = Math.max(0.2, pFwd - u.halfLen - 2.3);
        if (netGap < nearestGap) {
          nearestGap = netGap;
          leadSpeed = Math.max(0, playerVx * sinH + playerVz * cosH);
        }
      }

      // 3. Check Peer Traffic Cars ahead in same lane + intersection cross-traffic
      for (let j = 0; j < this.units.length; j++) {
        if (i === j) continue;
        const o = this.units[j];
        const dx = o.x - u.x;
        const dz = o.z - u.z;
        const dSq = dx * dx + dz * dz;
        if (dSq > 1156) continue; // > 34m skip

        const fwd = dx * sinH + dz * cosH;
        if (fwd <= 0.5) continue;
        const lat = Math.abs(dx * cosH - dz * sinH);
        if (lat < u.halfWidth + o.halfWidth + 0.45) {
          const netGap = Math.max(0.15, fwd - u.halfLen - o.halfLen);
          if (netGap < nearestGap) {
            nearestGap = netGap;
            leadSpeed = o.currentSpeed * Math.max(0, Math.cos(o.heading - u.heading));
          }
        }
      }

      // Evaluate IDM acceleration equation
      const vRatio = u.currentSpeed / u.baseSpeed;
      const freeAccel = idmMaxAccel * (1 - vRatio * vRatio * vRatio * vRatio);
      let accel = freeAccel;

      if (nearestGap < 44.0) {
        const deltaV = u.currentSpeed - leadSpeed;
        const sStar =
          idmMinGap + Math.max(0, u.currentSpeed * idmHeadwayT + (u.currentSpeed * deltaV) / twoSqrtAb);
        const interact = sStar / Math.max(0.25, nearestGap);
        accel -= idmMaxAccel * interact * interact;
      }

      accel = THREE.MathUtils.clamp(accel, -12.5, idmMaxAccel);
      u.currentSpeed = THREE.MathUtils.clamp(u.currentSpeed + accel * dt, 0, u.baseSpeed * 1.05);
      u.isBraking = accel < -1.1 || (u.currentSpeed < 0.8 && nearestGap < 12);

      const wheelRadius = u.role === 'truck' || u.role === 'bus' ? 0.48 : 0.36;
      u.wheelAngle += (u.currentSpeed / wheelRadius) * dt;

      if (u.track.kind === 'highway') {
        const deltaT = (u.currentSpeed / highwayLen) * u.dir * dt;
        u.progress = (u.progress + deltaT + 1) % 1;
      } else {
        u.progress += u.currentSpeed * u.dir * dt;
        const start = u.track.start!;
        const end = u.track.end!;
        if (u.progress > end) u.progress = start;
        else if (u.progress < start) u.progress = end;
      }
    }

    this.syncUnitPositions();
    this.writeAllMatrices(elapsed);

    // Player collision & Near-Miss detection
    if (checkPlayerInteraction) {
      for (let i = 0; i < this.units.length; i++) {
        const u = this.units[i];
        const dx = playerX - u.x;
        const dz = playerZ - u.z;
        const dSq = dx * dx + dz * dz;
        const hitR = u.halfLen + 1.55;
        if (dSq > (hitR + 4.5) ** 2) continue;

        const sinH = Math.sin(u.heading);
        const cosH = Math.cos(u.heading);
        const localFwd = dx * sinH + dz * cosH;
        const localSide = dx * cosH - dz * sinH;

        const colHalfZ = u.halfLen + 1.5;
        const colHalfX = u.halfWidth + 1.05;

        if (Math.abs(localFwd) < colHalfZ && Math.abs(localSide) < colHalfX) {
          const penZ = colHalfZ - Math.abs(localFwd);
          const penX = colHalfX - Math.abs(localSide);
          let nx = 0;
          let nz = 0;
          let overlap = 0;
          if (penX < penZ) {
            const s = localSide >= 0 ? 1 : -1;
            nx = cosH * s;
            nz = -sinH * s;
            overlap = penX;
          } else {
            const s = localFwd >= 0 ? 1 : -1;
            nx = sinH * s;
            nz = cosH * s;
            overlap = penZ;
          }
          result.collided = true;
          result.pushX = nx * (overlap + 0.15);
          result.pushZ = nz * (overlap + 0.15);
          result.bounceVx = playerVx * 0.52 + nx * 13;
          result.bounceVz = playerVz * 0.52 + nz * 13;
          result.impactSpeed = Math.max(8, playerSpeed * 0.55);
          break;
        } else if (dSq < (hitR + 3.2) ** 2 && u.nearMissCooldown <= 0 && playerSpeed > 31) {
          u.nearMissCooldown = 3.5;
          result.nearMiss = true;
        }
      }
    }

    return result;
  }

  public dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
