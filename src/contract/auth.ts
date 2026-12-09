// Login propio (PLAN 2.1): esquemas compartidos con FRONT.
import { z } from 'zod';

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

const email = z.string().trim().toLowerCase().pipe(z.email('Correo inválido').max(200));

/** Contraseña nueva o temporal: la regla de largo vive en un solo lugar. */
export const passwordNueva = z
  .string()
  .min(PASSWORD_MIN, `Mínimo ${PASSWORD_MIN} caracteres`)
  .max(PASSWORD_MAX, `Máximo ${PASSWORD_MAX} caracteres`);

export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Requerido').max(PASSWORD_MAX),
});

export const cambiarPasswordSchema = z.object({
  actual: z.string().min(1, 'Requerido').max(PASSWORD_MAX),
  nueva: passwordNueva,
});

/** Solo existe con ENVIRONMENT=development. */
export const devLoginSchema = z.object({ email });

export type LoginInput = z.output<typeof loginSchema>;
export type CambiarPasswordInput = z.output<typeof cambiarPasswordSchema>;
export type DevLoginInput = z.output<typeof devLoginSchema>;
