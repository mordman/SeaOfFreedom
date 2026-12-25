/**
 * effects.js — визуальные эффекты попаданий и плавающие объекты.
 *
 * Щепки (и огненные «искры» для бомб) и водяные всплески — простые меши
 * с физикой. Деревянные обломки больше не исчезают: они приводняются
 * там, куда упали, и продолжают плавать на волнах (с плавным выцветанием
 * только через несколько минут, чтобы не засорять сцену).
 * updateFloaters обслуживает крупные куски (обломанные мачты):
 * падение → всплеск → плавание с дрейфом.
 */

import * as THREE from "three";

/** Обломки-щепки в точке попадания; explosive добавляет огненные шары. */
export function spawnSplinters(world, worldPos, count, baseColor, explosive) {
  const { scene, debrisList } = world;
  for (let i = 0; i < count; i++) {
    const isFlame = explosive && i % 3 === 0;
    const geo = isFlame
      ? new THREE.SphereGeometry(0.38 + Math.random() * 0.55, 6, 6)
      : new THREE.BoxGeometry(
          0.12 + Math.random() * 0.16,
          0.08 + Math.random() * 0.12,
          0.55 + Math.random() * 0.95
        );
    const mat = new THREE.MeshStandardMaterial({
      color: isFlame
        ? i % 2 === 0
          ? 16347926
          : 16436245
        : baseColor.clone().offsetHSL(0, 0, (Math.random() - 0.5) * 0.12),
      roughness: 0.9,
      metalness: 0,
      transparent: isFlame,
      opacity: 1
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(worldPos);
    mesh.rotation.set(
      Math.random() * Math.PI,
      Math.random() * Math.PI,
      Math.random() * Math.PI
    );
    scene.add(mesh);
    const speed = explosive ? 9 + Math.random() * 14 : 5 + Math.random() * 10;
    const dir = new THREE.Vector3(
      (Math.random() - 0.5) * 2,
      0.35 + Math.random() * 1.1,
      (Math.random() - 0.5) * 2
    ).normalize();
    debrisList.push({
      mesh,
      vel: dir.multiplyScalar(speed),
      angVel: new THREE.Vector3(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14
      ),
      life: 0,
      // Дерево живёт долго и плавает; огонь гаснет быстро.
      maxLife: isFlame ? 0.5 + Math.random() * 0.3 : 240 + Math.random() * 180,
      isFlame,
      floating: false,
      floatPhase: Math.random() * Math.PI * 2
    });
  }
  // Держим сцену чистой: не более ~420 деревянных обломков (старые убираем).
  let excess = debrisList.reduce((n, d) => n + (d.isFlame ? 0 : 1), 0) - 420;
  for (let i = 0; i < debrisList.length && excess > 0; i++) {
    if (!debrisList[i].isFlame) {
      world.scene.remove(debrisList[i].mesh);
      debrisList.splice(i, 1);
      excess--;
      i--;
    }
  }
}

/** Водяной фонтан при падении ядра в море. */
export function spawnWaterSplash(world, worldPos, count) {
  const { scene, waterBursts } = world;
  for (let i = 0; i < count; i++) {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.28 + Math.random() * 0.38, 6, 6),
      new THREE.MeshStandardMaterial({
        color: 14742270,
        roughness: 0.85,
        metalness: 0,
        transparent: true,
        opacity: 0.9
      })
    );
    mesh.position.copy(worldPos);
    scene.add(mesh);
    waterBursts.push({
      mesh,
      vel: new THREE.Vector3(
        (Math.random() - 0.5) * 9.5,
        5.5 + Math.random() * 9.5,
        (Math.random() - 0.5) * 9.5
      ),
      life: 0,
      maxLife: 0.85 + Math.random() * 0.4
    });
  }
}

/** Шаг физики обломков и всплесков. */
export function updateEffects(world, dt, gravity, simTime = 0) {
  const { debrisList, waterBursts } = world;
  for (let i = debrisList.length - 1; i >= 0; i--) {
    const d = debrisList[i];
    d.life += dt;
    if (d.life >= d.maxLife) {
      world.scene.remove(d.mesh);
      debrisList.splice(i, 1);
      continue;
    }
    // Плавное растворение дерева в конце срока (не резкое исчезновение).
    if (!d.isFlame && d.maxLife - d.life < 8) {
      const fade = Math.max(0, (d.maxLife - d.life) / 8);
      if (!d.mesh.material.transparent) {
        d.mesh.material.transparent = true;
        d.mesh.material.needsUpdate = true;
      }
      d.mesh.material.opacity = fade;
    }
    if (d.isFlame) {
      d.vel.y += 4.5 * dt;
      d.mesh.scale.multiplyScalar(1 + dt * 1.4);
      d.mesh.position.addScaledVector(d.vel, dt);
      d.mesh.material.opacity = Math.max(0, 1 - d.life / d.maxLife);
    } else if (d.floating) {
      // Плавает там, куда упал: лёгкий дрейф + покачивание на волне.
      d.vel.x += (0.4 - d.vel.x) * Math.min(1, dt * 0.5);
      d.vel.z += (0.08 - d.vel.z) * Math.min(1, dt * 0.5);
      d.mesh.position.x += d.vel.x * dt;
      d.mesh.position.z += d.vel.z * dt;
      d.mesh.position.y =
        0.12 + Math.sin(simTime * 1.3 + d.floatPhase) * 0.1;
      d.mesh.rotation.x += Math.sin(simTime * 0.9 + d.floatPhase) * 0.5 * dt;
      d.mesh.rotation.z += Math.cos(simTime * 0.75 + d.floatPhase) * 0.5 * dt;
    } else {
      d.vel.y -= gravity * 0.75 * dt;
      d.mesh.position.addScaledVector(d.vel, dt);
      d.mesh.rotation.x += d.angVel.x * dt;
      d.mesh.rotation.y += d.angVel.y * dt;
      d.mesh.rotation.z += d.angVel.z * dt;
      if (d.mesh.position.y <= 0.1 && d.vel.y <= 0) {
        // Приводнился: остаётся плавать на месте падения.
        d.floating = true;
        d.vel.y = 0;
        d.vel.x *= 0.22;
        d.vel.z *= 0.22;
        d.angVel.multiplyScalar(0.12);
        spawnWaterSplash(world, d.mesh.position.clone(), 2);
      }
    }
  }
  for (let i = waterBursts.length - 1; i >= 0; i--) {
    const w = waterBursts[i];
    w.life += dt;
    if (w.life >= w.maxLife) {
      world.scene.remove(w.mesh);
      waterBursts.splice(i, 1);
      continue;
    }
    w.vel.y -= gravity * 0.85 * dt;
    w.mesh.position.addScaledVector(w.vel, dt);
    w.mesh.material.opacity = Math.max(0, 0.9 * (1 - w.life / w.maxLife));
  }
}

/**
 * Крупные плавающие объекты (обломанные мачты со стеньгами и парусами).
 * Падение с вращением → всплеск → плавание на волне с медленным дрейфом.
 */
export function updateFloaters(world, dt, gravity, simTime) {
  const { floaters } = world;
  for (let i = floaters.length - 1; i >= 0; i--) {
    const f = floaters[i];
    if (!f.floating) {
      f.vel.y -= gravity * 0.85 * dt;
      f.obj.position.addScaledVector(f.vel, dt);
      f.obj.rotation.x += f.angVel.x * dt;
      f.obj.rotation.y += f.angVel.y * dt;
      f.obj.rotation.z += f.angVel.z * dt;
      if (!f.splashed && f.obj.position.y <= 1.1 && f.vel.y < 0) {
        f.splashed = true;
        spawnWaterSplash(
          world,
          f.obj.position.clone().add(new THREE.Vector3(0, 0.5, 0)),
          16
        );
      }
      if (f.obj.position.y <= 0.55 && f.vel.y < 0) {
        f.floating = true;
        f.vel.set((Math.random() - 0.5) * 0.5, 0, (Math.random() - 0.5) * 0.5);
        f.angVel.multiplyScalar(0.18);
      }
    } else {
      f.obj.position.y +=
        (0.5 + Math.sin(simTime * 1.2 + f.phase) * 0.24 - f.obj.position.y) *
        Math.min(1, dt * 2.2);
      f.vel.x += (0.45 - f.vel.x) * Math.min(1, dt * 0.25);
      f.vel.z += (0.1 - f.vel.z) * Math.min(1, dt * 0.25);
      f.obj.position.x += f.vel.x * dt;
      f.obj.position.z += f.vel.z * dt;
      f.obj.rotation.z += Math.sin(simTime * 0.8 + f.phase) * 0.06 * dt;
      f.obj.rotation.x += Math.cos(simTime * 0.65 + f.phase) * 0.05 * dt;
    }
  }
}
