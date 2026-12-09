import {
  compraItems,
  compras,
  lotes,
  movimientosInventario,
  pedidoItemLotes,
  pedidoItems,
  productos,
  proveedores,
  usuarios,
} from '@leche/db';
import { and, desc, eq, gt, gte, lt, lte, type SQL, sql } from 'drizzle-orm';
import type { Db } from '../../env.ts';
import { marcaUnica } from '../../lib/marca.ts';
import type { Cobertura, Pendiente } from './regularizar.ts';

const ahora = sql`strftime('%Y-%m-%dT%H:%M:%fZ','now')`;

export type ItemCalculado = {
  productoId: number;
  cantidad: number;
  costoUnitario: number;
  subtotal: number;
  codigoLote: string;
  fechaVencimiento: string | null;
};

export function listar(
  db: Db,
  f: {
    proveedorId?: number | undefined;
    estado?: 'registrada' | 'anulada' | undefined;
    desde?: string | undefined;
    hasta?: string | undefined;
    cursor?: number | undefined;
    limit: number;
  },
) {
  const where: (SQL | undefined)[] = [];
  if (f.proveedorId) where.push(eq(compras.proveedorId, f.proveedorId));
  if (f.estado) where.push(eq(compras.estado, f.estado));
  if (f.desde) where.push(gte(compras.fecha, f.desde));
  if (f.hasta) where.push(lte(compras.fecha, f.hasta));
  if (f.cursor) where.push(lt(compras.id, f.cursor));
  return db
    .select({
      id: compras.id,
      proveedorId: compras.proveedorId,
      proveedorNombre: proveedores.nombre,
      fecha: compras.fecha,
      numeroDocumento: compras.numeroDocumento,
      total: compras.total,
      estado: compras.estado,
      itemsCount: sql<number>`(SELECT COUNT(*) FROM ${compraItems} WHERE ${compraItems.compraId} = ${compras.id})`,
      createdAt: compras.createdAt,
    })
    .from(compras)
    .innerJoin(proveedores, eq(proveedores.id, compras.proveedorId))
    .where(and(...where))
    .orderBy(desc(compras.id))
    .limit(f.limit + 1);
}

export const obtener = (db: Db, id: number) =>
  db
    .select({
      id: compras.id,
      proveedorId: compras.proveedorId,
      proveedorNombre: proveedores.nombre,
      fecha: compras.fecha,
      numeroDocumento: compras.numeroDocumento,
      total: compras.total,
      estado: compras.estado,
      notas: compras.notas,
      usuarioId: compras.usuarioId,
      usuarioNombre: usuarios.nombre,
      motivoAnulacion: compras.motivoAnulacion,
      anuladaPor: compras.anuladaPor,
      anuladaAt: compras.anuladaAt,
      createdAt: compras.createdAt,
    })
    .from(compras)
    .innerJoin(proveedores, eq(proveedores.id, compras.proveedorId))
    .innerJoin(usuarios, eq(usuarios.id, compras.usuarioId))
    .where(eq(compras.id, id))
    .limit(1);

export const items = (db: Db, compraId: number) =>
  db
    .select({
      id: compraItems.id,
      productoId: compraItems.productoId,
      sku: productos.sku,
      productoNombre: productos.nombre,
      unidad: productos.unidad,
      cantidad: compraItems.cantidad,
      costoUnitario: compraItems.costoUnitario,
      subtotal: compraItems.subtotal,
      codigoLote: compraItems.codigoLote,
      fechaVencimiento: compraItems.fechaVencimiento,
      loteId: lotes.id,
      loteCantidadActual: lotes.cantidadActual,
    })
    .from(compraItems)
    .innerJoin(productos, eq(productos.id, compraItems.productoId))
    .leftJoin(lotes, eq(lotes.compraItemId, compraItems.id))
    .where(eq(compraItems.compraId, compraId))
    .orderBy(compraItems.id);

/** Lotes de la compra con su cantidad actual (para decidir si se puede anular). */
export const lotesDeCompra = (db: Db, compraId: number) =>
  db
    .select({
      id: lotes.id,
      cantidadInicial: lotes.cantidadInicial,
      cantidadActual: lotes.cantidadActual,
    })
    .from(lotes)
    .innerJoin(compraItems, eq(compraItems.id, lotes.compraItemId))
    .where(eq(compraItems.compraId, compraId));

/**
 * Items entregados con parte sin lote de los productos dados, las ventas más antiguas primero
 * (por `finalizado_at`, luego id de item). Usa `pedido_items_sin_lote_idx`.
 */
export function pendientesDeRegularizar(db: Db, productoIds: number[]): Promise<Pendiente[]> {
  return db.all<Pendiente>(sql`
    SELECT pi.id AS itemId, pi.pedido_id AS pedidoId, pi.producto_id AS productoId,
      pi.cantidad_sin_lote AS cantidadSinLote
    FROM pedido_items pi JOIN pedidos pe ON pe.id = pi.pedido_id
    WHERE pi.cantidad_sin_lote > 0
      AND pi.producto_id IN (${sql.join(
        productoIds.map((i) => sql`${i}`),
        sql`, `,
      )})
    ORDER BY pe.finalizado_at, pi.id`);
}

/**
 * Crea compra, items, lotes y movimientos en UN batch (D1 lo ejecuta en serie y en una
 * sola transacción, sin intercalar otras escrituras). Encadenado de ids:
 *  1. La compra se inserta con `RETURNING id`.
 *  2. Cada item toma `compra_id = (SELECT MAX(id) FROM compras)`: dentro del batch ese
 *     máximo es, sin ambigüedad, la compra recién insertada.
 *  3. Lotes y movimientos se crean con `INSERT ... SELECT` por claves reales
 *     (lotes.compra_item_id -> compra_items.id), sin depender del orden ni del código de lote.
 * Una sentencia por item (y no un INSERT multifila) para respetar el límite de 100 parámetros.
 *  4. `cobertura` regulariza ventas sin stock en el mismo batch: el lote nuevo se ubica por la
 *     posición de su item en la compra (`ref`); el CHECK `cantidad_sin_lote >= 0` revierte
 *     todo si otra escritura ya cubrió ese pendiente.
 */
export function crear(
  db: Db,
  c: {
    proveedorId: number;
    fecha: string;
    numeroDocumento: string | null;
    notas: string | null;
    total: number;
    usuarioId: number;
  },
  lista: ItemCalculado[],
  cobertura: Cobertura[] = [],
) {
  const compraId = sql`(SELECT MAX(id) FROM compras)`;
  const loteDe = (ref: number) =>
    sql<number>`(SELECT id FROM lotes WHERE compra_item_id = (SELECT id FROM compra_items WHERE compra_id = (SELECT MAX(id) FROM compras) ORDER BY id LIMIT 1 OFFSET ${ref}))`;
  const regularizar = cobertura.flatMap((x) => [
    db.insert(pedidoItemLotes).values({
      pedidoItemId: x.itemId,
      loteId: loteDe(x.ref),
      cantidad: x.cantidad,
      costoUnitario: x.costoUnitario,
    }),
    db.insert(movimientosInventario).values({
      productoId: x.productoId,
      loteId: loteDe(x.ref),
      tipo: 'salida_venta',
      cantidad: -x.cantidad,
      costoUnitario: x.costoUnitario,
      referenciaTipo: 'pedido',
      referenciaId: x.pedidoId,
      motivo: 'Regularización de venta sin stock',
      usuarioId: c.usuarioId,
    }),
    db
      .update(lotes)
      .set({ cantidadActual: sql`${lotes.cantidadActual} - ${x.cantidad}` })
      .where(sql`${lotes.id} = ${loteDe(x.ref)}`),
    db
      .update(pedidoItems)
      .set({ cantidadSinLote: sql`${pedidoItems.cantidadSinLote} - ${x.cantidad}` })
      .where(eq(pedidoItems.id, x.itemId)),
  ]);
  const [insertCompra, ...resto] = [
    db
      .insert(compras)
      .values({ ...c, estado: 'registrada' })
      .returning({ id: compras.id }),
    ...lista.map((i) => db.insert(compraItems).values({ ...i, compraId })),
    // Un lote por item: INSERT ... SELECT desde compra_items de esta compra.
    db.insert(lotes).select(
      db
        .select({
          id: sql<number>`NULL`.as('id'),
          productoId: sql<number>`${compraItems.productoId}`.as('producto_id'),
          compraItemId: sql<number>`${compraItems.id}`.as('compra_item_id'),
          codigoLote: sql<string>`${compraItems.codigoLote}`.as('codigo_lote'),
          fechaVencimiento: sql<string | null>`${compraItems.fechaVencimiento}`.as(
            'fecha_vencimiento',
          ),
          cantidadInicial: sql<number>`${compraItems.cantidad}`.as('cantidad_inicial'),
          cantidadActual: sql<number>`${compraItems.cantidad}`.as('cantidad_actual'),
          costoUnitario: sql<number>`${compraItems.costoUnitario}`.as('costo_unitario'),
          createdAt: sql<string>`${ahora}`.as('created_at'),
          updatedAt: sql<string>`${ahora}`.as('updated_at'),
        })
        .from(compraItems)
        .where(sql`${compraItems.compraId} = ${compraId}`),
    ),
    // Un movimiento de entrada por lote, unido por claves reales.
    db.insert(movimientosInventario).select(
      db
        .select({
          id: sql<number>`NULL`.as('id'),
          productoId: sql<number>`${lotes.productoId}`.as('producto_id'),
          loteId: sql<number>`${lotes.id}`.as('lote_id'),
          tipo: sql<string>`'entrada_compra'`.as('tipo'),
          cantidad: sql<number>`${lotes.cantidadInicial}`.as('cantidad'),
          costoUnitario: sql<number>`${lotes.costoUnitario}`.as('costo_unitario'),
          referenciaTipo: sql<string>`'compra'`.as('referencia_tipo'),
          referenciaId: sql<number>`${compraItems.compraId}`.as('referencia_id'),
          motivo: sql<string | null>`NULL`.as('motivo'),
          usuarioId: sql<number>`${c.usuarioId}`.as('usuario_id'),
          createdAt: sql<string>`${ahora}`.as('created_at'),
        })
        .from(lotes)
        .innerJoin(compraItems, eq(compraItems.id, lotes.compraItemId))
        .where(sql`${compraItems.compraId} = ${compraId}`),
    ),
    ...regularizar,
  ];
  return db.batch([insertCompra, ...resto] as [typeof insertCompra, ...typeof resto]);
}

/**
 * Anula la compra de forma atómica. La primera sentencia es la compuerta: solo cambia si la
 * compra sigue `registrada` y ningún lote se ha tocado. Las demás se condicionan a que ESA
 * anulación (identificada por `anulada_at`) haya ocurrido, así una carrera deja 0 filas
 * afectadas y el servicio responde 409.
 */
export function anular(db: Db, id: number, motivo: string, usuarioId: number) {
  const ts = marcaUnica();
  const anuladaAhora = sql`EXISTS (SELECT 1 FROM compras WHERE id = ${id} AND estado = 'anulada' AND anulada_at = ${ts})`;
  const deLaCompra = sql`${lotes.compraItemId} IN (SELECT id FROM compra_items WHERE compra_id = ${id})`;
  return db.batch([
    db
      .update(compras)
      .set({
        estado: 'anulada',
        motivoAnulacion: motivo,
        anuladaPor: usuarioId,
        anuladaAt: ts,
        updatedAt: ts,
      })
      .where(
        and(
          eq(compras.id, id),
          eq(compras.estado, 'registrada'),
          sql`NOT EXISTS (SELECT 1 FROM lotes WHERE compra_item_id IN (SELECT id FROM compra_items WHERE compra_id = ${id}) AND cantidad_actual <> cantidad_inicial)`,
        ),
      )
      .returning({ id: compras.id }),
    db.insert(movimientosInventario).select(
      db
        .select({
          id: sql<number>`NULL`.as('id'),
          productoId: sql<number>`${lotes.productoId}`.as('producto_id'),
          loteId: sql<number>`${lotes.id}`.as('lote_id'),
          tipo: sql<string>`'anulacion_compra'`.as('tipo'),
          cantidad: sql<number>`-${lotes.cantidadActual}`.as('cantidad'),
          costoUnitario: sql<number>`${lotes.costoUnitario}`.as('costo_unitario'),
          referenciaTipo: sql<string>`'compra'`.as('referencia_tipo'),
          referenciaId: sql<number>`${id}`.as('referencia_id'),
          motivo: sql<string>`${motivo}`.as('motivo'),
          usuarioId: sql<number>`${usuarioId}`.as('usuario_id'),
          createdAt: sql<string>`${ahora}`.as('created_at'),
        })
        .from(lotes)
        .where(and(deLaCompra, gt(lotes.cantidadActual, 0), anuladaAhora)),
    ),
    db.update(lotes).set({ cantidadActual: 0, updatedAt: ts }).where(and(deLaCompra, anuladaAhora)),
  ]);
}
