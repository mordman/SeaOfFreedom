/**
 * cameraControls.js — орбитальная камера.
 *
 * Вращение перетаскиванием (одним пальцем/мышью), зум колесом
 * и пинчем, одиночное касание без движения = выстрел.
 * Камера смотрит на «талию» корабля и опускается вместе с ним
 * при погружении.
 */

import * as THREE from "three";

/**
 * @param {object} world мир (нужны canvas, camera, shipRoot).
 * @param {(x: number, y: number) => void} onClick обработчик выстрела.
 */
export function createOrbitControls(world, onClick) {
  const { canvas, camera, shipRoot } = world;

  const box = new THREE.Box3().setFromObject(shipRoot);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 52;
  camera.near = Math.max(0.2, maxDim * 0.015);
  camera.far = Math.max(450, maxDim * 14);
  camera.updateProjectionMatrix();

  const minRadius = maxDim * 0.35;
  const maxRadius = maxDim * 2.5;
  let targetRadius = maxDim * 1.18;
  let radius = targetRadius;
  let theta = 0.84;
  let phi = 1.16;

  // Прямые ссылки на ракурс: index.html#cam=<theta>,<phi>[,<radius>]
  // (радиус — в долях от стандартной дистанции, 0.35..2.5).
  const camHash = typeof window !== "undefined" ? window.location.hash.match(/#cam=([\d.]+),([\d.]+)(?:,([\d.]+))?/) : null;
  if (camHash) {
    theta = THREE.MathUtils.clamp(parseFloat(camHash[1]), -Math.PI * 4, Math.PI * 4);
    phi = THREE.MathUtils.clamp(parseFloat(camHash[2]), 0.18, Math.PI * 0.49);
    if (camHash[3]) {
      targetRadius = THREE.MathUtils.clamp(
        maxDim * parseFloat(camHash[3]),
        minRadius,
        maxRadius
      );
      radius = targetRadius;
    }
  }

  const lookTarget = new THREE.Vector3(0, center.y * 0.42, 0);

  const pointers = new Map();
  let pointerDownPos = { x: 0, y: 0 };
  let pointerDragged = false;
  let prevPinchDist = 0;

  const onPointerDown = (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pointerDownPos = { x: e.clientX, y: e.clientY };
    pointerDragged = false;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* захват указателя не критичен */
    }
    if (pointers.size === 2) {
      const [a, b] = Array.from(pointers.values());
      prevPinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
  };

  const onPointerMove = (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const curr = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, curr);
    if (Math.hypot(curr.x - pointerDownPos.x, curr.y - pointerDownPos.y) > 6) {
      pointerDragged = true;
    }
    if (pointers.size === 1) {
      theta -= (curr.x - prev.x) * 7e-3;
      phi = THREE.MathUtils.clamp(phi - (curr.y - prev.y) * 7e-3, 0.18, Math.PI * 0.49);
    } else if (pointers.size === 2) {
      const [a, b] = Array.from(pointers.values());
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (prevPinchDist > 0 && dist > 0) {
        targetRadius = THREE.MathUtils.clamp(
          targetRadius * (prevPinchDist / dist),
          minRadius,
          maxRadius
        );
      }
      prevPinchDist = dist;
    }
  };

  const onPointerUp = (e) => {
    const wasClick = pointers.size === 1 && !pointerDragged;
    pointers.delete(e.pointerId);
    prevPinchDist = 0;
    try {
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* захват указателя не критичен */
    }
    if (wasClick) {
      onClick(e.clientX, e.clientY);
    }
  };

  const onWheel = (e) => {
    e.preventDefault();
    targetRadius = THREE.MathUtils.clamp(
      targetRadius * Math.exp(e.deltaY * 12e-4),
      minRadius,
      maxRadius
    );
  };

  const tmpBox = new THREE.Vector3();

  /** Вызывается каждый кадр: сглаживание радиуса и позиционирование камеры. */
  const update = (dt, sinkDepth) => {
    radius += (targetRadius - radius) * Math.min(1, dt * 12);
    tmpBox.set(lookTarget.x, Math.max(-4.5, lookTarget.y - sinkDepth * 0.45), lookTarget.z);
    camera.position.set(
      tmpBox.x + radius * Math.sin(phi) * Math.sin(theta),
      tmpBox.y + radius * Math.cos(phi),
      tmpBox.z + radius * Math.sin(phi) * Math.cos(theta)
    );
    camera.lookAt(tmpBox);
  };

  const attach = () => {
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("lostpointercapture", onPointerUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
  };

  const detach = () => {
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("pointercancel", onPointerUp);
    canvas.removeEventListener("lostpointercapture", onPointerUp);
    canvas.removeEventListener("wheel", onWheel);
  };

  return { attach, detach, update };
}
