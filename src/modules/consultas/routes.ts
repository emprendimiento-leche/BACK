import { Hono } from 'hono';
import { consultaDocumentoQuery } from '../../contract/index.ts';
import type { AppEnv } from '../../env.ts';
import { zValidator } from '../../lib/validator.ts';
import { requireRole } from '../../middleware/role.ts';
import { crearProveedor } from './proveedor.ts';
import * as service from './service.ts';

export const consultasRoutes = new Hono<AppEnv>().get(
  '/documento',
  requireRole('admin', 'ventas'),
  zValidator('query', consultaDocumentoQuery),
  async (c) =>
    c.json(
      await service.consultar(
        c.get('db'),
        c.req.valid('query'),
        c.get('proveedorDocumentos') ?? crearProveedor(c.env),
      ),
    ),
);
