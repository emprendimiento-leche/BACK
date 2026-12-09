import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';

const PARES: [string, string][] = [
  ['á', 'a'],
  ['é', 'e'],
  ['í', 'i'],
  ['ó', 'o'],
  ['ú', 'u'],
  ['ü', 'u'],
  ['ñ', 'n'],
  ['Á', 'a'],
  ['É', 'e'],
  ['Í', 'i'],
  ['Ó', 'o'],
  ['Ú', 'u'],
  ['Ü', 'u'],
  ['Ñ', 'n'],
];

/**
 * Columna en minúsculas y sin tildes/ñ para comparar. `lower()` de SQLite solo baja
 * ASCII, así que las mayúsculas acentuadas se reemplazan explícitamente.
 */
export function sinTildes(col: SQLWrapper): SQL {
  return PARES.reduce<SQL>((acc, [de, a]) => sql`replace(${acc}, ${de}, ${a})`, sql`lower(${col})`);
}

/** Misma normalización en TS (NFD sin diacríticos + minúsculas); ñ también pasa a n. */
export function normalizarBusqueda(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}
