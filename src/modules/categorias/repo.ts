import { categorias } from '@leche/db';
import { and, asc, eq, gt, type SQL } from 'drizzle-orm';
import type { Db } from '../../env.ts';
import { buscar } from '../../lib/page.ts';

export type Cambios = Partial<typeof categorias.$inferInsert>;

export function listar(
  db: Db,
  f: {
    q?: string | undefined;
    activo?: boolean | undefined;
    cursor?: number | undefined;
    limit: number;
  },
) {
  const where: (SQL | undefined)[] = [buscar(f.q, [categorias.nombre])];
  if (f.activo !== undefined) where.push(eq(categorias.activo, f.activo));
  if (f.cursor) where.push(gt(categorias.id, f.cursor));
  return db
    .select()
    .from(categorias)
    .where(and(...where))
    .orderBy(asc(categorias.id))
    .limit(f.limit + 1);
}

export const crear = (db: Db, nombre: string) =>
  db.insert(categorias).values({ nombre }).returning();

export const obtener = (db: Db, id: number) =>
  db.select().from(categorias).where(eq(categorias.id, id)).limit(1);

export const actualizar = (db: Db, id: number, cambios: Cambios) =>
  db
    .update(categorias)
    .set({ ...cambios, updatedAt: new Date().toISOString() })
    .where(eq(categorias.id, id))
    .returning();
