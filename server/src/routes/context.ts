import type { Config } from '../config.js';
import type { Db } from '../db.js';
import type { EventBus } from '../events.js';

export interface Ctx {
  db: Db;
  bus: EventBus;
  config: Config;
}
