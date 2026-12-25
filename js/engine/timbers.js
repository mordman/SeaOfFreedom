/**
 * timbers.js — деревянные детали палубы и корпуса.
 *
 * createSmoothTimber строит брус с скруглёнными рёбрами (капсула,
 * растянутая по нужной оси): лафеты, релинги, кронштейны, планширы.
 * Живёт отдельно, чтобы корпус (hull.js), корма (stern.js) и орудия
 * (cannons.js) могли пользоваться им без циклических импортов.
 */

import * as THREE from "three";

export function createSmoothTimber(lenX, lenY, lenZ, mat) {
  const maxDimT = Math.max(lenX, lenY, lenZ);
  const minDimT = Math.min(lenX, lenY, lenZ);
  const r = Math.min(minDimT * 0.42, 0.08);
  const geo = new THREE.CapsuleGeometry(r, Math.max(0.02, maxDimT - 2 * r), 4, 8);
  if (lenX >= lenY && lenX >= lenZ) {
    geo.rotateZ(Math.PI / 2);
    geo.scale(1, lenY / (2 * r || 1), lenZ / (2 * r || 1));
  } else if (lenZ >= lenX && lenZ >= lenY) {
    geo.rotateX(Math.PI / 2);
    geo.scale(lenX / (2 * r || 1), lenY / (2 * r || 1), 1);
  } else {
    geo.scale(lenX / (2 * r || 1), 1, lenZ / (2 * r || 1));
  }
  return new THREE.Mesh(geo, mat);
}
