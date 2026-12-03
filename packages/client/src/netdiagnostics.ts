/** WS diagnostics client (dev-server spike): heartbeat liveness + RTT measurement. */

export class NetDiagnostics {
  private ws: WebSocket | null = null;
  rtt: number | null = null;
  status = 'disconnected';
  private pingTimer: ReturnType<typeof setInterval> | null = null;

  connect(url: string): void {
    try {
      this.ws = new WebSocket(url);
    } catch {
      this.status = 'error';
      return;
    }
    this.ws.onopen = () => { this.status = 'connected'; };
    this.ws.onerror = () => { this.status = 'error'; };
    this.ws.onclose = () => { this.status = 'disconnected'; if (this.pingTimer) clearInterval(this.pingTimer); };
    this.ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as { type: string; t?: number };
        if (msg.type === 'hello' || msg.type === 'heartbeat') this.status = 'connected';
      } catch { /* ignore */ }
    };
    this.pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        const t = performance.now();
        this.ws.send(JSON.stringify({ type: 'ping', t }));
        const onAck = (ev: MessageEvent) => {
          try {
            const msg = JSON.parse(String(ev.data)) as { type: string; t?: number };
            if (msg.type === 'ping-ack' && msg.t === t) {
              this.rtt = Math.round(performance.now() - t);
              this.ws!.removeEventListener('message', onAck);
            }
          } catch { /* ignore */ }
        };
        this.ws.addEventListener('message', onAck);
      }
    }, 1000);
  }

  dispose(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.ws?.close();
    this.ws = null;
    this.status = 'disconnected';
  }
}
