import * as THREE from 'three';
import {
  BROOKLYN_BRIDGE_Z,
  MANHATTAN_BRIDGE_Z,
  MANHATTAN_STREETS_Z,
} from './worldData';

const SIDEWALK_TOP_Y = 1.14;

export type AxisSignalState = 'green' | 'amber' | 'red';

export interface GridSignalPhase {
  nsState: AxisSignalState;
  ewState: AxisSignalState;
}

/**
 * Deterministic 18-second NYC Midtown traffic signal cycle shared between
 * overhead signal gantries and the IDM traffic simulation.
 */
export function getGridSignalPhase(elapsed: number): GridSignalPhase {
  const cycle = 18.0;
  const t = ((elapsed % cycle) + cycle) % cycle;
  if (t < 7.6) {
    return { nsState: 'green', ewState: 'red' };
  }
  if (t < 9.0) {
    return { nsState: 'amber', ewState: 'red' };
  }
  if (t < 16.6) {
    return { nsState: 'red', ewState: 'green' };
  }
  return { nsState: 'red', ewState: 'amber' };
}

export interface HardSurfacePropsController {
  updateSignals: (elapsed: number) => void;
}

/**
 * Adds batched InstancedMesh NYC hard-surface street & highway infrastructure:
 * 1. Synchronized Cantilevered NYC Steel Traffic Signal Gantries at Midtown & Downtown intersections
 * 2. Cast-iron NYC Fire Hydrants & Brushed-Steel Sidewalk Anti-Ram Bollards
 * 3. Galvanized Steel W-Beam Waterfront Highway Crash Guardrails (FDR & West Side Hwy)
 */
export function addHardSurfaceStreetProps(root: THREE.Group): HardSurfacePropsController {
  const dummy = new THREE.Object3D();

  const darkSteelMat = new THREE.MeshStandardMaterial({
    color: '#1f2937',
    metalness: 0.86,
    roughness: 0.34,
  });

  const galvSteelMat = new THREE.MeshStandardMaterial({
    color: '#94a3b8',
    metalness: 0.88,
    roughness: 0.28,
  });

  const hydrantMat = new THREE.MeshStandardMaterial({
    color: '#dc2626',
    metalness: 0.42,
    roughness: 0.38,
  });

  const signalYellowMat = new THREE.MeshStandardMaterial({
    color: '#eab308',
    metalness: 0.35,
    roughness: 0.32,
  });

  const redLensMat = new THREE.MeshStandardMaterial({
    color: '#ef4444',
    emissive: '#ef4444',
    emissiveIntensity: 2.3,
    roughness: 0.12,
  });

  const amberLensMat = new THREE.MeshStandardMaterial({
    color: '#f59e0b',
    emissive: '#f59e0b',
    emissiveIntensity: 2.2,
    roughness: 0.12,
  });

  const greenLensMat = new THREE.MeshStandardMaterial({
    color: '#22c55e',
    emissive: '#22c55e',
    emissiveIntensity: 2.3,
    roughness: 0.12,
  });

  // =========================================================================
  // 1. CANTILEVERED NYC TRAFFIC SIGNAL GANTRIES AT KEY INTERSECTIONS
  // =========================================================================
  interface SignalNode {
    x: number;
    z: number;
    rotY: number;
    facesNS: boolean; // true = controls N-S avenue flow, false = controls E-W crosstown flow
  }
  const signalNodes: SignalNode[] = [];
  const sigAves = [-320, 0, 320];
  const sigStreets = [-110, 260, 540, 1020, 1540, 1980];

  for (const ax of sigAves) {
    for (const sz of sigStreets) {
      // Corner curb pedestals strictly outside 26m/24m asphalt pads (+/-14.2m > 13m)
      signalNodes.push({ x: ax + 14.2, z: sz + 13.6, rotY: 0, facesNS: true });
      signalNodes.push({ x: ax - 14.2, z: sz - 13.6, rotY: Math.PI * 0.5, facesNS: false });
    }
  }

  const sigPoleGeo = new THREE.CylinderGeometry(0.16, 0.24, 6.8, 8);
  sigPoleGeo.translate(0, 3.4, 0);

  const sigBaseFlangeGeo = new THREE.CylinderGeometry(0.36, 0.42, 0.24, 8);
  sigBaseFlangeGeo.translate(0, 0.12, 0);

  const sigArmGeo = new THREE.CylinderGeometry(0.10, 0.13, 6.2, 8);
  sigArmGeo.rotateZ(Math.PI / 2);
  sigArmGeo.translate(-3.0, 6.45, 0);

  const sigBoxGeo = new THREE.BoxGeometry(0.42, 1.15, 0.36);
  sigBoxGeo.translate(-4.4, 5.88, 0);

  const sigLensGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.40, 10);
  sigLensGeo.rotateX(Math.PI / 2);

  const sigPoles = new THREE.InstancedMesh(sigPoleGeo, darkSteelMat, signalNodes.length);
  const sigBases = new THREE.InstancedMesh(sigBaseFlangeGeo, galvSteelMat, signalNodes.length);
  const sigArms = new THREE.InstancedMesh(sigArmGeo, darkSteelMat, signalNodes.length);
  const sigHousings = new THREE.InstancedMesh(sigBoxGeo, signalYellowMat, signalNodes.length);
  const sigRedLenses = new THREE.InstancedMesh(sigLensGeo, redLensMat, signalNodes.length);
  const sigAmberLenses = new THREE.InstancedMesh(sigLensGeo, amberLensMat, signalNodes.length);
  const sigGreenLenses = new THREE.InstancedMesh(sigLensGeo, greenLensMat, signalNodes.length);

  for (let i = 0; i < signalNodes.length; i++) {
    const n = signalNodes[i];
    dummy.position.set(n.x, SIDEWALK_TOP_Y, n.z);
    dummy.rotation.set(0, n.rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    sigPoles.setMatrixAt(i, dummy.matrix);
    sigBases.setMatrixAt(i, dummy.matrix);
    sigArms.setMatrixAt(i, dummy.matrix);
    sigHousings.setMatrixAt(i, dummy.matrix);
  }

  for (const m of [
    sigPoles,
    sigBases,
    sigArms,
    sigHousings,
    sigRedLenses,
    sigAmberLenses,
    sigGreenLenses,
  ]) {
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    m.frustumCulled = false;
    root.add(m);
  }

  let lastKey = '';
  const updateSignals = (elapsed: number) => {
    const { nsState, ewState } = getGridSignalPhase(elapsed);
    const key = `${nsState}_${ewState}`;
    if (key === lastKey) return;
    lastKey = key;

    for (let i = 0; i < signalNodes.length; i++) {
      const n = signalNodes[i];
      const state = n.facesNS ? nsState : ewState;

      // Red (top)
      dummy.position.set(n.x, SIDEWALK_TOP_Y + 6.24, n.z);
      dummy.rotation.set(0, n.rotY, 0);
      dummy.translateX(-4.4);
      dummy.scale.setScalar(state === 'red' ? 1 : 0.001);
      dummy.updateMatrix();
      sigRedLenses.setMatrixAt(i, dummy.matrix);

      // Amber (middle)
      dummy.position.set(n.x, SIDEWALK_TOP_Y + 5.88, n.z);
      dummy.rotation.set(0, n.rotY, 0);
      dummy.translateX(-4.4);
      dummy.scale.setScalar(state === 'amber' ? 1 : 0.001);
      dummy.updateMatrix();
      sigAmberLenses.setMatrixAt(i, dummy.matrix);

      // Green (bottom)
      dummy.position.set(n.x, SIDEWALK_TOP_Y + 5.52, n.z);
      dummy.rotation.set(0, n.rotY, 0);
      dummy.translateX(-4.4);
      dummy.scale.setScalar(state === 'green' ? 1 : 0.001);
      dummy.updateMatrix();
      sigGreenLenses.setMatrixAt(i, dummy.matrix);
    }

    sigRedLenses.instanceMatrix.needsUpdate = true;
    sigAmberLenses.instanceMatrix.needsUpdate = true;
    sigGreenLenses.instanceMatrix.needsUpdate = true;
  };
  updateSignals(0);

  // =========================================================================
  // 2. CAST-IRON NYC FIRE HYDRANTS & BRUSHED-STEEL SIDEWALK BOLLARDS
  // =========================================================================
  const hydrants: Array<{ x: number; z: number; rotY: number }> = [];
  const bollards: Array<{ x: number; z: number }> = [];

  for (const ax of [-320, 0, 320]) {
    for (const sz of [-110, 260, 540, 1020, 1540]) {
      for (const sx of [-1, 1]) {
        for (const szSign of [-1, 1]) {
          bollards.push({ x: ax + sx * 14.3, z: sz + szSign * 14.8 });
          bollards.push({ x: ax + sx * 15.6, z: sz + szSign * 13.8 });
        }
      }
      hydrants.push({ x: ax + 14.3, z: sz + 88, rotY: 0 });
      hydrants.push({ x: ax - 14.3, z: sz - 92, rotY: Math.PI });
    }
  }

  const hydBodyGeo = new THREE.CylinderGeometry(0.16, 0.20, 0.86, 10);
  hydBodyGeo.translate(0, 0.43, 0);
  const hydCapGeo = new THREE.CylinderGeometry(0.22, 0.17, 0.18, 10);
  hydCapGeo.translate(0, 0.90, 0);
  const hydNozzleGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.46, 8);
  hydNozzleGeo.rotateX(Math.PI / 2);
  hydNozzleGeo.translate(0, 0.62, 0);

  const hydBodies = new THREE.InstancedMesh(hydBodyGeo, hydrantMat, hydrants.length);
  const hydCaps = new THREE.InstancedMesh(hydCapGeo, galvSteelMat, hydrants.length);
  const hydNozzles = new THREE.InstancedMesh(hydNozzleGeo, galvSteelMat, hydrants.length);

  for (let i = 0; i < hydrants.length; i++) {
    const h = hydrants[i];
    dummy.position.set(h.x, SIDEWALK_TOP_Y, h.z);
    dummy.rotation.set(0, h.rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    hydBodies.setMatrixAt(i, dummy.matrix);
    hydCaps.setMatrixAt(i, dummy.matrix);
    hydNozzles.setMatrixAt(i, dummy.matrix);
  }
  for (const m of [hydBodies, hydCaps, hydNozzles]) {
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    m.frustumCulled = false;
    root.add(m);
  }

  const bollardGeo = new THREE.CylinderGeometry(0.11, 0.12, 0.95, 10);
  bollardGeo.translate(0, 0.475, 0);
  const bollardCapGeo = new THREE.SphereGeometry(0.115, 10, 6);
  bollardCapGeo.translate(0, 0.95, 0);

  const bollardPosts = new THREE.InstancedMesh(bollardGeo, galvSteelMat, bollards.length);
  const bollardCaps = new THREE.InstancedMesh(bollardCapGeo, signalYellowMat, bollards.length);
  for (let i = 0; i < bollards.length; i++) {
    dummy.position.set(bollards[i].x, SIDEWALK_TOP_Y, bollards[i].z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    bollardPosts.setMatrixAt(i, dummy.matrix);
    bollardCaps.setMatrixAt(i, dummy.matrix);
  }
  for (const m of [bollardPosts, bollardCaps]) {
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    m.frustumCulled = false;
    root.add(m);
  }

  // =========================================================================
  // 3. WATERFRONT STEEL W-BEAM HIGHWAY CRASH GUARDRAILS (WEST SIDE & FDR)
  // =========================================================================
  const rails: Array<{ x: number; z: number; len: number }> = [];
  const bridgeSkipZs = [MANHATTAN_BRIDGE_Z, BROOKLYN_BRIDGE_Z, 2120];

  const isNearCrossGap = (z: number, checkBridges: boolean): boolean => {
    for (const sz of MANHATTAN_STREETS_Z) {
      if (Math.abs(z - sz) < 16) return true;
    }
    if (checkBridges) {
      for (const bz of bridgeSkipZs) {
        if (Math.abs(z - bz) < 20) return true;
      }
    }
    return false;
  };

  for (let z = -1900; z <= 1940; z += 18) {
    if (!isNearCrossGap(z, false)) {
      rails.push({ x: -695.2, z, len: 17.4 });
    }
    if (!isNearCrossGap(z, true)) {
      rails.push({ x: 695.2, z, len: 17.4 });
    }
  }

  if (rails.length > 0) {
    const railBeamGeo = new THREE.BoxGeometry(0.14, 0.34, 1.0);
    const railPostGeo = new THREE.BoxGeometry(0.16, 0.85, 0.16);
    railPostGeo.translate(0, 0.425, 0);

    const railBeams = new THREE.InstancedMesh(railBeamGeo, galvSteelMat, rails.length);
    const railPosts = new THREE.InstancedMesh(railPostGeo, darkSteelMat, rails.length * 2);

    for (let i = 0; i < rails.length; i++) {
      const r = rails[i];
      dummy.position.set(r.x, SIDEWALK_TOP_Y + 0.62, r.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, r.len);
      dummy.updateMatrix();
      railBeams.setMatrixAt(i, dummy.matrix);

      dummy.scale.set(1, 1, 1);
      dummy.position.set(r.x, SIDEWALK_TOP_Y, r.z - r.len * 0.3);
      dummy.updateMatrix();
      railPosts.setMatrixAt(i * 2, dummy.matrix);

      dummy.position.set(r.x, SIDEWALK_TOP_Y, r.z + r.len * 0.3);
      dummy.updateMatrix();
      railPosts.setMatrixAt(i * 2 + 1, dummy.matrix);
    }

    railBeams.instanceMatrix.needsUpdate = true;
    railPosts.instanceMatrix.needsUpdate = true;
    railBeams.computeBoundingSphere();
    railPosts.computeBoundingSphere();
    railBeams.frustumCulled = false;
    railPosts.frustumCulled = false;
    root.add(railBeams, railPosts);
  }

  return { updateSignals };
}
