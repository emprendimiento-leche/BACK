import { z } from 'zod';
import { UNIDADES } from './constantes.ts';

const texto = (max = 200) => z.string().trim().min(1, 'Requerido').max(max);
const textoOpcional = (max = 200) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullish();
const entero = z.number().int('Debe ser entero').min(0, 'No puede ser negativo');

export const categoriaInput = z.object({ nombre: texto(100) });
export const categoriaUpdate = categoriaInput.partial().extend({ activo: z.boolean().optional() });

const productoBase = z.object({
  sku: texto(50),
  codigoBarras: textoOpcional(50),
  nombre: texto(200),
  categoriaId: z.number().int().positive().nullish(),
  unidad: z.enum(UNIDADES),
  stockMinimo: entero,
  perecible: z.boolean(),
});

export const productoCreate = productoBase.extend({
  precioVenta: entero, // céntimos de sol
  stockMinimo: entero.default(0),
  perecible: z.boolean().default(true),
});

// Sin precio: el precio solo cambia por PUT /productos/:id/precio (deja historial).
// Se parte de la base sin defaults para que un PATCH no reinicie campos omitidos.
export const productoUpdate = productoBase
  .partial()
  .extend({ activo: z.boolean().optional() })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'Indica al menos un campo',
  });

export const precioUpdate = z.object({ precioVenta: entero });

const ruc = z
  .string()
  .trim()
  .regex(/^\d{11}$/, 'El RUC debe tener 11 dígitos')
  .nullish();

export const proveedorInput = z.object({
  documento: ruc,
  nombre: texto(200),
  contacto: textoOpcional(200),
  telefono: textoOpcional(30),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email('Email inválido'))
    .or(z.literal('').transform(() => null))
    .nullish(),
  notas: textoOpcional(1000),
});
export const proveedorUpdate = proveedorInput
  .partial()
  .extend({ activo: z.boolean().optional() })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'Indica al menos un campo',
  });

export const listQuery = z.object({
  q: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.coerce.number().int().positive().optional(),
  activo: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export const productoListQuery = listQuery.extend({
  categoriaId: z.coerce.number().int().positive().optional(),
});

export type CategoriaInput = z.input<typeof categoriaInput>;
export type CategoriaUpdate = z.input<typeof categoriaUpdate>;
export type ProductoCreate = z.input<typeof productoCreate>;
export type ProductoUpdate = z.input<typeof productoUpdate>;
export type PrecioUpdate = z.input<typeof precioUpdate>;
export type ProveedorInput = z.input<typeof proveedorInput>;
export type ProveedorUpdate = z.input<typeof proveedorUpdate>;
export type ListQuery = z.input<typeof listQuery>;
export type Page<T> = { items: T[]; nextCursor: number | null };
