import * as THREE from 'three';
import {
  BROOKLYN_BRIDGE_Z,
  CENTRAL_PARK_BOUNDS,
  MANHATTAN_AVENUES_X,
  MANHATTAN_BRIDGE_Z,
  MANHATTAN_STREETS_Z,
} from './worldData';

interface BoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  kind: 'building' | 'park' | 'bridge';
}

function seededRand(seedInit: number): () => number {
  let seed = seedInit;
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

function isReservedLandmarkBlock(cx: number, cz: number): boolean {
  if (cx > 0 && cx < 320 && cz > 260 && cz < 540) return true;
  if (cx > 320 && cx < 680 && cz > -110 && cz < 260) return true;
  if (cx > 0 && cx < 320 && cz > 540 && cz < 1020) return true;
  if (cx > -320 && cx < 0 && cz > 1540 && cz < 1980) return true;
  if (cx > -420 && cx < -210 && Math.abs(cz - 260) < 160) return true;
  if (
    cx >= CENTRAL_PARK_BOUNDS.minX - 20 &&
    cx <= CENTRAL_PARK_BOUNDS.maxX + 20 &&
    cz >= CENTRAL_PARK_BOUNDS.minZ - 20 &&
    cz <= CENTRAL_PARK_BOUNDS.maxZ + 20
  ) {
    return true;
  }
  return false;
}

/**
 * Multi-tier Procedural NYC Skyline Generator:
 * Replaces single-primitive skyscraper boxes with batched multi-part architectural assemblies:
 * - Ground-level Podium Colonnades & Cornice Trims
 * - Stepped Art Deco & International Highrise Setbacks
 * - Vertical Exterior Structural Pilasters / Mullion Fins
 * - Rooftop Mechanical HVAC Penthouses & Cooling Fan Blocks
 * - Classic NYC Rooftop Cedar Barrel Water Towers on Steel Trestles
 * - Illuminated Parapet Light Crowns & Tapered Steel Spires
 */
export function addProceduralNYCSkyline(
  root: THREE.Group,
  boxColliders: BoxCollider[],
  glassMat: THREE.Material,
  limestoneMat: THREE.Material,
  concreteMat: THREE.Material,
  steelMat: THREE.Material,
  beaconMat: THREE.Material,
): void {
  const rand = seededRand(1969);

  interface BoxSpec {
    x: number;
    y: number;
    z: number;
    w: number;
    h: number;
    d: number;
    tint?: THREE.Color;
  }

  const glassBoxes: BoxSpec[] = [];
  const stoneBoxes: BoxSpec[] = [];
  const podiumBoxes: BoxSpec[] = [];
  const pilasterBoxes: BoxSpec[] = [];
  const hvacBoxes: BoxSpec[] = [];
  const crownBoxes: BoxSpec[] = [];
  const spires: Array<{ x: number; y: number; z: number; h: number }> = [];
  const waterTowers: Array<{ x: number; y: number; z: number; s: number }> = [];

  const avXs = MANHATTAN_AVENUES_X;
  const stZs = MANHATTAN_STREETS_Z;

  const pushProceduralBuilding = (
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    isGlass: boolean,
  ) => {
    const baseY = 1.13;
    const tint = isGlass
      ? new THREE.Color().setHSL(0.56 + (rand() - 0.5) * 0.08, 0.24, 0.60 + rand() * 0.26)
      : new THREE.Color().setHSL(0.08 + (rand() - 0.5) * 0.05, 0.24, 0.52 + rand() * 0.26);

    const stoneTint = new THREE.Color().setHSL(0.08 + (rand() - 0.5) * 0.04, 0.16, 0.68 + rand() * 0.16);
    const targetList = isGlass ? glassBoxes : stoneBoxes;

    // 1. Podium street-wall colonnade base (grounds skyscraper cleanly into sidewalk)
    const podiumH = h > 65 ? 10 + rand() * 7 : 6 + rand() * 3;
    podiumBoxes.push({ x, y: baseY, z, w: w * 1.03, h: podiumH, d: d * 1.03, tint: stoneTint });

    // 2. Main shaft (from podium top up to first setback)
    const hasSetback = h > 68;
    const tier1H = hasSetback ? h * (0.58 + rand() * 0.12) : h;
    targetList.push({ x, y: baseY + podiumH * 0.5, z, w, h: tier1H - podiumH * 0.5, d, tint });

    // 3. Structural corner pilasters / exterior vertical ribs (cast crisp architectural shadows)
    const pilW = Math.max(1.4, Math.min(w, d) * 0.075);
    const ox = w * 0.48;
    const oz = d * 0.48;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        pilasterBoxes.push({
          x: x + sx * ox,
          y: baseY,
          z: z + sz * oz,
          w: pilW,
          h: tier1H,
          d: pilW,
        });
      }
    }

    // 4. Stepped upper setbacks (Art Deco Wedding-Cake or International Dual-Tier)
    let roofY = baseY + tier1H;
    let roofW = w;
    let roofD = d;

    if (hasSetback) {
      const tier2W = w * (0.70 + rand() * 0.08);
      const tier2D = d * (0.70 + rand() * 0.08);
      const tier2H = h - tier1H;
      targetList.push({ x, y: roofY, z, w: tier2W, h: tier2H, d: tier2D, tint });
      roofY += tier2H;
      roofW = tier2W;
      roofD = tier2D;

      if (h > 135 && rand() > 0.35) {
        const tier3W = tier2W * 0.64;
        const tier3D = tier2D * 0.64;
        const tier3H = 14 + rand() * 16;
        targetList.push({ x, y: roofY, z, w: tier3W, h: tier3H, d: tier3D, tint });
        roofY += tier3H;
        roofW = tier3W;
        roofD = tier3D;
      }
    }

    // 5. Rooftop Parapet / Illuminated Crown / Mechanical HVAC / Cedar Water Tower / Spire
    if (h > 92) {
      crownBoxes.push({ x, y: roofY, z, w: roofW * 0.84, h: 1.8, d: roofD * 0.84 });
      roofY += 1.8;
    }

    // Mechanical penthouse & HVAC chiller block
    const hvacW = roofW * (0.36 + rand() * 0.14);
    const hvacD = roofD * (0.36 + rand() * 0.14);
    const hvacH = 3.2 + rand() * 3.8;
    hvacBoxes.push({
      x: x + (rand() - 0.5) * roofW * 0.18,
      y: roofY,
      z: z + (rand() - 0.5) * roofD * 0.18,
      w: hvacW,
      h: hvacH,
      d: hvacD,
    });

    if (h > 125 && rand() > 0.42) {
      // Tapered steel broadcast spire on highrises
      spires.push({ x, y: roofY + hvacH * 0.5, z, h: 18 + rand() * 24 });
    } else if (!isGlass && h < 110 && rand() > 0.32) {
      // Iconic NYC cedar rooftop water tower on masonry lofts
      waterTowers.push({
        x: x + roofW * 0.22 * (rand() > 0.5 ? 1 : -1),
        y: roofY,
        z: z + roofD * 0.22 * (rand() > 0.5 ? 1 : -1),
        s: 0.9 + rand() * 0.35,
      });
    }

    boxColliders.push({
      minX: x - w * 0.52,
      maxX: x + w * 0.52,
      minZ: z - d * 0.52,
      maxZ: z + d * 0.52,
      kind: 'building',
    });
  };

  // Populate Manhattan blocks strictly inside avenue/street setbacks
  for (let i = 0; i < avXs.length - 1; i++) {
    const bx1 = avXs[i] + 24;
    const bx2 = avXs[i + 1] - 24;
    if (bx2 - bx1 < 40) continue;

    for (let j = 0; j < stZs.length - 1; j++) {
      const bz1 = stZs[j] + 24;
      const bz2 = stZs[j + 1] - 24;
      if (bz2 - bz1 < 40) continue;

      const cx = (bx1 + bx2) * 0.5;
      const cz = (bz1 + bz2) * 0.5;
      if (isReservedLandmarkBlock(cx, cz)) continue;
      if (cz > 1950 && Math.abs(cx) > 360) continue;

      const blockW = bx2 - bx1;
      const blockD = bz2 - bz1;
      const subCols = blockW > 180 ? 3 : 2;
      const subRows = blockD > 300 ? 3 : 2;

      for (let sc = 0; sc < subCols; sc++) {
        for (let sr = 0; sr < subRows; sr++) {
          const cellW = blockW / subCols;
          const cellD = blockD / subRows;
          const px = bx1 + cellW * (sc + 0.5);
          const pz = bz1 + cellD * (sr + 0.5);
          const w = cellW * (0.68 + rand() * 0.14);
          const d = cellD * (0.68 + rand() * 0.14);

          const isMidtown = pz > -100 && pz < 760;
          const isFiDi = pz > 1520 && pz < 2120;
          const baseH = isMidtown || isFiDi ? 75 + rand() * 145 : 32 + rand() * 68;
          const isGlass = isMidtown || isFiDi ? rand() > 0.28 : rand() > 0.58;

          pushProceduralBuilding(px, pz, w, d, baseH, isGlass);
        }
      }
    }
  }

  // Brooklyn / DUMBO Skyline
  const brkCols = [1685, 2020, 2320];
  for (const bx of brkCols) {
    for (let bz = -600; bz <= 2200; bz += 260) {
      if (
        Math.abs(bz - BROOKLYN_BRIDGE_Z) < 60 ||
        Math.abs(bz - MANHATTAN_BRIDGE_Z) < 60 ||
        Math.abs(bz - 2120) < 60
      ) {
        continue;
      }
      const w = 68 + rand() * 34;
      const d = 68 + rand() * 38;
      const h = bx < 1850 ? 45 + rand() * 82 : 34 + rand() * 64;
      pushProceduralBuilding(bx, bz, w, d, h, rand() > 0.45);
    }
  }

  // Helper to emit a batched InstancedMesh of bottom-pivoted boxes
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  unitBox.translate(0, 0.5, 0);
  const dummy = new THREE.Object3D();

  const emitBoxBatch = (items: BoxSpec[], mat: THREE.Material, castShadow: boolean) => {
    if (items.length === 0) return;
    const inst = new THREE.InstancedMesh(unitBox, mat, items.length);
    inst.castShadow = castShadow;
    inst.receiveShadow = true;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(it.w, it.h, it.d);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      if (it.tint) inst.setColorAt(i, it.tint);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingSphere();
    inst.frustumCulled = false;
    root.add(inst);
  };

  const hvacMat = new THREE.MeshStandardMaterial({
    color: '#334155',
    metalness: 0.72,
    roughness: 0.42,
  });

  emitBoxBatch(glassBoxes, glassMat, true);
  emitBoxBatch(stoneBoxes, limestoneMat, true);
  emitBoxBatch(podiumBoxes, concreteMat, true);
  emitBoxBatch(pilasterBoxes, steelMat, false);
  emitBoxBatch(hvacBoxes, hvacMat, false);
  emitBoxBatch(crownBoxes, beaconMat, false);

  // Batch Spires
  if (spires.length > 0) {
    const spireGeo = new THREE.CylinderGeometry(0.18, 0.85, 1, 6);
    spireGeo.translate(0, 0.5, 0);
    const spireInst = new THREE.InstancedMesh(spireGeo, steelMat, spires.length);
    for (let i = 0; i < spires.length; i++) {
      const sp = spires[i];
      dummy.position.set(sp.x, sp.y, sp.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, sp.h, 1);
      dummy.updateMatrix();
      spireInst.setMatrixAt(i, dummy.matrix);
    }
    spireInst.instanceMatrix.needsUpdate = true;
    spireInst.computeBoundingSphere();
    spireInst.frustumCulled = false;
    root.add(spireInst);
  }

  // Batch Iconic NYC Rooftop Cedar Barrel Water Towers
  if (waterTowers.length > 0) {
    const cedarMat = new THREE.MeshStandardMaterial({ color: '#8b5a3c', roughness: 0.86, metalness: 0.05 });
    const tankGeo = new THREE.CylinderGeometry(2.4, 2.5, 4.4, 10);
    tankGeo.translate(0, 5.2, 0);
    const roofGeo = new THREE.ConeGeometry(2.7, 1.8, 10);
    roofGeo.translate(0, 8.3, 0);
    const trestleGeo = new THREE.CylinderGeometry(1.8, 2.2, 3.0, 4);
    trestleGeo.rotateY(Math.PI / 4);
    trestleGeo.translate(0, 1.5, 0);

    const barrels = new THREE.InstancedMesh(tankGeo, cedarMat, waterTowers.length);
    const roofs = new THREE.InstancedMesh(roofGeo, hvacMat, waterTowers.length);
    const trestles = new THREE.InstancedMesh(trestleGeo, steelMat, waterTowers.length);

    for (let i = 0; i < waterTowers.length; i++) {
      const wt = waterTowers[i];
      dummy.position.set(wt.x, wt.y, wt.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(wt.s);
      dummy.updateMatrix();
      barrels.setMatrixAt(i, dummy.matrix);
      roofs.setMatrixAt(i, dummy.matrix);
      trestles.setMatrixAt(i, dummy.matrix);
    }
    for (const m of [barrels, roofs, trestles]) {
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
      m.frustumCulled = false;
      root.add(m);
    }
  }
}
