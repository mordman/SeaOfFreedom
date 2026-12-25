/**
 * effects.js — визуальные эффекты попаданий.
 *
 * Щепки (и огненные «искры» для бомб) и водяные всплески —
 * простые меши с физикой, живущие доли секунды.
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
      transparent: true,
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
      maxLife: isFlame ? 0.5 + Math.random() * 0.3 : 1.2 + Math.random() * 0.8,
      isFlame
    });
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
export function updateEffects(world, dt, gravity) {
  const { debrisList, waterBursts } = world;
  for (let i = debrisList.length - 1; i >= 0; i--) {
    const d = debrisList[i];
    d.life += dt;
    if (d.life >= d.maxLife) {
      world.scene.remove(d.mesh);
      debrisList.splice(i, 1);
      continue;
    }
    if (d.isFlame) {
      d.vel.y += 4.5 * dt;
      d.mesh.scale.multiplyScalar(1 + dt * 1.4);
    } else {
      d.vel.y -= gravity * 0.75 * dt;
    }
    d.mesh.position.addScaledVector(d.vel, dt);
    d.mesh.rotation.x += d.angVel.x * dt;
    d.mesh.rotation.y += d.angVel.y * dt;
    d.mesh.rotation.z += d.angVel.z * dt;
    d.mesh.material.opacity = Math.max(0, 1 - d.life / d.maxLife);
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
