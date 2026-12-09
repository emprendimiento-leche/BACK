import { Hono } from 'hono';
import { ROLES } from '../../contract/index.ts';
import type { AppEnv } from '../../env.ts';
import { requireRole } from '../../middleware/role.ts';

export const meRoutes = new Hono<AppEnv>().get('/', requireRole(...ROLES), (c) => {
  const { id, email, nombre, rol, debeCambiarPassword } = c.get('user');
  return c.json({ id, email, nombre, rol, debeCambiarPassword });
});
