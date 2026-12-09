import { Hono } from 'hono';
import { z } from 'zod';
import { categoriaInput, categoriaUpdate, listQuery, ROLES } from '../../contract/index.ts';
import type { AppEnv } from '../../env.ts';
import { zValidator } from '../../lib/validator.ts';
import { requireRole } from '../../middleware/role.ts';
import * as service from './service.ts';

const idParam = z.object({ id: z.coerce.number().int().positive() });

export const categoriasRoutes = new Hono<AppEnv>()
  .get('/', requireRole(...ROLES), zValidator('query', listQuery), async (c) =>
    c.json(await service.listar(c.get('db'), c.req.valid('query'))),
  )
  .post('/', requireRole('admin'), zValidator('json', categoriaInput), async (c) =>
    c.json(await service.crear(c.get('db'), c.req.valid('json')), 201),
  )
  .patch(
    '/:id',
    requireRole('admin'),
    zValidator('param', idParam),
    zValidator('json', categoriaUpdate),
    async (c) =>
      c.json(await service.actualizar(c.get('db'), c.req.valid('param').id, c.req.valid('json'))),
  );
