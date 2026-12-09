import { z } from 'zod';
import { MILESIMAS } from './cantidades.ts';
import {
  DIAS_POR_VENCER,
  ESTADOS_COMPRA,
  ESTADOS_LOTE,
  UNIDAD_INFO,
  UNIDADES,
  type Unidad,
} from './constantes.ts';
import { esFechaValida } from './fechas.ts';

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

/** El stock mínimo (milésimas) debe ser coherente con la unidad: en `unidad`, múltiplo de 1000. */
export const stockMinimoCoherente = (stockMinimo: number, unidad: Unidad) =>
  UNIDAD_INFO[unidad].permiteFraccion || stockMinimo % MILESIMAS === 0;

const MSG_STOCK_MINIMO = 'Esta unidad solo admite cantidades enteras (múltiplos de 1000)';

export const productoCreate = productoBase
  .extend({
    precioVenta: entero, // céntimos de sol
    stockMinimo: entero.default(0), // milésimas
    perecible: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if (!stockMinimoCoherente(v.stockMinimo, v.unidad)) {
      ctx.addIssue({ code: 'custom', path: ['stockMinimo'], message: MSG_STOCK_MINIMO });
    }
  });

// Sin precio: el precio solo cambia por PUT /productos/:id/precio (deja historial).
// Se parte de la base sin defaults para que un PATCH no reinicie campos omitidos.
export const productoUpdate = productoBase
  .partial()
  .extend({ activo: z.boolean().optional() })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'Indica al menos un campo',
  })
  .superRefine((v, ctx) => {
    // Si solo llega stockMinimo, el servicio lo valida contra la unidad guardada.
    if (
      v.stockMinimo !== undefined &&
      v.unidad !== undefined &&
      !stockMinimoCoherente(v.stockMinimo, v.unidad)
    ) {
      ctx.addIssue({ code: 'custom', path: ['stockMinimo'], message: MSG_STOCK_MINIMO });
    }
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

// ---- Fase 2: compras e inventario ----

const fecha = z.string().refine(esFechaValida, 'Fecha inválida (YYYY-MM-DD)');
const idPositivo = z.number().int().positive();
const cantidadPositiva = z.number().int('Debe ser entero').positive('Debe ser mayor a 0');
const motivo = (min: number) => z.string().trim().min(min, `Mínimo ${min} caracteres`).max(300);
const idQuery = z.coerce.number().int().positive();
const fechaQuery = z.string().refine(esFechaValida, 'Fecha inválida (YYYY-MM-DD)');

export const compraItemInput = z.object({
  productoId: idPositivo,
  cantidad: cantidadPositiva, // milésimas
  costoUnitario: entero, // céntimos por litro o unidad
  codigoLote: texto(50).optional(),
  fechaVencimiento: fecha.optional(),
});

export const compraCreate = z.object({
  proveedorId: idPositivo,
  fecha,
  numeroDocumento: textoOpcional(50),
  notas: textoOpcional(1000),
  items: z.array(compraItemInput).min(1, 'Agrega al menos un item').max(50, 'Máximo 50 items'),
});

export const compraAnular = z.object({ motivo: motivo(5) });

export const mermaCreate = z.object({
  loteId: idPositivo,
  cantidad: cantidadPositiva,
  motivo: motivo(3),
});

export const ajusteCreate = z
  .object({
    productoId: idPositivo,
    cantidad: z
      .number()
      .int('Debe ser entero')
      .refine((n) => n !== 0, 'No puede ser 0'), // con signo
    motivo: motivo(5),
    loteId: idPositivo.optional(),
    costoUnitario: entero.optional(),
    fechaVencimiento: fecha.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.cantidad < 0 && v.loteId === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['loteId'],
        message: 'Un ajuste negativo requiere el lote',
      });
    }
    if (v.cantidad > 0 && v.loteId === undefined && v.costoUnitario === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['costoUnitario'],
        message: 'Un ajuste positivo sin lote requiere el costo unitario',
      });
    }
  });

const cursorQuery = z.coerce.number().int().positive().optional();
const limitQuery = z.coerce.number().int().min(1).max(100).default(20);

export const compraListQuery = z.object({
  limit: limitQuery,
  cursor: cursorQuery,
  proveedorId: idQuery.optional(),
  estado: z.enum(ESTADOS_COMPRA).optional(),
  desde: fechaQuery.optional(),
  hasta: fechaQuery.optional(),
});

export const loteListQuery = z.object({
  productoId: idQuery.optional(),
  estado: z.enum(ESTADOS_LOTE).optional(),
  dias: z.coerce.number().int().min(0).max(365).default(DIAS_POR_VENCER),
  conStock: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
});

export const stockQuery = z.object({
  incluirInactivos: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  dias: z.coerce.number().int().min(0).max(365).default(DIAS_POR_VENCER),
});

export const kardexQuery = z.object({ limit: limitQuery, cursor: cursorQuery });

export type CategoriaInput = z.input<typeof categoriaInput>;
export type CategoriaUpdate = z.input<typeof categoriaUpdate>;
export type ProductoCreate = z.input<typeof productoCreate>;
export type ProductoUpdate = z.input<typeof productoUpdate>;
export type PrecioUpdate = z.input<typeof precioUpdate>;
export type ProveedorInput = z.input<typeof proveedorInput>;
export type ProveedorUpdate = z.input<typeof proveedorUpdate>;
export type ListQuery = z.input<typeof listQuery>;
export type CompraCreate = z.input<typeof compraCreate>;
export type CompraAnular = z.input<typeof compraAnular>;
export type MermaCreate = z.input<typeof mermaCreate>;
export type AjusteCreate = z.input<typeof ajusteCreate>;
export type CompraListQuery = z.output<typeof compraListQuery>;
export type LoteListQuery = z.output<typeof loteListQuery>;
export type StockQuery = z.output<typeof stockQuery>;
export type KardexQuery = z.output<typeof kardexQuery>;
export type Page<T> = { items: T[]; nextCursor: number | null };
