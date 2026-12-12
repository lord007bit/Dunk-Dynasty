/** Input system: device polling (keyboard/mouse/gamepad), action mapping, 120 ms input buffer. */

export interface ActionMapDef {
  [action: string]: { keys?: string[]; mouseButtons?: number[]; gamepadButtons?: number[]; gamepadAxes?: Array<{ index: number; above: number; invert?: boolean }> };
}

export interface InputBufferedAction { action: string; t: number }

/** pure helper: which actions does this key code map to (testable) */
export function resolveKeyActions(map: ActionMapDef, code: string): string[] {
  const out: string[] = [];
  for (const [action, def] of Object.entries(map)) if (def.keys?.includes(code)) out.push(action);
  return out;
}

/** pure helper: split buffer into fresh (<= bufferMs old) and expired (testable) */
export function splitBuffer(buffer: InputBufferedAction[], now: number, bufferMs: number): { fresh: InputBufferedAction[]; expired: InputBufferedAction[] } {
  const fresh: InputBufferedAction[] = [];
  const expired: InputBufferedAction[] = [];
  for (const a of buffer) (now - a.t <= bufferMs ? fresh : expired).push(a);
  return { fresh, expired };
}

export const INPUT_BUFFER_MS = 120;

export class InputSystem {
  private heldActions = new Set<string>();
  private pressedActions = new Set<string>();
  private buffer: InputBufferedAction[] = [];
  private listeners: Array<(action: string) => void> = [];
  private pointerDelta = { x: 0, y: 0 };
  private dragging = false;
  private gamepadConnected = false;
  private enabled = true;

  // per-frame camera intents (consumed by camera rig in P1 demo)
  axis = { x: 0, y: 0 };

  constructor(
    private canvas: HTMLElement | null,
    private map: ActionMapDef,
    private now: () => number = () => performance.now(),
  ) {}

  setCanvas(canvas: HTMLElement | null): void { this.canvas = canvas; }

  attach(target: HTMLElement | Window): void {
    const t = target as HTMLElement;
    const onKeyDown = (e: KeyboardEvent) => this.onKey(e.code, true);
    const onKeyUp = (e: KeyboardEvent) => this.onKey(e.code, false);
    const onMouseDown = (e: MouseEvent) => { if (this.canvas && (e.target === this.canvas || this.canvas.contains(e.target as Node))) { this.dragging = true; this.onMouseButton(e.button, true); } };
    const onMouseUp = (e: MouseEvent) => { this.dragging = false; this.onMouseButton(e.button, false); };
    const onMouseMove = (e: MouseEvent) => { if (this.dragging) { this.pointerDelta.x += e.movementX || 0; this.pointerDelta.y += e.movementY || 0; } };
    t.addEventListener('keydown', onKeyDown as EventListener);
    t.addEventListener('keyup', onKeyUp as EventListener);
    t.addEventListener('mousedown', onMouseDown as EventListener);
    window.addEventListener('mouseup', onMouseUp as EventListener);
    window.addEventListener('mousemove', onMouseMove as EventListener);
    this.detachFns.push(() => {
      t.removeEventListener('keydown', onKeyDown as EventListener);
      t.removeEventListener('keyup', onKeyUp as EventListener);
      t.removeEventListener('mousedown', onMouseDown as EventListener);
      window.removeEventListener('mouseup', onMouseUp as EventListener);
      window.removeEventListener('mousemove', onMouseMove as EventListener);
    });
  }

  private detachFns: Array<() => void> = [];

  private detach(): void { for (const fn of this.detachFns) fn(); this.detachFns = []; }
  dispose(): void { this.detach(); }

  onAction(fn: (action: string) => void): () => void { this.listeners.push(fn); return () => { const i = this.listeners.indexOf(fn); if (i >= 0) this.listeners.splice(i, 1); }; }

  private setAction(action: string, down: boolean): void {
    if (!this.enabled) return;
    if (down) {
      if (!this.heldActions.has(action)) this.pressedActions.add(action);
      this.heldActions.add(action);
      this.buffer.push({ action, t: this.now() });
      for (const fn of this.listeners) fn(action);
    } else {
      this.heldActions.delete(action);
    }
  }

  private onKey(code: string, down: boolean): void {
    for (const action of resolveKeyActions(this.map, code)) this.setAction(action, down);
  }

  private onMouseButton(button: number, down: boolean): void {
    for (const [action, def] of Object.entries(this.map)) {
      if (def.mouseButtons?.includes(button)) this.setAction(action, down);
    }
  }

  pollGamepad(): boolean {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return false;
    const pads = navigator.getGamepads();
    let any = false;
    for (const pad of pads) {
      if (!pad) continue;
      any = true;
      pad.buttons.forEach((b, i) => {
        const pressed = b.pressed || b.value > 0.5;
        for (const [action, def] of Object.entries(this.map)) {
          if (def.gamepadButtons?.includes(i)) {
            const key = `gp:${action}:${i}`;
            if (pressed && !this.heldActions.has(key)) { this.setAction(action, true); this.heldActions.add(key); }
            else if (!pressed && this.heldActions.has(key)) { this.heldActions.delete(key); }
          }
        }
      });
      for (const [action, def] of Object.entries(this.map)) {
        for (const ax of def.gamepadAxes ?? []) {
          const v = pad.axes[ax.index] ?? 0;
          if (Math.abs(v) > ax.above) this.setAction(`${action}:${ax.invert ? 'neg' : 'pos'}`, true);
        }
      }
    }
    this.gamepadConnected = any;
    return any;
  }

  /** consume buffered actions newer than bufferMs (default 120 ms) */
  /** consume: return actions still within the window and remove them; expired ones are dropped */
  consumeBuffer(bufferMs = INPUT_BUFFER_MS): InputBufferedAction[] {
    const { fresh } = splitBuffer(this.buffer, this.now(), bufferMs);
    this.buffer = [];
    return fresh;
  }

  /** per-frame tick: build axis intents from held actions + pointer drag */
  update(): void {
    this.axis.x = 0; this.axis.y = 0;
    const setIf = (action: string, x: number, y: number) => { if (this.heldActions.has(action)) { this.axis.x += x; this.axis.y += y; } };
    setIf('camLeft', -1, 0); setIf('camRight', 1, 0);
    setIf('camFwd', 0, -1); setIf('camBack', 0, 1);
    if (this.dragging) {
      this.pointerDelta.x = Math.max(-40, Math.min(40, this.pointerDelta.x));
      this.pointerDelta.y = Math.max(-40, Math.min(40, this.pointerDelta.y));
    }
    this.pollGamepad();
  }

  get isDragging(): boolean { return this.dragging; }
  takePointerDelta(): { x: number; y: number } { const d = { x: this.pointerDelta.x / 240, y: this.pointerDelta.y / 240 }; this.pointerDelta.x = 0; this.pointerDelta.y = 0; return d; }
  isHeld(action: string): boolean { return this.heldActions.has(action); }
  get hasGamepad(): boolean { return this.gamepadConnected; }
  setEnabled(v: boolean): void { this.enabled = v; }
  pressedCount(): number { return this.pressedActions.size; }
  clearPressed(): void { this.pressedActions.clear(); }
}

export const DEFAULT_ACTION_MAP: ActionMapDef = {
  camLeft:  { keys: ['KeyA', 'ArrowLeft'] },
  camRight: { keys: ['KeyD', 'ArrowRight'] },
  camFwd:   { keys: ['KeyW', 'ArrowUp'] },
  camBack:  { keys: ['KeyS', 'ArrowDown'] },
  camZoomIn:  { keys: ['Equal', 'NumpadAdd'] },
  camZoomOut: { keys: ['Minus', 'NumpadSubtract'] },
  toggleDebug: { keys: ['KeyG'] },
  toggleCamMode: { keys: ['KeyF'] },
  testAudio: { keys: ['KeyB'], gamepadButtons: [0] },
  gamepadOrbitX: { gamepadAxes: [{ index: 0, above: 0.35, invert: false }] },
  gamepadOrbitY: { gamepadAxes: [{ index: 1, above: 0.35, invert: false }] },
};
