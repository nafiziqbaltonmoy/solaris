import * as THREE from 'three';
import type { ProceduralTexturePack } from './textures';
import type { PaintFinish, VehicleSpec } from './types';
import { createVolumetricFireMaterial } from './volumetricFire';

export interface VehicleRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  paintMaterial: THREE.MeshPhysicalMaterial;
  tailLightMat: THREE.MeshStandardMaterial;
  headLightMat: THREE.MeshStandardMaterial;
  headLightBeams: THREE.Mesh[];
  nitroFlames: THREE.Mesh[];
  frontWheelPivots: THREE.Group[];
  wheelMeshes: THREE.Object3D[];
  contactShadow: THREE.Mesh;
  applyPaint: (paint: PaintFinish) => void;
  updateVisuals: (opts: {
    dt: number;
    speedMs: number;
    steerAngle: number;
    isBraking: boolean;
    isNitro: boolean;
    pitchRad: number;
    rollRad: number;
    isNight: boolean;
    heightAboveGround: number;
  }) => void;
}

/**
 * Builds an authentic multi-part 1969 Mustang Fastback Restomod procedural 3D vehicle
 * matching the classic long-hood shark-nose fascia, recessed black mesh grille with quad
 * headlamps, chrome front/rear bumpers, carbon chin splitter, chrome window trim,
 * quarter-panel side scoops, subtle ducktail spoiler, and deep-dish Y-mesh silver wheels.
 */
export function buildVehicleRig(
  spec: VehicleSpec,
  paint: PaintFinish,
  textures: ProceduralTexturePack,
): VehicleRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const isBaja = spec.silhouette === 'baja';
  const isHyper = spec.silhouette === 'hyper';
  const isDrift = spec.silhouette === 'drift';

  const bodyLen = 4.78;
  const bodyWidth = isHyper || isDrift ? 2.12 : 2.02;
  const rideHeight = isBaja ? 0.36 : 0.21;
  const wheelRadius = isBaja ? 0.49 : 0.41;
  const wheelWidth = isBaja ? 0.36 : 0.31;

  // Glossy Clearcoat Automotive Paint
  const paintMaterial = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(paint.hex),
    metalness: paint.metalness,
    roughness: Math.max(0.12, paint.roughness * 0.8),
    clearcoat: paint.clearcoat,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.85,
  });

  // Authentic 2x2 Twill Carbon Fiber Weave (Front Chin Splitter / Aero Trim)
  const carbonMat = new THREE.MeshPhysicalMaterial({
    map: textures.carbonMap,
    normalMap: textures.carbonNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.32,
    metalness: 0.25,
    clearcoat: 0.8,
    clearcoatRoughness: 0.12,
  });

  // Satin Matte Black Honeycomb Grille & Rear Tail Panel
  const matteBlackMat = new THREE.MeshStandardMaterial({
    color: '#11141a',
    roughness: 0.72,
    metalness: 0.28,
  });

  // Deep Dark Underbody / Wheel Well Liner
  const underbodyMat = new THREE.MeshStandardMaterial({
    color: '#090b10',
    roughness: 0.9,
    metalness: 0.1,
  });

  // Mirror-Polished Chrome (Bumpers, Grille Surround, Window Trim, Wheel Barrels)
  const chromeMat = new THREE.MeshStandardMaterial({
    color: '#eef4fa',
    metalness: 0.98,
    roughness: 0.09,
    envMapIntensity: 2.0,
  });

  // Brushed Silver Alloy (Y-Mesh Wheel Spokes)
  const alloyMat = new THREE.MeshStandardMaterial({
    color: '#d8e0ea',
    metalness: 0.92,
    roughness: 0.16,
    envMapIntensity: 1.75,
  });

  // Lightly Smoked Automotive Glass (shows dark interior seats inside!)
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: '#141e2e',
    metalness: 0.12,
    roughness: 0.04,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    transparent: true,
    opacity: 0.74,
    envMapIntensity: 2.3,
  });

  // Leather Interior Trim
  const interiorMat = new THREE.MeshStandardMaterial({
    color: '#1b1f28',
    roughness: 0.76,
    metalness: 0.08,
  });

  // Drilled Steel Brake Rotor Disc
  const rotorMat = new THREE.MeshStandardMaterial({
    color: '#9aa3af',
    metalness: 0.9,
    roughness: 0.26,
  });

  // Sculpted Radial Tire Rubber
  const tireMat = new THREE.MeshStandardMaterial({
    color: '#161920',
    normalMap: textures.tireNormal,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughness: 0.85,
    metalness: 0.05,
  });

  // Performance Red Brake Caliper
  const caliperMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(paint.accentHex),
    roughness: 0.25,
    metalness: 0.65,
  });

  const applyLensSubsurface = (
    mat: THREE.MeshStandardMaterial,
    scatterHex: string,
    cacheKey: string,
  ) => {
    const scatterCol = new THREE.Color(scatterHex);
    mat.customProgramCacheKey = () => `lens_sss_${cacheKey}`;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uLensScatter = { value: scatterCol };
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec3 vLensWp;
           varying vec3 vLensWn;`,
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
           vLensWp = (modelMatrix * vec4(transformed, 1.0)).xyz;
           vLensWn = normalize(mat3(modelMatrix) * objectNormal);`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform vec3 uLensScatter;
           varying vec3 vLensWp;
           varying vec3 vLensWn;`,
        )
        .replace(
          '#include <opaque_fragment>',
          `vec3 lv = normalize(cameraPosition - vLensWp);
           float edgeRim = pow(1.0 - max(dot(normalize(vLensWn), lv), 0.0), 2.4);
           outgoingLight += uLensScatter * (0.28 + edgeRim * 0.85);
           #include <opaque_fragment>`,
        );
    };
  };

  const headLightMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: '#f0f9ff',
    emissiveIntensity: 1.9,
    roughness: 0.06,
  });
  applyLensSubsurface(headLightMat, '#cfefff', 'head');

  const tailLightMat = new THREE.MeshStandardMaterial({
    color: '#7f1d1d',
    emissive: '#ef4444',
    emissiveIntensity: 1.5,
    roughness: 0.14,
  });
  applyLensSubsurface(tailLightMat, '#ff3b1f', 'tail');

  const hl = bodyLen * 0.5; // 2.39m half-length (+Z is forward)

  // =========================================================================
  // 1. PRIMARY SILHOUETTE: 1969 MUSTANG FASTBACK EXTRUDED BODY SHELL
  //    In ExtrudeGeometry before rotateY(-PI/2): +X maps to +Z (Front), -X to -Z (Rear)
  // =========================================================================
  const profile = new THREE.Shape();
  profile.moveTo(-hl + 0.06, 0.16);       // Lower rear valance
  profile.lineTo(hl - 0.18, 0.14);        // Lower front chin above splitter
  profile.lineTo(hl - 0.12, 0.44);        // Recessed front grille fascia
  profile.lineTo(hl, 0.72);               // Iconic 1969 forward-raked shark nose brow
  profile.lineTo(hl - 0.55, 0.79);        // Long sculpted hood crown
  profile.lineTo(0.62, 0.83);             // Cowl / windshield base
  profile.lineTo(0.05, 1.26);             // Raked A-pillar to front roof header
  profile.lineTo(-0.72, 1.25);            // Coupe roof peak
  profile.lineTo(-hl + 0.26, 0.86);       // Iconic sweeping Fastback rear glass line
  profile.lineTo(-hl + 0.02, 0.90);       // Subtle integrated upturned ducktail lip!
  profile.lineTo(-hl, 0.80);              // Top edge of rear tail panel
  profile.lineTo(-hl + 0.06, 0.46);       // Recessed rear bumper shelf
  profile.closePath();

  const extrudeWidth = bodyWidth * 0.76;
  const chassisGeo = new THREE.ExtrudeGeometry(profile, {
    depth: extrudeWidth,
    bevelEnabled: true,
    bevelThickness: 0.16,
    bevelSize: 0.07,
    bevelSegments: 4,
    curveSegments: 12,
  });
  chassisGeo.translate(0, 0, -extrudeWidth * 0.5);
  chassisGeo.rotateY(-Math.PI / 2);

  const chassisMesh = new THREE.Mesh(chassisGeo, paintMaterial);
  chassisMesh.position.y = rideHeight;
  chassisMesh.castShadow = true;
  chassisMesh.receiveShadow = true;
  bodyPivot.add(chassisMesh);

  // Dark underbody floorpan & wheelhouse liner so looking low never reveals gaps
  const underpan = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth * 0.84, 0.24, bodyLen * 0.92),
    underbodyMat,
  );
  underpan.position.set(0, rideHeight + 0.24, 0);
  bodyPivot.add(underpan);

  // =========================================================================
  // 2. MUSCULAR FENDER HAUNCHES, HOOD BULGE, SIDE SCOOPS & ROCKERS
  // =========================================================================
  // Front muscular fender shoulders (left & right)
  const frontFenderGeo = new THREE.BoxGeometry(0.32, 0.56, 1.56);
  const frontFenderL = new THREE.Mesh(frontFenderGeo, paintMaterial);
  frontFenderL.position.set(-bodyWidth * 0.42, rideHeight + 0.52, hl - 0.82);
  frontFenderL.castShadow = true;
  const frontFenderR = frontFenderL.clone();
  frontFenderR.position.x = bodyWidth * 0.42;

  // Rear hip-line haunches flaring smoothly into the fastback quarters
  const rearFenderGeo = new THREE.BoxGeometry(isDrift ? 0.42 : 0.34, 0.62, 1.72);
  const rearFenderL = new THREE.Mesh(rearFenderGeo, paintMaterial);
  rearFenderL.position.set(-bodyWidth * 0.425, rideHeight + 0.56, -hl + 0.94);
  rearFenderL.castShadow = true;
  const rearFenderR = rearFenderL.clone();
  rearFenderR.position.x = bodyWidth * 0.425;

  // Sculpted lower rocker door panels (between front & rear wheel arches)
  const rockerGeo = new THREE.BoxGeometry(bodyWidth * 0.96, 0.46, 1.58);
  const rockerBody = new THREE.Mesh(rockerGeo, paintMaterial);
  rockerBody.position.set(0, rideHeight + 0.44, 0.04);
  rockerBody.castShadow = true;

  // Subtle raised muscle hood power dome
  const hoodBulge = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth * 0.46, 0.065, 1.48),
    paintMaterial,
  );
  hoodBulge.position.set(0, rideHeight + 0.86, 1.42);
  hoodBulge.rotation.x = 0.038;

  // Iconic 1969 Mustang Quarter-Panel Side Air Scoops + Fastback C-Pillar Louvers + Hard-Surface Trim
  const scoopHousingGeo = new THREE.BoxGeometry(0.10, 0.25, 0.48);
  const scoopVentGeo = new THREE.BoxGeometry(0.06, 0.19, 0.16);
  const louverBackingGeo = new THREE.BoxGeometry(0.045, 0.28, 0.44);
  const louverSlatGeo = new THREE.BoxGeometry(0.065, 0.042, 0.36);
  const sillPlateGeo = new THREE.BoxGeometry(0.045, 0.048, 1.56);

  for (const side of [-1, 1]) {
    const housing = new THREE.Mesh(scoopHousingGeo, paintMaterial);
    housing.position.set(side * (bodyWidth * 0.485), rideHeight + 0.68, -0.96);
    const vent = new THREE.Mesh(scoopVentGeo, matteBlackMat);
    vent.position.set(side * (bodyWidth * 0.505), rideHeight + 0.68, -0.78);
    bodyPivot.add(housing, vent);

    // 1969 Fastback C-Pillar Triple Slatted Quarter Louvers
    const louverBack = new THREE.Mesh(louverBackingGeo, matteBlackMat);
    louverBack.position.set(side * (bodyWidth * 0.382), rideHeight + 1.07, -1.06);
    louverBack.rotation.x = 0.35;
    louverBack.rotation.z = side * -0.18;
    bodyPivot.add(louverBack);

    for (let lv = 0; lv < 3; lv++) {
      const slat = new THREE.Mesh(louverSlatGeo, paintMaterial);
      slat.position.set(
        side * (bodyWidth * 0.394),
        rideHeight + 1.13 - lv * 0.065,
        -0.96 - lv * 0.10,
      );
      slat.rotation.x = 0.52;
      slat.rotation.z = side * -0.18;
      bodyPivot.add(slat);
    }

    // Brushed Chrome Lower Rocker Sill Trim Plate
    const sillPlate = new THREE.Mesh(sillPlateGeo, chromeMat);
    sillPlate.position.set(side * (bodyWidth * 0.482), rideHeight + 0.225, 0.04);
    bodyPivot.add(sillPlate);

    // Chrome Door Handle
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.038, 0.22), chromeMat);
    handle.position.set(side * (bodyWidth * 0.50), rideHeight + 0.78, -0.44);
    bodyPivot.add(handle);

    // Body-colored aerodynamic restomod side mirror
    const mirrorStem = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.055, 0.09), paintMaterial);
    mirrorStem.position.set(side * (bodyWidth * 0.48), rideHeight + 0.90, 0.36);
    const mirrorCap = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.11, 0.16), paintMaterial);
    mirrorCap.position.set(side * (bodyWidth * 0.54), rideHeight + 0.93, 0.34);
    mirrorCap.castShadow = true;
    bodyPivot.add(mirrorStem, mirrorCap);
  }

  // Twin Recessed Carbon Hood Louver Heat Extractors + Brushed Billet Hood Pins
  const extractorFrameGeo = new THREE.BoxGeometry(0.26, 0.03, 0.46);
  const extractorSlatGeo = new THREE.BoxGeometry(0.22, 0.022, 0.055);
  const hoodPinPlateGeo = new THREE.CylinderGeometry(0.038, 0.042, 0.016, 12);
  const hoodPinPostGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.032, 8);
  for (const side of [-1, 1]) {
    const extFrame = new THREE.Mesh(extractorFrameGeo, carbonMat);
    extFrame.position.set(side * 0.44, rideHeight + 0.855, 1.38);
    extFrame.rotation.x = 0.045;
    bodyPivot.add(extFrame);

    for (let s = 0; s < 4; s++) {
      const slat = new THREE.Mesh(extractorSlatGeo, matteBlackMat);
      slat.position.set(side * 0.44, rideHeight + 0.868, 1.24 + s * 0.09);
      slat.rotation.x = -0.28;
      bodyPivot.add(slat);
    }

    const pinPlate = new THREE.Mesh(hoodPinPlateGeo, chromeMat);
    pinPlate.position.set(side * 0.56, rideHeight + 0.79, hl - 0.34);
    pinPlate.rotation.x = 0.12;
    const pinPost = new THREE.Mesh(hoodPinPostGeo, alloyMat);
    pinPost.position.set(side * 0.56, rideHeight + 0.805, hl - 0.34);
    bodyPivot.add(pinPlate, pinPost);
  }

  bodyPivot.add(frontFenderL, frontFenderR, rearFenderL, rearFenderR, rockerBody, hoodBulge);

  // =========================================================================
  // 3. CABIN GLASS, CHROME WINDOW TRIM & VISIBLE BUCKET SEAT INTERIOR
  // =========================================================================
  // Dark cockpit tub + 2 bucket seats + steering wheel visible through clear windshield
  const dash = new THREE.Mesh(new THREE.BoxGeometry(bodyWidth * 0.68, 0.26, 0.44), interiorMat);
  dash.position.set(0, rideHeight + 0.88, 0.46);
  const wheelRim = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.025, 8, 18), interiorMat);
  wheelRim.position.set(0.32, rideHeight + 0.98, 0.32);
  wheelRim.rotation.x = 0.35;
  const seatGeo = new THREE.BoxGeometry(0.46, 0.48, 0.38);
  const seatL = new THREE.Mesh(seatGeo, interiorMat);
  seatL.position.set(-0.33, rideHeight + 0.96, -0.32);
  seatL.rotation.x = -0.18;
  const seatR = seatL.clone();
  seatR.position.x = 0.33;
  bodyPivot.add(dash, wheelRim, seatL, seatR);

  // Slanted Windshield & Fastback Glass Shell
  const windshield = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth * 0.66, 0.04, 0.78),
    glassMat,
  );
  windshield.position.set(0, rideHeight + 1.07, 0.33);
  windshield.rotation.x = -0.64;

  const rearFastbackGlass = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth * 0.65, 0.04, 1.32),
    glassMat,
  );
  rearFastbackGlass.position.set(0, rideHeight + 1.08, -1.25);
  rearFastbackGlass.rotation.x = 0.33;

  // Side windows + bright Chrome Window Surround Trim
  const sideWinGeo = new THREE.BoxGeometry(bodyWidth * 0.68, 0.36, 1.24);
  const sideWindows = new THREE.Mesh(sideWinGeo, glassMat);
  sideWindows.position.set(0, rideHeight + 1.06, -0.36);

  const trimFrontHeader = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth * 0.70, 0.032, 0.055),
    chromeMat,
  );
  trimFrontHeader.position.set(0, rideHeight + 1.28, 0.04);

  const pillarGeo = new THREE.BoxGeometry(0.04, 0.04, 0.80);
  for (const side of [-1, 1]) {
    const aPillar = new THREE.Mesh(pillarGeo, chromeMat);
    aPillar.position.set(side * bodyWidth * 0.34, rideHeight + 1.07, 0.33);
    aPillar.rotation.x = -0.64;

    const roofRail = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.035, 1.02), chromeMat);
    roofRail.position.set(side * bodyWidth * 0.345, rideHeight + 1.26, -0.44);

    // Quarter window chrome edge
    const qWindowChrome = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.035, 0.56), chromeMat);
    qWindowChrome.position.set(side * bodyWidth * 0.365, rideHeight + 1.08, -0.78);
    qWindowChrome.rotation.x = 0.48;

    // Chrome window beltline sill
    const beltSill = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.025, 1.22), chromeMat);
    beltSill.position.set(side * bodyWidth * 0.375, rideHeight + 0.89, -0.34);

    bodyPivot.add(aPillar, roofRail, qWindowChrome, beltSill);
  }
  bodyPivot.add(windshield, rearFastbackGlass, sideWindows, trimFrontHeader);

  // =========================================================================
  // 4. FRONT END: RECESSED BLACK GRILLE, CHROME SURROUND, QUAD ROUND HEADLIGHTS,
  //    CHROME FRONT BUMPER & CARBON FIBER CHIN SPLITTER
  // =========================================================================
  // Recessed black mesh grille
  const grilleMesh = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth * 0.72, 0.25, 0.14),
    matteBlackMat,
  );
  grilleMesh.position.set(0, rideHeight + 0.54, hl - 0.14);

  // Bright chrome outer grille surround frame (top, bottom, left, right rails)
  const grilleFrameTop = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth * 0.76, 0.032, 0.08),
    chromeMat,
  );
  grilleFrameTop.position.set(0, rideHeight + 0.675, hl - 0.08);
  const grilleFrameBot = grilleFrameTop.clone();
  grilleFrameBot.position.y = rideHeight + 0.405;

  const grilleSideGeo = new THREE.BoxGeometry(0.035, 0.29, 0.08);
  const grilleFrameL = new THREE.Mesh(grilleSideGeo, chromeMat);
  grilleFrameL.position.set(-bodyWidth * 0.37, rideHeight + 0.54, hl - 0.08);
  const grilleFrameR = grilleFrameL.clone();
  grilleFrameR.position.x = bodyWidth * 0.37;

  // Horizontal Machined Chrome Billet Grille Bars + Center Mustang Corral Frame
  const billetBarGeo = new THREE.BoxGeometry(bodyWidth * 0.70, 0.016, 0.05);
  for (let b = -1; b <= 1; b++) {
    const bar = new THREE.Mesh(billetBarGeo, alloyMat);
    bar.position.set(0, rideHeight + 0.54 + b * 0.068, hl - 0.075);
    bodyPivot.add(bar);
  }
  const corralRing = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.014, 8, 18), chromeMat);
  corralRing.scale.set(1.25, 0.85, 1);
  corralRing.position.set(0, rideHeight + 0.54, hl - 0.05);
  const ponyEmblem = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.035, 0.02), chromeMat);
  ponyEmblem.position.set(0, rideHeight + 0.54, hl - 0.045);
  bodyPivot.add(corralRing, ponyEmblem);

  // Quad Round Headlights: 2 Inner Recessed + 2 Outer Fender-Edge Lamps
  const innerLampGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.08, 16);
  innerLampGeo.rotateX(Math.PI / 2);
  const outerLampGeo = new THREE.CylinderGeometry(0.095, 0.095, 0.10, 16);
  outerLampGeo.rotateX(Math.PI / 2);
  const outerBezelGeo = new THREE.CylinderGeometry(0.115, 0.115, 0.09, 16);
  outerBezelGeo.rotateX(Math.PI / 2);

  for (const side of [-1, 1]) {
    const innerLamp = new THREE.Mesh(innerLampGeo, headLightMat);
    innerLamp.position.set(side * (bodyWidth * 0.25), rideHeight + 0.54, hl - 0.08);

    const outerBezel = new THREE.Mesh(outerBezelGeo, chromeMat);
    outerBezel.position.set(side * (bodyWidth * 0.42), rideHeight + 0.54, hl - 0.09);
    const outerLamp = new THREE.Mesh(outerLampGeo, headLightMat);
    outerLamp.position.set(side * (bodyWidth * 0.42), rideHeight + 0.54, hl - 0.065);

    bodyPivot.add(innerLamp, outerBezel, outerLamp);
  }

  // Wrap-around Gleaming Chrome Front Bumper Blade
  const frontBumperMain = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth * 0.99, 0.095, 0.14),
    chromeMat,
  );
  frontBumperMain.position.set(0, rideHeight + 0.33, hl - 0.02);
  const frontBumperWingGeo = new THREE.BoxGeometry(0.08, 0.095, 0.36);
  const fbWingL = new THREE.Mesh(frontBumperWingGeo, chromeMat);
  fbWingL.position.set(-bodyWidth * 0.49, rideHeight + 0.33, hl - 0.16);
  const fbWingR = fbWingL.clone();
  fbWingR.position.x = bodyWidth * 0.49;

  // Lower body-color front valance behind splitter
  const frontValance = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth * 0.88, 0.14, 0.20),
    paintMaterial,
  );
  frontValance.position.set(0, rideHeight + 0.21, hl - 0.12);

  // Aggressive 2x2 Twill Carbon Fiber Front Chin Splitter + Side Fins
  const carbonSplitter = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth * 0.96, 0.055, 0.46),
    carbonMat,
  );
  carbonSplitter.position.set(0, rideHeight + 0.10, hl + 0.02);
  carbonSplitter.rotation.x = 0.04;
  const splitterFinGeo = new THREE.BoxGeometry(0.05, 0.12, 0.42);
  const sFinL = new THREE.Mesh(splitterFinGeo, carbonMat);
  sFinL.position.set(-bodyWidth * 0.47, rideHeight + 0.13, hl + 0.01);
  const sFinR = sFinL.clone();
  sFinR.position.x = bodyWidth * 0.47;

  bodyPivot.add(
    grilleMesh,
    grilleFrameTop,
    grilleFrameBot,
    grilleFrameL,
    grilleFrameR,
    frontBumperMain,
    fbWingL,
    fbWingR,
    frontValance,
    carbonSplitter,
    sFinL,
    sFinR,
  );

  // Volumetric Headlight Beams for Night/Rain Driving
  const beamGeo = new THREE.ConeGeometry(2.4, 15, 12, 1, true);
  beamGeo.rotateX(-Math.PI / 2);
  beamGeo.translate(0, 0, 7.6);
  const beamMat = new THREE.MeshBasicMaterial({
    color: '#f0f9ff',
    transparent: true,
    opacity: 0.08,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const beamL = new THREE.Mesh(beamGeo, beamMat);
  beamL.position.set(-bodyWidth * 0.34, rideHeight + 0.52, hl - 0.04);
  beamL.rotation.x = 0.05;
  const beamR = beamL.clone();
  beamR.position.x = bodyWidth * 0.34;
  const headLightBeams = [beamL, beamR];
  bodyPivot.add(beamL, beamR);

  // =========================================================================
  // 5. REAR END: BLACK TAIL PANEL, TRI-BAR TAILLIGHTS, CHROME BUMPER, SIDE EXHAUST
  // =========================================================================
  const rearPanel = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth * 0.86, 0.28, 0.10),
    matteBlackMat,
  );
  rearPanel.position.set(0, rideHeight + 0.64, -hl + 0.02);

  // Iconic Mustang Triple Vertical Taillight Bars (3 per side)
  const barGeo = new THREE.BoxGeometry(0.11, 0.20, 0.06);
  for (const side of [-1, 1]) {
    for (let b = 0; b < 3; b++) {
      const bar = new THREE.Mesh(barGeo, tailLightMat);
      bar.position.set(
        side * (bodyWidth * 0.22 + b * 0.155),
        rideHeight + 0.64,
        -hl - 0.02,
      );
      bodyPivot.add(bar);
    }
  }

  // Center Mustang chrome gas cap emblem & rear license plate
  const fuelCap = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.05, 16), chromeMat);
  fuelCap.rotation.x = Math.PI / 2;
  fuelCap.position.set(0, rideHeight + 0.64, -hl - 0.02);

  const plate = new THREE.Mesh(
    new THREE.BoxGeometry(0.46, 0.16, 0.03),
    new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.35 }),
  );
  plate.position.set(0, rideHeight + 0.38, -hl - 0.01);

  // Wrap-around Chrome Rear Bumper
  const rearBumper = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth * 0.99, 0.11, 0.14),
    chromeMat,
  );
  rearBumper.position.set(0, rideHeight + 0.38, -hl - 0.03);

  // Integrated Subtle Ducktail Spoiler (or Track Wing on Mach-X / Lightbar on Safari)
  const ducktail = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth * 0.88, 0.08, 0.22),
    paintMaterial,
  );
  ducktail.position.set(0, rideHeight + 0.92, -hl + 0.10);
  ducktail.rotation.x = -0.34;
  bodyPivot.add(rearPanel, fuelCap, plate, rearBumper, ducktail);

  if (isHyper || isDrift) {
    const wingBlade = new THREE.Mesh(new THREE.BoxGeometry(bodyWidth * 1.06, 0.065, 0.34), carbonMat);
    wingBlade.position.set(0, rideHeight + 1.18, -hl + 0.16);
    wingBlade.rotation.x = 0.1;
    const strutGeo = new THREE.BoxGeometry(0.06, 0.34, 0.20);
    const sL = new THREE.Mesh(strutGeo, carbonMat);
    sL.position.set(-bodyWidth * 0.28, rideHeight + 1.01, -hl + 0.18);
    const sR = sL.clone();
    sR.position.x = bodyWidth * 0.28;
    bodyPivot.add(wingBlade, sL, sR);
  } else if (isBaja) {
    const rack = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.07, 0.95), carbonMat);
    rack.position.set(0, rideHeight + 1.32, -0.36);
    const lightBar = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.11, 0.12), headLightMat);
    lightBar.position.set(0, rideHeight + 1.36, 0.12);
    bodyPivot.add(rack, lightBar);
  }

  // Lower Side-Exit Exhaust Pipes ahead of rear wheels + Rear Aero Diffuser Strakes + Quad Tips
  const sidePipeGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.52, 10);
  sidePipeGeo.rotateX(Math.PI / 2);
  for (const side of [-1, 1]) {
    const sidePipe = new THREE.Mesh(sidePipeGeo, matteBlackMat);
    sidePipe.position.set(side * (bodyWidth * 0.45), rideHeight + 0.12, -0.78);
    bodyPivot.add(sidePipe);
  }

  // Carbon Fiber Rear Lower Valence + 4 Vertical Aero Diffuser Strakes
  const rearDiffuserTray = new THREE.Mesh(
    new THREE.BoxGeometry(bodyWidth * 0.82, 0.05, 0.32),
    carbonMat,
  );
  rearDiffuserTray.position.set(0, rideHeight + 0.15, -hl + 0.12);
  bodyPivot.add(rearDiffuserTray);

  const strakeGeo = new THREE.BoxGeometry(0.028, 0.13, 0.34);
  for (const sx of [-0.34, -0.12, 0.12, 0.34]) {
    const strake = new THREE.Mesh(strakeGeo, carbonMat);
    strake.position.set(sx, rideHeight + 0.12, -hl + 0.11);
    strake.rotation.x = 0.18;
    bodyPivot.add(strake);
  }

  const exhaustGeo = new THREE.CylinderGeometry(0.072, 0.08, 0.26, 12);
  exhaustGeo.rotateX(Math.PI / 2);
  const exhaustBoreGeo = new THREE.CylinderGeometry(0.054, 0.054, 0.27, 10);
  exhaustBoreGeo.rotateX(Math.PI / 2);
  const flameGeo = new THREE.ConeGeometry(0.18, 1.55, 14, 6, true);
  flameGeo.rotateX(-Math.PI / 2);
  flameGeo.translate(0, 0, -0.78);
  const nitroTimeUniform = { value: 0 };
  const flameMat = createVolumetricFireMaterial('nitro', nitroTimeUniform);

  const nitroFlames: THREE.Mesh[] = [];
  for (const ex of [-0.54, 0.54]) {
    const tip = new THREE.Mesh(exhaustGeo, chromeMat);
    tip.position.set(ex, rideHeight + 0.19, -hl - 0.04);
    const bore = new THREE.Mesh(exhaustBoreGeo, underbodyMat);
    bore.position.set(ex, rideHeight + 0.19, -hl - 0.045);
    bodyPivot.add(tip, bore);

    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.set(ex, rideHeight + 0.19, -hl - 0.12);
    flame.visible = false;
    bodyPivot.add(flame);
    nitroFlames.push(flame);
  }

  // =========================================================================
  // 6. DEEP-DISH CHROME MULTI-SPOKE Y-MESH ALLOY WHEELS + DRILLED ROTORS + RED CALIPERS
  // =========================================================================
  const frontWheelPivots: THREE.Group[] = [];
  const wheelMeshes: THREE.Object3D[] = [];
  const wheelPositions: Array<{ x: number; z: number; isFront: boolean }> = [
    { x: -bodyWidth * 0.47, z: 1.44, isFront: true },
    { x: bodyWidth * 0.47, z: 1.44, isFront: true },
    { x: -bodyWidth * 0.49, z: -1.42, isFront: false },
    { x: bodyWidth * 0.49, z: -1.42, isFront: false },
  ];

  const tireGeo = new THREE.CylinderGeometry(wheelRadius, wheelRadius, wheelWidth, 26);
  tireGeo.rotateZ(Math.PI / 2);

  // Outer deep-dish polished lip torus
  const barrelLipGeo = new THREE.TorusGeometry(wheelRadius * 0.72, 0.036, 10, 26);
  barrelLipGeo.rotateY(Math.PI / 2);

  const innerBarrelGeo = new THREE.CylinderGeometry(
    wheelRadius * 0.72,
    wheelRadius * 0.72,
    wheelWidth * 0.88,
    22,
    1,
    true,
  );
  innerBarrelGeo.rotateZ(Math.PI / 2);

  const hubGeo = new THREE.CylinderGeometry(0.085, 0.095, 0.09, 14);
  hubGeo.rotateZ(Math.PI / 2);

  const rotorGeo = new THREE.CylinderGeometry(
    wheelRadius * 0.57,
    wheelRadius * 0.57,
    0.045,
    18,
  );
  rotorGeo.rotateZ(Math.PI / 2);
  const caliperGeo = new THREE.BoxGeometry(0.11, wheelRadius * 0.46, 0.17);

  // 7 pairs of slender angled Y-mesh spokes + machined 5-lug hardware + suspension wishbone
  const ySpokeGeo = new THREE.BoxGeometry(0.038, wheelRadius * 0.66, 0.026);
  ySpokeGeo.translate(0, wheelRadius * 0.34, 0);
  const lugNutGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.035, 6);
  lugNutGeo.rotateZ(Math.PI / 2);
  const rotorBellGeo = new THREE.CylinderGeometry(0.135, 0.145, 0.07, 14);
  rotorBellGeo.rotateZ(Math.PI / 2);
  const controlArmGeo = new THREE.BoxGeometry(0.32, 0.038, 0.09);

  for (const wp of wheelPositions) {
    const pivot = new THREE.Group();
    pivot.position.set(wp.x, wheelRadius, wp.z);
    const outSign = wp.x < 0 ? -1 : 1;

    // Non-spinning brake rotor, dark anodized rotor hat, performance caliper & control arm
    const rotor = new THREE.Mesh(rotorGeo, rotorMat);
    const rotorBell = new THREE.Mesh(rotorBellGeo, matteBlackMat);
    rotorBell.position.x = outSign * 0.025;
    const caliper = new THREE.Mesh(caliperGeo, caliperMat);
    caliper.position.set(outSign * 0.03, 0.06, -0.14);
    const controlArm = new THREE.Mesh(controlArmGeo, matteBlackMat);
    controlArm.position.set(-outSign * 0.16, -0.02, 0);
    pivot.add(rotor, rotorBell, caliper, controlArm);

    const spinGroup = new THREE.Group();
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.castShadow = true;

    const innerBarrel = new THREE.Mesh(innerBarrelGeo, chromeMat);
    const outerLip = new THREE.Mesh(barrelLipGeo, chromeMat);
    outerLip.position.x = outSign * (wheelWidth * 0.44);

    const centerHub = new THREE.Mesh(hubGeo, alloyMat);
    centerHub.position.x = outSign * (wheelWidth * 0.16);
    spinGroup.add(tire, innerBarrel, outerLip, centerHub);

    // 5-Lug Forged Wheel Nuts around center cap
    for (let ln = 0; ln < 5; ln++) {
      const a = (ln / 5) * Math.PI * 2;
      const lug = new THREE.Mesh(lugNutGeo, chromeMat);
      lug.position.set(
        outSign * (wheelWidth * 0.25),
        Math.cos(a) * 0.065,
        Math.sin(a) * 0.065,
      );
      spinGroup.add(lug);
    }

    // Build 7-split Y-mesh spokes around the wheel face
    const numY = 7;
    for (let s = 0; s < numY; s++) {
      const baseAngle = (s / numY) * Math.PI * 2;
      for (const branch of [-1, 1]) {
        const spoke = new THREE.Mesh(ySpokeGeo, alloyMat);
        spoke.position.x = outSign * (wheelWidth * 0.25);
        spoke.rotation.x = baseAngle + branch * 0.14;
        spinGroup.add(spoke);
      }
    }

    pivot.add(spinGroup);
    root.add(pivot);
    wheelMeshes.push(spinGroup);
    if (wp.isFront) frontWheelPivots.push(pivot);
  }

  // =========================================================================
  // 7. GROUNDED SOFT RADIAL CONTACT SHADOW PLANE
  // =========================================================================
  const shadowGeo = new THREE.PlaneGeometry(bodyWidth * 1.54, bodyLen * 1.24);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadow,
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.position.y = 0.05;
  root.add(contactShadow);

  const applyPaint = (nextPaint: PaintFinish) => {
    paintMaterial.color.set(nextPaint.hex);
    paintMaterial.metalness = nextPaint.metalness;
    paintMaterial.roughness = Math.max(0.12, nextPaint.roughness * 0.8);
    paintMaterial.clearcoat = nextPaint.clearcoat;
    caliperMat.color.set(nextPaint.accentHex);
  };

  let spinAngle = 0;
  const updateVisuals: VehicleRig['updateVisuals'] = ({
    dt,
    speedMs,
    steerAngle,
    isBraking,
    isNitro,
    pitchRad,
    rollRad,
    isNight,
    heightAboveGround,
  }) => {
    spinAngle += (speedMs / wheelRadius) * dt;
    for (let i = 0; i < wheelMeshes.length; i++) {
      wheelMeshes[i].rotation.x = spinAngle;
    }
    for (let i = 0; i < frontWheelPivots.length; i++) {
      frontWheelPivots[i].rotation.y = steerAngle;
    }

    bodyPivot.rotation.x = THREE.MathUtils.damp(bodyPivot.rotation.x, pitchRad, 9, dt);
    bodyPivot.rotation.z = THREE.MathUtils.damp(bodyPivot.rotation.z, rollRad, 9, dt);

    tailLightMat.emissiveIntensity = isBraking ? 3.8 : isNight ? 2.2 : 1.3;
    headLightMat.emissiveIntensity = isNight ? 3.6 : 1.5;

    beamMat.opacity = isNight ? 0.16 : 0.035;
    for (let i = 0; i < headLightBeams.length; i++) {
      headLightBeams[i].visible = isNight;
    }

    for (let i = 0; i < nitroFlames.length; i++) {
      const f = nitroFlames[i];
      f.visible = isNitro;
      if (isNitro) {
        f.scale.set(1, 1, 0.88 + Math.sin(nitroTimeUniform.value * 42 + i * 2.1) * 0.25);
      }
    }
    nitroTimeUniform.value += dt;

    const groundFade = THREE.MathUtils.clamp(1 - heightAboveGround / 12, 0.1, 1);
    shadowMat.opacity = 0.82 * groundFade;
    contactShadow.position.y = Math.max(-heightAboveGround + 0.08, -8);
  };

  return {
    root,
    bodyPivot,
    paintMaterial,
    tailLightMat,
    headLightMat,
    headLightBeams,
    nitroFlames,
    frontWheelPivots,
    wheelMeshes,
    contactShadow,
    applyPaint,
    updateVisuals,
  };
}

/**
 * Realistic urban traffic sedan & iconic NYC Yellow Cab with roof taxi medallion sign.
 */
export function buildTrafficCar(
  colorHex: string,
  textures: ProceduralTexturePack,
  isTaxi = false,
): THREE.Group {
  const g = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({
    color: colorHex,
    metalness: isTaxi ? 0.45 : 0.62,
    roughness: 0.24,
    clearcoat: 0.9,
    clearcoatRoughness: 0.1,
  });
  const glass = new THREE.MeshPhysicalMaterial({
    color: '#0c1526',
    roughness: 0.06,
    metalness: 0.2,
    clearcoat: 1.0,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: '#171a21',
    normalMap: textures.tireNormal,
    roughness: 0.88,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    metalness: 0.85,
    roughness: 0.2,
  });
  const tail = new THREE.MeshStandardMaterial({
    color: '#ef4444',
    emissive: '#ef4444',
    emissiveIntensity: 1.6,
  });
  const head = new THREE.MeshStandardMaterial({
    color: '#f8fafc',
    emissive: '#fef3c7',
    emissiveIntensity: 1.4,
  });

  const lower = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.62, 4.35), paint);
  lower.position.y = 0.64;
  lower.castShadow = true;

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.56, 2.15), glass);
  cabin.position.set(0, 1.18, -0.15);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.08, 1.78), paint);
  roof.position.set(0, 1.48, -0.18);

  if (isTaxi) {
    const taxiSign = new THREE.Mesh(
      new THREE.BoxGeometry(0.56, 0.22, 0.26),
      new THREE.MeshStandardMaterial({
        color: '#fef08a',
        emissive: '#facc15',
        emissiveIntensity: 1.8,
        roughness: 0.2,
      }),
    );
    taxiSign.position.set(0, 1.62, -0.1);
    g.add(taxiSign);
  }

  const hl = new THREE.Mesh(new THREE.BoxGeometry(1.54, 0.14, 0.1), head);
  hl.position.set(0, 0.7, 2.18);

  const tl = new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.14, 0.1), tail);
  tl.position.set(0, 0.72, -2.18);

  const wheelGeo = new THREE.CylinderGeometry(0.37, 0.37, 0.25, 14);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.26, 10);
  rimGeo.rotateZ(Math.PI / 2);
  const wheelCoords: [number, number][] = [
    [-0.96, 1.36],
    [0.96, 1.36],
    [-0.96, -1.36],
    [0.96, -1.36],
  ];
  for (const [wx, wz] of wheelCoords) {
    const w = new THREE.Mesh(wheelGeo, tireMat);
    w.position.set(wx, 0.37, wz);
    const r = new THREE.Mesh(rimGeo, rimMat);
    r.position.set(wx, 0.37, wz);
    g.add(w, r);
  }

  const shadowGeo = new THREE.PlaneGeometry(2.55, 4.85);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadow = new THREE.Mesh(
    shadowGeo,
    new THREE.MeshBasicMaterial({
      map: textures.contactShadow,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    }),
  );
  shadow.position.y = 0.05;

  g.add(lower, cabin, roof, hl, tl, shadow);
  return g;
}
