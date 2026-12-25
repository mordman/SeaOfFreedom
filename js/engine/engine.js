/**
 * engine.js — ядро симуляции фрегата.
 *
 * FrigateEngine собирает сцену, строит корабль (корпус, орудия, такелаж),
 * запускает игровой цикл и предоставляет публичный API для интерфейса:
 *   fireAt(x, y)      — одиночный выстрел в точку экрана;
 *   broadside()       — бортовой залп;
 *   reset()           — восстановить корабль;
 *   setAmmo(type)     — тип боеприпаса (round | chain | explosive);
 *   setXray(bool)     — «рентген» корпуса;
 *   setPlaying(bool)  — пауза анимации;
 *   onTelemetry(t)    — колбэк телеметрии (обшивка, затопление, мачты, орудия).
 */

import * as THREE from "three";
import { createEnvironment, updateSea } from "./scene.js";
import { createMaterials } from "./materials.js";
import { buildHull } from "./hull.js";
import { buildCannons } from "./cannons.js";
import { buildRigging } from "./rigging.js";
import { createDamageRegistry } from "./damage.js";
import { updateEffects, updateFloaters, spawnSplinters } from "./effects.js";
import { fireCannonballAt, fireBroadsideSalvo, updateProjectiles } from "./projectiles.js";
import { createOrbitControls } from "./cameraControls.js";
import { KEEL_Y } from "./hullGeometry.js";
import { DEFAULT_SETTINGS, withDefaults } from "./settings.js";

const GRAVITY = 28;
const FLOOD_CAPACITY = 30; // условная «водоизмещающая» ёмкость трюма
const WL_Y = 0.55; // уровень воды относительно ватерлинии

export class FrigateEngine {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{onTelemetry?: (t: object) => void, playing?: boolean}} options
   */
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.onTelemetry = options.onTelemetry ?? null;
    this.playing = options.playing ?? true;
    this.ammoType = "round";
    this.xray = false;
    this.settings = { ...DEFAULT_SETTINGS };

    const { scene, camera, renderer, sea } = createEnvironment(canvas);
    const shipRoot = new THREE.Group();
    scene.add(shipRoot);
    const hullGroup = new THREE.Group();
    shipRoot.add(hullGroup);

    /** Общий контекст мира: доступ к сцене, кораблю и состоянию. */
    this.world = {
      canvas,
      scene,
      camera,
      renderer,
      sea,
      shipRoot,
      hullGroup,
      mats: createMaterials(),
      projectiles: [],
      debrisList: [],
      waterBursts: [],
      floaters: [],
      sternHoles: [],
      raycaster: new THREE.Raycaster(),
      ndc: new THREE.Vector2(),
      ammo: () => this.ammoType,
      settings: () => this.settings
    };

    const { registerDestructible, destructibleItems, destructibleHitMeshes } =
      createDamageRegistry();
    this.world.registerDestructible = registerDestructible;
    this.world.destructibleItems = destructibleItems;
    this.world.destructibleHitMeshes = destructibleHitMeshes;

    Object.assign(this.world, buildHull(this.world));
    this.world.cannonEntries = buildCannons(this.world);
    Object.assign(this.world, buildRigging(this.world));

    // Состояние затопления.
    this.state = {
      floodLevel: 0,
      floodPort: 0,
      floodStar: 0,
      floodFwd: 0,
      floodAft: 0,
      sinkDepth: 0,
      listRoll: 0,
      pitchTrim: 0,
      simTime: 0
    };

    this.controls = createOrbitControls(this.world, (x, y) => this.fireAt(x, y));
    this.controls.attach();

    this.onResize = () => {
      const w = canvas.clientWidth || 640;
      const h = canvas.clientHeight || w * 0.5625;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    window.addEventListener("resize", this.onResize);

    this.lastTime = performance.now();
    this.lastUiSync = 0;
    this.frameId = requestAnimationFrame(this.tick);
  }

  // --- Публичный API -------------------------------------------------------

  setAmmo(type) {
    this.ammoType = type;
  }

  setXray(value) {
    this.xray = value;
  }

  setPlaying(value) {
    this.playing = value;
  }

  /** Обновить настройки прочности/мощности (частично, мгновенно). */
  setSettings(partial) {
    this.settings = withDefaults({ ...this.settings, ...partial });
  }

  fireAt(clientX, clientY) {
    fireCannonballAt(this.world, clientX, clientY);
  }

  broadside() {
    fireBroadsideSalvo(this.world);
  }

  reset() {
    this.resetShip();
  }

  dispose() {
    cancelAnimationFrame(this.frameId);
    this.controls.detach();
    window.removeEventListener("resize", this.onResize);
    this.world.renderer.dispose();
  }

  // --- Игровой цикл ---------------------------------------------------------

  tick = (now) => {
    const dt = Math.min((now - this.lastTime) / 1e3, 0.1);
    this.lastTime = now;

    this.updateXrayTransition(dt);
    if (this.playing) {
      const s = this.state;
      s.simTime += dt;

      updateSea(this.world.sea, s.simTime);
      this.updateCannonRecoil(dt);
      this.updateMasts(dt);
      this.updateSails();
      updateProjectiles(this.world, dt);
      updateEffects(this.world, dt, GRAVITY, s.simTime);
      updateFloaters(this.world, dt, GRAVITY, s.simTime);
      this.updateFlooding(dt);
      this.applyBuoyancy();
      this.syncTelemetry(now);
    }

    this.controls.update(dt, this.state.sinkDepth);
    this.world.renderer.render(this.world.scene, this.world.camera);
    this.frameId = requestAnimationFrame(this.tick);
  };

  /** Плавный переход материалов к «рентгену». */
  updateXrayTransition(dt) {
    const targetOpacity = this.xray ? 0.2 : 1;
    const isXray = this.xray;
    const materials = [this.world.plankMaterial, ...this.world.decks.map((d) => d.material)];
    for (const mat of materials) {
      if (mat.transparent !== isXray || Math.abs(mat.opacity - targetOpacity) > 0.01) {
        mat.transparent = isXray;
        mat.depthWrite = !isXray;
        mat.opacity += (targetOpacity - mat.opacity) * Math.min(1, dt * 10);
        mat.needsUpdate = true;
      }
    }
  }

  /** Откат лафетов после выстрела. */
  updateCannonRecoil(dt) {
    for (const c of this.world.cannonEntries) {
      if (c.item.broken) continue;
      if ((c.item.recoilOffset ?? 0) > 1e-3) {
        c.item.recoilOffset = Math.max(0, (c.item.recoilOffset ?? 0) - dt * 1.15);
        c.group.position.x = c.item.origPos.x - c.side * (c.item.recoilOffset ?? 0);
      }
    }
  }

  /**
   * Падение мачт (в т. ч. после потери ≥5 вант).
   *
   * Мачта ломается в двух местах: нижний сегмент складывается у палубы,
   * а стеньга обрывается на марсе (точка излома), отделяется от корабля
   * и падает в воду, где продолжает плавать как отдельный объект.
   */
  updateMasts(dt) {
    const { destructibleItems, masts } = this.world;
    for (const m of masts) {
      const brokenShrouds = destructibleItems.filter(
        (it) => it.broken && it.id.startsWith(`${m.name}_shroud_`)
      ).length;
      if (!m.broken && brokenShrouds >= 5) {
        m.broken = true;
        m.fallDir = Math.random() < 0.5 ? 1 : -1;
        m.fallRoll = (Math.random() - 0.5) * 0.5;
      }
      if (m.broken) {
        if (m.fallProgress < 1) {
          m.fallProgress = Math.min(1, m.fallProgress + dt * 0.85);
          const ease = m.fallProgress * m.fallProgress;
          m.group.rotation.z = m.fallDir * ease * 1.38;
          m.group.rotation.x = m.fallRoll * ease * 0.8;
        }
        // Стеньга обрывается на марсе по мере падения нижнего сегмента.
        if (!m.detached && m.fallProgress > 0.32) {
          this.detachMastTop(m);
        }
      }
    }
  }

  /**
   * Отрыв стеньги: верхний сегмент (стеньга, реи, паруса, флаг)
   * переводится из дерева корабля в сцену со своей физикой —
   * мачта больше не привязана к корпусу жёстко.
   */
  detachMastTop(m) {
    const { scene, floaters } = this.world;
    m.detached = true;
    const top = m.topGroup;
    // Мировая точка излома — для щепок и всплеска.
    const breakWorld = new THREE.Vector3(0, m.breakY, 0);
    top.localToWorld(breakWorld);
    // Сохраняем мировое преобразование при переподчинении сцене.
    scene.attach(top);
    // Паруса и реи оторванного сегмента обвисают и трепещут как флаги.
    for (const s of m.sails) {
      if (s.mesh.parent === top) s.detached = true;
    }
    const dir = m.fallDir || (Math.random() < 0.5 ? 1 : -1);
    floaters.push({
      obj: top,
      vel: new THREE.Vector3(
        dir * (2.2 + Math.random() * 2.4),
        1.1 + Math.random() * 1.3,
        (Math.random() - 0.5) * 1.6
      ),
      angVel: new THREE.Vector3(
        (Math.random() - 0.5) * 1.4,
        (Math.random() - 0.5) * 2.0,
        dir * (1.2 + Math.random() * 0.9)
      ),
      phase: Math.random() * Math.PI * 2,
      floating: false,
      splashed: false
    });
    spawnSplinters(this.world, breakWorld, 10, new THREE.Color(10118452), false);
  }

  /**
   * Анимация парусов: «пузо» от ветра, флаттер и рваные лоскуты.
   * На сломанной мачте парус обвисает: пузо спадает, полотно
   * провисает тяжёлыми складками и слабо трепещет.
   */
  updateSails() {
    const simTime = this.state.simTime;
    for (const m of this.world.masts) {
      for (const s of m.sails) {
        if (s.torn) continue;
        const posAttr = s.mesh.geometry.attributes.position;
        const orig = s.origPositions;
        const tearPenalty = Math.max(0.28, 1 - s.tearCenters.length * 0.22);
        const limp = s.detached
          ? 0.06
          : m.broken
            ? Math.max(0.1, 0.55 - m.fallProgress * 0.5)
            : 1;
        const windFactor = limp * tearPenalty;
        for (let i = 0; i < posAttr.count; i++) {
          const ox = orig[i * 3];
          const oy = orig[i * 3 + 1];
          const nx = ox / (s.width * 0.5 || 1);
          const ny = oy / (s.height * 0.5 || 1);
          let tearWhip = 0;
          for (const tc of s.tearCenters) {
            const distToTear = Math.hypot(nx - tc.u, ny - tc.v);
            if (distToTear < tc.r + 0.35) {
              tearWhip +=
                Math.sin(simTime * 14 + ox * 2.1 + oy * 1.9) *
                0.48 *
                (1 - distToTear / (tc.r + 0.35));
            }
          }
          const belly = (1 - nx * nx * 0.65) * (1 - ny * ny * 0.72) * 2.35 * windFactor;
          const flutter =
            Math.sin(simTime * 4.2 + ox * 0.55 + oy * 0.42 + s.phase) *
            (s.detached ? 0.22 : 0.34) *
            (s.detached ? 1.9 : windFactor) *
            (1 - Math.abs(ny) * 0.45);
          // Провисание: чем ниже точка полотна, тем сильнее она отвисает к воде.
          const sag = s.detached || m.broken ? (1 - ny) * 0.55 * (s.detached ? 1 : 0.7) : 0;
          posAttr.setZ(i, orig[i * 3 + 2] + belly + flutter + tearWhip - sag * (1 - Math.abs(nx) * 0.4));
        }
        posAttr.needsUpdate = true;
        s.mesh.geometry.computeVertexNormals();
      }
    }
  }

  /**
   * Модель затопления: приток воды через пробоины ниже ватерлинии
   * (с дифферентом по четырём условным отсекам), выравнивание
   * между бортами, работа помпы и рост уровня воды в трюме.
   */
  updateFlooding(dt) {
    const s = this.state;
    const { planks } = this.world;

    let inflowTotal = 0;
    let inflowPort = 0;
    let inflowStar = 0;
    let inflowFwd = 0;
    let inflowAft = 0;
    for (let i = 0; i < planks.length; i++) {
      const p = planks[i];
      if (p.isDeck || !p.broken) continue;
      const depth = WL_Y - (p.origPos.y - s.sinkDepth);
      if (depth <= 0.04) continue;
      const q = 0.9 * Math.sqrt(depth) * (p.area ?? 0.5) * 0.5;
      inflowTotal += q;
      if (p.side < 0) inflowPort += q;
      else inflowStar += q;
      if (p.origPos.z < -2) inflowAft += q;
      else if (p.origPos.z > 2) inflowFwd += q;
      else {
        inflowAft += q * 0.5;
        inflowFwd += q * 0.5;
      }
    }

    // Пробоины транца: разрушенные ряды кормовой стенки ниже ватерлинии
    // пропускают воду прямо в кормовой отсек (дифферент на корму).
    for (const hole of this.world.sternHoles) {
      const depth = WL_Y - (hole.y - s.sinkDepth);
      if (depth <= 0.05) continue;
      const q = 1.15 * Math.sqrt(depth) * (hole.area ?? 1.35);
      inflowTotal += q;
      inflowPort += q * 0.5;
      inflowStar += q * 0.5;
      inflowAft += q;
    }
    if (inflowTotal > 1e-6) {
      const add = inflowTotal * 0.16 * dt;
      const sP = inflowPort / inflowTotal;
      const sS = inflowStar / inflowTotal;
      const sF = inflowFwd / inflowTotal;
      const sA = inflowAft / inflowTotal;
      s.floodPort += add * sP;
      s.floodStar += add * sS;
      s.floodFwd += add * sF;
      s.floodAft += add * sA;
    }

    // Перетекание между бортами.
    const eqFlow = (s.floodPort - s.floodStar) * 0.02 * dt;
    s.floodPort -= eqFlow;
    s.floodStar += eqFlow;

    // Помпа.
    const totalWater = s.floodPort + s.floodStar;
    if (totalWater > 1e-4) {
      const pump = Math.min(totalWater, 0.02 * dt);
      const k = 1 - pump / totalWater;
      s.floodPort *= k;
      s.floodStar *= k;
      s.floodFwd *= k;
      s.floodAft *= k;
    }

    s.floodLevel = Math.min(1, totalWater / FLOOD_CAPACITY);

    // Вода в трюме.
    const floodWaterMesh = this.world.floodWaterMesh;
    if (s.floodLevel > 5e-3) {
      floodWaterMesh.visible = true;
      const hScale = Math.max(0.05, s.floodLevel * 9.5);
      floodWaterMesh.scale.set(1, 1, hScale / 9.4);
      floodWaterMesh.position.y = KEEL_Y + hScale * 0.5;
    }

    // Дифферент и крен от неравномерного затопления.
    // Знак крена: положительный listRoll поднимает правый борт
    // (крен на левый), поэтому затопленный борт даёт отрицательный крен.
    const targetSink = s.floodLevel * 12.2;
    s.sinkDepth += (targetSink - s.sinkDepth) * Math.min(1, dt * 1.8);
    const targetList = THREE.MathUtils.clamp(
      ((s.floodPort - s.floodStar) / FLOOD_CAPACITY) * 1.5,
      -0.48,
      0.48
    );
    s.listRoll += (targetList - s.listRoll) * Math.min(1, dt * 1.5);
    const targetPitch = THREE.MathUtils.clamp(
      ((s.floodFwd - s.floodAft) / FLOOD_CAPACITY) * 0.55,
      -0.3,
      0.3
    );
    s.pitchTrim += (targetPitch - s.pitchTrim) * Math.min(1, dt * 1.5);
  }

  /** Плавучесть: качка на волнах + осадка + крен + дифферент. */
  applyBuoyancy() {
    const s = this.state;
    const { shipRoot } = this.world;
    const buoyancyDamp = Math.max(0.1, 1 - s.floodLevel * 0.85);
    const heave = Math.sin(s.simTime * 1.45) * 0.24 * buoyancyDamp;
    const waveRoll = Math.sin(s.simTime * 1.15) * 0.032 * buoyancyDamp;
    const wavePitch = Math.cos(s.simTime * 0.95) * 0.022 * buoyancyDamp;
    shipRoot.position.y = heave - s.sinkDepth;
    shipRoot.rotation.z = s.listRoll + waveRoll;
    shipRoot.rotation.x = s.pitchTrim + wavePitch;
  }

  /** Телеметрия в интерфейс (не чаще ~14 раз в секунду). */
  syncTelemetry(now) {
    if (!this.onTelemetry) return;
    if (now - this.lastUiSync <= 70) return;
    this.lastUiSync = now;
    const s = this.state;
    const { planks, masts, cannonEntries } = this.world;
    let hullPlankCount = 0;
    let brokenHullPlanks = 0;
    for (const p of planks) {
      if (!p.isDeck) {
        hullPlankCount++;
        if (p.broken) brokenHullPlanks++;
      }
    }
    const integrity = hullPlankCount > 0 ? Math.max(0, 1 - brokenHullPlanks / hullPlankCount) : 1;
    this.onTelemetry({
      integrity,
      flooding: s.floodLevel,
      mastsIntact: masts.filter((m) => !m.broken).length,
      gunsIntact: cannonEntries.filter((c) => !c.item.broken).length,
      isSunk: s.floodLevel >= 0.96
    });
  }

  /** Полное восстановление корабля после боя. */
  resetShip() {
    const s = this.state;
    s.floodLevel = 0;
    s.floodPort = 0;
    s.floodStar = 0;
    s.floodFwd = 0;
    s.floodAft = 0;
    s.sinkDepth = 0;
    s.listRoll = 0;
    s.pitchTrim = 0;

    const { shipRoot, planks, plankMesh, destructibleItems, masts, floodWaterMesh } = this.world;
    shipRoot.position.set(0, 0, 0);
    shipRoot.rotation.set(0, 0, 0);

    for (const p of planks) {
      p.hp = p.maxHp;
      p.broken = false;
      plankMesh.setMatrixAt(p.instanceId, p.origMatrix);
      plankMesh.setColorAt(p.instanceId, p.origColor);
    }
    plankMesh.instanceMatrix.needsUpdate = true;
    if (plankMesh.instanceColor) {
      plankMesh.instanceColor.needsUpdate = true;
    }

    for (const item of destructibleItems) {
      item.hp = item.maxHp;
      item.broken = false;
      item.recoilOffset = 0;
      item.object.visible = true;
      item.object.position.copy(item.origPos);
      item.object.rotation.copy(item.origRot);
    }

    for (const m of masts) {
      m.hp = m.maxHp;
      m.broken = false;
      m.fallProgress = 0;
      m.detached = false;
      m.group.rotation.set(0, 0, 0);
      // Стеньга возвращается на мачту в исходное положение.
      if (m.topGroup.parent !== m.group) {
        m.group.add(m.topGroup);
      }
      m.topGroup.position.copy(m.topOrigPos);
      m.topGroup.quaternion.copy(m.topOrigQuat);
      for (const sl of m.sails) {
        sl.hp = sl.maxHp;
        sl.torn = false;
        sl.detached = false;
        sl.tearCenters = [];
        sl.mesh.visible = true;
        sl.mesh.geometry.setIndex(sl.baseIndices);
        sl.mesh.geometry.computeVertexNormals();
      }
    }

    for (const proj of this.world.projectiles) this.world.scene.remove(proj.mesh);
    this.world.projectiles.length = 0;
    for (const d of this.world.debrisList) this.world.scene.remove(d.mesh);
    this.world.debrisList.length = 0;
    for (const w of this.world.waterBursts) this.world.scene.remove(w.mesh);
    this.world.waterBursts.length = 0;
    // Плавающие обломки мачт убираются вместе с остальными эффектами:
    // сами стеньги возвращаются на мачты в цикле выше.
    for (const f of this.world.floaters) this.world.scene.remove(f.obj);
    this.world.floaters.length = 0;
    this.world.sternHoles.length = 0;

    floodWaterMesh.visible = false;
    floodWaterMesh.scale.set(1, 1, 0.01);

    this.onTelemetry?.({
      integrity: 1,
      flooding: 0,
      mastsIntact: masts.length,
      gunsIntact: this.world.cannonEntries.length,
      isSunk: false
    });
  }
}
