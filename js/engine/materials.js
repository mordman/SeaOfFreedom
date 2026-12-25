/**
 * materials.js — палитра и материалы корабля.
 *
 * Все материалы — MeshStandardMaterial с «деревянной» палитрой дубового
 * корпуса XVII века. Материалы создаются один раз на сессию и
 * переиспользуются всеми узлами корабля.
 */

import * as THREE from "three";

export function createMaterials() {
  return {
    /** Киль и штевни — тёмный намокший дуб. */
    keelMat: new THREE.MeshStandardMaterial({ color: 3875089, roughness: 0.92, metalness: 0 }),
    /** Шпангоуты и бимсы. */
    ribMat: new THREE.MeshStandardMaterial({ color: 7027742, roughness: 0.9, metalness: 0 }),
    /** Палубный настил. */
    deckMat: new THREE.MeshStandardMaterial({ color: 12158290, roughness: 0.9, metalness: 0 }),
    /** Резной декор и релинги. */
    trimMat: new THREE.MeshStandardMaterial({ color: 14251782, roughness: 0.85, metalness: 0 }),
    /** Тёмная отделка. */
    darkTrimMat: new THREE.MeshStandardMaterial({ color: 2365200, roughness: 0.92, metalness: 0 }),
    /** Чугун: стволы орудий, якоря, погоны руля. */
    ironMat: new THREE.MeshStandardMaterial({ color: 3359061, roughness: 0.85, metalness: 0 }),
    /** Лафеты орудий. */
    carriageMat: new THREE.MeshStandardMaterial({ color: 10033947, roughness: 0.88, metalness: 0 }),
    /** Мачтовое дерево. */
    mastWoodMat: new THREE.MeshStandardMaterial({ color: 10118452, roughness: 0.88, metalness: 0 }),
    /** Такелаж. */
    riggingMat: new THREE.MeshStandardMaterial({ color: 4140577, roughness: 0.95, metalness: 0 }),
    /** Балласт (камни в трюме). */
    ballastMat: new THREE.MeshStandardMaterial({ color: 5722958, roughness: 0.95, metalness: 0 })
  };
}

/** Материал «воды в трюме» — отдельная функция: нужен один экземпляр на корабль. */
export function createFloodWaterMaterial() {
  return new THREE.MeshStandardMaterial({
    color: 223649,
    roughness: 0.85,
    metalness: 0,
    transparent: true,
    opacity: 0.68
  });
}
