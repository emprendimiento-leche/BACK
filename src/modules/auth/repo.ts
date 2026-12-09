import { sesiones, usuarios } from '@leche/db';
import { and, eq, gt, lte, ne, sql } from 'drizzle-orm';
import type { Db } from '../../env.ts';
import { marcaUnica } from '../../lib/marca.ts';

export const MAX_INTENTOS = 5;

export const porEmail = (db: Db, email: string) =>
  db.select().from(usuarios).where(eq(usuarios.email, email)).limit(1);

export const porId = (db: Db, id: number) =>
  db.select().from(usuarios).where(eq(usuarios.id, id)).limit(1);

/** Sesión vigente con su usuario activo; null si no existe, venció o el usuario está inactivo. */
export async function sesionVigente(db: Db, tokenHash: string, ahora: string) {
  const [fila] = await db
    .select({
      sesionId: sesiones.id,
      id: usuarios.id,
      email: usuarios.email,
      nombre: usuarios.nombre,
      rol: usuarios.rol,
      debeCambiarPassword: usuarios.debeCambiarPassword,
    })
    .from(sesiones)
    .innerJoin(usuarios, eq(usuarios.id, sesiones.usuarioId))
    .where(
      and(
        eq(sesiones.tokenHash, tokenHash),
        gt(sesiones.expiresAt, ahora),
        eq(usuarios.activo, true),
      ),
    )
    .limit(1);
  return fila ?? null;
}

/**
 * Suma un intento en una sola sentencia (sin carrera). Al llegar al máximo bloquea hasta `hasta`
 * y reinicia el contador.
 */
export const registrarFallo = (db: Db, id: number, hasta: string) =>
  db
    .update(usuarios)
    .set({
      intentosFallidos: sql`CASE WHEN ${usuarios.intentosFallidos} + 1 >= ${MAX_INTENTOS} THEN 0 ELSE ${usuarios.intentosFallidos} + 1 END`,
      bloqueadoHasta: sql`CASE WHEN ${usuarios.intentosFallidos} + 1 >= ${MAX_INTENTOS} THEN ${hasta} ELSE ${usuarios.bloqueadoHasta} END`,
    })
    .where(eq(usuarios.id, id));

/** Limpia el contador de intentos y el bloqueo; opcionalmente guarda un hash nuevo. */
export const limpiarIntentos = (db: Db, id: number, passwordHash?: string) =>
  db
    .update(usuarios)
    .set({
      intentosFallidos: 0,
      bloqueadoHasta: null,
      ...(passwordHash ? { passwordHash, updatedAt: marcaUnica() } : {}),
    })
    .where(eq(usuarios.id, id));

export const guardarPassword = (db: Db, id: number, passwordHash: string) =>
  db
    .update(usuarios)
    .set({
      passwordHash,
      debeCambiarPassword: false,
      intentosFallidos: 0,
      bloqueadoHasta: null,
      updatedAt: marcaUnica(),
    })
    .where(eq(usuarios.id, id));

export const insertarSesion = (db: Db, usuarioId: number, tokenHash: string, expiresAt: string) =>
  db.insert(sesiones).values({ usuarioId, tokenHash, expiresAt });

export const borrarVencidas = (db: Db, usuarioId: number, ahora: string) =>
  db.delete(sesiones).where(and(eq(sesiones.usuarioId, usuarioId), lte(sesiones.expiresAt, ahora)));

export const borrarPorHash = (db: Db, tokenHash: string) =>
  db.delete(sesiones).where(eq(sesiones.tokenHash, tokenHash));

/** Borra las sesiones del usuario salvo `conservarId` (null: las borra todas). */
export const borrarOtras = (db: Db, usuarioId: number, conservarId: number | null) =>
  db
    .delete(sesiones)
    .where(
      and(
        eq(sesiones.usuarioId, usuarioId),
        conservarId === null ? undefined : ne(sesiones.id, conservarId),
      ),
    );
