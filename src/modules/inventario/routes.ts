import { Hono } from 'hono';
import {
  ajusteCreate,
  loteListQuery,
  mermaCreate,
  porPedirQuery,
  ROLES,
  stockQuery,
} from '../../contract/index.ts';
import type { AppEnv } from '../../env.ts';
import { zValidator } from '../../lib/validator.ts';
import { requireRole } from '../../middleware/role.ts';
import * as service from './service.ts';

export const inventarioRoutes = new Hono<AppEnv>()
  .get('/stock', requireRole(...ROLES), zValidator('query', stockQuery), async (c) =>
    c.json(await service.stock(c.get('db'), c.req.valid('query'))),
  )
  .get('/por-pedir', requireRole(...ROLES), zValidator('query', porPedirQuery), async (c) =>
    c.json(await service.porPedir(c.get('db'), c.req.valid('query'))),
  )
  .get('/lotes', requireRole(...ROLES), zValidator('query', loteListQuery), async (c) =>
    c.json(await service.listarLotes(c.get('db'), c.req.valid('query'))),
  )
  .post('/mermas', requireRole('admin', 'bodega'), zValidator('json', mermaCreate), async (c) =>
    c.json(await service.registrarMerma(c.get('db'), c.req.valid('json'), c.get('user')), 201),
  )
  .post('/ajustes', requireRole('admin', 'bodega'), zValidator('json', ajusteCreate), async (c) =>
    c.json(await service.registrarAjuste(c.get('db'), c.req.valid('json'), c.get('user')), 201),
  );
