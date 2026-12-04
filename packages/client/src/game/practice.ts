import type { SimEvent, PlayerStats } from '@dd/sim';

/** Per-match streak; persisted milestones live outside this object. */
export class PracticeTracker {
  meterRun = 0;
  reset(): void { this.meterRun = 0; }
  update(event: SimEvent, style: 'jump' | 'layup' | 'dunk', stats: PlayerStats): string[] {
    if (event.type === 'score' && event.player === 0) this.meterRun = style === 'jump' ? this.meterRun + 1 : 0;
    if ((event.type === 'rimout' && event.player === 0) || (event.type === 'block' && event.shooter === 0)) this.meterRun = 0;
    const completed: string[] = [];
    if (this.meterRun >= 3) completed.push('meter3');
    if (stats.tpm >= 3) completed.push('threes3');
    if (stats.stl >= 2) completed.push('steals2');
    if (stats.rebs >= 3) completed.push('rebs3');
    return completed;
  }
}
