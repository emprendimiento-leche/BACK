// Administración: usuarios, configuración y auditoría (compartido con FRONT).
import { z } from 'zod';
import { passwordNueva } from './auth.ts';
import { ROLES } from './constantes.ts';
import { CLAVES_PLANTILLA, type ClavePlantilla } from './whatsapp.ts';

export const ENTIDADES_AUDITORIA = ['usuario', 'configuracion'] as const;

const email = z.string().trim().toLowerCase().pipe(z.email('Correo inválido').max(200));
const nombre = z.string().trim().min(1, 'Requerido').max(100);

export const usuarioCreate = z.object({
  email,
  nombre,
  rol: z.enum(ROLES),
  passwordTemporal: passwordNueva,
});
export const restablecerPasswordSchema = z.object({ passwordTemporal: passwordNueva });
export const usuarioUpdate = z
  .object({ nombre, rol: z.enum(ROLES), activo: z.boolean() })
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'Indica al menos un campo',
  });

const plantilla = z.string().trim().max(500);

// `strictObject`: una clave desconocida da 400 en vez de guardarse en silencio.
export const configuracionUpdate = z.strictObject({
  nombre_negocio: z.string().trim().min(1, 'Requerido').max(100),
  telefono_negocio: z
    .string()
    .trim()
    .regex(/^\d{9}$/, 'Debe tener 9 dígitos')
    .or(z.literal(''))
    .optional(),
  direccion_negocio: z.string().trim().max(200).optional(),
  dias_por_vencer: z.coerce.number().int().min(1).max(30).optional(),
  ...(Object.fromEntries(CLAVES_PLANTILLA.map((k) => [k, plantilla.optional()])) as Record<
    ClavePlantilla,
    z.ZodOptional<typeof plantilla>
  >),
});

export const auditoriaQuery = z.object({
  entidad: z.enum(ENTIDADES_AUDITORIA).optional(),
  cursor: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type UsuarioCreate = z.output<typeof usuarioCreate>;
export type RestablecerPassword = z.output<typeof restablecerPasswordSchema>;
export type UsuarioUpdate = z.output<typeof usuarioUpdate>;
export type ConfiguracionUpdate = z.output<typeof configuracionUpdate>;
export type AuditoriaQuery = z.output<typeof auditoriaQuery>;
