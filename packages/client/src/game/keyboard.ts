import { NEUTRAL_INPUT, type PlayerInput } from '@dd/sim';

const EDGES: Record<string, keyof PlayerInput> = {
  KeyJ: 'steal', KeyK: 'block', KeyL: 'crossover', KeyU: 'fake', KeyI: 'stepBack',
};

/** Browser key events are buffered until a simulation tick consumes them. */
export class GameKeyboard {
  private keys = new Set<string>();
  private edges: Partial<PlayerInput> = {};
  private shotPressed = false;
  private shotReleased = false;

  down(code: string): void {
    if (this.keys.has(code)) return;
    this.keys.add(code);
    const action = EDGES[code];
    if (action) this.edges[action] = true as never;
    if (code === 'Space') this.shotPressed = true;
  }

  up(code: string): void {
    const held = this.keys.delete(code);
    if (code === 'Space' && held) this.shotReleased = true;
  }

  clear(): void {
    this.keys.clear(); this.edges = {}; this.shotPressed = false; this.shotReleased = false;
  }

  next(): PlayerInput {
    let mx = Number(this.keys.has('KeyD') || this.keys.has('ArrowRight')) - Number(this.keys.has('KeyA') || this.keys.has('ArrowLeft'));
    let mz = Number(this.keys.has('KeyS') || this.keys.has('ArrowDown')) - Number(this.keys.has('KeyW') || this.keys.has('ArrowUp'));
    const length = Math.hypot(mx, mz);
    if (length > 1) { mx /= length; mz /= length; }
    // A press and release between ticks must still charge for one tick before release.
    const tap = this.shotPressed && this.shotReleased && !this.keys.has('Space');
    const result: PlayerInput = {
      ...NEUTRAL_INPUT, ...this.edges, mx, mz,
      sprint: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      shootHeld: this.keys.has('Space') || tap,
      shootRelease: !tap && this.shotReleased,
    };
    this.edges = {}; this.shotPressed = false;
    if (!tap) this.shotReleased = false;
    return result;
  }

  pressed(): string[] { return [...this.keys]; }
}
