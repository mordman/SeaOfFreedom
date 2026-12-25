/**
 * cannons.js — орудийные батареи фрегата.
 *
 * 22 основных пушки на верхней палубе (11 на борт) и 4 лёгкие
 * пушки на шканцах. Каждое орудие — разрушаемый узел: лафет,
 * ствол, казённик, дуло, колесо и breech-брашпиль.
 */

import * as THREE from "three";
import { createSmoothTimber } from "./hull.js";
import { getHalfBeam, getWeatherDeckYAtZ } from "./hullGeometry.js";

/**
 * Строит все орудия и возвращает список cannonEntries:
 * { side, pos, dir, barrel, group, item }.
 */
export function buildCannons(world) {
  const { hullGroup, mats, registerDestructible } = world;
  const cannonEntries = [];

  const createCannonAssembly = (id, side, cz, deckY, halfBeamAtZ, scaleFactor) => {
    const beamX = halfBeamAtZ - 0.92 * scaleFactor;
    const cGroup = new THREE.Group();
    cGroup.position.set(side * beamX, deckY, cz);

    const leftCheek = createSmoothTimber(
      1.32 * scaleFactor,
      0.48 * scaleFactor,
      0.16 * scaleFactor,
      mats.carriageMat
    );
    leftCheek.position.set(0, 0.34 * scaleFactor, -0.26 * scaleFactor);
    cGroup.add(leftCheek);
    const rightCheek = createSmoothTimber(
      1.32 * scaleFactor,
      0.48 * scaleFactor,
      0.16 * scaleFactor,
      mats.carriageMat
    );
    rightCheek.position.set(0, 0.34 * scaleFactor, 0.26 * scaleFactor);
    cGroup.add(rightCheek);
    const transomBlock = createSmoothTimber(
      0.24 * scaleFactor,
      0.38 * scaleFactor,
      0.64 * scaleFactor,
      mats.carriageMat
    );
    transomBlock.position.set(side * 0.35 * scaleFactor, 0.32 * scaleFactor, 0);
    cGroup.add(transomBlock);

    const wheelGeo = new THREE.CylinderGeometry(
      0.17 * scaleFactor,
      0.17 * scaleFactor,
      0.13 * scaleFactor,
      12
    );
    wheelGeo.rotateX(Math.PI / 2);
    for (const wx of [-0.4, 0.4]) {
      for (const wz of [-0.36, 0.36]) {
        const w = new THREE.Mesh(wheelGeo, mats.darkTrimMat);
        w.position.set(wx * scaleFactor, 0.17 * scaleFactor, wz * scaleFactor);
        cGroup.add(w);
      }
    }

    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(
        0.14 * scaleFactor,
        0.24 * scaleFactor,
        2.55 * scaleFactor,
        14
      ),
      mats.ironMat
    );
    barrel.rotation.z = -side * (Math.PI / 2 - 0.05);
    barrel.position.set(side * 0.42 * scaleFactor, 0.66 * scaleFactor, 0);

    const cascabel = new THREE.Mesh(
      new THREE.SphereGeometry(0.14 * scaleFactor, 10, 10),
      mats.ironMat
    );
    cascabel.position.set(0, -1.36 * scaleFactor, 0);
    barrel.add(cascabel);
    const muzzleRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.16 * scaleFactor, 0.035 * scaleFactor, 8, 14),
      mats.ironMat
    );
    muzzleRing.rotation.x = Math.PI / 2;
    muzzleRing.position.set(0, 1.24 * scaleFactor, 0);
    barrel.add(muzzleRing);
    cGroup.add(barrel);

    const breechCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.72 * scaleFactor, 0.45 * scaleFactor, -0.45 * scaleFactor),
      new THREE.Vector3(-side * 0.88 * scaleFactor, 0.58 * scaleFactor, 0),
      new THREE.Vector3(side * 0.72 * scaleFactor, 0.45 * scaleFactor, 0.45 * scaleFactor)
    ]);
    const breechRope = new THREE.Mesh(
      new THREE.TubeGeometry(breechCurve, 12, 0.035 * scaleFactor, 6, false),
      mats.riggingMat
    );
    cGroup.add(breechRope);
    hullGroup.add(cGroup);

    const item = registerDestructible(id, cGroup, 85, 10033947, "cannon", {
      barrelMesh: barrel,
      recoilOffset: 0
    });
    cannonEntries.push({
      side,
      pos: new THREE.Vector3(
        side * (beamX + 1.65 * scaleFactor),
        deckY + 0.8 * scaleFactor,
        cz
      ),
      dir: new THREE.Vector3(side, 0.07, 0).normalize(),
      barrel,
      group: cGroup,
      item
    });
  };

  const cannonZPositions = [
    -13.2, -10.4, -7.6, -4.8, -2, 0.8, 3.6, 6.4, 9.2, 12, 14.8
  ];
  for (const side of [-1, 1]) {
    cannonZPositions.forEach((cz, idx) => {
      createCannonAssembly(
        `main_cannon_${side}_${idx}`,
        side,
        cz,
        getWeatherDeckYAtZ(cz) + 0.14,
        getHalfBeam(cz, 0.84),
        1
      );
    });
    [-10.2, -12.8].forEach((qcz, qidx) => {
      createCannonAssembly(
        `qd_cannon_${side}_${qidx}`,
        side,
        qcz,
        getWeatherDeckYAtZ(qcz) + 2.08,
        getHalfBeam(qcz, 0.91),
        0.78
      );
    });
  }

  return cannonEntries;
}
