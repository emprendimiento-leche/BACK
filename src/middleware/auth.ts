import { usuarios } from '@leche/db';
import { eq } from 'drizzle-orm';
import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../env.ts';
import { AppError } from '../lib/errors.ts';
import { leerCookieSesion, sha256Hex } from '../lib/session.ts';
import * as authRepo from '../modules/auth/repo.ts';

const PUBLICAS = '/api/v1/public/';
const AUTH = '/api/v1/auth/';
// Única ruta de /auth que sí exige sesión.
const AUTH_CON_SESION = '/api/v1/auth/cambiar-password';
const ME = '/api/v1/me';

const noAutenticado = () => new AppError('UNAUTHORIZED', 'Inicia sesión', 401);

/** Identifica al usuario por la cookie de sesión y lo carga desde `usuarios` en cada petición. */
export const auth = createMiddleware<AppEnv>(async (c, next) => {
  const ruta = c.req.path;
  // Sin sesión: seguimiento público y login/logout/dev-login; tampoco se mira X-Dev-User.
  if (ruta.startsWith(PUBLICAS)) return next();
  if (ruta.startsWith(AUTH) && ruta !== AUTH_CON_SESION) return next();

  const db = c.get('db');
  const token = leerCookieSesion(c);
  if (token) {
    const s = await authRepo.sesionVigente(db, await sha256Hex(token), new Date().toISOString());
    if (!s) throw noAutenticado();
    const { sesionId, ...user } = s;
    c.set('user', user);
    c.set('sesionId', sesionId);
  } else {
    // Solo en local: permite probar roles con X-Dev-User (lo usan las pruebas).
    const email = c.env.ENVIRONMENT === 'development' ? c.req.header('X-Dev-User') : undefined;
    if (!email) throw noAutenticado();
    const [u] = await db
      .select()
      .from(usuarios)
      .where(eq(usuarios.email, email.trim().toLowerCase()))
      .limit(1);
    if (!u?.activo) throw noAutenticado();
    c.set('user', {
      id: u.id,
      email: u.email,
      nombre: u.nombre,
      rol: u.rol,
      debeCambiarPassword: u.debeCambiarPassword,
    });
    c.set('sesionId', null);
  }

  // Con contraseña temporal solo se puede consultar /me y cambiarla.
  const libre = ruta === AUTH_CON_SESION || (ruta === ME && c.req.method === 'GET');
  if (c.get('user').debeCambiarPassword && !libre) {
    throw new AppError('PASSWORD_CHANGE_REQUIRED', 'Debes cambiar tu contraseña', 403);
  }
  await next();
});
