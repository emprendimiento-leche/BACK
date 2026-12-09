import { Hono } from 'hono';
import { z } from 'zod';
import {
  kardexQuery,
  precioUpdate,
  productoCreate,
  productoListQuery,
  productoUpdate,
  ROLES,
} from '../../contract/index.ts';
import type { AppEnv } from '../../env.ts';
import { zValidator } from '../../lib/validator.ts';
import { requireRole } from '../../middleware/role.ts';
import * as inventario from '../inventario/service.ts';
import * as service from './service.ts';

const idParam = z.object({ id: z.coerce.number().int().positive() });

export const productosRoutes = new Hono<AppEnv>()
  .get('/', requireRole(...ROLES), zValidator('query', productoListQuery), async (c) =>
    c.json(await service.listar(c.get('db'), c.req.valid('query'))),
  )
  .post('/', requireRole('admin'), zValidator('json', productoCreate), async (c) =>
    c.json(await service.crear(c.get('db'), c.req.valid('json'), c.get('user')), 201),
  )
  .get('/:id', requireRole(...ROLES), zValidator('param', idParam), async (c) =>
    c.json(await service.obtener(c.get('db'), c.req.valid('param').id)),
  )
  .patch(
    '/:id',
    requireRole('admin'),
    zValidator('param', idParam),
    zValidator('json', productoUpdate),
    async (c) =>
      c.json(await service.actualizar(c.get('db'), c.req.valid('param').id, c.req.valid('json'))),
  )
  .put(
    '/:id/precio',
    requireRole('admin'),
    zValidator('param', idParam),
    zValidator('json', precioUpdate),
    async (c) =>
      c.json(
        await service.cambiarPrecio(
          c.get('db'),
          c.req.valid('param').id,
          c.req.valid('json').precioVenta,
          c.get('user'),
        ),
      ),
  )
  .get('/:id/precios', requireRole(...ROLES), zValidator('param', idParam), async (c) =>
    c.json(await service.historial(c.get('db'), c.req.valid('param').id)),
  )
  .get(
    '/:id/kardex',
    requireRole(...ROLES),
    zValidator('param', idParam),
    zValidator('query', kardexQuery),
    async (c) =>
      c.json(await inventario.kardex(c.get('db'), c.req.valid('param').id, c.req.valid('query'))),
  );
