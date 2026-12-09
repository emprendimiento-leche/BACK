import { auditoria, usuarios } from '@leche/db';
import { and, desc, eq, lt, type SQL } from 'drizzle-orm';
import type { Db } from '../../env.ts';

export function listar(
  db: Db,
  f: { entidad?: string | undefined; cursor?: number | undefined; limit: number },
) {
  const where: (SQL | undefined)[] = [];
  if (f.entidad) where.push(eq(auditoria.entidad, f.entidad));
  if (f.cursor) where.push(lt(auditoria.id, f.cursor));
  return db
    .select({
      id: auditoria.id,
      entidad: auditoria.entidad,
      entidadId: auditoria.entidadId,
      accion: auditoria.accion,
      datos: auditoria.datos,
      usuarioId: auditoria.usuarioId,
      usuarioNombre: usuarios.nombre,
      createdAt: auditoria.createdAt,
    })
    .from(auditoria)
    .innerJoin(usuarios, eq(usuarios.id, auditoria.usuarioId))
    .where(and(...where))
    .orderBy(desc(auditoria.id))
    .limit(f.limit + 1);
}
