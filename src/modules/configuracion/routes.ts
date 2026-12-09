import { Hono } from 'hono';
import { ROLES } from '../../contract/index.ts';
import type { AppEnv } from '../../env.ts';
import { requireRole } from '../../middleware/role.ts';
import * as service from './service.ts';

export const configuracionRoutes = new Hono<AppEnv>().get('/', requireRole(...ROLES), async (c) =>
  c.json(await service.obtener(c.get('db'))),
);
