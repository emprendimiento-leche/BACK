import { createMiddleware } from 'hono/factory';
import type { Rol } from '../contract/index.ts';
import type { AppEnv } from '../env.ts';
import { AppError } from '../lib/errors.ts';

export const requireRole = (...roles: Rol[]) =>
  createMiddleware<AppEnv>(async (c, next) => {
    if (!roles.includes(c.get('user').rol)) {
      throw new AppError('FORBIDDEN', 'No tienes permiso para esta acción', 403);
    }
    await next();
  });
