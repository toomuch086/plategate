import { loadConfig } from './config.js';
import { createPool, migrate } from './db.js';
import { ensureAdmin } from './auth.js';
import { buildApp } from './app.js';

const config = loadConfig();
const db = createPool(config.DATABASE_URL);
await migrate(db, (m) => console.log(m));
const app = await buildApp(config, db);
await ensureAdmin(db, config.ADMIN_USERNAME, config.ADMIN_PASSWORD, (m) => app.log.info(m));
await app.listen({ port: config.PORT, host: config.HOST });

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    app.log.info(`${sig} received, shutting down`);
    await app.close();
    await db.end();
    process.exit(0);
  });
}
