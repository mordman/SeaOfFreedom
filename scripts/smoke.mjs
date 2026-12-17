// scripts/smoke.mjs
// Физический smoke-тест Этапа 1 без WebGL: Rapier3D + плавучесть + баллистика + разрушение +
// затопление + ремонт. Запуск: npm run smoke
// Canvas 2D стабится минимальной заглушкой (текстуры генерируются, но не растеризуются).

// ---- DOM-заглушка для CanvasTexture ----
const gradient = { addColorStop() {} };
const ctxStub = new Proxy({}, {
  get(_t, p) {
    if (p === 'createImageData') return (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
    if (p === 'getImageData') return (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) });
    if (p === 'createRadialGradient' || p === 'createLinearGradient') return () => gradient;
    if (p === 'measureText') return () => ({ width: 0 });
    return () => {};
  },
  set() { return true; }
});
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => ctxStub }),
  createElementNS: () => ({ width: 0, height: 0, style: {}, getContext: () => ctxStub })
};
globalThis.window = { devicePixelRatio: 1, addEventListener() {} };
globalThis.self = globalThis;

const THREE = await import('three');
const RAPIER = (await import('@dimforge/rapier3d-compat')).default;
await RAPIER.init();

const { Ocean } = await import('../src/ocean.js');
const { Ship } = await import('../src/ship.js');
const { DestructionSystem } = await import('../src/destruction.js');
const { Ballistics, Effects } = await import('../src/ballistics.js');

const scene = new THREE.Scene();
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
const DT = 1 / 60;
world.timestep = DT;
{
  const seabed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -32, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(3000, 1, 3000), seabed);
}

const ocean = new Ocean(scene);
ocean.setWind(8, 45);
ocean.setWaveHeight(1);

const params = { hullStrength: 1, mastStrength: 1, cannonPower: 1 };
const player = new Ship(world, scene, ocean, { name: 'P', isPlayer: true, position: { x: 0, y: 0.6, z: 0 }, heading: 0 });
const enemy = new Ship(world, scene, ocean, { name: 'E', position: { x: 0, y: 0.6, z: 60 }, heading: Math.PI });
enemy.aiHold = true; enemy.sailTrim = 0;

const effects = new Effects(scene, ocean);
const destruction = new DestructionSystem(world, scene, ocean, effects, params);
destruction.registerShip(player); destruction.registerShip(enemy);
const ballistics = new Ballistics(scene, ocean, destruction, params);
ballistics.effects = effects;
ballistics.registerShip(player); ballistics.registerShip(enemy);

let simT = 0;
function steps(n) {
  for (let i = 0; i < n; i++) {
    simT += DT;
    player.applyForces(DT, simT, params);
    enemy.applyForces(DT, simT, params);
    world.step();
    player.syncFromPhysics();
    enemy.syncFromPhysics();
    ballistics.update(DT, simT);
    destruction.update(DT, simT);
    effects.update(DT, [player, enemy], simT);
    player.updateVisual(DT, simT);
    enemy.updateVisual(DT, simT);
  }
}
const fin = (v) => Number.isFinite(v);
function assert(cond, msg) {
  if (!cond) { console.error('FAIL:', msg); process.exit(1); }
  console.log('ok  -', msg);
}

// 1) синхронизация волн JS ↔ параметры
const h1 = ocean.getWaveHeight(10, 20, 3.5);
assert(fin(h1) && Math.abs(h1) < 5, `getWaveHeight конечна (${h1.toFixed(3)} м)`);
const n1 = ocean.getWaveNormal(10, 20, 3.5);
assert(Math.abs(n1.length() - 1) < 1e-6, 'getWaveNormal нормирована');

// 2) плавучесть: 12 секунд качки
steps(720);
const py = player.body.translation().y;
const st = player.getStatus();
assert(fin(py) && py > 0.1 && py < 1.4, `фрегат плавает на волне (y=${py.toFixed(2)}, крен=${st.heel.toFixed(1)}°)`);
assert(Math.abs(st.heel) < 12 && Math.abs(st.trim) < 12, 'остойчивость: крен/дифферент в разумных пределах');
assert(player.water === 0, 'трюм сух без пробоин');

// 3) залп с возвышением по дистанции → пробитие борта противника
const v = 55;
function aimAtEnemy(ship, cannon) {
  const muzzle = cannon.muzzleLocal.clone().applyMatrix4(ship.group.matrixWorld);
  const target = enemy.group.position.clone().add(new THREE.Vector3(0, -0.35, 0));
  const flat = target.clone().sub(muzzle); flat.y = 0;
  const d = flat.length(); flat.normalize();
  const elev = 0.5 * Math.asin(Math.min(0.85, 9.81 * d / (v * v)));
  const dir = flat.multiplyScalar(Math.cos(elev)).add(new THREE.Vector3(0, Math.sin(elev), 0));
  return { dir: dir.normalize(), speed: v };
}
for (let salvo = 0; salvo < 4; salvo++) {
  const fired = ballistics.fireBroadside(player, 1, aimAtEnemy);
  assert(fired > 0, `залп №${salvo + 1}: выстрелило ${fired} орудий`);
  steps(60 * 7); // полет + перезарядка
}
const destroyed = enemy.sections.filter((s) => !s.alive).length;
assert(destroyed > 0, `разрушено секций противника: ${destroyed}`);
assert(enemy.breaches.length > 0, `сквозных пробоин: ${enemy.breaches.length}`);
assert(destruction.debris.length > 0, `физических обломков в мире: ${destruction.debris.length}`);

// 4) затопление: 30 секунд течи
const waterBefore = enemy.water;
steps(60 * 30);
assert(enemy.water > waterBefore, `вода поступает в трюм: ${enemy.water.toFixed(1)} т`);
const est = enemy.getStatus();
assert(fin(est.heel) && fin(est.trim), `крен от воды ${est.heel.toFixed(1)}°, дифферент ${est.trim.toFixed(1)}°`);

// 5) критическое затопление → корабль уходит под воду
enemy.water = 900;
steps(60 * 25);
const ey = enemy.body.translation().y;
assert(ey < 0 && enemy.sunk, `противник тонет (y=${ey.toFixed(1)}, sunk=${enemy.sunk})`);

// 6) ремонт и сброс
enemy.reset({ x: 0, y: 0.6, z: 60 }, Math.PI);
steps(60 * 8);
assert(enemy.sections.every((s) => s.alive), 'ремонт восстановил все секции');
assert(enemy.water === 0 && !enemy.sunk, 'трюм осушен, корабль снова плавает');
assert(enemy.body.translation().y > 0, 'плавучесть после сброса восстановлена');

// 7) обломки плавают и исчезают
const d0 = destruction.debris[0];
if (d0) {
  const dp = d0.body.translation();
  assert(fin(dp.y) && dp.y > -5, `обломок на воде/в воздухе (y=${dp.y.toFixed(2)})`);
}
steps(60 * 40);
assert(destruction.debris.every((d) => fin(d.body.translation().y)), 'обломки стабильны после 40 с');

console.log('\nSMOKE TEST PASSED ✔  (плавучесть, баллистика, разрушение, затопление, ремонт)');
process.exit(0);
