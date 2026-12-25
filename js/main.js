/**
 * main.js — точка входа приложения.
 *
 * Монтирует React-приложение в #root и оборачивает его
 * в границу ошибок с русским текстом.
 */

import React from "react";
import ReactDOM from "react-dom/client";
import htm from "htm";
import { FrigateSimulation } from "./ui/FrigateSimulation.js";

const html = htm.bind(React.createElement);

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return html`
        <div class="p-5 text-error text-sm font-medium">
          Произошла ошибка при загрузке трёхмерной модели фрегата.
        </div>
      `;
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById("root")).render(
  html`
    <${React.StrictMode}>
      <${ErrorBoundary}>
        <${FrigateSimulation} />
      <//>
    <//>
  `
);
