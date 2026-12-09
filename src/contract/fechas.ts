// Fechas de negocio: YYYY-MM-DD en el día de Lima (UTC-5, sin horario de verano).
const OFFSET_LIMA_MS = -5 * 3_600_000;
const DIA_MS = 86_400_000;

export const FECHA_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function hoyLima(now: Date = new Date()): string {
  return new Date(now.getTime() + OFFSET_LIMA_MS).toISOString().slice(0, 10);
}

/** Suma (o resta) días a una fecha YYYY-MM-DD. */
export function sumarDias(fecha: string, n: number): string {
  return new Date(Date.parse(`${fecha}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);
}

/** Días enteros desde `desde` hasta `hasta` (negativo si `hasta` es anterior). */
export function diasEntre(desde: string, hasta: string): number {
  return Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / DIA_MS);
}

/** Formato correcto y fecha real (rechaza 2026-02-30). */
export function esFechaValida(fecha: string): boolean {
  if (!FECHA_REGEX.test(fecha)) return false;
  const d = new Date(`${fecha}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === fecha;
}
