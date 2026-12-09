import { or, type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import type { Page } from '../contract/index.ts';

/** Búsqueda parcial (LIKE) sobre varias columnas; escapa % y _. */
export function buscar(q: string | undefined, cols: SQLWrapper[]): SQL | undefined {
  if (!q) return undefined;
  const patron = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  return or(...cols.map((c) => sql`${c} LIKE ${patron} ESCAPE '\\'`));
}

/** Se piden limit+1 filas para saber si hay otra página. */
export function paginar<T extends { id: number }>(rows: T[], limit: number): Page<T> {
  const items = rows.slice(0, limit);
  const ultimo = items[items.length - 1];
  return { items, nextCursor: rows.length > limit && ultimo ? ultimo.id : null };
}
