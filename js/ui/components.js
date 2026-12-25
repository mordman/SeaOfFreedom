/**
 * components.js — минимальный набор UI-компонентов.
 *
 * Лёгкая замена компонентной библиотеки исходного виджета:
 * сохранены те же utility-классы и data-state атрибуты,
 * поэтому внешний вид полностью совпадает с оригиналом.
 */

import React from "react";
import htm from "htm";

const html = htm.bind(React.createElement);

const BUTTON_BASE =
  'gc-button font-sans inline-flex items-center justify-center whitespace-nowrap text-sm font-medium transition-colors cursor-pointer relative overflow-visible focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:pointer-events-none disabled:opacity-50 select-none shadow-none max-w-full after:absolute after:-inset-y-1.5 after:inset-x-0 after:content-[""]';

/** Кнопка. Варианты: default (primary), outline, secondary-icon. */
export function Button({ variant = "default", className = "", ...props }) {
  let variantClasses;
  if (variant === "outline") {
    variantClasses =
      "bg-card border border-border text-foreground hover:bg-muted active:bg-accent h-9 px-4 py-2 rounded-full";
  } else if (variant === "icon") {
    variantClasses =
      "bg-muted/90 hover:bg-secondary-hover text-foreground h-9 w-9 rounded-full p-0 flex items-center justify-center after:-inset-1.5";
  } else {
    variantClasses =
      "bg-primary text-primary-foreground border border-transparent hover:bg-primary-hover active:opacity-90 h-9 px-4 py-2 rounded-full";
  }
  return html`<button ...${{ ...props, className: `${BUTTON_BASE} ${variantClasses} ${className}` }} />`;
}

/** Переключатель (свитч) с подписью. */
export function Switch({ label, checked, onCheckedChange, "aria-label": ariaLabel }) {
  const state = checked ? "checked" : "unchecked";
  return html`
    <div class="gc-switch-container flex items-center justify-between gap-3 w-full h-12 -my-1.5">
      <div class="flex flex-col gap-0.5">
        <span class="gc-field-label text-sm font-medium text-muted-foreground select-none">${label}</span>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked=${checked}
        data-state=${state}
        aria-label=${ariaLabel ?? label}
        value="on"
        onClick=${() => onCheckedChange(!checked)}
        class="gc-switch peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary data-[state=checked]:hover:bg-primary-hover data-[state=unchecked]:bg-accent data-[state=unchecked]:hover:bg-accent-hover relative after:absolute after:top-1/2 after:left-1/2 after:-translate-x-1/2 after:-translate-y-1/2 after:w-12 after:h-12 after:content-[''] select-none"
      >
        <span
          data-state=${state}
          class="gc-switch-thumb pointer-events-none block h-5 w-5 rounded-full bg-white data-[state=checked]:bg-primary-foreground shadow-none ring-0 transition-transform data-[state=checked]:translate-x-5 data-[state=unchecked]:translate-x-0"
        />
      </button>
    </div>
  `;
}

const TOGGLE_ITEM_BASE =
  'gc-toggle-group-item inline-flex items-center justify-center text-sm font-medium text-muted-foreground transition-colors cursor-pointer relative overflow-visible select-none focus-visible:z-10 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-muted disabled:pointer-events-none disabled:opacity-50 hover:text-foreground hover:bg-secondary-hover/60 data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:hover:bg-primary-hover data-[state=on]:hover:text-primary-foreground shadow-none after:absolute after:-inset-y-2.5 after:inset-x-0 after:content-[""] bg-transparent h-7 px-3 rounded-full flex-1 min-w-0 text-center';

/** Группа взаимоисключающих переключателей (радио-кнопок). */
export function ToggleGroup({ label, value, onValueChange, children }) {
  const items = React.Children.toArray(children).map((child) =>
    React.cloneElement(child, {
      active: child.props.value === value,
      onSelect: (v) => onValueChange(v)
    })
  );
  return html`
    <div class="gc-toggle-group-container flex flex-col gap-1.5 w-full">
      <span class="gc-field-label text-sm font-medium text-muted-foreground">${label}</span>
      <div
        role="group"
        aria-label=${label}
        class="gc-toggle-group flex items-center justify-center gap-1 rounded-full bg-muted border border-border/40 h-9 p-1 w-full"
        tabindex="0"
      >
        ${items}
      </div>
    </div>
  `;
}

/** Элемент группы переключателей. */
export function ToggleGroupItem({ value, active, onSelect, children }) {
  const state = active ? "on" : "off";
  return html`
    <button
      type="button"
      data-state=${state}
      role="radio"
      aria-checked=${active}
      onClick=${() => onSelect?.(value)}
      class=${TOGGLE_ITEM_BASE}
    >
      <span class="truncate block w-full min-w-0">${children}</span>
    </button>
  `;
}

/** Строка показателя телеметрии (Обшивка, Затопление…). */
export function StatCell({ label, value }) {
  return html`
    <div class="flex flex-col items-center gap-0.5 min-w-0 flex-1">
      <span class="text-xs text-muted-foreground font-medium leading-tight text-center w-full">${label}</span>
      <span class="text-sm font-medium text-foreground tabular-nums leading-tight text-center w-full">${value}</span>
    </div>
  `;
}

/** Ползунок настройки (прочность/мощность) с текущим значением. */
export function Slider({ label, value, min, max, step, onValueChange, formatValue }) {
  return html`
    <div class="flex flex-col gap-1 w-full">
      <div class="flex items-center justify-between gap-2">
        <span class="gc-field-label text-sm font-medium text-muted-foreground select-none">${label}</span>
        <span class="text-sm font-medium text-foreground tabular-nums leading-tight">
          ${formatValue ? formatValue(value) : value}
        </span>
      </div>
      <input
        type="range"
        min=${min}
        max=${max}
        step=${step}
        .value=${value}
        aria-label=${label}
        onInput=${(e) => onValueChange?.(parseFloat(e.target.value))}
        class="gc-slider w-full h-2 rounded-full bg-accent appearance-none cursor-pointer accent-primary"
      />
    </div>
  `;
}
