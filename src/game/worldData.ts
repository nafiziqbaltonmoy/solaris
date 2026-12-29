import * as THREE from 'three';
import { fbm2D, ridged2D, warpedFbm2D } from './noise';

export interface StuntRampDef {
  id: string;
  x: number;
  z: number;
  heading: number; // radians, direction of launch (+sin(h), +cos(h))
  width: number;
  length: number;
  height: number;
  label: string;
}

export interface BoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  kind: 'building' | 'park' | 'bridge';
}

export interface CircleCollider {
  x: number;
  z: number;
  radius: number;
  kind: 'building' | 'rock' | 'prop';
}

export interface RoadSegmentDef {
  id: string;
  points: [number, number][];
  width: number;
  isElevatedBridge?: boolean;
}

export interface WorldLayout {
  highwayCurve: THREE.CatmullRomCurve3;
  highwaySamples: THREE.Vector3[];
  highwayTangents: THREE.Vector3[];
  highwayWidth: number;
  avenueXs: number[];
  streetZs: number[];
  ramps: StuntRampDef[];
  colliders: CircleCollider[];
  boxColliders: BoxCollider[];
  worldHalfSize: number; // 5000m -> 10x10 km
}

// ============================================================================
// 10x10 KM NEW YORK CITY SPATIAL COORDINATES
//   -Z = North (Upper Manhattan / Harlem / GWB)
//   +Z = South (Financial District / Battery Park / Statue of Liberty)
//   -X = West  (West Side Highway / Hudson River / NJ Palisades)
//   +X = East  (FDR Drive / East River / Brooklyn & DUMBO)
// ============================================================================

export const MANHATTAN_WEST_X = -720;
export const MANHATTAN_EAST_X = 720;
export const MANHATTAN_NORTH_Z = -2650;
export const MANHATTAN_SOUTH_Z = 2280;

export const BROOKLYN_WEST_X = 1480;
export const BROOKLYN_EAST_X = 3900;

export const CENTRAL_PARK_BOUNDS = {
  minX: -275,
  maxX: 275,
  minZ: -1340,
  maxZ: -160,
};

// Major drivable North-South Manhattan Avenues (inside [-720, +720])
export const MANHATTAN_AVENUES_X = [-680, -320, 0, 320, 680];

// Major drivable East-West Crosstown Streets
export const MANHATTAN_STREETS_Z = [-1920, -1420, -820, -110, 260, 540, 1020, 1540, 1980, 2220];

// Two Drivable East River Bridges connecting Manhattan & Brooklyn
export const BROOKLYN_BRIDGE_Z = 1660;
export const MANHATTAN_BRIDGE_Z = 1020;

// Bridge deck endpoints (X from 680 on Manhattan side to 1540 on Brooklyn side)
export const BRIDGE_START_X = 680;
export const BRIDGE_END_X = 1540;

// Grand NYC Expressway Circuit (West Side Hwy -> 110th/Harlem -> FDR Drive -> Brooklyn Bridge -> DUMBO -> Manhattan Bridge -> Canal/Battery Loop)
const HIGHWAY_CONTROL_POINTS: [number, number][] = [
  [-680, 2050],   // Battery Park / West Side Hwy South
  [-680, 1020],   // Hudson River Park / Pier 57
  [-680, 260],    // Hell's Kitchen / 42nd St
  [-680, -820],   // Upper West Side
  [-680, -1880],  // Harlem Hudson Parkway
  [-320, -1920],  // 125th St Crosstown
  [320, -1920],   // Harlem East
  [680, -1880],   // FDR Drive North
  [680, -820],    // Upper East Side FDR
  [680, 260],     // Midtown East / UN
  [680, 1020],    // Lower East Side
  [680, 1660],    // Brooklyn Bridge Manhattan Ramp
  [1110, 1660],   // Brooklyn Bridge Center Span (elevated!)
  [1540, 1660],   // DUMBO Brooklyn Bridge Landing
  [1540, 2120],   // Brooklyn Bridge Park South
  [1110, 2120],   // South Harbor Tunnel / Crossing Span
  [680, 2140],    // South Street Seaport
  [0, 2220],      // Battery Park Tip
  [-480, 2180],   // Battery Park West
];

// 6 Mega Stunt Ramps across iconic NYC waterfronts & avenues
export const STUNT_RAMPS: StuntRampDef[] = [
  {
    id: 'ramp_times_sq',
    x: 0,
    z: 400,
    heading: Math.PI, // launch north toward Times Square / 42nd St
    width: 13,
    length: 28,
    height: 5.5,
    label: 'Midtown 5th Ave Kicker',
  },
  {
    id: 'ramp_central_park',
    x: -320,
    z: -480,
    heading: 0,
    width: 13,
    length: 28,
    height: 5.8,
    label: 'Central Park West Launch',
  },
  {
    id: 'ramp_pier57',
    x: -680,
    z: 640,
    heading: 0,
    width: 13,
    length: 28,
    height: 5.4,
    label: 'Hudson Pier Vault',
  },
  {
    id: 'ramp_fdr',
    x: 680,
    z: -320,
    heading: Math.PI,
    width: 13,
    length: 28,
    height: 5.6,
    label: 'FDR Riverfront Jump',
  },
  {
    id: 'ramp_battery',
    x: 0,
    z: 2220,
    heading: Math.PI * 0.5,
    width: 13,
    length: 28,
    height: 6.0,
    label: 'Battery Park Harbor Jump',
  },
  {
    id: 'ramp_dumbo',
    x: 1540,
    z: 1360,
    heading: Math.PI,
    width: 13,
    length: 28,
    height: 5.8,
    label: 'DUMBO Waterfront Ramp',
  },
];

let cachedLayout: WorldLayout | null = null;

export function getWorldLayout(): WorldLayout {
  if (cachedLayout) return cachedLayout;

  const refinedPts = HIGHWAY_CONTROL_POINTS.map(
    ([x, z]) => new THREE.Vector3(x, baseTerrainHeight(x, z, true), z),
  );
  const highwayCurve = new THREE.CatmullRomCurve3(refinedPts, true, 'catmullrom', 0.25);

  const sampleCount = 360;
  const highwaySamples: THREE.Vector3[] = [];
  const highwayTangents: THREE.Vector3[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const t = i / sampleCount;
    const p = highwayCurve.getPointAt(t);
    p.y = baseTerrainHeight(p.x, p.z, true);
    highwaySamples.push(p);
    highwayTangents.push(highwayCurve.getTangentAt(t).normalize());
  }

  cachedLayout = {
    highwayCurve,
    highwaySamples,
    highwayTangents,
    highwayWidth: 26,
    avenueXs: MANHATTAN_AVENUES_X,
    streetZs: MANHATTAN_STREETS_Z,
    ramps: STUNT_RAMPS,
    colliders: [],
    boxColliders: [],
    worldHalfSize: 5000,
  };
  return cachedLayout;
}

/**
 * Computes smooth parabolic bridge arch height when driving across Brooklyn Bridge,
 * Manhattan Bridge, or South Harbor Crossing between Manhattan (+680) and Brooklyn (+1540).
 */
export function getBridgeDeckHeight(x: number, z: number): number | null {
  const spanStart = BRIDGE_START_X + 13;
  const spanEnd = BRIDGE_END_X - 13;
  if (x < spanStart || x > spanEnd) return null;

  const bridgeZs = [MANHATTAN_BRIDGE_Z, BROOKLYN_BRIDGE_Z, 2120];
  for (const bz of bridgeZs) {
    if (Math.abs(z - bz) <= 15) {
      const t = THREE.MathUtils.clamp((x - spanStart) / (spanEnd - spanStart), 0, 1);
      // Graceful parabolic suspension bridge arch peaking at 24m above the East River
      return 1.2 + Math.sin(t * Math.PI) * 23.0;
    }
  }
  return null;
}

/**
 * Determines whether (x, z) lies on solid Manhattan, Brooklyn, Liberty Island, or NJ landmass
 * versus the Hudson River, East River, or Upper New York Bay.
 */
export function isLandmass(x: number, z: number): boolean {
  // Manhattan Island (tapered rounded southern tip near Battery Park)
  if (x >= -745 && x <= 745 && z >= -2650 && z <= 2320) {
    if (z > 1950) {
      const taper = (z - 1950) / 370; // 0..1
      const halfW = THREE.MathUtils.lerp(745, 360, taper * taper);
      if (Math.abs(x) <= halfW) return true;
    } else {
      return true;
    }
  }

  // Brooklyn / Queens East Mass (starts east of East River at X >= 1455)
  if (x >= 1455 && x <= 4850 && z >= -2400 && z <= 3900) {
    return true;
  }

  // Liberty Island (South-West in NY Harbor)
  if (Math.hypot(x - -560, z - 3280) <= 150) {
    return true;
  }

  // Ellis Island
  if (Math.hypot(x - -740, z - 2820) <= 115) {
    return true;
  }

  // New Jersey Shoreline West of Hudson River
  if (x <= -1780 && x >= -4950) {
    return true;
  }

  return false;
}

/**
 * Returns road elevation or sculpted terrain elevation at (x, z).
 */
export function baseTerrainHeight(x: number, z: number, forceRoadLevel = false): number {
  const bridgeH = getBridgeDeckHeight(x, z);
  if (bridgeH !== null) {
    return bridgeH;
  }

  if (forceRoadLevel) {
    return 1.2;
  }

  // Check if on Manhattan / Brooklyn / Liberty Island
  if (isLandmass(x, z)) {
    // Central Park gentle rolling grass hills sculpted with domain-warped Simplex FBM
    if (
      x > CENTRAL_PARK_BOUNDS.minX + 24 &&
      x < CENTRAL_PARK_BOUNDS.maxX - 24 &&
      z > CENTRAL_PARK_BOUNDS.minZ + 24 &&
      z < CENTRAL_PARK_BOUNDS.maxZ - 24
    ) {
      // Reservoir depression in upper-middle park
      if (Math.hypot(x - 10, z - -780) < 135) {
        return -0.8;
      }
      // Smoothly flatten near 86th St Transverse so cross-park drive stays level
      const transverseFlatten = THREE.MathUtils.clamp(Math.abs(z - -820) / 38, 0, 1);
      const parkFbm = warpedFbm2D(x * 0.0065, z * 0.0065, 0.75, 4);
      const outcroppings = ridged2D(x * 0.014, z * 0.014, 3);
      const hills = (parkFbm * 2.8 + outcroppings * 3.4) * transverseFlatten;
      return 1.25 + Math.max(0, hills);
    }

    // New Jersey Palisades Cliffs across the Hudson: Ridged Multifractal basalt cliffs + FBM erosion
    if (x < -1860) {
      const cliffT = THREE.MathUtils.clamp((-x - 1860) / 380, 0, 1);
      const ridge = ridged2D(x * 0.0022, z * 0.0022, 4) * 56;
      const macroRoll = fbm2D(x * 0.0009, z * 0.0009, 3) * 18;
      return 1.5 + cliffT * Math.max(8, 34 + ridge + macroRoll);
    }

    // Uptown Manhattan gentle FBM elevation north of Central Park (keep avenues smooth!)
    if (z < -2020 && Math.abs(x) < 620) {
      const upT = THREE.MathUtils.clamp((-z - 2020) / 550, 0, 1);
      const ridge = (fbm2D(x * 0.0035, z * 0.0035, 3) * 0.5 + 0.5) * 9.5;
      return 1.2 + upT * ridge;
    }

    return 1.2;
  }

  // Underwater river/bay bed
  return -6.5;
}

/**
 * Returns 1.0 on NYC avenues, streets, expressways, or Central Park loop.
 */
export function getRoadFlatnessMask(x: number, z: number): number {
  if (getBridgeDeckHeight(x, z) !== null) return 1.0;

  // Manhattan Grid Streets & Avenues
  if (x >= -710 && x <= 710 && z >= -2000 && z <= 2255) {
    for (let i = 0; i < MANHATTAN_AVENUES_X.length; i++) {
      if (Math.abs(x - MANHATTAN_AVENUES_X[i]) < 14) return 1.0;
    }
    for (let i = 0; i < MANHATTAN_STREETS_Z.length; i++) {
      if (Math.abs(z - MANHATTAN_STREETS_Z[i]) < 13) return 1.0;
    }
    // Central Park Loop perimeter road
    if (
      x >= CENTRAL_PARK_BOUNDS.minX - 10 &&
      x <= CENTRAL_PARK_BOUNDS.maxX + 10 &&
      z >= CENTRAL_PARK_BOUNDS.minZ - 10 &&
      z <= CENTRAL_PARK_BOUNDS.maxZ + 10
    ) {
      const nearEdgeX =
        Math.abs(x - CENTRAL_PARK_BOUNDS.minX) < 11 ||
        Math.abs(x - CENTRAL_PARK_BOUNDS.maxX) < 11;
      const nearEdgeZ =
        Math.abs(z - CENTRAL_PARK_BOUNDS.minZ) < 11 ||
        Math.abs(z - CENTRAL_PARK_BOUNDS.maxZ) < 11;
      if (nearEdgeX || nearEdgeZ) return 1.0;
    }
  }

  // Brooklyn Waterfront Express Avenue (Furman / Kent Ave at X = 1540)
  if (Math.abs(x - 1540) < 14 && z >= -800 && z <= 2400) return 1.0;
  if (Math.abs(x - 1880) < 12 && z >= 600 && z <= 2300) return 1.0;
  if (x >= 1490 && x <= 2300) {
    if (Math.abs(z - 1660) < 14 || Math.abs(z - 1020) < 14 || Math.abs(z - 2120) < 14) {
      return 1.0;
    }
  }

  return 0;
}

export function getDistanceToHighwayApprox(x: number, z: number): number {
  const layout = cachedLayout;
  if (!layout) return 100;
  const samples = layout.highwaySamples;
  let minSq = Infinity;
  for (let i = 0; i < samples.length; i += 3) {
    const dx = x - samples[i].x;
    const dz = z - samples[i].z;
    const dSq = dx * dx + dz * dz;
    if (dSq < minSq) minSq = dSq;
  }
  return Math.sqrt(minSq);
}

/**
 * Samples drive surface height including elevated East River Bridges & Stunt Ramps.
 */
export function sampleDriveSurface(x: number, z: number): {
  height: number;
  isAsphalt: boolean;
  onRamp: StuntRampDef | null;
  rampSlopeAngle: number;
} {
  const bridgeH = getBridgeDeckHeight(x, z);
  if (bridgeH !== null) {
    return {
      height: bridgeH + 0.08,
      isAsphalt: true,
      onRamp: null,
      rampSlopeAngle: 0,
    };
  }

  const baseH = baseTerrainHeight(x, z, false);
  const roadMask = getRoadFlatnessMask(x, z);
  const isAsphalt = roadMask > 0.5 || isLandmass(x, z);
  const inParkGrass =
    x > CENTRAL_PARK_BOUNDS.minX + 12 &&
    x < CENTRAL_PARK_BOUNDS.maxX - 12 &&
    z > CENTRAL_PARK_BOUNDS.minZ + 12 &&
    z < CENTRAL_PARK_BOUNDS.maxZ - 12;

  // Check stunt ramps
  for (let i = 0; i < STUNT_RAMPS.length; i++) {
    const r = STUNT_RAMPS[i];
    const dx = x - r.x;
    const dz = z - r.z;
    if (dx * dx + dz * dz > (r.length * 0.75) ** 2 + (r.width * 0.75) ** 2) continue;

    const sinH = Math.sin(r.heading);
    const cosH = Math.cos(r.heading);
    const localForward = dx * sinH + dz * cosH;
    const localRight = dx * cosH - dz * sinH;

    if (
      Math.abs(localRight) <= r.width * 0.52 &&
      localForward >= -r.length * 0.5 &&
      localForward <= r.length * 0.5
    ) {
      const t = (localForward + r.length * 0.5) / r.length;
      const rampBaseY = baseTerrainHeight(r.x, r.z, false);
      const rampY = rampBaseY + t * t * r.height * 0.35 + t * r.height * 0.65;
      const slopeAngle = Math.atan2(r.height, r.length);
      return {
        height: Math.max(baseH, rampY),
        isAsphalt: true,
        onRamp: r,
        rampSlopeAngle: slopeAngle,
      };
    }
  }

  return {
    height: roadMask > 0.5 ? baseH + 0.08 : baseH,
    isAsphalt: isAsphalt && !inParkGrass,
    onRamp: null,
    rampSlopeAngle: 0,
  };
}

export function getDistrictName(x: number, z: number): string {
  if (getBridgeDeckHeight(x, z) !== null) {
    if (Math.abs(z - BROOKLYN_BRIDGE_Z) < 35) return 'Brooklyn Bridge';
    if (Math.abs(z - MANHATTAN_BRIDGE_Z) < 35) return 'Manhattan Bridge';
    return 'East River Crossing';
  }
  if (x > 1350) return 'DUMBO · Brooklyn';
  if (x < -820 && z > 2500) return 'Liberty Harbor';
  if (
    x >= CENTRAL_PARK_BOUNDS.minX - 25 &&
    x <= CENTRAL_PARK_BOUNDS.maxX + 25 &&
    z >= CENTRAL_PARK_BOUNDS.minZ - 25 &&
    z <= CENTRAL_PARK_BOUNDS.maxZ + 25
  ) {
    return 'Central Park';
  }
  if (z > 1600) return 'Financial District · Battery Park';
  if (z > 900) return 'SoHo & Lower East Side';
  if (Math.abs(x) < 250 && Math.abs(z - 260) < 260) return 'Times Square · Midtown';
  if (z > -120 && z <= 900) return 'Midtown Manhattan';
  if (z <= -1340) return 'Upper Manhattan · Harlem';
  if (x < -560) return 'West Side Highway';
  if (x > 560) return 'FDR Drive';
  return 'Upper East / West Side';
}
