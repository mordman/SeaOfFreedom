// src/destruction.js
// Обработка попаданий по секциям: урон материалу, удаление разрушенных секций (реальные сквозные
// дыры), спавн физических 3D-обломков в Rapier3D с плавучестью, регистрация пробоин и вторичных
// осколков с внутренней стороны борта. Каскадное разрушение мачт (нижняя мачта тянет за собой
// стеньгу, реи, паруса и ванты).
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';

const RHO_WATER = 1025;
const G = 9.81;
const MAX_DEBRIS = 240;

export class DestructionSystem {
  constructor(world, scene, ocean, effects, params) {
    this.world = world;
    this.scene = scene;
    this.ocean = ocean;
    this.effects = effects;
    this.params = params;      // { hullStrength, mastStrength, ... } — общие настройки GUI
    this.ships = [];
    this.debris = [];
    this._geoCache = new Map();
    this.matWoodDebris = new THREE.MeshStandardMaterial({ color: 0x8a6238, roughness: 0.85 });
    this.matPineDebris = new THREE.MeshStandardMaterial({ color: 0xb08a58, roughness: 0.8 });
    this.matSailDebris = new THREE.MeshStandardMaterial({ color: 0xd8cdb2, roughness: 0.95, side: THREE.DoubleSide });
    this.matIronDebris = new THREE.MeshStandardMaterial({ color: 0x2b2b30, roughness: 0.5, metalness: 0.8 });
    this._tmpQ = new THREE.Quaternion();
    this._tmpV = new THREE.Vector3();
  }

  registerShip(ship) {
    this.ships.push(ship);
    ship.onDestroyedSection = (sec) => this._onDestroyed(ship, sec);
  }

  _onDestroyed(ship, sec) {
    if (this.effects && this.effects.onShipEvent) this.effects.onShipEvent(ship, sec);
  }

  /**
   * Попадание снаряда в секцию.
   * @param {Ship} ship
   * @param {object} section
   * @param {THREE.Vector3} worldPoint точка попадания
   * @param {THREE.Vector3} dir нормализованное направление полета снаряда
   * @param {number} energyKJ кинетическая энергия, кДж
   * @param {string} ammoType 'ball' | 'chain' | 'grape' (этап 1: ball; остальные заложены)
   * @returns {number} остаточная энергия после пробития (кДж), 0 если снаряд остановлен
   */
  applyHit(ship, section, worldPoint, dir, energyKJ, ammoType = 'ball') {
    if (!section.alive) return energyKJ;
    const strengthMul = (section.kind.startsWith('mast') || section.kind === 'yard' || section.kind === 'bowsprit')
      ? this.params.mastStrength : this.params.hullStrength;
    const ammoWoodFactor = ammoType === 'chain' ? 0.25 : 1.0;
    const damage = energyKJ * 7.0 * ammoWoodFactor / Math.max(0.2, strengthMul);
    section.health -= damage;

    // пыль/щепки в точке удара даже без разрушения
    this.effects.woodBurst(worldPoint, dir, Math.min(1, energyKJ / 18));

    if (section.health <= 0) {
      this.destroySection(ship, section, worldPoint, dir, energyKJ);
    } else if (section.isHull) {
      // сотрясение борта: пара щепок
      this.spawnDebris(ship, worldPoint, dir, 2, 'oak', 0.5);
    }

    // сопротивление материала при пробитии навылет
    const spent = section.resistance * Math.max(0.2, strengthMul);
    return Math.max(0, energyKJ - spent);
  }

  destroySection(ship, section, worldPoint, dir, energyKJ = 12) {
    if (!section.alive) return;
    section.alive = false;
    section.health = 0;
    section.mesh.removeFromParent();

    const center = section.box.getCenter(new THREE.Vector3());
    const size = section.box.getSize(new THREE.Vector3());
    const shipQ = ship.group.quaternion;
    const worldCenter = center.clone().applyQuaternion(shipQ).add(ship.group.position);
    const impact = worldPoint || worldCenter;

    // ---- каскады ----
    if (section.kind === 'mastLower' || section.kind === 'mastTop') {
      const mast = ship.masts[section.mastId];
      for (const s of mast.sections) {
        if (s.alive && (section.kind === 'mastLower' || s.tier >= section.tier)) {
          if (s !== section) this.destroySection(ship, s, null, dir, energyKJ * 0.6);
        }
      }
      if (section.kind === 'mastLower' && mast.rigging) mast.rigging.visible = false;
      // крупные обломки мачты/рей
      this.spawnMastWreck(ship, section, worldCenter, dir);
      this._onDestroyed(ship, section);
      return;
    }

    // ---- обломки по материалу и размеру ----
    const volume = Math.max(0.02, size.x * size.y * size.z);
    const count = THREE.MathUtils.clamp(Math.round(volume * 6) + 3, 3, 10);
    this.spawnDebris(ship, impact, dir, count, section.material, Math.min(1.6, volume));

    // ---- сквозная пробоина в корпусе ----
    if (section.isHull && section.breachArea) {
      // локальные координаты пробоины = центр секции, чуть внутрь борта
      const local = center.clone();
      if (section.side) local.z -= Math.sign(section.side) * 0.15;
      ship.breaches.push({ x: local.x, y: local.y, z: local.z, area: section.breachArea, submerged: false });
      // вторичные осколки с ВНУТРЕННЕЙ стороны борта (эффект пробития навылет)
      const innerPoint = local.clone();
      if (section.side) innerPoint.z -= Math.sign(section.side) * 1.2;
      const innerWorld = innerPoint.applyQuaternion(shipQ).add(ship.group.position);
      this.spawnDebris(ship, innerWorld, dir, 4, 'oak', 0.6);
      if (ship.onBreach) ship.onBreach(section, local);
    }

    // ---- частные случаи ----
    if (section.kind === 'cannon') {
      const c = ship.cannons[section.cannonIndex];
      if (c) c.reload = Infinity; // выбитое орудие не стреляет
    }
    if (section.kind === 'rudder') {
      this.spawnDebris(ship, worldCenter, dir, 5, 'oak', 0.8);
    }
    this._onDestroyed(ship, section);
  }

  // ------------------------------------------------------------------ обломки
  _geoFor(sx, sy, sz) {
    const key = `${sx.toFixed(2)}_${sy.toFixed(2)}_${sz.toFixed(2)}`;
    if (!this._geoCache.has(key)) this._geoCache.set(key, new THREE.BoxGeometry(sx, sy, sz));
    return this._geoCache.get(key);
  }

  spawnDebris(ship, worldPoint, dir, count, materialKind, scale = 1) {
    const shipVel = ship.body.linvel();
    for (let i = 0; i < count; i++) {
      if (this.debris.length >= MAX_DEBRIS) this._removeDebris(this.debris[0]);
      const isSail = materialKind === 'canvas';
      const isIron = materialKind === 'iron';
      const sx = (0.12 + Math.random() * 0.5) * scale * (isSail ? 1.6 : 1);
      const sy = (0.06 + Math.random() * 0.14) * scale;
      const sz = (0.1 + Math.random() * 0.3) * scale;
      const geo = this._geoFor(sx, sy, sz);
      const mat = isSail ? this.matSailDebris : isIron ? this.matIronDebris
        : (materialKind === 'pine' ? this.matPineDebris : this.matWoodDebris);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = false;
      this.scene.add(mesh);

      const jitter = () => (Math.random() - 0.5) * 0.6;
      const px = worldPoint.x + jitter(), py = worldPoint.y + jitter() * 0.5, pz = worldPoint.z + jitter();
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random() * 3, Math.random() * 3, Math.random() * 3));
      const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(px, py, pz)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setLinearDamping(0.25)
        .setAngularDamping(0.6)
        .setCanSleep(false);
      const body = this.world.createRigidBody(bodyDesc);
      const density = isIron ? 7200 : isSail ? 120 : 560; // дерево и парусина плавают, чугун тонет
      const cd = RAPIER.ColliderDesc.cuboid(sx / 2, sy / 2, sz / 2).setDensity(density).setFriction(0.8).setRestitution(0.1);
      this.world.createCollider(cd, body);

      const impulse = 2.2 + Math.random() * 4.5;
      body.setLinvel({
        x: shipVel.x + dir.x * impulse + jitter() * 3,
        y: Math.abs(dir.y) * impulse * 0.4 + 1.5 + Math.random() * 2.5,
        z: shipVel.z + dir.z * impulse + jitter() * 3
      }, true);
      body.setAngvel({ x: jitter() * 8, y: jitter() * 8, z: jitter() * 8 }, true);

      const volume = sx * sy * sz;
      this.debris.push({
        body, mesh, volume, halfH: Math.max(sx, sy, sz) / 2,
        floats: density < RHO_WATER,
        life: 22 + Math.random() * 8, age: 0,
        matClone: null
      });
    }
  }

  spawnMastWreck(ship, section, worldCenter, dir) {
    // переломанная мачта: 3-4 длинных сегмента как динамические тела (полноценное падение — этап 2)
    const shipVel = ship.body.linvel();
    const isLower = section.kind === 'mastLower';
    const segLen = isLower ? 3.4 : 2.2;
    for (let i = 0; i < 4; i++) {
      if (this.debris.length >= MAX_DEBRIS) this._removeDebris(this.debris[0]);
      const geo = new THREE.CylinderGeometry(0.16, 0.2, segLen, 7);
      const mesh = new THREE.Mesh(geo, this.matPineDebris);
      this.scene.add(mesh);
      const px = worldCenter.x + (Math.random() - 0.5) * 2;
      const py = worldCenter.y + i * 1.2;
      const pz = worldCenter.z + (Math.random() - 0.5) * 2;
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random(), Math.random() * 3, Math.random()));
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(px, py, pz)
          .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
          .setLinearDamping(0.3).setAngularDamping(0.5).setCanSleep(false)
      );
      this.world.createCollider(
        RAPIER.ColliderDesc.cylinder(segLen / 2, 0.18).setDensity(520).setFriction(0.8), body
      );
      body.setLinvel({
        x: shipVel.x + dir.x * (3 + Math.random() * 3),
        y: 1.0 + Math.random() * 2,
        z: shipVel.z + dir.z * (3 + Math.random() * 3)
      }, true);
      body.setAngvel({ x: (Math.random() - 0.5) * 4, y: (Math.random() - 0.5) * 2, z: (Math.random() - 0.5) * 4 }, true);
      this.debris.push({
        body, mesh, volume: Math.PI * 0.18 * 0.18 * segLen, halfH: segLen / 2,
        floats: true, life: 35, age: 0, matClone: null, round: true
      });
    }
  }

  _removeDebris(d) {
    this.scene.remove(d.mesh);
    if (d.round) d.mesh.geometry.dispose();
    this.world.removeRigidBody(d.body);
    const i = this.debris.indexOf(d);
    if (i >= 0) this.debris.splice(i, 1);
  }

  update(dt, t) {
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.age += dt;
      const p = d.body.translation();
      const r = d.body.rotation();
      d.mesh.position.set(p.x, p.y, p.z);
      d.mesh.quaternion.set(r.x, r.y, r.z, r.w);

      // силы в Rapier персистентны — сбрасываем каждый шаг
      d.body.resetForces(true);
      d.body.resetTorques(true);
      const waveH = this.ocean.getWaveHeight(p.x, p.z, t);
      const depth = waveH - p.y;
      if (depth > -d.halfH) {
        // доля погруженного объема
        const frac = THREE.MathUtils.clamp((depth + d.halfH) / (2 * d.halfH), 0, 1);
        const v = d.body.linvel();
        let F = RHO_WATER * G * d.volume * frac * (d.floats ? 1.15 : 1.0);
        F -= v.y * 22 * d.volume * 60;
        d.body.addForce({ x: 0, y: F, z: 0 }, true);
        // дрейф по волне + легкое течение от ветра
        const wind = this.ocean.getWindVector(this._tmpV);
        d.body.addForce({
          x: (wind.x * 0.06 - v.x * 1.4) * d.volume * 300,
          y: 0,
          z: (wind.z * 0.06 - v.z * 1.4) * d.volume * 300
        }, true);
        // качание на волне: момент от нормали поверхности
        if (d.floats && frac > 0.15) {
          const n = this.ocean.getWaveNormal(p.x, p.z, t);
          d.body.addTorque({ x: n.z * d.volume * 380, y: 0, z: -n.x * d.volume * 380 }, true);
        }
      }

      // постепенное исчезновение
      if (d.age > d.life - 3) {
        if (!d.matClone) {
          d.matClone = d.mesh.material.clone();
          d.matClone.transparent = true;
          d.mesh.material = d.matClone;
        }
        d.matClone.opacity = Math.max(0, (d.life - d.age) / 3);
      }
      if (d.age >= d.life || p.y < -28) {
        if (d.matClone) d.matClone.dispose();
        this._removeDebris(d);
      }
    }
  }

  clearDebris() {
    while (this.debris.length) this._removeDebris(this.debris[0]);
  }
}
