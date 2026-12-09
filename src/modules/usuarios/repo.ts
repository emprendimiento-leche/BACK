import { auditoria, sesiones, usuarios } from '@leche/db';
import { and, asc, eq, getTableColumns, type SQL, sql } from 'drizzle-orm';
import type { Rol } from '../../contract/index.ts';
import type { Db } from '../../env.ts';
import { marcaUnica } from '../../lib/marca.ts';

// Columnas que salen de la API: nunca el hash ni el estado de bloqueo.
const {
  passwordHash: _hash,
  intentosFallidos: _intentos,
  bloqueadoHasta: _bloqueo,
  ...publicas
} = getTableColumns(usuarios);

export const listar = (db: Db) => db.select(publicas).from(usuarios).orderBy(asc(usuarios.id));

export const obtener = (db: Db, id: number) =>
  db.select(publicas).from(usuarios).where(eq(usuarios.id, id)).limit(1);

/** Fila de auditoría de un usuario, condicionada a que el cambio haya dejado la marca `ts`. */
function auditar(
  db: Db,
  where: SQL | undefined,
  x: { accion: 'crear' | 'actualizar' | 'activar' | 'desactivar'; datos: unknown },
  ts: string,
  actorId: number,
) {
  return db.insert(auditoria).select(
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
      .where(where),
  );
}

/** Alta + auditoría en un batch; un correo repetido falla con UNIQUE y revierte ambas. */
export function crear(
  db: Db,
  u: { email: string; nombre: string; rol: Rol; passwordHash: string },
  actorId: number,
) {
  const ts = marcaUnica();
  const alta = db
    .insert(usuarios)
    .values({ ...u, debeCambiarPassword: true, createdAt: ts, updatedAt: ts })
    .returning({ id: usuarios.id });
  const audit = auditar(
    db,
    and(eq(usuarios.email, u.email), eq(usuarios.createdAt, ts)),
    { accion: 'crear', datos: { despues: { nombre: u.nombre, rol: u.rol, activo: true } } },
    ts,
    actorId,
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
  const audit = auditar(
    db,
    and(eq(usuarios.id, id), eq(usuarios.updatedAt, ts)),
    { accion: x.accion, datos: x.datos },
    ts,
    actorId,
  );
  // Desactivar cierra sus sesiones; solo si el UPDATE dejó al usuario inactivo.
  const cierraSesiones = db
    .delete(sesiones)
    .where(
      and(
        eq(sesiones.usuarioId, id),
        sql`EXISTS (SELECT 1 FROM usuarios WHERE id = ${id} AND activo = 0)`,
      ),
    );
  return db.batch([gate, audit, cierraSesiones]);
}

/**
 * Nueva contraseña temporal: el usuario deberá cambiarla, se limpia el bloqueo y se cierran sus
 * sesiones. La auditoría no guarda la contraseña ni el hash.
 */
export function restablecerPassword(db: Db, id: number, passwordHash: string, actorId: number) {
  const ts = marcaUnica();
  const gate = db
    .update(usuarios)
    .set({
      passwordHash,
      debeCambiarPassword: true,
      intentosFallidos: 0,
      bloqueadoHasta: null,
      updatedAt: ts,
    })
    .where(eq(usuarios.id, id))
    .returning({ id: usuarios.id });
  const audit = auditar(
    db,
    and(eq(usuarios.id, id), eq(usuarios.updatedAt, ts)),
    { accion: 'actualizar', datos: { despues: { passwordRestablecida: true } } },
    ts,
    actorId,
  );
  const cierraSesiones = db.delete(sesiones).where(eq(sesiones.usuarioId, id));
  return db.batch([gate, audit, cierraSesiones]);
}
