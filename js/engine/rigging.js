/**
 * rigging.js — мачты, паруса и стоячий такелаж.
 *
 * Три мачты (фок, грот, бизань), каждая собрана из двух сегментов:
 *  - lowerGroup: нижняя мачта + марс (складывается у палубы при падении);
 *  - topGroup:   стеньга, флаг, реи и паруса (обламывается на точке излома,
 *                отрывается от корабля и плавает на воде отдельно).
 * Ванты и штаги крепятся к корпусу, а не к мачте: падение мачты не тянет
 * такелаж за собой — он обрывается. Парус — сетка, вершины которой
 * анимируются «ветром» и рвутся ядрами (дыры вырезаются из индексов).
 */

import * as THREE from "three";
import { getHalfBeam, getWeatherDeckYAtZ } from "./hullGeometry.js";

/**
 * Строит такелаж и возвращает { masts, mastHitMeshes, sailHitMeshes }.
 */
export function buildRigging(world) {
  const { hullGroup, mats, registerDestructible } = world;
  const masts = [];
  const mastHitMeshes = [];
  const sailHitMeshes = [];

  const createMastAssembly = (name, zPos, baseY, totalHeight, yardWidths, yardHeights, sailHeights) => {
    const mGroup = new THREE.Group();
    mGroup.position.set(0, baseY, zPos);
    hullGroup.add(mGroup);
    const hitBoxes = [];

    const lowerH = totalHeight * 0.54;
    const topH = totalHeight * 0.48;
    const breakY = lowerH * 0.92; // точка излома между сегментами

    // --- Нижний сегмент: нижняя мачта + марс ---------------------------------
    const lowerGroup = new THREE.Group();
    mGroup.add(lowerGroup);

    const lowerMast = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.44, lowerH, 12),
      mats.mastWoodMat
    );
    lowerMast.position.y = lowerH / 2;
    lowerGroup.add(lowerMast);
    hitBoxes.push(lowerMast);

    const fightingTop = new THREE.Mesh(
      new THREE.CylinderGeometry(1.32, 1.15, 0.24, 16),
      mats.darkTrimMat
    );
    fightingTop.scale.set(1.05, 1, 0.82);
    fightingTop.position.y = lowerH * 0.96;
    lowerGroup.add(fightingTop);
    hitBoxes.push(fightingTop);

    // --- Верхний сегмент: стеньга + флаг + часть реев и парусов --------------
    const topGroup = new THREE.Group();
    topGroup.position.y = breakY;
    mGroup.add(topGroup);
    // Исходное локальное положение — для восстановления после отрыва.
    const topOrigPos = topGroup.position.clone();
    const topOrigQuat = topGroup.quaternion.clone();

    const topMast = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.27, topH, 10),
      mats.mastWoodMat
    );
    topMast.position.y = topH / 2;
    topGroup.add(topMast);
    hitBoxes.push(topMast);

    const flagMat = new THREE.MeshStandardMaterial({
      color: 14427686,
      roughness: 0.85,
      metalness: 0,
      side: THREE.DoubleSide
    });
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 0.72, 8, 1), flagMat);
    flag.position.set(1.4, topH - 0.38, 0);
    topGroup.add(flag);

    // Ванты: 6 на борт, от фальшборта к топу мачты. Крепятся к корпусу
    // (hullGroup), поэтому падающая мачта не тащит их с собой.
    for (const side of [-1, 1]) {
      const beamW = getHalfBeam(zPos, 0.84) - 0.15;
      [-1.4, -0.84, -0.28, 0.28, 0.84, 1.4].forEach((dz, sIdx) => {
        const start = new THREE.Vector3(side * beamW, baseY + 0.4, zPos + dz);
        const end = new THREE.Vector3(side * 0.85, baseY + lowerH * 0.95, zPos + dz * 0.28);
        const dist = start.distanceTo(end);
        const shroud = new THREE.Mesh(
          new THREE.CylinderGeometry(0.045, 0.045, dist, 6),
          mats.riggingMat
        );
        shroud.position.copy(start).lerp(end, 0.5);
        shroud.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          end.clone().sub(start).normalize()
        );
        hullGroup.add(shroud);
        registerDestructible(
          `${name}_shroud_${side}_${sIdx}`,
          shroud,
          35,
          4140577,
          "rigging",
          { shroudStart: start.clone(), shroudEnd: end.clone() }
        );
      });
    }

    // Реи и паруса: нижний рей остаётся на нижнем сегменте,
    // остальные уходят на верхний (с поправкой на его базу).
    const sails = [];
    for (let i = 0; i < yardWidths.length; i++) {
      const yw = yardWidths[i];
      const yh = yardHeights[i];
      const sh = sailHeights[i];
      const onTop = yh > breakY;
      const seg = onTop ? topGroup : lowerGroup;
      const segOff = onTop ? breakY : 0;

      const yard = new THREE.Mesh(
        new THREE.CylinderGeometry(0.09, 0.16, yw, 12),
        mats.darkTrimMat
      );
      yard.rotation.z = Math.PI / 2;
      yard.position.set(0, yh - segOff, 0.36);
      seg.add(yard);
      hitBoxes.push(yard);
      registerDestructible(`${name}_yard_${i}`, yard, 75, 2365200, "yard");

      const segW = 18;
      const segH = 14;
      const sailGeo = new THREE.PlaneGeometry(yw * 0.92, sh, segW, segH);
      const origPos = new Float32Array(sailGeo.attributes.position.array);
      const baseIndices = Array.from(sailGeo.index.array);
      const sailMat = new THREE.MeshStandardMaterial({
        color: 16708551,
        roughness: 0.92,
        metalness: 0,
        side: THREE.DoubleSide
      });
      const sailMesh = new THREE.Mesh(sailGeo, sailMat);
      sailMesh.position.set(0, yh - segOff - sh * 0.5 - 0.1, 0.42);
      seg.add(sailMesh);
      hitBoxes.push(sailMesh);

      const sailEntry = {
        mesh: sailMesh,
        origPositions: origPos,
        width: yw * 0.92,
        height: sh,
        phase: i * 1.4 + zPos * 0.25,
        segW,
        segH,
        hp: 100,
        maxHp: 100,
        torn: false,
        detached: false,
        tearCenters: [],
        baseIndices
      };
      sailMesh.userData = { type: "sail", sail: sailEntry };
      sailHitMeshes.push(sailMesh);
      sails.push(sailEntry);
    }

    const mastEntry = {
      name,
      group: mGroup,
      lowerGroup,
      topGroup,
      topOrigPos,
      topOrigQuat,
      breakY,
      hp: 100,
      maxHp: 100,
      broken: false,
      fallProgress: 0,
      fallDir: 1,
      fallRoll: 0.25,
      detached: false,
      piece: null,
      sails,
      hitBoxes
    };
    for (const hb of hitBoxes) {
      // Парус остаётся парусом: тип "sail" не затирается типом мачты,
      // иначе прямые попадания в полотно не считаются разрывом паруса.
      hb.userData =
        hb.userData?.type === "sail"
          ? { ...hb.userData, mast: mastEntry }
          : { ...hb.userData, type: "mast", mast: mastEntry };
      mastHitMeshes.push(hb);
    }
    masts.push(mastEntry);
  };

  createMastAssembly(
    "Foremast",
    10.8,
    getWeatherDeckYAtZ(10.8),
    33.5,
    [16.2, 11.8, 7.6],
    [16.5, 27.5, 32.8],
    [10.8, 9.2, 4.4]
  );
  createMastAssembly(
    "Mainmast",
    -0.8,
    getWeatherDeckYAtZ(-0.8),
    38.5,
    [19.4, 14.2, 9.2],
    [18.8, 31.2, 37.6],
    [12.4, 10.6, 5.2]
  );
  createMastAssembly(
    "Mizzenmast",
    -12.4,
    getWeatherDeckYAtZ(-12.4) + 1.95,
    26.5,
    [12.4, 8.8],
    [13.2, 22.8],
    [8.6, 7.4]
  );

  // Стоячий такелаж: штаги между мачтами (крепятся к корпусу).
  const staySpecs = [
    [
      "forestay_lower",
      new THREE.Vector3(0, getWeatherDeckYAtZ(10.8) + 17.5, 10.8),
      new THREE.Vector3(0, 10.2, 27.5)
    ],
    [
      "maintop_stay",
      new THREE.Vector3(0, getWeatherDeckYAtZ(-0.8) + 20.5, -0.8),
      new THREE.Vector3(0, getWeatherDeckYAtZ(10.8) + 17.5, 10.8)
    ],
    [
      "mizzen_stay",
      new THREE.Vector3(0, getWeatherDeckYAtZ(-12.4) + 14.5, -12.4),
      new THREE.Vector3(0, getWeatherDeckYAtZ(-0.8) + 18.2, -0.8)
    ]
  ];
  for (const [sid, sStart, sEnd] of staySpecs) {
    const dist = sStart.distanceTo(sEnd);
    const stayMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.055, dist, 6),
      mats.riggingMat
    );
    stayMesh.position.copy(sStart).lerp(sEnd, 0.5);
    stayMesh.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      sEnd.clone().sub(sStart).normalize()
    );
    hullGroup.add(stayMesh);
    registerDestructible(sid, stayMesh, 45, 4140577, "rigging", {
      shroudStart: sStart,
      shroudEnd: sEnd
    });
  }

  return { masts, mastHitMeshes, sailHitMeshes };
}
