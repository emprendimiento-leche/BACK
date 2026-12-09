import { Hono } from 'hono';
import { rangoAgrupadoQuery, rangoQuery, rangoSerieQuery } from '../../contract/index.ts';
import type { AppEnv } from '../../env.ts';
import { zValidator } from '../../lib/validator.ts';
import { requireRole } from '../../middleware/role.ts';
import * as service from './service.ts';

const comercial = requireRole('admin', 'ventas');

export const reportesRoutes = new Hono<AppEnv>()
  .get('/resumen', comercial, zValidator('query', rangoQuery), async (c) =>
    c.json(await service.resumen(c.get('db'), c.get('user'), c.req.valid('query'))),
  )
  .get('/ventas', comercial, zValidator('query', rangoAgrupadoQuery), async (c) =>
    c.json(await service.ventas(c.get('db'), c.get('user'), c.req.valid('query'))),
  )
  .get('/productos', comercial, zValidator('query', rangoQuery), async (c) =>
    c.json(await service.productos(c.get('db'), c.get('user'), c.req.valid('query'))),
  )
  .get('/productos/serie', comercial, zValidator('query', rangoSerieQuery), async (c) =>
    c.json(await service.serieProductos(c.get('db'), c.req.valid('query'))),
  )
  .get('/cobros', comercial, zValidator('query', rangoAgrupadoQuery), async (c) =>
    c.json(await service.cobros(c.get('db'), c.req.valid('query'))),
  )
  .get('/pedidos', comercial, zValidator('query', rangoQuery), async (c) =>
    c.json(await service.pedidos(c.get('db'), c.req.valid('query'))),
  )
  .get('/inventario', requireRole('admin', 'bodega'), zValidator('query', rangoQuery), async (c) =>
    c.json(await service.inventarioReporte(c.get('db'), c.req.valid('query'))),
  );
