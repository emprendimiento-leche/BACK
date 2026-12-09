import { Hono } from 'hono';
import type { AppEnv } from '../../env.ts';
import * as service from './service.ts';

// Sin `requireRole`: es la única ruta pública (el middleware de auth la excluye por prefijo).
export const seguimientoRoutes = new Hono<AppEnv>()
  .use(async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  })
  .get('/seguimiento/:token', async (c) =>
    c.json(await service.seguimiento(c.get('db'), c.req.param('token'))),
  );
