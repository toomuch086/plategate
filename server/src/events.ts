import { EventEmitter } from 'node:events';

/**
 * In-process event bus. Dashboards get a "change" ping to refresh, and gate
 * controllers get barrier commands. One server instance only: to run several,
 * swap this for Postgres LISTEN/NOTIFY or Redis pub/sub.
 */
export interface BarrierCommand {
  gateId: string;
  action: 'open';
  reason: string;
  at: string;
}

export interface ChangeEvent {
  kind: 'read' | 'session' | 'payment' | 'gate' | 'staff' | 'settings';
  id?: string;
}

export class EventBus {
  private emitter = new EventEmitter();
  constructor() {
    this.emitter.setMaxListeners(0);
  }
  change(e: ChangeEvent) {
    this.emitter.emit('change', e);
  }
  barrier(cmd: BarrierCommand) {
    this.emitter.emit('barrier', cmd);
  }
  onChange(fn: (e: ChangeEvent) => void) {
    this.emitter.on('change', fn);
    return () => this.emitter.off('change', fn);
  }
  onBarrier(fn: (c: BarrierCommand) => void) {
    this.emitter.on('barrier', fn);
    return () => this.emitter.off('barrier', fn);
  }
}
