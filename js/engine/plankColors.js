/**
 * plankColors.js — общая палитра обшивки бортов и транца.
 *
 * Один и тот же набор цветов применяется и к поясам обшивки корпуса
 * (hull.js), и к доскам кормового транца (stern.js) — транец красится
 * в те же тона, что борта, с той же «текстурой» (шероховатость 0.9
 * и лёгкая вариация тона каждой доски).
 */

import * as THREE from "three";

/** Антифолинг подводного пояса: выбеленная смола («white stuff»). */
export const ANTI_FOULING_COLOR = 0xc7b899;
/** Палубный настил: чередование светлых и тёмных полос. */
export const DECK_LIGHT = 12882526;
export const DECK_DARK = 11895374;

/** Рабочая палитра дубовых поясьев. */
const plankPalette = [9196327, 8210464, 9853740, 7290394, 8670755];

/**
 * Базовый цвет пояса обшивки по номеру ряда:
 *  0–4   — подводная часть, антифолинг;
 *  13    — тёмный пояс;
 *  14–17 — светлый пояс с пушечными портами;
 *  18    — тёмный вельс;
 *  19+   — чёрный вельс у фальшборта.
 */
export function strakeBaseColor(row) {
  if (row >= 19) return 1778448;
  if (row === 18 || row === 13) return 2496528;
  if (row >= 14 && row <= 17) return 12237453;
  if (row <= 4) return ANTI_FOULING_COLOR;
  return plankPalette[row % plankPalette.length];
}

/** Лёгкая вариация тона доски — чтобы обшивка «дышала». */
export function shadeStrake(baseColor, col, row) {
  const c = new THREE.Color(baseColor);
  c.offsetHSL(0, 0, (((col * 7 + row * 5) % 5) - 2) * 0.01);
  return c;
}
