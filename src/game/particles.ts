import * as THREE from 'three';

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  bounceFloorY: number;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
  color: THREE.Color;
}

/**
 * Zero-GC pooled particle system using InstancedMesh for:
 * - Tire drift smoke plumes
 * - Rain weather tire water spray
 * - Nitro cyan-amber exhaust embers
 * - Collision metal sparks with gravity & ground bounce
 * - Ambient Central Park / Midtown atmospheric motes & leaves
 */
export class PooledParticleSystem {
  public readonly mesh: THREE.InstancedMesh;
  private readonly slots: ParticleSlot[] = [];
  private readonly capacity: number;
  private cursor = 0;
  private readonly dummy = new THREE.Object3D();

  constructor(capacity = 520) {
    this.capacity = capacity;
    const geo = new THREE.DodecahedronGeometry(0.32, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });

    this.mesh = new THREE.InstancedMesh(geo, mat, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    const white = new THREE.Color(1, 1, 1);

    for (let i = 0; i < capacity; i++) {
      this.slots.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 0,
        bounceFloorY: -100,
        age: 0,
        maxAge: 0.5,
        startScale: 0.4,
        endScale: 1.5,
        color: white.clone(),
      });
      this.mesh.setMatrixAt(i, zeroMat);
      this.mesh.setColorAt(i, white);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  public spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    maxAge: number,
    startScale: number,
    endScale: number,
    r: number,
    g: number,
    b: number,
    gravity = 0,
    bounceFloorY = -100,
  ): void {
    const slot = this.slots[this.cursor];
    this.cursor = (this.cursor + 1) % this.capacity;

    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.gravity = gravity;
    slot.bounceFloorY = bounceFloorY;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.color.setRGB(r, g, b);
  }

  public spawnSparkBurst(x: number, y: number, z: number, count = 24): void {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 5 + Math.random() * 14;
      this.spawn(
        x,
        y + 0.55,
        z,
        Math.cos(ang) * spd,
        3.2 + Math.random() * 7.0,
        Math.sin(ang) * spd,
        0.35 + Math.random() * 0.3,
        0.38,
        0.04,
        1.0,
        0.74 + Math.random() * 0.25,
        0.18,
        -22,
        y + 0.05,
      );
    }
  }

  public spawnRainSpray(x: number, y: number, z: number, vx: number, vz: number): void {
    this.spawn(
      x + (Math.random() - 0.5) * 0.35,
      y + 0.14,
      z + (Math.random() - 0.5) * 0.35,
      -vx * 0.18 + (Math.random() - 0.5) * 2.2,
      1.6 + Math.random() * 1.4,
      -vz * 0.18 + (Math.random() - 0.5) * 2.2,
      0.32 + Math.random() * 0.18,
      0.28,
      1.35,
      0.78,
      0.86,
      0.95,
      -9.5,
      y,
    );
  }

  public spawnAmbientMote(px: number, py: number, pz: number, isRain: boolean): void {
    const rx = px + (Math.random() - 0.5) * 44;
    const rz = pz + (Math.random() - 0.5) * 44;
    const ry = py + 1.0 + Math.random() * 10;
    if (isRain) {
      // Mist puff rising near wet street level
      this.spawn(
        rx,
        py + 0.25,
        rz,
        (Math.random() - 0.5) * 1.2,
        0.45 + Math.random() * 0.4,
        (Math.random() - 0.5) * 1.2,
        0.9,
        0.4,
        1.4,
        0.72,
        0.8,
        0.9,
      );
    } else {
      // Warm sunlit pollen / golden city dust motes
      this.spawn(
        rx,
        ry,
        rz,
        (Math.random() - 0.5) * 1.1,
        0.15 + (Math.random() - 0.5) * 0.35,
        (Math.random() - 0.5) * 1.1,
        1.9 + Math.random() * 1.2,
        0.14,
        0.04,
        1.0,
        0.88,
        0.58,
      );
    }
  }

  public update(dt: number): void {
    let dirty = false;
    for (let i = 0; i < this.capacity; i++) {
      const s = this.slots[i];
      if (!s.active) continue;
      dirty = true;
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.active = false;
        this.dummy.position.set(0, -200, 0);
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      const t = s.age / s.maxAge;
      if (s.gravity !== 0) {
        s.vy += s.gravity * dt;
      }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      s.vx *= 0.96;
      s.vz *= 0.96;

      if (s.y < s.bounceFloorY && s.vy < 0) {
        s.y = s.bounceFloorY;
        s.vy = -s.vy * 0.45;
        s.vx *= 0.72;
        s.vz *= 0.72;
      }

      const scale = THREE.MathUtils.lerp(s.startScale, s.endScale, t) * (1 - t * 0.5);
      this.dummy.position.set(s.x, s.y, s.z);
      this.dummy.rotation.set(s.age * 2.4, s.age * 1.6, 0);
      this.dummy.scale.setScalar(Math.max(0.01, scale));
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, s.color);
    }

    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
