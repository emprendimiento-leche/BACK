import { Hono } from 'hono';
import { auditoriaQuery } from '../../contract/index.ts';
import type { AppEnv } from '../../env.ts';
import { zValidator } from '../../lib/validator.ts';
import { requireRole } from '../../middleware/role.ts';
import * as service from './service.ts';

export const auditoriaRoutes = new Hono<AppEnv>().get(
  '/',
  requireRole('admin'),
  zValidator('query', auditoriaQuery),
  async (c) => c.json(await service.listar(c.get('db'), c.req.valid('query'))),
);
