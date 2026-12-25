/**
 * stern.js — кормовой блок фрегата.
 *
 * Транец собирается из досок по тем же правилам, что и обшивка бортов:
 * общая палитра (plankColors.js), та же шероховатость, лёгкая вариация
 * тона — корма окрашена в борта. Кромки транца перекрывают обшивку
 * (+0.02 по ширине), а угловые вельсы запечатывают стык: транец больше
 * не «отрывается» от корпуса. Изнутри транец закрыт тёмной стенкой —
 * сквозь пробоины видно трюм, а не небо.
 *
 * Разрушенный ряд транца ниже ватерлинии регистрируется как пробоина
 * (isSternHole + holeY) — вода идёт в кормовой отсек (см. damage.js).
 *
 * Здесь же стоит шлюпка: на шканцевой палубе у кормы, на деревянных
 * кильблоках-кронштейнах, с поперечными швартовками. Старые
 * «трубы»-галеоны по бокам транца убраны, фонари — коробчатые, с
 * тёплым свечением, а не голые цилиндры.
 */

import * as THREE from "three";
import { createSmoothTimber } from "./timbers.js";
import { strakeBaseColor, shadeStrake } from "./plankColors.js";
import { KEEL_Y, getHalfBeam, getWeatherDeckYAtZ } from "./hullGeometry.js";

/** Материал досок транца — как у обшивки бортов (белая база + цвет инстанса). */
function createSternPlankMaterial() {
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0
  });
}

/** Кривая Безье по контрольным точкам (та же схема, что в обшивке). */
function bezierThroughPoints(pts) {
  const nCtrl = pts.length - 1;
  const path = new THREE.CurvePath();
  for (let i = 0; i < nCtrl; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(nCtrl, i + 2)];
    const c1 = p1.clone().addScaledVector(p2.clone().sub(p0), 1 / 6);
    const c2 = p2.clone().addScaledVector(p3.clone().sub(p1), -1 / 6);
    path.add(new THREE.CubicBezierCurve3(p1.clone(), c1, c2, p2.clone()));
  }
  return path;
}

/** Точка на поверхности транца: u — по ширине (-1..1), vy — по высоте (0..1). */
function makeSternPoint(yBottom, yTop, zBottom) {
  return (u, vy) => {
    const y = yBottom + vy * (yTop - yBottom);
    const counterCurveZ =
      vy < 0.35
        ? zBottom - Math.sin((vy / 0.35) * (Math.PI / 2)) * 1.15
        : zBottom - 1.15 - ((vy - 0.35) / 0.65) * 0.72;
    const yn = THREE.MathUtils.clamp((y - KEEL_Y) / (yTop - KEEL_Y), 0.1, 0.98);
    // +0.02: доска транца немного заходит на обшивку борта — без щели.
    const halfW = Math.max(0.45, getHalfBeam(counterCurveZ, yn) + 0.02);
    const roundAft = (1 - u * u) * 0.55;
    const archRise = (1 - u * u) * 0.32 * vy;
    return new THREE.Vector3(u * halfW, y + archRise, counterCurveZ - roundAft);
  };
}

/** Транец: доски в цвет бортов, окна, карнизы, вельсы углов, фонари. */
function buildSternTransom(world) {
  const { hullGroup, mats, registerDestructible } = world;
  const sGroup = new THREE.Group();
  const zBottom = -18.8;
  const yBottom = KEEL_Y + 2.8;
  const yTop = getWeatherDeckYAtZ(-20.4) + 3.85;
  const sternPoint = makeSternPoint(yBottom, yTop, zBottom);

  const T_ROWS = 15;
  const T_SEGS = 10;
  const sternRowPaths = [];
  for (let r = 0; r <= T_ROWS; r++) {
    const pts = [];
    for (let i = 0; i <= 8; i++) {
      pts.push(sternPoint(-1 + (2 * i) / 8, r / T_ROWS));
    }
    sternRowPaths.push(bezierThroughPoints(pts));
  }

  const sternPlankGeo = new THREE.BoxGeometry(1, 1, 1);
  const sternPlankMat = createSternPlankMaterial();
  const sC00 = new THREE.Vector3(), sC01 = new THREE.Vector3();
  const sC10 = new THREE.Vector3(), sC11 = new THREE.Vector3();
  for (let r = 0; r < T_ROWS; r++) {
    const rowGroup = new THREE.Group();
    // Ряд транца красится как соответствующий пояс обшивки борта.
    const hullRowEquiv = Math.round((r / T_ROWS) * 21);
    const baseColor = strakeBaseColor(hullRowEquiv);
    for (let s = 0; s < T_SEGS; s++) {
      const t0 = s / T_SEGS;
      const t1 = (s + 1) / T_SEGS;
      sternRowPaths[r].getPointAt(t0, sC00);
      sternRowPaths[r].getPointAt(t1, sC01);
      sternRowPaths[r + 1].getPointAt(t0, sC10);
      sternRowPaths[r + 1].getPointAt(t1, sC11);
      const center = sC00.clone().add(sC01).add(sC10).add(sC11).multiplyScalar(0.25);
      const tangentU = sC01.clone().sub(sC00).add(sC11.clone().sub(sC10)).normalize();
      const tangentY = sC10.clone().sub(sC00).add(sC11.clone().sub(sC01)).normalize();
      const normal = new THREE.Vector3().crossVectors(tangentY, tangentU).normalize();
      if (normal.z > 0) normal.negate();
      const basis = new THREE.Matrix4().makeBasis(tangentU, tangentY, normal);
      const quat = new THREE.Quaternion().setFromRotationMatrix(basis);
      const plankThickness = 0.18;
      const plankHeight = (sC00.distanceTo(sC10) + sC01.distanceTo(sC11)) * 0.5;
      const plankLen = (sC00.distanceTo(sC01) + sC10.distanceTo(sC11)) * 0.5 * 1.008;
      center.addScaledVector(normal, plankThickness * 0.5);
      const plankMesh = new THREE.Mesh(sternPlankGeo, sternPlankMat.clone());
      plankMesh.quaternion.copy(quat);
      plankMesh.scale.set(plankLen, plankHeight, plankThickness);
      plankMesh.position.copy(center);
      plankMesh.material.color = shadeStrake(baseColor, s, r);
      rowGroup.add(plankMesh);
    }
    sGroup.add(rowGroup);
    // Ряд транца — потенциальная пробоина: разрушение ряда ниже
    // ватерлинии пускает воду в кормовой отсек (см. damage.js/engine.js).
    registerDestructible(`stern_row_${r}`, rowGroup, 55, 8210464, "stern", {
      isSternHole: true,
      holeY: yBottom + ((r + 0.5) / T_ROWS) * (yTop - yBottom),
      holeArea: 1.35
    });
  }

  // Вертикальные декоративные расшивки транца.
  for (const [ti, uTrim] of [-0.68, 0, 0.68].entries()) {
    const pts = [];
    for (let i = 0; i <= 7; i++) {
      pts.push(sternPoint(uTrim, i / 7));
    }
    const path = bezierThroughPoints(pts);
    const pathLen = path.getLength();
    const T_VSEGS = 5;
    for (let s = 0; s < T_VSEGS; s++) {
      const tMid = (s + 0.5) / T_VSEGS;
      const center = path.getPointAt(tMid);
      const tangentV = path.getTangentAt(tMid).normalize();
      const uHere = uTrim + 0.12;
      const pIn = sternPoint(uHere, tMid);
      const tangentU = pIn.clone().sub(center).normalize();
      const normal = new THREE.Vector3().crossVectors(tangentU, tangentV).normalize();
      if (normal.z > 0) normal.negate();
      const basis = new THREE.Matrix4().makeBasis(tangentV, tangentU, normal);
      const quat = new THREE.Quaternion().setFromRotationMatrix(basis);
      const trimMesh = new THREE.Mesh(sternPlankGeo, mats.darkTrimMat);
      trimMesh.quaternion.copy(quat);
      trimMesh.scale.set((pathLen / T_VSEGS) * 1.02, 0.34, 0.22);
      trimMesh.position.copy(center).addScaledVector(normal, 0.1);
      sGroup.add(trimMesh);
      registerDestructible(`stern_trim_${ti}_${s}`, trimMesh, 60, 3359061, "stern");
    }
  }

  // Карнизы и окна ярусов кормы — ширина по реальной ширине корпуса,
  // без нависающих «крыльев».
  const sternYBase = getWeatherDeckYAtZ(-19.8);
  for (let tier = 0; tier < 3; tier++) {
    const tierY = sternYBase + 0.15 + tier * 1.85;
    const tierZ = -20.05 - tier * 0.26;
    const halfW = Math.min(2.65 - tier * 0.18, getHalfBeam(tierZ, 1) + 0.55);
    const archPts = [];
    for (let s = 0; s <= 16; s++) {
      const u = (s / 16) * 2 - 1;
      archPts.push(
        new THREE.Vector3(u * halfW, tierY + (1 - u * u) * 0.48, tierZ - (1 - u * u) * 0.52)
      );
    }
    const cornice = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(archPts), 20, 0.14, 8, false),
      mats.trimMat
    );
    sGroup.add(cornice);
    if (tier < 2) {
      for (let w = -2; w <= 2; w++) {
        const u = w / 2.6;
        const wx = u * (halfW - 0.35);
        const wy = tierY + 0.92 + (1 - u * u) * 0.42;
        const wz = tierZ - 0.14 - (1 - u * u) * 0.52;
        const winOval = new THREE.Mesh(
          new THREE.TorusGeometry(0.28, 0.05, 8, 16),
          mats.trimMat
        );
        winOval.scale.set(0.85, 1.25, 1);
        winOval.position.set(wx, wy, wz);
        winOval.rotation.y = u * 0.32;
        sGroup.add(winOval);
        const pane = new THREE.Mesh(
          new THREE.CircleGeometry(0.26, 14),
          new THREE.MeshStandardMaterial({
            color: 16707722,
            roughness: 0.35,
            metalness: 0,
            side: THREE.DoubleSide
          })
        );
        pane.scale.set(0.85, 1.25, 1);
        pane.position.set(wx, wy, wz);
        pane.rotation.y = u * 0.32;
        sGroup.add(pane);
      }
    }
  }

  // Угловые вельсы: запечатывают стык транца с обшивкой бортов.
  for (const side of [-1, 1]) {
    const walePts = [];
    for (let i = 0; i <= 12; i++) {
      walePts.push(sternPoint(side, i / 12));
    }
    const cornerWale = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(walePts), 24, 0.16, 8, false),
      mats.darkTrimMat
    );
    sGroup.add(cornerWale);
    registerDestructible(`stern_corner_wale_${side}`, cornerWale, 70, 2365200, "rail");
  }

  // Планширь кормы: арка поверх транца, замыкает поручни бортов.
  const rimPts = [];
  for (let i = 0; i <= 10; i++) {
    const p = sternPoint(-1 + (2 * i) / 10, 1);
    rimPts.push(new THREE.Vector3(p.x, p.y + 0.12, p.z));
  }
  const sternRim = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rimPts), 24, 0.12, 8, false),
    mats.darkTrimMat
  );
  sGroup.add(sternRim);
  registerDestructible("stern_rim", sternRim, 70, 2365200, "rail");

  // Кормовые фонари: коробчатые, со свечением.
  for (const lx of [-1.45, 0, 1.45]) {
    const bracket = createSmoothTimber(0.12, 0.52, 0.12, mats.darkTrimMat);
    bracket.position.set(lx, yTop + 0.16, -20.95);
    sGroup.add(bracket);

    const lanternGroup = new THREE.Group();
    lanternGroup.position.set(lx, yTop + 0.62, -20.95);
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.26, 0.5, 8),
      mats.darkTrimMat
    );
    lanternGroup.add(body);
    const glass = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.19, 0.4, 8),
      new THREE.MeshStandardMaterial({
        color: 16768383,
        roughness: 0.3,
        metalness: 0,
        emissive: 16764176,
        emissiveIntensity: 0.65
      })
    );
    lanternGroup.add(glass);
    const cap = new THREE.Mesh(
      new THREE.ConeGeometry(0.3, 0.24, 8),
      mats.darkTrimMat
    );
    cap.position.y = 0.36;
    lanternGroup.add(cap);
    const knob = new THREE.Mesh(
      new THREE.SphereGeometry(0.05, 8, 8),
      mats.trimMat
    );
    knob.position.y = 0.5;
    lanternGroup.add(knob);
    sGroup.add(lanternGroup);
    registerDestructible(`stern_lantern_${lx}`, lanternGroup, 45, 14251782, "prop");
  }

  // Внутренняя стенка транца: тёмный дуб, закрывает корму изнутри.
  const wallPositions = [];
  const wallIndices = [];
  const W_SEGS_U = 14;
  const W_SEGS_Y = 8;
  for (let iy = 0; iy <= W_SEGS_Y; iy++) {
    for (let iu = 0; iu <= W_SEGS_U; iu++) {
      const p = sternPoint(-1 + (2 * iu) / W_SEGS_U, iy / W_SEGS_Y);
      wallPositions.push(p.x * 0.92, p.y + 0.1, p.z + 0.34);
    }
  }
  const stride = W_SEGS_U + 1;
  for (let iy = 0; iy < W_SEGS_Y; iy++) {
    for (let iu = 0; iu < W_SEGS_U; iu++) {
      const a = iy * stride + iu;
      const b = a + 1;
      const c = (iy + 1) * stride + iu;
      const d = c + 1;
      wallIndices.push(a, c, b, b, c, d);
    }
  }
  const wallGeo = new THREE.BufferGeometry();
  wallGeo.setAttribute("position", new THREE.Float32BufferAttribute(wallPositions, 3));
  wallGeo.setIndex(wallIndices);
  wallGeo.computeVertexNormals();
  const sternWall = new THREE.Mesh(
    wallGeo,
    new THREE.MeshStandardMaterial({
      color: 0x4a3a28,
      roughness: 0.95,
      metalness: 0,
      side: THREE.DoubleSide
    })
  );
  sGroup.add(sternWall);

  hullGroup.add(sGroup);
}

/**
 * Шлюпка на корме: стоит на шканцевой палубе у самого транца,
 * на деревянных кильблоках-кронштейнах, с двумя швартовками
 * поперёк корпуса — «плавает» в буквальном смысле только после
 * того, как её выбьет выстрелом.
 */
function buildSternBoat(world) {
  const { hullGroup, mats, registerDestructible } = world;
  const boatZ = -17.2;
  const boatY = getWeatherDeckYAtZ(boatZ) + 3.65 + 0.5;

  const longboatGroup = new THREE.Group();
  longboatGroup.position.set(0, boatY, boatZ);

  const boatHull = new THREE.Mesh(
    new THREE.SphereGeometry(1, 16, 12, 0, Math.PI * 2, Math.PI * 0.48, Math.PI * 0.52),
    mats.mastWoodMat
  );
  boatHull.scale.set(1.05, 0.88, 3.0);
  boatHull.position.y = 0.78;
  longboatGroup.add(boatHull);
  const boatGunwale = new THREE.Mesh(
    new THREE.TorusGeometry(1, 0.075, 8, 24),
    mats.darkTrimMat
  );
  boatGunwale.rotation.x = Math.PI / 2;
  boatGunwale.scale.set(1.05, 3.0, 1);
  boatGunwale.position.y = 0.78;
  longboatGroup.add(boatGunwale);
  for (const tz of [-1.6, -0.5, 0.6, 1.7]) {
    const thwart = createSmoothTimber(1.85, 0.08, 0.24, mats.ribMat);
    thwart.position.set(0, 0.68, tz);
    longboatGroup.add(thwart);
  }

  // Кильблоки-кронштейны: пары фигурных колодок под скулами шлюпки.
  for (const bz of [-1.7, 1.7]) {
    const keelBlock = createSmoothTimber(1.45, 0.62, 0.34, mats.ribMat);
    keelBlock.position.set(0, -0.42, bz);
    longboatGroup.add(keelBlock);
    for (const side of [-1, 1]) {
      const cradle = createSmoothTimber(0.42, 0.5, 0.3, mats.ribMat);
      cradle.position.set(side * 0.88, -0.18, bz);
      cradle.rotation.z = side * 0.5;
      longboatGroup.add(cradle);
    }
  }

  // Швартовки: тросы поперёк шлюпки, прихвачены к палубным колодкам.
  for (const lz of [-1.05, 0.85]) {
    const lashing = new THREE.Mesh(
      new THREE.TorusGeometry(1.12, 0.055, 6, 24),
      mats.riggingMat
    );
    lashing.rotation.y = Math.PI / 2;
    lashing.scale.set(1, 0.86, 2.8);
    lashing.position.set(0, 0.7, lz);
    longboatGroup.add(lashing);
    // Колодка у скулы: трос «прихвачен» к палубе.
    for (const side of [-1, 1]) {
      const cleat = createSmoothTimber(0.16, 0.12, 0.22, mats.darkTrimMat);
      cleat.position.set(side * 1.02, -0.62, lz);
      longboatGroup.add(cleat);
    }
  }

  hullGroup.add(longboatGroup);
  registerDestructible("ship_longboat", longboatGroup, 95, 10118452, "prop");
}

/** Строит весь кормовой блок: транец, фонари и шлюпку на кронштейнах. */
export function buildSternArea(world) {
  buildSternTransom(world);
  buildSternBoat(world);
}
