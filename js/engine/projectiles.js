/**
 * projectiles.js — стрельба и полёт снарядов.
 *
 * Тип выстрела: одиночный (по клику, с навесной траекторией от камеры)
 * и бортовой залп (26 орудий активного борта + залп «со стороны»).
 */

import * as THREE from "three";
import { applyDamageAtPoint } from "./damage.js";
import { spawnSplinters, spawnWaterSplash } from "./effects.js";

const FLIGHT_TIME = 0.45;
const GRAVITY = 28;

/** Список объектов, по которым проверяются попадания. */
function getHitTargets(world, includeSea) {
  const targets = [
    world.plankMesh,
    ...world.mastHitMeshes,
    ...world.sailHitMeshes,
    ...world.destructibleHitMeshes,
    ...world.decks
  ];
  if (includeSea) targets.push(world.sea.mesh);
  return targets;
}

function createProjectileMesh(ammoType, radius) {
  return new THREE.Mesh(
    new THREE.SphereGeometry(radius, 10, 10),
    new THREE.MeshStandardMaterial({
      color: ammoType === "explosive" ? 15357964 : ammoType === "chain" ? 4674921 : 1976635,
      roughness: 0.85,
      metalness: 0
    })
  );
}

/**
 * Одиночный выстрел из «воздуха» в точку под курсором
 * (наводится на первую пересечённую цель или на дальнюю точку луча).
 */
export function fireCannonballAt(world, clientX, clientY) {
  const { canvas, camera, raycaster, ndc, scene, projectiles } = world;
  const rect = canvas.getBoundingClientRect();
  ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(ndc, camera);
  raycaster.far = 350;
  const hits = raycaster.intersectObjects(getHitTargets(world, true), false);
  const aimPoint =
    hits.length > 0
      ? hits[0].point.clone()
      : raycaster.ray.origin.clone().add(raycaster.ray.direction.clone().multiplyScalar(55));

  const right = new THREE.Vector3()
    .crossVectors(camera.getWorldDirection(new THREE.Vector3()), camera.up)
    .normalize();
  const startPos = camera.position
    .clone()
    .addScaledVector(right, (Math.random() - 0.5) * 7.5)
    .add(new THREE.Vector3(0, -3.5, 0));
  const disp = aimPoint.clone().sub(startPos);
  const vel = new THREE.Vector3(
    disp.x / FLIGHT_TIME,
    disp.y / FLIGHT_TIME + 0.5 * GRAVITY * FLIGHT_TIME,
    disp.z / FLIGHT_TIME
  );

  const currentAmmo = world.ammo();
  const projGroup = createProjectileMesh(currentAmmo, currentAmmo === "explosive" ? 0.15 : 0.13);
  projGroup.position.copy(startPos);

  // Книппель: два ядра, соединённые прутом.
  let chainBar;
  if (currentAmmo === "chain") {
    const secondBall = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), projGroup.material);
    secondBall.position.set(0.95, 0, 0);
    projGroup.add(secondBall);
    chainBar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.03, 0.95, 6),
      projGroup.material
    );
    chainBar.rotation.z = Math.PI / 2;
    chainBar.position.set(0.475, 0, 0);
    projGroup.add(chainBar);
  }

  scene.add(projGroup);
  projectiles.push({
    mesh: projGroup,
    vel,
    ammo: currentAmmo,
    age: 0,
    spinAxis: new THREE.Vector3(Math.random() - 0.5, 1, Math.random() - 0.5).normalize(),
    chainBar
  });
  spawnSplinters(
    world,
    startPos.clone().addScaledVector(vel.clone().normalize(), 3.2),
    4,
    new THREE.Color(14870768),
    false
  );
}

/** Бортовой залп: отдача + снаряды из орудий активного борта. */
export function fireBroadsideSalvo(world) {
  const { shipRoot, camera, scene, projectiles, cannonEntries, canvas } = world;
  const camLocal = shipRoot.worldToLocal(camera.position.clone());
  const activeSide = camLocal.x >= 0 ? 1 : -1;
  const currentAmmo = world.ammo();

  for (const c of cannonEntries) {
    if (c.item.broken || c.side !== activeSide) continue;
    c.item.recoilOffset = 0.62;
    const worldMuzzle = c.pos.clone().applyMatrix4(shipRoot.matrixWorld);
    const worldDir = c.dir.clone().transformDirection(shipRoot.matrixWorld).normalize();
    spawnSplinters(world, worldMuzzle, 4, new THREE.Color(16317180), false);
    spawnSplinters(world, worldMuzzle, 2, new THREE.Color(16347926), true);
    const projMesh = createProjectileMesh(currentAmmo, currentAmmo === "explosive" ? 0.14 : 0.12);
    projMesh.position.copy(worldMuzzle);
    scene.add(projMesh);
    projectiles.push({
      mesh: projMesh,
      vel: worldDir
        .multiplyScalar(42 + Math.random() * 6)
        .add(new THREE.Vector3(0, 2.2 + Math.random() * 1.5, 0)),
      ammo: currentAmmo,
      age: 0,
      spinAxis: new THREE.Vector3(0, 1, 0)
    });
  }

  // Дополнительный «ответный» залп из-за кадра.
  const rect = canvas.getBoundingClientRect();
  const targetXs = [0.27, 0.34, 0.42, 0.5, 0.58, 0.66, 0.73];
  const targetYs = [0.55, 0.46, 0.57, 0.41, 0.56, 0.45, 0.54];
  targetXs.forEach((nx, idx) => {
    fireCannonballAt(world, rect.left + rect.width * nx, rect.top + rect.height * targetYs[idx]);
  });
}

/**
 * Шаг полёта снарядов: движение, проверка попадания лучом на шаге,
 * приводнение.
 */
export function updateProjectiles(world, dt) {
  const { raycaster, projectiles, scene } = world;
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const proj = projectiles[i];
    proj.age += dt;
    proj.vel.y -= GRAVITY * dt;
    const step = proj.vel.clone().multiplyScalar(dt);
    const nextPos = proj.mesh.position.clone().add(step);
    if (proj.ammo === "chain") {
      proj.mesh.rotateOnAxis(proj.spinAxis, dt * 18);
    }
    const stepLen = step.length();
    if (stepLen > 1e-4) {
      raycaster.set(proj.mesh.position, step.clone().normalize());
      raycaster.far = stepLen + 0.45;
      const hits = raycaster.intersectObjects(getHitTargets(world, false), false);
      if (hits.length > 0) {
        applyDamageAtPoint(world, hits[0].point, proj.ammo, hits[0].object, hits[0].instanceId);
        scene.remove(proj.mesh);
        projectiles.splice(i, 1);
        continue;
      }
    }
    proj.mesh.position.copy(nextPos);
    if (proj.mesh.position.y <= 0 || proj.age > 3.8) {
      if (proj.mesh.position.y <= 0) {
        spawnWaterSplash(
          world,
          new THREE.Vector3(proj.mesh.position.x, 0.15, proj.mesh.position.z),
          12
        );
      }
      scene.remove(proj.mesh);
      projectiles.splice(i, 1);
    }
  }
}
