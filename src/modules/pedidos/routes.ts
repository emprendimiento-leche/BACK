import { Hono } from 'hono';
import { z } from 'zod';
import {
  cambioEstadoInput,
  pedidoCreate,
  pedidosQuery,
  pedidoUpdate,
  ROLES,
  ventaMostradorCreate,
} from '../../contract/index.ts';
import type { AppEnv } from '../../env.ts';
import { zValidator } from '../../lib/validator.ts';
import { requireRole } from '../../middleware/role.ts';
import * as service from './service.ts';

const idParam = z.object({ id: z.coerce.number().int().positive() });

export const pedidosRoutes = new Hono<AppEnv>()
  .get('/', requireRole(...ROLES), zValidator('query', pedidosQuery), async (c) =>
    c.json(await service.listar(c.get('db'), c.req.valid('query'), c.get('user'))),
  )
  // Antes de '/:id' para que 'tablero' no se interprete como id.
  .get('/tablero', requireRole(...ROLES), async (c) =>
    c.json(await service.tablero(c.get('db'), c.get('user'))),
  )
  .post('/', requireRole('admin', 'ventas'), zValidator('json', pedidoCreate), async (c) =>
    c.json(await service.crear(c.get('db'), c.req.valid('json'), c.get('user')), 201),
  )
  .post(
    '/mostrador',
    requireRole('admin', 'ventas'),
    zValidator('json', ventaMostradorCreate),
    async (c) =>
      c.json(await service.crearMostrador(c.get('db'), c.req.valid('json'), c.get('user')), 201),
  )
  .get('/:id', requireRole(...ROLES), zValidator('param', idParam), async (c) =>
    c.json(await service.obtener(c.get('db'), c.req.valid('param').id, c.get('user'))),
  )
  .patch(
    '/:id',
    requireRole('admin', 'ventas'),
    zValidator('param', idParam),
    zValidator('json', pedidoUpdate),
    async (c) =>
      c.json(
        await service.actualizar(
          c.get('db'),
          c.req.valid('param').id,
          c.req.valid('json'),
          c.get('user'),
        ),
      ),
  )
  .post(
    '/:id/estado',
    requireRole(...ROLES),
    zValidator('param', idParam),
    zValidator('json', cambioEstadoInput),
    async (c) =>
      c.json(
        await service.cambiarEstado(
          c.get('db'),
          c.req.valid('param').id,
          c.req.valid('json'),
          c.get('user'),
        ),
      ),
  );
