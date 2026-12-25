/**
 * hull.js — строительство корпуса фрегата.
 *
 * Киль → штевни → шпангоуты → палубы → переборки → решётчатые люки →
 * штурвал → шпиль → якоря → обшивка (пояса досок) → внутренняя обшивка →
 * планширь. Кормовой блок (транец, фонари, шлюпка на кронштейнах)
 * построен в stern.js.
 *
 * Обшивка собирается в один InstancedMesh: каждая доска — инстанс,
 * что позволяет дёшево «отстреливать» пояса при попаданиях. Внутренняя
 * обшивка — второй слой в том же InstancedMesh: сквозь пробоину видно
 * тёмную стенку трюма, а не небо насквозь, а «рентген» просветляет
 * оба слоя разом.
 */

import * as THREE from "three";
import { createFloodWaterMaterial } from "./materials.js";
import { createSmoothTimber } from "./timbers.js";
import { strakeBaseColor, shadeStrake, DECK_LIGHT, DECK_DARK } from "./plankColors.js";
import { buildSternArea } from "./stern.js";
import {
  KEEL_Y,
  getHalfBeam,
  getKeelYAtZ,
  getTopBulwarkYAtZ,
  getWeatherDeckYAtZ
} from "./hullGeometry.js";

// Обратная совместимость: орудия (cannons.js) импортируют createSmoothTimber отсюда.
export { createSmoothTimber };

/**
 * Строит корпус и возвращает разрушаемые части:
 *  - planks: массив логики досок обшивки (hp, состояние, инстанс);
 *  - plankMesh: InstancedMesh обшивки;
 *  - decks: разрушаемые палубные меши;
 *  - floodWaterMesh: вода в трюме.
 */
export function buildHull(world) {
  const { hullGroup, mats, registerDestructible } = world;

  // --- Киль и штевни -------------------------------------------------------
  const keelCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, KEEL_Y, -18.5),
    new THREE.Vector3(0, KEEL_Y, -8),
    new THREE.Vector3(0, KEEL_Y, 4),
    new THREE.Vector3(0, KEEL_Y, 15.8)
  ]);
  const keelBar = new THREE.Mesh(
    new THREE.TubeGeometry(keelCurve, 24, 0.36, 10, false),
    mats.keelMat
  );
  hullGroup.add(keelBar);

  const stemCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, KEEL_Y, 15.8),
    new THREE.Vector3(0, -1.8, 18.6),
    new THREE.Vector3(0, 1.6, 20.5),
    new THREE.Vector3(0, 5.2, 21.8),
    new THREE.Vector3(0, 7.6, 22.9)
  ]);
  const stemMesh = new THREE.Mesh(
    new THREE.TubeGeometry(stemCurve, 24, 0.38, 10, false),
    mats.keelMat
  );
  hullGroup.add(stemMesh);

  // Кнехтсы-«челюсти» и фальшфейер носа (headrails + cheeks).
  for (const side of [-1, 1]) {
    const headrailCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 2.35, 5.85, 17.6),
      new THREE.Vector3(side * 1.45, 5.35, 19.8),
      new THREE.Vector3(side * 0.65, 5.85, 22.2),
      new THREE.Vector3(side * 0.22, 7.1, 24.4)
    ]);
    const headrail = new THREE.Mesh(
      new THREE.TubeGeometry(headrailCurve, 20, 0.14, 8, false),
      mats.trimMat
    );
    hullGroup.add(headrail);
    registerDestructible(`headrail_${side}`, headrail, 70, 14251782, "rail");

    const lowerCheekCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 2.1, 4.4, 17.8),
      new THREE.Vector3(side * 1.15, 4.35, 20.2),
      new THREE.Vector3(side * 0.25, 6.2, 23.6)
    ]);
    const lowerCheek = new THREE.Mesh(
      new THREE.TubeGeometry(lowerCheekCurve, 16, 0.12, 8, false),
      mats.trimMat
    );
    hullGroup.add(lowerCheek);
    registerDestructible(`cheek_${side}`, lowerCheek, 70, 14251782, "rail");
  }

  const figurehead = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.32, 1.35, 8, 12),
    mats.trimMat
  );
  figurehead.rotation.x = Math.PI / 2 - 0.52;
  figurehead.position.set(0, 7.25, 24.3);
  hullGroup.add(figurehead);
  registerDestructible("figurehead", figurehead, 65, 14251782, "prop");

  const bowsprit = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, 0.44, 15.8, 12),
    mats.mastWoodMat
  );
  bowsprit.rotation.x = Math.PI / 2 - 0.42;
  bowsprit.position.set(0, 8.2, 24.8);
  hullGroup.add(bowsprit);
  registerDestructible("bowsprit", bowsprit, 110, 10118452, "yard");

  const spritsailYard = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.17, 11.5, 10),
    mats.darkTrimMat
  );
  spritsailYard.rotation.z = Math.PI / 2;
  spritsailYard.position.set(0, 9.5, 27.6);
  hullGroup.add(spritsailYard);
  registerDestructible("spritsail_yard", spritsailYard, 80, 2365200, "yard");

  // --- Корма: старнпост, руль, кильсон -------------------------------------
  const sternCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, KEEL_Y, -18.5),
    new THREE.Vector3(0, -1.5, -19.5),
    new THREE.Vector3(0, 2.5, -20.1),
    new THREE.Vector3(0, 5.2, -20.45)
  ]);
  const sternPost = new THREE.Mesh(
    new THREE.TubeGeometry(sternCurve, 18, 0.34, 10, false),
    mats.keelMat
  );
  hullGroup.add(sternPost);

  const rudderShape = new THREE.Shape();
  rudderShape.moveTo(0, -3.6);
  rudderShape.quadraticCurveTo(1.65, -3.5, 1.75, -1.5);
  rudderShape.quadraticCurveTo(1.55, 2.2, 0.95, 3.6);
  rudderShape.lineTo(0, 3.6);
  rudderShape.closePath();
  const rudderGeo = new THREE.ExtrudeGeometry(rudderShape, {
    depth: 0.28,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.06,
    bevelSegments: 3
  });
  rudderGeo.rotateY(Math.PI / 2);
  const rudder = new THREE.Mesh(rudderGeo, mats.darkTrimMat);
  rudder.rotation.x = -0.14;
  rudder.position.set(-0.14, -0.25, -20.15);
  hullGroup.add(rudder);
  registerDestructible("rudder", rudder, 115, 2365200, "prop");

  for (const pintleY of [-1.7, 1.5]) {
    const pintle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.09, 0.09, 0.78, 8),
      mats.ironMat
    );
    pintle.rotation.z = Math.PI / 2;
    pintle.position.set(0, pintleY, -20.2);
    hullGroup.add(pintle);
  }

  const keelson = new THREE.Mesh(
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, KEEL_Y + 0.65, -18),
        new THREE.Vector3(0, KEEL_Y + 0.65, 0),
        new THREE.Vector3(0, KEEL_Y + 0.65, 15.5)
      ]),
      20,
      0.34,
      8,
      false
    ),
    mats.ribMat
  );
  hullGroup.add(keelson);

  // --- Шпангоуты и палубные бимсы -------------------------------------------
  const NUM_RIBS = 45;
  for (let i = 0; i < NUM_RIBS; i++) {
    const z = -19.4 + (i / (NUM_RIBS - 1)) * 39.2;
    const bottomY = getKeelYAtZ(z);
    const topY = getTopBulwarkYAtZ(z) - 0.12;
    if (topY - bottomY < 0.8) continue;
    for (const side of [-1, 1]) {
      const pts = [];
      const steps = 12;
      for (let s = 0; s <= steps; s++) {
        const yn = s / steps;
        const y = bottomY + yn * (topY - bottomY);
        const x = side * Math.max(0.1, getHalfBeam(z, yn) - 0.24);
        pts.push(new THREE.Vector3(x, y, z));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const ribGeo = new THREE.TubeGeometry(curve, 16, 0.17, 6, false);
      const ribMesh = new THREE.Mesh(ribGeo, mats.ribMat);
      hullGroup.add(ribMesh);
    }
    const deckY = getWeatherDeckYAtZ(z);
    const beamHalfW = getHalfBeam(z, 0.82) - 0.22;
    if (beamHalfW > 0.4) {
      const beamCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-beamHalfW, deckY - 0.22, z),
        new THREE.Vector3(0, deckY - 0.04, z),
        new THREE.Vector3(beamHalfW, deckY - 0.22, z)
      ]);
      const beam = new THREE.Mesh(
        new THREE.TubeGeometry(beamCurve, 10, 0.14, 6, false),
        mats.ribMat
      );
      hullGroup.add(beam);
    }
    const lowerBeamHalfW = getHalfBeam(z, 0.56) - 0.22;
    if (lowerBeamHalfW > 0.5 && z > -16.5 && z < 15.5) {
      const lBeamCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-lowerBeamHalfW, 1.4, z),
        new THREE.Vector3(0, 1.54, z),
        new THREE.Vector3(lowerBeamHalfW, 1.4, z)
      ]);
      const lowerBeam = new THREE.Mesh(
        new THREE.TubeGeometry(lBeamCurve, 10, 0.13, 6, false),
        mats.ribMat
      );
      hullGroup.add(lowerBeam);
    }
  }

  // --- Трюм: нижняя палуба, бочки, балласт, вода ----------------------------
  const lowerDeck = new THREE.Mesh(
    new THREE.CylinderGeometry(3.8, 3.8, 29, 16, 1, false, 0, Math.PI),
    mats.ribMat
  );
  lowerDeck.rotation.z = Math.PI / 2;
  lowerDeck.rotation.y = Math.PI / 2;
  lowerDeck.scale.set(1, 0.08, 1);
  lowerDeck.position.set(0, 1.42, -1.2);
  hullGroup.add(lowerDeck);

  const barrelGeo = new THREE.CylinderGeometry(0.55, 0.55, 1.35, 12);
  for (let b = 0; b < 24; b++) {
    const bz = -13 + (b % 12) * 2.2;
    const bx = (b < 12 ? -1 : 1) * 1.85;
    const barrel = new THREE.Mesh(barrelGeo, mats.mastWoodMat);
    barrel.rotation.z = Math.PI / 2;
    barrel.position.set(bx, 2.15, bz);
    hullGroup.add(barrel);
    registerDestructible(`hold_barrel_${b}`, barrel, 45, 10118452, "prop");
  }
  for (let s = 0; s < 18; s++) {
    const stone = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.68, 1),
      mats.ballastMat
    );
    stone.scale.set(1.2, 0.65, 1.3);
    stone.position.set(
      (s % 2 === 0 ? -1 : 1) * 1.1,
      KEEL_Y + 1.15,
      -12.5 + Math.floor(s / 2) * 2.8
    );
    hullGroup.add(stone);
  }

  const floodWaterMat = createFloodWaterMaterial();
  const floodWaterMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(4.7, 3.6, 34, 16),
    floodWaterMat
  );
  floodWaterMesh.rotation.x = Math.PI / 2;
  floodWaterMesh.position.set(0, KEEL_Y + 0.2, -1);
  floodWaterMesh.scale.set(1, 1, 0.01);
  floodWaterMesh.visible = false;
  hullGroup.add(floodWaterMesh);

  // --- Палубы ---------------------------------------------------------------
  const buildCurvedDeck = (zStart, zEnd, yNorm, extraYOffset, thickness = 0.22) => {
    const segsZ = 36;
    const segsX = 10;
    const positions = [];
    const indices = [];
    const topCount = (segsZ + 1) * (segsX + 1);
    for (let iz = 0; iz <= segsZ; iz++) {
      const z = zStart + (iz / segsZ) * (zEnd - zStart);
      const halfW = Math.max(0.15, getHalfBeam(z, yNorm) - 0.14);
      const baseY = getWeatherDeckYAtZ(z) + extraYOffset;
      for (let ix = 0; ix <= segsX; ix++) {
        const u = (ix / segsX) * 2 - 1;
        const x = u * halfW;
        const camber = (1 - u * u) * 0.24;
        positions.push(x, baseY + camber, z);
      }
    }
    for (let iz = 0; iz <= segsZ; iz++) {
      const z = zStart + (iz / segsZ) * (zEnd - zStart);
      const halfW = Math.max(0.15, getHalfBeam(z, yNorm) - 0.16);
      const baseY = getWeatherDeckYAtZ(z) + extraYOffset - thickness;
      for (let ix = 0; ix <= segsX; ix++) {
        const u = (ix / segsX) * 2 - 1;
        const x = u * halfW;
        const camber = (1 - u * u) * 0.22;
        positions.push(x, baseY + camber, z);
      }
    }
    const rowStride = segsX + 1;
    for (let iz = 0; iz < segsZ; iz++) {
      for (let ix = 0; ix < segsX; ix++) {
        const a = iz * rowStride + ix;
        const b = a + 1;
        const c = (iz + 1) * rowStride + ix;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
        const ba = topCount + a;
        const bb = topCount + b;
        const bc = topCount + c;
        const bd = topCount + d;
        indices.push(ba, bb, bc, bb, bd, bc);
      }
    }
    for (const izEdge of [0, segsZ]) {
      for (let ix = 0; ix < segsX; ix++) {
        const t0 = izEdge * rowStride + ix;
        const t1 = t0 + 1;
        const b0 = topCount + t0;
        const b1 = topCount + t1;
        if (izEdge === 0) {
          indices.push(t0, t1, b0, t1, b1, b0);
        } else {
          indices.push(t0, b0, t1, t1, b0, b1);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  };

  const mainDeckMat = mats.deckMat.clone();
  const mainDeckMesh = new THREE.Mesh(
    buildCurvedDeck(-19.8, 19.6, 0.84, 0, 0.24),
    mainDeckMat
  );
  hullGroup.add(mainDeckMesh);
  const quarterDeckMat = mats.deckMat.clone();
  const quarterDeckMesh = new THREE.Mesh(
    buildCurvedDeck(-20.1, -7.8, 0.91, 1.95, 0.22),
    quarterDeckMat
  );
  hullGroup.add(quarterDeckMesh);
  const poopDeckMat = mats.deckMat.clone();
  const poopDeckMesh = new THREE.Mesh(
    buildCurvedDeck(-20.4, -14.2, 0.96, 3.65, 0.2),
    poopDeckMat
  );
  hullGroup.add(poopDeckMesh);
  const forecastleMat = mats.deckMat.clone();
  const forecastleMesh = new THREE.Mesh(
    buildCurvedDeck(11.8, 19.8, 0.9, 1.55, 0.22),
    forecastleMat
  );
  hullGroup.add(forecastleMesh);
  const decks = [mainDeckMesh, quarterDeckMesh, poopDeckMesh, forecastleMesh];

  // --- Переборки с дверями и окнами -----------------------------------------
  const buildCurvedBulkhead = (zPos, bottomY, topY, yNorm, curveBulgeZ, doorHalfWidth, windowCount) => {
    const bGroup = new THREE.Group();
    const halfW = getHalfBeam(zPos, yNorm) - 0.14;
    const segsX = 28;
    const segsY = 10;
    const positions = [];
    const indices = [];
    const doorTopY = bottomY + (topY - bottomY) * 0.78;
    for (let iy = 0; iy <= segsY; iy++) {
      const vy = iy / segsY;
      for (let ix = 0; ix <= segsX; ix++) {
        const u = (ix / segsX) * 2 - 1;
        const x = u * halfW;
        const archCamber = (1 - u * u) * 0.24;
        const y = bottomY + archCamber + vy * (topY - bottomY);
        const zCurve = zPos + (1 - u * u) * curveBulgeZ;
        positions.push(x, y, zCurve);
      }
    }
    const stride = segsX + 1;
    for (let iy = 0; iy < segsY; iy++) {
      for (let ix = 0; ix < segsX; ix++) {
        const uMid = ((ix + 0.5) / segsX) * 2 - 1;
        const xMid = uMid * halfW;
        const yMid = bottomY + ((iy + 0.5) / segsY) * (topY - bottomY);
        const archLimit =
          doorHalfWidth > 0 && Math.abs(xMid) < doorHalfWidth
            ? doorTopY - Math.pow(xMid / doorHalfWidth, 2) * 0.35
            : -999;
        if (yMid < archLimit) continue;
        const a = iy * stride + ix;
        const b = a + 1;
        const c = (iy + 1) * stride + ix;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    const wallGeo = new THREE.BufferGeometry();
    wallGeo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    wallGeo.setIndex(indices);
    wallGeo.computeVertexNormals();
    const wallMat = mats.darkTrimMat.clone();
    wallMat.side = THREE.DoubleSide;
    const wallMesh = new THREE.Mesh(wallGeo, wallMat);
    bGroup.add(wallMesh);
    for (const yOff of [0.06, topY - bottomY - 0.04]) {
      const mPts = [];
      for (let s = 0; s <= 16; s++) {
        const u = (s / 16) * 2 - 1;
        mPts.push(
          new THREE.Vector3(
            u * halfW,
            bottomY + yOff + (1 - u * u) * 0.24,
            zPos + (1 - u * u) * curveBulgeZ
          )
        );
      }
      const mCurve = new THREE.CatmullRomCurve3(mPts);
      const mTube = new THREE.Mesh(
        new THREE.TubeGeometry(mCurve, 20, 0.09, 8, false),
        mats.trimMat
      );
      bGroup.add(mTube);
    }
    if (doorHalfWidth > 0) {
      const doorPts = [];
      for (let s = 0; s <= 14; s++) {
        const ang = Math.PI * (1 - s / 14);
        const dx = Math.cos(ang) * doorHalfWidth;
        const dy =
          s === 0 || s === 14
            ? bottomY + 0.2
            : doorTopY - 0.32 + Math.sin(ang) * 0.34;
        const u = dx / (halfW || 1);
        const dz = zPos + (1 - u * u) * curveBulgeZ + (curveBulgeZ >= 0 ? 0.06 : -0.06);
        doorPts.push(new THREE.Vector3(dx, dy, dz));
      }
      const doorFrame = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(doorPts), 16, 0.08, 8, false),
        mats.trimMat
      );
      bGroup.add(doorFrame);
    }
    for (let w = 0; w < windowCount; w++) {
      const side = w % 2 === 0 ? -1 : 1;
      const tierIdx = Math.floor(w / 2);
      const wx = side * (doorHalfWidth + 0.85 + tierIdx * 1.15);
      if (Math.abs(wx) > halfW - 0.45) continue;
      const u = wx / (halfW || 1);
      const wy = bottomY + (topY - bottomY) * 0.56 + (1 - u * u) * 0.24;
      const wz = zPos + (1 - u * u) * curveBulgeZ;
      const winRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.28, 0.055, 8, 16),
        mats.trimMat
      );
      winRing.position.set(wx, wy, wz);
      winRing.rotation.y = -u * 0.28 * Math.sign(curveBulgeZ || 1);
      bGroup.add(winRing);
      const glassPane = new THREE.Mesh(
        new THREE.CircleGeometry(0.25, 14),
        new THREE.MeshStandardMaterial({
          color: 16707722,
          roughness: 0.4,
          metalness: 0,
          side: THREE.DoubleSide
        })
      );
      glassPane.position.set(wx, wy, wz);
      glassPane.rotation.y = winRing.rotation.y;
      bGroup.add(glassPane);
    }
    const railTopY = topY + 0.72;
    const railPts = [];
    for (let s = 0; s <= 16; s++) {
      const u = (s / 16) * 2 - 1;
      railPts.push(
        new THREE.Vector3(
          u * (halfW - 0.12),
          railTopY + (1 - u * u) * 0.24,
          zPos + (1 - u * u) * curveBulgeZ
        )
      );
    }
    const topRail = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPts), 20, 0.075, 8, false),
      mats.trimMat
    );
    bGroup.add(topRail);
    const numStanchions = 11;
    for (let st = 0; st < numStanchions; st++) {
      const u = ((st + 0.5) / numStanchions) * 2 - 1;
      const sx = u * (halfW - 0.22);
      const sy = topY + (1 - u * u) * 0.24 + 0.36;
      const sz = zPos + (1 - u * u) * curveBulgeZ;
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.045, 0.06, 0.72, 8),
        mats.mastWoodMat
      );
      post.position.set(sx, sy, sz);
      bGroup.add(post);
    }
    hullGroup.add(bGroup);
    return bGroup;
  };

  const qdBulkhead = buildCurvedBulkhead(
    -7.95,
    getWeatherDeckYAtZ(-7.95),
    getWeatherDeckYAtZ(-7.95) + 1.98,
    0.88,
    0.55,
    0.72,
    4
  );
  registerDestructible("qd_bulkhead", qdBulkhead, 160, 2365200, "prop");
  const poopBulkhead = buildCurvedBulkhead(
    -14.3,
    getWeatherDeckYAtZ(-14.3) + 1.92,
    getWeatherDeckYAtZ(-14.3) + 3.68,
    0.94,
    0.45,
    0.62,
    4
  );
  registerDestructible("poop_bulkhead", poopBulkhead, 145, 2365200, "prop");
  const fcBulkhead = buildCurvedBulkhead(
    11.9,
    getWeatherDeckYAtZ(11.9),
    getWeatherDeckYAtZ(11.9) + 1.58,
    0.88,
    -0.48,
    0.68,
    2
  );
  registerDestructible("fc_bulkhead", fcBulkhead, 145, 2365200, "prop");

  // --- Кормовой блок: транец, фонари, шлюпка на кронштейнах (stern.js) ------
  buildSternArea(world);

  // --- Палубные решётчатые люки ----------------------------------------------
  for (const [idx, gz] of [-2.2, 4.8].entries()) {
    const gy = getWeatherDeckYAtZ(gz) + 0.14;
    const gGroup = new THREE.Group();
    gGroup.position.set(0, gy, gz);
    const frameOuter = createSmoothTimber(2.65, 0.18, 3.25, mats.darkTrimMat);
    gGroup.add(frameOuter);
    for (let b = -4; b <= 4; b++) {
      const bar = createSmoothTimber(2.4, 0.08, 0.08, mats.mastWoodMat);
      bar.position.set(0, 0.06, b * 0.34);
      gGroup.add(bar);
    }
    for (let bx = -3; bx <= 3; bx++) {
      const crossBar = createSmoothTimber(0.08, 0.08, 3, mats.mastWoodMat);
      crossBar.position.set(bx * 0.36, 0.06, 0);
      gGroup.add(crossBar);
    }
    hullGroup.add(gGroup);
    registerDestructible(`grating_${idx}`, gGroup, 75, 2365200, "prop");
  }

  // --- Штурвал, шпиль -------------------------------------------------------
  const qdWheelY = getWeatherDeckYAtZ(-9.9) + 2.15;
  const helmGroup = new THREE.Group();
  helmGroup.position.set(0, qdWheelY, -9.9);
  const helmPedestalA = createSmoothTimber(0.24, 1.18, 0.24, mats.darkTrimMat);
  helmPedestalA.position.set(0, 0.59, 0.38);
  helmGroup.add(helmPedestalA);
  const helmPedestalB = createSmoothTimber(0.24, 1.18, 0.24, mats.darkTrimMat);
  helmPedestalB.position.set(0, 0.59, -0.38);
  helmGroup.add(helmPedestalB);
  const helmAxle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.09, 0.09, 1.05, 10),
    mats.trimMat
  );
  helmAxle.rotation.x = Math.PI / 2;
  helmAxle.position.set(0, 1.05, 0);
  helmGroup.add(helmAxle);
  const helmWheel = new THREE.Mesh(
    new THREE.TorusGeometry(0.76, 0.075, 10, 24),
    mats.trimMat
  );
  helmWheel.position.set(0, 1.05, -0.42);
  helmGroup.add(helmWheel);
  for (let sp = 0; sp < 8; sp++) {
    const ang = (sp / 8) * Math.PI * 2;
    const spoke = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.04, 1.72, 8),
      mats.mastWoodMat
    );
    spoke.rotation.z = ang;
    spoke.position.set(0, 1.05, -0.42);
    helmGroup.add(spoke);
  }
  const binnacleBox = createSmoothTimber(0.56, 0.4, 0.56, mats.darkTrimMat);
  binnacleBox.position.set(0, 0.2, 1.15);
  helmGroup.add(binnacleBox);
  const compassHead = new THREE.Mesh(
    new THREE.CylinderGeometry(0.21, 0.24, 0.12, 10),
    mats.trimMat
  );
  compassHead.position.set(0, 0.46, 1.15);
  helmGroup.add(compassHead);
  hullGroup.add(helmGroup);
  registerDestructible("helm_station", helmGroup, 70, 14251782, "prop");

  const capstanY = getWeatherDeckYAtZ(1.4) + 0.22;
  const capstanGroup = new THREE.Group();
  capstanGroup.position.set(0, capstanY, 1.4);
  const capstanDrum = new THREE.Mesh(
    new THREE.CylinderGeometry(0.58, 0.72, 1.25, 14),
    mats.darkTrimMat
  );
  capstanDrum.position.y = 0.62;
  capstanGroup.add(capstanDrum);
  const capstanHead = new THREE.Mesh(
    new THREE.CylinderGeometry(0.84, 0.78, 0.28, 14),
    mats.trimMat
  );
  capstanHead.position.y = 1.25;
  capstanGroup.add(capstanHead);
  hullGroup.add(capstanGroup);
  registerDestructible("capstan", capstanGroup, 90, 2365200, "prop");

  // Шлюпка переехала на корму: стоит на шканцах у транца на кильблоках
  // с швартовками (см. stern.js, buildSternBoat).

  // --- Палубные мелочи: бочки и бухты троса -----------------------------------
  const deckPropCoords = [
    [-0.95, -5.8, "barrel"],
    [0.95, -5.8, "barrel"],
    [-3.6, 7.6, "barrel"],
    [3.6, 7.6, "barrel"],
    [-3.2, -3.4, "coil"],
    [3.2, -3.4, "coil"],
    [-3.5, 3, "coil"],
    [3.5, 3, "coil"],
    [-2.6, -12.6, "barrel"],
    [2.6, -12.6, "barrel"]
  ];
  deckPropCoords.forEach(([px, pz, pType], idx) => {
    const py = pz < -8 ? getWeatherDeckYAtZ(pz) + 2.02 : getWeatherDeckYAtZ(pz) + 0.22;
    if (pType === "barrel") {
      const bMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.42, 0.46, 0.96, 12),
        mats.mastWoodMat
      );
      bMesh.position.set(px, py + 0.48, pz);
      hullGroup.add(bMesh);
      registerDestructible(`deck_barrel_${idx}`, bMesh, 45, 10118452, "prop");
    } else {
      const cMesh = new THREE.Mesh(
        new THREE.TorusGeometry(0.44, 0.13, 8, 16),
        mats.riggingMat
      );
      cMesh.rotation.x = Math.PI / 2;
      cMesh.position.set(px, py + 0.13, pz);
      hullGroup.add(cMesh);
      registerDestructible(`deck_coil_${idx}`, cMesh, 40, 4140577, "prop");
    }
  });

  // --- Якоря и крамболы ------------------------------------------------------
  for (const side of [-1, 1]) {
    const anchorGroup = new THREE.Group();
    const ay = getWeatherDeckYAtZ(16.2) + 0.65;
    const ax = side * (getHalfBeam(16.2, 0.88) + 0.28);
    anchorGroup.position.set(ax, ay, 16.2);
    const shank = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.14, 2.45, 10),
      mats.ironMat
    );
    shank.rotation.x = 0.22;
    anchorGroup.add(shank);
    const stock = createSmoothTimber(1.65, 0.18, 0.18, mats.darkTrimMat);
    stock.position.set(0, 0.95, 0.22);
    anchorGroup.add(stock);
    const flukeArm = new THREE.Mesh(
      new THREE.TorusGeometry(0.75, 0.09, 8, 14, Math.PI),
      mats.ironMat
    );
    flukeArm.rotation.z = Math.PI;
    flukeArm.rotation.y = Math.PI / 2;
    flukeArm.position.set(0, -1.05, -0.22);
    anchorGroup.add(flukeArm);
    hullGroup.add(anchorGroup);
    registerDestructible(`anchor_${side}`, anchorGroup, 110, 3359061, "prop");

    const catRailY = getTopBulwarkYAtZ(16.2) - 0.12;
    const catInX = side * (getHalfBeam(16.2, 0.88) - 0.5);
    const catOutX = side * (getHalfBeam(16.2, 0.88) + 1.15);
    const cathead = createSmoothTimber(2.1, 0.2, 0.26, mats.darkTrimMat);
    cathead.position.set((catInX + catOutX) / 2, catRailY + 0.04, 16.45);
    cathead.rotation.z = side * 0.1;
    hullGroup.add(cathead);
    registerDestructible(`cathead_${side}`, cathead, 80, 2365200, "prop");
  }

  // --- Релинги кормовых надстроек ---------------------------------------------
  for (const side of [-1, 1]) {
    const qRailCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(
        side * (getHalfBeam(-8.2, 0.92) - 0.15),
        getWeatherDeckYAtZ(-8.2) + 2.75,
        -8.2
      ),
      new THREE.Vector3(
        side * (getHalfBeam(-11.2, 0.92) - 0.15),
        getWeatherDeckYAtZ(-11.2) + 2.75,
        -11.2
      ),
      new THREE.Vector3(
        side * (getHalfBeam(-14, 0.92) - 0.15),
        getWeatherDeckYAtZ(-14) + 2.75,
        -14
      )
    ]);
    const qRail = new THREE.Mesh(
      new THREE.TubeGeometry(qRailCurve, 14, 0.085, 8, false),
      mats.trimMat
    );
    hullGroup.add(qRail);
    registerDestructible(`qd_rail_${side}`, qRail, 60, 14251782, "rail");

    const poopRailCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(
        side * (getHalfBeam(-14.5, 0.96) - 0.15),
        getWeatherDeckYAtZ(-14.5) + 4.35,
        -14.5
      ),
      new THREE.Vector3(
        side * (getHalfBeam(-17.4, 0.96) - 0.15),
        getWeatherDeckYAtZ(-17.4) + 4.35,
        -17.4
      ),
      new THREE.Vector3(
        side * (getHalfBeam(-20, 0.96) - 0.15),
        getWeatherDeckYAtZ(-20) + 4.35,
        -20
      )
    ]);
    const poopRail = new THREE.Mesh(
      new THREE.TubeGeometry(poopRailCurve, 14, 0.085, 8, false),
      mats.trimMat
    );
    hullGroup.add(poopRail);
    registerDestructible(`poop_rail_${side}`, poopRail, 60, 14251782, "rail");
  }

  // --- Обшивка: пояса досок в InstancedMesh -----------------------------------
  const planks = [];
  const NUM_STRAKES = 22;
  // Пояса режутся по косинусу: гуще к носу и корме, где корпус круче, —
  // обшивка идёт по кривой, без ломаных «прямых углов» между досками.
  const NUM_BAYS = 64;
  const rawSpecs = [];
  const HULL_Z_A = -20.75; // обшивка заводится ЗА транец: стык скрыт за ним
  const HULL_Z_B = 20.6;
  const bayT = (i) => (1 - Math.cos((Math.PI * i) / NUM_BAYS)) / 2;
  const evalHullSurface = (side, z, yn, inset = 0) => {
    const bottomY = getKeelYAtZ(z);
    const topY = getTopBulwarkYAtZ(z);
    const y = bottomY + yn * (topY - bottomY);
    const x =
      side * (inset > 0 ? Math.max(0.1, getHalfBeam(z, yn) - inset) : getHalfBeam(z, yn));
    return new THREE.Vector3(x, y, z);
  };
  const tangentZ = new THREE.Vector3();
  const tangentY = new THREE.Vector3();
  const normalX = new THREE.Vector3();
  const basisMat = new THREE.Matrix4();
  const gunportCols = new Set([9, 13, 17, 21, 25, 29, 33, 37, 41, 45, 49]);
  const gunportZ = [...gunportCols].map(
    (c) => HULL_Z_A + bayT(c + 0.5) * (HULL_Z_B - HULL_Z_A)
  );
  const strakeBezierPath = (side, yn, inset = 0) => {
    const nCtrl = 9;
    const pts = [];
    for (let i = 0; i <= nCtrl; i++) {
      pts.push(evalHullSurface(side, HULL_Z_A + (i / nCtrl) * (HULL_Z_B - HULL_Z_A), yn, inset));
    }
    const path = new THREE.CurvePath();
    for (let i = 0; i < nCtrl; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(nCtrl, i + 2)];
      const c1 = p1.clone().addScaledVector(p2.clone().sub(p0), 1 / 6);
      const c2 = p2.clone().addScaledVector(p3.clone().sub(p1), -1 / 6);
      path.add(new THREE.CubicBezierCurve3(p1.clone(), c1, c2, p2.clone()));
    }
    return path;
  };
  for (const side of [-1, 1]) {
    const strakePaths = [];
    for (let b = 0; b <= NUM_STRAKES; b++) {
      strakePaths.push(strakeBezierPath(side, b / NUM_STRAKES));
    }
    for (let row = 0; row < NUM_STRAKES; row++) {
      const c00 = new THREE.Vector3(), c01 = new THREE.Vector3();
      const c10 = new THREE.Vector3(), c11 = new THREE.Vector3();
      for (let col = 0; col < NUM_BAYS; col++) {
        const t0 = bayT(col);
        const t1 = bayT(col + 1);
        strakePaths[row].getPointAt(t0, c00);
        strakePaths[row].getPointAt(t1, c01);
        strakePaths[row + 1].getPointAt(t0, c10);
        strakePaths[row + 1].getPointAt(t1, c11);
        const centerPos = c00.clone().add(c01).add(c10).add(c11).multiplyScalar(0.25);
        const zMid = centerPos.z;
        const bottomY = getKeelYAtZ(zMid);
        const topY = getTopBulwarkYAtZ(zMid);
        const totalH = topY - bottomY;
        if (totalH < 0.75) continue;
        // Пояса 15–16 пропускаются там, где gunports.
        if ((row === 15 || row === 16) && gunportZ.some((gz) => Math.abs(zMid - gz) < 0.46)) {
          continue;
        }
        tangentZ.copy(c01).sub(c00).add(c11.clone().sub(c10)).normalize();
        tangentY.copy(c10).sub(c00).add(c11.clone().sub(c01)).normalize();
        if (side > 0) {
          normalX.crossVectors(tangentY, tangentZ).normalize();
        } else {
          normalX.crossVectors(tangentZ, tangentY).normalize();
        }
        tangentY.crossVectors(normalX, tangentZ).normalize();
        if (side < 0) tangentY.negate();
        basisMat.makeBasis(normalX, tangentY, tangentZ);
        const quat = new THREE.Quaternion().setFromRotationMatrix(basisMat);
        const plankThickness = 0.14;
        const plankHeight = (c00.distanceTo(c10) + c01.distanceTo(c11)) * 0.5;
        const plankLen = (c00.distanceTo(c01) + c10.distanceTo(c11)) * 0.5 * 1.012;
        centerPos.addScaledVector(normalX, plankThickness * 0.5);
        // Пояс красится по общей палитре (plankColors.js): подводная часть —
        // антифолинг, вельсы — чёрные, пояс портов — светлый.
        const plankColor = shadeStrake(strakeBaseColor(row), col, row);
        const isWaterline =
          centerPos.y - plankHeight * 0.5 < 0.85 && centerPos.y + plankHeight * 0.5 > -2.4;
        rawSpecs.push({
          pos: centerPos,
          quat,
          scale: new THREE.Vector3(plankThickness, plankHeight, plankLen),
          color: plankColor,
          isWaterline,
          isDeck: false,
          side,
          row,
          col,
          area: plankHeight * plankLen * 0.7
        });
      }
    }
  }

  // --- Внутренняя обшивка: тёмный дуб изнутри корпуса -------------------------
  // Второй слой в общем InstancedMesh: сквозь пробоину видно стенку трюма,
  // а не небо насквозь; «рентген» просветляет оба слоя, а осколочная волна
  // урона пробивает и обшивку, и подкладку под ней. За пушечными портами
  // подкладки нет — порт проходит насквозь в трюм.
  const LINING_ROWS = 12;
  const LINING_INSET = 0.34;
  const liningBaseColor = new THREE.Color(0x5a4a33);
  for (const side of [-1, 1]) {
    const liningPaths = [];
    for (let b = 0; b <= LINING_ROWS; b++) {
      liningPaths.push(strakeBezierPath(side, 0.05 + (b / LINING_ROWS) * 0.88, LINING_INSET));
    }
    for (let row = 0; row < LINING_ROWS; row++) {
      const c00 = new THREE.Vector3(), c01 = new THREE.Vector3();
      const c10 = new THREE.Vector3(), c11 = new THREE.Vector3();
      const ynMid = 0.05 + ((row + 0.5) / LINING_ROWS) * 0.88;
      for (let col = 0; col < NUM_BAYS; col++) {
        const t0 = bayT(col);
        const t1 = bayT(col + 1);
        liningPaths[row].getPointAt(t0, c00);
        liningPaths[row].getPointAt(t1, c01);
        liningPaths[row + 1].getPointAt(t0, c10);
        liningPaths[row + 1].getPointAt(t1, c11);
        const centerPos = c00.clone().add(c01).add(c10).add(c11).multiplyScalar(0.25);
        const zMid = centerPos.z;
        const bottomY = getKeelYAtZ(zMid);
        const topY = getTopBulwarkYAtZ(zMid);
        if (topY - bottomY < 0.75) continue;
        const isGunportBand = ynMid > 0.64 && ynMid < 0.82;
        if (isGunportBand && gunportZ.some((gz) => Math.abs(zMid - gz) < 0.46)) {
          continue;
        }
        tangentZ.copy(c01).sub(c00).add(c11.clone().sub(c10)).normalize();
        tangentY.copy(c10).sub(c00).add(c11.clone().sub(c01)).normalize();
        if (side > 0) {
          normalX.crossVectors(tangentY, tangentZ).normalize();
        } else {
          normalX.crossVectors(tangentZ, tangentY).normalize();
        }
        basisMat.makeBasis(normalX, tangentY, tangentZ);
        const liningHeight = (c00.distanceTo(c10) + c01.distanceTo(c11)) * 0.5;
        const liningLen = (c00.distanceTo(c01) + c10.distanceTo(c11)) * 0.5 * 1.012;
        const lColor = liningBaseColor.clone();
        lColor.offsetHSL(0, 0, (((col * 5 + row * 3) % 5) - 2) * 0.012);
        rawSpecs.push({
          pos: centerPos,
          quat: new THREE.Quaternion().setFromRotationMatrix(basisMat),
          scale: new THREE.Vector3(0.1, liningHeight, liningLen),
          color: lColor,
          isWaterline: false,
          isDeck: true,
          side,
          row: 40 + row,
          col,
          area: liningHeight * liningLen * 0.7
        });
      }
    }
  }

  // --- Палубный настил (верхняя палуба, шканцы, ют) ---------------------------
  const DECK_COLS = 38;
  const DECK_ROWS = 10;
  for (let dc = 0; dc < DECK_COLS; dc++) {
    const z0 = -18.8 + (dc / DECK_COLS) * 37.6;
    const z1 = -18.8 + ((dc + 1) / DECK_COLS) * 37.6;
    const zMid = (z0 + z1) * 0.5;
    if ((zMid > -3.7 && zMid < -0.7) || (zMid > 3.3 && zMid < 6.3)) continue;
    const halfW = getHalfBeam(zMid, 0.84) - 0.35;
    if (halfW < 0.8) continue;
    const dy0 = getWeatherDeckYAtZ(z0);
    const dy1 = getWeatherDeckYAtZ(z1);
    const pitch = -Math.atan2(dy1 - dy0, z1 - z0);
    const deckY = (dy0 + dy1) * 0.5 + 0.06;
    for (let dr = 0; dr < DECK_ROWS; dr++) {
      const u = ((dr + 0.5) / DECK_ROWS) * 2 - 1;
      const x = u * halfW;
      const camber = (1 - u * u) * 0.22;
      const plankW = (halfW * 2) / DECK_ROWS;
      const plankL = (z1 - z0) * 1.01;
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, 0, -u * 0.06));
      const shade = (dc + dr) % 2 === 0 ? DECK_LIGHT : DECK_DARK;
      rawSpecs.push({
        pos: new THREE.Vector3(x, deckY + camber, zMid),
        quat: q,
        scale: new THREE.Vector3(plankW * 1.03, 0.11, plankL),
        color: new THREE.Color(shade),
        isWaterline: false,
        isDeck: true,
        side: x < 0 ? -1 : 1,
        row: 22 + dr,
        col: dc
      });
    }
  }
  for (const [zStartD, zEndD, yNormD, extraYD, rowBase] of [
    [-19.8, -8, 0.91, 1.98, 32],
    [-20.1, -14.4, 0.96, 3.68, 40]
  ]) {
    const qCols = 14;
    const qRows = 8;
    for (let dc = 0; dc < qCols; dc++) {
      const z0 = zStartD + (dc / qCols) * (zEndD - zStartD);
      const z1 = zStartD + ((dc + 1) / qCols) * (zEndD - zStartD);
      const zMid = (z0 + z1) * 0.5;
      const halfW = getHalfBeam(zMid, yNormD) - 0.32;
      if (halfW < 0.6) continue;
      const dy0 = getWeatherDeckYAtZ(z0) + extraYD;
      const dy1 = getWeatherDeckYAtZ(z1) + extraYD;
      const pitch = -Math.atan2(dy1 - dy0, z1 - z0);
      const deckY = (dy0 + dy1) * 0.5 + 0.04;
      for (let dr = 0; dr < qRows; dr++) {
        const u = ((dr + 0.5) / qRows) * 2 - 1;
        const x = u * halfW;
        const camber = (1 - u * u) * 0.22;
        const plankW = (halfW * 2) / qRows;
        const plankL = (z1 - z0) * 1.01;
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, 0, -u * 0.06));
        const shade = (dc + dr) % 2 === 0 ? DECK_LIGHT : DECK_DARK;
        rawSpecs.push({
          pos: new THREE.Vector3(x, deckY + camber, zMid),
          quat: q,
          scale: new THREE.Vector3(plankW * 1.03, 0.1, plankL),
          color: new THREE.Color(shade),
          isWaterline: false,
          isDeck: true,
          side: x < 0 ? -1 : 1,
          row: rowBase + dr,
          col: dc
        });
      }
    }
  }

  // --- Сборка InstancedMesh ---------------------------------------------------
  const unitPlankGeo = new THREE.BoxGeometry(1, 1, 1);
  const instancedPlankMat = new THREE.MeshStandardMaterial({
    color: 16777215,
    roughness: 0.9,
    metalness: 0,
    transparent: false,
    opacity: 1
  });
  const plankMesh = new THREE.InstancedMesh(unitPlankGeo, instancedPlankMat, rawSpecs.length);
  plankMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < rawSpecs.length; i++) {
    const spec = rawSpecs[i];
    const mat4 = new THREE.Matrix4().compose(spec.pos, spec.quat, spec.scale);
    plankMesh.setMatrixAt(i, mat4);
    plankMesh.setColorAt(i, spec.color);
    planks.push({
      instanceId: i,
      hp: 100,
      maxHp: 100,
      broken: false,
      isWaterline: spec.isWaterline,
      isDeck: spec.isDeck,
      area: spec.area ?? 0.6,
      origPos: spec.pos.clone(),
      origMatrix: mat4.clone(),
      origColor: spec.color.clone(),
      side: spec.side,
      row: spec.row,
      col: spec.col
    });
  }
  plankMesh.instanceMatrix.needsUpdate = true;
  if (plankMesh.instanceColor) {
    plankMesh.instanceColor.needsUpdate = true;
  }
  hullGroup.add(plankMesh);

  // --- Планширь: сплошной поручень поверх фальшборта -------------------------
  // Плавно смыкается с носовыми релингами и кормовой аркой транца.
  for (const side of [-1, 1]) {
    const railPts = [];
    for (let i = 0; i <= 30; i++) {
      const z = 20.35 - (i / 30) * (20.35 + 20.55);
      railPts.push(
        new THREE.Vector3(
          side * getHalfBeam(z, 1) * 0.99,
          getTopBulwarkYAtZ(z) - 0.06,
          z
        )
      );
    }
    const capRail = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPts), 48, 0.12, 8, false),
      mats.darkTrimMat
    );
    hullGroup.add(capRail);
    registerDestructible(`caprail_${side}`, capRail, 70, 14251782, "rail");
  }

  return { planks, plankMesh, plankMaterial: instancedPlankMat, zeroMatrix, decks, floodWaterMesh };
}
