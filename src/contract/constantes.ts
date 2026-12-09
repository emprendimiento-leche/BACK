// Se re-declaran aquí (y no se importan de @leche/db) para que el contrato
// no arrastre Drizzle al navegador. Una prueba verifica que coinciden.
export const ROLES = ['admin', 'ventas', 'bodega'] as const;
export const UNIDADES = ['litro', 'unidad'] as const;
export const ESTADOS_COMPRA = ['registrada', 'anulada'] as const;
export const ESTADOS_LOTE = ['vigente', 'por_vencer', 'vencido'] as const;
export const ESTADOS_PAGO = ['pendiente', 'parcial', 'pagado'] as const;
export const TIPOS_DOCUMENTO = ['DNI', 'RUC', 'CE'] as const;
export const DIAS_POR_VENCER = 3;
export type EstadoCompra = (typeof ESTADOS_COMPRA)[number];
export type EstadoLote = (typeof ESTADOS_LOTE)[number];
export type EstadoPago = (typeof ESTADOS_PAGO)[number];
export type TipoDocumento = (typeof TIPOS_DOCUMENTO)[number];
export type Rol = (typeof ROLES)[number];
export type Unidad = (typeof UNIDADES)[number];

/** Presentación de cada unidad. Las cantidades se guardan siempre en milésimas. */
export const UNIDAD_INFO: Record<
  Unidad,
  { label: string; abrev: string; permiteFraccion: boolean }
> = {
  litro: { label: 'Litro', abrev: 'L', permiteFraccion: true },
  unidad: { label: 'Unidad', abrev: 'u', permiteFraccion: false },
};
