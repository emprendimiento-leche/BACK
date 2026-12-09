import { Hono } from 'hono';
import { configuracionUpdate, ROLES } from '../../contract/index.ts';
import type { AppEnv } from '../../env.ts';
import { zValidator } from '../../lib/validator.ts';
import { requireRole } from '../../middleware/role.ts';
import * as service from './service.ts';

export const configuracionRoutes = new Hono<AppEnv>()
  .get('/', requireRole(...ROLES), async (c) => c.json(await service.obtener(c.get('db'))))
  .put('/', requireRole('admin'), zValidator('json', configuracionUpdate), async (c) =>
    c.json(await service.actualizar(c.get('db'), c.req.valid('json'), c.get('user'))),
  );
