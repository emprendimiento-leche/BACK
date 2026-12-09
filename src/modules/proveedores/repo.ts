import { proveedores } from '@leche/db';
import { and, asc, eq, gt, type SQL } from 'drizzle-orm';
import type { Db } from '../../env.ts';
import { buscar } from '../../lib/page.ts';

export type Nuevo = typeof proveedores.$inferInsert;
export type Cambios = Partial<Omit<Nuevo, 'id'>>;

export function listar(
  db: Db,
  f: {
    q?: string | undefined;
    activo?: boolean | undefined;
    cursor?: number | undefined;
    limit: number;
  },
) {
  const where: (SQL | undefined)[] = [
    buscar(f.q, [proveedores.nombre, proveedores.contacto], [proveedores.documento]),
  ];
  if (f.activo !== undefined) where.push(eq(proveedores.activo, f.activo));
  if (f.cursor) where.push(gt(proveedores.id, f.cursor));
  return db
    .select()
    .from(proveedores)
    .where(and(...where))
    .orderBy(asc(proveedores.id))
    .limit(f.limit + 1);
}

export const obtener = (db: Db, id: number) =>
  db.select().from(proveedores).where(eq(proveedores.id, id)).limit(1);

export const crear = (db: Db, nuevo: Nuevo) => db.insert(proveedores).values(nuevo).returning();

export const actualizar = (db: Db, id: number, cambios: Cambios) =>
  db
    .update(proveedores)
    .set({ ...cambios, updatedAt: new Date().toISOString() })
    .where(eq(proveedores.id, id))
    .returning();
