// src/main.js
// Точка входа: рендер (ACESFilmic + PCFSoft тени + легкий Bloom), физический мир Rapier3D,
// океан Герстнера, два фрегата (игрок + мишень полигона с ответным огнем), фиксированный
// физический шаг 60 Гц, режимы камеры, GUI и HUD.
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

import { Ocean } from './ocean.js';
import { Ship } from './ship.js';
import { DestructionSystem } from './destruction.js';
import { Ballistics, Effects } from './ballistics.js';
import { PlayerController } from './player.js';
import { GameUI } from './ui.js';
import { applyExternalWood } from './textures.js';

const PHYS_DT = 1 / 60;

const params = {
  windSpeed: 8,
  windDir: 45,
  waveHeight: 1.0,
  hullStrength: 1.0,
  mastStrength: 1.0,
  cannonPower: 1.0,
  enemyFire: true,
  flag: 'pirates',
  bloom: true,
  shadows: true,
  pixelRatio: Math.min(window.devicePixelRatio, 1.5)
};

const loadingStep = (txt) => {
  const el = document.getElementById('loading-step');
  if (el) el.textContent = txt;
};

async function boot() {
  loadingStep('Инициализация физики Rapier3D (WASM)…');
  await RAPIER.init();

  // ---------- рендер ----------
  const app = document.getElementById('app');
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(params.pixelRatio);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.72;
  app.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xa8c4d4, 300, 1900);
  const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 5000);

  // ---------- небо и солнце ----------
  const sky = new Sky();
  sky.scale.setScalar(4500);
  scene.add(sky);
  const skyU = sky.material.uniforms;
  skyU.turbidity.value = 6;
  skyU.rayleigh.value = 1.6;
  skyU.mieCoefficient.value = 0.004;
  skyU.mieDirectionalG.value = 0.85;
  const sunDir = new THREE.Vector3();
  {
    const elevation = 27, azimuth = 132;
    const phi = THREE.MathUtils.degToRad(90 - elevation);
    const theta = THREE.MathUtils.degToRad(azimuth);
    sunDir.setFromSphericalCoords(1, phi, theta);
    skyU.sunPosition.value.copy(sunDir);
  }

  const sun = new THREE.DirectionalLight(0xfff2dd, 3.1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -70; sun.shadow.camera.right = 70;
  sun.shadow.camera.top = 70; sun.shadow.camera.bottom = -70;
  sun.shadow.camera.near = 20; sun.shadow.camera.far = 500;
  sun.shadow.bias = -0.0006;
  scene.add(sun);
  scene.add(sun.target);
  const hemi = new THREE.HemisphereLight(0xbdd7e8, 0x1a2c38, 0.85);
  scene.add(hemi);

  // ---------- постобработка ----------
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.22, 0.55, 0.86);
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());

  // ---------- физический мир ----------
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = PHYS_DT;
  // морское дно, чтобы затонувшие корабли и чугун ложились на грунт
  {
    const seabed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -32, 0));
    world.createCollider(RAPIER.ColliderDesc.cuboid(3000, 1, 3000).setFriction(0.9), seabed);
  }

  // ---------- океан ----------
  loadingStep('Генерация океана Герстнера…');
  const ocean = new Ocean(scene);
  ocean.setWind(params.windSpeed, params.windDir);
  ocean.setWaveHeight(params.waveHeight);
  ocean.setSunDir(sunDir);

  // ---------- корабли ----------
  loadingStep('Постройка фрегатов: секции, рангоут, артиллерия…');
  const playerShip = new Ship(world, scene, ocean, {
    name: 'Фрегат «Свобода»', isPlayer: true, flag: params.flag,
    position: { x: 0, y: 0.6, z: 0 }, heading: 0
  });
  const enemyShip = new Ship(world, scene, ocean, {
    name: 'HMS «Возмездие»', isPlayer: false, flag: 'england',
    position: { x: 10, y: 0.6, z: 120 }, heading: Math.PI,
    hullTint: [88, 62, 38]
  });
  enemyShip.aiHold = true;
  enemyShip.sailTrim = 0;

  // ---------- системы ----------
  const effects = new Effects(scene, ocean);
  const destruction = new DestructionSystem(world, scene, ocean, effects, params);
  destruction.registerShip(playerShip);
  destruction.registerShip(enemyShip);
  const ballistics = new Ballistics(scene, ocean, destruction, params);
  ballistics.effects = effects;
  ballistics.registerShip(playerShip);
  ballistics.registerShip(enemyShip);

  // тосты о разрушениях и пробоинах
  effects.onShipEvent = (ship, sec) => {
    const who = ship.isPlayer ? '' : 'Противник: ';
    if (sec.kind === 'sunk') { ui.toast(`${ship.name} затонул!`, true, 'sunk' + ship.name, 8); return; }
    if (sec.kind === 'mastLower') ui.toast(`${who}мачта переломлена!`, true, 'mast' + ship.name + sec.mastId, 3);
    else if (sec.kind === 'rudder') ui.toast(`${who}руль уничтожен — корабль неуправляем!`, true, 'rudder' + ship.name, 5);
    else if (sec.kind === 'cannon') ui.toast(`${who}орудие выбито прямым попаданием`, false, 'gun' + ship.name + sec.cannonIndex, 2);
    else if (sec.kind === 'sail') ui.toast(`${who}парус уничтожен`, false, 'sail' + ship.name + sec.id, 2);
  };
  const breachToast = (ship, sec, local) => {
    const below = local.y < 0.2;
    const who = ship.isPlayer ? 'Наш борт' : 'Противник';
    ui.toast(
      below ? `${who}: сквозная пробоина НИЖЕ ватерлинии — поступление воды!` : `${who}: пробоина в борту (${sec.label})`,
      below, 'breach' + ship.name + sec.id, 1.5
    );
  };
  playerShip.onBreach = (sec, local) => breachToast(playerShip, sec, local);
  enemyShip.onBreach = (sec, local) => breachToast(enemyShip, sec, local);

  // ---------- управление и UI ----------
  const player = new PlayerController(camera, renderer.domElement, playerShip);
  const ui = new GameUI(params, {
    onWind: () => ocean.setWind(params.windSpeed, params.windDir),
    onWave: () => ocean.setWaveHeight(params.waveHeight),
    onFlag: (v) => playerShip.setFlag(v),
    onRepairAll: () => {
      playerShip.repair();
      enemyShip.repair();
      destruction.clearDebris();
      ballistics.clear();
      ui.toast('Все корабли починены: обшивка, мачты, паруса, трюм осушен.');
    },
    onReset: () => {
      playerShip.reset({ x: 0, y: 0.6, z: 0 }, 0);
      enemyShip.reset({ x: 10, y: 0.6, z: 120 }, Math.PI);
      enemyShip.sailTrim = 0;
      destruction.clearDebris();
      ballistics.clear();
      ui.toast('Полигон сброшен в исходное положение.');
    },
    onBloom: (v) => { bloomPass.enabled = v; },
    onShadows: (v) => { renderer.shadowMap.enabled = v; sun.castShadow = v; },
    onPixelRatio: (v) => { renderer.setPixelRatio(v); composer.setPixelRatio(v); onResize(); },
    onWoodUrl: (url) => {
      applyExternalWood(url, playerShip.woodMaterials)
        .then(() => ui.toast('Внешняя текстура дерева применена.'))
        .catch(() => ui.toast('Не удалось загрузить текстуру по URL.', true));
    }
  });

  // ---------- ИИ противника ----------
  const ai = { cooldown: 5, broadsideGap: 8.5 };
  function enemyAI(dt) {
    if (!params.enemyFire || enemyShip.sunk || playerShip.sunk) return;
    ai.cooldown -= dt;
    if (ai.cooldown > 0) return;
    const dist = enemyShip.group.position.distanceTo(playerShip.group.position);
    if (dist > 320) { ai.cooldown = 2; return; }
    // какой борт смотрит на игрока
    const toPlayer = playerShip.group.position.clone().sub(enemyShip.group.position);
    const right = enemyShip.getRight();
    const side = toPlayer.dot(right) >= 0 ? 1 : -1;
    if (!enemyShip.canFire(side)) { ai.cooldown = 1.5; return; }
    const v = 55 * params.cannonPower;
    const pv = playerShip.body.linvel();
    const fired = ballistics.fireBroadside(enemyShip, side, (ship, cannon) => {
      const muzzle = cannon.muzzleLocal.clone().applyMatrix4(ship.group.matrixWorld);
      const target = playerShip.group.position.clone().add(new THREE.Vector3(0, 1.2, 0));
      // упреждение по скорости игрока
      const flight = muzzle.distanceTo(target) / v;
      target.add(new THREE.Vector3(pv.x, 0, pv.z).multiplyScalar(flight * 0.7));
      const flat = target.clone().sub(muzzle); flat.y = 0;
      const d = flat.length();
      flat.normalize();
      const sin2 = THREE.MathUtils.clamp((9.81 * d) / (v * v), 0, 0.85);
      const elev = 0.5 * Math.asin(sin2);
      const dir = flat.multiplyScalar(Math.cos(elev)).add(new THREE.Vector3(0, Math.sin(elev), 0));
      // рассеяние
      dir.x += (Math.random() - 0.5) * 0.035;
      dir.y += (Math.random() - 0.5) * 0.018;
      dir.z += (Math.random() - 0.5) * 0.035;
      return { dir: dir.normalize(), speed: v };
    });
    if (fired > 0) {
      ui.toast(`Противник даёт залп (${fired} орудий)!`, true, 'enemy-salvo', 4);
      ai.cooldown = ai.broadsideGap + Math.random() * 3;
    } else {
      ai.cooldown = 2;
    }
  }

  // ---------- ввод игрока ----------
  function handleInput(dt) {
    playerShip.rudderInput = player.rudder;
    playerShip.sailTrim = THREE.MathUtils.clamp(playerShip.sailTrim + player.sailDelta * dt * 0.5, 0, 1);
    if (player.consumeFire()) {
      if (playerShip.sunk) {
        ui.toast('Корабль затонул — стрелять нечем.', true, 'dead-fire', 3);
      } else {
        // канониры автоматически берут возвышение на дистанцию до цели на выбранном борту
        const toEnemy = enemyShip.group.position.clone().sub(playerShip.group.position);
        const sideRight = playerShip.getRight();
        const enemyOnSide = Math.sign(toEnemy.dot(sideRight)) === player.side;
        const dist = toEnemy.length();
        const v = 55 * params.cannonPower;
        const pv = enemyShip.body.linvel();
        const aimProvider = (enemyOnSide && !enemyShip.sunk && dist < 400) ? (ship, cannon) => {
          const muzzle = cannon.muzzleLocal.clone().applyMatrix4(ship.group.matrixWorld);
          // целимся в район ватерлинии — пробоины ниже воды вызывают затопление
          const target = enemyShip.group.position.clone().add(new THREE.Vector3(0, -0.35, 0));
          const flight = muzzle.distanceTo(target) / v;
          target.add(new THREE.Vector3(pv.x, 0, pv.z).multiplyScalar(flight * 0.7));
          const flat = target.clone().sub(muzzle); flat.y = 0;
          const d = flat.length();
          flat.normalize();
          const sin2 = THREE.MathUtils.clamp((9.81 * d) / (v * v), 0, 0.85);
          const elev = 0.5 * Math.asin(sin2);
          const dir = flat.multiplyScalar(Math.cos(elev)).add(new THREE.Vector3(0, Math.sin(elev), 0));
          dir.x += (Math.random() - 0.5) * 0.02;
          dir.y += (Math.random() - 0.5) * 0.012;
          dir.z += (Math.random() - 0.5) * 0.02;
          return { dir: dir.normalize(), speed: v };
        } : null;
        const n = ballistics.fireBroadside(playerShip, player.side, aimProvider);
        if (n > 0) ui.toast(`Залп ${player.side > 0 ? 'правым' : 'левым'} бортом: ${n} орудий`, false, 'salvo', 1);
        else ui.toast('Орудия этого борта перезаряжаются или выбиты', true, 'noready', 2);
      }
    }
    if (player.consumeRepair()) {
      playerShip.repair();
      ui.toast('Аварийная команда заделала пробоины и восстановила снасти.');
    }
    if (player.consumeToggleEnemy()) {
      params.enemyFire = !params.enemyFire;
      ui.toast(params.enemyFire ? 'Противник открывает ответный огонь' : 'Противник прекратил огонь');
    }
  }

  // ---------- цикл ----------
  let accumulator = 0;
  let last = performance.now();
  let simTime = 0;
  let fpsAcc = 0, fpsFrames = 0, fpsValue = 60;
  let hudTimer = 0;

  function physicsStep() {
    simTime += PHYS_DT;
    playerShip.applyForces(PHYS_DT, simTime, params);
    enemyShip.applyForces(PHYS_DT, simTime, params);
    world.step();
    playerShip.syncFromPhysics();
    enemyShip.syncFromPhysics();
    ballistics.update(PHYS_DT, simTime);
    destruction.update(PHYS_DT, simTime);
    effects.update(PHYS_DT, [playerShip, enemyShip], simTime);
    enemyAI(PHYS_DT);
  }

  function frame(now) {
    requestAnimationFrame(frame);
    let dt = (now - last) / 1000;
    last = now;
    if (dt > 0.1) dt = 0.1; // защита от скачка после сворачивания вкладки

    handleInput(dt);
    accumulator += dt;
    let steps = 0;
    while (accumulator >= PHYS_DT && steps < 5) {
      physicsStep();
      accumulator -= PHYS_DT;
      steps++;
    }
    if (steps === 5) accumulator = 0;

    playerShip.updateVisual(dt, simTime);
    enemyShip.updateVisual(dt, simTime);
    player.update(dt);
    ocean.update(dt, camera);

    // тень следует за игроком
    const pp = playerShip.group.position;
    sun.position.set(pp.x + sunDir.x * 220, pp.y + sunDir.y * 220, pp.z + sunDir.z * 220);
    sun.target.position.copy(pp);

    composer.render();

    fpsAcc += dt; fpsFrames++;
    if (fpsAcc >= 0.5) { fpsValue = fpsFrames / fpsAcc; fpsAcc = 0; fpsFrames = 0; }
    hudTimer -= dt;
    if (hudTimer <= 0) {
      ui.update(playerShip, enemyShip, player, fpsValue);
      hudTimer = 0.12;
    }
  }

  function onResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer.setSize(window.innerWidth, window.innerHeight);
  }
  window.addEventListener('resize', onResize);

  // ---------- старт ----------
  loadingStep('Поднятие парусов…');
  ui.toast('Добро пожаловать на полигон. Space — залп, C — вид капитана.');
  ui.toast('Пробейте борт ниже ватерлинии и наблюдайте за затоплением.', false, 'tip2', 1);
  const loading = document.getElementById('loading');
  loading.style.opacity = '0';
  setTimeout(() => loading.remove(), 700);
  requestAnimationFrame(frame);
}

boot().catch((err) => {
  console.error(err);
  loadingStep('Ошибка запуска: ' + err.message);
});
