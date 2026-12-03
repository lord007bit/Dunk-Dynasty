/** Typed event bus. Handlers must not mutate sim state mid-step (see ecs-game-loop-determinism skill). */

export type EventMap = Record<string, unknown>;
export type Handler<T> = (payload: T) => void;

interface Subscription { handler: Handler<never>; once: boolean }

export class EventBus<M extends EventMap> {
  private subs = new Map<keyof M, Subscription[]>();
  private history: Array<{ event: keyof M; t: number }> = [];
  private historyLimit = 64;

  on<K extends keyof M>(event: K, handler: Handler<M[K]>): () => void {
    let list = this.subs.get(event);
    if (!list) { list = []; this.subs.set(event, list); }
    const sub: Subscription = { handler: handler as Handler<never>, once: false };
    list.push(sub);
    return () => this.off(event, handler);
  }
  once<K extends keyof M>(event: K, handler: Handler<M[K]>): void {
    let list = this.subs.get(event);
    if (!list) { list = []; this.subs.set(event, list); }
    list.push({ handler: handler as Handler<never>, once: true });
  }
  off<K extends keyof M>(event: K, handler: Handler<M[K]>): void {
    const list = this.subs.get(event);
    if (!list) return;
    const i = list.findIndex((s) => s.handler === (handler as Handler<never>));
    if (i >= 0) list.splice(i, 1);
  }
  emit<K extends keyof M>(event: K, payload: M[K], t: number = 0): void {
    this.history.push({ event, t });
    if (this.history.length > this.historyLimit) this.history.shift();
    const list = this.subs.get(event);
    if (!list) return;
    // copy to allow handlers to subscribe/unsubscribe during emit
    for (const sub of [...list]) {
      if (sub.once) { const i = list.indexOf(sub); if (i >= 0) list.splice(i, 1); }
      (sub.handler as Handler<M[K]>)(payload);
    }
  }
  recent(): Array<{ event: string; t: number }> { return this.history.map((h) => ({ event: String(h.event), t: h.t })); }
  clear(): void { this.subs.clear(); this.history.length = 0; }
}
