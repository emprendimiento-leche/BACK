import { Hono } from 'hono';
import { z } from 'zod';
import { compraAnular, compraCreate, compraListQuery, ROLES } from '../../contract/index.ts';
import type { AppEnv } from '../../env.ts';
import { zValidator } from '../../lib/validator.ts';
import { requireRole } from '../../middleware/role.ts';
import * as service from './service.ts';

const idParam = z.object({ id: z.coerce.number().int().positive() });

export const comprasRoutes = new Hono<AppEnv>()
  .get('/', requireRole(...ROLES), zValidator('query', compraListQuery), async (c) =>
    c.json(await service.listar(c.get('db'), c.req.valid('query'))),
  )
  .post('/', requireRole('admin', 'bodega'), zValidator('json', compraCreate), async (c) =>
    c.json(await service.crear(c.get('db'), c.req.valid('json'), c.get('user')), 201),
  )
  .get('/:id', requireRole(...ROLES), zValidator('param', idParam), async (c) =>
    c.json(await service.obtener(c.get('db'), c.req.valid('param').id)),
  )
  .post(
    '/:id/anular',
    requireRole('admin'),
    zValidator('param', idParam),
    zValidator('json', compraAnular),
    async (c) =>
      c.json(
        await service.anular(
          c.get('db'),
          c.req.valid('param').id,
          c.req.valid('json').motivo,
          c.get('user'),
        ),
      ),
  );
