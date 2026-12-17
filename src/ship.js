// src/ship.js
// Детализированный 3D-фрегат XVII века:
//  - модульно-секционная структура (каждая секция — отдельный меш с health/материалом/порогом),
//  - многоточечная гидростатическая плавучесть (18 точек по килевой линии и скулам),
//  - аэродинамика парусов, руль, затопление через пробоины с реальным креном/дифферентом.
// Физическое тело — составной коллайдер Rapier3D; визуальные секции живут в локальных координатах
// тела, поэтому баллистика может тестировать попадания по локальным AABB секций.
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { makeWoodTexture, makeDeckTexture, makeSailTexture, makeFlagTexture } from './textures.js';

const RHO_WATER = 1025;
const G = 9.81;

export const SHIP = {
  length: 36, halfLen: 18, halfBeam: 4, keelY: -2, deckY: 1.7, bulwarkTop: 2.5,
  sinkWater: 480,   // тонн воды, после которых резерв плавучести исчерпан
  maxWater: 900
};

// профиль полуширины корпуса по длине (нос +x)
function hullProfile(x) {
  const t = x / SHIP.halfLen;
  if (t >= 0) return SHIP.halfBeam * Math.max(0.07, 1 - 0.93 * Math.pow(t, 2.6));
  return SHIP.halfBeam * (1 - 0.56 * Math.pow(-t, 2.2));
}
// сужение корпуса к килу
function widthAtY(y) {
  const t = THREE.MathUtils.clamp((y - SHIP.keelY) / (SHIP.deckY - SHIP.keelY), 0, 1);
  return 0.5 + 0.5 * t;
}
export function halfBeamAt(x, y = SHIP.deckY) {
  return hullProfile(x) * widthAtY(y);
}

const MATERIALS_SPEC = {
  oak:    { name: 'дуб',     resistance: 7.5 },   // кДж, поглощаемые при пробитии
  pine:   { name: 'сосна',   resistance: 4.0 },
  canvas: { name: 'парусина', resistance: 0.4 },
  iron:   { name: 'чугун',   resistance: 16.0 }
};

const SECTION_HEALTH = {
  hull: 90, bulwark: 30, deck: 70, stern: 95, bow: 110,
  mastLower: 170, mastTop: 90, yard: 45, sail: 26,
  bowsprit: 80, rudder: 130, helm: 40, cannon: 120, decor: 16, flag: 8
};

let SECTION_UID = 0;

export class Ship {
  /**
   * @param {RAPIER.World} world
   * @param {THREE.Scene} scene
   * @param {Ocean} ocean
   * @param {object} opts { name, isPlayer, flag, position:{x,y,z}, heading, hullTint }
   */
  constructor(world, scene, ocean, opts = {}) {
    this.world = world;
    this.scene = scene;
    this.ocean = ocean;
    this.name = opts.name || 'Фрегат';
    this.isPlayer = !!opts.isPlayer;
    this.flagKind = opts.flag || (this.isPlayer ? 'pirates' : 'england');

    this.group = new THREE.Group();
    this.group.name = this.name;
    scene.add(this.group);

    this.sections = [];        // все разрушаемые секции
    this.cannons = [];
    this.breaches = [];        // сквозные пробоины {x,y,z,area}
    this.water = 0;            // тонн воды в трюме
    this.waterCentroid = new THREE.Vector3(0, -1.6, 0);
    this.sailTrim = 0.8;       // 0..1 — убраность парусов
    this.rudderInput = 0;      // -1..1
    this.sunk = false;
    this.floodingCritical = false;
    this.aiHold = false;
    this.holdYaw = opts.heading || 0;
    this.onDestroyedSection = null;   // колбэк для тостов UI
    this.onBreach = null;

    this._tmpV = new THREE.Vector3();
    this._tmpV2 = new THREE.Vector3();
    this._tmpQ = new THREE.Quaternion();

    this._buildMaterials(opts.hullTint);
    this._buildHull();
    this._buildDeck();
    this._buildMasts();
    this._buildBowspritAndRudder();
    this._buildCannons();
    this._buildDecor();
    this._buildFlag();
    this._buildWaterVisual();
    this._createBody(opts.position || { x: 0, y: 0.6, z: 0 }, opts.heading || 0);
    this._cacheTotals();
    this.syncFromPhysics();
  }

  // ------------------------------------------------------------------ материалы
  _buildMaterials(hullTint) {
    const woodTex = makeWoodTexture({ base: hullTint || [104, 74, 44] });
    const pineTex = makeWoodTexture({ base: [150, 116, 74], dark: [92, 66, 40], planks: 3 });
    this.matHull = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.82, metalness: 0.04 });
    this.matDeck = new THREE.MeshStandardMaterial({ map: makeDeckTexture(), roughness: 0.85, metalness: 0.02 });
    this.matPine = new THREE.MeshStandardMaterial({ map: pineTex, roughness: 0.8, metalness: 0.03 });
    this.matSail = new THREE.MeshStandardMaterial({
      map: makeSailTexture(), roughness: 0.92, metalness: 0, side: THREE.DoubleSide
    });
    this.matIron = new THREE.MeshStandardMaterial({ color: 0x2b2b30, roughness: 0.45, metalness: 0.85 });
    this.matDarkWood = new THREE.MeshStandardMaterial({ color: 0x3a2a18, roughness: 0.9 });
    this.matRope = new THREE.LineBasicMaterial({ color: 0x241c12 });
    this.matBrass = new THREE.MeshStandardMaterial({ color: 0x9a7d3a, roughness: 0.35, metalness: 0.8 });
    this.woodMaterials = [this.matHull, this.matPine];
  }

  _addSection({ kind, mesh, material = 'oak', health, parent, extra = {} }) {
    mesh.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(mesh);
    const sec = {
      id: SECTION_UID++,
      kind,
      material,
      mesh,
      parent: parent || this.group,
      box,
      health: health ?? SECTION_HEALTH[kind] ?? 50,
      maxHealth: health ?? SECTION_HEALTH[kind] ?? 50,
      alive: true,
      resistance: MATERIALS_SPEC[material].resistance,
      ...extra
    };
    mesh.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    this.sections.push(sec);
    return sec;
  }

  // ------------------------------------------------------------------ корпус
  _buildHull() {
    const rows = [
      { name: 'трюмный пояс', y0: -2.0, y1: -0.6, kind: 'hull' },
      { name: 'ватерлиния', y0: -0.6, y1: 0.6, kind: 'hull' },
      { name: 'батарейный пояс', y0: 0.6, y1: 1.7, kind: 'hull' },
      { name: 'фальшборт', y0: 1.7, y1: 2.5, kind: 'bulwark' }
    ];
    const segs = 8;
    const x0 = -16, x1 = 16;
    const segLen = (x1 - x0) / segs;
    for (const row of rows) {
      const yc = (row.y0 + row.y1) / 2;
      const h = row.y1 - row.y0;
      for (const side of [-1, 1]) {
        for (let i = 0; i < segs; i++) {
          const xa = x0 + i * segLen, xb = xa + segLen;
          const xc = (xa + xb) / 2;
          const hb = halfBeamAt(xc, yc);
          const slope = (halfBeamAt(xb, yc) - halfBeamAt(xa, yc)) / segLen;
          const geo = new THREE.BoxGeometry(segLen * 1.08, h * 1.04, 0.26);
          const mesh = new THREE.Mesh(geo, this.matHull);
          mesh.position.set(xc, yc, side * hb);
          mesh.rotation.y = -side * Math.atan(slope);
          // легкая завалка борта внутрь/наружу
          mesh.rotation.x = side * 0.06 * (row.kind === 'bulwark' ? -1 : 1);
          this.group.add(mesh);
          this._addSection({
            kind: row.kind, mesh, material: 'oak',
            extra: {
              side, rowName: row.name, isHull: true,
              breachArea: segLen * h * 0.32,
              label: `${row.name} (${side > 0 ? 'правый' : 'левый'} борт)`
            }
          });
        }
      }
      // кормовой транец
      {
        const hb = halfBeamAt(-17.4, yc);
        const geo = new THREE.BoxGeometry(0.5, h * 1.04, hb * 2 + 0.3);
        const mesh = new THREE.Mesh(geo, this.matHull);
        mesh.position.set(-17.4, yc, 0);
        this.group.add(mesh);
        this._addSection({
          kind: 'stern', mesh, material: 'oak',
          extra: { isHull: true, breachArea: h * hb * 0.5, label: `корма (${row.name})`, side: 0 }
        });
      }
      // носовое замыкание
      {
        const hb = Math.max(0.3, halfBeamAt(16.9, yc));
        const geo = new THREE.BoxGeometry(1.6, h * 1.04, hb * 2 + 0.28);
        const mesh = new THREE.Mesh(geo, this.matHull);
        mesh.position.set(16.9, yc, 0);
        this.group.add(mesh);
        this._addSection({
          kind: 'bow', mesh, material: 'oak',
          extra: { isHull: true, breachArea: h * hb * 0.45, label: `нос (${row.name})`, side: 0 }
        });
      }
    }
    // киль и шпангоуты (силовой набор, видимый сквозь пробоины)
    const keel = new THREE.Mesh(new THREE.BoxGeometry(35, 0.5, 0.4), this.matDarkWood);
    keel.position.set(0, -2.05, 0);
    this.group.add(keel);
    this._addSection({ kind: 'decor', mesh: keel, material: 'oak', health: 400, extra: { label: 'киль', structural: true } });
    const frameGeo = new THREE.TorusGeometry(3.1, 0.12, 5, 14, Math.PI);
    for (let i = 0; i < 9; i++) {
      const x = -14 + i * 3.5;
      const frame = new THREE.Mesh(frameGeo, this.matDarkWood);
      frame.rotation.z = Math.PI;         // дуга вниз
      frame.rotation.y = Math.PI / 2;
      frame.scale.set(1, 0.72, halfBeamAt(x, 0) / 3.1);
      frame.position.set(x, 0.55, 0);
      this.group.add(frame);
      this._addSection({ kind: 'decor', mesh: frame, material: 'oak', health: 220, extra: { label: 'шпангоут', structural: true } });
    }
    // внутренний настил трюма (виден через пробоины)
    const holdFloor = new THREE.Mesh(new THREE.BoxGeometry(31, 0.15, 6.2), this.matDarkWood);
    holdFloor.position.set(0, -1.75, 0);
    this.group.add(holdFloor);
  }

  // ------------------------------------------------------------------ палуба
  _buildDeck() {
    const segs = 8, x0 = -16.5, segLen = 33 / segs;
    for (let i = 0; i < segs; i++) {
      const xc = x0 + (i + 0.5) * segLen;
      const hb = halfBeamAt(xc, SHIP.deckY) - 0.12;
      const geo = new THREE.BoxGeometry(segLen * 1.02, 0.16, hb * 2);
      const mesh = new THREE.Mesh(geo, this.matDeck);
      mesh.position.set(xc, SHIP.deckY, 0);
      this.group.add(mesh);
      this._addSection({ kind: 'deck', mesh, material: 'oak', extra: { label: 'палуба', isHull: false } });
    }
    // планширь
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(32, 0.12, 0.34), this.matDarkWood);
      rail.position.set(0, SHIP.bulwarkTop + 0.05, side * (SHIP.halfBeam - 0.22));
      this.group.add(rail);
    }
  }

  // ------------------------------------------------------------------ рангоут и паруса
  _buildMasts() {
    this.masts = [];
    const defs = [
      { x: 9.5, lowerH: 11.5, topH: 7.0, courseW: 11.5, courseH: 5.6, topW: 8.5, topH: 3.8, courseArea: 54, topArea: 34, name: 'фок-мачта' },
      { x: 0.0, lowerH: 13.0, topH: 8.0, courseW: 13.0, courseH: 6.2, topW: 9.5, topH: 4.2, courseArea: 60, topArea: 40, name: 'грот-мачта' },
      { x: -10.5, lowerH: 9.0, topH: 5.5, courseW: 8.5, courseH: 4.6, topW: 6.5, topH: 3.0, courseArea: 30, topArea: 20, name: 'бизань-мачта' }
    ];
    for (let m = 0; m < defs.length; m++) {
      const d = defs[m];
      const mastGroup = new THREE.Group();
      mastGroup.position.set(d.x, SHIP.deckY, 0);
      this.group.add(mastGroup);
      const mastRec = { def: d, group: mastGroup, sections: [], rigging: null };
      this.masts.push(mastRec);

      // нижняя мачта
      const lower = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.34, d.lowerH, 8), this.matPine);
      lower.position.y = d.lowerH / 2;
      mastGroup.add(lower);
      mastRec.sections.push(this._addSection({
        kind: 'mastLower', mesh: lower, material: 'pine', parent: mastGroup,
        extra: { mastId: m, tier: 0, label: `${d.name} (нижняя)` }
      }));
      // стеньга
      const top = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.2, d.topH, 8), this.matPine);
      top.position.y = d.lowerH + d.topH / 2 - 0.4;
      mastGroup.add(top);
      mastRec.sections.push(this._addSection({
        kind: 'mastTop', mesh: top, material: 'pine', parent: mastGroup,
        extra: { mastId: m, tier: 1, label: `${d.name} (стеньга)` }
      }));

      // реи + паруса двух ярусов
      const tiers = [
        { yardY: d.lowerH * 0.86, w: d.courseW, h: d.courseH, area: d.courseArea, tier: 0, tag: 'нижний рей' },
        { yardY: d.lowerH + d.topH * 0.72, w: d.topW, h: d.topH, area: d.topArea, tier: 1, tag: 'марса-рей' }
      ];
      for (const t of tiers) {
        const yard = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, t.w + 1.2, 6), this.matPine);
        yard.rotation.x = Math.PI / 2;
        yard.position.y = t.yardY;
        mastGroup.add(yard);
        mastRec.sections.push(this._addSection({
          kind: 'yard', mesh: yard, material: 'pine', parent: mastGroup,
          extra: { mastId: m, tier: t.tier, label: `${d.name}: ${t.tag}` }
        }));

        const sailGeo = new THREE.PlaneGeometry(t.w, t.h, 10, 7);
        sailGeo.rotateY(Math.PI / 2); // плоскость YZ, нормаль ±X — парус ловит ветер спереди/сзади
        // статичное пузо паруса
        const pos = sailGeo.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          const y = pos.getY(i), z = pos.getZ(i);
          const belly = Math.sin(((y + t.h / 2) / t.h) * Math.PI) * Math.cos((z / t.w) * Math.PI * 0.8);
          pos.setX(i, pos.getX(i) - belly * 0.9);
        }
        sailGeo.computeVertexNormals();
        const sail = new THREE.Mesh(sailGeo, this.matSail);
        sail.position.set(-0.35, t.yardY - t.h / 2 - 0.15, 0);
        mastGroup.add(sail);
        mastRec.sections.push(this._addSection({
          kind: 'sail', mesh: sail, material: 'canvas', parent: mastGroup,
          extra: { mastId: m, tier: t.tier, sailArea: t.area, label: `${d.name}: парус (${t.tag})` }
        }));
      }

      // ванты
      const pts = [];
      const topY = d.lowerH * 0.92;
      const hb = halfBeamAt(d.x, SHIP.bulwarkTop) - 0.2;
      for (let k = -2; k <= 2; k++) {
        for (const side of [-1, 1]) {
          pts.push(new THREE.Vector3(0, topY, 0));
          pts.push(new THREE.Vector3(k * 0.9, 0.85, side * hb));
        }
      }
      const rigGeo = new THREE.BufferGeometry().setFromPoints(pts);
      const rig = new THREE.LineSegments(rigGeo, this.matRope);
      mastGroup.add(rig);
      mastRec.rigging = rig;
    }
  }

  _buildBowspritAndRudder() {
    // бушприт
    const bs = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.22, 7.5, 8), this.matPine);
    bs.rotation.z = -Math.PI / 2 + 0.32;
    bs.position.set(19.2, 2.6, 0);
    this.group.add(bs);
    this._addSection({ kind: 'bowsprit', mesh: bs, material: 'pine', extra: { label: 'бушприт' } });
    // кливер (косой парус на бушприте)
    const jibGeo = new THREE.PlaneGeometry(5.2, 3.4, 6, 5);
    jibGeo.rotateY(Math.PI / 2);
    const jib = new THREE.Mesh(jibGeo, this.matSail);
    jib.position.set(15.6, 6.0, 0);
    jib.rotation.z = 0.5;
    this.group.add(jib);
    this._addSection({ kind: 'sail', mesh: jib, material: 'canvas', extra: { sailArea: 24, label: 'кливер', mastId: -1, tier: 0 } });

    // перо руля
    const rudder = new THREE.Mesh(new THREE.BoxGeometry(0.9, 3.0, 0.28), this.matDarkWood);
    rudder.position.set(-18.4, -0.6, 0);
    this.group.add(rudder);
    this.rudderSection = this._addSection({ kind: 'rudder', mesh: rudder, material: 'oak', extra: { label: 'перо руля' } });
    this.rudderMesh = rudder;

    // штурвал
    const helmGroup = new THREE.Group();
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.06, 8, 20), this.matDarkWood);
    wheel.rotation.y = Math.PI / 2;
    helmGroup.add(wheel);
    for (let i = 0; i < 8; i++) {
      const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.5, 5), this.matDarkWood);
      spoke.rotation.x = (i / 8) * Math.PI * 2;
      helmGroup.add(spoke);
    }
    const pedestal = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.9, 0.4), this.matHull);
    pedestal.position.y = -0.75;
    helmGroup.add(pedestal);
    helmGroup.position.set(-12.5, SHIP.deckY + 1.15, 0);
    this.group.add(helmGroup);
    this.helmSection = this._addSection({ kind: 'helm', mesh: helmGroup, material: 'oak', extra: { label: 'штурвал' } });
    this.helmPos = new THREE.Vector3(-11.4, SHIP.deckY, 0); // точка, где встаёт капитан
    this.helmWheel = wheel;
  }

  // ------------------------------------------------------------------ артиллерия
  _buildCannons() {
    const xs = [-12, -7.2, -2.4, 2.4, 7.2, 12];
    this.cannonXs = xs;
    for (const side of [-1, 1]) {
      for (let i = 0; i < xs.length; i++) {
        const x = xs[i];
        const hb = halfBeamAt(x, 2.1);
        const cg = new THREE.Group();
        // ствол
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.19, 1.9, 10), this.matIron);
        barrel.rotation.x = Math.PI / 2;
        barrel.position.set(0, 0.42, side * 0.55);
        cg.add(barrel);
        // лафет
        const carriage = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.4, 1.0), this.matDarkWood);
        carriage.position.set(0, 0.2, side * 0.1);
        cg.add(carriage);
        for (const wx of [-0.28, 0.28]) {
          for (const wz of [-0.3, 0.35]) {
            const wheelC = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.08, 8), this.matDarkWood);
            wheelC.rotation.z = Math.PI / 2;
            wheelC.position.set(wx, 0.14, side * 0.1 + wz);
            cg.add(wheelC);
          }
        }
        cg.position.set(x, SHIP.deckY + 0.08, side * (hb - 0.85));
        this.group.add(cg);
        const sec = this._addSection({
          kind: 'cannon', mesh: cg, material: 'iron',
          extra: { label: `орудие №${i + 1} (${side > 0 ? 'правый' : 'левый'} борт)`, side, cannonIndex: this.cannons.length }
        });
        // крышка орудийного порта (открыта, откинута вверх)
        const lid = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.08), this.matHull);
        lid.position.set(x, SHIP.bulwarkTop + 0.28, side * (halfBeamAt(x, SHIP.bulwarkTop) + 0.1));
        lid.rotation.x = side * 1.15;
        this.group.add(lid);
        this._addSection({ kind: 'decor', mesh: lid, material: 'oak', health: 12, extra: { label: 'крышка порта' } });

        this.cannons.push({
          section: sec, side, index: i, group: cg, barrel,
          baseZ: cg.position.z,
          muzzleLocal: new THREE.Vector3(x, SHIP.deckY + 0.55, side * (hb + 0.6)),
          dirLocal: new THREE.Vector3(0, 0, side),
          reload: 0, reloadTime: 6.0, recoil: 0
        });
      }
    }
  }

  // ------------------------------------------------------------------ мелкий декор
  _buildDecor() {
    const items = [
      { geo: new THREE.CylinderGeometry(0.4, 0.4, 0.9, 10), pos: [-5.5, SHIP.deckY + 0.53, 1.8], label: 'бочка' },
      { geo: new THREE.CylinderGeometry(0.4, 0.4, 0.9, 10), pos: [-5.5, SHIP.deckY + 0.53, 2.7], label: 'бочка' },
      { geo: new THREE.CylinderGeometry(0.4, 0.4, 0.9, 10), pos: [4.8, SHIP.deckY + 0.53, -2.2], label: 'бочка с ромом' },
      { geo: new THREE.CylinderGeometry(0.4, 0.4, 0.9, 10), pos: [13.5, SHIP.deckY + 0.53, 0.9], label: 'бочка с водой' },
      { geo: new THREE.BoxGeometry(0.85, 0.85, 0.85), pos: [-8.6, SHIP.deckY + 0.5, -1.9], label: 'ящик' },
      { geo: new THREE.BoxGeometry(1.1, 0.7, 0.7), pos: [6.4, SHIP.deckY + 0.43, 2.3], label: 'ящик с ядрами' },
      { geo: new THREE.BoxGeometry(0.7, 0.7, 0.7), pos: [6.4, SHIP.deckY + 1.13, 2.3], label: 'ящик' },
      { geo: new THREE.TorusGeometry(0.4, 0.14, 8, 16), pos: [-2.8, SHIP.deckY + 0.16, 2.6], label: 'бухта каната', rotX: Math.PI / 2 },
      { geo: new THREE.TorusGeometry(0.34, 0.12, 8, 16), pos: [10.8, SHIP.deckY + 0.14, -1.7], label: 'бухта каната', rotX: Math.PI / 2 }
    ];
    for (const it of items) {
      const mesh = new THREE.Mesh(it.geo, this.matHull);
      mesh.position.set(...it.pos);
      if (it.rotX) mesh.rotation.x = it.rotX;
      this.group.add(mesh);
      this._addSection({ kind: 'decor', mesh, material: 'oak', extra: { label: it.label } });
    }
    // кормовые фонари
    for (const side of [-1, 1]) {
      const lg = new THREE.Group();
      const glass = new THREE.Mesh(
        new THREE.SphereGeometry(0.22, 8, 8),
        new THREE.MeshStandardMaterial({ color: 0xffd98a, emissive: 0xffa63c, emissiveIntensity: 1.6, roughness: 0.3 })
      );
      lg.add(glass);
      const cage = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 0.55, 6, 1, true), this.matBrass);
      lg.add(cage);
      lg.position.set(-17.6, SHIP.bulwarkTop + 0.75, side * 1.4);
      this.group.add(lg);
      this._addSection({ kind: 'decor', mesh: lg, material: 'iron', health: 10, extra: { label: 'кормовой фонарь' } });
    }
    // шлюпка на палубе
    const boat = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.55, 3.6, 8, 1, false, 0, Math.PI), this.matHull);
    boat.rotation.z = Math.PI / 2;
    boat.rotation.y = Math.PI / 2;
    boat.position.set(-4.5, SHIP.deckY + 0.55, 0);
    this.group.add(boat);
    this._addSection({ kind: 'decor', mesh: boat, material: 'oak', health: 45, extra: { label: 'шлюпка' } });
  }

  // ------------------------------------------------------------------ флаг
  _buildFlag() {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 3.4, 6), this.matPine);
    pole.position.set(-16.8, SHIP.bulwarkTop + 1.7, 0);
    this.group.add(pole);
    this.flagGeo = new THREE.PlaneGeometry(1.9, 1.15, 14, 8);
    this.flagBasePos = this.flagGeo.attributes.position.array.slice();
    this.flagMat = new THREE.MeshStandardMaterial({
      map: makeFlagTexture(this.flagKind), side: THREE.DoubleSide, roughness: 0.9
    });
    this.flagMesh = new THREE.Mesh(this.flagGeo, this.flagMat);
    this.flagMesh.position.set(-17.8, SHIP.bulwarkTop + 2.75, 0);
    this.group.add(this.flagMesh);
    this._addSection({ kind: 'flag', mesh: this.flagMesh, material: 'canvas', extra: { label: 'флаг' } });
  }

  setFlag(kind) {
    this.flagKind = kind;
    const old = this.flagMat.map;
    this.flagMat.map = makeFlagTexture(kind);
    this.flagMat.needsUpdate = true;
    if (old) old.dispose();
  }

  // ------------------------------------------------------------------ вода в трюме (визуал)
  _buildWaterVisual() {
    this.waterMesh = new THREE.Mesh(
      new THREE.BoxGeometry(30.5, 1, 6.4),
      new THREE.MeshStandardMaterial({
        color: 0x2e6f8e, transparent: true, opacity: 0.55, roughness: 0.15, metalness: 0.1
      })
    );
    this.waterMesh.visible = false;
    this.group.add(this.waterMesh);
  }

  // ------------------------------------------------------------------ физическое тело
  _createBody(position, heading) {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
      .setLinearDamping(0.12)
      .setAngularDamping(0.9)
      .setCanSleep(false)
      .setCcdEnabled(true);
    this.body = this.world.createRigidBody(desc);

    const addBox = (hx, hy, hz, x, y, z, density) => {
      const cd = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setTranslation(x, y, z)
        .setDensity(density)
        .setFriction(0.7)
        .setRestitution(0.05);
      this.world.createCollider(cd, this.body);
    };
    // составной коллайдер корпуса: днище, палуба, фальшборты, оконечности
    addBox(16.5, 1.85, 3.7, 0, -0.15, 0, 350);
    addBox(16.5, 0.09, 3.7, 0, SHIP.deckY, 0, 300);
    addBox(16.5, 0.4, 0.14, 0, 2.1, 3.72, 300);
    addBox(16.5, 0.4, 0.14, 0, 2.1, -3.72, 300);
    addBox(0.6, 1.2, 2.0, -17.2, 0.6, 0, 300);
    addBox(1.2, 1.0, 0.8, 17.0, 0.4, 0, 300);

    this.mass = this.body.mass();
    // 18 точек плавучести: 6 по длине × 3 по ширине, на уровне днища
    this.buoyPoints = [];
    const xs = [-15, -9, -3, 3, 9, 15], zs = [-2.6, 0, 2.6];
    const areaPer = (33 * 7.4) / (xs.length * zs.length);
    for (const x of xs) for (const z of zs) {
      this.buoyPoints.push({ local: new THREE.Vector3(x, SHIP.keelY, z), area: areaPer });
    }
  }

  _cacheTotals() {
    this.totalSailArea = this.sections.filter((s) => s.kind === 'sail').reduce((a, s) => a + (s.sailArea || 0), 0);
    this.totalHullHealth = this.sections.filter((s) => s.isHull).reduce((a, s) => a + s.maxHealth, 0);
    this.totalCannons = this.cannons.length;
  }

  // ------------------------------------------------------------------ гидростатика + аэродинамика
  applyForces(dt, t, params) {
    if (!this.body) return;
    const body = this.body;
    // В Rapier силы/моменты ПЕРСИСТЕНТНЫ между шагами — сбрасываем перед каждым пересчетом,
    // иначе плавучесть и тяга парусов накапливались бы бесконечно.
    body.resetForces(true);
    body.resetTorques(true);
    const pos = body.translation();
    const rot = body.rotation();
    this._tmpQ.set(rot.x, rot.y, rot.z, rot.w);
    const q = this._tmpQ;
    const linvel = body.linvel();
    const angvel = body.angvel();
    const weight = this.mass * G;

    // --- многоточечная плавучесть ---
    const maxPointForce = (weight / this.buoyPoints.length) * 2.6;
    for (const bp of this.buoyPoints) {
      const wp = this._tmpV.copy(bp.local).applyQuaternion(q).add(this._tmpV2.set(pos.x, pos.y, pos.z));
      const waveH = this.ocean.getWaveHeight(wp.x, wp.z, t);
      const depth = waveH - wp.y;
      if (depth <= 0) continue;
      // скорость точки = v + ω × r
      const rx = wp.x - pos.x, ry = wp.y - pos.y, rz = wp.z - pos.z;
      const vy = linvel.y + angvel.z * rx - angvel.x * rz;
      let F = RHO_WATER * G * bp.area * Math.min(depth, 3.2);
      F -= vy * 1100 * bp.area;
      F = THREE.MathUtils.clamp(F, 0, maxPointForce);
      body.addForceAtPoint({ x: 0, y: F, z: 0 }, { x: wp.x, y: wp.y, z: wp.z }, true);
    }

    // --- затопление: пробоины ниже волны ---
    let inflowTotal = 0;
    let cx = 0, cz = 0;
    this.activeBreachCount = 0;
    for (const b of this.breaches) {
      const wp = this._tmpV.set(b.x, b.y, b.z).applyQuaternion(q).add(this._tmpV2.set(pos.x, pos.y, pos.z));
      const waveH = this.ocean.getWaveHeight(wp.x, wp.z, t);
      const depth = waveH - wp.y;
      b.worldPos = b.worldPos || new THREE.Vector3();
      b.worldPos.copy(wp);
      b.submerged = depth > 0;
      if (depth > 0 && !this.sunk) {
        this.activeBreachCount++;
        // Торричелли: Q = Cd * A * sqrt(2 g h)
        const Q = 1.5 * 0.62 * b.area * Math.sqrt(2 * G * Math.min(depth, 4)) * dt;
        inflowTotal += Q;
        cx += b.x * Q; cz += b.z * Q;
      }
    }
    if (inflowTotal > 0 && this.water < SHIP.maxWater) {
      const prev = this.water;
      this.water = Math.min(SHIP.maxWater, this.water + inflowTotal);
      // центроид воды смещается к свежим пробоинам
      const k = inflowTotal / Math.max(this.water, 0.001);
      this.waterCentroid.x += ((cx / inflowTotal) - this.waterCentroid.x) * k;
      this.waterCentroid.z += ((cz / inflowTotal) - this.waterCentroid.z) * k;
      this.waterCentroid.y = -1.6;
      if (prev < SHIP.sinkWater && this.water >= SHIP.sinkWater) this.floodingCritical = true;
    }
    // вес воды приложен к центроиду → реальный крен и дифферент
    if (this.water > 0.01) {
      const wp = this._tmpV.copy(this.waterCentroid).applyQuaternion(q).add(this._tmpV2.set(pos.x, pos.y, pos.z));
      const W = this.water * 1000 * G;
      body.addForceAtPoint({ x: 0, y: -W, z: 0 }, { x: wp.x, y: wp.y, z: wp.z }, true);
    }

    // --- аэродинамика парусов ---
    const forward = this._tmpV.set(1, 0, 0).applyQuaternion(q);
    const right = this._tmpV2.set(0, 0, 1).applyQuaternion(q);
    const wind = this.ocean.getWindVector(new THREE.Vector3());
    const windSpeed = wind.length();
    const windDir = windSpeed > 0.01 ? wind.clone().divideScalar(windSpeed) : new THREE.Vector3(1, 0, 0);
    const sailArea = this.getAliveSailArea() * this.sailTrim;
    if (!this.sunk && sailArea > 0 && windSpeed > 0.1) {
      const align = 0.22 + 0.78 * Math.max(0, forward.dot(windDir));
      const thrust = windSpeed * windSpeed * sailArea * 1.3 * align * this.sailTrim;
      const appPoint = new THREE.Vector3(0, 5.2, 0).applyQuaternion(q).add(new THREE.Vector3(pos.x, pos.y, pos.z));
      body.addForceAtPoint(
        { x: forward.x * thrust, y: 0, z: forward.z * thrust },
        { x: appPoint.x, y: appPoint.y, z: appPoint.z }, true
      );
      // боковой дрейф от ветра (крен)
      const lateralWind = wind.dot(right);
      const sideF = lateralWind * Math.abs(lateralWind) * sailArea * 0.06;
      body.addForceAtPoint(
        { x: right.x * sideF, y: 0, z: right.z * sideF },
        { x: appPoint.x, y: appPoint.y, z: appPoint.z }, true
      );
    }

    // --- сопротивление воды (киль гасит боковое скольжение) ---
    const vF = linvel.x * forward.x + linvel.z * forward.z;
    const vR = linvel.x * right.x + linvel.z * right.z;
    let dragLong = 4200, dragLat = 52000;
    if (this.aiHold) { dragLong = 120000; dragLat = 120000; }
    const deckWorldY = pos.y + SHIP.deckY;
    const submergeExtra = deckWorldY < this.ocean.getWaveHeight(pos.x, pos.z, t) ? 25000 : 0;
    body.addForce({
      x: -forward.x * vF * (dragLong + submergeExtra) - right.x * vR * dragLat,
      y: 0,
      z: -forward.z * vF * (dragLong + submergeExtra) - right.z * vR * dragLat
    }, true);

    // --- руль ---
    const speed = Math.hypot(linvel.x, linvel.z);
    const authority = this.rudderSection.alive && !this.sunk ? 1 : 0;
    if (this.aiHold) {
      // удержание курса полигональной мишени
      const yaw = this.getYaw();
      let diff = this.holdYaw - yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      body.addTorque({ x: 0, y: diff * 3.0e6 - angvel.y * 2.0e6, z: 0 }, true);
    } else if (Math.abs(this.rudderInput) > 0.001) {
      const torque = this.rudderInput * authority * (1.2 + speed * 1.4) * 0.7e6;
      body.addTorque({ x: 0, y: torque, z: 0 }, true);
      this.rudderMesh.rotation.y = this.rudderInput * 0.5;
    } else {
      this.rudderMesh.rotation.y *= 0.9;
    }

    // --- признаки утопания ---
    if (pos.y < -10 && !this.sunk) {
      this.sunk = true;
      if (this.onDestroyedSection) this.onDestroyedSection({ kind: 'sunk', label: this.name });
    }
  }

  // ------------------------------------------------------------------ визуальное обновление
  syncFromPhysics() {
    const p = this.body.translation();
    const r = this.body.rotation();
    this.group.position.set(p.x, p.y, p.z);
    this.group.quaternion.set(r.x, r.y, r.z, r.w);
    this.group.updateMatrixWorld(true);
  }

  updateVisual(dt, t) {
    // флаг: бегущая волна по полотнищу, амплитуда от ветра
    if (this.flagMesh.visible !== false && this.flagGeo) {
      const posAttr = this.flagGeo.attributes.position;
      const base = this.flagBasePos;
      const windAmp = 0.06 + this.ocean.windSpeed * 0.014;
      for (let i = 0; i < posAttr.count; i++) {
        const bx = base[i * 3], by = base[i * 3 + 1];
        const k = (bx + 0.95) / 1.9; // 0 у древка → 1 у свободного края
        posAttr.setZ(i, Math.sin(bx * 3.2 - t * (4 + this.ocean.windSpeed * 0.5) + by * 1.5) * windAmp * k);
        posAttr.setY(i, by + Math.sin(bx * 2.0 - t * 3.1) * 0.02 * k);
      }
      posAttr.needsUpdate = true;
      this.flagGeo.computeVertexNormals();
    }
    // откат пушек и перезарядка
    for (const c of this.cannons) {
      if (c.reload > 0) c.reload = Math.max(0, c.reload - dt);
      if (c.recoil > 0) {
        c.recoil = Math.max(0, c.recoil - dt * 1.4);
        const off = Math.sin(Math.min(1, c.recoil) * Math.PI) * 0.55;
        c.group.position.z = c.baseZ - c.side * off;
      }
    }
    // уровень воды в трюме
    if (this.water > 0.05) {
      const level = Math.min(3.4, this.water / 198);
      this.waterMesh.visible = true;
      this.waterMesh.scale.y = Math.max(0.02, level);
      this.waterMesh.position.set(0, -1.9 + level / 2, 0);
    } else {
      this.waterMesh.visible = false;
    }
  }

  // ------------------------------------------------------------------ запросы состояния
  getAliveSailArea() {
    let a = 0;
    for (const s of this.sections) if (s.kind === 'sail' && s.alive) a += s.sailArea || 0;
    return a;
  }
  getYaw() {
    const r = this.body.rotation();
    const f = this._tmpV.set(1, 0, 0).applyQuaternion(this._tmpQ.set(r.x, r.y, r.z, r.w));
    return Math.atan2(-f.z, f.x);
  }
  getForward(out = new THREE.Vector3()) {
    const r = this.body.rotation();
    return out.set(1, 0, 0).applyQuaternion(this._tmpQ.set(r.x, r.y, r.z, r.w));
  }
  getRight(out = new THREE.Vector3()) {
    const r = this.body.rotation();
    return out.set(0, 0, 1).applyQuaternion(this._tmpQ.set(r.x, r.y, r.z, r.w));
  }
  getStatus() {
    const v = this.body.linvel();
    const speed = Math.hypot(v.x, v.z);
    const r = this.body.rotation();
    const q = this._tmpQ.set(r.x, r.y, r.z, r.w);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const heel = Math.asin(THREE.MathUtils.clamp(up.z, -1, 1)) * 180 / Math.PI;
    const trim = Math.asin(THREE.MathUtils.clamp(-up.x, -1, 1)) * 180 / Math.PI;
    let hullHealth = 0;
    for (const s of this.sections) if (s.isHull && s.alive) hullHealth += s.health;
    const gunsAlive = this.cannons.filter((c) => c.section.alive).length;
    const gunsReady = this.cannons.filter((c) => c.section.alive && c.reload <= 0).length;
    let heading = (this.getYaw() * 180 / Math.PI) % 360;
    if (heading < 0) heading += 360;
    return {
      sailsPct: this.totalSailArea ? this.getAliveSailArea() / this.totalSailArea : 0,
      hullPct: this.totalHullHealth ? hullHealth / this.totalHullHealth : 0,
      gunsAlive, gunsReady, totalCannons: this.totalCannons,
      water: this.water, waterPct: this.water / SHIP.sinkWater,
      speedKn: speed * 1.944, heading, heel, trim,
      sunk: this.sunk, floodingCritical: this.floodingCritical,
      breaches: this.breaches.length, activeBreaches: this.activeBreachCount || 0
    };
  }

  canFire(side) {
    return this.cannons.some((c) => c.side === side && c.section.alive && c.reload <= 0) && !this.sunk;
  }

  readyCannons(side) {
    return this.cannons.filter((c) => c.side === side && c.section.alive && c.reload <= 0);
  }

  // ------------------------------------------------------------------ ремонт / сброс
  repair() {
    for (const s of this.sections) {
      s.health = s.maxHealth;
      if (!s.alive) {
        s.alive = true;
        s.parent.add(s.mesh);
        s.mesh.visible = true;
      }
    }
    for (const m of this.masts) if (m.rigging) m.rigging.visible = true;
    for (const c of this.cannons) { c.reload = 0; c.recoil = 0; c.group.position.z = c.baseZ; }
    this.breaches.length = 0;
    this.water = 0;
    this.waterCentroid.set(0, -1.6, 0);
    this.sunk = false;
    this.floodingCritical = false;
    this.waterMesh.visible = false;
  }

  reset(position, heading) {
    this.repair();
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    this.body.setTranslation({ x: position.x, y: position.y, z: position.z }, true);
    this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.holdYaw = heading;
    this.rudderInput = 0;
    this.sailTrim = 0.8;
    this.syncFromPhysics();
  }

  // границы палубы для ходьбы от первого лица
  walkClamp(x, z) {
    const cx = THREE.MathUtils.clamp(x, -15.6, 15.6);
    const hb = halfBeamAt(cx, SHIP.deckY) - 0.55;
    return { x: cx, z: THREE.MathUtils.clamp(z, -hb, hb) };
  }
}
