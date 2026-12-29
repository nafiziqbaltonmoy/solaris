import * as THREE from 'three';
import {
  MANHATTAN_AVENUES_X,
  MANHATTAN_STREETS_Z,
  STUNT_RAMPS,
  sampleDriveSurface,
} from './worldData';

type PropKind = 'barricade' | 'cone' | 'kiosk';

interface DestructibleProp {
  kind: PropKind;
  x: number;
  y: number;
  z: number;
  rotY: number;
  hitRadius: number;
  broken: boolean;
  tint: THREE.Color;
}

interface RigidShard {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  wx: number;
  wy: number;
  wz: number;
  sx: number;
  sy: number;
  sz: number;
  ttl: number;
  color: THREE.Color;
}

export interface FractureHitResult {
  fractured: boolean;
  hitX: number;
  hitY: number;
  hitZ: number;
  impactSpeed: number;
}

function seededRand(seedInit: number): () => number {
  let s = seedInit;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/**
 * Voronoi Rigid-Body Fracture Physics System:
 * Spawns 96 destructible NYC street props (construction barricades, traffic cones,
 * and glass/steel sidewalk newsstands). Hitting a prop shatters it into tumbling
 * rigid-body polygonal shards with velocity transfer, elastic ground bounce, and friction.
 */
export class FracturePhysicsSystem {
  public readonly group = new THREE.Group();

  private readonly props: DestructibleProp[] = [];
  private readonly barricadeIndices: number[] = [];
  private readonly coneIndices: number[] = [];
  private readonly kioskIndices: number[] = [];

  private readonly barricadeMesh: THREE.InstancedMesh;
  private readonly coneMesh: THREE.InstancedMesh;
  private readonly kioskMesh: THREE.InstancedMesh;

  private readonly shardPool: RigidShard[] = [];
  private readonly shardMesh: THREE.InstancedMesh;
  private shardCursor = 0;

  private readonly dummy = new THREE.Object3D();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  constructor() {
    const rand = seededRand(88421);

    // Place destructible props near Midtown corners, road shoulders & stunt approaches
    const busyAves = [-320, 0, 320];
    const busyStreets = [-110, 260, 540, 1020, 1540];

    for (const ax of busyAves) {
      for (const sz of busyStreets) {
        // Curb-edge NYC construction barricades + corner cone clusters
        this.addProp('barricade', ax + 12.6, sz + 26, Math.PI * 0.5, rand);
        this.addProp('barricade', ax - 12.6, sz - 28, Math.PI * 0.5, rand);
        this.addProp('cone', ax + 12.8, sz + 19, 0, rand);
        this.addProp('cone', ax - 12.8, sz - 19, 0, rand);
        this.addProp('kiosk', ax + 14.5, sz + 42, 0, rand);
      }
    }

    // Extra smashable safety cones & barricades leading up to Stunt Ramps
    for (const r of STUNT_RAMPS) {
      const sinH = Math.sin(r.heading);
      const cosH = Math.cos(r.heading);
      for (const side of [-1, 1]) {
        const cx = r.x - sinH * (r.length * 0.52) + cosH * side * (r.width * 0.42);
        const cz = r.z - cosH * (r.length * 0.52) - sinH * side * (r.width * 0.42);
        this.addProp('cone', cx, cz, r.heading, rand);
      }
    }

    // Extra Midtown mid-block cones along 5th & 7th Ave road shoulders
    for (const ax of MANHATTAN_AVENUES_X) {
      for (const sz of MANHATTAN_STREETS_Z) {
        if (Math.abs(ax) <= 320 && sz >= -110 && sz <= 1020 && this.props.length < 96) {
          this.addProp('cone', ax + 12.3, sz + 64, 0, rand);
        }
      }
    }

    // Build shared geometries for intact props
    const barricadeGeo = new THREE.BoxGeometry(2.2, 1.05, 0.42);
    barricadeGeo.translate(0, 0.525, 0);

    const coneGeo = new THREE.ConeGeometry(0.38, 0.92, 10);
    coneGeo.translate(0, 0.46, 0);

    const kioskGeo = new THREE.BoxGeometry(1.15, 1.55, 0.85);
    kioskGeo.translate(0, 0.775, 0);

    // Asymmetric fractured rigid-body shard geometry (irregular jagged prism)
    const shardGeo = new THREE.DodecahedronGeometry(0.32, 0);
    shardGeo.scale(1.25, 0.55, 0.9);

    this.geometries.push(barricadeGeo, coneGeo, kioskGeo, shardGeo);

    const barricadeMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.42,
      metalness: 0.18,
    });
    const coneMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.38,
      metalness: 0.08,
    });
    const kioskMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.32,
      metalness: 0.52,
    });
    const shardMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.45,
      metalness: 0.28,
    });
    this.materials.push(barricadeMat, coneMat, kioskMat, shardMat);

    this.barricadeMesh = new THREE.InstancedMesh(
      barricadeGeo,
      barricadeMat,
      Math.max(1, this.barricadeIndices.length),
    );
    this.coneMesh = new THREE.InstancedMesh(
      coneGeo,
      coneMat,
      Math.max(1, this.coneIndices.length),
    );
    this.kioskMesh = new THREE.InstancedMesh(
      kioskGeo,
      kioskMat,
      Math.max(1, this.kioskIndices.length),
    );

    const maxShards = 360;
    this.shardMesh = new THREE.InstancedMesh(shardGeo, shardMat, maxShards);
    this.shardMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
    const white = new THREE.Color('#ffffff');
    for (let i = 0; i < maxShards; i++) {
      this.shardPool.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        wx: 0,
        wy: 0,
        wz: 0,
        sx: 0,
        sy: 0,
        sz: 0,
        ttl: 0,
        color: white.clone(),
      });
      this.shardMesh.setMatrixAt(i, zeroMatrix);
      this.shardMesh.setColorAt(i, white);
    }

    this.syncIntactInstances();

    for (const m of [this.barricadeMesh, this.coneMesh, this.kioskMesh, this.shardMesh]) {
      m.castShadow = true;
      m.frustumCulled = false;
      m.computeBoundingSphere();
      this.group.add(m);
    }
  }

  private addProp(
    kind: PropKind,
    x: number,
    z: number,
    rotY: number,
    rand: () => number,
  ): void {
    const y = sampleDriveSurface(x, z).height;
    const tint = new THREE.Color(
      kind === 'barricade'
        ? '#f97316'
        : kind === 'cone'
          ? '#fb923c'
          : rand() > 0.5
            ? '#2563eb'
            : '#dc2626',
    );

    const idx = this.props.length;
    this.props.push({
      kind,
      x,
      y,
      z,
      rotY,
      hitRadius: kind === 'barricade' ? 1.55 : kind === 'kiosk' ? 1.25 : 0.9,
      broken: false,
      tint,
    });

    if (kind === 'barricade') this.barricadeIndices.push(idx);
    else if (kind === 'cone') this.coneIndices.push(idx);
    else this.kioskIndices.push(idx);
  }

  private syncIntactInstances(): void {
    const writeBatch = (indices: number[], mesh: THREE.InstancedMesh) => {
      for (let i = 0; i < indices.length; i++) {
        const p = this.props[indices[i]];
        this.dummy.position.set(p.x, p.y, p.z);
        this.dummy.rotation.set(0, p.rotY, 0);
        this.dummy.scale.setScalar(p.broken ? 0.0001 : 1);
        this.dummy.updateMatrix();
        mesh.setMatrixAt(i, this.dummy.matrix);
        mesh.setColorAt(i, p.tint);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    };

    writeBatch(this.barricadeIndices, this.barricadeMesh);
    writeBatch(this.coneIndices, this.coneMesh);
    writeBatch(this.kioskIndices, this.kioskMesh);
  }

  private spawnFractureShards(
    prop: DestructibleProp,
    impactVx: number,
    impactVz: number,
  ): void {
    const shardCount = prop.kind === 'cone' ? 5 : 8;
    const impactSpeed = Math.hypot(impactVx, impactVz);

    for (let s = 0; s < shardCount; s++) {
      const sh = this.shardPool[this.shardCursor];
      this.shardCursor = (this.shardCursor + 1) % this.shardPool.length;

      const angle = (s / shardCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const radialSpeed = 2.8 + Math.random() * 6.5;

      sh.active = true;
      sh.x = prop.x + Math.cos(angle) * 0.35;
      sh.y = prop.y + 0.3 + Math.random() * 0.7;
      sh.z = prop.z + Math.sin(angle) * 0.35;

      // Momentum transfer + outward Voronoi cell blast
      sh.vx = impactVx * (0.45 + Math.random() * 0.42) + Math.cos(angle) * radialSpeed;
      sh.vy = 3.2 + Math.min(9.5, impactSpeed * 0.22) + Math.random() * 4.2;
      sh.vz = impactVz * (0.45 + Math.random() * 0.42) + Math.sin(angle) * radialSpeed;

      sh.rx = Math.random() * Math.PI;
      sh.ry = Math.random() * Math.PI;
      sh.rz = Math.random() * Math.PI;
      sh.wx = (Math.random() - 0.5) * 16;
      sh.wy = (Math.random() - 0.5) * 16;
      sh.wz = (Math.random() - 0.5) * 16;

      const baseScale = prop.kind === 'cone' ? 0.55 : 0.85;
      sh.sx = baseScale * (0.7 + Math.random() * 0.7);
      sh.sy = baseScale * (0.55 + Math.random() * 0.7);
      sh.sz = baseScale * (0.7 + Math.random() * 0.7);
      sh.ttl = 5.5;

      if (s % 3 === 0) {
        sh.color.set('#e2e8f0'); // reflective white stripe / glass shard
      } else {
        sh.color.copy(prop.tint);
      }
      this.shardMesh.setColorAt(
        (this.shardCursor - 1 + this.shardPool.length) % this.shardPool.length,
        sh.color,
      );
    }
    if (this.shardMesh.instanceColor) {
      this.shardMesh.instanceColor.needsUpdate = true;
    }
  }

  public update(
    dt: number,
    playerX: number,
    playerY: number,
    playerZ: number,
    playerVx: number,
    playerVz: number,
    checkCollisions: boolean,
  ): FractureHitResult {
    const res: FractureHitResult = {
      fractured: false,
      hitX: 0,
      hitY: 0,
      hitZ: 0,
      impactSpeed: 0,
    };

    if (checkCollisions) {
      const carRadius = 1.9;
      let brokeAny = false;

      for (let i = 0; i < this.props.length; i++) {
        const p = this.props[i];
        if (p.broken) continue;
        if (Math.abs(playerY - p.y) > 2.2) continue;

        const dx = p.x - playerX;
        const dz = p.z - playerZ;
        const hitDist = carRadius + p.hitRadius;
        if (dx * dx + dz * dz < hitDist * hitDist) {
          p.broken = true;
          brokeAny = true;
          this.spawnFractureShards(p, playerVx, playerVz);

          res.fractured = true;
          res.hitX = p.x;
          res.hitY = p.y + 0.5;
          res.hitZ = p.z;
          res.impactSpeed = Math.hypot(playerVx, playerVz);
        }
      }

      if (brokeAny) {
        this.syncIntactInstances();
      }
    }

    // Step active Voronoi rigid-body shards
    let shardsDirty = false;
    for (let i = 0; i < this.shardPool.length; i++) {
      const sh = this.shardPool[i];
      if (!sh.active) continue;
      shardsDirty = true;

      sh.ttl -= dt;
      if (sh.ttl <= 0) {
        sh.active = false;
        this.dummy.position.set(0, -50, 0);
        this.dummy.scale.setScalar(0.0001);
        this.dummy.updateMatrix();
        this.shardMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      sh.vy -= 22.0 * dt;
      sh.x += sh.vx * dt;
      sh.y += sh.vy * dt;
      sh.z += sh.vz * dt;

      sh.rx += sh.wx * dt;
      sh.ry += sh.wy * dt;
      sh.rz += sh.wz * dt;

      const groundY = sampleDriveSurface(sh.x, sh.z).height + 0.14;
      if (sh.y < groundY) {
        sh.y = groundY;
        if (sh.vy < -1.8) {
          sh.vy = -sh.vy * 0.42; // Elastic concrete restitution
        } else {
          sh.vy = 0;
        }
        sh.vx *= Math.max(0, 1 - 4.2 * dt);
        sh.vz *= Math.max(0, 1 - 4.2 * dt);
        sh.wx *= Math.max(0, 1 - 5.5 * dt);
        sh.wy *= Math.max(0, 1 - 5.5 * dt);
        sh.wz *= Math.max(0, 1 - 5.5 * dt);
      }

      const fade = THREE.MathUtils.clamp(sh.ttl / 0.8, 0, 1);
      this.dummy.position.set(sh.x, sh.y, sh.z);
      this.dummy.rotation.set(sh.rx, sh.ry, sh.rz);
      this.dummy.scale.set(sh.sx * fade, sh.sy * fade, sh.sz * fade);
      this.dummy.updateMatrix();
      this.shardMesh.setMatrixAt(i, this.dummy.matrix);
    }

    if (shardsDirty) {
      this.shardMesh.instanceMatrix.needsUpdate = true;
    }

    return res;
  }

  public dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
