/**
 * settings.js — настройки прочности и огневой мощи.
 *
 * Четыре независимых множителя, управляются из интерфейса:
 *  - hullStrength  — прочность обшивки корпуса (во столько раз меньше урон);
 *  - sailStrength  — прочность парусины;
 *  - mastStrength  — прочность мачт и такелажа;
 *  - firepower     — мощность боеприпасов (урон по любой цели).
 *
 * Диапазон каждого множителя: 0.5..3. Значения применяются мгновенно
 * к новым попаданиям — уже нанесённый урон не пересчитывается.
 */

export const SETTINGS_MIN = 0.5;
export const SETTINGS_MAX = 3;

export const DEFAULT_SETTINGS = Object.freeze({
  hullStrength: 1,
  sailStrength: 1,
  mastStrength: 1,
  firepower: 1
});

const clampToRange = (v, fallback) => {
  const n = typeof v === "number" && Number.isFinite(v) ? v : fallback;
  return Math.min(SETTINGS_MAX, Math.max(SETTINGS_MIN, n));
};

/**
 * Приводит произвольный набор значений к валидным настройкам:
 * неизвестные ключи игнорируются, числа зажимаются в диапазон.
 */
export function normalizeSettings(partial) {
  const out = {};
  if (!partial || typeof partial !== "object") return { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (partial[key] !== undefined) {
      out[key] = clampToRange(partial[key], DEFAULT_SETTINGS[key]);
    }
  }
  return out;
}

/** Полный набор настроек с заполненными значениями по умолчанию. */
export function withDefaults(partial) {
  return { ...DEFAULT_SETTINGS, ...normalizeSettings(partial) };
}
