import { Hono } from 'hono';
import { z } from 'zod';
import {
  clienteCreate,
  clientesQuery,
  clienteUpdate,
  direccionInput,
  direccionUpdate,
  ROLES,
} from '../../contract/index.ts';
import type { AppEnv } from '../../env.ts';
import { zValidator } from '../../lib/validator.ts';
import { requireRole } from '../../middleware/role.ts';
import * as service from './service.ts';

const id = z.coerce.number().int().positive();
const idParam = z.object({ id });
const dirParam = z.object({ id, dirId: id });

export const clientesRoutes = new Hono<AppEnv>()
  .get('/', requireRole(...ROLES), zValidator('query', clientesQuery), async (c) =>
    c.json(await service.listar(c.get('db'), c.req.valid('query'))),
  )
  .post('/', requireRole('admin', 'ventas'), zValidator('json', clienteCreate), async (c) =>
    c.json(await service.crear(c.get('db'), c.req.valid('json')), 201),
  )
  .get('/:id', requireRole(...ROLES), zValidator('param', idParam), async (c) =>
    c.json(await service.obtener(c.get('db'), c.req.valid('param').id)),
  )
  .patch(
    '/:id',
    requireRole('admin', 'ventas'),
    zValidator('param', idParam),
    zValidator('json', clienteUpdate),
    async (c) =>
      c.json(await service.actualizar(c.get('db'), c.req.valid('param').id, c.req.valid('json'))),
  )
  .post(
    '/:id/direcciones',
    requireRole('admin', 'ventas'),
    zValidator('param', idParam),
    zValidator('json', direccionInput),
    async (c) =>
      c.json(
        await service.agregarDireccion(c.get('db'), c.req.valid('param').id, c.req.valid('json')),
        201,
      ),
  )
  .patch(
    '/:id/direcciones/:dirId',
    requireRole('admin', 'ventas'),
    zValidator('param', dirParam),
    zValidator('json', direccionUpdate),
    async (c) => {
      const p = c.req.valid('param');
      return c.json(
        await service.actualizarDireccion(c.get('db'), p.id, p.dirId, c.req.valid('json')),
      );
    },
  );
