import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../env.ts';
import { AppError } from '../lib/errors.ts';

const METODOS_SEGUROS = new Set(['GET', 'HEAD', 'OPTIONS']);

function host(url: string): string | null {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/**
 * Defensa extra a `SameSite=Strict`: en métodos que modifican, si el navegador envía `Origin`
 * debe ser el mismo host. FRONT reenvía la petición original por Service Binding, así que coincide.
 */
export const csrf = createMiddleware<AppEnv>(async (c, next) => {
  const origin = c.req.header('Origin');
  if (origin !== undefined && !METODOS_SEGUROS.has(c.req.method)) {
    if (host(origin) !== host(c.req.url)) {
      throw new AppError('FORBIDDEN', 'Origen no permitido', 403);
    }
  }
  await next();
});
