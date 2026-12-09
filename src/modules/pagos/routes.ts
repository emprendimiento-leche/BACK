import { Hono } from 'hono';
import { z } from 'zod';
import { pagoAnular, pagoCreate, ROLES } from '../../contract/index.ts';
import type { AppEnv } from '../../env.ts';
import { zValidator } from '../../lib/validator.ts';
import { requireRole } from '../../middleware/role.ts';
import * as service from './service.ts';

const idParam = z.object({ id: z.coerce.number().int().positive() });

// Se monta en la raíz: las rutas llevan su prefijo completo.
export const pagosRoutes = new Hono<AppEnv>()
  .post(
    '/pedidos/:id/pagos',
    requireRole('admin', 'ventas'),
    zValidator('param', idParam),
    zValidator('json', pagoCreate),
    async (c) =>
      c.json(
        await service.registrar(
          c.get('db'),
          c.req.valid('param').id,
          c.req.valid('json'),
          c.get('user'),
        ),
        201,
      ),
  )
  .post(
    '/pagos/:id/anular',
    requireRole('admin'),
    zValidator('param', idParam),
    zValidator('json', pagoAnular),
    async (c) =>
      c.json(
        await service.anular(
          c.get('db'),
          c.req.valid('param').id,
          c.req.valid('json'),
          c.get('user'),
        ),
      ),
  )
  .get('/cobranzas', requireRole(...ROLES), async (c) =>
    c.json(await service.cobranzas(c.get('db'))),
  );
