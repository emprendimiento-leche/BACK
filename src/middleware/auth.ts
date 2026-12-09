import { usuarios } from '@leche/db';
import { eq } from 'drizzle-orm';
import { createMiddleware } from 'hono/factory';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { AppEnv } from '../env.ts';
import { AppError } from '../lib/errors.ts';

const RUTAS_PUBLICAS = '/api/v1/public/';

const jwksPorDominio = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function jwks(dominio: string) {
  let set = jwksPorDominio.get(dominio);
  if (!set) {
    set = createRemoteJWKSet(new URL(`https://${dominio}/cdn-cgi/access/certs`));
    jwksPorDominio.set(dominio, set);
  }
  return set;
}

async function emailDeAccess(token: string, dominio: string, aud: string): Promise<string> {
  if (!dominio || !aud) throw new AppError('UNAUTHORIZED', 'Autenticación no configurada', 401);
  try {
    const { payload } = await jwtVerify(token, jwks(dominio), {
      audience: aud,
      issuer: `https://${dominio}`,
    });
    if (typeof payload.email !== 'string') throw new Error('sin email');
    return payload.email;
  } catch {
    throw new AppError('UNAUTHORIZED', 'Credenciales inválidas', 401);
  }
}

/** Identifica al usuario (Cloudflare Access) y lo carga desde la tabla `usuarios`. */
export const auth = createMiddleware<AppEnv>(async (c, next) => {
  // Rutas públicas (seguimiento): sin credenciales, tampoco en desarrollo.
  if (c.req.path.startsWith(RUTAS_PUBLICAS)) return next();
  const token = c.req.header('Cf-Access-Jwt-Assertion');
  let email: string | undefined;
  if (token) {
    email = await emailDeAccess(token, c.env.ACCESS_TEAM_DOMAIN, c.env.ACCESS_AUD);
  } else if (c.env.ENVIRONMENT === 'development') {
    // Solo en local: permite probar roles con X-Dev-User.
    email = c.req.header('X-Dev-User') || c.env.DEV_USER_EMAIL;
  }
  if (!email) throw new AppError('UNAUTHORIZED', 'Se requiere autenticación', 401);

  const [u] = await c
    .get('db')
    .select()
    .from(usuarios)
    .where(eq(usuarios.email, email.trim().toLowerCase()))
    .limit(1);
  if (!u?.activo) throw new AppError('FORBIDDEN', 'Usuario sin acceso', 403);

  c.set('user', { id: u.id, email: u.email, nombre: u.nombre, rol: u.rol });
  await next();
});
