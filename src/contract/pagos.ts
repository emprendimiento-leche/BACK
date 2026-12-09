// Pagos y devoluciones (compartido con FRONT). Montos en céntimos de sol.
import type { EstadoPago } from './constantes.ts';

export const TIPOS_PAGO = ['pago', 'devolucion'] as const;
export const METODOS_PAGO = [
  'efectivo',
  'yape',
  'plin',
  'transferencia',
  'tarjeta',
  'otro',
] as const;
export type TipoPago = (typeof TIPOS_PAGO)[number];
export type MetodoPago = (typeof METODOS_PAGO)[number];

export const METODO_PAGO_LABEL: Record<MetodoPago, string> = {
  efectivo: 'Efectivo',
  yape: 'Yape',
  plin: 'Plin',
  transferencia: 'Transferencia',
  tarjeta: 'Tarjeta',
  otro: 'Otro',
};

/**
 * Estado de pago derivado. Debe coincidir con el CHECK `pedidos_estado_pago_coherente_check`:
 * pendiente ⇔ pagado 0; parcial ⇔ 0 < pagado < total; pagado ⇔ pagado = total > 0.
 */
export function estadoPago(total: number, pagado: number): EstadoPago {
  if (pagado <= 0) return 'pendiente';
  return pagado >= total ? 'pagado' : 'parcial';
}

/** Lo que falta por cobrar (nunca negativo). */
export const saldo = (total: number, pagado: number): number => Math.max(total - pagado, 0);

/** Vuelto a entregar: lo recibido menos lo que se paga (nunca negativo). */
export const vuelto = (recibido: number, aPagar: number): number => Math.max(recibido - aPagar, 0);
