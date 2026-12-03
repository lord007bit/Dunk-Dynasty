---
name: game-ui-design
description: Dunk Dynasty UI system — design tokens, DOM/CSS overlay architecture, HUD bindings, motion spec, accessibility checklist. Use in packages/client/ui.
---

# Game UI Design System

## Purpose
Commercial-grade original interface: menus, HUD, customization, results — deliberate typography,
color system, spacing hierarchy, iconography, motion; every visible control performs its function.

## Sources (verified Stage 0)
- Game UI Database (gameuidatabase.com) — sports-UI reference patterns (reading).
- Material/Apple motion guidelines (easing durations 150–250 ms) adapted to game HUD rhythm.
- WCAG 2.1 AA basics for contrast/focus (menus).

## Recipes
- Architecture: DOM/CSS overlay above the canvas; HUD binds to engine event bus via throttled
  bindings — NEVER per-frame style writes; menus render before WebGL context for instant boot.
- Tokens: CSS custom properties for color/spacing/type scale; dark "broadcast night" base + amber accent;
  colorblind-safe HUD modes (score/team colors avoid red-green alone).
- Components: button, panel, meter, ticker, toast, modal, settings row — built once, reused everywhere.
- Motion: enter/exit 150–250 ms cubic-bezier; number tickers for score; meter pulses on windows.
- Focus/keyboard navigation complete; gamepad navigation parity from P6.

## Guardrails
- No external CDNs (fonts bundled OFL, icons inline SVG) — preview iframe has no network.
- Every interactive element has a test proving it performs its advertised function (P6 checklist).

## Phase mapping
P1 (HUD stub: diagnostics) → P4 (HUD v1) → P6 (full shell + settings + progression screens) → P7 (motion polish).
