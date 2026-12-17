// src/player.js
// Два режима камеры:
//  1) Орбитальная вокруг корабля игрока (OrbitControls, цель следует за кораблем).
//  2) Вид от первого лица: капитан ходит по палубе в ЛОКАЛЬНЫХ координатах корабля
//     (палуба качается вместе с корпусом — камера наследует крен/дифферент),
//     WASD + мышь (Pointer Lock), Shift — бег, E у штурвала — встать за штурвал.
// Здесь же централизованный ввод: руль, уборка парусов, залп, выбор борта.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { SHIP } from './ship.js';

const EYE = 1.65;

export class PlayerController {
  constructor(camera, domElement, ship) {
    this.camera = camera;
    this.dom = domElement;
    this.ship = ship;
    this.mode = 'orbit'; // 'orbit' | 'fp'

    // ---- орбита ----
    this.orbit = new OrbitControls(camera, domElement);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.minDistance = 12;
    this.orbit.maxDistance = 260;
    this.orbit.maxPolarAngle = Math.PI * 0.495;
    const p = ship.group.position;
    this.orbit.target.set(p.x, p.y + 4, p.z);
    camera.position.set(p.x - 42, p.y + 22, p.z + 46);

    // ---- первое лицо ----
    this.localPos = new THREE.Vector3(-9.5, SHIP.deckY + 0.08, 0);
    this.yaw = -Math.PI / 2;  // смотрим на бак (+x)
    this.pitch = 0;
    this.atHelm = false;
    this.pointerLocked = false;

    // ---- ввод ----
    this.keys = new Set();
    this.side = 1;               // борт залпа: +1 правый (+z), -1 левый
    this.fireRequested = false;
    this.repairRequested = false;
    this.toggleEnemyRequested = false;
    this.rudder = 0;
    this.sailDelta = 0;

    this._bind();
    this._tmpQ = new THREE.Quaternion();
    this._tmpE = new THREE.Euler(0, 0, 0, 'YXZ');
    this._tmpV = new THREE.Vector3();
  }

  _bind() {
    window.addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      const c = e.code;
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(c)) e.preventDefault();
      if (!this.keys.has(c)) {
        if (c === 'KeyC') this.toggleMode();
        if (c === 'KeyQ') this.side = -this.side;
        if (c === 'Space') this.fireRequested = true;
        if (c === 'KeyR') this.repairRequested = true;
        if (c === 'KeyV') this.toggleEnemyRequested = true;
        if (c === 'KeyE' && this.mode === 'fp') this._tryHelm();
      }
      this.keys.add(c);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    this.dom.addEventListener('click', () => {
      if (this.mode === 'fp' && !this.pointerLocked) {
        this.dom.requestPointerLock();
      }
    });
    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.dom;
    });
    document.addEventListener('mousemove', (e) => {
      if (this.mode !== 'fp' || !this.pointerLocked) return;
      this.yaw -= e.movementX * 0.0023;
      this.pitch -= e.movementY * 0.0023;
      this.pitch = THREE.MathUtils.clamp(this.pitch, -1.35, 1.35);
    });
  }

  _requestLock() {
    // в sandboxed-iframe pointer lock может быть запрещен — не роняем игру
    try {
      const p = this.dom.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch { /* ignore */ }
  }

  toggleMode() {
    if (this.mode === 'orbit') {
      this.mode = 'fp';
      this.orbit.enabled = false;
      this.atHelm = false;
      this._requestLock();
    } else {
      this.mode = 'orbit';
      this.orbit.enabled = true;
      this.atHelm = false;
      if (document.pointerLockElement) document.exitPointerLock();
      // вернуть камеру на орбиту
      const p = this.ship.group.position;
      this.orbit.target.set(p.x, p.y + 4, p.z);
      this.camera.position.set(p.x - 42, p.y + 22, p.z + 46);
    }
  }

  _tryHelm() {
    if (this.atHelm) { this.atHelm = false; return; }
    const d = this.localPos.distanceTo(this.ship.helmPos);
    if (d < 2.2 && this.ship.helmSection.alive) {
      this.atHelm = true;
      this.localPos.copy(this.ship.helmPos);
      this.yaw = -Math.PI / 2;
      this.pitch = 0;
    }
  }

  get nearHelm() {
    return this.mode === 'fp' && !this.atHelm && this.localPos.distanceTo(this.ship.helmPos) < 2.2 && this.ship.helmSection.alive;
  }

  update(dt) {
    // ---- руль и паруса ----
    this.rudder = 0;
    this.sailDelta = 0;
    const steeringAllowed = this.mode === 'orbit' || this.atHelm;
    if (steeringAllowed) {
      if (this.keys.has('ArrowLeft')) this.rudder += 1;   // поворот влево (нос против часовой)
      if (this.keys.has('ArrowRight')) this.rudder -= 1;
      if (this.keys.has('ArrowUp')) this.sailDelta += 1;
      if (this.keys.has('ArrowDown')) this.sailDelta -= 1;
    }
    if (this.atHelm) {
      if (this.keys.has('KeyA')) this.rudder += 1;
      if (this.keys.has('KeyD')) this.rudder -= 1;
      if (this.keys.has('KeyW')) this.sailDelta += 1;
      if (this.keys.has('KeyS')) this.sailDelta -= 1;
    }

    if (this.mode === 'orbit') {
      const p = this.ship.group.position;
      // цель мягко следует за кораблем, сохраняя пользовательский оффсет камеры
      const delta = this._tmpV.set(p.x, p.y + 4, p.z).sub(this.orbit.target).multiplyScalar(Math.min(1, dt * 4));
      this.orbit.target.add(delta);
      this.camera.position.add(delta);
      this.orbit.update();
      return;
    }

    // ---- ходьба по палубе (локальные координаты корабля) ----
    if (!this.atHelm) {
      const run = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      const speed = run ? 5.2 : 2.6;
      let mx = 0, mz = 0;
      if (this.keys.has('KeyW')) mx += 1;
      if (this.keys.has('KeyS')) mx -= 1;
      if (this.keys.has('KeyA')) mz += 1;
      if (this.keys.has('KeyD')) mz -= 1;
      if (mx || mz) {
        const len = Math.hypot(mx, mz);
        mx /= len; mz /= len;
        // направление взгляда в плоскости палубы: yaw=-π/2 смотрит на +x
        const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
        const rx = -fz, rz = fx;
        const nx = this.localPos.x + (fx * mx + rx * mz) * speed * dt;
        const nz = this.localPos.z + (fz * mx + rz * mz) * speed * dt;
        const clamped = this.ship.walkClamp(nx, nz);
        this.localPos.x = clamped.x;
        this.localPos.z = clamped.z;
      }
    }

    // камера = трансформация корабля × локальная поза капитана
    const shipQ = this.ship.group.quaternion;
    const eyeLocal = this._tmpV.set(this.localPos.x, this.localPos.y + EYE, this.localPos.z);
    this.camera.position.copy(eyeLocal.applyMatrix4(this.ship.group.matrixWorld));
    this._tmpE.set(this.pitch, this.yaw, 0);
    this._tmpQ.setFromEuler(this._tmpE);
    this.camera.quaternion.copy(shipQ).multiply(this._tmpQ);

    // штурвал крутится от руля
    if (this.ship.helmWheel) this.ship.helmWheel.rotation.x += this.rudder * dt * 2.2;
  }

  consumeFire() { const f = this.fireRequested; this.fireRequested = false; return f; }
  consumeRepair() { const f = this.repairRequested; this.repairRequested = false; return f; }
  consumeToggleEnemy() { const f = this.toggleEnemyRequested; this.toggleEnemyRequested = false; return f; }

  hints() {
    if (this.mode === 'orbit') {
      return '<b>C</b> — вид капитана · <b>←/→</b> руль · <b>↑/↓</b> паруса · <b>Space</b> залп · <b>Q</b> борт · <b>R</b> ремонт · <b>V</b> огонь врага · мышь — орбита';
    }
    if (this.atHelm) {
      return '<b>A/D</b> руль · <b>W/S</b> паруса · <b>Space</b> залп · <b>E</b> отойти от штурвала · <b>C</b> орбита';
    }
    const helm = this.nearHelm ? ' · <b>E</b> — встать за штурвал' : '';
    const lock = this.pointerLocked ? '' : ' · <b>клик</b> — захват мыши';
    return `<b>WASD</b> ходьба · <b>Shift</b> бег · мышь — осмотр${helm}${lock} · <b>C</b> орбита`;
  }
}
