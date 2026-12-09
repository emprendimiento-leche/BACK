import * as schema from '@leche/db';
import { drizzle } from 'drizzle-orm/d1';
import { createMiddleware } from 'hono/factory';
import type { AppEnv, Db } from '../env.ts';

export const createDb = (d1: D1Database): Db => drizzle(d1, { schema });

export const dbMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  c.set('db', createDb(c.env.DB));
  await next();
});
