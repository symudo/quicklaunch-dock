(function (global) {
  'use strict';

  /** @type {string} */
  const PANEL_CSS = `
    :host, .ql-root {
      color-scheme: light;
      --window-bg: #fafafb;
      --view-bg: #ffffff;
      --headerbar-bg: #ffffff;
      --sidebar-bg: #ebebed;
      --card-bg: #ffffff;
      --popover-bg: #ffffff;

      --ql-text: rgba(0, 0, 0, 0.85);
      --ql-text-muted: rgba(0, 0, 0, 0.55);
      --ql-hairline: rgba(0, 0, 0, 0.08);
      --ql-border: rgba(0, 0, 0, 0.12);
      --ql-shade: rgba(0, 0, 0, 0.06);

      --ql-hover: rgba(0, 0, 0, 0.07);
      --ql-active: rgba(0, 0, 0, 0.10);
      --ql-selected: rgba(0, 0, 0, 0.16);
      --ql-hover: color-mix(in srgb, currentColor 7%, transparent);
      --ql-active: color-mix(in srgb, currentColor 10%, transparent);
      --ql-selected: color-mix(in srgb, currentColor 16%, transparent);

      --ql-accent: #3584e4;
      --ql-accent-hover: #1c71d8;
      --ql-accent-active: #1a5fb4;
      --ql-accent-soft: rgba(53, 132, 228, 0.16);

      --ql-danger: #e01b24;
      --ql-danger-hover: #c01c28;
      --ql-danger-soft: rgba(224, 27, 36, 0.12);

      --ql-warn: #9c6500;
      --ql-warn-soft: rgba(229, 165, 10, 0.18);

      --ql-switch-bg: rgba(0, 0, 0, 0.18);
      --ql-switch-knob: #ffffff;

      --ql-toast-bg: #505053;
      --ql-toast-fg: #ffffff;

      --ql-radius-control: 9px;
      --ql-radius-card: 12px;
      --ql-radius-window: 15px;
      --ql-radius-pill: 999px;
      --ql-ease: 200ms cubic-bezier(.25, .46, .45, .94);

      --ql-shadow:
        0 1px 3px rgba(0, 0, 0, 0.06),
        0 8px 24px rgba(0, 0, 0, 0.11),
        0 18px 42px rgba(0, 0, 0, 0.08);
      --ql-card-shadow:
        0 1px 2px rgba(0, 0, 0, 0.04),
        0 0 0 1px var(--ql-hairline);

      --ql-handle-bg: rgba(53, 132, 228, 0.78);
      --ql-handle-hover: #3584e4;

      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Cantarell", "Microsoft YaHei", Roboto, sans-serif;
      font-size: 13px;
      line-height: 1.42;
      color: var(--ql-text);
      box-sizing: border-box;
      -webkit-font-smoothing: antialiased;
    }

    :host([data-theme="auto"]), .ql-root[data-theme="auto"] {
      color-scheme: light dark;
    }

    @media (prefers-color-scheme: dark) {
      :host([data-theme="auto"]), .ql-root[data-theme="auto"] {
        color-scheme: dark;
        --window-bg: #222226;
        --view-bg: #1d1d20;
        --headerbar-bg: #2e2e32;
        --sidebar-bg: #28282c;
        --card-bg: rgb(255 255 255 / 8%);
        --popover-bg: #36363a;

        --ql-text: rgba(255, 255, 255, 0.94);
        --ql-text-muted: rgba(255, 255, 255, 0.62);
        --ql-hairline: rgba(255, 255, 255, 0.09);
        --ql-border: rgba(255, 255, 255, 0.13);
        --ql-shade: rgba(0, 0, 0, 0.30);

        --ql-hover: rgba(255, 255, 255, 0.07);
        --ql-active: rgba(255, 255, 255, 0.10);
        --ql-selected: rgba(255, 255, 255, 0.16);
        --ql-hover: color-mix(in srgb, currentColor 7%, transparent);
        --ql-active: color-mix(in srgb, currentColor 10%, transparent);
        --ql-selected: color-mix(in srgb, currentColor 16%, transparent);

        --ql-accent: #3584e4;
        --ql-accent-hover: #4a93ea;
        --ql-accent-active: #1c71d8;
        --ql-accent-soft: rgba(53, 132, 228, 0.24);

        --ql-danger: #ff7b63;
        --ql-danger-hover: #ff6247;
        --ql-danger-soft: rgba(255, 123, 99, 0.18);

        --ql-warn: #f8e45c;
        --ql-warn-soft: rgba(248, 228, 92, 0.18);

        --ql-switch-bg: rgba(255, 255, 255, 0.20);
        --ql-switch-knob: #ffffff;

        --ql-shadow:
          0 2px 8px rgba(0, 0, 0, 0.32),
          0 14px 36px rgba(0, 0, 0, 0.46),
          0 0 0 1px rgba(255, 255, 255, 0.08);
        --ql-card-shadow:
          0 1px 2px rgba(0, 0, 0, 0.20),
          0 0 0 1px rgba(255, 255, 255, 0.06);

        --ql-handle-bg: rgba(53, 132, 228, 0.82);
        --ql-handle-hover: #4a93ea;
      }
    }

    :host([data-theme="dark"]), .ql-root[data-theme="dark"] {
      color-scheme: dark;
      --window-bg: #222226;
      --view-bg: #1d1d20;
      --headerbar-bg: #2e2e32;
      --sidebar-bg: #28282c;
      --card-bg: rgb(255 255 255 / 8%);
      --popover-bg: #36363a;

      --ql-text: rgba(255, 255, 255, 0.94);
      --ql-text-muted: rgba(255, 255, 255, 0.62);
      --ql-hairline: rgba(255, 255, 255, 0.09);
      --ql-border: rgba(255, 255, 255, 0.13);
      --ql-shade: rgba(0, 0, 0, 0.30);

      --ql-hover: rgba(255, 255, 255, 0.07);
      --ql-active: rgba(255, 255, 255, 0.10);
      --ql-selected: rgba(255, 255, 255, 0.16);
      --ql-hover: color-mix(in srgb, currentColor 7%, transparent);
      --ql-active: color-mix(in srgb, currentColor 10%, transparent);
      --ql-selected: color-mix(in srgb, currentColor 16%, transparent);

      --ql-accent: #3584e4;
      --ql-accent-hover: #4a93ea;
      --ql-accent-active: #1c71d8;
      --ql-accent-soft: rgba(53, 132, 228, 0.24);

      --ql-danger: #ff7b63;
      --ql-danger-hover: #ff6247;
      --ql-danger-soft: rgba(255, 123, 99, 0.18);

      --ql-warn: #f8e45c;
      --ql-warn-soft: rgba(248, 228, 92, 0.18);

      --ql-switch-bg: rgba(255, 255, 255, 0.20);
      --ql-switch-knob: #ffffff;

      --ql-shadow:
        0 2px 8px rgba(0, 0, 0, 0.32),
        0 14px 36px rgba(0, 0, 0, 0.46),
        0 0 0 1px rgba(255, 255, 255, 0.08);
      --ql-card-shadow:
        0 1px 2px rgba(0, 0, 0, 0.20),
        0 0 0 1px rgba(255, 255, 255, 0.06);

      --ql-handle-bg: rgba(53, 132, 228, 0.82);
      --ql-handle-hover: #4a93ea;
    }

    *, *::before, *::after {
      box-sizing: border-box;
    }

    /* Dock Wrapper & Handle（严禁给 .ql-dock-wrap 设置 transform，否则后代 position: fixed 会脱离视口参考系） */
    .ql-dock-wrap {
      pointer-events: none;
      user-select: none;
    }

    .ql-handle-hit {
      position: fixed;
      z-index: 2147483647;
      top: 42%;
      right: 0;
      transform: translateY(-50%);
      pointer-events: auto;
      padding: 10px 0 10px 10px;
      margin: 0;
      border: none;
      background: transparent;
      appearance: none;
      outline: none;
      border-radius: 10px 0 0 10px;
      cursor: grab;
      display: flex;
      align-items: center;
      justify-content: flex-end;
    }

    .ql-dock-wrap.is-left .ql-handle-hit {
      right: auto;
      left: 0;
      padding: 10px 10px 10px 0;
      border-radius: 0 10px 10px 0;
      justify-content: flex-start;
    }

    .ql-handle-hit:active {
      cursor: grabbing;
    }

    .ql-handle-hit:focus-visible {
      outline: 2px solid var(--ql-accent);
      outline-offset: 2px;
    }

    .ql-handle-bar {
      width: 7px;
      height: 56px;
      border-radius: 6px 0 0 6px;
      background: var(--ql-handle-bg);
      box-shadow: 0 2px 10px rgba(53, 132, 228, 0.30);
      transition: width var(--ql-ease), background var(--ql-ease), opacity var(--ql-ease);
      opacity: 0.78;
      position: relative;
    }

    .ql-dock-wrap.is-left .ql-handle-bar {
      border-radius: 0 6px 6px 0;
    }

    .ql-handle-bar::after {
      content: "";
      position: absolute;
      left: 50%;
      top: 50%;
      transform: translate(-50%, -50%);
      width: 2px;
      height: 18px;
      border-radius: var(--ql-radius-pill);
      background: rgba(255, 255, 255, 0.80);
    }

    .ql-handle-hit:hover .ql-handle-bar,
    .ql-handle-hit:focus-visible .ql-handle-bar,
    .ql-dock-wrap.is-open .ql-handle-bar {
      width: 10px;
      background: var(--ql-handle-hover);
      opacity: 1;
    }

    .ql-dock-drawer {
      position: fixed;
      right: 14px;
      width: 336px;
      max-height: min(540px, 82vh);
      pointer-events: none;
      visibility: hidden;
      opacity: 0;
      transform: translateX(16px) scale(0.985);
      transition: opacity var(--ql-ease), transform var(--ql-ease), visibility 0s linear 200ms;
      z-index: 2147483647;
    }

    .ql-dock-wrap.is-left .ql-dock-drawer {
      right: auto;
      left: 14px;
      transform: translateX(-16px) scale(0.985);
    }

    .ql-dock-wrap.is-open .ql-dock-drawer {
      pointer-events: auto;
      visibility: visible;
      opacity: 1;
      transform: translateX(0) scale(1);
      transition: opacity var(--ql-ease), transform var(--ql-ease), visibility 0s linear 0s;
    }

    /* Main Panel Shell (Adwaita Window) */
    .ql-dock-wrap,
    .ql-panel {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Cantarell", "Microsoft YaHei", Roboto, sans-serif;
      font-size: 13px;
      line-height: 1.42;
      -webkit-font-smoothing: antialiased;
    }

    .ql-panel {
      position: relative;
      width: 100%;
      max-height: inherit;
      display: flex;
      flex-direction: column;
      background: var(--window-bg);
      color: var(--ql-text);
      border: 1px solid var(--ql-border);
      border-radius: var(--ql-radius-window);
      box-shadow: var(--ql-shadow);
      overflow: hidden;
    }

    .ql-drop-overlay {
      position: absolute;
      inset: 10px;
      z-index: 12;
      border-radius: var(--ql-radius-card);
      border: 2px dashed var(--ql-accent);
      background: var(--popover-bg);
      opacity: 0.97;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 6px;
      pointer-events: none;
      text-align: center;
      padding: 16px;
      color: var(--ql-accent);
      font-weight: 600;
      font-size: 13px;
    }

    .ql-drop-overlay-sub {
      font-size: 11.5px;
      font-weight: 400;
      color: var(--ql-text-muted);
    }

    .ql-panel.is-popup {
      border: none;
      border-radius: 0;
      box-shadow: none;
      width: 356px;
      min-height: 240px;
      max-height: 560px;
    }

    .ql-panel.is-tab {
      width: min(440px, 92vw);
      max-height: 86vh;
      margin: 36px auto;
      border-radius: var(--ql-radius-window);
      box-shadow: var(--ql-shadow);
    }

    /* Adwaita 47px Header Bar */
    .ql-header {
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      height: 47px;
      min-height: 47px;
      padding: 0 7px;
      background: var(--headerbar-bg);
      border-bottom: 1px solid var(--ql-hairline);
      gap: 4px;
      flex-shrink: 0;
    }

    .ql-header-start {
      display: flex;
      align-items: center;
      justify-content: flex-start;
      gap: 2px;
      min-width: 0;
    }

    .ql-header-center {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-width: 0;
      text-align: center;
      line-height: 1.18;
      padding: 0 4px;
    }

    .ql-brand {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      font-weight: 700;
      font-size: 13px;
      letter-spacing: -0.01em;
      color: var(--ql-text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 100%;
    }

    .ql-brand-title {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .ql-header-subtitle {
      font-size: 10.5px;
      font-weight: 400;
      color: var(--ql-text-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 100%;
    }

    .ql-header-actions {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 2px;
      min-width: 0;
    }

    .ql-icon-btn {
      width: 34px;
      height: 34px;
      border: none;
      border-radius: var(--ql-radius-pill);
      background: transparent;
      color: var(--ql-text);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 15px;
      padding: 0;
      flex-shrink: 0;
      transition: background var(--ql-ease), color var(--ql-ease), transform var(--ql-ease);
    }

    .ql-icon-btn:hover {
      background: var(--ql-hover);
      color: var(--ql-text);
    }

    .ql-icon-btn:active {
      background: var(--ql-active);
    }

    .ql-icon-btn.is-active {
      background: var(--ql-selected);
      color: var(--ql-text);
    }

    .ql-icon-btn.is-primary {
      background: var(--ql-accent);
      color: #ffffff;
      font-weight: 700;
      font-size: 17px;
    }

    .ql-icon-btn.is-primary:hover {
      background: var(--ql-accent-hover);
      color: #ffffff;
    }

    .ql-icon-btn.is-primary:active {
      background: var(--ql-accent-active);
      color: #ffffff;
    }

    .ql-sym-icon {
      width: 16px;
      height: 16px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      color: currentColor;
      pointer-events: none;
    }

    /* Search */
    .ql-search-bar {
      padding: 10px 12px 4px;
      background: var(--window-bg);
      flex-shrink: 0;
    }

    .ql-input {
      width: 100%;
      padding: 8px 11px;
      border-radius: var(--ql-radius-control);
      border: 1px solid var(--ql-border);
      background: var(--view-bg);
      color: var(--ql-text);
      font-size: 12.5px;
      outline: none;
      transition: border-color var(--ql-ease), box-shadow var(--ql-ease), background var(--ql-ease);
      font-family: inherit;
    }

    .ql-input:focus {
      border-color: var(--ql-accent);
      box-shadow: 0 0 0 2px var(--ql-accent-soft);
    }

    .ql-input::placeholder {
      color: var(--ql-text-muted);
    }

    /* Body */
    .ql-body {
      padding: 10px 12px 14px;
      scroll-padding-bottom: 52px;
      overflow-y: auto;
      flex: 1;
      min-height: 0;
      position: relative;
    }

    .ql-body::-webkit-scrollbar {
      width: 6px;
    }

    .ql-body::-webkit-scrollbar-thumb {
      background: var(--ql-border);
      border-radius: var(--ql-radius-pill);
    }

    /* Grid View */
    .ql-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px;
    }

    .ql-card {
      position: relative;
      display: flex;
      border-radius: var(--ql-radius-card);
      background: var(--card-bg);
      border: 1px solid var(--ql-hairline);
      box-shadow: var(--ql-card-shadow);
      transition: background var(--ql-ease), border-color var(--ql-ease), box-shadow var(--ql-ease);
      min-width: 0;
    }

    .ql-card:hover {
      background: var(--ql-hover);
      border-color: var(--ql-border);
    }

    .ql-card:active {
      background: var(--ql-active);
    }

    .ql-card.is-active {
      background: var(--ql-selected);
      border-color: var(--ql-accent);
      box-shadow: 0 0 0 2px var(--ql-accent-soft);
    }

    .ql-row.is-active {
      background: var(--ql-selected);
      box-shadow: inset 3px 0 0 var(--ql-accent);
    }

    .ql-card-launch {
      width: 100%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 11px 6px 9px;
      border: none;
      border-radius: calc(var(--ql-radius-card) - 1px);
      background: transparent;
      color: inherit;
      font: inherit;
      text-align: center;
      cursor: pointer;
      min-width: 0;
    }

    .ql-card.is-dragging,
    .ql-row.is-dragging {
      opacity: 0.4;
    }

    .ql-card.is-drag-over,
    .ql-row.is-drag-over {
      border-color: var(--ql-accent);
      box-shadow: 0 0 0 2px var(--ql-accent-soft);
    }

    .ql-avatar {
      width: 38px;
      height: 38px;
      border-radius: var(--ql-radius-control);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 18px;
      font-weight: 700;
      color: #fff;
      overflow: hidden;
      flex-shrink: 0;
    }

    .ql-avatar.is-emoji {
      background: var(--view-bg);
      border: 1px solid var(--ql-hairline);
      font-size: 21px;
    }

    .ql-avatar.is-image,
    .ql-avatar.is-favicon {
      background: var(--view-bg);
      border: 1px solid var(--ql-hairline);
    }

    .ql-avatar img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }

    .ql-avatar.is-favicon img {
      object-fit: contain;
      padding: 5px;
    }

    .ql-card-name {
      display: block;
      font-size: 12px;
      font-weight: 500;
      color: var(--ql-text);
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .ql-card-edit {
      position: absolute;
      top: 5px;
      right: 5px;
      width: 24px;
      height: 24px;
      border-radius: var(--ql-radius-pill);
      border: 1px solid var(--ql-hairline);
      background: var(--popover-bg);
      color: var(--ql-text);
      font-size: 11px;
      cursor: pointer;
      opacity: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.14);
      transition: opacity var(--ql-ease), background var(--ql-ease), color var(--ql-ease);
      padding: 0;
    }

    .ql-card:hover .ql-card-edit,
    .ql-card:focus-within .ql-card-edit,
    .ql-card-edit:focus,
    .ql-card-edit:focus-visible {
      opacity: 1;
    }

    .ql-card-edit:hover {
      background: var(--ql-hover);
      color: var(--ql-text);
    }

    .ql-card-edit:active {
      background: var(--ql-active);
    }

    /* List View (Adwaita Boxed List) */
    .ql-list {
      display: flex;
      flex-direction: column;
      border-radius: var(--ql-radius-card);
      background: var(--card-bg);
      box-shadow: var(--ql-card-shadow);
      overflow: hidden;
    }

    .ql-row {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 4px 8px 4px 4px;
      background: transparent;
      border: none;
      border-bottom: 1px solid var(--ql-hairline);
      transition: background var(--ql-ease), box-shadow var(--ql-ease);
    }

    .ql-row:last-child {
      border-bottom: none;
    }

    .ql-row:hover {
      background: var(--ql-hover);
    }

    .ql-row:active {
      background: var(--ql-active);
    }

    .ql-row-launch {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 5px 6px;
      border: none;
      border-radius: var(--ql-radius-control);
      background: transparent;
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;
    }

    .ql-row .ql-avatar {
      width: 32px;
      height: 32px;
      border-radius: var(--ql-radius-control);
      font-size: 15px;
    }

    .ql-row .ql-avatar.is-emoji {
      font-size: 18px;
    }

    .ql-row .ql-avatar.is-favicon img {
      padding: 4px;
    }

    .ql-row-info {
      display: block;
      flex: 1;
      min-width: 0;
    }

    .ql-row-name {
      display: block;
      font-size: 13px;
      font-weight: 500;
      color: var(--ql-text);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .ql-row-url {
      display: block;
      font-size: 11px;
      color: var(--ql-text-muted);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .ql-row-edit {
      width: 30px;
      height: 30px;
      border-radius: var(--ql-radius-pill);
      border: none;
      background: transparent;
      color: var(--ql-text-muted);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      padding: 0;
      transition: background var(--ql-ease), color var(--ql-ease);
    }

    .ql-row-edit:hover,
    .ql-row-edit:focus-visible {
      background: var(--ql-hover);
      color: var(--ql-text);
    }

    .ql-row-edit:active {
      background: var(--ql-active);
    }

    /* Empty State */
    .ql-empty {
      padding: 26px 14px;
      text-align: center;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
    }

    .ql-empty-title {
      font-weight: 700;
      font-size: 14px;
      color: var(--ql-text);
    }

    .ql-empty-desc {
      font-size: 12px;
      color: var(--ql-text-muted);
      max-width: 260px;
      line-height: 1.5;
    }

    .ql-empty-actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 8px;
      margin-top: 4px;
    }

    /* Adwaita Boxed Lists & Preference Groups */
    .ql-form {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .ql-group {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .ql-group-title {
      font-size: 11.5px;
      font-weight: 700;
      color: var(--ql-text-muted);
      padding: 0 4px;
      letter-spacing: 0.01em;
    }

    .ql-boxed-list {
      display: flex;
      flex-direction: column;
      border-radius: var(--ql-radius-card);
      background: var(--card-bg);
      box-shadow: var(--ql-card-shadow);
      overflow: hidden;
    }

    .ql-boxed-row {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 11px 12px;
      border-bottom: 1px solid var(--ql-hairline);
    }

    .ql-boxed-row:last-child {
      border-bottom: none;
    }

    .ql-boxed-row.is-inline {
      flex-direction: row;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .ql-boxed-row-head {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
      flex: 1;
    }

    .ql-boxed-row-icon {
      width: 28px;
      height: 28px;
      border-radius: var(--ql-radius-control);
      background: var(--ql-hover);
      color: var(--ql-text);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      font-size: 14px;
    }

    .ql-boxed-row-text {
      display: flex;
      flex-direction: column;
      gap: 1px;
      min-width: 0;
      flex: 1;
    }

    .ql-boxed-row-title {
      font-size: 12.5px;
      font-weight: 600;
      color: var(--ql-text);
      line-height: 1.3;
    }

    .ql-boxed-row-caption {
      font-size: 11px;
      color: var(--ql-text-muted);
      line-height: 1.35;
    }

    /* Adwaita Pill Switch */
    .ql-switch {
      position: relative;
      width: 44px;
      height: 24px;
      border-radius: var(--ql-radius-pill);
      border: none;
      padding: 2px;
      background: var(--ql-switch-bg);
      cursor: pointer;
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      transition: background var(--ql-ease);
    }

    .ql-switch[aria-checked="true"] {
      background: var(--ql-accent);
    }

    .ql-switch-thumb {
      width: 20px;
      height: 20px;
      border-radius: var(--ql-radius-pill);
      background: var(--ql-switch-knob);
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.24);
      transform: translateX(0);
      transition: transform var(--ql-ease);
      pointer-events: none;
    }

    .ql-switch[aria-checked="true"] .ql-switch-thumb {
      transform: translateX(20px);
    }

    /* Form Fields */
    .ql-field {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .ql-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--ql-text);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }

    .ql-badge-tag {
      font-size: 10.5px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: var(--ql-radius-pill);
      background: var(--ql-accent-soft);
      color: var(--ql-accent);
    }

    .ql-badge-tag.is-error {
      background: var(--ql-danger-soft);
      color: var(--ql-danger);
    }

    .ql-badge-tag.is-warn {
      background: var(--ql-warn-soft);
      color: var(--ql-warn);
    }

    .ql-error-text {
      font-size: 11.5px;
      color: var(--ql-danger);
    }

    .ql-seg {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 3px;
      background: var(--ql-shade);
      padding: 3px;
      border-radius: var(--ql-radius-control);
    }

    .ql-seg.is-two {
      grid-template-columns: repeat(2, 1fr);
    }

    .ql-seg-btn {
      border: none;
      border-radius: calc(var(--ql-radius-control) - 2px);
      padding: 6px 6px;
      font-size: 12px;
      font-weight: 500;
      background: transparent;
      color: var(--ql-text-muted);
      cursor: pointer;
      font-family: inherit;
      transition: background var(--ql-ease), color var(--ql-ease), box-shadow var(--ql-ease);
    }

    .ql-seg-btn:hover:not(.is-active) {
      background: var(--ql-hover);
      color: var(--ql-text);
    }

    .ql-seg-btn:active:not(.is-active) {
      background: var(--ql-active);
    }

    .ql-seg-btn.is-active {
      background: var(--view-bg);
      color: var(--ql-text);
      font-weight: 600;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12), 0 0 0 1px var(--ql-hairline);
    }

    .ql-emoji-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      margin-top: 6px;
    }

    .ql-chip {
      border: 1px solid var(--ql-hairline);
      background: var(--view-bg);
      border-radius: var(--ql-radius-control);
      width: 30px;
      height: 30px;
      cursor: pointer;
      font-size: 15px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      transition: background var(--ql-ease), border-color var(--ql-ease);
    }

    .ql-chip:hover {
      background: var(--ql-hover);
      border-color: var(--ql-border);
    }

    .ql-chip:active {
      background: var(--ql-active);
    }

    .ql-upload-row {
      display: flex;
      gap: 6px;
      align-items: center;
    }

    /* Buttons (Adwaita 9px radius, neutral hover/active, #3584e4 primary) */
    .ql-btn {
      border: none;
      background: var(--ql-hover);
      color: var(--ql-text);
      border-radius: var(--ql-radius-control);
      padding: 7px 13px;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      font-family: inherit;
      transition: background var(--ql-ease), color var(--ql-ease), opacity var(--ql-ease);
      white-space: nowrap;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
    }

    .ql-btn:hover {
      background: var(--ql-active);
    }

    .ql-btn:active {
      background: var(--ql-selected);
    }

    .ql-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    .ql-btn.is-primary {
      background: var(--ql-accent);
      color: #ffffff;
    }

    .ql-btn.is-primary:hover {
      background: var(--ql-accent-hover);
    }

    .ql-btn.is-primary:active {
      background: var(--ql-accent-active);
    }

    .ql-btn.is-danger {
      background: var(--ql-danger-soft);
      color: var(--ql-danger);
    }

    .ql-btn.is-danger:hover {
      background: var(--ql-danger);
      color: #ffffff;
    }

    .ql-btn.is-sm {
      padding: 5px 10px;
      font-size: 11.5px;
    }

    .ql-form-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-top: 2px;
      padding-top: 10px;
      border-top: 1px solid var(--ql-hairline);
    }

    .ql-form-footer-group {
      display: flex;
      gap: 6px;
      align-items: center;
    }

    .ql-divider {
      height: 1px;
      background: var(--ql-hairline);
      margin: 2px 0;
    }

    .ql-tip-box {
      font-size: 11.5px;
      color: var(--ql-text-muted);
      background: var(--card-bg);
      box-shadow: var(--ql-card-shadow);
      border-radius: var(--ql-radius-card);
      padding: 10px 12px;
      line-height: 1.55;
    }

    /* .reg Import Preview (Adwaita Boxed List) */
    .ql-reg-summary {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 12px;
      color: var(--ql-text-muted);
      padding: 0 2px;
    }

    .ql-reg-list {
      display: flex;
      flex-direction: column;
      max-height: 290px;
      overflow-y: auto;
      border-radius: var(--ql-radius-card);
      background: var(--card-bg);
      box-shadow: var(--ql-card-shadow);
    }

    .ql-reg-item {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 10px 12px;
      background: transparent;
      border-bottom: 1px solid var(--ql-hairline);
    }

    .ql-reg-item:last-child {
      border-bottom: none;
    }

    .ql-reg-check {
      margin-top: 7px;
      accent-color: var(--ql-accent);
      cursor: pointer;
      flex-shrink: 0;
    }

    .ql-reg-fields {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 5px;
    }

    .ql-reg-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 11px;
      color: var(--ql-text-muted);
    }

    .ql-reg-scheme {
      font-family: ui-monospace, SFMono-Regular, Consolas, Monaco, monospace;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .ql-reg-name-row {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .ql-reg-icon-badge {
      width: 26px;
      height: 26px;
      border-radius: var(--ql-radius-control);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 13px;
      flex-shrink: 0;
      background: var(--view-bg);
      border: 1px solid var(--ql-hairline);
    }

    .ql-reg-url-input {
      padding: 5px 9px;
      font-size: 11.5px;
      font-family: ui-monospace, SFMono-Regular, Consolas, Monaco, monospace;
    }

    .ql-host-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 4px;
    }

    .ql-host-tag {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 3px 9px;
      border-radius: var(--ql-radius-pill);
      background: var(--ql-hover);
      font-size: 11px;
      color: var(--ql-text);
    }

    .ql-host-remove {
      border: none;
      background: transparent;
      color: var(--ql-text-muted);
      cursor: pointer;
      padding: 0 2px;
      font-size: 13px;
      line-height: 1;
      border-radius: var(--ql-radius-pill);
      transition: color var(--ql-ease);
    }

    .ql-host-remove:hover {
      color: var(--ql-danger);
    }

    .ql-tag-muted {
      font-size: 10px;
      padding: 2px 7px;
      border-radius: var(--ql-radius-pill);
      background: var(--ql-hover);
      color: var(--ql-text-muted);
      flex-shrink: 0;
    }

    .ql-form-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 12px;
      border-radius: var(--ql-radius-card);
      background: var(--card-bg);
      box-shadow: var(--ql-card-shadow);
      font-size: 12px;
      color: var(--ql-text);
    }

    .ql-btn-wrap {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
    }

    /* Compact Current-Page Footer Bar */
    .ql-list-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 7px 12px;
      background: var(--headerbar-bg);
      border-top: 1px solid var(--ql-hairline);
      flex-shrink: 0;
    }

    .ql-list-footer-meta {
      min-width: 0;
      flex: 1;
      font-size: 11.5px;
      color: var(--ql-text-muted);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .ql-btn .ql-sym-icon {
      width: 14px;
      height: 14px;
    }

    /* Adwaita Dark Bottom-Center Pill Toast */
    .ql-toast {
      position: sticky;
      bottom: 8px;
      margin: 10px auto 0;
      width: fit-content;
      max-width: calc(100% - 16px);
      padding: 7px 16px;
      border-radius: var(--ql-radius-pill);
      font-size: 12px;
      font-weight: 500;
      text-align: center;
      background: var(--ql-toast-bg);
      color: var(--ql-toast-fg);
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.28);
      z-index: 8;
    }

    .ql-icon-btn:focus-visible,
    .ql-btn:focus-visible,
    .ql-seg-btn:focus-visible,
    .ql-switch:focus-visible,
    .ql-chip:focus-visible,
    .ql-host-remove:focus-visible,
    .ql-card-edit:focus-visible,
    .ql-row-edit:focus-visible,
    .ql-reg-check:focus-visible {
      outline: 2px solid var(--ql-accent);
      outline-offset: 2px;
    }

    .ql-card-launch:focus-visible,
    .ql-row-launch:focus-visible {
      outline: 2px solid var(--ql-accent);
      outline-offset: 1px;
    }

    .ql-hidden {
      display: none !important;
    }

    @media (prefers-reduced-motion: reduce) {
      .ql-handle-bar,
      .ql-dock-drawer,
      .ql-dock-wrap.is-open .ql-dock-drawer,
      .ql-icon-btn,
      .ql-input,
      .ql-card,
      .ql-card-edit,
      .ql-row,
      .ql-row-edit,
      .ql-switch,
      .ql-switch-thumb,
      .ql-seg-btn,
      .ql-chip,
      .ql-btn,
      .ql-host-remove {
        transition: none !important;
      }
    }
  `;

  global.QLDock = global.QLDock || {};
  global.QLDock.PANEL_CSS = PANEL_CSS;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { PANEL_CSS };
  }
})(globalThis);
