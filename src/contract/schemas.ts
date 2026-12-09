import { z } from 'zod';
import { MILESIMAS } from './cantidades.ts';
import {
  ESTADOS_COMPRA,
  ESTADOS_LOTE,
  ESTADOS_PAGO,
  TIPOS_DOCUMENTO,
  UNIDAD_INFO,
  UNIDADES,
  type Unidad,
} from './constantes.ts';
import { esFechaValida } from './fechas.ts';
import { METODOS_PAGO, TIPOS_PAGO } from './pagos.ts';
import { ESTADOS_PEDIDO } from './pedido-estados.ts';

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
  // Sin default: lo resuelve el servicio con la configuración (`dias_por_vencer`).
  dias: z.coerce.number().int().min(0).max(365).optional(),
  conStock: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
});

/** "Por pedir": `hasta` limita a pedidos con fecha_compromiso <= hasta (o sin fecha). */
export const porPedirQuery = z.object({ hasta: fecha.optional() });

export const stockQuery = z.object({
  incluirInactivos: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // Sin default: lo resuelve el servicio con la configuración (`dias_por_vencer`).
  dias: z.coerce.number().int().min(0).max(365).optional(),
});

export const kardexQuery = z.object({ limit: limitQuery, cursor: cursorQuery });

// ---- Fase 3: clientes y pedidos ----

const FORMATO_DOCUMENTO = {
  DNI: { regex: /^\d{8}$/, msg: 'El DNI debe tener 8 dígitos' },
  RUC: { regex: /^\d{11}$/, msg: 'El RUC debe tener 11 dígitos' },
  CE: { regex: /^[A-Za-z0-9]{9,12}$/, msg: 'El CE debe tener de 9 a 12 caracteres alfanuméricos' },
} as const;

export const direccionInput = z.object({
  direccion: texto(300),
  distrito: textoOpcional(100),
  referencia: textoOpcional(300),
});
export const direccionUpdate = direccionInput
  .partial()
  .extend({ principal: z.literal(true).optional(), activo: z.boolean().optional() })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'Indica al menos un campo',
  });

const clienteBase = z.object({
  nombre: texto(200),
  telefono: textoOpcional(30),
  documentoTipo: z.enum(TIPOS_DOCUMENTO).nullish(),
  documento: z
    .string()
    .trim()
    .transform((v) => (v === '' ? null : v))
    .nullish(),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email('Email inválido'))
    .or(z.literal('').transform(() => null))
    .nullish(),
  notas: textoOpcional(1000),
});

/** Tipo y número van juntos (o ambos ausentes) y el número respeta el formato del tipo. */
function validarDocumento(
  v: { documentoTipo?: 'DNI' | 'RUC' | 'CE' | null; documento?: string | null },
  ctx: z.RefinementCtx,
) {
  const sinTipo = v.documentoTipo === undefined || v.documentoTipo === null;
  const sinDoc = v.documento === undefined || v.documento === null;
  if (sinTipo !== sinDoc) {
    ctx.addIssue({
      code: 'custom',
      path: [sinTipo ? 'documentoTipo' : 'documento'],
      message: 'Indica el tipo y el número de documento',
    });
    return;
  }
  if (!sinTipo && !sinDoc) {
    const f = FORMATO_DOCUMENTO[v.documentoTipo as keyof typeof FORMATO_DOCUMENTO];
    if (!f.regex.test(v.documento as string)) {
      ctx.addIssue({ code: 'custom', path: ['documento'], message: f.msg });
    }
  }
}

export const clienteCreate = clienteBase
  .extend({ direccion: direccionInput.optional() })
  .superRefine(validarDocumento);

export const clienteUpdate = clienteBase
  .partial()
  .extend({ activo: z.boolean().optional() })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'Indica al menos un campo',
  })
  .superRefine(validarDocumento);

export const clientesQuery = listQuery;

export const TIPOS_PEDIDO_CREABLES = ['despacho', 'retiro'] as const;

export const pedidoItemInput = z.object({
  productoId: idPositivo,
  cantidad: cantidadPositiva, // milésimas
  descuento: entero.optional(), // céntimos
});

export const pedidoCreate = z
  .object({
    tipoEntrega: z.enum(TIPOS_PEDIDO_CREABLES),
    clienteId: idPositivo,
    direccionId: idPositivo.optional(),
    direccionTexto: texto(400).optional(),
    guardarDireccion: z.boolean().optional(),
    fechaCompromiso: fecha.optional(),
    items: z.array(pedidoItemInput).min(1, 'Agrega al menos un item').max(30, 'Máximo 30 items'),
    descuento: entero.optional(),
    costoEnvio: entero.optional(),
    notas: textoOpcional(1000),
  })
  .superRefine((v, ctx) => {
    if (v.tipoEntrega === 'despacho' && v.direccionId === undefined && !v.direccionTexto) {
      ctx.addIssue({
        code: 'custom',
        path: ['direccionId'],
        message: 'El despacho requiere una dirección',
      });
    }
    if (v.tipoEntrega === 'retiro' && v.costoEnvio) {
      ctx.addIssue({
        code: 'custom',
        path: ['costoEnvio'],
        message: 'El retiro no tiene costo de envío',
      });
    }
  });

export const pedidoUpdate = pedidoCreate;

export const cambioEstadoInput = z.object({
  estado: z.enum(ESTADOS_PEDIDO),
  nota: z.string().trim().min(1).max(300).optional(),
});

export const pedidosQuery = z.object({
  limit: limitQuery,
  cursor: cursorQuery,
  estado: z
    .string()
    .transform((v) =>
      v
        .split(',')
        .map((e) => e.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.enum(ESTADOS_PEDIDO)).min(1))
    .optional(),
  estadoPago: z
    .string()
    .transform((v) =>
      v
        .split(',')
        .map((e) => e.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.enum(ESTADOS_PAGO)).min(1))
    .optional(),
  tipo: z.enum(['despacho', 'retiro', 'mostrador']).optional(),
  clienteId: idQuery.optional(),
  desde: fechaQuery.optional(),
  hasta: fechaQuery.optional(),
  q: z.string().trim().min(1).optional(),
});

// ---- Fase 4: pagos y venta de mostrador ----

const montoPositivo = z.number().int('Debe ser entero').positive('Debe ser mayor a 0');
const pagoBase = {
  metodo: z.enum(METODOS_PAGO),
  monto: montoPositivo, // céntimos
  referencia: textoOpcional(100),
};

export const pagoCreate = z.object({ tipo: z.enum(TIPOS_PAGO), ...pagoBase });
export const pagoAnular = z.object({ motivo: motivo(5) });

export const ventaMostradorCreate = z.object({
  clienteId: idPositivo.optional(),
  items: z.array(pedidoItemInput).min(1, 'Agrega al menos un item').max(30, 'Máximo 30 items'),
  descuento: entero.optional(),
  notas: textoOpcional(1000),
  pagos: z.array(z.object(pagoBase)).max(5, 'Máximo 5 pagos').optional(),
});

export type PagoCreate = z.input<typeof pagoCreate>;
export type PagoAnular = z.input<typeof pagoAnular>;
export type VentaMostradorCreate = z.input<typeof ventaMostradorCreate>;

export type DireccionInput = z.input<typeof direccionInput>;
export type DireccionUpdate = z.input<typeof direccionUpdate>;
export type ClienteCreate = z.input<typeof clienteCreate>;
export type ClienteUpdate = z.input<typeof clienteUpdate>;
export type ClientesQuery = z.output<typeof clientesQuery>;
export type PedidoCreate = z.input<typeof pedidoCreate>;
export type PedidoUpdate = z.input<typeof pedidoUpdate>;
export type CambioEstadoInput = z.input<typeof cambioEstadoInput>;
export type PedidosQuery = z.output<typeof pedidosQuery>;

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
export type PorPedirQuery = z.output<typeof porPedirQuery>;
/** Fila de "Por pedir": cantidades en milésimas. */
export type PorPedirFila = {
  productoId: number;
  sku: string;
  nombre: string;
  unidad: 'litro' | 'unidad';
  encargado: number;
  /** Vendido sin lote (ya entregado), pendiente de cubrir con una compra. */
  porRegularizar: number;
  disponible: number;
  faltante: number;
  pedidos: number;
};
export type StockQuery = z.output<typeof stockQuery>;
export type KardexQuery = z.output<typeof kardexQuery>;
export type Page<T> = { items: T[]; nextCursor: number | null };
