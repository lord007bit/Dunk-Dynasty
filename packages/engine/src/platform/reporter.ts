/** Client diagnostics reporter: batches logs/errors to the dev server (POST /api/client-log). */

import { Logger, LogEntry } from '../core/log';

export interface ReporterOptions {
  endpoint?: string;          // default /api/client-log
  flushIntervalMs?: number;   // default 5000
  maxBatch?: number;          // default 100
}

export class DiagnosticsReporter {
  private queue: unknown[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private endpoint: string;
  private flushIntervalMs: number;
  private maxBatch: number;

  constructor(private logger?: Logger, opts: ReporterOptions = {}) {
    this.endpoint = opts.endpoint ?? '/api/client-log';
    this.flushIntervalMs = opts.flushIntervalMs ?? 5000;
    this.maxBatch = opts.maxBatch ?? 100;
  }

  start(): void {
    this.timer = setInterval(() => this.flush(), this.flushIntervalMs);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void this.flush(); });
    }
    if (this.logger) {
      this.logger.onEntry((e) => this.push({ kind: 'log', level: e.level, msg: e.msg, data: e.data }));
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('error', (ev) => this.push({ kind: 'error', msg: String(ev.message ?? 'error'), data: { file: ev.filename, line: ev.lineno } }));
      window.addEventListener('unhandledrejection', (ev) => this.push({ kind: 'rejection', msg: String((ev as PromiseRejectionEvent).reason ?? 'rejection') }));
    }
  }

  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = null; void this.flush(); }

  push(entry: unknown): void {
    this.queue.push({ t: Date.now(), ...entry as object });
    if (this.queue.length >= this.maxBatch) void this.flush();
  }

  async flush(): Promise<void> {
    if (this.queue.length === 0) return;
    const batch = this.queue.splice(0, this.maxBatch);
    try {
      await fetch(this.endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ua: navigator.userAgent, entries: batch }) });
    } catch { /* dev-server absent (e.g. opened as file://) — ignore */ }
  }

  recentLogTail(logger: Logger, n = 40): LogEntry[] { return logger.tail(n); }
}
