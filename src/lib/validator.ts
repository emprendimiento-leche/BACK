import { zValidator as baseValidator } from '@hono/zod-validator';
import type { ValidationTargets } from 'hono';
import type { ZodType } from 'zod';
import { AppError } from './errors.ts';

/** zValidator que responde 400 VALIDATION_ERROR con el formato común. */
export const zValidator = <T extends ZodType, Target extends keyof ValidationTargets>(
  target: Target,
  schema: T,
) =>
  baseValidator(target, schema, (result) => {
    if (!result.success) {
      throw new AppError('VALIDATION_ERROR', 'Datos inválidos', 400, result.error.issues);
    }
  });
