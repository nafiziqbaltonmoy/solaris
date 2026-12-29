import type { MissionDef, PaintFinish, SaveData, VehicleSpec } from './types';

export const PAINT_FINISHES: PaintFinish[] = [
  {
    id: 'solaris_red',
    name: 'Candy Apple Red',
    hex: '#d91618',
    accentHex: '#ef4444',
    metalness: 0.72,
    roughness: 0.16,
    clearcoat: 1.0,
  },
  {
    id: 'nyc_taxi_gold',
    name: 'Midtown Taxi Gold',
    hex: '#f59e0b',
    accentHex: '#ef4444',
    metalness: 0.72,
    roughness: 0.2,
    clearcoat: 1.0,
  },
  {
    id: 'hudson_azure',
    name: 'Grabber Blue',
    hex: '#0284c7',
    accentHex: '#38bdf8',
    metalness: 0.78,
    roughness: 0.18,
    clearcoat: 1.0,
  },
  {
    id: 'emerald_park',
    name: 'Highland Green',
    hex: '#166534',
    accentHex: '#fbbf24',
    metalness: 0.76,
    roughness: 0.2,
    clearcoat: 1.0,
  },
  {
    id: 'pearl_white',
    name: 'Wimbledon Pearl',
    hex: '#f1f5f9',
    accentHex: '#dc2626',
    metalness: 0.45,
    roughness: 0.16,
    clearcoat: 1.0,
  },
  {
    id: 'obsidian_stealth',
    name: 'Raven Black',
    hex: '#171b24',
    accentHex: '#dc2626',
    metalness: 0.68,
    roughness: 0.28,
    clearcoat: 0.85,
  },
];

export const VEHICLES: VehicleSpec[] = [
  {
    id: 'veloce_gtr',
    name: 'Boss 69 Fastback',
    category: '1969 Restomod Coupe',
    price: 0,
    maxSpeedKmh: 286,
    accel: 36,
    handling: 3.0,
    driftFactor: 1.12,
    nitroPower: 1.38,
    jumpBoost: 1.05,
    defaultPaintId: 'solaris_red',
    stats: { speed: 82, accel: 82, handling: 84, nitro: 84 },
    silhouette: 'gt',
  },
  {
    id: 'kaze_driftx',
    name: 'Hooni-69 Drift',
    category: 'Widebody Drift Fastback',
    price: 1400,
    maxSpeedKmh: 278,
    accel: 38,
    handling: 3.4,
    driftFactor: 1.38,
    nitroPower: 1.4,
    jumpBoost: 1.06,
    defaultPaintId: 'obsidian_stealth',
    stats: { speed: 78, accel: 86, handling: 97, nitro: 86 },
    silhouette: 'drift',
  },
  {
    id: 'titan_baja',
    name: 'Safari 69 Raid',
    category: 'Lifted Rally Fastback',
    price: 2200,
    maxSpeedKmh: 270,
    accel: 39,
    handling: 3.08,
    driftFactor: 1.15,
    nitroPower: 1.42,
    jumpBoost: 1.35,
    defaultPaintId: 'emerald_park',
    stats: { speed: 76, accel: 88, handling: 86, nitro: 88 },
    silhouette: 'baja',
  },
  {
    id: 'apex_stradale',
    name: 'Mach-X Twin-Turbo',
    category: 'Track-Spec Restomod',
    price: 3400,
    maxSpeedKmh: 334,
    accel: 46,
    handling: 3.2,
    driftFactor: 1.18,
    nitroPower: 1.52,
    jumpBoost: 1.18,
    defaultPaintId: 'pearl_white',
    stats: { speed: 99, accel: 98, handling: 92, nitro: 98 },
    silhouette: 'hyper',
  },
];

// Coordinates aligned strictly with the 10x10km New York City avenues & expressways
export const MISSIONS: MissionDef[] = [
  {
    id: 'fdr_sprint',
    title: 'FDR East River Sprint',
    subtitle: 'High-speed waterfront checkpoint run',
    type: 'checkpoint',
    district: 'FDR Drive',
    difficulty: 'Rookie',
    timeLimitSec: 70,
    rewardCredits: 950,
    startPos: { x: 680, z: 1980, heading: Math.PI }, // Facing north up FDR Drive
    beaconPos: { x: 655, z: 1960 },
    waypoints: [
      { x: 680, z: 1540, radius: 22 },
      { x: 680, z: 1020, radius: 22 },
      { x: 680, z: 540, radius: 22 },
      { x: 680, z: 260, radius: 22 },
      { x: 680, z: -110, radius: 22 },
      { x: 680, z: -820, radius: 22 },
      { x: 680, z: -1420, radius: 22 },
      { x: 320, z: -1420, radius: 24 },
    ],
    targetLabel: '8 Checkpoints',
    description:
      'Blast northbound along FDR Drive past the Brooklyn Bridge, Chrysler Building, and Upper East Side.',
    color: '#0ea5e9',
  },
  {
    id: 'manhattan_gp',
    title: 'Manhattan & Brooklyn GP',
    subtitle: 'Bridge-crossing circuit vs 3 AI rivals',
    type: 'race',
    district: 'Lower Manhattan & DUMBO',
    difficulty: 'Pro',
    timeLimitSec: 135,
    rewardCredits: 1650,
    startPos: { x: -680, z: 1750, heading: 0 }, // Facing south down West Side Hwy
    beaconPos: { x: -650, z: 1740 },
    waypoints: [
      { x: -480, z: 2180, radius: 26 },
      { x: 0, z: 2220, radius: 26 },
      { x: 680, z: 2140, radius: 26 },
      { x: 1110, z: 2120, radius: 26 },
      { x: 1540, z: 2050, radius: 26 },
      { x: 1540, z: 1660, radius: 26 },
      { x: 1110, z: 1660, radius: 26 },
      { x: 680, z: 1660, radius: 26 },
      { x: 0, z: 1540, radius: 26 },
      { x: -680, z: 1540, radius: 28 },
    ],
    targetLabel: 'Finish 1st / 4',
    description:
      'Battle three rival supercars around Battery Park, across the East River into DUMBO, and back over the Brooklyn Bridge.',
    color: '#ef4444',
  },
  {
    id: 'times_sq_drift',
    title: 'Times Square Drift King',
    subtitle: 'Chain long slides through Midtown avenues',
    type: 'drift',
    district: 'Times Square · Midtown',
    difficulty: 'Pro',
    timeLimitSec: 75,
    rewardCredits: 1350,
    startPos: { x: 0, z: 260, heading: -Math.PI * 0.5 },
    beaconPos: { x: 35, z: 285 },
    waypoints: [
      { x: -320, z: 260, radius: 34 },
      { x: -320, z: 540, radius: 34 },
    ],
    targetScore: 10000,
    targetLabel: '10,000 Drift Pts',
    description:
      'Whip through the neon-lit intersections of 42nd Street, 5th Avenue, and Times Square to score 10,000 drift points.',
    color: '#f59e0b',
  },
  {
    id: 'bridge_radar',
    title: 'Hudson & Bridge Radar',
    subtitle: 'Trigger 4 NYC expressway speed traps',
    type: 'speedtrap',
    district: 'West Side Highway',
    difficulty: 'Pro',
    timeLimitSec: 110,
    rewardCredits: 1450,
    startPos: { x: -680, z: -600, heading: 0 },
    beaconPos: { x: -655, z: -575 },
    waypoints: [
      { x: -680, z: 450, radius: 26, targetSpeedKmh: 195, label: 'West Side Hwy (195+ km/h)' },
      { x: -680, z: 1480, radius: 26, targetSpeedKmh: 210, label: 'Tribeca Straight (210+ km/h)' },
      { x: 1110, z: 1660, radius: 26, targetSpeedKmh: 205, label: 'Brooklyn Bridge Span (205+ km/h)' },
      { x: 680, z: 760, radius: 26, targetSpeedKmh: 215, label: 'FDR Straight (215+ km/h)' },
    ],
    targetLabel: '4 Speed Traps',
    description:
      'Unleash Nitro along the West Side Highway, across the Brooklyn Bridge deck, and up FDR Drive to shatter every radar limit.',
    color: '#06b6d4',
  },
  {
    id: 'nyc_stunts',
    title: 'Skyline Stunt Tour',
    subtitle: 'Launch off NYC waterfront ramps',
    type: 'stunt',
    district: 'Midtown & Battery',
    difficulty: 'Rookie',
    timeLimitSec: 100,
    rewardCredits: 1200,
    startPos: { x: 0, z: 540, heading: Math.PI },
    beaconPos: { x: 32, z: 520 },
    waypoints: [
      { x: 0, z: 400, radius: 30, label: '5th Ave Kicker' },
      { x: -680, z: 640, radius: 30, label: 'Hudson Pier Ramp' },
      { x: 0, z: 2220, radius: 30, label: 'Battery Park Ramp' },
      { x: 1540, z: 1360, radius: 30, label: 'DUMBO Waterfront Ramp' },
    ],
    targetScore: 180,
    targetLabel: '180m Total Jump',
    description:
      'Soar past Midtown skyscrapers and East River piers off glowing stunt ramps for 180 meters of cumulative airtime.',
    color: '#a855f7',
  },
  {
    id: 'wall_st_express',
    title: 'Wall Street Express',
    subtitle: 'Deliver fragile hypercar to Battery Park',
    type: 'delivery',
    district: 'Financial District',
    difficulty: 'Elite',
    timeLimitSec: 85,
    rewardCredits: 1850,
    startPos: { x: -320, z: -110, heading: 0 }, // Central Park South
    beaconPos: { x: -290, z: -140 },
    waypoints: [
      { x: -320, z: 260, radius: 24 },
      { x: 0, z: 540, radius: 24 },
      { x: 0, z: 1540, radius: 24 },
      { x: -220, z: 2150, radius: 26 },
    ],
    targetLabel: 'Deliver Intact',
    description:
      'Thread through Midtown yellow cabs from Central Park South down 5th Ave to One World Trade Center with 40%+ integrity.',
    color: '#10b981',
  },
];

export const DEFAULT_SAVE_DATA: SaveData = {
  credits: 500,
  unlockedVehicles: ['veloce_gtr'],
  selectedVehicleId: 'veloce_gtr',
  selectedPaintId: 'solaris_red',
  missionRecords: {},
  totalDistanceKm: 0,
  bestDriftScore: 0,
  longestJumpM: 0,
};

const STORAGE_KEY = 'solaris_nyc_save_v1';

export function loadSaveData(): SaveData {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SAVE_DATA };
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    return {
      ...DEFAULT_SAVE_DATA,
      ...parsed,
      unlockedVehicles:
        Array.isArray(parsed.unlockedVehicles) && parsed.unlockedVehicles.length > 0
          ? parsed.unlockedVehicles
          : ['veloce_gtr'],
      missionRecords: parsed.missionRecords ?? {},
    };
  } catch {
    return { ...DEFAULT_SAVE_DATA };
  }
}

export function persistSaveData(data: SaveData): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}
