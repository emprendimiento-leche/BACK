import { clienteDirecciones, clientes, pedidos } from '@leche/db';
import { and, asc, desc, eq, gt, ne, type SQL, sql } from 'drizzle-orm';
import type { Db } from '../../env.ts';
import { buscar } from '../../lib/page.ts';

export type NuevoCliente = typeof clientes.$inferInsert;
export type CambiosCliente = Partial<Omit<NuevoCliente, 'id'>>;
export type DatosDireccion = {
  direccion: string;
  distrito: string | null;
  referencia: string | null;
};
export type CambiosDireccion = Partial<DatosDireccion> & { activo?: boolean };

const principalActiva = (campo: 'id' | 'direccion' | 'distrito') =>
  sql`(SELECT d.${sql.raw(campo)} FROM cliente_direcciones d
    WHERE d.cliente_id = clientes.id AND d.activo = 1 AND d.principal = 1
    ORDER BY d.id LIMIT 1)`;

/** Saldo por cobrar del cliente: pedidos no cancelados con saldo (total − pagado). */
const saldoCliente = sql<number>`COALESCE((SELECT SUM(p.total - p.total_pagado) FROM pedidos p
  WHERE p.cliente_id = clientes.id AND p.estado <> 'cancelado'), 0)`;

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
    buscar(f.q, [clientes.nombre], [clientes.telefono, clientes.documento]),
  ];
  if (f.activo !== undefined) where.push(eq(clientes.activo, f.activo));
  if (f.cursor) where.push(gt(clientes.id, f.cursor));
  return db
    .select({
      id: clientes.id,
      nombre: clientes.nombre,
      telefono: clientes.telefono,
      documentoTipo: clientes.documentoTipo,
      documento: clientes.documento,
      email: clientes.email,
      activo: clientes.activo,
      saldo: saldoCliente,
      direccionPrincipalId: sql<number | null>`${principalActiva('id')}`,
      direccionPrincipal: sql<string | null>`${principalActiva('direccion')}`,
      distritoPrincipal: sql<string | null>`${principalActiva('distrito')}`,
    })
    .from(clientes)
    .where(and(...where))
    .orderBy(asc(clientes.id))
    .limit(f.limit + 1);
}

export const obtener = (db: Db, id: number) =>
  db.select().from(clientes).where(eq(clientes.id, id)).limit(1);

export const direccionesActivas = (db: Db, clienteId: number) =>
  db
    .select()
    .from(clienteDirecciones)
    .where(and(eq(clienteDirecciones.clienteId, clienteId), eq(clienteDirecciones.activo, true)))
    .orderBy(desc(clienteDirecciones.principal), asc(clienteDirecciones.id));

export const obtenerDireccion = (db: Db, clienteId: number, id: number) =>
  db
    .select()
    .from(clienteDirecciones)
    .where(and(eq(clienteDirecciones.id, id), eq(clienteDirecciones.clienteId, clienteId)))
    .limit(1);

export async function saldoDe(db: Db, clienteId: number): Promise<number> {
  const [r] = await db
    .select({ saldo: saldoCliente })
    .from(clientes)
    .where(eq(clientes.id, clienteId));
  return r?.saldo ?? 0;
}

export async function contarPedidos(db: Db, clienteId: number): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`COUNT(*)` })
    .from(pedidos)
    .where(eq(pedidos.clienteId, clienteId));
  return r?.n ?? 0;
}

/** Cliente + dirección inicial (principal) en un batch; la dirección toma el id recién creado. */
export function crear(db: Db, nuevo: NuevoCliente, direccion?: DatosDireccion) {
  const insertCliente = db.insert(clientes).values(nuevo).returning({ id: clientes.id });
  if (!direccion) return db.batch([insertCliente]);
  return db.batch([
    insertCliente,
    db.insert(clienteDirecciones).values({
      ...direccion,
      clienteId: sql`(SELECT MAX(id) FROM clientes)`,
      principal: true,
    }),
  ]);
}

export const actualizar = (db: Db, id: number, cambios: CambiosCliente) =>
  db
    .update(clientes)
    .set({ ...cambios, updatedAt: new Date().toISOString() })
    .where(eq(clientes.id, id))
    .returning({ id: clientes.id });

/** La primera dirección activa de un cliente queda como principal. */
export const agregarDireccion = (db: Db, clienteId: number, d: DatosDireccion) =>
  db
    .insert(clienteDirecciones)
    .values({
      ...d,
      clienteId,
      principal: sql`NOT EXISTS (SELECT 1 FROM cliente_direcciones WHERE cliente_id = ${clienteId} AND activo = 1 AND principal = 1)`,
    })
    .returning({ id: clienteDirecciones.id });

export function actualizarDireccion(
  db: Db,
  clienteId: number,
  id: number,
  cambios: CambiosDireccion,
  hacerPrincipal: boolean,
) {
  const ts = new Date().toISOString();
  const propia = and(eq(clienteDirecciones.id, id), eq(clienteDirecciones.clienteId, clienteId));
  const set = db
    .update(clienteDirecciones)
    .set({
      ...cambios,
      ...(cambios.activo === false ? { principal: false } : {}),
      ...(hacerPrincipal ? { principal: true } : {}),
      updatedAt: ts,
    })
    .where(propia);
  if (!hacerPrincipal) return db.batch([set]);
  // Desmarca las demás y marca esta, en una sola transacción.
  return db.batch([
    db
      .update(clienteDirecciones)
      .set({ principal: false, updatedAt: ts })
      .where(and(eq(clienteDirecciones.clienteId, clienteId), ne(clienteDirecciones.id, id))),
    set,
  ]);
}
