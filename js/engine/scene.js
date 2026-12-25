/**
 * scene.js — окружение сцены: море, небо и свет.
 */

import * as THREE from "three";

/**
 * Создаёт сцену, камеру, рендерер и анимированное море.
 *
 * @param {HTMLCanvasElement} canvas — холст, на котором работает WebGL.
 * @returns {{scene, camera, renderer, sea: {geo, baseY, mesh}}}
 */
export function createEnvironment(canvas) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(16317180);

  const width = canvas.clientWidth || 640;
  const height = canvas.clientHeight || width * 0.5625;
  const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 200);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  // updateStyle=false: размеры холста задаются CSS (w-full h-full),
  // а setSize управляет только разрешением буфера — приложение адаптивно.
  renderer.setSize(width, height, false);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.LinearToneMapping;

  const hemiLight = new THREE.HemisphereLight(16777215, 7835816, 1.25);
  scene.add(hemiLight);
  const keyLight = new THREE.DirectionalLight(16775149, 1.85);
  keyLight.position.set(12, 22, 16);
  scene.add(keyLight);
  const fillLight = new THREE.DirectionalLight(14742270, 0.75);
  fillLight.position.set(-14, 8, -12);
  scene.add(fillLight);

  // Море: плоскость с двумя наложенными гармоническими волнами.
  const seaGeo = new THREE.PlaneGeometry(360, 360, 64, 64);
  seaGeo.rotateX(-Math.PI / 2);
  const seaBaseY = new Float32Array(seaGeo.attributes.position.count);
  for (let i = 0; i < seaGeo.attributes.position.count; i++) {
    seaBaseY[i] = seaGeo.attributes.position.getY(i);
  }
  const seaMat = new THREE.MeshStandardMaterial({
    color: 165063,
    roughness: 0.85,
    metalness: 0,
    transparent: true,
    opacity: 0.78
  });
  const seaMesh = new THREE.Mesh(seaGeo, seaMat);
  seaMesh.position.y = 0;
  scene.add(seaMesh);

  return { scene, camera, renderer, sea: { geo: seaGeo, baseY: seaBaseY, mesh: seaMesh } };
}

/** Обновление волн моря (вызывается из игрового цикла). */
export function updateSea(sea, simTime) {
  const seaPos = sea.geo.attributes.position;
  for (let i = 0; i < seaPos.count; i++) {
    const vx = seaPos.getX(i);
    const vz = seaPos.getZ(i);
    const wave =
      Math.sin(vx * 0.085 + simTime * 1.9) * 0.28 +
      Math.cos(vz * 0.07 + simTime * 1.45) * 0.24;
    seaPos.setY(i, sea.baseY[i] + wave);
  }
  seaPos.needsUpdate = true;
  sea.geo.computeVertexNormals();
}
