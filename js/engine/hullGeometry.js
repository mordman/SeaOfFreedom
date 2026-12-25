/**
 * hullGeometry.js — математическая модель корпуса фрегата.
 *
 * Форма корпуса описывается тремя сплайнами:
 *  - beamSpline   — полуширина по длине корабля (план корабля сверху);
 *  - sectionSpline — полуширина по высоте шпангоута (шпангоут с завалом вовнутрь);
 *  - sheerSpline  — подъём палубы к носу и корме (штриль).
 *
 * Все функции чистые и не зависят от сцены.
 */

import * as THREE from "three";

export const Z_STERN = -20.5;
export const Z_BOW = 21.5;
export const HULL_LEN = Z_BOW - Z_STERN;
export const MAX_HALF_BEAM = 5.7;
export const BASE_DECK_Y = 4.6;
export const KEEL_Y = -4.2;

const beamSpline = new THREE.SplineCurve([
  new THREE.Vector2(0, 0.34), // корма, полуширина транца
  new THREE.Vector2(0.08, 0.62),
  new THREE.Vector2(0.22, 0.89),
  new THREE.Vector2(0.38, 0.99),
  new THREE.Vector2(0.52, 1), // мидель — наибольшая ширина
  new THREE.Vector2(0.68, 0.94),
  new THREE.Vector2(0.82, 0.74),
  new THREE.Vector2(0.92, 0.44),
  new THREE.Vector2(0.975, 0.18),
  new THREE.Vector2(1, 0.022) // острый вход форштевня
]);

const sectionSpline = new THREE.SplineCurve([
  new THREE.Vector2(0, 0.035),
  new THREE.Vector2(0.12, 0.28),
  new THREE.Vector2(0.28, 0.64),
  new THREE.Vector2(0.46, 0.91),
  new THREE.Vector2(0.62, 1), // наибольшая ширина у нижней палубы
  new THREE.Vector2(0.78, 0.95), // начало завала вовнутрь
  new THREE.Vector2(0.9, 0.86),
  new THREE.Vector2(1, 0.78) // завал фальшборта
]);

const sheerSpline = new THREE.SplineCurve([
  new THREE.Vector2(0, 1.85), // высокий кормовой штриль
  new THREE.Vector2(0.2, 0.85),
  new THREE.Vector2(0.45, 0.08),
  new THREE.Vector2(0.62, 0), // низкая «талия» на миделе
  new THREE.Vector2(0.82, 0.38),
  new THREE.Vector2(1, 1.15) // подъём к носу
]);

/** Подъём палубы (штриль) в точке z. */
export const getSheerOffset = (z) => {
  const t = THREE.MathUtils.clamp((z - Z_STERN) / HULL_LEN, 0, 1);
  return sheerSpline.getPoint(t).y;
};

/** Полуширина корпуса в точке z при нормированной высоте yNorm (0 — киль, 1 — фальшборт). */
export const getHalfBeam = (z, yNorm) => {
  const t = THREE.MathUtils.clamp((z - Z_STERN) / HULL_LEN, 0, 1);
  const yn = THREE.MathUtils.clamp(yNorm, 0, 1);
  const longFactor = beamSpline.getPoint(t).y;
  const vertFactor = sectionSpline.getPoint(yn).y;
  const sternPinch = t < 0.14 ? 1 - (1 - t / 0.14) * (1 - yn) * 0.48 : 1;
  const bowFlare = t > 0.82 ? 1 + (t - 0.82) / 0.18 * yn * 0.16 : 1;
  return Math.max(0.12, MAX_HALF_BEAM * longFactor * vertFactor * sternPinch * bowFlare);
};

/** Ордината киля в точке z (подъём к носу и корме). */
export const getKeelYAtZ = (z) => {
  const t = THREE.MathUtils.clamp((z - Z_STERN) / HULL_LEN, 0, 1);
  if (t > 0.76) {
    const u = (t - 0.76) / 0.24;
    return KEEL_Y + Math.pow(u, 2.15) * 8.4;
  }
  if (t < 0.11) {
    const u = (0.11 - t) / 0.11;
    return KEEL_Y + Math.pow(u, 1.85) * 3.1;
  }
  return KEEL_Y;
};

/** Верх фальшборта в точке z. */
export const getTopBulwarkYAtZ = (z) => {
  const sheer = getSheerOffset(z);
  const base = BASE_DECK_Y + 1.45 + sheer;
  if (z < -8.5) {
    const u = THREE.MathUtils.clamp((-8.5 - z) / 12, 0, 1);
    return base + Math.sin(u * Math.PI / 2) * 2.35;
  }
  if (z > 12.5) {
    const u = THREE.MathUtils.clamp((z - 12.5) / 9, 0, 1);
    return base + Math.sin(u * Math.PI / 2) * 1.15;
  }
  return base;
};

/** Верхняя (шхерная) палуба в точке z. */
export const getWeatherDeckYAtZ = (z) => BASE_DECK_Y + getSheerOffset(z);
