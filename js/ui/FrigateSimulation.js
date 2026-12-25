/**
 * ui/FrigateSimulation.js — React-компонент симуляции.
 *
 * Отвечает только за интерфейс: холст, показатели телеметрии,
 * выбор боеприпасов, «рентген» корпуса, залп/восстановление и
 * пауза. Вся 3D-логика живёт в engine/FrigateEngine.
 */

import React, { useRef, useState, useEffect } from "react";
import htm from "htm";
import { FrigateEngine } from "../engine/engine.js";
import { fmt, fmtPct, iso } from "../format.js";
import { DEFAULT_SETTINGS, SETTINGS_MIN, SETTINGS_MAX } from "../engine/settings.js";
import { Button, Switch, ToggleGroup, ToggleGroupItem, StatCell, Slider } from "./components.js";

const html = htm.bind(React.createElement);

const TOTAL_MASTS = 3;
const TOTAL_GUNS = 26;
const SETTINGS_STEP = 0.25;
const fmtX = (v) => `×${fmt(v, 2)}`;

export function FrigateSimulation() {
  const canvasRef = useRef(null);
  const engineRef = useRef(null);

  const [ammo, setAmmo] = useState("round");
  const [xray, setXray] = useState(false);
  const [settings, setSettings] = useState({ ...DEFAULT_SETTINGS });
  const [isPlaying, setIsPlaying] = useState(
    () =>
      typeof window !== "undefined"
        ? !window.matchMedia("(prefers-reduced-motion: reduce)").matches
        : true
  );
  const [telemetry, setTelemetry] = useState({
    integrity: 1,
    flooding: 0,
    mastsIntact: TOTAL_MASTS,
    gunsIntact: TOTAL_GUNS,
    isSunk: false
  });

  useEffect(() => {
    const engine = new FrigateEngine(canvasRef.current, {
      playing: isPlaying,
      onTelemetry: setTelemetry
    });
    engineRef.current = engine;
    // QA-хук: при ?debug движок доступен из консоли как window.__frigate.
    if (typeof window !== "undefined" && new URLSearchParams(window.location.search).has("debug")) {
      window.__frigate = engine;
    }
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
    // Движок создаётся один раз; состояние isPlaying синхронизируется ниже.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.setAmmo(ammo);
  }, [ammo]);

  useEffect(() => {
    engineRef.current?.setXray(xray);
  }, [xray]);

  useEffect(() => {
    engineRef.current?.setPlaying(isPlaying);
  }, [isPlaying]);

  useEffect(() => {
    engineRef.current?.setSettings(settings);
  }, [settings]);

  // Уважение системной настройки «уменьшить движение».
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (e) => setIsPlaying(!e.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  return html`
    <div
      class="w-full bg-card text-foreground flex flex-col select-none overflow-hidden font-sans"
    >
      <div class="relative w-full aspect-video border-b border-border overflow-hidden">
        <canvas
          ref=${canvasRef}
          role="img"
          aria-label="Интерактивная трёхмерная симуляция парусного фрегата XVII века с разрушаемым дубовым корпусом, мачтами, парусами и пушечным обстрелом"
          class="block w-full h-full touch-none cursor-crosshair"
        />
        <div
          class="absolute top-0 end-0 p-3 z-10 flex items-center justify-end pointer-events-none"
        >
          <${Button}
            variant="icon"
            aria-label=${isPlaying ? "Приостановить анимацию" : "Возобновить анимацию"}
            onClick=${() => setIsPlaying(!isPlaying)}
            className="pointer-events-auto"
          >
            <span class="material-icons !text-base">${isPlaying ? "pause" : "play_arrow"}</span>
          <//>
        </div>
      </div>

      <div
        class="flex items-start justify-center gap-x-3 sm:gap-x-8 md:gap-x-12 border-b border-border px-4 sm:px-5 py-3 shrink-0"
      >
        <${StatCell} label="Обшивка" value=${fmtPct(telemetry.integrity, 0)} />
        <${StatCell}
          label="Затопление"
          value=${telemetry.isSunk ? "Корабль потоплен" : fmtPct(telemetry.flooding, 0)}
        />
        <${StatCell}
          label="Целые мачты"
          value=${iso(`${fmt(telemetry.mastsIntact, 0)} / ${fmt(TOTAL_MASTS, 0)}`)}
        />
        <${StatCell}
          label="Орудия"
          value=${iso(`${fmt(telemetry.gunsIntact, 0)} / ${fmt(TOTAL_GUNS, 0)}`)}
        />
      </div>

      <div class="p-5 flex flex-col gap-3.5">
        <${ToggleGroup} label="Боеприпасы" value=${ammo} onValueChange=${(v) => v && setAmmo(v)}>
          <${ToggleGroupItem} value="round">Ядро<//>
          <${ToggleGroupItem} value="chain">Книппель<//>
          <${ToggleGroupItem} value="explosive">Бомба<//>
        <//>

        <div class="border border-border/60 rounded-2xl px-4 py-3 flex flex-col gap-3">
          <span class="text-sm font-medium text-foreground select-none">Прочность и мощь</span>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
            <${Slider}
              label="Прочность корпуса"
              min=${SETTINGS_MIN}
              max=${SETTINGS_MAX}
              step=${SETTINGS_STEP}
              value=${settings.hullStrength}
              formatValue=${fmtX}
              onValueChange=${(v) => setSettings((s) => ({ ...s, hullStrength: v }))}
            />
            <${Slider}
              label="Прочность парусов"
              min=${SETTINGS_MIN}
              max=${SETTINGS_MAX}
              step=${SETTINGS_STEP}
              value=${settings.sailStrength}
              formatValue=${fmtX}
              onValueChange=${(v) => setSettings((s) => ({ ...s, sailStrength: v }))}
            />
            <${Slider}
              label="Прочность мачт"
              min=${SETTINGS_MIN}
              max=${SETTINGS_MAX}
              step=${SETTINGS_STEP}
              value=${settings.mastStrength}
              formatValue=${fmtX}
              onValueChange=${(v) => setSettings((s) => ({ ...s, mastStrength: v }))}
            />
            <${Slider}
              label="Мощность залпа"
              min=${SETTINGS_MIN}
              max=${SETTINGS_MAX}
              step=${SETTINGS_STEP}
              value=${settings.firepower}
              formatValue=${fmtX}
              onValueChange=${(v) => setSettings((s) => ({ ...s, firepower: v }))}
            />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3.5 items-end">
          <${Switch} label="Рентген корпуса" checked=${xray} onCheckedChange=${setXray} />
          <div class="flex items-center gap-2.5 w-full">
            <${Button} variant="default" className="flex-1" onClick=${() => engineRef.current?.broadside()}>
              Залп борта
            <//>
            <${Button} variant="outline" className="flex-1" onClick=${() => engineRef.current?.reset()}>
              Восстановить
            <//>
          </div>
        </div>
      </div>
    </div>
  `;
}
