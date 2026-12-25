/**
 * format.js — локализация и форматирование чисел для интерфейса.
 */

export const LANG = "ru";
export const DIR = "ltr";

const iso = (s) => String(s);
const nf = (o) => new Intl.NumberFormat(LANG, { ...o, numberingSystem: "latn" });

/** Число с фиксированным количеством знаков и опциональной единицей. */
export const fmt = (v, digits = 1, unit = "") => {
  const n = nf({
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  }).format(Math.abs(v) < 0.5 * 10 ** -digits ? 0 : v);
  return iso(n + unit);
};

/** Процентное отношение (0..1 → «42 %»). */
export const fmtPct = (ratio, digits = 0) =>
  iso(nf({ style: "percent", maximumFractionDigits: digits }).format(ratio));

export { iso };
