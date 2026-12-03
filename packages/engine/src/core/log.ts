/** Leveled logger with ring buffer for diagnostics + client-side error reporting hooks. */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
const LEVEL_ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

export interface LogEntry { t: number; level: LogLevel; msg: string; data?: unknown }

export class Logger {
  private ring: LogEntry[] = [];
  private listeners: Array<(e: LogEntry) => void> = [];
  constructor(private minLevel: LogLevel = 'debug', private consoleEcho = true) {}

  setLevel(level: LogLevel): void { this.minLevel = level; }
  onEntry(fn: (e: LogEntry) => void): () => void { this.listeners.push(fn); return () => { const i = this.listeners.indexOf(fn); if (i >= 0) this.listeners.splice(i, 1); }; }

  private log(level: LogLevel, msg: string, data?: unknown): void {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[this.minLevel]) return;
    const entry: LogEntry = { t: Date.now(), level, msg, data };
    this.ring.push(entry);
    if (this.ring.length > 500) this.ring.shift();
    for (const fn of this.listeners) fn(entry);
    if (this.consoleEcho) {
      const tag = '[dd]';
      if (level === 'error') console.error(tag, msg, data ?? '');
      else if (level === 'warn') console.warn(tag, msg, data ?? '');
      else console.log(tag, msg, data ?? '');
    }
  }
  debug(msg: string, data?: unknown): void { this.log('debug', msg, data); }
  info(msg: string, data?: unknown): void { this.log('info', msg, data); }
  warn(msg: string, data?: unknown): void { this.log('warn', msg, data); }
  error(msg: string, data?: unknown): void { this.log('error', msg, data); }
  tail(n = 50): LogEntry[] { return this.ring.slice(-n); }
}
