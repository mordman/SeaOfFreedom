// src/ui.js
// lil-gui: ветер/волны/прочность/мощность пушек/ответный огонь/флаг/ремонт/сброс/графика.
// Минималистичный HUD: паруса, готовность орудий, целостность корпуса, вода в трюме,
// скорость/курс/крен/дифферент, статус противника, подсказки, тосты событий.
import GUI from 'lil-gui';
import { FLAGS } from './textures.js';

export class GameUI {
  /**
   * @param {object} params общие параметры симуляции
   * @param {object} cb { onWind, onWave, onFlag, onRepairAll, onReset, onBloom, onShadows, onWoodUrl }
   */
  constructor(params, cb) {
    this.params = params;
    this.cb = cb;
    this.gui = new GUI({ title: '⚙ Настройки полигона', width: 300 });

    const fSea = this.gui.addFolder('Ветер и море');
    fSea.add(params, 'windSpeed', 0, 25, 0.5).name('Сила ветра, м/с').onChange(() => cb.onWind());
    fSea.add(params, 'windDir', 0, 360, 1).name('Направление ветра, °').onChange(() => cb.onWind());
    fSea.add(params, 'waveHeight', 0, 3, 0.05).name('Высота волн').onChange(() => cb.onWave());

    const fShip = this.gui.addFolder('Корабль');
    fShip.add(params, 'hullStrength', 0.3, 3, 0.05).name('Прочность обшивки ×');
    fShip.add(params, 'mastStrength', 0.3, 3, 0.05).name('Прочность мачт ×');
    fShip.add(params, 'cannonPower', 0.5, 2, 0.05).name('Мощность пушек ×');
    fShip.add(params, 'flag', FLAGS).name('Флаг').onChange((v) => cb.onFlag(v));
    fShip.add({ url: '' }, 'url').name('URL текстуры дерева').onFinishChange((v) => { if (v) cb.onWoodUrl(v); });

    const fRange = this.gui.addFolder('Полигон');
    fRange.add(params, 'enemyFire').name('Ответный огонь врага').listen();
    fRange.add({ repair: () => cb.onRepairAll() }, 'repair').name('🔧 Починить все корабли');
    fRange.add({ reset: () => cb.onReset() }, 'reset').name('⟲ Сбросить полигон');

    const fGfx = this.gui.addFolder('Графика');
    fGfx.add(params, 'bloom').name('Bloom').onChange((v) => cb.onBloom(v));
    fGfx.add(params, 'shadows').name('Тени').onChange((v) => cb.onShadows(v));
    fGfx.add(params, 'pixelRatio', 0.5, 2, 0.25).name('Pixel ratio').onChange((v) => cb.onPixelRatio(v));
    fGfx.close();

    // DOM
    this.el = {
      mode: document.getElementById('hud-mode'),
      hints: document.getElementById('hud-hints'),
      crosshair: document.getElementById('crosshair'),
      shipName: document.getElementById('ship-name'),
      sails: document.querySelector('#m-sails'),
      guns: document.querySelector('#m-guns'),
      hull: document.querySelector('#m-hull'),
      water: document.querySelector('#m-water'),
      speed: document.getElementById('nav-speed'),
      heading: document.getElementById('nav-heading'),
      wind: document.getElementById('nav-wind'),
      side: document.getElementById('nav-side'),
      heel: document.getElementById('nav-heel'),
      trim: document.getElementById('nav-trim'),
      eHull: document.getElementById('e-hull'),
      eSails: document.getElementById('e-sails'),
      eGuns: document.getElementById('e-guns'),
      eWater: document.getElementById('e-water'),
      eDist: document.getElementById('e-dist'),
      eState: document.getElementById('e-state'),
      toasts: document.getElementById('toasts'),
      fps: document.getElementById('fps')
    };
    this._lastToast = new Map();
  }

  _meter(root, pct, text) {
    root.querySelector('.fill').style.width = `${Math.round(Math.max(0, Math.min(1, pct)) * 100)}%`;
    root.querySelector('.val').textContent = text;
  }

  toast(msg, warn = false, key = null, cooldown = 2.5) {
    const now = performance.now() / 1000;
    if (key) {
      const last = this._lastToast.get(key) || -100;
      if (now - last < cooldown) return;
      this._lastToast.set(key, now);
    }
    const div = document.createElement('div');
    div.className = 'toast' + (warn ? ' warn' : '');
    div.textContent = msg;
    this.el.toasts.appendChild(div);
    while (this.el.toasts.children.length > 4) this.el.toasts.firstChild.remove();
    setTimeout(() => { div.style.opacity = '0'; div.style.transition = 'opacity .5s'; }, 2600);
    setTimeout(() => div.remove(), 3200);
  }

  update(playerShip, enemyShip, player, fps) {
    const s = playerShip.getStatus();
    const e = enemyShip.getStatus();
    this.el.shipName.textContent = playerShip.name;
    this._meter(this.el.sails, s.sailsPct, `${Math.round(s.sailsPct * 100)}%`);
    const readyPct = s.totalCannons ? s.gunsReady / s.totalCannons : 0;
    this._meter(this.el.guns, readyPct, `${s.gunsReady}/${s.gunsAlive} из ${s.totalCannons}`);
    this._meter(this.el.hull, s.hullPct, `${Math.round(s.hullPct * 100)}%`);
    this._meter(this.el.water, s.waterPct, `${s.water.toFixed(1)} т`);
    this.el.speed.textContent = `${s.speedKn.toFixed(1)} уз`;
    this.el.heading.textContent = `${Math.round(s.heading)}°`;
    this.el.wind.textContent = `${this.params.windSpeed.toFixed(0)} м/с / ${Math.round(this.params.windDir)}°`;
    this.el.side.textContent = player.side > 0 ? 'правый' : 'левый';
    this.el.heel.textContent = `${s.heel.toFixed(1)}°`;
    this.el.trim.textContent = `${s.trim.toFixed(1)}°`;

    this.el.eHull.textContent = `${Math.round(e.hullPct * 100)}%`;
    this.el.eSails.textContent = `${Math.round(e.sailsPct * 100)}%`;
    this.el.eGuns.textContent = `${e.gunsAlive}/${e.totalCannons}`;
    this.el.eWater.textContent = `${e.water.toFixed(1)} т`;
    const dist = playerShip.group.position.distanceTo(enemyShip.group.position);
    this.el.eDist.textContent = `${Math.round(dist)} м`;
    this.el.eState.textContent = e.sunk ? '☠ затонул' : e.floodingCritical ? 'тонет!' : this.params.enemyFire ? 'ведёт бой' : 'молчит';

    this.el.mode.textContent = player.mode === 'orbit' ? 'Орбитальная камера' : player.atHelm ? 'Капитан за штурвалом' : 'Капитан на палубе';
    this.el.hints.innerHTML = player.hints();
    this.el.crosshair.style.display = player.mode === 'fp' ? 'block' : 'none';
    this.el.fps.textContent = `${fps.toFixed(0)} FPS`;

    if (s.floodingCritical && !s.sunk) this.toast('Критическое затопление! Корабль теряет плавучесть!', true, 'crit-p', 6);
    if (s.sunk) this.toast('Ваш корабль ушёл на дно. Нажмите «Сбросить полигон».', true, 'sunk-p', 10);
    if (e.sunk) this.toast('Противник затонул! Отличная стрельба.', false, 'sunk-e', 10);
  }
}
