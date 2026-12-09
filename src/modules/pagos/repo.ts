import { pagos, pedidos, usuarios } from '@leche/db';
import { and, asc, eq, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { estadoPago, type MetodoPago, type TipoPago } from '../../contract/index.ts';
import type { Db } from '../../env.ts';
import { marcaUnica } from '../../lib/marca.ts';

const ahora = sql`strftime('%Y-%m-%dT%H:%M:%fZ','now')`;
const k = <T>(v: T, alias: string) => sql<T>`${v}`.as(alias);

export type PagoNuevo = {
  tipo: TipoPago;
  metodo: MetodoPago;
  monto: number;
  referencia: string | null;
};

export const pedidoParaPago = (db: Db, id: number) =>
  db
    .select({
      id: pedidos.id,
      estado: pedidos.estado,
      total: pedidos.total,
      totalPagado: pedidos.totalPagado,
    })
    .from(pedidos)
    .where(eq(pedidos.id, id))
    .limit(1);

export const pagoPorId = (db: Db, id: number) =>
  db.select().from(pagos).where(eq(pagos.id, id)).limit(1);

/** INSERT ... SELECT de una fila constante filtrada por `donde` (0 o 1 fila). */
export const pagoSi = (
  db: Db,
  donde: SQL,
  pedidoId: number | SQL,
  p: PagoNuevo,
  usuarioId: number,
) =>
  db.insert(pagos).select(
    db
      .select({
        id: sql<number>`NULL`.as('id'),
        pedidoId: sql<number>`${pedidoId}`.as('pedido_id'),
        tipo: k(p.tipo, 'tipo'),
        metodo: k(p.metodo, 'metodo'),
        monto: k(p.monto, 'monto'),
        referencia: k(p.referencia, 'referencia'),
        anulado: sql<number>`0`.as('anulado'),
        motivoAnulacion: sql<string | null>`NULL`.as('motivo_anulacion'),
        anuladoPor: sql<number | null>`NULL`.as('anulado_por'),
        anuladoAt: sql<string | null>`NULL`.as('anulado_at'),
        usuarioId: k(usuarioId, 'usuario_id'),
        createdAt: sql<string>`${ahora}`.as('created_at'),
      })
      .from(pedidos)
      .where(donde),
  );

/**
 * Registra un pago o devolución en UN batch. La compuerta actualiza el pedido solo si su
 * `total_pagado` (y `total`) siguen siendo los leídos, y fija un `updated_at` propio; el INSERT
 * del pago solo ocurre si esa actualización ocurrió. Una carrera deja 0 filas (409); si algún
 * CHECK del pedido falla, el batch entero se revierte.
 */
export function registrar(
  db: Db,
  p: { id: number; total: number; totalPagado: number },
  x: PagoNuevo,
  usuarioId: number,
) {
  const ts = marcaUnica();
  const nuevo = x.tipo === 'pago' ? p.totalPagado + x.monto : p.totalPagado - x.monto;
  const cond = [
    eq(pedidos.id, p.id),
    eq(pedidos.totalPagado, p.totalPagado),
    eq(pedidos.total, p.total),
  ];
  if (x.tipo === 'pago') cond.push(sql`${pedidos.estado} <> 'cancelado'`);
  return db.batch([
    db
      .update(pedidos)
      .set({ totalPagado: nuevo, estadoPago: estadoPago(p.total, nuevo), updatedAt: ts })
      .where(and(...cond))
      .returning({ id: pedidos.id }),
    pagoSi(db, sql`${pedidos.id} = ${p.id} AND ${pedidos.updatedAt} = ${ts}`, p.id, x, usuarioId),
  ]);
}

/**
 * Anula un pago o devolución en UN batch (misma compuerta que `registrar`, más que el pago
 * siga vigente). El UPDATE del pago exige que ESA operación sobre el pedido haya ocurrido.
 */
export function anular(
  db: Db,
  p: { id: number; total: number; totalPagado: number },
  pagoId: number,
  nuevoPagado: number,
  motivo: string,
  usuarioId: number,
) {
  const ts = marcaUnica();
  return db.batch([
    db
      .update(pedidos)
      .set({
        totalPagado: nuevoPagado,
        estadoPago: estadoPago(p.total, nuevoPagado),
        updatedAt: ts,
      })
      .where(
        and(
          eq(pedidos.id, p.id),
          eq(pedidos.totalPagado, p.totalPagado),
          eq(pedidos.total, p.total),
          sql`EXISTS (SELECT 1 FROM pagos WHERE id = ${pagoId} AND anulado = 0)`,
        ),
      )
      .returning({ id: pedidos.id }),
    db
      .update(pagos)
      .set({ anulado: true, motivoAnulacion: motivo, anuladoPor: usuarioId, anuladoAt: ts })
      .where(
        and(
          eq(pagos.id, pagoId),
          eq(pagos.anulado, false),
          sql`EXISTS (SELECT 1 FROM pedidos WHERE id = ${p.id} AND updated_at = ${ts})`,
        ),
      ),
  ]);
}

export function delPedido(db: Db, pedidoId: number) {
  const anuladoPor = alias(usuarios, 'anulado_por_usuario');
  return db
    .select({
      id: pagos.id,
      tipo: pagos.tipo,
      metodo: pagos.metodo,
      monto: pagos.monto,
      referencia: pagos.referencia,
      anulado: pagos.anulado,
      motivoAnulacion: pagos.motivoAnulacion,
      anuladoPor: pagos.anuladoPor,
      anuladoPorNombre: anuladoPor.nombre,
      anuladoAt: pagos.anuladoAt,
      usuarioId: pagos.usuarioId,
      usuarioNombre: usuarios.nombre,
      createdAt: pagos.createdAt,
    })
    .from(pagos)
    .innerJoin(usuarios, eq(usuarios.id, pagos.usuarioId))
    .leftJoin(anuladoPor, eq(anuladoPor.id, pagos.anuladoPor))
    .where(eq(pagos.pedidoId, pedidoId))
    .orderBy(asc(pagos.id));
}

export type FilaCobranza = {
  clienteId: number;
  nombre: string;
  telefono: string | null;
  pedidoId: number;
  createdAt: string;
  estado: string;
  total: number;
  totalPagado: number;
};

/** Pedidos no cancelados con saldo > 0 y cliente (sin cliente no puede haber saldo). */
export function conSaldo(db: Db): Promise<FilaCobranza[]> {
  return db.all<FilaCobranza>(sql`
    SELECT c.id AS clienteId, c.nombre, c.telefono, p.id AS pedidoId, p.created_at AS createdAt,
      p.estado, p.total, p.total_pagado AS totalPagado
    FROM pedidos p JOIN clientes c ON c.id = p.cliente_id
    WHERE p.estado <> 'cancelado' AND p.total > p.total_pagado
    ORDER BY p.created_at, p.id`);
}
