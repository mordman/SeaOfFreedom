// src/ballistics.js
// Баллистика чугунных ядер: ручной интегратор с гравитацией и подшагами, точная проверка
// сегмента траектории против локальных AABB секций кораблей (slab-метод), пробитие навылет
// с остаточной энергией (двойные сквозные пробоины), всплески при падении в воду.
// Здесь же — Effects: вспышки, дым, щепки-пыль, всплески, струи из пробоин, пузыри утопания.
import * as THREE from 'three';
import { makeSoftCircleTexture, makeSmokeTexture } from './textures.js';

const G = 9.81;
const BALL_MASS = 12;      // кг, 24-фунтовое ядро (условно)
const BALL_RADIUS = 0.11;

// пересечение сегмента (p0→p1) с AABB, возвращает t входа [0..1] или -1
function segmentAABB(p0, p1, box) {
  let tmin = 0, tmax = 1;
  const d = { x: p1.x - p0.x, y: p1.y - p0.y, z: p1.z - p0.z };
  const mins = [box.min.x, box.min.y, box.min.z];
  const maxs = [box.max.x, box.max.y, box.max.z];
  const o = [p0.x, p0.y, p0.z];
  const dd = [d.x, d.y, d.z];
  for (let a = 0; a < 3; a++) {
    if (Math.abs(dd[a]) < 1e-9) {
      if (o[a] < mins[a] || o[a] > maxs[a]) return -1;
    } else {
      let t1 = (mins[a] - o[a]) / dd[a];
      let t2 = (maxs[a] - o[a]) / dd[a];
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return -1;
    }
  }
  return tmin;
}

export class Ballistics {
  constructor(scene, ocean, destruction, params) {
    this.scene = scene;
    this.ocean = ocean;
    this.destruction = destruction;
    this.params = params;
    this.ships = [];
    this.balls = [];
    this.effects = null; // устанавливается извне
    this.ballGeo = new THREE.SphereGeometry(BALL_RADIUS, 10, 8);
    this.ballMat = new THREE.MeshStandardMaterial({ color: 0x1c1c20, roughness: 0.4, metalness: 0.85 });
    this._invQ = new THREE.Quaternion();
    this._v0 = new THREE.Vector3();
    this._v1 = new THREE.Vector3();
    this._shipPos = new THREE.Vector3();
  }

  registerShip(ship) { this.ships.push(ship); }

  /**
   * Выстрел из пушки корабля.
   * @param {Ship} ship
   * @param {object} cannon
   * @param {object} aim { dir: THREE.Vector3 (мир), speed?: number } — если не задан, стреляет прямо по борту
   */
  fireCannon(ship, cannon, aim = null) {
    if (!cannon.section.alive || cannon.reload > 0 || ship.sunk) return false;
    ship.group.updateMatrixWorld(true);
    const muzzle = cannon.muzzleLocal.clone().applyMatrix4(ship.group.matrixWorld);
    let dir, speed;
    if (aim) {
      dir = aim.dir.clone().normalize();
      speed = aim.speed || 55 * this.params.cannonPower;
    } else {
      dir = cannon.dirLocal.clone().applyQuaternion(ship.group.quaternion).normalize();
      dir.y += 0.035; // небольшое возвышение для дальности
      dir.normalize();
      speed = 55 * this.params.cannonPower;
    }
    const shipVel = ship.body.linvel();
    const vel = dir.clone().multiplyScalar(speed).add(new THREE.Vector3(shipVel.x, shipVel.y, shipVel.z));

    const mesh = new THREE.Mesh(this.ballGeo, this.ballMat);
    mesh.position.copy(muzzle);
    this.scene.add(mesh);
    this.balls.push({
      pos: muzzle.clone(), vel, mesh, owner: ship,
      energyKJ: 0.5 * BALL_MASS * speed * speed / 1000,
      ignored: new Set(), age: 0, ammoType: 'ball'
    });
    cannon.reload = cannon.reloadTime;
    cannon.recoil = 1;
    if (this.effects) {
      this.effects.muzzleFlash(muzzle, dir);
      this.effects.smoke(muzzle, dir, this.ocean.getWindVector(new THREE.Vector3()));
    }
    return true;
  }

  fireBroadside(ship, side, aimProvider = null) {
    let fired = 0;
    for (const c of ship.readyCannons(side)) {
      const aim = aimProvider ? aimProvider(ship, c) : null;
      if (this.fireCannon(ship, c, aim)) fired++;
    }
    return fired;
  }

  update(dt, t) {
    const sub = 2;
    const h = dt / sub;
    for (let bi = this.balls.length - 1; bi >= 0; bi--) {
      const ball = this.balls[bi];
      let removed = false;
      for (let s = 0; s < sub && !removed; s++) {
        ball.vel.y -= G * h;
        // легкое сопротивление воздуха
        ball.vel.multiplyScalar(1 - 0.008 * h);
        const p0 = this._v0.copy(ball.pos);
        const p1 = this._v1.copy(ball.pos).addScaledVector(ball.vel, h);
        ball.age += h;

        // --- проверка кораблей ---
        let best = null;
        for (const ship of this.ships) {
          if (ship === ball.owner && ball.age < 0.25) continue;
          if (ship.sunk && ship.group.position.y < -8) continue;
          // быстрый отсев по сфере корабля
          this._shipPos.copy(ship.group.position);
          const dx = p0.x - this._shipPos.x, dy = p0.y - (this._shipPos.y + 8), dz = p0.z - this._shipPos.z;
          if (dx * dx + dy * dy + dz * dz > 45 * 45) continue;
          // сегмент в локальные координаты корабля
          this._invQ.copy(ship.group.quaternion).invert();
          const l0 = p0.clone().sub(ship.group.position).applyQuaternion(this._invQ);
          const l1 = p1.clone().sub(ship.group.position).applyQuaternion(this._invQ);
          for (const sec of ship.sections) {
            if (!sec.alive || ball.ignored.has(sec.id)) continue;
            if (sec.kind === 'flag') continue;
            const tt = segmentAABB(l0, l1, sec.box);
            if (tt >= 0 && (!best || tt < best.t)) {
              best = { t: tt, ship, sec };
            }
          }
        }

        if (best) {
          const hitWorld = p0.clone().lerp(p1, best.t);
          const dir = ball.vel.clone().normalize();
          const remaining = this.destruction.applyHit(best.ship, best.sec, hitWorld, dir, ball.energyKJ, ball.ammoType);
          ball.ignored.add(best.sec.id);
          if (remaining > 2.5 && (best.sec.isHull || best.sec.kind === 'deck' || best.sec.kind === 'bulwark')) {
            // пробитие навылет: ядро продолжает полет с остаточной энергией,
            // чуть теряет скорость и отклоняется
            ball.energyKJ = remaining;
            const speedRatio = Math.sqrt(remaining / Math.max(0.1, 0.5 * BALL_MASS * ball.vel.lengthSq() / 1000));
            ball.vel.multiplyScalar(THREE.MathUtils.clamp(speedRatio, 0.35, 0.92));
            ball.vel.x += (Math.random() - 0.5) * 1.5;
            ball.vel.y += (Math.random() - 0.5) * 1.0;
            ball.vel.z += (Math.random() - 0.5) * 1.5;
            ball.pos.copy(hitWorld).addScaledVector(dir, 0.8);
          } else {
            this._removeBall(bi);
            removed = true;
          }
          continue;
        }

        ball.pos.copy(p1);
        // --- вода ---
        const waveH = this.ocean.getWaveHeight(ball.pos.x, ball.pos.z, t);
        if (ball.pos.y < waveH) {
          if (this.effects) this.effects.splash(new THREE.Vector3(ball.pos.x, waveH, ball.pos.z), Math.min(1.6, ball.vel.length() / 40));
          this._removeBall(bi);
          removed = true;
          continue;
        }
        if (ball.age > 14 || ball.pos.length() > 2500) {
          this._removeBall(bi);
          removed = true;
        }
      }
      if (!removed) ball.mesh.position.copy(ball.pos);
    }
  }

  _removeBall(index) {
    const b = this.balls[index];
    this.scene.remove(b.mesh);
    this.balls.splice(index, 1);
  }

  clear() {
    while (this.balls.length) this._removeBall(0);
  }
}

// ==================================================================== эффекты
export class Effects {
  constructor(scene, ocean) {
    this.scene = scene;
    this.ocean = ocean;
    this.particles = [];
    this.onShipEvent = null; // колбэк UI (тосты)
    this.texFlash = makeSoftCircleTexture({ inner: 'rgba(255,220,150,1)', outer: 'rgba(255,120,30,0)' });
    this.texSmoke = makeSmokeTexture();
    this.texSplash = makeSoftCircleTexture({ inner: 'rgba(235,245,250,1)', outer: 'rgba(200,225,240,0)' });
    this.texBubble = makeSoftCircleTexture({ inner: 'rgba(220,240,255,0.9)', outer: 'rgba(180,210,235,0)' });
    this.texDust = makeSoftCircleTexture({ inner: 'rgba(160,120,70,0.95)', outer: 'rgba(120,85,45,0)' });
    this._jetTimer = 0;
    this._bubbleTimer = 0;
    this.ringGeo = new THREE.RingGeometry(0.4, 0.55, 24);
    this.ringMat = new THREE.MeshBasicMaterial({ color: 0xdfeef5, transparent: true, opacity: 0.7, side: THREE.DoubleSide });
  }

  _add(tex, pos, vel, { size = 1, grow = 1, life = 1, color = 0xffffff, additive = false, opacity = 1, gravity = 0 }) {
    if (this.particles.length > 400) {
      const old = this.particles.shift();
      this.scene.remove(old.sprite);
      old.sprite.material.dispose();
    }
    const mat = new THREE.SpriteMaterial({
      map: tex, color, transparent: true, opacity,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      depthWrite: false
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.copy(pos);
    sprite.scale.setScalar(size);
    this.scene.add(sprite);
    this.particles.push({ sprite, vel: vel.clone(), life, age: 0, grow, baseSize: size, gravity, kind: 'sprite' });
  }

  muzzleFlash(pos, dir) {
    this._add(this.texFlash, pos.clone().addScaledVector(dir, 0.4), dir.clone().multiplyScalar(2), {
      size: 2.6, grow: 3, life: 0.12, additive: true, color: 0xffd9a0
    });
    // вспышка-свет не создаем на каждый выстрел ради FPS — аддитивного спрайта достаточно
  }

  smoke(pos, dir, wind) {
    for (let i = 0; i < 7; i++) {
      const v = dir.clone().multiplyScalar(3 + Math.random() * 5)
        .add(new THREE.Vector3((Math.random() - 0.5) * 2, Math.random() * 1.5, (Math.random() - 0.5) * 2))
        .addScaledVector(wind, 0.25);
      this._add(this.texSmoke, pos.clone().addScaledVector(dir, 0.3 + i * 0.25), v, {
        size: 1.2 + Math.random() * 1.2, grow: 2.2, life: 2.2 + Math.random() * 1.6,
        color: 0xcfcac2, opacity: 0.75
      });
    }
  }

  woodBurst(pos, dir, intensity = 1) {
    const n = Math.round(3 + intensity * 5);
    for (let i = 0; i < n; i++) {
      const v = dir.clone().multiplyScalar(2 + Math.random() * 6)
        .add(new THREE.Vector3((Math.random() - 0.5) * 5, Math.random() * 4, (Math.random() - 0.5) * 5));
      this._add(this.texDust, pos, v, {
        size: 0.35 + Math.random() * 0.5, grow: 1.2, life: 0.5 + Math.random() * 0.5,
        color: 0xb08a58, gravity: 6
      });
    }
  }

  splash(pos, intensity = 1) {
    for (let i = 0; i < Math.round(6 + intensity * 8); i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 1.6 * intensity;
      const v = new THREE.Vector3(Math.cos(a) * r, 4 + Math.random() * 6 * intensity, Math.sin(a) * r);
      this._add(this.texSplash, pos, v, {
        size: 0.5 + Math.random() * 0.8, grow: 1.4, life: 0.7 + Math.random() * 0.5,
        color: 0xe8f4fa, opacity: 0.9, gravity: 12
      });
    }
    // кольцо на воде
    const ring = new THREE.Mesh(this.ringGeo, this.ringMat.clone());
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(pos).add(new THREE.Vector3(0, 0.08, 0));
    this.scene.add(ring);
    this.particles.push({ sprite: ring, vel: new THREE.Vector3(), life: 1.1, age: 0, grow: 8, baseSize: 1, gravity: 0, kind: 'ring' });
  }

  // струя воды из пробоины внутрь трюма
  breachJet(breachWorld, ship) {
    const inward = ship.group.quaternion.clone();
    const toCenter = new THREE.Vector3(-breachWorld.x + ship.group.position.x, 0, -breachWorld.z + ship.group.position.z).normalize();
    for (let i = 0; i < 3; i++) {
      const v = toCenter.clone().multiplyScalar(3 + Math.random() * 2)
        .add(new THREE.Vector3((Math.random() - 0.5), -0.5 - Math.random(), (Math.random() - 0.5)));
      this._add(this.texSplash, breachWorld, v, {
        size: 0.3 + Math.random() * 0.3, grow: 0.8, life: 0.5, color: 0x9fd4e8, opacity: 0.85, gravity: 8
      });
    }
  }

  bubbles(pos) {
    for (let i = 0; i < 4; i++) {
      const p = pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 14, Math.random() * 2, (Math.random() - 0.5) * 6));
      this._add(this.texBubble, p, new THREE.Vector3((Math.random() - 0.5) * 0.5, 2.2 + Math.random() * 1.5, (Math.random() - 0.5) * 0.5), {
        size: 0.3 + Math.random() * 0.6, grow: 1.3, life: 1.4 + Math.random(), color: 0xcfe8f5, opacity: 0.7
      });
    }
  }

  update(dt, ships, t) {
    // периодические струи из активных пробоин и пузыри утопающих кораблей
    this._jetTimer -= dt;
    this._bubbleTimer -= dt;
    for (const ship of ships) {
      if (this._jetTimer <= 0) {
        let shown = 0;
        for (const b of ship.breaches) {
          if (b.submerged && b.worldPos && shown < 6 && !ship.sunk) {
            this.breachJet(b.worldPos, ship);
            shown++;
          }
        }
      }
      const p = ship.group.position;
      const waveH = this.ocean.getWaveHeight(p.x, p.z, t);
      if (this._bubbleTimer <= 0 && p.y + 1.7 < waveH && p.y > -26) {
        this.bubbles(new THREE.Vector3(p.x, waveH, p.z));
      }
    }
    if (this._jetTimer <= 0) this._jetTimer = 0.35;
    if (this._bubbleTimer <= 0) this._bubbleTimer = 0.5;

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.scene.remove(p.sprite);
        p.sprite.material.dispose();
        this.particles.splice(i, 1);
        continue;
      }
      const k = p.age / p.life;
      p.vel.y -= p.gravity * dt;
      p.sprite.position.addScaledVector(p.vel, dt);
      const s = p.baseSize + p.grow * p.age;
      p.sprite.scale.setScalar(s);
      p.sprite.material.opacity = (p.kind === 'ring' ? 0.7 : 1) * (1 - k) * (1 - k);
      if (p.kind === 'ring') p.sprite.scale.set(s, s, 1);
    }
  }
}
