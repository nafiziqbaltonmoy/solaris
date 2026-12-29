import * as THREE from 'three';
import {
  CENTRAL_PARK_BOUNDS,
  MANHATTAN_AVENUES_X,
  MANHATTAN_STREETS_Z,
  baseTerrainHeight,
} from './worldData';

interface PedestrianAgent {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  dirX: number;
  dirZ: number;
  outwardX: number;
  outwardZ: number;
  segLen: number;
  t: number;
  dir: 1 | -1;
  walkSpeed: number;
  phase: number;
  scale: number;
  dodgeOffset: number;
  dodgeUrgency: number;
  baseY: number;
}

interface TwoBoneSolveResult {
  upperAngle: number;
  kneeOffsetZ: number;
  kneeOffsetY: number;
  lowerAngle: number;
}

const CLOTHING_PALETTE = [
  '#1e293b',
  '#334155',
  '#b91c1c',
  '#2563eb',
  '#d97706',
  '#0f766e',
  '#f8fafc',
  '#7c3aed',
  '#4d7c0f',
  '#be185d',
  '#ca8a04',
  '#475569',
];

const SKIN_TONES = [
  '#f1c27d',
  '#e0ac69',
  '#c68642',
  '#8d5524',
  '#ffdbac',
];

const _ikSolve: TwoBoneSolveResult = {
  upperAngle: 0,
  kneeOffsetZ: 0,
  kneeOffsetY: 0,
  lowerAngle: 0,
};

/**
 * Analytical 2-Bone Planar Inverse Kinematics (Law of Cosines) in the sagittal (Z-Y) plane.
 * Root bone sits at (0, 0) pointing downward along -Y; positive angle pitches limb forward (+Z).
 * bendSign = +1 bends joint forward (human knee), bendSign = -1 bends joint backward/forward-elbow.
 */
function solveTwoBoneSagittalIK(
  targetZ: number,
  targetY: number,
  len1: number,
  len2: number,
  bendSign: 1 | -1,
  out: TwoBoneSolveResult,
): void {
  const maxReach = (len1 + len2) * 0.992;
  const minReach = Math.abs(len1 - len2) + 0.02;
  const rawDist = Math.hypot(targetZ, targetY);
  const dist = THREE.MathUtils.clamp(rawDist, minReach, maxReach);

  // Scale target onto clamped reach circle if out of bounds
  const scale = rawDist > 0.0001 ? dist / rawDist : 1;
  const tz = targetZ * scale;
  const ty = targetY * scale;

  // Base polar angle from downward -Y axis toward +Z
  const baseAngle = Math.atan2(tz, -ty);

  // Law of cosines for interior triangle angle at root
  const cosAlpha = THREE.MathUtils.clamp(
    (len1 * len1 + dist * dist - len2 * len2) / (2 * len1 * dist),
    -1,
    1,
  );
  const alpha = Math.acos(cosAlpha);

  // For knee bending forward (+Z knee pole), upper bone swings further forward (+alpha)
  // For elbow bending forward (+Z hand/forearm pole), upper arm starts behind and forearm flexes forward (-alpha)
  const upperAngle = baseAngle + bendSign * alpha;
  const kneeZ = Math.sin(upperAngle) * len1;
  const kneeY = -Math.cos(upperAngle) * len1;

  const lowerAngle = Math.atan2(tz - kneeZ, -(ty - kneeY));

  out.upperAngle = upperAngle;
  out.kneeOffsetZ = kneeZ;
  out.kneeOffsetY = kneeY;
  out.lowerAngle = lowerAngle;
}

function seededRand(seedInit: number): () => number {
  let s = seedInit;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/**
 * Instanced NYC Sidewalk Pedestrian Crowd driven by Analytical 2-Bone Inverse Kinematics.
 * 560 articulated pedestrians with thigh/shin/foot + upperArm/forearm IK chains solving
 * stride swing arcs, stance heel-toe ground contact, terrain slope adaptation, and
 * reactive dodge posture when fast vehicles pass sidewalks.
 */
export class NYCCrowdSystem {
  public readonly group = new THREE.Group();
  private readonly heads: THREE.InstancedMesh;
  private readonly torsos: THREE.InstancedMesh;
  private readonly thighsL: THREE.InstancedMesh;
  private readonly thighsR: THREE.InstancedMesh;
  private readonly shinsL: THREE.InstancedMesh;
  private readonly shinsR: THREE.InstancedMesh;
  private readonly feetL: THREE.InstancedMesh;
  private readonly feetR: THREE.InstancedMesh;
  private readonly upperArmsL: THREE.InstancedMesh;
  private readonly upperArmsR: THREE.InstancedMesh;
  private readonly forearmsL: THREE.InstancedMesh;
  private readonly forearmsR: THREE.InstancedMesh;

  private readonly agents: PedestrianAgent[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  constructor(count = 560) {
    const rand = seededRand(2026);

    // Proportioned humanoid IK segment geometries pivoted cleanly at proximal joints
    const headGeo = new THREE.SphereGeometry(0.145, 7, 6);
    const torsoGeo = new THREE.BoxGeometry(0.40, 0.58, 0.22);

    const thighGeo = new THREE.BoxGeometry(0.15, 0.40, 0.16);
    thighGeo.translate(0, -0.20, 0);

    const shinGeo = new THREE.BoxGeometry(0.125, 0.40, 0.135);
    shinGeo.translate(0, -0.20, 0);

    const footGeo = new THREE.BoxGeometry(0.13, 0.08, 0.24);
    footGeo.translate(0, -0.04, 0.05);

    const upperArmGeo = new THREE.BoxGeometry(0.115, 0.30, 0.12);
    upperArmGeo.translate(0, -0.15, 0);

    const forearmGeo = new THREE.BoxGeometry(0.095, 0.28, 0.10);
    forearmGeo.translate(0, -0.14, 0);

    this.geometries.push(headGeo, torsoGeo, thighGeo, shinGeo, footGeo, upperArmGeo, forearmGeo);

    const skinMat = new THREE.MeshStandardMaterial({ roughness: 0.76, metalness: 0.02 });
    const torsoMat = new THREE.MeshStandardMaterial({ roughness: 0.84, metalness: 0.05 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: '#1e2430', roughness: 0.9, metalness: 0.04 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.75, metalness: 0.08 });
    this.materials.push(skinMat, torsoMat, pantsMat, shoeMat);

    this.heads = new THREE.InstancedMesh(headGeo, skinMat, count);
    this.torsos = new THREE.InstancedMesh(torsoGeo, torsoMat, count);
    this.thighsL = new THREE.InstancedMesh(thighGeo, pantsMat, count);
    this.thighsR = new THREE.InstancedMesh(thighGeo, pantsMat, count);
    this.shinsL = new THREE.InstancedMesh(shinGeo, pantsMat, count);
    this.shinsR = new THREE.InstancedMesh(shinGeo, pantsMat, count);
    this.feetL = new THREE.InstancedMesh(footGeo, shoeMat, count);
    this.feetR = new THREE.InstancedMesh(footGeo, shoeMat, count);
    this.upperArmsL = new THREE.InstancedMesh(upperArmGeo, torsoMat, count);
    this.upperArmsR = new THREE.InstancedMesh(upperArmGeo, torsoMat, count);
    this.forearmsL = new THREE.InstancedMesh(forearmGeo, skinMat, count);
    this.forearmsR = new THREE.InstancedMesh(forearmGeo, skinMat, count);

    const allMeshes = this.getAllMeshes();
    for (const m of allMeshes) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      this.group.add(m);
    }
    this.torsos.castShadow = true;
    this.thighsL.castShadow = true;
    this.thighsR.castShadow = true;

    // Build sidewalk paths outside roadway corridors
    interface SidewalkSeg {
      ax: number;
      az: number;
      bx: number;
      bz: number;
      outX: number;
      outZ: number;
      weight: number;
    }
    const segments: SidewalkSeg[] = [];

    const streetsSorted = [...MANHATTAN_STREETS_Z].sort((a, b) => a - b);
    for (const ax of MANHATTAN_AVENUES_X) {
      const sides = ax === -680 ? [1] : ax === 680 ? [-1] : [-1, 1];
      for (const side of sides) {
        const swX = ax + side * 15.8;
        for (let j = 0; j < streetsSorted.length - 1; j++) {
          const zStart = streetsSorted[j] + 15.5;
          const zEnd = streetsSorted[j + 1] - 15.5;
          if (zEnd - zStart < 30) continue;
          if (zStart > 1950 && Math.abs(swX) > 420) continue;

          const midZ = (zStart + zEnd) * 0.5;
          const isTimesSq = Math.abs(ax - -320) < 10 && Math.abs(midZ - 260) < 350;
          const isMidtown = Math.abs(ax) <= 330 && midZ > -150 && midZ < 900;
          const weight = isTimesSq ? 4.5 : isMidtown ? 2.6 : 1.0;

          segments.push({ ax: swX, az: zStart, bx: swX, bz: zEnd, outX: side, outZ: 0, weight });
        }
      }
    }

    const busyStreets = [-110, 260, 540, 1020, 1540];
    const avesSorted = [...MANHATTAN_AVENUES_X].sort((a, b) => a - b);
    for (const sz of busyStreets) {
      for (const side of [-1, 1]) {
        const swZ = sz + side * 14.5;
        for (let i = 0; i < avesSorted.length - 1; i++) {
          const xStart = avesSorted[i] + 16.5;
          const xEnd = avesSorted[i + 1] - 16.5;
          if (xEnd - xStart < 30) continue;
          const isTimesSqCross = sz === 260 && xStart > -700 && xEnd < 350;
          segments.push({
            ax: xStart,
            az: swZ,
            bx: xEnd,
            bz: swZ,
            outX: 0,
            outZ: side,
            weight: isTimesSqCross ? 3.8 : 1.6,
          });
        }
      }
    }

    segments.push(
      {
        ax: CENTRAL_PARK_BOUNDS.minX + 16,
        az: CENTRAL_PARK_BOUNDS.maxZ - 16,
        bx: -20,
        bz: CENTRAL_PARK_BOUNDS.maxZ - 16,
        outX: 0,
        outZ: -1,
        weight: 2.2,
      },
      {
        ax: 20,
        az: CENTRAL_PARK_BOUNDS.maxZ - 16,
        bx: CENTRAL_PARK_BOUNDS.maxX - 16,
        bz: CENTRAL_PARK_BOUNDS.maxZ - 16,
        outX: 0,
        outZ: -1,
        weight: 2.2,
      },
    );

    let totalWeight = 0;
    const cumWeights: number[] = [];
    for (const seg of segments) {
      totalWeight += seg.weight;
      cumWeights.push(totalWeight);
    }

    const colorTmp = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const r = rand() * totalWeight;
      let segIdx = 0;
      while (segIdx < cumWeights.length - 1 && cumWeights[segIdx] < r) {
        segIdx++;
      }
      const seg = segments[segIdx];
      const dx = seg.bx - seg.ax;
      const dz = seg.bz - seg.az;
      const segLen = Math.max(1, Math.hypot(dx, dz));
      const lateralJitter = (rand() - 0.5) * 3.0;

      const ax = seg.ax + seg.outX * lateralJitter;
      const az = seg.az + seg.outZ * lateralJitter;
      const bx = seg.bx + seg.outX * lateralJitter;
      const bz = seg.bz + seg.outZ * lateralJitter;
      const t = rand();
      const px = THREE.MathUtils.lerp(ax, bx, t);
      const pz = THREE.MathUtils.lerp(az, bz, t);

      const agent: PedestrianAgent = {
        ax,
        az,
        bx,
        bz,
        dirX: dx / segLen,
        dirZ: dz / segLen,
        outwardX: seg.outX,
        outwardZ: seg.outZ,
        segLen,
        t,
        dir: rand() > 0.5 ? 1 : -1,
        walkSpeed: 1.25 + rand() * 0.95,
        phase: rand() * Math.PI * 2,
        scale: 0.92 + rand() * 0.16,
        dodgeOffset: 0,
        dodgeUrgency: 0,
        baseY: Math.max(1.14, baseTerrainHeight(px, pz, false)),
      };
      this.agents.push(agent);

      colorTmp.set(CLOTHING_PALETTE[Math.floor(rand() * CLOTHING_PALETTE.length)]);
      this.torsos.setColorAt(i, colorTmp);
      this.upperArmsL.setColorAt(i, colorTmp);
      this.upperArmsR.setColorAt(i, colorTmp);

      colorTmp.set(SKIN_TONES[Math.floor(rand() * SKIN_TONES.length)]);
      this.heads.setColorAt(i, colorTmp);
      this.forearmsL.setColorAt(i, colorTmp);
      this.forearmsR.setColorAt(i, colorTmp);

      this.writeAgentMatrices(i, agent, 0);
    }

    for (const m of [this.torsos, this.upperArmsL, this.upperArmsR, this.heads, this.forearmsL, this.forearmsR]) {
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    for (const m of allMeshes) {
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
    }
  }

  private getAllMeshes(): THREE.InstancedMesh[] {
    return [
      this.heads,
      this.torsos,
      this.thighsL,
      this.thighsR,
      this.shinsL,
      this.shinsR,
      this.feetL,
      this.feetR,
      this.upperArmsL,
      this.upperArmsR,
      this.forearmsL,
      this.forearmsR,
    ];
  }

  private writeLimbPart(
    mesh: THREE.InstancedMesh,
    index: number,
    wx: number,
    wy: number,
    wz: number,
    pitch: number,
    yaw: number,
    roll: number,
    scale: number,
  ): void {
    this.dummy.position.set(wx, wy, wz);
    this.dummy.rotation.set(-pitch, yaw, roll, 'YXZ');
    this.dummy.scale.setScalar(scale);
    this.dummy.updateMatrix();
    mesh.setMatrixAt(index, this.dummy.matrix);
  }

  private writeAgentMatrices(index: number, a: PedestrianAgent, elapsed: number): void {
    const px = THREE.MathUtils.lerp(a.ax, a.bx, a.t) + a.outwardX * a.dodgeOffset;
    const pz = THREE.MathUtils.lerp(a.az, a.bz, a.t) + a.outwardZ * a.dodgeOffset;
    const yaw = Math.atan2(a.dirX * a.dir, a.dirZ * a.dir);
    const s = a.scale;

    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    // Character right axis in world XZ
    const rightX = cosY;
    const rightZ = -sinY;

    // Sample local ground height under foot path for subtle slope/curb IK reaction
    const strideAngle = elapsed * (a.walkSpeed * 3.85) + a.phase;
    const L1 = 0.40 * s;
    const L2 = 0.40 * s;
    const hipRestHeight = 0.77 * s;

    // Pelvis vertical dip at double-support phase + subtle lean forward
    const hipBob = (Math.cos(strideAngle * 2) * 0.028 - a.dodgeUrgency * 0.04) * s;
    const hipY = a.baseY + hipRestHeight + hipBob;
    const torsoLean = 0.06 + a.dodgeUrgency * 0.22;

    // Torso & Head
    this.dummy.position.set(px + sinY * 0.03 * s, hipY + 0.30 * s, pz + cosY * 0.03 * s);
    this.dummy.rotation.set(torsoLean, yaw, 0, 'YXZ');
    this.dummy.scale.setScalar(s);
    this.dummy.updateMatrix();
    this.torsos.setMatrixAt(index, this.dummy.matrix);

    this.dummy.position.set(
      px + sinY * (0.06 + a.dodgeUrgency * 0.08) * s,
      hipY + 0.74 * s,
      pz + cosY * (0.06 + a.dodgeUrgency * 0.08) * s,
    );
    this.dummy.rotation.set(torsoLean * 0.5, yaw, 0, 'YXZ');
    this.dummy.scale.setScalar(s);
    this.dummy.updateMatrix();
    this.heads.setMatrixAt(index, this.dummy.matrix);

    // Solve 2-Bone Analytical Leg & Arm IK for Left (side = -1) & Right (side = +1)
    const strideLen = 0.33 * s;
    const stepLift = 0.14 * s;
    const armLen1 = 0.30 * s;
    const armLen2 = 0.28 * s;

    for (const side of [-1, 1] as const) {
      const phi = side === -1 ? strideAngle : strideAngle + Math.PI;
      const hipOffX = rightX * (0.105 * s * side);
      const hipOffZ = rightZ * (0.105 * s * side);

      // Desired foot trajectory relative to hip
      const footLocalZ = Math.sin(phi) * strideLen;
      const swingLift = Math.max(0, Math.cos(phi)) * stepLift;
      const footWorldX = px + hipOffX + sinY * footLocalZ;
      const footWorldZ = pz + hipOffZ + cosY * footLocalZ;
      const footGroundY = Math.max(1.14, baseTerrainHeight(footWorldX, footWorldZ, false)) + 0.06 * s;
      const targetFootY = footGroundY + swingLift - hipY;

      solveTwoBoneSagittalIK(footLocalZ, targetFootY, L1, L2, 1, _ikSolve);

      const hx = px + hipOffX;
      const hz = pz + hipOffZ;
      const thighMesh = side === -1 ? this.thighsL : this.thighsR;
      const shinMesh = side === -1 ? this.shinsL : this.shinsR;
      const footMesh = side === -1 ? this.feetL : this.feetR;

      this.writeLimbPart(thighMesh, index, hx, hipY, hz, _ikSolve.upperAngle, yaw, 0, s);

      const kx = hx + sinY * _ikSolve.kneeOffsetZ;
      const ky = hipY + _ikSolve.kneeOffsetY;
      const kz = hz + cosY * _ikSolve.kneeOffsetZ;
      this.writeLimbPart(shinMesh, index, kx, ky, kz, _ikSolve.lowerAngle, yaw, 0, s);

      const ax = hx + sinY * footLocalZ;
      const az = hz + cosY * footLocalZ;
      const ankleY = footGroundY + swingLift;
      const footPitch = Math.cos(phi) > 0 ? -Math.sin(phi) * 0.25 : 0;
      this.writeLimbPart(footMesh, index, ax, ankleY, az, footPitch, yaw, 0, s);

      // Counter-swing 2-Bone Arm IK (opposite phase to leg + guard raise when dodging cars)
      const armPhi = phi + Math.PI;
      const shOffX = rightX * (0.255 * s * side);
      const shOffZ = rightZ * (0.255 * s * side);
      const shY = hipY + 0.54 * s;

      const handLocalZ = (Math.sin(armPhi) * 0.24 + a.dodgeUrgency * 0.22) * s;
      const handLocalY = (-0.48 + Math.max(0, Math.sin(armPhi)) * 0.08 + a.dodgeUrgency * 0.18) * s;

      solveTwoBoneSagittalIK(handLocalZ, handLocalY, armLen1, armLen2, -1, _ikSolve);

      const sx = px + shOffX + sinY * 0.02 * s;
      const sz = pz + shOffZ + cosY * 0.02 * s;
      const upperArmMesh = side === -1 ? this.upperArmsL : this.upperArmsR;
      const forearmMesh = side === -1 ? this.forearmsL : this.forearmsR;

      this.writeLimbPart(upperArmMesh, index, sx, shY, sz, _ikSolve.upperAngle, yaw, side * -0.06, s);

      const ex = sx + sinY * _ikSolve.kneeOffsetZ;
      const ey = shY + _ikSolve.kneeOffsetY;
      const ez = sz + cosY * _ikSolve.kneeOffsetZ;
      this.writeLimbPart(forearmMesh, index, ex, ey, ez, _ikSolve.lowerAngle, yaw, side * -0.04, s);
    }
  }

  public update(
    dt: number,
    elapsed: number,
    playerX: number,
    playerZ: number,
    playerSpeedMs: number,
  ): void {
    const activeRadiusSq = 300 * 300;
    const dodgeRadiusSq = 14 * 14;
    let dirty = false;

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      const cx = THREE.MathUtils.lerp(a.ax, a.bx, a.t);
      const cz = THREE.MathUtils.lerp(a.az, a.bz, a.t);
      const dx = cx - playerX;
      const dz = cz - playerZ;
      const dSq = dx * dx + dz * dz;

      if (dSq > activeRadiusSq) continue;
      dirty = true;

      if (dSq < dodgeRadiusSq && playerSpeedMs > 6) {
        const urgency = 1 - Math.sqrt(dSq) / 14;
        a.dodgeUrgency = THREE.MathUtils.damp(a.dodgeUrgency, urgency, 10, dt);
        a.dodgeOffset = THREE.MathUtils.damp(a.dodgeOffset, 2.0 * urgency, 10, dt);
      } else {
        a.dodgeUrgency = THREE.MathUtils.damp(a.dodgeUrgency, 0, 4, dt);
        a.dodgeOffset = THREE.MathUtils.damp(a.dodgeOffset, 0, 3.5, dt);
      }

      a.t += (a.walkSpeed * a.dir * dt) / a.segLen;
      if (a.t > 1) {
        a.t = 1;
        a.dir = -1;
      } else if (a.t < 0) {
        a.t = 0;
        a.dir = 1;
      }

      this.writeAgentMatrices(i, a, elapsed);
    }

    if (dirty) {
      const allMeshes = this.getAllMeshes();
      for (let m = 0; m < allMeshes.length; m++) {
        allMeshes[m].instanceMatrix.needsUpdate = true;
      }
    }
  }

  public dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
