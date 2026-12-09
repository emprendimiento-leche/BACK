import { or, type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import type { Page } from '../contract/index.ts';
import { normalizarBusqueda, sinTildes } from './sin-tildes.ts';

const escapar = (q: string) => `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

/**
 * Búsqueda parcial (LIKE); escapa % y _. `cols` son textos (nombre, contacto…) y se
 * comparan sin tildes ni mayúsculas; `colsLiteral` (teléfono, documento, códigos) se
 * comparan tal cual.
 */
export function buscar(
  q: string | undefined,
  cols: SQLWrapper[],
  colsLiteral: SQLWrapper[] = [],
): SQL | undefined {
  if (!q) return undefined;
  const texto = escapar(normalizarBusqueda(q));
  const literal = escapar(q);
  return or(
    ...cols.map((c) => sql`${sinTildes(c)} LIKE ${texto} ESCAPE '\\'`),
    ...colsLiteral.map((c) => sql`${c} LIKE ${literal} ESCAPE '\\'`),
  );
}

/** Se piden limit+1 filas para saber si hay otra página. */
export function paginar<T extends { id: number }>(rows: T[], limit: number): Page<T> {
  const items = rows.slice(0, limit);
  const ultimo = items[items.length - 1];
  return { items, nextCursor: rows.length > limit && ultimo ? ultimo.id : null };
}
