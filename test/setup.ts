import { applyD1Migrations, env } from 'cloudflare:test';

// Las migraciones reales de ../DB se aplican una vez por archivo de prueba.
await applyD1Migrations(env.DB, (env as unknown as { TEST_MIGRATIONS: never }).TEST_MIGRATIONS);
