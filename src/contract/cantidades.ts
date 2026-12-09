import { UNIDAD_INFO, type Unidad } from './constantes.ts';

/** Todas las cantidades son enteros en milésimas: 1 L = 1000, 1 unidad = 1000. */
export const MILESIMAS = 1000;

const ENTERO = /^\d+$/;
const DECIMAL = /^\d+(\.\d{1,3})?$/;

/**
 * Convierte texto del usuario a milésimas. Acepta coma o punto; hasta 3 decimales
 * en litros y ninguno en unidades. Devuelve `null` si no es válido o es 0.
 */
export function parseCantidad(texto: string, unidad: Unidad): number | null {
  const t = texto.trim().replace(',', '.');
  if (!(UNIDAD_INFO[unidad].permiteFraccion ? DECIMAL : ENTERO).test(t)) return null;
  const [entera = '0', decimales = ''] = t.split('.');
  const milesimas = Number(entera) * MILESIMAS + Number(decimales.padEnd(3, '0'));
  return Number.isSafeInteger(milesimas) && milesimas > 0 ? milesimas : null;
}

/** Entero > 0; en unidades, además múltiplo de 1000. */
export function esCantidadValida(milesimas: number, unidad: Unidad): boolean {
  if (!Number.isSafeInteger(milesimas) || milesimas <= 0) return false;
  return UNIDAD_INFO[unidad].permiteFraccion || milesimas % MILESIMAS === 0;
}

/** "1.5 L" / "3 u" (locale es-PE; admite signo). */
export function formatCantidad(milesimas: number, unidad: Unidad): string {
  const n = (milesimas / MILESIMAS).toLocaleString('es-PE', { maximumFractionDigits: 3 });
  return `${n} ${UNIDAD_INFO[unidad].abrev}`;
}

/** Importe en céntimos: precio (céntimos por unidad) × cantidad (milésimas). */
export const importe = (precioCentimos: number, cantidadMilesimas: number): number =>
  Math.round((precioCentimos * cantidadMilesimas) / MILESIMAS);
