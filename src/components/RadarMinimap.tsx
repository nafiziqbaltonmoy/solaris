import { useEffect, useRef } from 'react';
import type { MinimapEntity } from '../game/types';
import {
  BROOKLYN_BRIDGE_Z,
  BROOKLYN_EAST_X,
  BROOKLYN_WEST_X,
  BRIDGE_END_X,
  BRIDGE_START_X,
  CENTRAL_PARK_BOUNDS,
  MANHATTAN_AVENUES_X,
  MANHATTAN_BRIDGE_Z,
  MANHATTAN_EAST_X,
  MANHATTAN_NORTH_Z,
  MANHATTAN_SOUTH_Z,
  MANHATTAN_STREETS_Z,
  MANHATTAN_WEST_X,
} from '../game/worldData';

interface RadarMinimapProps {
  playerX: number;
  playerZ: number;
  playerHeading: number;
  entities: MinimapEntity[];
}

export function RadarMinimap({
  playerX,
  playerZ,
  playerHeading,
  entities,
}: RadarMinimapProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = canvas.width;
    const half = size * 0.5;
    const radarRangeM = 1050;
    const scale = (size * 0.46) / radarRangeM;

    ctx.clearRect(0, 0, size, size);

    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, half - 2, 0, Math.PI * 2);
    ctx.clip();

    // Hudson & East River dark harbor water base
    ctx.fillStyle = '#071d2c';
    ctx.fillRect(0, 0, size, size);

    const toX = (wx: number) => half + (wx - playerX) * scale;
    const toY = (wz: number) => half + (wz - playerZ) * scale;

    // NJ Palisades West Shore
    ctx.fillStyle = '#131b2b';
    ctx.fillRect(
      toX(-4600),
      toY(-4000),
      (-1780 - -4600) * scale,
      (3200 - -4000) * scale,
    );

    // Brooklyn & DUMBO landmass
    ctx.fillRect(
      toX(BROOKLYN_WEST_X),
      toY(-2800),
      (BROOKLYN_EAST_X - BROOKLYN_WEST_X) * scale,
      (3500 - -2800) * scale,
    );

    // Manhattan Island
    ctx.fillStyle = '#172034';
    ctx.fillRect(
      toX(MANHATTAN_WEST_X),
      toY(MANHATTAN_NORTH_Z),
      (MANHATTAN_EAST_X - MANHATTAN_WEST_X) * scale,
      (MANHATTAN_SOUTH_Z - MANHATTAN_NORTH_Z) * scale,
    );

    // Liberty Island & Ellis Island
    ctx.beginPath();
    ctx.arc(toX(-560), toY(3280), Math.max(3, 115 * scale), 0, Math.PI * 2);
    ctx.arc(toX(-740), toY(2820), Math.max(2.5, 100 * scale), 0, Math.PI * 2);
    ctx.fill();

    // Central Park green lawn + Reservoir
    ctx.fillStyle = '#17442a';
    ctx.fillRect(
      toX(CENTRAL_PARK_BOUNDS.minX),
      toY(CENTRAL_PARK_BOUNDS.minZ),
      (CENTRAL_PARK_BOUNDS.maxX - CENTRAL_PARK_BOUNDS.minX) * scale,
      (CENTRAL_PARK_BOUNDS.maxZ - CENTRAL_PARK_BOUNDS.minZ) * scale,
    );
    ctx.fillStyle = '#0c354c';
    ctx.fillRect(
      toX(-115),
      toY(-1090),
      230 * scale,
      260 * scale,
    );

    // Manhattan Avenues & Crosstown Grid
    ctx.strokeStyle = 'rgba(203, 213, 225, 0.58)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (const ax of MANHATTAN_AVENUES_X) {
      ctx.moveTo(toX(ax), toY(-2100));
      ctx.lineTo(toX(ax), toY(2240));
    }
    for (const sz of MANHATTAN_STREETS_Z) {
      ctx.moveTo(toX(-710), toY(sz));
      ctx.lineTo(toX(710), toY(sz));
    }
    // Brooklyn waterfront roads
    ctx.moveTo(toX(1540), toY(700));
    ctx.lineTo(toX(1540), toY(2450));
    ctx.moveTo(toX(1920), toY(700));
    ctx.lineTo(toX(1920), toY(2450));
    for (const bz of [MANHATTAN_BRIDGE_Z, BROOKLYN_BRIDGE_Z, 2120]) {
      ctx.moveTo(toX(1500), toY(bz));
      ctx.lineTo(toX(2350), toY(bz));
    }
    ctx.stroke();

    // 3 Drivable East River Bridges
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.72)';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    for (const bz of [MANHATTAN_BRIDGE_Z, BROOKLYN_BRIDGE_Z, 2120]) {
      ctx.moveTo(toX(BRIDGE_START_X), toY(bz));
      ctx.lineTo(toX(BRIDGE_END_X), toY(bz));
    }
    ctx.stroke();

    // Entities (ramps, beacons, rivals, active waypoint)
    const maxDrawR = half - 7;
    for (const ent of entities) {
      const ex = toX(ent.x);
      const ey = toY(ent.z);
      const dx = ex - half;
      const dy = ey - half;
      const distPx = Math.hypot(dx, dy);

      if (ent.kind === 'waypoint') {
        // Clamp active waypoint onto radar edge if out of range so navigation is always clear
        const drawX = distPx > maxDrawR ? half + (dx / distPx) * maxDrawR : ex;
        const drawY = distPx > maxDrawR ? half + (dy / distPx) * maxDrawR : ey;
        ctx.strokeStyle = ent.color ?? '#38bdf8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(drawX, drawY, 5.8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(drawX, drawY, 2.5, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      if (distPx > half + 6) continue;

      if (ent.kind === 'ramp') {
        ctx.fillStyle = 'rgba(168, 85, 247, 0.75)';
        ctx.fillRect(ex - 1.8, ey - 1.8, 3.6, 3.6);
      } else if (ent.kind === 'beacon') {
        ctx.fillStyle = ent.color ?? '#0ea5e9';
        ctx.beginPath();
        ctx.arc(ex, ey, 3.4, 0, Math.PI * 2);
        ctx.fill();
      } else if (ent.kind === 'rival') {
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(ex, ey, 3.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Player Directional Arrow (centered)
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(-playerHeading + Math.PI);
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.moveTo(0, -6.5);
    ctx.lineTo(4.6, 5.2);
    ctx.lineTo(0, 2.6);
    ctx.lineTo(-4.6, 5.2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.restore();

    // Crisp outer rim
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(half, half, half - 1.5, 0, Math.PI * 2);
    ctx.stroke();
  }, [playerX, playerZ, playerHeading, entities]);

  return (
    <canvas
      ref={canvasRef}
      width={126}
      height={126}
      className="h-[96px] w-[96px] rounded-full sm:h-[126px] sm:w-[126px]"
      aria-label="New York City radar minimap"
    />
  );
}
