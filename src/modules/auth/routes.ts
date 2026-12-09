import { Hono } from 'hono';
import { cambiarPasswordSchema, devLoginSchema, loginSchema, ROLES } from '../../contract/index.ts';
import type { AppEnv } from '../../env.ts';
import { AppError } from '../../lib/errors.ts';
import { borrarCookieSesion, fijarCookieSesion, leerCookieSesion } from '../../lib/session.ts';
import { zValidator } from '../../lib/validator.ts';
import { requireRole } from '../../middleware/role.ts';
import * as service from './service.ts';

// Las rutas sin sesión (login, logout, dev-login) las deja pasar el middleware `auth`.
export const authRoutes = new Hono<AppEnv>()
  .post('/login', zValidator('json', loginSchema), async (c) => {
    const { token, user } = await service.login(c.get('db'), c.req.valid('json'));
    fijarCookieSesion(c, token);
    return c.json({ user });
  })
  .post('/logout', async (c) => {
    await service.logout(c.get('db'), leerCookieSesion(c));
    borrarCookieSesion(c);
    return c.body(null, 204);
  })
  .post('/dev-login', zValidator('json', devLoginSchema), async (c) => {
    if (c.env.ENVIRONMENT !== 'development') {
      throw new AppError('NOT_FOUND', 'Ruta no encontrada', 404);
    }
    const { token, user } = await service.devLogin(c.get('db'), c.req.valid('json').email);
    fijarCookieSesion(c, token);
    return c.json({ user });
  })
  .post(
    '/cambiar-password',
    requireRole(...ROLES),
    zValidator('json', cambiarPasswordSchema),
    async (c) =>
      c.json(
        await service.cambiarPassword(
          c.get('db'),
          c.get('user'),
          c.get('sesionId'),
          c.req.valid('json'),
        ),
      ),
  );
