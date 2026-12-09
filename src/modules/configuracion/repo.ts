import { auditoria, configuracion } from '@leche/db';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../../env.ts';
import { marcaUnica } from '../../lib/marca.ts';

export const listar = (db: Db) => db.select().from(configuracion);

export const obtener = (db: Db, clave: string) =>
  db.select().from(configuracion).where(eq(configuracion.clave, clave)).limit(1);

/** Upsert de las claves + auditoría en un mismo batch (`datos` ya serializable). */
export function guardar(db: Db, valores: Record<string, string>, datos: unknown, actorId: number) {
  const ts = marcaUnica();
  const filas = Object.entries(valores).map(([clave, valor]) => ({
    clave,
    valor,
    updatedAt: ts,
  }));
  const upsert = db
    .insert(configuracion)
    .values(filas)
    .onConflictDoUpdate({
      target: configuracion.clave,
      set: { valor: sql`excluded.valor`, updatedAt: ts },
    });
  const audit = db.insert(auditoria).values({
    entidad: 'configuracion',
    entidadId: null,
    accion: 'actualizar',
    datos: JSON.stringify(datos),
    usuarioId: actorId,
  });
  return db.batch([upsert, audit]);
}
