import type * as schema from '@leche/db';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import type { Rol } from './contract/index.ts';

export type Db = DrizzleD1Database<typeof schema>;

export type AuthUser = { id: number; email: string; nombre: string; rol: Rol };

export type AppEnv = {
  Bindings: {
    DB: D1Database;
    ENVIRONMENT: string;
    ACCESS_TEAM_DOMAIN: string;
    ACCESS_AUD: string;
    DEV_USER_EMAIL?: string;
  };
  Variables: { user: AuthUser; db: Db };
};
