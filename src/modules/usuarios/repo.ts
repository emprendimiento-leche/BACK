import { auditoria, usuarios } from '@leche/db';
import { and, asc, eq, type SQL, sql } from 'drizzle-orm';
import type { Rol } from '../../contract/index.ts';
import type { Db } from '../../env.ts';
import { marcaUnica } from '../../lib/marca.ts';

export const listar = (db: Db) => db.select().from(usuarios).orderBy(asc(usuarios.id));

export const obtener = (db: Db, id: number) =>
  db.select().from(usuarios).where(eq(usuarios.id, id)).limit(1);

/** Alta + auditoría en un batch; un correo repetido falla con UNIQUE y revierte ambas. */
export function crear(db: Db, u: { email: string; nombre: string; rol: Rol }, actorId: number) {
  const ts = marcaUnica();
  const alta = db
    .insert(usuarios)
    .values({ ...u, createdAt: ts, updatedAt: ts })
    .returning({ id: usuarios.id });
  const audit = db.insert(auditoria).select(
    db
      .select({
        id: sql<number>`NULL`.as('id'),
        entidad: sql<string>`'usuario'`.as('entidad'),
        entidadId: sql<string>`CAST(${usuarios.id} AS TEXT)`.as('entidad_id'),
        accion: sql<string>`'crear'`.as('accion'),
        datos:
          sql<string>`${JSON.stringify({ despues: { nombre: u.nombre, rol: u.rol, activo: true } })}`.as(
            'datos',
          ),
        usuarioId: sql<number>`${actorId}`.as('usuario_id'),
        createdAt: sql<string>`${ts}`.as('created_at'),
      })
      .from(usuarios)
      .where(and(eq(usuarios.email, u.email), eq(usuarios.createdAt, ts))),
  );
  return db.batch([alta, audit]);
}

export type Cambios = { nombre?: string; rol?: Rol; activo?: boolean };

/**
 * Actualiza y audita en un batch. Con `exigeOtroAdmin`, el UPDATE solo se aplica si queda otro
 * admin activo (evalúa dentro de la misma sentencia: una carrera no deja el sistema sin admins).
 * La auditoría se condiciona a que el UPDATE haya dejado nuestra marca en `updated_at`.
 */
export function actualizar(
  db: Db,
  id: number,
  cambios: Cambios,
  x: { accion: 'actualizar' | 'activar' | 'desactivar'; datos: unknown; exigeOtroAdmin: boolean },
  actorId: number,
) {
  const ts = marcaUnica();
  const otroAdmin: SQL | undefined = x.exigeOtroAdmin
    ? sql`EXISTS (SELECT 1 FROM usuarios WHERE rol = 'admin' AND activo = 1 AND id <> ${id})`
    : undefined;
  const gate = db
    .update(usuarios)
    .set({ ...cambios, updatedAt: ts })
    .where(and(eq(usuarios.id, id), otroAdmin))
    .returning({ id: usuarios.id });
  const audit = db.insert(auditoria).select(
    db
      .select({
        id: sql<number>`NULL`.as('id'),
        entidad: sql<string>`'usuario'`.as('entidad'),
        entidadId: sql<string>`CAST(${usuarios.id} AS TEXT)`.as('entidad_id'),
        accion: sql<string>`${x.accion}`.as('accion'),
        datos: sql<string>`${JSON.stringify(x.datos)}`.as('datos'),
        usuarioId: sql<number>`${actorId}`.as('usuario_id'),
        createdAt: sql<string>`${ts}`.as('created_at'),
      })
      .from(usuarios)
      .where(and(eq(usuarios.id, id), eq(usuarios.updatedAt, ts))),
  );
  return db.batch([gate, audit]);
}
