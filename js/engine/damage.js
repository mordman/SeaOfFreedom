/**
 * damage.js — реестр разрушаемых объектов и применение урона.
 *
 * Радиусы и урон зависят от типа боеприпаса:
 *  - round     («Ядро»):     урон обшивке, средний по мачтам/реквизиту;
 *  - chain     («Книппель»): слаб по корпусу, вырывает такелаж и рвёт паруса;
 *  - explosive («Бомба»):    большой радиус, поджигает и выбивает детали.
 */

import * as THREE from "three";
import { spawnSplinters } from "./effects.js";
import { DEFAULT_SETTINGS } from "./settings.js";

/**
 * Создаёт реестр разрушаемых узлов. registerDestructible вызывается
 * при строительстве корабля и связывает меши с их «здоровьем».
 */
export function createDamageRegistry() {
  const destructibleItems = [];
  const destructibleHitMeshes = [];
  const registerDestructible = (id, object, maxHp, colorHex, kind, extra) => {
    const item = {
      id,
      object,
      hp: maxHp,
      maxHp,
      broken: false,
      origPos: object.position.clone(),
      origRot: object.rotation.clone(),
      color: new THREE.Color(colorHex),
      kind,
      recoilOffset: 0,
      ...extra
    };
    destructibleItems.push(item);
    object.traverse((child) => {
      if (child.isMesh) {
        child.userData = { ...child.userData, destructible: item };
        destructibleHitMeshes.push(child);
      }
    });
    return item;
  };
  return { destructibleItems, destructibleHitMeshes, registerDestructible };
}

const scorchColor = new THREE.Color(1841431);
const tmpColor = new THREE.Color();
const tmpItemWorld = new THREE.Vector3();
const tmpSailWorld = new THREE.Vector3();
const tmpVec = new THREE.Vector3();

/** Разрыв паруса: дыра в геометрии + урон полотну. dmgScale — множитель
 *  от настроек (мощность залпа / прочность парусины). */
function applySailTear(sail, worldHitPoint, ammoType, dmgScale = 1) {
  const localPt = sail.mesh.worldToLocal(worldHitPoint.clone());
  const u = localPt.x / (sail.width * 0.5 || 1);
  const v = localPt.y / (sail.height * 0.5 || 1);
  const tearRadius = ammoType === "chain" ? 0.42 : ammoType === "explosive" ? 0.44 : 0.26;
  sail.tearCenters.push({ u, v, r: tearRadius });
  // Книппель слаб против самого полотна: он вырывает обрывки и такелаж,
  // а не рвёт парус в лоскуты (это дело ядер и бомб).
  const dmg = (ammoType === "chain" ? 36 : ammoType === "explosive" ? 55 : 32) * dmgScale;
  sail.hp = Math.max(0, sail.hp - dmg);

  // Перестраиваем индексы, вырезая четырёхугольники внутри дыр.
  const newIndices = [];
  const stride = sail.segW + 1;
  for (let iy = 0; iy < sail.segH; iy++) {
    for (let ix = 0; ix < sail.segW; ix++) {
      const nu = ((ix + 0.5) / sail.segW) * 2 - 1;
      const nv = 1 - ((iy + 0.5) / sail.segH) * 2;
      let isHole = false;
      for (const tc of sail.tearCenters) {
        if (Math.hypot(nu - tc.u, nv - tc.v) < tc.r) {
          isHole = true;
          break;
        }
      }
      if (isHole) continue;
      const a = iy * stride + ix;
      const b = a + 1;
      const c = (iy + 1) * stride + ix;
      const d = c + 1;
      newIndices.push(a, c, b, b, c, d);
    }
  }
  sail.mesh.geometry.setIndex(newIndices);
  sail.mesh.geometry.computeVertexNormals();

  if (sail.hp <= 0 || sail.tearCenters.length >= 4) {
    sail.torn = true;
    sail.mesh.visible = false;
  }
}

/**
 * Применяет урон в мировой точке попадания.
 * directObj — объект, в который попали напрямую (для прямого урона),
 * instanceId — индекс инстанса для обшивки.
 */
export function applyDamageAtPoint(world, worldHitPoint, ammoType, directObj, instanceId) {
  const { shipRoot, planks, plankMesh, zeroMatrix, destructibleItems, masts } = world;
  const localHit = shipRoot.worldToLocal(worldHitPoint.clone());

  // Настройки прочности/мощности применяются к каждому новому попаданию.
  const cfg = world.settings?.() ?? DEFAULT_SETTINGS;
  const fp = cfg.firepower ?? 1;
  const hullScale = fp / (cfg.hullStrength ?? 1);
  const mastScale = fp / (cfg.mastStrength ?? 1);
  const sailScale = fp / (cfg.sailStrength ?? 1);

  const hullRadius = ammoType === "explosive" ? 2.65 : ammoType === "round" ? 1.38 : 0.92;
  const hullDmg = (ammoType === "explosive" ? 145 : ammoType === "round" ? 125 : 48) * hullScale;
  const mastRadius = ammoType === "chain" ? 5.2 : ammoType === "explosive" ? 4.2 : 2.1;
  const mastDmg = (ammoType === "chain" ? 120 : ammoType === "explosive" ? 85 : 55) * mastScale;
  const propRadius = ammoType === "explosive" ? 3.4 : ammoType === "chain" ? 2.6 : 1.95;
  const propDmg = (ammoType === "explosive" ? 140 : ammoType === "chain" ? 105 : 85) * fp;

  let matrixDirty = false;
  let colorDirty = false;

  // Прямое попадание в доску обшивки.
  if (directObj === plankMesh && instanceId !== undefined && instanceId >= 0 && instanceId < planks.length) {
    const p = planks[instanceId];
    if (!p.broken) {
      p.hp -= hullDmg;
      if (p.hp <= 0) {
        p.broken = true;
        plankMesh.setMatrixAt(p.instanceId, zeroMatrix);
        matrixDirty = true;
        const wp = p.origPos.clone().applyMatrix4(shipRoot.matrixWorld);
        // Книппель вырывает доски с обильной щепой: цепь рвёт крепления.
        const cnt = ammoType === "explosive" ? 8 : ammoType === "chain" ? 8 : 5;
        spawnSplinters(world, wp, cnt, p.origColor, ammoType === "explosive");
      } else {
        tmpColor.copy(p.origColor).lerp(scorchColor, 0.55);
        plankMesh.setColorAt(p.instanceId, tmpColor);
        colorDirty = true;
      }
    }
  }

  // Осколочное повреждение досок вокруг точки.
  // Прямо пробитая доска здесь не учитывается: она уже получила полный урон.
  const directPlank =
    directObj === plankMesh && instanceId !== undefined && instanceId >= 0 && instanceId < planks.length
      ? planks[instanceId]
      : null;
  for (let i = 0; i < planks.length; i++) {
    const p = planks[i];
    if (p.broken || p === directPlank) continue;
    const d = p.origPos.distanceTo(localHit);
    if (d < hullRadius) {
      const falloff = 1 - d / hullRadius;
      p.hp -= hullDmg * falloff;
      if (p.hp <= 0) {
        p.broken = true;
        plankMesh.setMatrixAt(p.instanceId, zeroMatrix);
        matrixDirty = true;
        if (i % 2 === 0) {
          const wp = p.origPos.clone().applyMatrix4(shipRoot.matrixWorld);
          spawnSplinters(world, wp, ammoType === "explosive" ? 5 : 3, p.origColor, ammoType === "explosive");
        }
      } else {
        const dmgFrac = 1 - p.hp / p.maxHp;
        tmpColor.copy(p.origColor).lerp(scorchColor, Math.min(0.75, dmgFrac * 0.8));
        plankMesh.setColorAt(p.instanceId, tmpColor);
        colorDirty = true;
      }
    }
  }
  if (matrixDirty) plankMesh.instanceMatrix.needsUpdate = true;
  if (colorDirty && plankMesh.instanceColor) plankMesh.instanceColor.needsUpdate = true;

  // Разрушаемые узлы (пушки, переборки, такелаж, декор).
  const hitDestructible = directObj?.userData?.destructible;
  for (const item of destructibleItems) {
    if (item.broken) continue;
    item.object.getWorldPosition(tmpItemWorld);
    const dist = tmpItemWorld.distanceTo(worldHitPoint);
    const isDirect = hitDestructible === item;
    if (isDirect || dist < propRadius) {
      const falloff = isDirect ? 1 : Math.max(0.25, 1 - dist / propRadius);
      item.hp -= propDmg * falloff;
      if (item.hp <= 0) {
        item.broken = true;
        item.object.visible = false;
        // Разрушенная доска транца ниже ватерлинии — пробоина в корму:
        // вода начинает поступать в трюм через разрушенный ряд.
        if (item.kind === "stern" && item.isSternHole && world.sternHoles) {
          world.sternHoles.push({ y: item.holeY ?? 2, area: item.holeArea ?? 1.35 });
        }
        spawnSplinters(
          world,
          tmpItemWorld,
          item.kind === "cannon" || item.kind === "stern" ? 12 : 7,
          item.color,
          ammoType === "explosive"
        );
      } else {
        if (item.kind !== "stern") {
          item.object.rotation.y += (Math.random() - 0.5) * 0.22;
          item.object.rotation.z += (Math.random() - 0.5) * 0.14;
        }
        spawnSplinters(world, tmpItemWorld, 3, item.color, false);
      }
    }
  }

  // Паруса: прямой и дистанционный разрыв. Книппель рвёт полотно слабее,
  // зато отрывает целые лоскуты парусины — вокруг дыры летят обрывки.
  if (directObj?.userData?.type === "sail") {
    const sEntry = directObj.userData.sail;
    if (!sEntry.torn) {
      applySailTear(sEntry, worldHitPoint, ammoType, sailScale);
      spawnSplinters(world, worldHitPoint, 4, new THREE.Color(16708551), false);
      if (ammoType === "chain") {
        // Клочья парусины в точке разрыва.
        spawnSplinters(world, worldHitPoint, 9, new THREE.Color(15983364), false);
      }
    }
  }
  for (const m of masts) {
    for (const s of m.sails) {
      if (s.torn) continue;
      // Уже разорванный прямым попаданием парус не рвём повторно.
      if (directObj?.userData?.sail === s) continue;
      s.mesh.getWorldPosition(tmpSailWorld);
      if (tmpSailWorld.distanceTo(worldHitPoint) < mastRadius * 1.15) {
        applySailTear(s, worldHitPoint, ammoType, sailScale);
      }
    }
  }

  // Мачты: прямой и дистанционный урон, падение при разрушении.
  if (directObj?.userData?.type === "mast") {
    const m = directObj.userData.mast;
    if (!m.broken) {
      m.hp -= mastDmg;
      spawnSplinters(world, worldHitPoint, 8, new THREE.Color(10118452), ammoType === "explosive");
      if (m.hp <= 0) {
        m.broken = true;
        m.fallDir = Math.random() < 0.5 ? 1 : -1;
        m.fallRoll = (Math.random() - 0.5) * 0.5;
      }
    }
  }
  for (const m of masts) {
    if (m.broken) continue;
    m.group.getWorldPosition(tmpVec);
    tmpVec.y += 12;
    const d = tmpVec.distanceTo(worldHitPoint);
    if (d < mastRadius) {
      const falloff = 1 - d / mastRadius;
      m.hp -= mastDmg * falloff;
      if (m.hp <= 0) {
        m.broken = true;
        m.fallDir = Math.random() < 0.5 ? 1 : -1;
        m.fallRoll = (Math.random() - 0.5) * 0.5;
        spawnSplinters(world, tmpVec, 12, new THREE.Color(10118452), ammoType === "explosive");
      }
    }
  }

  if (ammoType === "explosive") {
    spawnSplinters(world, worldHitPoint, 14, new THREE.Color(16347926), true);
  }
}
