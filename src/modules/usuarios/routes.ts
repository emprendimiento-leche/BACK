import { Hono } from 'hono';
import { z } from 'zod';
import { restablecerPasswordSchema, usuarioCreate, usuarioUpdate } from '../../contract/index.ts';
import type { AppEnv } from '../../env.ts';
import { zValidator } from '../../lib/validator.ts';
import { requireRole } from '../../middleware/role.ts';
import * as service from './service.ts';

const idParam = z.object({ id: z.coerce.number().int().positive() });
const admin = requireRole('admin');

export const usuariosRoutes = new Hono<AppEnv>()
  .get('/', admin, async (c) => c.json(await service.listar(c.get('db'))))
  .post('/', admin, zValidator('json', usuarioCreate), async (c) =>
    c.json(await service.crear(c.get('db'), c.req.valid('json'), c.get('user')), 201),
  )
  .patch(
    '/:id',
    admin,
    zValidator('param', idParam),
    zValidator('json', usuarioUpdate),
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
    '/:id/restablecer-password',
    admin,
    zValidator('param', idParam),
    zValidator('json', restablecerPasswordSchema),
    async (c) =>
      c.json(
        await service.restablecerPassword(
          c.get('db'),
          c.req.valid('param').id,
          c.req.valid('json'),
          c.get('user'),
        ),
      ),
  );
